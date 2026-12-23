package server

import (
	"database/sql"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"
)

type SubscriptionGroup struct {
	ID        int64  `json:"id"`
	Name      string `json:"name"`
	SortOrder int    `json:"sort_order"`
	CreatedAt string `json:"created_at"`
}

type Subscription struct {
	ID              int64   `json:"id"`
	GroupID         *int64  `json:"group_id"`
	Name            string  `json:"name"`
	AmountCents     int64   `json:"amount_cents"`
	Amount          float64 `json:"amount"`
	BillingDay      int     `json:"billing_day"`
	BillingCycle    string  `json:"billing_cycle"`
	BillingMonth    *int    `json:"billing_month,omitempty"`
	Status          string  `json:"status"`
	Currency        string  `json:"currency"`
	SortOrder       int     `json:"sort_order"`
	CategoryID      *int64  `json:"category_id,omitempty"`
	TagID           *int64  `json:"tag_id,omitempty"`
	PaymentMethodID *int64  `json:"payment_method_id,omitempty"`
	LastRecordedAt  *string `json:"last_recorded_at,omitempty"`
	CreatedAt       string  `json:"created_at"`
}

const (
	subscriptionGroupColumns = "id, name, sort_order, created_at"
	subscriptionColumns      = "id, group_id, name, amount_cents, billing_day, billing_cycle, billing_month, status, currency, sort_order, category_id, tag_id, payment_method_id, last_recorded_at, created_at"
)

type rowScanner interface {
	Scan(dest ...any) error
}

func scanSubscriptionGroup(row rowScanner) (SubscriptionGroup, error) {
	var group SubscriptionGroup
	err := row.Scan(&group.ID, &group.Name, &group.SortOrder, &group.CreatedAt)
	return group, err
}

func scanSubscription(row rowScanner) (Subscription, error) {
	var sub Subscription
	var groupID, catID, tagID, pmID sql.NullInt64
	var billingMonth sql.NullInt64
	var lastRecordedAt sql.NullString
	err := row.Scan(
		&sub.ID, &groupID, &sub.Name, &sub.AmountCents, &sub.BillingDay,
		&sub.BillingCycle, &billingMonth, &sub.Status, &sub.Currency, &sub.SortOrder,
		&catID, &tagID, &pmID, &lastRecordedAt, &sub.CreatedAt,
	)
	if groupID.Valid {
		v := groupID.Int64
		sub.GroupID = &v
	}
	if billingMonth.Valid {
		v := int(billingMonth.Int64)
		sub.BillingMonth = &v
	}
	if catID.Valid {
		v := catID.Int64
		sub.CategoryID = &v
	}
	if tagID.Valid {
		v := tagID.Int64
		sub.TagID = &v
	}
	if pmID.Valid {
		v := pmID.Int64
		sub.PaymentMethodID = &v
	}
	if lastRecordedAt.Valid {
		v := lastRecordedAt.String
		sub.LastRecordedAt = &v
	}
	sub.Amount = float64(sub.AmountCents) / 100
	return sub, err
}

// Subscription Groups Handlers

func (s *Server) handleListSubscriptionGroups(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.QueryContext(r.Context(), "SELECT "+subscriptionGroupColumns+" FROM subscription_groups ORDER BY sort_order ASC, id ASC")
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer rows.Close()

	groups := make([]SubscriptionGroup, 0)
	for rows.Next() {
		group, err := scanSubscriptionGroup(rows)
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, err.Error())
			return
		}
		groups = append(groups, group)
	}

	writeJSON(w, http.StatusOK, groups)
}

