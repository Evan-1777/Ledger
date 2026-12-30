package server

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

func txTypeLabelCN(t string) string {
	switch t {
	case "income":
		return "收入"
	case "transfer":
		return "转账"
	case "repayment":
		return "还款"
	default:
		return "支出"
	}
}

func (s *Server) handleExportTransactionsCSV(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	query := `
		SELECT
			t.id, t.type, t.amount_cents, COALESCE(t.fee_cents, 0),
			COALESCE(t.refund_amount_cents, 0), t.refunded_at,
			t.description,
			COALESCE(c.name, ''), COALESCE(tg.name, ''),
			COALESCE(pm.name, ''), COALESCE(spm.name, ''),
			t.transacted_at
		FROM transactions t
		LEFT JOIN categories c ON t.category_id = c.id
		LEFT JOIN tags tg ON t.tag_id = tg.id
		LEFT JOIN payment_methods pm ON t.payment_method_id = pm.id
		LEFT JOIN payment_methods spm ON t.source_payment_method_id = spm.id
		ORDER BY t.transacted_at DESC, t.id DESC
	`
	rows, err := s.db.QueryContext(ctx, query)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to query transactions for export")
		return
	}
	defer rows.Close()

	var buf bytes.Buffer
	// UTF-8 BOM for Microsoft Excel compatibility with Chinese characters
	buf.Write([]byte{0xEF, 0xBB, 0xBF})
	cw := csv.NewWriter(&buf)
	_ = cw.Write([]string{
		"ID", "交易时间", "类型", "金额(元)", "退款金额(元)", "净额(元)",
		"手续费(元)", "分类", "细分标签", "支付渠道", "来源渠道", "备注", "退款状态",
	})

	for rows.Next() {
		var (
			id              int64
			txType          string
			amountCents     int64
			feeCents        int64
			refundCents     int64
			refundedAt      *string
			description     string
			catName         string
			tagName         string
			pmName          string
			sourcePmName    string
			transactedAtStr string
		)
		if err := rows.Scan(
			&id, &txType, &amountCents, &feeCents, &refundCents, &refundedAt,
			&description, &catName, &tagName, &pmName, &sourcePmName, &transactedAtStr,
		); err != nil {
			writeJSONError(w, http.StatusInternalServerError, "failed to scan transaction row")
			return
		}

		absAmount := amountCents
		if absAmount < 0 {
			absAmount = -absAmount
		}
		if refundCents <= 0 && refundedAt != nil && *refundedAt != "" {
			refundCents = absAmount
		}
		netCents := absAmount - refundCents
		if netCents < 0 {
			netCents = 0
		}
		if amountCents < 0 {
			netCents = -netCents
		}

		refundStatus := ""
		if refundCents >= absAmount && absAmount > 0 {
			refundStatus = "已全额退款"
		} else if refundCents > 0 {
			refundStatus = "部分退款"
		}

		_ = cw.Write([]string{
			fmt.Sprintf("%d", id),
			transactedAtStr,
			txTypeLabelCN(txType),
			fmt.Sprintf("%.2f", float64(amountCents)/100.0),
			fmt.Sprintf("%.2f", float64(refundCents)/100.0),
			fmt.Sprintf("%.2f", float64(netCents)/100.0),
			fmt.Sprintf("%.2f", float64(feeCents)/100.0),
			csvSafeCell(catName),
			csvSafeCell(tagName),
			csvSafeCell(pmName),
			csvSafeCell(sourcePmName),
			csvSafeCell(description),
			refundStatus,
		})
	}
	if err := rows.Err(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed while reading transactions")
		return
	}
	cw.Flush()
	if err := cw.Error(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to encode csv")
		return
	}

	filename := fmt.Sprintf("ledger-transactions-%s.csv", time.Now().Format("20060102"))
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(buf.Bytes())
}

type backupPayload struct {
	Version            int                   `json:"version"`
	ExportedAt         string                `json:"exported_at"`
	ExchangeRate       ExchangeRate          `json:"exchange_rate"`
	PaymentMethods     []PaymentMethod       `json:"payment_methods"`
	Categories         []Category            `json:"categories"`
	Templates          []TransactionTemplate `json:"templates"`
	SubscriptionGroups []SubscriptionGroup   `json:"subscription_groups"`
	Subscriptions      []Subscription        `json:"subscriptions"`
	Transactions       []Transaction         `json:"transactions"`
}

