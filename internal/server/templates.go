package server

import (
	"database/sql"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"strconv"
	"strings"
)

type TransactionTemplate struct {
	ID                      int64   `json:"id"`
	Name                    string  `json:"name"`
	Type                    string  `json:"type"`
	AmountCents             int64   `json:"amount_cents"`
	Amount                  float64 `json:"amount"`
	FeeCents                int64   `json:"fee_cents"`
	Fee                     float64 `json:"fee"`
	Description             string  `json:"description"`
	PaymentMethodID         *int64  `json:"payment_method_id,omitempty"`
	PaymentMethodName       string  `json:"payment_method_name,omitempty"`
	SourcePaymentMethodID   *int64  `json:"source_payment_method_id,omitempty"`
	SourcePaymentMethodName string  `json:"source_payment_method_name,omitempty"`
	CategoryID              *int64  `json:"category_id,omitempty"`
	CategoryName            string  `json:"category_name,omitempty"`
	TagID                   *int64  `json:"tag_id,omitempty"`
	TagName                 string  `json:"tag_name,omitempty"`
	SortOrder               int     `json:"sort_order"`
	CreatedAt               string  `json:"created_at"`
}

type templateRequest struct {
	Name                  string  `json:"name"`
	Type                  string  `json:"type"`
	Amount                float64 `json:"amount"`
	Fee                   float64 `json:"fee"`
	Description           string  `json:"description"`
	PaymentMethodID       *int64  `json:"payment_method_id"`
	SourcePaymentMethodID *int64  `json:"source_payment_method_id"`
	CategoryID            *int64  `json:"category_id"`
	TagID                 *int64  `json:"tag_id"`
	SortOrder             int     `json:"sort_order"`
}

const templateSelectSQL = `
	SELECT tpl.id, tpl.name, tpl.type, tpl.amount_cents, tpl.fee_cents, tpl.description,
	       tpl.payment_method_id, COALESCE(pm.name, ''),
	       tpl.source_payment_method_id, COALESCE(spm.name, ''),
	       tpl.category_id, COALESCE(c.name, ''),
	       tpl.tag_id, COALESCE(tg.name, ''),
	       tpl.sort_order, tpl.created_at
	FROM transaction_templates tpl
	LEFT JOIN payment_methods pm ON tpl.payment_method_id = pm.id
	LEFT JOIN payment_methods spm ON tpl.source_payment_method_id = spm.id
	LEFT JOIN categories c ON tpl.category_id = c.id
	LEFT JOIN tags tg ON tpl.tag_id = tg.id
`

func scanTemplate(row rowScanner) (TransactionTemplate, error) {
	var tpl TransactionTemplate
	var pmID, srcPMID, catID, tagID sql.NullInt64
	err := row.Scan(
		&tpl.ID, &tpl.Name, &tpl.Type, &tpl.AmountCents, &tpl.FeeCents, &tpl.Description,
		&pmID, &tpl.PaymentMethodName,
		&srcPMID, &tpl.SourcePaymentMethodName,
		&catID, &tpl.CategoryName,
		&tagID, &tpl.TagName,
		&tpl.SortOrder, &tpl.CreatedAt,
	)
	if err != nil {
		return tpl, err
	}
	if pmID.Valid {
		v := pmID.Int64
		tpl.PaymentMethodID = &v
	}
	if srcPMID.Valid {
		v := srcPMID.Int64
		tpl.SourcePaymentMethodID = &v
	}
	if catID.Valid {
		v := catID.Int64
		tpl.CategoryID = &v
	}
	if tagID.Valid {
		v := tagID.Int64
		tpl.TagID = &v
	}
	tpl.Amount = float64(tpl.AmountCents) / 100.0
	tpl.Fee = float64(tpl.FeeCents) / 100.0
	return tpl, nil
}