func (s *Server) handleCreateSubscriptionGroup(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name      string `json:"name"`
		SortOrder int    `json:"sort_order"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" {
		writeJSONError(w, http.StatusBadRequest, "name cannot be empty")
		return
	}

	res, err := s.db.ExecContext(r.Context(), "INSERT INTO subscription_groups (name, sort_order) VALUES (?, ?)", req.Name, req.SortOrder)
	if err != nil {
		if isUniqueConstraintError(err) {
			writeJSONError(w, http.StatusBadRequest, "subscription group already exists")
			return
		}
		writeJSONError(w, http.StatusInternalServerError, "failed to create subscription group: "+err.Error())
		return
	}
	id, err := res.LastInsertId()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to retrieve id: "+err.Error())
		return
	}

	group, err := scanSubscriptionGroup(s.db.QueryRowContext(r.Context(), "SELECT "+subscriptionGroupColumns+" FROM subscription_groups WHERE id = ?", id))
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to read subscription group: "+err.Error())
		return
	}

	writeJSON(w, http.StatusCreated, group)
}

func (s *Server) handleUpdateSubscriptionGroup(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid id")
		return
	}

	var req struct {
		Name      string `json:"name"`
		SortOrder int    `json:"sort_order"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" {
		writeJSONError(w, http.StatusBadRequest, "name cannot be empty")
		return
	}

	res, err := s.db.ExecContext(r.Context(), "UPDATE subscription_groups SET name = ?, sort_order = ? WHERE id = ?", req.Name, req.SortOrder, id)
	if err != nil {
		if isUniqueConstraintError(err) {
			writeJSONError(w, http.StatusBadRequest, "subscription group already exists")
			return
		}
		writeJSONError(w, http.StatusInternalServerError, "failed to update subscription group: "+err.Error())
		return
	}
	if rowsAffected, _ := res.RowsAffected(); rowsAffected == 0 {
		writeJSONError(w, http.StatusNotFound, "subscription group not found")
		return
	}

	group, err := scanSubscriptionGroup(s.db.QueryRowContext(r.Context(), "SELECT "+subscriptionGroupColumns+" FROM subscription_groups WHERE id = ?", id))
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to read subscription group: "+err.Error())
		return
	}

	writeJSON(w, http.StatusOK, group)
}

func (s *Server) handleDeleteSubscriptionGroup(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid id")
		return
	}

	ctx := r.Context()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `WITH moved AS (
   SELECT id, (SELECT COALESCE(MAX(sort_order), 0) FROM subscriptions WHERE group_id IS NULL)
     + ROW_NUMBER() OVER (ORDER BY sort_order, billing_day, id) AS position
   FROM subscriptions WHERE group_id = ?
 ) UPDATE subscriptions SET group_id = NULL, sort_order = moved.position FROM moved WHERE subscriptions.id = moved.id`, id); err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	res, err := tx.ExecContext(ctx, "DELETE FROM subscription_groups WHERE id = ?", id)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if affected, _ := res.RowsAffected(); affected == 0 {
		writeJSONError(w, http.StatusNotFound, "subscription group not found")
		return
	}
	if err := tx.Commit(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}

	writeJSON(w, http.StatusOK, map[string]bool{"success": true})
}

// Subscriptions Handlers

func (s *Server) handleListSubscriptions(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.QueryContext(r.Context(), "SELECT "+subscriptionColumns+" FROM subscriptions ORDER BY group_id IS NULL, group_id ASC, sort_order ASC, billing_day ASC, id ASC")
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer rows.Close()

	subs := make([]Subscription, 0)
	for rows.Next() {
		sub, err := scanSubscription(rows)
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, err.Error())
			return
		}
		subs = append(subs, sub)
	}

	writeJSON(w, http.StatusOK, subs)
}

type subscriptionRequest struct {
	Name            string          `json:"name"`
	GroupID         *int64          `json:"group_id"`
	Amount          float64         `json:"amount"`
	BillingDay      int             `json:"billing_day"`
	BillingCycle    json.RawMessage `json:"billing_cycle"`
	BillingMonth    *int            `json:"billing_month"`
	Status          string          `json:"status"`
	Currency        json.RawMessage `json:"currency"`
	CategoryID      *int64          `json:"category_id"`
	TagID           *int64          `json:"tag_id"`
	PaymentMethodID *int64          `json:"payment_method_id"`
}

