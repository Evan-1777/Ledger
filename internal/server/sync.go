package server

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	stdpath "path"
	"strconv"
	"strings"
	"time"
)

// SyncStateResponse is returned by GET /api/sync/state for lightweight revision checks.
type SyncStateResponse struct {
	Revision   int64          `json:"revision"`
	ServerTime string         `json:"server_time"`
	Counts     map[string]int `json:"counts"`
}

// SyncSnapshotRow types mirror SQLite rows verbatim so local replicas match the VPS exactly.
type SyncCategoryRow struct {
	ID               int64  `json:"id"`
	Name             string `json:"name"`
	SortOrder        int    `json:"sort_order"`
	Type             string `json:"type"`
	ExcludeFromStats int    `json:"exclude_from_stats"`
	CreatedAt        string `json:"created_at"`
}

type SyncTagRow struct {
	ID         int64  `json:"id"`
	CategoryID int64  `json:"category_id"`
	Name       string `json:"name"`
	SortOrder  int    `json:"sort_order"`
	CreatedAt  string `json:"created_at"`
}

type SyncPaymentMethodRow struct {
	ID                  int64  `json:"id"`
	Name                string `json:"name"`
	SortOrder           int    `json:"sort_order"`
	Type                string `json:"type"`
	InitialBalanceCents int64  `json:"initial_balance_cents"`
	CreditLimitCents    int64  `json:"credit_limit_cents"`
	CreatedAt           string `json:"created_at"`
}

type SyncTransactionRow struct {
	ID                    int64   `json:"id"`
	AmountCents           int64   `json:"amount_cents"`
	Description           string  `json:"description"`
	PaymentMethodID       int64   `json:"payment_method_id"`
	CategoryID            int64   `json:"category_id"`
	TagID                 int64   `json:"tag_id"`
	TransactedAt          string  `json:"transacted_at"`
	Type                  string  `json:"type"`
	SourcePaymentMethodID *int64  `json:"source_payment_method_id"`
	FeeCents              int64   `json:"fee_cents"`
	RefundedAt            *string `json:"refunded_at"`
	RefundAmountCents     int64   `json:"refund_amount_cents"`
	CreatedAt             string  `json:"created_at"`
}

type SyncTemplateRow struct {
	ID                    int64  `json:"id"`
	Name                  string `json:"name"`
	Type                  string `json:"type"`
	AmountCents           int64  `json:"amount_cents"`
	FeeCents              int64  `json:"fee_cents"`
	Description           string `json:"description"`
	PaymentMethodID       *int64 `json:"payment_method_id"`
	SourcePaymentMethodID *int64 `json:"source_payment_method_id"`
	CategoryID            *int64 `json:"category_id"`
	TagID                 *int64 `json:"tag_id"`
	SortOrder             int    `json:"sort_order"`
	CreatedAt             string `json:"created_at"`
}

type SyncSubscriptionGroupRow struct {
	ID        int64  `json:"id"`
	Name      string `json:"name"`
	SortOrder int    `json:"sort_order"`
	CreatedAt string `json:"created_at"`
}

type SyncSubscriptionRow struct {
	ID              int64   `json:"id"`
	GroupID         *int64  `json:"group_id"`
	Name            string  `json:"name"`
	AmountCents     int64   `json:"amount_cents"`
	BillingDay      int     `json:"billing_day"`
	Status          string  `json:"status"`
	Currency        string  `json:"currency"`
	SortOrder       int     `json:"sort_order"`
	BillingCycle    string  `json:"billing_cycle"`
	BillingMonth    *int    `json:"billing_month"`
	CategoryID      *int64  `json:"category_id"`
	TagID           *int64  `json:"tag_id"`
	PaymentMethodID *int64  `json:"payment_method_id"`
	LastRecordedAt  *string `json:"last_recorded_at"`
	CreatedAt       string  `json:"created_at"`
}

type SyncBudgetRow struct {
	ID          int64  `json:"id"`
	CategoryID  *int64 `json:"category_id"`
	AmountCents int64  `json:"amount_cents"`
	UpdatedAt   string `json:"updated_at"`
}