func (s *Server) normalizeTemplateRequest(r *http.Request, req *templateRequest) (string, string, int64, int64, error) {
	name := strings.TrimSpace(req.Name)
	if name == "" {
		return "", "", 0, 0, badRequest("template name cannot be empty")
	}
	txType := strings.ToLower(strings.TrimSpace(req.Type))
	if txType == "" {
		txType = "expense"
	}
	if txType != "expense" && txType != "income" && txType != "repayment" && txType != "transfer" {
		return "", "", 0, 0, badRequest("invalid transaction type")
	}
	if req.Amount < 0 {
		return "", "", 0, 0, badRequest("amount cannot be negative")
	}
	if req.Fee < 0 {
		return "", "", 0, 0, badRequest("fee cannot be negative")
	}
	amountCents := int64(math.Round(req.Amount * 100))
	feeCents := int64(0)
	if txType == "transfer" {
		feeCents = int64(math.Round(req.Fee * 100))
	}
	req.Description = strings.TrimSpace(req.Description)
	if req.PaymentMethodID != nil && *req.PaymentMethodID <= 0 {
		req.PaymentMethodID = nil
	}
	if req.SourcePaymentMethodID != nil && *req.SourcePaymentMethodID <= 0 {
		req.SourcePaymentMethodID = nil
	}
	if req.CategoryID != nil && *req.CategoryID <= 0 {
		req.CategoryID = nil
	}
	if req.TagID != nil && *req.TagID <= 0 {
		req.TagID = nil
	}
	if req.PaymentMethodID != nil {
		var exists int
		if err := s.db.QueryRowContext(r.Context(), "SELECT COUNT(1) FROM payment_methods WHERE id = ?", *req.PaymentMethodID).Scan(&exists); err != nil {
			return "", "", 0, 0, err
		}
		if exists == 0 {
			return "", "", 0, 0, badRequest("payment method does not exist")
		}
	}
	if req.SourcePaymentMethodID != nil {
		var exists int
		if err := s.db.QueryRowContext(r.Context(), "SELECT COUNT(1) FROM payment_methods WHERE id = ?", *req.SourcePaymentMethodID).Scan(&exists); err != nil {
			return "", "", 0, 0, err
		}
		if exists == 0 {
			return "", "", 0, 0, badRequest("source payment method does not exist")
		}
	}
	if req.CategoryID != nil {
		var exists int
		if err := s.db.QueryRowContext(r.Context(), "SELECT COUNT(1) FROM categories WHERE id = ?", *req.CategoryID).Scan(&exists); err != nil {
			return "", "", 0, 0, err
		}
		if exists == 0 {
			return "", "", 0, 0, badRequest("category does not exist")
		}
	}
	if req.TagID != nil {
		if req.CategoryID == nil {
			return "", "", 0, 0, badRequest("category_id is required when tag_id is specified")
		}
		var exists int
		if err := s.db.QueryRowContext(r.Context(), "SELECT COUNT(1) FROM tags WHERE id = ? AND category_id = ?", *req.TagID, *req.CategoryID).Scan(&exists); err != nil {
			return "", "", 0, 0, err
		}
		if exists == 0 {
			return "", "", 0, 0, badRequest("tag does not belong to specified category")
		}
	}
	return name, txType, amountCents, feeCents, nil
}

func (s *Server) handleListTemplates(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.QueryContext(r.Context(), templateSelectSQL+" ORDER BY tpl.sort_order ASC, tpl.id ASC")
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer rows.Close()

	list := make([]TransactionTemplate, 0)
	for rows.Next() {
		tpl, err := scanTemplate(rows)
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, err.Error())
			return
		}
		list = append(list, tpl)
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) handleCreateTemplate(w http.ResponseWriter, r *http.Request) {
	var req templateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	name, txType, amountCents, feeCents, err := s.normalizeTemplateRequest(r, &req)
	if err != nil {
		var brErr *badRequestError
		if errors.As(err, &brErr) {
			writeJSONError(w, http.StatusBadRequest, brErr.Error())
		} else {
			writeJSONError(w, http.StatusInternalServerError, err.Error())
		}
		return
	}

	res, err := s.db.ExecContext(r.Context(), `
		INSERT INTO transaction_templates (name, type, amount_cents, fee_cents, description, payment_method_id, source_payment_method_id, category_id, tag_id, sort_order)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, name, txType, amountCents, feeCents, req.Description, req.PaymentMethodID, req.SourcePaymentMethodID, req.CategoryID, req.TagID, req.SortOrder)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to create template: "+err.Error())
		return
	}
	id, _ := res.LastInsertId()
	tpl, err := scanTemplate(s.db.QueryRowContext(r.Context(), templateSelectSQL+" WHERE tpl.id = ?", id))
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, tpl)
}

func (s *Server) handleUpdateTemplate(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid id")
		return
	}
	var req templateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	name, txType, amountCents, feeCents, err := s.normalizeTemplateRequest(r, &req)
	if err != nil {
		var brErr *badRequestError
		if errors.As(err, &brErr) {
			writeJSONError(w, http.StatusBadRequest, brErr.Error())
		} else {
			writeJSONError(w, http.StatusInternalServerError, err.Error())
		}
		return
	}
	res, err := s.db.ExecContext(r.Context(), `
		UPDATE transaction_templates
		SET name = ?, type = ?, amount_cents = ?, fee_cents = ?, description = ?, payment_method_id = ?, source_payment_method_id = ?, category_id = ?, tag_id = ?, sort_order = ?
		WHERE id = ?
	`, name, txType, amountCents, feeCents, req.Description, req.PaymentMethodID, req.SourcePaymentMethodID, req.CategoryID, req.TagID, req.SortOrder, id)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "template not found")
		return
	}
	tpl, err := scanTemplate(s.db.QueryRowContext(r.Context(), templateSelectSQL+" WHERE tpl.id = ?", id))
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, tpl)
}

func (s *Server) handleDeleteTemplate(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid id")
		return
	}
	res, err := s.db.ExecContext(r.Context(), "DELETE FROM transaction_templates WHERE id = ?", id)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeJSONError(w, http.StatusNotFound, "template not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"success": true})
}