func (s *Server) handleExportBackupJSON(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	// 1. Exchange rate
	rate, err := s.readExchangeRate(ctx)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to read exchange rate")
		return
	}

	// 2. Payment methods
	pmRows, err := s.db.QueryContext(ctx, `
		SELECT id, name, sort_order, type, initial_balance_cents, credit_limit_cents, created_at
		FROM payment_methods ORDER BY sort_order ASC, id ASC
	`)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to query payment methods")
		return
	}
	pms := make([]PaymentMethod, 0)
	for pmRows.Next() {
		var pm PaymentMethod
		var initCents, limitCents int64
		if err := pmRows.Scan(&pm.ID, &pm.Name, &pm.SortOrder, &pm.Type, &initCents, &limitCents, &pm.CreatedAt); err != nil {
			pmRows.Close()
			writeJSONError(w, http.StatusInternalServerError, "failed to scan payment method")
			return
		}
		pm.InitialBalance = float64(initCents) / 100.0
		pm.CreditLimit = float64(limitCents) / 100.0
		pms = append(pms, pm)
	}
	if err := pmRows.Err(); err != nil {
		pmRows.Close()
		writeHandlerErr(w, err, "failed to read payment methods")
		return
	}
	pmRows.Close()

	// 3. Categories with nested tags
	catRows, err := s.db.QueryContext(ctx, `
		SELECT id, name, type, exclude_from_stats, sort_order, created_at
		FROM categories ORDER BY sort_order ASC, id ASC
	`)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to query categories")
		return
	}
	cats := make([]Category, 0)
	catIdx := make(map[int64]int)
	for catRows.Next() {
		var c Category
		var excl int
		if err := catRows.Scan(&c.ID, &c.Name, &c.Type, &excl, &c.SortOrder, &c.CreatedAt); err != nil {
			catRows.Close()
			writeJSONError(w, http.StatusInternalServerError, "failed to scan category")
			return
		}
		c.ExcludeFromStats = excl != 0
		c.Tags = make([]Tag, 0)
		catIdx[c.ID] = len(cats)
		cats = append(cats, c)
	}
	if err := catRows.Err(); err != nil {
		catRows.Close()
		writeHandlerErr(w, err, "failed to read categories")
		return
	}
	catRows.Close()

	tagRows, err := s.db.QueryContext(ctx, `
		SELECT id, category_id, name, sort_order, created_at
		FROM tags ORDER BY sort_order ASC, id ASC
	`)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to query tags")
		return
	}
	for tagRows.Next() {
		var tg Tag
		if err := tagRows.Scan(&tg.ID, &tg.CategoryID, &tg.Name, &tg.SortOrder, &tg.CreatedAt); err != nil {
			tagRows.Close()
			writeJSONError(w, http.StatusInternalServerError, "failed to scan tag")
			return
		}
		if idx, ok := catIdx[tg.CategoryID]; ok {
			cats[idx].Tags = append(cats[idx].Tags, tg)
		}
	}
	if err := tagRows.Err(); err != nil {
		tagRows.Close()
		writeHandlerErr(w, err, "failed to read tags")
		return
	}
	tagRows.Close()

	// 4. Templates
	tplRows, err := s.db.QueryContext(ctx, templateSelectSQL+` ORDER BY tpl.sort_order ASC, tpl.id ASC`)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to query templates")
		return
	}
	tpls := make([]TransactionTemplate, 0)
	for tplRows.Next() {
		tpl, err := scanTemplate(tplRows)
		if err != nil {
			tplRows.Close()
			writeJSONError(w, http.StatusInternalServerError, "failed to scan template")
			return
		}
		tpls = append(tpls, tpl)
	}
	if err := tplRows.Err(); err != nil {
		tplRows.Close()
		writeHandlerErr(w, err, "failed to read templates")
		return
	}
	tplRows.Close()

	// 5. Subscription groups & subscriptions
	sgRows, err := s.db.QueryContext(ctx, `
		SELECT id, name, sort_order, created_at
		FROM subscription_groups ORDER BY sort_order ASC, id ASC
	`)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to query subscription groups")
		return
	}
	sgs := make([]SubscriptionGroup, 0)
	for sgRows.Next() {
		var sg SubscriptionGroup
		if err := sgRows.Scan(&sg.ID, &sg.Name, &sg.SortOrder, &sg.CreatedAt); err != nil {
			sgRows.Close()
			writeJSONError(w, http.StatusInternalServerError, "failed to scan subscription group")
			return
		}
		sgs = append(sgs, sg)
	}
	if err := sgRows.Err(); err != nil {
		sgRows.Close()
		writeHandlerErr(w, err, "failed to read subscription groups")
		return
	}
	sgRows.Close()

	subRows, err := s.db.QueryContext(ctx, `
		SELECT id, group_id, name, amount_cents, billing_day, billing_cycle, billing_month,
			status, currency, sort_order, category_id, tag_id, payment_method_id, last_recorded_at, created_at
		FROM subscriptions ORDER BY sort_order ASC, id ASC
	`)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to query subscriptions")
		return
	}
	subs := make([]Subscription, 0)
	for subRows.Next() {
		var sub Subscription
		if err := subRows.Scan(
			&sub.ID, &sub.GroupID, &sub.Name, &sub.AmountCents, &sub.BillingDay,
			&sub.BillingCycle, &sub.BillingMonth, &sub.Status, &sub.Currency,
			&sub.SortOrder, &sub.CategoryID, &sub.TagID, &sub.PaymentMethodID,
			&sub.LastRecordedAt, &sub.CreatedAt,
		); err != nil {
			subRows.Close()
			writeJSONError(w, http.StatusInternalServerError, "failed to scan subscription")
			return
		}
		sub.Amount = float64(sub.AmountCents) / 100.0
		subs = append(subs, sub)
	}
	if err := subRows.Err(); err != nil {
		subRows.Close()
		writeHandlerErr(w, err, "failed to read subscriptions")
		return
	}
	subRows.Close()

	// 6. All transactions
	txRows, err := s.db.QueryContext(ctx, `
		SELECT
			t.id, t.type, t.amount_cents, COALESCE(t.fee_cents, 0),
			t.description, t.payment_method_id, COALESCE(pm.name, ''),
			t.source_payment_method_id, COALESCE(spm.name, ''),
			t.category_id, COALESCE(c.name, ''),
			t.tag_id, COALESCE(tg.name, ''),
			t.transacted_at, t.created_at, t.refunded_at,
			COALESCE(t.refund_amount_cents, 0)
		FROM transactions t
		LEFT JOIN payment_methods pm ON t.payment_method_id = pm.id
		LEFT JOIN payment_methods spm ON t.source_payment_method_id = spm.id
		LEFT JOIN categories c ON t.category_id = c.id
		LEFT JOIN tags tg ON t.tag_id = tg.id
		ORDER BY t.transacted_at DESC, t.id DESC
	`)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to query transactions")
		return
	}
	txs := make([]Transaction, 0)
	for txRows.Next() {
		var tx Transaction
		var refundCents int64
		if err := txRows.Scan(
			&tx.ID, &tx.Type, &tx.AmountCents, &tx.FeeCents,
			&tx.Description, &tx.PaymentMethodID, &tx.PaymentMethodName,
			&tx.SourcePaymentMethodID, &tx.SourcePaymentMethodName,
			&tx.CategoryID, &tx.CategoryName,
			&tx.TagID, &tx.TagName,
			&tx.TransactedAt, &tx.CreatedAt, &tx.RefundedAt,
			&refundCents,
		); err != nil {
			txRows.Close()
			writeJSONError(w, http.StatusInternalServerError, "failed to scan transaction")
			return
		}
		tx.Amount = float64(tx.AmountCents) / 100.0
		tx.Fee = float64(tx.FeeCents) / 100.0
		if refundCents <= 0 && tx.RefundedAt != nil && *tx.RefundedAt != "" {
			if tx.AmountCents < 0 {
				refundCents = -tx.AmountCents
			} else {
				refundCents = tx.AmountCents
			}
		}
		tx.RefundAmountCents = refundCents
		tx.RefundAmount = float64(refundCents) / 100.0
		txs = append(txs, tx)
	}
	if err := txRows.Err(); err != nil {
		txRows.Close()
		writeHandlerErr(w, err, "failed to read transactions")
		return
	}
	txRows.Close()

	payload := backupPayload{
		Version:            1,
		ExportedAt:         time.Now().UTC().Format(time.RFC3339),
		ExchangeRate:       rate,
		PaymentMethods:     pms,
		Categories:         cats,
		Templates:          tpls,
		SubscriptionGroups: sgs,
		Subscriptions:      subs,
		Transactions:       txs,
	}

	raw, err := json.MarshalIndent(payload, "", "  ")
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to encode backup json")
		return
	}

	filename := fmt.Sprintf("ledger-backup-%s.json", time.Now().Format("20060102"))
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(raw)
}

func (s *Server) handleExportBackupDB(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	// Use a private 0700 temp directory so VACUUM INTO avoids TOCTOU races in shared /tmp.
	tmpDir, err := os.MkdirTemp("", "ledger-backup-*")
	if err != nil {
		writeHandlerErr(w, err, "failed to prepare backup file")
		return
	}
	defer os.RemoveAll(tmpDir)
	tmpPath := filepath.Join(tmpDir, "backup.db")

	if _, err := s.db.ExecContext(ctx, `VACUUM INTO ?`, tmpPath); err != nil {
		writeHandlerErr(w, err, "failed to create consistent database backup")
		return
	}

	f, err := os.Open(tmpPath)
	if err != nil {
		writeHandlerErr(w, err, "failed to read database backup")
		return
	}
	defer f.Close()

	filename := fmt.Sprintf("ledger-backup-%s.db", time.Now().Format("20060102"))
	w.Header().Set("Content-Type", "application/vnd.sqlite3")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, f)
}