// SyncSnapshot carries a complete consistent replica of the ledger database.
// ponytail: full snapshot pull assumes personal ledger scale (< 50k rows); upgrade to cursor-based delta pull if scale exceeds personal use.
type SyncSnapshot struct {
	Revision             int64                      `json:"revision"`
	ServerTime           string                     `json:"server_time"`
	Categories           []SyncCategoryRow          `json:"categories"`
	Tags                 []SyncTagRow               `json:"tags"`
	PaymentMethods       []SyncPaymentMethodRow     `json:"payment_methods"`
	Transactions         []SyncTransactionRow       `json:"transactions"`
	TransactionTemplates []SyncTemplateRow          `json:"transaction_templates"`
	SubscriptionGroups   []SyncSubscriptionGroupRow `json:"subscription_groups"`
	Subscriptions        []SyncSubscriptionRow      `json:"subscriptions"`
	Budgets              []SyncBudgetRow            `json:"budgets"`
	SystemMeta           map[string]string          `json:"system_meta"`
}

// SyncOp represents one offline client mutation queued for idempotent replay on the VPS.
type SyncOp struct {
	OpID    string          `json:"op_id"`
	Method  string          `json:"method"`
	Path    string          `json:"path"`
	Body    json.RawMessage `json:"body,omitempty"`
	LocalID int64           `json:"local_id,omitempty"`
}

type SyncPushRequest struct {
	Ops []SyncOp `json:"ops"`
}

type SyncOpResult struct {
	OpID       string `json:"op_id"`
	Status     string `json:"status"` // "applied", "duplicate", "failed"
	StatusCode int    `json:"status_code"`
	RemoteID   int64  `json:"remote_id,omitempty"`
	Error      string `json:"error,omitempty"`
}

type SyncPushResponse struct {
	Revision int64          `json:"revision"`
	Results  []SyncOpResult `json:"results"`
}

func (s *Server) currentSyncRevision() (int64, error) {
	if s.db == nil {
		return 0, nil
	}
	var raw string
	err := s.db.QueryRow("SELECT value FROM system_meta WHERE key = 'sync_revision'").Scan(&raw)
	if err == sql.ErrNoRows {
		return 1, nil
	}
	if err != nil {
		return 0, err
	}
	rev, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || rev < 1 {
		return 1, nil
	}
	return rev, nil
}

func (s *Server) bumpSyncRevision() (int64, error) {
	if s.db == nil {
		return 0, nil
	}
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()

	var current int64 = 1
	var raw string
	if err := tx.QueryRow("SELECT value FROM system_meta WHERE key = 'sync_revision'").Scan(&raw); err == nil {
		if parsed, parseErr := strconv.ParseInt(raw, 10, 64); parseErr == nil && parsed >= 1 {
			current = parsed
		}
	}
	next := current + 1
	if _, err := tx.Exec("INSERT OR REPLACE INTO system_meta (key, value) VALUES ('sync_revision', ?)", strconv.FormatInt(next, 10)); err != nil {
		return 0, err
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return next, nil
}

func cleanSyncPath(raw string) string {
	base := strings.SplitN(raw, "?", 2)[0]
	if base == "" {
		return ""
	}
	return stdpath.Clean(base)
}

func isSyncTrackableMutation(method, path string) bool {
	if method != http.MethodPost && method != http.MethodPut && method != http.MethodDelete {
		return false
	}
	clean := cleanSyncPath(path)
	if !strings.HasPrefix(clean, "/api/") {
		return false
	}
	if strings.HasPrefix(clean, "/api/auth/") || strings.HasPrefix(clean, "/api/sync/") || strings.HasPrefix(clean, "/api/mobile/") {
		return false
	}
	return true
}

// IsSyncReplayAllowed reports whether an API mutation may be queued on mobile and replayed on the VPS.
func IsSyncReplayAllowed(method, path string) bool {
	if !isSyncTrackableMutation(method, path) {
		return false
	}
	clean := cleanSyncPath(path)
	// Reject server-side external fetches and bulk CSV imports during offline replay.
	if clean == "/api/exchange-rate/sync" || clean == "/api/import/transactions.csv" {
		return false
	}
	return true
}

type statusCaptureWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusCaptureWriter) WriteHeader(code int) {
	w.status = code
	w.ResponseWriter.WriteHeader(code)
}

