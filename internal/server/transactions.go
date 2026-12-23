package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

type Transaction struct {
	ID                      int64   `json:"id"`
	Type                    string  `json:"type"`
	AmountCents             int64   `json:"amount_cents"`
	Amount                  float64 `json:"amount"`
	FeeCents                int64   `json:"fee_cents"`
	Fee                     float64 `json:"fee"`
	Description             string  `json:"description"`
	PaymentMethodID         int64   `json:"payment_method_id"`
	PaymentMethodName       string  `json:"payment_method_name"`
	SourcePaymentMethodID   *int64  `json:"source_payment_method_id,omitempty"`
	SourcePaymentMethodName string  `json:"source_payment_method_name,omitempty"`
	CategoryID              int64   `json:"category_id"`
	CategoryName            string  `json:"category_name"`
	TagID                   int64   `json:"tag_id"`
	TagName                 string  `json:"tag_name"`
	TransactedAt            string  `json:"transacted_at"`
	CreatedAt               string  `json:"created_at"`
	RefundedAt              *string `json:"refunded_at,omitempty"`
	RefundAmountCents       int64   `json:"refund_amount_cents"`
	RefundAmount            float64 `json:"refund_amount"`
}

type TransactionRequest struct {
	Type                  string  `json:"type"`
	Amount                float64 `json:"amount"`
	Fee                   float64 `json:"fee"`
	Description           string  `json:"description"`
	PaymentMethodID       int64   `json:"payment_method_id"`
	SourcePaymentMethodID *int64  `json:"source_payment_method_id"`
	CategoryID            int64   `json:"category_id"`
	TagID                 int64   `json:"tag_id"`
	TransactedAt          string  `json:"transacted_at"`
}

func (s *Server) handleListTransactions(w http.ResponseWriter, r *http.Request) {
	limit := 100
	offset := 0

	if lStr := r.URL.Query().Get("limit"); lStr != "" {
		if l, err := strconv.Atoi(lStr); err == nil && l > 0 {
			if l > 500 {
				limit = 500
			} else {
				limit = l
			}
		}
	}

	if oStr := r.URL.Query().Get("offset"); oStr != "" {
		if o, err := strconv.Atoi(oStr); err == nil && o >= 0 {
			offset = o
		}
	}

	conditions := make([]string, 0, 5)
	args := make([]any, 0, 8)

	// 未知 type 保持既有「不过滤」语义
	typeFilter := strings.ToLower(r.URL.Query().Get("type"))
	if typeFilter == "expense" || typeFilter == "income" || typeFilter == "repayment" || typeFilter == "transfer" {
		conditions = append(conditions, "t.type = ?")
		args = append(args, typeFilter)
	}

	categoryID, err := parseOptionalPositiveID(r.URL.Query().Get("category_id"))
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "category_id must be a positive integer")
		return
	}
	if categoryID > 0 {
		conditions = append(conditions, "t.category_id = ?")
		args = append(args, categoryID)
	}

	tagID, err := parseOptionalPositiveID(r.URL.Query().Get("tag_id"))
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "tag_id must be a positive integer")
		return
	}
	if tagID > 0 {
		conditions = append(conditions, "t.tag_id = ?")
		args = append(args, tagID)
	}

	channelID, err := parseOptionalPositiveID(r.URL.Query().Get("payment_method_id"))
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "payment_method_id must be a positive integer")
		return
	}
	if channelID > 0 {
		// 转账的转出账户与还款的来源账户也参与匹配，与渠道引用检查同口径
		conditions = append(conditions, "(t.payment_method_id = ? OR t.source_payment_method_id = ?)")
		args = append(args, channelID, channelID)
	}

	if keyword := strings.TrimSpace(r.URL.Query().Get("q")); keyword != "" {
		if utf8.RuneCountInString(keyword) >= 3 {
			conditions = append(conditions, `t.id IN (SELECT rowid FROM transactions_fts WHERE transactions_fts MATCH ?)`)
			args = append(args, buildFTS5TrigramQuery(keyword))
		} else {
			pattern := "%" + escapeLike(keyword) + "%"
			conditions = append(conditions, `(t.description LIKE ? ESCAPE '\' OR c.name LIKE ? ESCAPE '\' OR tg.name LIKE ? ESCAPE '\' OR pm.name LIKE ? ESCAPE '\' OR spm.name LIKE ? ESCAPE '\')`)
			args = append(args, pattern, pattern, pattern, pattern, pattern)
		}
	}

	where := ""
	if len(conditions) > 0 {
		where = " WHERE " + strings.Join(conditions, " AND ")
	}
	where += transactionListOrder
	if r.URL.Query().Get("all") == "1" {
		limit = -1 // SQLite's unlimited row count; offset retains its existing meaning.
	}
	where += " LIMIT ? OFFSET ?"
	args = append(args, limit, offset)
	list, err := s.queryTransactions(r.Context(), where, args...)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, list)
}