func (req subscriptionRequest) billingCycle() (string, error) {
	if req.BillingCycle == nil {
		return "", nil
	}
	var cycle string
	if err := json.Unmarshal(req.BillingCycle, &cycle); err != nil {
		return "", badRequest("billing_cycle must be weekly, monthly, quarterly, or yearly")
	}
	if cycle != "weekly" && cycle != "monthly" && cycle != "quarterly" && cycle != "yearly" {
		return "", badRequest("billing_cycle must be weekly, monthly, quarterly, or yearly")
	}
	return cycle, nil
}

// normalizeSubscriptionInput validates a create/update payload and resolves optional fields.
func normalizeSubscriptionInput(req subscriptionRequest, effectiveCycle string) (string, *int64, int64, string, *int, error) {
	name := strings.TrimSpace(req.Name)
	if name == "" {
		return "", nil, 0, "", nil, badRequest("name cannot be empty")
	}
	if req.Amount < 0.01 || req.Amount > 1000000 {
		return "", nil, 0, "", nil, badRequest("amount must be between 0.01 and 1000000")
	}
	cents := int64(math.Round(req.Amount * 100))
	if cents <= 0 {
		return "", nil, 0, "", nil, badRequest("amount must be at least 0.01")
	}
	if effectiveCycle == "weekly" {
		if req.BillingDay < 1 || req.BillingDay > 7 {
			return "", nil, 0, "", nil, badRequest("billing_day must be between 1 and 7 for weekly subscriptions")
		}
	} else {
		if req.BillingDay < 1 || req.BillingDay > 31 {
			return "", nil, 0, "", nil, badRequest("billing_day must be between 1 and 31")
		}
	}

	var billingMonth *int
	if req.BillingMonth != nil {
		m := *req.BillingMonth
		if effectiveCycle == "yearly" {
			if m < 1 || m > 12 {
				return "", nil, 0, "", nil, badRequest("billing_month must be between 1 and 12 for yearly subscriptions")
			}
			billingMonth = &m
		} else if effectiveCycle == "quarterly" {
			if m < 1 || m > 3 {
				return "", nil, 0, "", nil, badRequest("billing_month must be between 1 and 3 for quarterly subscriptions")
			}
			billingMonth = &m
		}
	}

	status := strings.TrimSpace(req.Status)
	if status == "" {
		status = "active"
	}
	if status != "active" && status != "paused" {
		return "", nil, 0, "", nil, badRequest("status must be 'active' or 'paused'")
	}
	var groupID *int64
	if req.GroupID != nil {
		if *req.GroupID < 0 {
			return "", nil, 0, "", nil, badRequest("group_id cannot be negative")
		}
		if *req.GroupID > 0 {
			groupID = req.GroupID
		}
	}
	return name, groupID, cents, status, billingMonth, nil
}

func (s *Server) validateSubscriptionDefaults(r *http.Request, catID, tagID, pmID *int64) (*int64, *int64, *int64, error) {
	if catID != nil && *catID <= 0 {
		catID = nil
	}
	if tagID != nil && *tagID <= 0 {
		tagID = nil
	}
	if pmID != nil && *pmID <= 0 {
		pmID = nil
	}
	if catID != nil {
		var exists int
		if err := s.db.QueryRowContext(r.Context(), "SELECT COUNT(1) FROM categories WHERE id = ? AND type = 'expense'", *catID).Scan(&exists); err != nil {
			return nil, nil, nil, err
		}
		if exists == 0 {
			return nil, nil, nil, badRequest("expense category not found")
		}
	}
	if tagID != nil {
		if catID == nil {
			return nil, nil, nil, badRequest("category_id is required when tag_id is set")
		}
		var exists int
		if err := s.db.QueryRowContext(r.Context(), "SELECT COUNT(1) FROM tags WHERE id = ? AND category_id = ?", *tagID, *catID).Scan(&exists); err != nil {
			return nil, nil, nil, err
		}
		if exists == 0 {
			return nil, nil, nil, badRequest("tag does not belong to specified category")
		}
	}
	if pmID != nil {
		var exists int
		if err := s.db.QueryRowContext(r.Context(), "SELECT COUNT(1) FROM payment_methods WHERE id = ?", *pmID).Scan(&exists); err != nil {
			return nil, nil, nil, err
		}
		if exists == 0 {
			return nil, nil, nil, badRequest("payment method not found")
		}
	}
	return catID, tagID, pmID, nil
}