func (s *Server) handleSyncState(w http.ResponseWriter, r *http.Request) {
	rev, err := s.currentSyncRevision()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to read sync revision")
		return
	}

	tables := []string{
		"categories", "tags", "payment_methods", "transactions",
		"transaction_templates", "subscription_groups", "subscriptions", "budgets",
	}
	counts := make(map[string]int, len(tables))
	for _, tbl := range tables {
		var c int
		if err := s.db.QueryRowContext(r.Context(), "SELECT COUNT(*) FROM "+tbl).Scan(&c); err != nil {
			writeHandlerErr(w, err, "failed to query counts")
			return
		}
		counts[tbl] = c
	}

	writeJSON(w, http.StatusOK, SyncStateResponse{
		Revision:   rev,
		ServerTime: time.Now().UTC().Format(time.RFC3339),
		Counts:     counts,
	})
}

func (s *Server) handleSyncSnapshot(w http.ResponseWriter, r *http.Request) {
	snap, err := s.BuildSyncSnapshot()
	if err != nil {
		writeHandlerErr(w, err, "failed to build snapshot")
		return
	}
	writeJSON(w, http.StatusOK, snap)
}

// BuildSyncSnapshot exports all business tables and sync-relevant metadata in one consistent transaction.
func (s *Server) BuildSyncSnapshot() (*SyncSnapshot, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	rev := int64(1)
	var revStr string
	if err := tx.QueryRow("SELECT value FROM system_meta WHERE key = 'sync_revision'").Scan(&revStr); err == nil {
		if parsed, parseErr := strconv.ParseInt(revStr, 10, 64); parseErr == nil && parsed >= 1 {
			rev = parsed
		}
	}

	snap := &SyncSnapshot{
		Revision:             rev,
		ServerTime:           time.Now().UTC().Format(time.RFC3339),
		Categories:           make([]SyncCategoryRow, 0),
		Tags:                 make([]SyncTagRow, 0),
		PaymentMethods:       make([]SyncPaymentMethodRow, 0),
		Transactions:         make([]SyncTransactionRow, 0),
		TransactionTemplates: make([]SyncTemplateRow, 0),
		SubscriptionGroups:   make([]SyncSubscriptionGroupRow, 0),
		Subscriptions:        make([]SyncSubscriptionRow, 0),
		Budgets:              make([]SyncBudgetRow, 0),
		SystemMeta:           make(map[string]string),
	}

	// categories
	if rows, err := tx.Query("SELECT id, name, sort_order, type, exclude_from_stats, COALESCE(created_at, '') FROM categories ORDER BY id"); err != nil {
		return nil, err
	} else {
		for rows.Next() {
			var r SyncCategoryRow
			if err := rows.Scan(&r.ID, &r.Name, &r.SortOrder, &r.Type, &r.ExcludeFromStats, &r.CreatedAt); err != nil {
				rows.Close()
				return nil, err
			}
			snap.Categories = append(snap.Categories, r)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, err
		}
		rows.Close()
	}

	// tags
	if rows, err := tx.Query("SELECT id, category_id, name, sort_order, COALESCE(created_at, '') FROM tags ORDER BY id"); err != nil {
		return nil, err
	} else {
		for rows.Next() {
			var r SyncTagRow
			if err := rows.Scan(&r.ID, &r.CategoryID, &r.Name, &r.SortOrder, &r.CreatedAt); err != nil {
				rows.Close()
				return nil, err
			}
			snap.Tags = append(snap.Tags, r)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, err
		}
		rows.Close()
	}

	// payment_methods
	if rows, err := tx.Query("SELECT id, name, sort_order, type, initial_balance_cents, credit_limit_cents, COALESCE(created_at, '') FROM payment_methods ORDER BY id"); err != nil {
		return nil, err
	} else {
		for rows.Next() {
			var r SyncPaymentMethodRow
			if err := rows.Scan(&r.ID, &r.Name, &r.SortOrder, &r.Type, &r.InitialBalanceCents, &r.CreditLimitCents, &r.CreatedAt); err != nil {
				rows.Close()
				return nil, err
			}
			snap.PaymentMethods = append(snap.PaymentMethods, r)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, err
		}
		rows.Close()
	}

	// transactions
	if rows, err := tx.Query(`SELECT id, amount_cents, description, payment_method_id, category_id, tag_id,
		transacted_at, type, source_payment_method_id, fee_cents, refunded_at, refund_amount_cents, COALESCE(created_at, '')
		FROM transactions ORDER BY id`); err != nil {
		return nil, err
	} else {
		for rows.Next() {
			var r SyncTransactionRow
			var srcPM sql.NullInt64
			var refundedAt sql.NullString
			if err := rows.Scan(&r.ID, &r.AmountCents, &r.Description, &r.PaymentMethodID, &r.CategoryID, &r.TagID,
				&r.TransactedAt, &r.Type, &srcPM, &r.FeeCents, &refundedAt, &r.RefundAmountCents, &r.CreatedAt); err != nil {
				rows.Close()
				return nil, err
			}
			if srcPM.Valid {
				v := srcPM.Int64
				r.SourcePaymentMethodID = &v
			}
			if refundedAt.Valid {
				v := refundedAt.String
				r.RefundedAt = &v
			}
			snap.Transactions = append(snap.Transactions, r)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, err
		}
		rows.Close()
	}

	// transaction_templates
	if rows, err := tx.Query(`SELECT id, name, type, amount_cents, fee_cents, description,
		payment_method_id, source_payment_method_id, category_id, tag_id, sort_order, COALESCE(created_at, '')
		FROM transaction_templates ORDER BY id`); err != nil {
		return nil, err
	} else {
		for rows.Next() {
			var r SyncTemplateRow
			var pm, spm, cat, tag sql.NullInt64
			if err := rows.Scan(&r.ID, &r.Name, &r.Type, &r.AmountCents, &r.FeeCents, &r.Description,
				&pm, &spm, &cat, &tag, &r.SortOrder, &r.CreatedAt); err != nil {
				rows.Close()
				return nil, err
			}
			if pm.Valid {
				v := pm.Int64
				r.PaymentMethodID = &v
			}
			if spm.Valid {
				v := spm.Int64
				r.SourcePaymentMethodID = &v
			}
			if cat.Valid {
				v := cat.Int64
				r.CategoryID = &v
			}
			if tag.Valid {
				v := tag.Int64
				r.TagID = &v
			}
			snap.TransactionTemplates = append(snap.TransactionTemplates, r)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, err
		}
		rows.Close()
	}

	// subscription_groups
	if rows, err := tx.Query("SELECT id, name, sort_order, COALESCE(created_at, '') FROM subscription_groups ORDER BY id"); err != nil {
		return nil, err
	} else {
		for rows.Next() {
			var r SyncSubscriptionGroupRow
			if err := rows.Scan(&r.ID, &r.Name, &r.SortOrder, &r.CreatedAt); err != nil {
				rows.Close()
				return nil, err
			}
			snap.SubscriptionGroups = append(snap.SubscriptionGroups, r)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, err
		}
		rows.Close()
	}

	// subscriptions
	if rows, err := tx.Query(`SELECT id, group_id, name, amount_cents, billing_day, status, currency,
		sort_order, billing_cycle, billing_month, category_id, tag_id, payment_method_id, last_recorded_at, COALESCE(created_at, '')
		FROM subscriptions ORDER BY id`); err != nil {
		return nil, err
	} else {
		for rows.Next() {
			var r SyncSubscriptionRow
			var gid, bm, cat, tag, pm sql.NullInt64
			var lastRec sql.NullString
			if err := rows.Scan(&r.ID, &gid, &r.Name, &r.AmountCents, &r.BillingDay, &r.Status, &r.Currency,
				&r.SortOrder, &r.BillingCycle, &bm, &cat, &tag, &pm, &lastRec, &r.CreatedAt); err != nil {
				rows.Close()
				return nil, err
			}
			if gid.Valid {
				v := gid.Int64
				r.GroupID = &v
			}
			if bm.Valid {
				v := int(bm.Int64)
				r.BillingMonth = &v
			}
			if cat.Valid {
				v := cat.Int64
				r.CategoryID = &v
			}
			if tag.Valid {
				v := tag.Int64
				r.TagID = &v
			}
			if pm.Valid {
				v := pm.Int64
				r.PaymentMethodID = &v
			}
			if lastRec.Valid {
				v := lastRec.String
				r.LastRecordedAt = &v
			}
			snap.Subscriptions = append(snap.Subscriptions, r)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, err
		}
		rows.Close()
	}

	// budgets
	if rows, err := tx.Query("SELECT id, category_id, amount_cents, COALESCE(updated_at, '') FROM budgets ORDER BY id"); err != nil {
		return nil, err
	} else {
		for rows.Next() {
			var r SyncBudgetRow
			var cat sql.NullInt64
			if err := rows.Scan(&r.ID, &cat, &r.AmountCents, &r.UpdatedAt); err != nil {
				rows.Close()
				return nil, err
			}
			if cat.Valid {
				v := cat.Int64
				r.CategoryID = &v
			}
			snap.Budgets = append(snap.Budgets, r)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, err
		}
		rows.Close()
	}

	// system_meta (exclude server-only auth secrets such as auth_token_secret)
	if rows, err := tx.Query("SELECT key, value FROM system_meta WHERE key NOT LIKE 'auth_%'"); err != nil {
		return nil, err
	} else {
		for rows.Next() {
			var k, v string
			if err := rows.Scan(&k, &v); err != nil {
				rows.Close()
				return nil, err
			}
			snap.SystemMeta[k] = v
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, err
		}
		rows.Close()
	}

	return snap, nil
}