const transactionListOrder = " ORDER BY t.transacted_at DESC, t.id DESC"

func (s *Server) queryTransactions(ctx context.Context, suffix string, args ...any) ([]Transaction, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT t.id, t.type, t.amount_cents, t.fee_cents, t.description,
		       t.payment_method_id, COALESCE(pm.name, ''),
		       t.source_payment_method_id, COALESCE(spm.name, ''),
		       t.category_id, COALESCE(c.name, ''),
		       t.tag_id, COALESCE(tg.name, ''),
		       t.transacted_at, t.created_at, t.refunded_at, t.refund_amount_cents
		FROM transactions t
		LEFT JOIN payment_methods pm ON t.payment_method_id = pm.id
		LEFT JOIN payment_methods spm ON t.source_payment_method_id = spm.id
		LEFT JOIN categories c ON t.category_id = c.id
		LEFT JOIN tags tg ON t.tag_id = tg.id
	`+suffix, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]Transaction, 0)
	for rows.Next() {
		var item Transaction
		var srcPMID sql.NullInt64
		var srcPMName sql.NullString
		var refundedAt sql.NullString
		err := rows.Scan(
			&item.ID, &item.Type, &item.AmountCents, &item.FeeCents, &item.Description,
			&item.PaymentMethodID, &item.PaymentMethodName,
			&srcPMID, &srcPMName,
			&item.CategoryID, &item.CategoryName,
			&item.TagID, &item.TagName,
			&item.TransactedAt, &item.CreatedAt, &refundedAt, &item.RefundAmountCents,
		)
		if err != nil {
			return nil, err
		}
		if srcPMID.Valid {
			val := srcPMID.Int64
			item.SourcePaymentMethodID = &val
		}
		if srcPMName.Valid {
			item.SourcePaymentMethodName = srcPMName.String
		}
		if refundedAt.Valid {
			val := refundedAt.String
			item.RefundedAt = &val
		}
		item.Amount = float64(item.AmountCents) / 100.0
		item.Fee = float64(item.FeeCents) / 100.0
		item.RefundAmount = float64(item.RefundAmountCents) / 100.0
		list = append(list, item)
	}
	return list, rows.Err()
}

type TransactionWindowResponse struct {
	Items          []Transaction `json:"items"`
	WindowDays     int           `json:"window_days"`
	HasMore        bool          `json:"has_more"`
	NextWindowDays *int          `json:"next_window_days"`
	LatestOlderAt  *string       `json:"latest_older_at"`
}

func (s *Server) handleListTransactionWindow(w http.ResponseWriter, r *http.Request) {
	const step = 30
	days := step
	if r.URL.Query().Has("days") {
		var err error
		days, err = strconv.Atoi(r.URL.Query().Get("days"))
		if err != nil || days < 1 {
			writeJSONError(w, http.StatusBadRequest, "days must be a positive integer")
			return
		}
	}
	now := nowFunc().In(time.Local)
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.Local)
	// RFC3339 stores four-digit years. An enormous window covers all stored dates.
	start := "0000-01-01T00:00:00Z"
	if int64(days-1) < transactionCalendarDay(today)-transactionCalendarDay(time.Date(0, 1, 2, 0, 0, 0, 0, time.UTC)) {
		start = today.AddDate(0, 0, -(days - 1)).UTC().Format(time.RFC3339)
	}
	end := today.AddDate(0, 0, 1).UTC().Format(time.RFC3339)
	ctx := r.Context()
	items, err := s.queryTransactions(ctx, " WHERE t.transacted_at >= ? AND t.transacted_at < ?"+transactionListOrder, start, end)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	result := TransactionWindowResponse{Items: items, WindowDays: days}
	if err := s.db.QueryRowContext(ctx, "SELECT MAX(transacted_at) FROM transactions WHERE transacted_at < ?", start).Scan(&result.LatestOlderAt); err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if result.LatestOlderAt != nil {
		older, err := time.Parse(time.RFC3339, *result.LatestOlderAt)
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "invalid stored transaction date")
			return
		}
		needed := int(transactionCalendarDay(today)-transactionCalendarDay(older.In(time.Local))) + 1
		next := days + step
		if needed > next {
			next = ((needed + step - 1) / step) * step
		}
		result.HasMore = true
		result.NextWindowDays = &next
	}
	writeJSON(w, http.StatusOK, result)
}

func transactionCalendarDay(date time.Time) int64 {
	return time.Date(date.Year(), date.Month(), date.Day(), 0, 0, 0, 0, time.UTC).Unix() / 86400
}

// escapeLike 转义 LIKE 模式中的通配符，使关键词按字面量匹配。
func escapeLike(raw string) string {
	return strings.NewReplacer(`\`, `\\`, "%", `\%`, "_", `\_`).Replace(raw)
}
func (s *Server) handleCreateTransaction(w http.ResponseWriter, r *http.Request) {
	var req TransactionRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	amountCents, feeCents, txType, transactedAt, err := s.validateTransactionInput(r, &req)
	if err != nil {
		var brErr *badRequestError
		if errors.As(err, &brErr) {
			writeJSONError(w, http.StatusBadRequest, brErr.Error())
		} else {
			writeJSONError(w, http.StatusInternalServerError, err.Error())
		}
		return
	}

	res, err := s.db.ExecContext(
		r.Context(),
		`INSERT INTO transactions (amount_cents, fee_cents, description, payment_method_id, source_payment_method_id, category_id, tag_id, transacted_at, type)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		amountCents, feeCents, req.Description, req.PaymentMethodID, req.SourcePaymentMethodID, req.CategoryID, req.TagID, transactedAt, txType,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to insert transaction: "+err.Error())
		return
	}

	id, _ := res.LastInsertId()
	txItem, err := s.getTransactionByID(r, id)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}

	writeJSON(w, http.StatusCreated, txItem)
}