func (s *Server) subscriptionGroupExists(r *http.Request, groupID *int64) (bool, error) {
	if groupID == nil {
		return true, nil
	}
	var count int
	if err := s.db.QueryRowContext(r.Context(), "SELECT COUNT(*) FROM subscription_groups WHERE id = ?", *groupID).Scan(&count); err != nil {
		return false, err
	}
	return count > 0, nil
}

// Calculate the destination position within the write so simultaneous creates cannot tie.
const nextSubscriptionOrder = "(SELECT COALESCE(MAX(sort_order), 0) + 1 FROM subscriptions WHERE group_id IS ?)"

func (req subscriptionRequest) currency() (string, error) {
	if req.Currency == nil {
		return "", nil
	}
	var currency string
	if err := json.Unmarshal(req.Currency, &currency); err != nil || (currency != "CNY" && currency != "USD") {
		return "", badRequest("currency must be CNY or USD")
	}
	return currency, nil
}

func (s *Server) handleCreateSubscription(w http.ResponseWriter, r *http.Request) {
	var req subscriptionRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	cycle, err := req.billingCycle()
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	if cycle == "" {
		cycle = "monthly"
	}
	name, groupID, cents, status, billingMonth, err := normalizeSubscriptionInput(req, cycle)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	currency, err := req.currency()
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	catID, tagID, pmID, err := s.validateSubscriptionDefaults(r, req.CategoryID, req.TagID, req.PaymentMethodID)
	if err != nil {
		var brErr *badRequestError
		if errors.As(err, &brErr) {
			writeJSONError(w, http.StatusBadRequest, brErr.Error())
		} else {
			writeJSONError(w, http.StatusInternalServerError, err.Error())
		}
		return
	}
	exists, err := s.subscriptionGroupExists(r, groupID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if !exists {
		writeJSONError(w, http.StatusBadRequest, "subscription group not found")
		return
	}

	if currency == "" {
		currency = "CNY"
	}
	sub, err := scanSubscription(s.db.QueryRowContext(r.Context(),
		"INSERT INTO subscriptions (group_id, name, amount_cents, billing_day, billing_cycle, billing_month, status, currency, sort_order, category_id, tag_id, payment_method_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, "+nextSubscriptionOrder+", ?, ?, ?) RETURNING "+subscriptionColumns,
		groupID, name, cents, req.BillingDay, cycle, billingMonth, status, currency, groupID, catID, tagID, pmID))
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}

	writeJSON(w, http.StatusCreated, sub)
}