func (s *Server) handleSyncPush(w http.ResponseWriter, r *http.Request) {
	var req SyncPushRequest
	if err := decodeJSONBody(w, r, maxSyncPushBodyBytes, &req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid sync push payload")
		return
	}
	if len(req.Ops) > 500 {
		writeJSONError(w, http.StatusBadRequest, "sync push batch exceeds 500 operations")
		return
	}

	results := make([]SyncOpResult, 0, len(req.Ops))
	idMaps := map[string]map[int64]int64{
		"categories":          {},
		"tags":                {},
		"payment-methods":     {},
		"transactions":        {},
		"templates":           {},
		"subscription-groups": {},
		"subscriptions":       {},
	}

	internalToken := createToken(s.tokenSecret, time.Now().Add(5*time.Minute).Unix())
	appliedAny := false

	for _, op := range req.Ops {
		opID := strings.TrimSpace(op.OpID)
		if opID == "" {
			results = append(results, SyncOpResult{
				Status:     "failed",
				StatusCode: http.StatusBadRequest,
				Error:      "op_id is required",
			})
			continue
		}

		// Strict idempotency check
		var prevStatus int
		var prevRemoteID int64
		err := s.db.QueryRowContext(r.Context(), "SELECT status_code, remote_id FROM sync_applied_ops WHERE op_id = ?", opID).Scan(&prevStatus, &prevRemoteID)
		if err == nil {
			if op.LocalID > 0 && prevRemoteID > 0 {
				if kind := resourceKindFromCreatePath(op.Method, op.Path); kind != "" {
					idMaps[kind][op.LocalID] = prevRemoteID
				}
			}
			results = append(results, SyncOpResult{
				OpID:       opID,
				Status:     "duplicate",
				StatusCode: prevStatus,
				RemoteID:   prevRemoteID,
			})
			continue
		}

		if !IsSyncReplayAllowed(op.Method, op.Path) {
			results = append(results, SyncOpResult{
				OpID:       opID,
				Status:     "failed",
				StatusCode: http.StatusBadRequest,
				Error:      "unsupported sync operation method or path",
			})
			continue
		}

		remappedPath := remapOpPath(op.Path, idMaps)
		remappedBody := remapOpBody(op.Body, idMaps)

		subReq, reqErr := http.NewRequestWithContext(r.Context(), op.Method, remappedPath, bytes.NewReader(remappedBody))
		if reqErr != nil {
			results = append(results, SyncOpResult{
				OpID:       opID,
				Status:     "failed",
				StatusCode: http.StatusBadRequest,
				Error:      "invalid sync operation path",
			})
			continue
		}
		subReq.Header.Set("Authorization", "Bearer "+internalToken)
		if len(remappedBody) > 0 {
			subReq.Header.Set("Content-Type", "application/json")
		}
		rec := NewResponseBuffer()
		s.mux.ServeHTTP(rec, subReq)

		code := rec.Code
		if code >= 200 && code < 300 {
			remoteID := extractCreatedID(rec.Body.Bytes())
			if op.LocalID > 0 && remoteID > 0 {
				if kind := resourceKindFromCreatePath(op.Method, op.Path); kind != "" {
					idMaps[kind][op.LocalID] = remoteID
				}
			}
			_, _ = s.db.ExecContext(
				r.Context(),
				"INSERT OR IGNORE INTO sync_applied_ops (op_id, status_code, remote_id, applied_at) VALUES (?, ?, ?, ?)",
				opID, code, remoteID, time.Now().UTC().Format(time.RFC3339),
			)
			appliedAny = true
			results = append(results, SyncOpResult{
				OpID:       opID,
				Status:     "applied",
				StatusCode: code,
				RemoteID:   remoteID,
			})
		} else {
			errMsg := extractJSONError(rec.Body.Bytes(), code)
			results = append(results, SyncOpResult{
				OpID:       opID,
				Status:     "failed",
				StatusCode: code,
				Error:      errMsg,
			})
		}
	}

	if appliedAny {
		_, _ = s.bumpSyncRevision()
	}
	rev, _ := s.currentSyncRevision()
	writeJSON(w, http.StatusOK, SyncPushResponse{
		Revision: rev,
		Results:  results,
	})
}