func (s *Server) handleUpdateTransaction(w http.ResponseWriter, r *http.Request) {
	idStr := r.PathValue("id")
	id, err := strconv.ParseInt(idStr, 10, 64)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid id")
		return
	}

	var req TransactionRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	amountCents, feeCents, txType, transactedAt, err := s.validateTransactionInput(r, &req)
	if err != nil {
		var brErr *badRequestError
		if errors.As(err, &brErr) {
			writeJSONError(w, http.StatusBadRequest, brErr.Error())
		} else {
			writeJSONError(w, http.StatusInternalServerError, err.Error())
		}
		return
	}

	absAmt := amountCents
	if absAmt < 0 {
		absAmt = -absAmt
	}

	res, err := s.db.ExecContext(
		r.Context(),
		`UPDATE transactions
		 SET amount_cents = ?, fee_cents = ?, description = ?, payment_method_id = ?, source_payment_method_id = ?, category_id = ?, tag_id = ?, transacted_at = ?, type = ?,
		     refund_amount_cents = CASE
		       WHEN ? NOT IN ('expense', 'income') THEN 0
		       WHEN refund_amount_cents > ? THEN ?
		       ELSE refund_amount_cents
		     END,
		     refunded_at = CASE WHEN ? NOT IN ('expense', 'income') THEN NULL ELSE refunded_at END
		 WHERE id = ?`,
		amountCents, feeCents, req.Description, req.PaymentMethodID, req.SourcePaymentMethodID, req.CategoryID, req.TagID, transactedAt, txType,
		txType, absAmt, absAmt, txType, id,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to update transaction: "+err.Error())
		return
	}

	rowsAffected, _ := res.RowsAffected()
	if rowsAffected == 0 {
		writeJSONError(w, http.StatusNotFound, "transaction not found")
		return
	}

	txItem, err := s.getTransactionByID(r, id)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}

	writeJSON(w, http.StatusOK, txItem)
}