func (s *Server) handleUpdateSubscription(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid id")
		return
	}

	var req subscriptionRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	cycle, err := req.billingCycle()
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	effectiveCycle := cycle
	if effectiveCycle == "" {
		if err := s.db.QueryRowContext(r.Context(), "SELECT billing_cycle FROM subscriptions WHERE id = ?", id).Scan(&effectiveCycle); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				writeJSONError(w, http.StatusNotFound, "subscription not found")
				return
			}
			writeJSONError(w, http.StatusInternalServerError, err.Error())
			return
		}
	}

	name, groupID, cents, status, billingMonth, err := normalizeSubscriptionInput(req, effectiveCycle)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	currency, err := req.currency()
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	catID, tagID, pmID, err := s.validateSubscriptionDefaults(r, req.CategoryID, req.TagID, req.PaymentMethodID)
	if err != nil {
		var brErr *badRequestError
		if errors.As(err, &brErr) {
			writeJSONError(w, http.StatusBadRequest, brErr.Error())
		} else {
			writeJSONError(w, http.StatusInternalServerError, err.Error())
		}
		return
	}
	exists, err := s.subscriptionGroupExists(r, groupID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if !exists {
		writeJSONError(w, http.StatusBadRequest, "subscription group not found")
		return
	}

	sub, err := scanSubscription(s.db.QueryRowContext(r.Context(),
		"UPDATE subscriptions SET group_id = ?, name = ?, amount_cents = ?, billing_day = ?, billing_cycle = ?, billing_month = ?, status = ?, currency = COALESCE(NULLIF(?, ''), currency), sort_order = CASE WHEN group_id IS ? THEN sort_order ELSE "+nextSubscriptionOrder+" END, category_id = ?, tag_id = ?, payment_method_id = ? WHERE id = ? RETURNING "+subscriptionColumns,
		groupID, name, cents, req.BillingDay, effectiveCycle, billingMonth, status, currency, groupID, groupID, catID, tagID, pmID, id))
	if errors.Is(err, sql.ErrNoRows) {
		writeJSONError(w, http.StatusNotFound, "subscription not found")
		return
	}
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}

	writeJSON(w, http.StatusOK, sub)
}

func (s *Server) handleRecordSubscription(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid id")
		return
	}

	ctx := r.Context()
	sub, err := scanSubscription(s.db.QueryRowContext(ctx, "SELECT "+subscriptionColumns+" FROM subscriptions WHERE id = ?", id))
	if errors.Is(err, sql.ErrNoRows) {
		writeJSONError(w, http.StatusNotFound, "subscription not found")
		return
	}
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}

	var req struct {
		CategoryID      *int64 `json:"category_id"`
		TagID           *int64 `json:"tag_id"`
		PaymentMethodID *int64 `json:"payment_method_id"`
		Description     string `json:"description"`
		TransactedAt    string `json:"transacted_at"`
	}
	if r.Body != nil && r.ContentLength != 0 {
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil && err.Error() != "EOF" {
			writeJSONError(w, http.StatusBadRequest, "invalid request body")
			return
		}
	}

	catID := req.CategoryID
	if catID == nil {
		catID = sub.CategoryID
	}
	tagID := req.TagID
	if tagID == nil {
		tagID = sub.TagID
	}
	pmID := req.PaymentMethodID
	if pmID == nil {
		pmID = sub.PaymentMethodID
	}
	if catID == nil || *catID <= 0 || tagID == nil || *tagID <= 0 || pmID == nil || *pmID <= 0 {
		writeJSONError(w, http.StatusBadRequest, "category_id, tag_id, and payment_method_id are required to record subscription")
		return
	}

	var catType string
	if err := s.db.QueryRowContext(ctx, "SELECT type FROM categories WHERE id = ?", *catID).Scan(&catType); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			writeJSONError(w, http.StatusBadRequest, "category does not exist")
			return
		}
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if catType != "expense" {
		writeJSONError(w, http.StatusBadRequest, "subscription record category must be an expense category")
		return
	}
	var tagOK int
	if err := s.db.QueryRowContext(ctx, "SELECT COUNT(1) FROM tags WHERE id = ? AND category_id = ?", *tagID, *catID).Scan(&tagOK); err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if tagOK == 0 {
		writeJSONError(w, http.StatusBadRequest, "tag does not belong to specified category")
		return
	}
	var pmExists int
	if err := s.db.QueryRowContext(ctx, "SELECT COUNT(1) FROM payment_methods WHERE id = ?", *pmID).Scan(&pmExists); err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if pmExists == 0 {
		writeJSONError(w, http.StatusBadRequest, "payment method does not exist")
		return
	}

	amountCents := sub.AmountCents
	if sub.Currency == "USD" {
		rate, err := s.readExchangeRate(ctx)
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "failed to read exchange rate")
			return
		}
		amountCents = int64(math.Round(float64(sub.AmountCents) * rate.USDCNY))
		if amountCents < 1 {
			amountCents = 1
		}
	}

	desc := strings.TrimSpace(req.Description)
	if desc == "" {
		desc = sub.Name
	}
	recordedAt := nowFunc().UTC().Format(time.RFC3339)
	transactedAt := recordedAt
	if raw := strings.TrimSpace(req.TransactedAt); raw != "" {
		parsed, err := parseFlexibleTime(raw)
		if err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid transacted_at")
			return
		}
		transactedAt = parsed.UTC().Format(time.RFC3339)
	}

	dbTx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer dbTx.Rollback()

	res, err := dbTx.ExecContext(
		ctx,
		`INSERT INTO transactions (amount_cents, fee_cents, description, payment_method_id, source_payment_method_id, category_id, tag_id, transacted_at, type)
		 VALUES (?, 0, ?, ?, NULL, ?, ?, ?, 'expense')`,
		-amountCents, desc, *pmID, *catID, *tagID, transactedAt,
	)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to create transaction: "+err.Error())
		return
	}
	txID, _ := res.LastInsertId()

	updatedSub, err := scanSubscription(dbTx.QueryRowContext(
		ctx,
		"UPDATE subscriptions SET last_recorded_at = ?, category_id = COALESCE(category_id, ?), tag_id = COALESCE(tag_id, ?), payment_method_id = COALESCE(payment_method_id, ?) WHERE id = ? RETURNING "+subscriptionColumns,
		recordedAt, *catID, *tagID, *pmID, id,
	))
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to update subscription: "+err.Error())
		return
	}

	if err := dbTx.Commit(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}

	txItem, err := s.getTransactionByIDCtx(ctx, txID)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"transaction":  txItem,
		"subscription": updatedSub,
	})
}