func resourceKindFromCreatePath(method, path string) string {
	if method != http.MethodPost {
		return ""
	}
	clean := strings.TrimSuffix(strings.SplitN(path, "?", 2)[0], "/")
	switch clean {
	case "/api/categories":
		return "categories"
	case "/api/tags":
		return "tags"
	case "/api/payment-methods":
		return "payment-methods"
	case "/api/transactions":
		return "transactions"
	case "/api/templates":
		return "templates"
	case "/api/subscription-groups":
		return "subscription-groups"
	case "/api/subscriptions":
		return "subscriptions"
	default:
		return ""
	}
}

func remapOpPath(path string, idMaps map[string]map[int64]int64) string {
	base, qs, hasQS := strings.Cut(path, "?")
	parts := strings.Split(base, "/")
	// Expected format: ["", "api", "<kind>", "<id>", ...]
	if len(parts) >= 4 && parts[1] == "api" {
		if m, ok := idMaps[parts[2]]; ok && len(m) > 0 {
			if id, err := strconv.ParseInt(parts[3], 10, 64); err == nil {
				if mapped, exists := m[id]; exists {
					parts[3] = strconv.FormatInt(mapped, 10)
				}
			}
		}
	}
	rebuilt := strings.Join(parts, "/")
	if hasQS {
		return rebuilt + "?" + qs
	}
	return rebuilt
}