func (s *Server) handleDeleteTransaction(w http.ResponseWriter, r *http.Request) {
	idStr := r.PathValue("id")
	id, err := strconv.ParseInt(idStr, 10, 64)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid id")
		return
	}

	res, err := s.db.ExecContext(r.Context(), "DELETE FROM transactions WHERE id = ?", id)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	rowsAffected, _ := res.RowsAffected()
	if rowsAffected == 0 {
		writeJSONError(w, http.StatusNotFound, "transaction not found")
		return
	}

	writeJSON(w, http.StatusOK, map[string]bool{"success": true})
}

func (s *Server) handleBatchDeleteTransactions(w http.ResponseWriter, r *http.Request) {
	var req struct {
		IDs []int64 `json:"ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || len(req.IDs) == 0 || len(req.IDs) > 500 {
		writeJSONError(w, http.StatusBadRequest, "ids must contain between 1 and 500 positive integers")
		return
	}
	unique := make([]int64, 0, len(req.IDs))
	seen := make(map[int64]bool, len(req.IDs))
	for _, id := range req.IDs {
		if id <= 0 {
			writeJSONError(w, http.StatusBadRequest, "ids must contain positive integers")
			return
		}
		if !seen[id] {
			seen[id] = true
			unique = append(unique, id)
		}
	}

	ctx := r.Context()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer tx.Rollback()

	var deleted int64
	for _, id := range unique {
		res, err := tx.ExecContext(ctx, "DELETE FROM transactions WHERE id = ?", id)
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, err.Error())
			return
		}
		if n, _ := res.RowsAffected(); n > 0 {
			deleted += n
		}
	}

	if err := tx.Commit(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]int64{"deleted": deleted})
}

func (s *Server) handleBatchUpdateTransactions(w http.ResponseWriter, r *http.Request) {
	var req struct {
		IDs             []int64 `json:"ids"`
		CategoryID      *int64  `json:"category_id"`
		TagID           *int64  `json:"tag_id"`
		PaymentMethodID *int64  `json:"payment_method_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || len(req.IDs) == 0 || len(req.IDs) > 500 {
		writeJSONError(w, http.StatusBadRequest, "ids must contain between 1 and 500 positive integers")
		return
	}
	if req.CategoryID == nil && req.TagID == nil && req.PaymentMethodID == nil {
		writeJSONError(w, http.StatusBadRequest, "at least one field to update is required")
		return
	}
	if (req.CategoryID != nil) != (req.TagID != nil) {
		writeJSONError(w, http.StatusBadRequest, "category_id and tag_id must be provided together")
		return
	}

	ctx := r.Context()
	var catType string
	if req.CategoryID != nil {
		if *req.CategoryID <= 0 || *req.TagID <= 0 {
			writeJSONError(w, http.StatusBadRequest, "category_id and tag_id must be positive integers")
			return
		}
		if err := s.db.QueryRowContext(ctx, "SELECT type FROM categories WHERE id = ?", *req.CategoryID).Scan(&catType); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				writeJSONError(w, http.StatusBadRequest, "category does not exist")
				return
			}
			writeJSONError(w, http.StatusInternalServerError, err.Error())
			return
		}
		if catType == "system" {
			writeJSONError(w, http.StatusBadRequest, "cannot batch assign system category")
			return
		}
		var tagOK int
		if err := s.db.QueryRowContext(ctx, "SELECT COUNT(1) FROM tags WHERE id = ? AND category_id = ?", *req.TagID, *req.CategoryID).Scan(&tagOK); err != nil {
			writeJSONError(w, http.StatusInternalServerError, err.Error())
			return
		}
		if tagOK == 0 {
			writeJSONError(w, http.StatusBadRequest, "tag does not belong to specified category")
			return
		}
	}

	var pmType string
	if req.PaymentMethodID != nil {
		if *req.PaymentMethodID <= 0 {
			writeJSONError(w, http.StatusBadRequest, "payment_method_id must be a positive integer")
			return
		}
		if err := s.db.QueryRowContext(ctx, "SELECT type FROM payment_methods WHERE id = ?", *req.PaymentMethodID).Scan(&pmType); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				writeJSONError(w, http.StatusBadRequest, "payment method does not exist")
				return
			}
			writeJSONError(w, http.StatusInternalServerError, err.Error())
			return
		}
	}

	unique := make([]int64, 0, len(req.IDs))
	seen := make(map[int64]bool, len(req.IDs))
	for _, id := range req.IDs {
		if id <= 0 {
			writeJSONError(w, http.StatusBadRequest, "ids must contain positive integers")
			return
		}
		if !seen[id] {
			seen[id] = true
			unique = append(unique, id)
		}
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer tx.Rollback()

	var updated int64
	for _, id := range unique {
		var txType string
		var srcPMID sql.NullInt64
		err := tx.QueryRowContext(ctx, "SELECT type, source_payment_method_id FROM transactions WHERE id = ?", id).Scan(&txType, &srcPMID)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, err.Error())
			return
		}
		if req.CategoryID != nil {
			if txType != catType {
				writeJSONError(w, http.StatusBadRequest, "selected transactions contain type incompatible with target category")
				return
			}
		}
		if req.PaymentMethodID != nil {
			if txType == "transfer" && (pmType != "asset" || (srcPMID.Valid && srcPMID.Int64 == *req.PaymentMethodID)) {
				writeJSONError(w, http.StatusBadRequest, "invalid target payment method for transfer transaction")
				return
			}
			if txType == "repayment" && pmType != "liability" {
				writeJSONError(w, http.StatusBadRequest, "repayment target must be a liability channel")
				return
			}
		}

		sets := make([]string, 0, 3)
		args := make([]any, 0, 4)
		if req.CategoryID != nil {
			sets = append(sets, "category_id = ?", "tag_id = ?")
			args = append(args, *req.CategoryID, *req.TagID)
		}
		if req.PaymentMethodID != nil {
			sets = append(sets, "payment_method_id = ?")
			args = append(args, *req.PaymentMethodID)
		}
		args = append(args, id)
		if _, err := tx.ExecContext(ctx, "UPDATE transactions SET "+strings.Join(sets, ", ")+" WHERE id = ?", args...); err != nil {
			writeJSONError(w, http.StatusInternalServerError, err.Error())
			return
		}
		updated++
	}

	if err := tx.Commit(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]int64{"updated": updated})
}