func (s *Server) handleReorderSubscriptions(w http.ResponseWriter, r *http.Request) {
	var req struct {
		GroupID    *int64  `json:"group_id"`
		OrderedIDs []int64 `json:"ordered_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || len(req.OrderedIDs) == 0 {
		writeJSONError(w, http.StatusBadRequest, "ordered_ids must be a non-empty array")
		return
	}
	seen := make(map[int64]bool, len(req.OrderedIDs))
	for _, id := range req.OrderedIDs {
		if id < 1 || seen[id] {
			writeJSONError(w, http.StatusBadRequest, "ordered_ids must contain unique positive ids")
			return
		}
		seen[id] = true
	}
	ctx := r.Context()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer tx.Rollback()
	if req.GroupID != nil {
		var exists bool
		if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM subscription_groups WHERE id = ?)", req.GroupID).Scan(&exists); err != nil {
			writeJSONError(w, http.StatusInternalServerError, err.Error())
			return
		}
		if !exists {
			writeJSONError(w, http.StatusBadRequest, "subscription group not found")
			return
		}
	}
	var count int
	if err := tx.QueryRowContext(ctx, "SELECT COUNT(*) FROM subscriptions WHERE group_id IS ?", req.GroupID).Scan(&count); err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if count != len(req.OrderedIDs) {
		writeJSONError(w, http.StatusConflict, "subscription group membership changed")
		return
	}
	for i, id := range req.OrderedIDs {
		result, err := tx.ExecContext(ctx, "UPDATE subscriptions SET sort_order = ? WHERE id = ? AND group_id IS ?", i+1, id, req.GroupID)
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, err.Error())
			return
		}
		if n, _ := result.RowsAffected(); n != 1 {
			writeJSONError(w, http.StatusConflict, "subscription group membership changed")
			return
		}
	}
	if err := tx.Commit(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"success": true})
}

func (s *Server) handleDeleteSubscription(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid id")
		return
	}

	res, err := s.db.ExecContext(r.Context(), "DELETE FROM subscriptions WHERE id = ?", id)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if rowsAffected, _ := res.RowsAffected(); rowsAffected == 0 {
		writeJSONError(w, http.StatusNotFound, "subscription not found")
		return
	}

	writeJSON(w, http.StatusOK, map[string]bool{"success": true})
}
