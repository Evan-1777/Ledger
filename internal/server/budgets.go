package server

import (
	"database/sql"
	"math"
	"net/http"
	"time"
)

type BudgetProgress struct {
	ID             int64   `json:"id"`
	CategoryID     *int64  `json:"category_id"`
	CategoryName   string  `json:"category_name"`
	AmountCents    int64   `json:"amount_cents"`
	Amount         float64 `json:"amount"`
	SpentCents     int64   `json:"spent_cents"`
	Spent          float64 `json:"spent"`
	RemainingCents int64   `json:"remaining_cents"`
	Remaining      float64 `json:"remaining"`
	UsageRate      float64 `json:"usage_rate"`
	Status         string  `json:"status"` // normal | warning | exceeded
}

type upsertBudgetRequest struct {
	CategoryID *int64  `json:"category_id"`
	Amount     float64 `json:"amount"`
}

func (s *Server) handleListBudgets(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	now := nowFunc()
	monthStart := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, now.Location())
	nextMonthStart := monthStart.AddDate(0, 1, 0)
	startStr := monthStart.UTC().Format(time.RFC3339)
	endStr := nextMonthStart.UTC().Format(time.RFC3339)

	// Single SQL pass to gather current month net effective expense by category (excluding stats-excluded categories).
	spendRows, err := s.db.QueryContext(ctx, `
		SELECT t.category_id, COALESCE(SUM(ABS(`+effectiveAmountSQL+`)), 0)
		FROM transactions t
		JOIN categories c ON t.category_id = c.id
		WHERE t.type = 'expense'
		  AND c.exclude_from_stats = 0
		  AND t.transacted_at >= ? AND t.transacted_at < ?
		GROUP BY t.category_id
	`, startStr, endStr)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to compute monthly budget spend")
		return
	}
	spentByCat := make(map[int64]int64)
	var totalSpentCents int64
	for spendRows.Next() {
		var catID, cents int64
		if err := spendRows.Scan(&catID, &cents); err != nil {
			spendRows.Close()
			writeJSONError(w, http.StatusInternalServerError, "failed to scan monthly spend")
			return
		}
		spentByCat[catID] = cents
		totalSpentCents += cents
	}
	if err := spendRows.Err(); err != nil {
		spendRows.Close()
		writeHandlerErr(w, err, "failed to read monthly spend")
		return
	}
	spendRows.Close()

	rows, err := s.db.QueryContext(ctx, `
		SELECT b.id, b.category_id, COALESCE(c.name, '月度总预算'), b.amount_cents
		FROM budgets b
		LEFT JOIN categories c ON b.category_id = c.id
		ORDER BY CASE WHEN b.category_id IS NULL THEN 0 ELSE 1 END ASC, COALESCE(c.sort_order, 0) ASC, b.id ASC
	`)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to query budgets")
		return
	}
	defer rows.Close()

	items := make([]BudgetProgress, 0)
	for rows.Next() {
		var (
			id          int64
			catIDNull   sql.NullInt64
			catName     string
			amountCents int64
		)
		if err := rows.Scan(&id, &catIDNull, &catName, &amountCents); err != nil {
			writeJSONError(w, http.StatusInternalServerError, "failed to scan budget row")
			return
		}

		var catID *int64
		spentCents := totalSpentCents
		if catIDNull.Valid {
			v := catIDNull.Int64
			catID = &v
			spentCents = spentByCat[v]
		}

		remainingCents := amountCents - spentCents
		usageRate := 0.0
		if amountCents > 0 {
			usageRate = math.Round((float64(spentCents)/float64(amountCents))*1000) / 10
		}
		status := "normal"
		if spentCents > amountCents {
			status = "exceeded"
		} else if usageRate >= 80 {
			status = "warning"
		}

		items = append(items, BudgetProgress{
			ID:             id,
			CategoryID:     catID,
			CategoryName:   catName,
			AmountCents:    amountCents,
			Amount:         float64(amountCents) / 100.0,
			SpentCents:     spentCents,
			Spent:          float64(spentCents) / 100.0,
			RemainingCents: remainingCents,
			Remaining:      float64(remainingCents) / 100.0,
			UsageRate:      usageRate,
			Status:         status,
		})
	}
	if err := rows.Err(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed reading budgets")
		return
	}

	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleUpsertBudget(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	var req upsertBudgetRequest
	if err := decodeJSONBody(w, r, maxJSONBodyBytes, &req); err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	amountCents, err := toCentsChecked(req.Amount, false)
	if err != nil || amountCents <= 0 {
		writeJSONError(w, http.StatusBadRequest, "amount must be greater than 0")
		return
	}

	if req.CategoryID != nil {
		var catType string
		err := s.db.QueryRowContext(ctx, `SELECT type FROM categories WHERE id = ?`, *req.CategoryID).Scan(&catType)
		if err == sql.ErrNoRows {
			writeJSONError(w, http.StatusBadRequest, "category not found")
			return
		}
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "failed to verify category")
			return
		}
		if catType != "expense" {
			writeJSONError(w, http.StatusBadRequest, "budget can only be set for expense categories")
			return
		}

		_, err = s.db.ExecContext(ctx, `
			INSERT INTO budgets (category_id, amount_cents, updated_at)
			VALUES (?, ?, CURRENT_TIMESTAMP)
			ON CONFLICT(category_id) DO UPDATE SET
				amount_cents = excluded.amount_cents,
				updated_at = CURRENT_TIMESTAMP
		`, *req.CategoryID, amountCents)
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "failed to save category budget")
			return
		}
	} else {
		// Total monthly budget (category_id IS NULL)
		res, err := s.db.ExecContext(ctx, `
			UPDATE budgets SET amount_cents = ?, updated_at = CURRENT_TIMESTAMP
			WHERE category_id IS NULL
		`, amountCents)
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "failed to update total budget")
			return
		}
		affected, _ := res.RowsAffected()
		if affected == 0 {
			if _, err := s.db.ExecContext(ctx, `
				INSERT INTO budgets (category_id, amount_cents, updated_at)
				VALUES (NULL, ?, CURRENT_TIMESTAMP)
			`, amountCents); err != nil {
				writeJSONError(w, http.StatusInternalServerError, "failed to insert total budget")
				return
			}
		}
	}

	s.handleListBudgets(w, r)
}

func (s *Server) handleDeleteBudget(w http.ResponseWriter, r *http.Request) {
	id, err := parsePathID(r, "id")
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid budget id")
		return
	}

	res, err := s.db.ExecContext(r.Context(), `DELETE FROM budgets WHERE id = ?`, id)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to delete budget")
		return
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		writeJSONError(w, http.StatusNotFound, "budget not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"success": true})
}