func (s *Server) handleRefundTransaction(w http.ResponseWriter, r *http.Request) {
	s.setTransactionRefund(w, r, true)
}

func (s *Server) handleCancelRefundTransaction(w http.ResponseWriter, r *http.Request) {
	s.setTransactionRefund(w, r, false)
}

// setTransactionRefund 执行全额/部分退款或撤销退款；两者共用守卫与响应。
func (s *Server) setTransactionRefund(w http.ResponseWriter, r *http.Request, refunded bool) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid id")
		return
	}

	existing, err := s.getTransactionByID(r, id)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			writeJSONError(w, http.StatusNotFound, "transaction not found")
			return
		}
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if existing.Type != "expense" && existing.Type != "income" {
		writeJSONError(w, http.StatusBadRequest, "only expense or income transactions can be refunded")
		return
	}

	if refunded {
		absAmountCents := existing.AmountCents
		if absAmountCents < 0 {
			absAmountCents = -absAmountCents
		}
		refundCents := absAmountCents

		// Optional partial refund payload: { "amount": 12.50 }; empty body defaults to full refund
		if r.Body != nil && r.ContentLength != 0 {
			var body struct {
				Amount *float64 `json:"amount"`
			}
			dec := json.NewDecoder(r.Body)
			if err := dec.Decode(&body); err != nil && !errors.Is(err, sql.ErrNoRows) && err.Error() != "EOF" {
				writeJSONError(w, http.StatusBadRequest, "invalid refund request body")
				return
			}
			if body.Amount != nil {
				if *body.Amount <= 0 {
					writeJSONError(w, http.StatusBadRequest, "refund amount must be greater than 0")
					return
				}
				refundCents = int64(math.Round(*body.Amount * 100))
				if refundCents <= 0 || refundCents > absAmountCents {
					writeJSONError(w, http.StatusBadRequest, "refund amount cannot exceed transaction amount")
					return
				}
			}
		}

		// COALESCE 保证幂等：重复全额退款不刷新首次退款时间
		_, err = s.db.ExecContext(
			r.Context(),
			"UPDATE transactions SET refunded_at = COALESCE(refunded_at, ?), refund_amount_cents = ? WHERE id = ?",
			time.Now().UTC().Format(time.RFC3339), refundCents, id,
		)
	} else {
		_, err = s.db.ExecContext(r.Context(), "UPDATE transactions SET refunded_at = NULL, refund_amount_cents = 0 WHERE id = ?", id)
	}
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to update refund state: "+err.Error())
		return
	}

	txItem, err := s.getTransactionByID(r, id)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}

	writeJSON(w, http.StatusOK, txItem)
}