func remapOpBody(raw json.RawMessage, idMaps map[string]map[int64]int64) []byte {
	if len(bytes.TrimSpace(raw)) == 0 {
		return nil
	}
	var obj map[string]any
	if err := json.Unmarshal(raw, &obj); err != nil {
		return raw
	}
	fieldMap := map[string]string{
		"category_id":              "categories",
		"tag_id":                   "tags",
		"payment_method_id":        "payment-methods",
		"source_payment_method_id": "payment-methods",
		"group_id":                 "subscription-groups",
	}
	changed := false
	for field, kind := range fieldMap {
		m := idMaps[kind]
		if len(m) == 0 {
			continue
		}
		val, ok := obj[field]
		if !ok || val == nil {
			continue
		}
		if f, ok := val.(float64); ok {
			if mapped, exists := m[int64(f)]; exists {
				obj[field] = mapped
				changed = true
			}
		}
	}
	if !changed {
		return raw
	}
	out, err := json.Marshal(obj)
	if err != nil {
		return raw
	}
	return out
}

func extractCreatedID(body []byte) int64 {
	var parsed struct {
		ID int64 `json:"id"`
	}
	if err := json.Unmarshal(body, &parsed); err == nil && parsed.ID > 0 {
		return parsed.ID
	}
	return 0
}

func extractJSONError(body []byte, code int) string {
	var parsed struct {
		Error string `json:"error"`
	}
	if err := json.Unmarshal(body, &parsed); err == nil && strings.TrimSpace(parsed.Error) != "" {
		return strings.TrimSpace(parsed.Error)
	}
	return fmt.Sprintf("HTTP %d", code)
}