func (s *Server) validateTransactionInput(r *http.Request, req *TransactionRequest) (int64, int64, string, string, error) {
	txType := strings.ToLower(strings.TrimSpace(req.Type))
	if txType == "" {
		if req.Amount < 0 {
			txType = "expense"
		} else {
			txType = "income"
		}
	}
	if txType != "expense" && txType != "income" && txType != "repayment" && txType != "transfer" {
		return 0, 0, "", "", badRequest("invalid transaction type, must be 'expense', 'income', 'repayment', or 'transfer'")
	}

	var feeCents int64
	if txType == "transfer" {
		if req.Fee < 0 {
			return 0, 0, "", "", badRequest("fee must not be negative")
		}
		feeCents = int64(math.Round(req.Fee * 100))
	} else {
		feeCents = 0
	}

	var amountCents int64
	if txType == "repayment" || txType == "transfer" {
		if req.Amount <= 0 {
			return 0, 0, "", "", badRequest(txType + " amount must be greater than 0")
		}
		amountCents = int64(math.Round(req.Amount * 100))
	} else if txType == "expense" {
		amountCents = -int64(math.Round(math.Abs(req.Amount) * 100))
		if amountCents == 0 {
			return 0, 0, "", "", badRequest("amount must not be 0")
		}
	} else {
		amountCents = int64(math.Round(math.Abs(req.Amount) * 100))
		if amountCents == 0 {
			return 0, 0, "", "", badRequest("amount must not be 0")
		}
	}

	req.Description = strings.TrimSpace(req.Description)
	if req.Description == "" {
		return 0, 0, "", "", badRequest("description cannot be empty")
	}

	// Validate target payment method exists
	var pmType string
	err := s.db.QueryRowContext(r.Context(), "SELECT type FROM payment_methods WHERE id = ?", req.PaymentMethodID).Scan(&pmType)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return 0, 0, "", "", badRequest("payment method does not exist")
		}
		return 0, 0, "", "", fmt.Errorf("failed to query payment method: %w", err)
	}

	if txType == "transfer" {
		if pmType != "asset" {
			return 0, 0, "", "", badRequest("transfer target must be an asset channel")
		}
		if req.SourcePaymentMethodID == nil || *req.SourcePaymentMethodID <= 0 {
			return 0, 0, "", "", badRequest("source payment method is required for transfer")
		}
		if req.PaymentMethodID == *req.SourcePaymentMethodID {
			return 0, 0, "", "", badRequest("source and target payment methods must be different")
		}
		var srcType string
		err := s.db.QueryRowContext(r.Context(), "SELECT type FROM payment_methods WHERE id = ?", *req.SourcePaymentMethodID).Scan(&srcType)
		if err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return 0, 0, "", "", badRequest("source payment method does not exist")
			}
			return 0, 0, "", "", fmt.Errorf("failed to query source payment method: %w", err)
		}
		if srcType != "asset" {
			return 0, 0, "", "", badRequest("source payment method must be an asset channel for transfer")
		}

		// Auto-bind system transfer category & tag if not specified
		if req.CategoryID <= 0 || req.TagID <= 0 {
			var sysCatStr, sysTagStr string
			_ = s.db.QueryRowContext(r.Context(), "SELECT value FROM system_meta WHERE key = 'system_category_transfer_id'").Scan(&sysCatStr)
			_ = s.db.QueryRowContext(r.Context(), "SELECT value FROM system_meta WHERE key = 'system_tag_transfer_id'").Scan(&sysTagStr)
			if catID, err := strconv.ParseInt(sysCatStr, 10, 64); err == nil && catID > 0 {
				req.CategoryID = catID
			}
			if tagID, err := strconv.ParseInt(sysTagStr, 10, 64); err == nil && tagID > 0 {
				req.TagID = tagID
			}
		}
	} else if txType == "repayment" {
		if pmType != "liability" {
			return 0, 0, "", "", badRequest("repayment target must be a liability channel")
		}
		if req.SourcePaymentMethodID != nil && *req.SourcePaymentMethodID > 0 {
			var srcType string
			err := s.db.QueryRowContext(r.Context(), "SELECT type FROM payment_methods WHERE id = ?", *req.SourcePaymentMethodID).Scan(&srcType)
			if err != nil {
				if errors.Is(err, sql.ErrNoRows) {
					return 0, 0, "", "", badRequest("source payment method does not exist")
				}
				return 0, 0, "", "", fmt.Errorf("failed to query source payment method: %w", err)
			}
			if srcType != "asset" {
				return 0, 0, "", "", badRequest("source payment method must be an asset channel")
			}
		} else {
			req.SourcePaymentMethodID = nil
		}

		// Auto-bind system repayment category & tag if not specified
		if req.CategoryID <= 0 || req.TagID <= 0 {
			var sysCatStr, sysTagStr string
			_ = s.db.QueryRowContext(r.Context(), "SELECT value FROM system_meta WHERE key = 'system_category_repayment_id'").Scan(&sysCatStr)
			_ = s.db.QueryRowContext(r.Context(), "SELECT value FROM system_meta WHERE key = 'system_tag_repayment_id'").Scan(&sysTagStr)
			if catID, err := strconv.ParseInt(sysCatStr, 10, 64); err == nil && catID > 0 {
				req.CategoryID = catID
			}
			if tagID, err := strconv.ParseInt(sysTagStr, 10, 64); err == nil && tagID > 0 {
				req.TagID = tagID
			}
		}
	} else {
		req.SourcePaymentMethodID = nil
	}

	// Validate category exists
	var catExists int
	err = s.db.QueryRowContext(r.Context(), "SELECT COUNT(1) FROM categories WHERE id = ?", req.CategoryID).Scan(&catExists)
	if err != nil {
		return 0, 0, "", "", fmt.Errorf("failed to query category: %w", err)
	}
	if catExists == 0 {
		return 0, 0, "", "", badRequest("category does not exist")
	}

	// Validate tag exists and belongs to the given category
	var tagBelongs int
	err = s.db.QueryRowContext(r.Context(), "SELECT COUNT(1) FROM tags WHERE id = ? AND category_id = ?", req.TagID, req.CategoryID).Scan(&tagBelongs)
	if err != nil {
		return 0, 0, "", "", fmt.Errorf("failed to query tag: %w", err)
	}
	if tagBelongs == 0 {
		return 0, 0, "", "", badRequest("tag does not belong to specified category")
	}

	// Validate/standardize transacted_at
	transactedAtStr := strings.TrimSpace(req.TransactedAt)
	var finalTransactedAt string
	if transactedAtStr == "" {
		finalTransactedAt = time.Now().UTC().Format(time.RFC3339)
	} else {
		parsedTime, err := parseFlexibleTime(transactedAtStr)
		if err != nil {
			return 0, 0, "", "", badRequest(fmt.Sprintf("invalid transacted_at: %v", err))
		}
		finalTransactedAt = parsedTime.UTC().Format(time.RFC3339)
	}

	return amountCents, feeCents, txType, finalTransactedAt, nil
}

func (s *Server) getTransactionByID(r *http.Request, id int64) (*Transaction, error) {
	return s.getTransactionByIDCtx(r.Context(), id)
}

func (s *Server) getTransactionByIDCtx(ctx context.Context, id int64) (*Transaction, error) {
	var item Transaction
	query := `
		SELECT t.id, t.type, t.amount_cents, t.fee_cents, t.description,
		       t.payment_method_id, COALESCE(pm.name, ''),
		       t.source_payment_method_id, COALESCE(spm.name, ''),
		       t.category_id, COALESCE(c.name, ''),
		       t.tag_id, COALESCE(tg.name, ''),
		       t.transacted_at, t.created_at, t.refunded_at, t.refund_amount_cents
		FROM transactions t
		LEFT JOIN payment_methods pm ON t.payment_method_id = pm.id
		LEFT JOIN payment_methods spm ON t.source_payment_method_id = spm.id
		LEFT JOIN categories c ON t.category_id = c.id
		LEFT JOIN tags tg ON t.tag_id = tg.id
		WHERE t.id = ?
	`
	var srcPMID sql.NullInt64
	var srcPMName sql.NullString
	var refundedAt sql.NullString
	err := s.db.QueryRowContext(ctx, query, id).Scan(
		&item.ID, &item.Type, &item.AmountCents, &item.FeeCents, &item.Description,
		&item.PaymentMethodID, &item.PaymentMethodName,
		&srcPMID, &srcPMName,
		&item.CategoryID, &item.CategoryName,
		&item.TagID, &item.TagName,
		&item.TransactedAt, &item.CreatedAt, &refundedAt, &item.RefundAmountCents,
	)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("transaction not found: %w", sql.ErrNoRows)
		}
		return nil, err
	}
	if srcPMID.Valid {
		val := srcPMID.Int64
		item.SourcePaymentMethodID = &val
	}
	if srcPMName.Valid {
		item.SourcePaymentMethodName = srcPMName.String
	}
	if refundedAt.Valid {
		val := refundedAt.String
		item.RefundedAt = &val
	}
	item.Amount = float64(item.AmountCents) / 100.0
	item.Fee = float64(item.FeeCents) / 100.0
	item.RefundAmount = float64(item.RefundAmountCents) / 100.0
	return &item, nil
}

func parseFlexibleTime(str string) (time.Time, error) {
	formats := []string{
		time.RFC3339Nano,
		time.RFC3339,
		"2006-01-02T15:04:05",
		"2006-01-02 15:04:05",
		"2006-01-02",
	}

	for _, format := range formats {
		if t, err := time.Parse(format, str); err == nil {
			return t, nil
		}
	}
	return time.Time{}, errors.New("unsupported time format")
}
