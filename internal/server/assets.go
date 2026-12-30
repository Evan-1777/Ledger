package server

import (
	"database/sql"
	"net/http"
	"time"
)

type calibrateRequest struct {
	TargetBalance float64 `json:"target_balance"`
}

type calibrateResponse struct {
	ID             int64   `json:"id"`
	Type           string  `json:"type"`
	PreviousValue  float64 `json:"previous_value"`
	CurrentValue   float64 `json:"current_value"`
	Delta          float64 `json:"delta"`
	InitialBalance float64 `json:"initial_balance"`
}

type NetWorthPoint struct {
	Month            string  `json:"month"`
	TotalAssets      float64 `json:"total_assets"`
	TotalLiabilities float64 `json:"total_liabilities"`
	NetAssets        float64 `json:"net_assets"`
}

// handleCalibratePaymentMethod aligns a channel's current calculated balance (or liability debt)
// to target_balance by adjusting initial_balance_cents without creating synthetic expense/income rows.
func (s *Server) handleCalibratePaymentMethod(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	id, err := parsePathID(r, "id")
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid payment method id")
		return
	}

	var req calibrateRequest
	if err := decodeJSONBody(w, r, maxJSONBodyBytes, &req); err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	targetCents, err := toCentsChecked(req.TargetBalance, true)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid target_balance")
		return
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to begin transaction")
		return
	}
	defer tx.Rollback()

	var (
		chType        string
		initBalCents  int64
		txSumCents    int64
		srcRepayCents int64
		srcTransCents int64
	)
	err = tx.QueryRowContext(ctx, `
		SELECT
			pm.type,
			pm.initial_balance_cents,
			COALESCE((SELECT SUM(`+effectiveAmountSQL+`) FROM transactions t WHERE t.payment_method_id = pm.id), 0),
			COALESCE((SELECT SUM(t.amount_cents) FROM transactions t WHERE t.source_payment_method_id = pm.id AND t.type = 'repayment'), 0),
			COALESCE((SELECT SUM(t.amount_cents + COALESCE(t.fee_cents, 0)) FROM transactions t WHERE t.source_payment_method_id = pm.id AND t.type = 'transfer'), 0)
		FROM payment_methods pm
		WHERE pm.id = ?
	`, id).Scan(&chType, &initBalCents, &txSumCents, &srcRepayCents, &srcTransCents)
	if err == sql.ErrNoRows {
		writeJSONError(w, http.StatusNotFound, "payment method not found")
		return
	}
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to query payment method")
		return
	}

	if chType == "liability" && targetCents < 0 {
		writeJSONError(w, http.StatusBadRequest, "liability debt cannot be negative")
		return
	}

	var currentCents int64
	if chType == "liability" {
		currentCents = initBalCents - txSumCents
	} else {
		currentCents = initBalCents + txSumCents - srcRepayCents - srcTransCents
	}

	deltaCents := targetCents - currentCents
	newInitCents := initBalCents + deltaCents

	if _, err := tx.ExecContext(ctx, `UPDATE payment_methods SET initial_balance_cents = ? WHERE id = ?`, newInitCents, id); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to calibrate payment method")
		return
	}
	if err := tx.Commit(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to commit calibration")
		return
	}

	writeJSON(w, http.StatusOK, calibrateResponse{
		ID:             id,
		Type:           chType,
		PreviousValue:  float64(currentCents) / 100.0,
		CurrentValue:   float64(targetCents) / 100.0,
		Delta:          float64(deltaCents) / 100.0,
		InitialBalance: float64(newInitCents) / 100.0,
	})
}

// handleNetWorthTrend returns month-end asset, liability, and net-worth snapshots for the last 6 months,
// derived conservatively by rolling back post-cutoff effective cash flows from current balances.
func (s *Server) handleNetWorthTrend(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	// 1. Current total assets and total liabilities (exact same formula as handleStatsSummary).
	var curAssetsCents, curLiabilitiesCents int64
	rows, err := s.db.QueryContext(ctx, `
		SELECT
			pm.type,
			pm.initial_balance_cents,
			COALESCE((SELECT SUM(`+effectiveAmountSQL+`) FROM transactions t WHERE t.payment_method_id = pm.id), 0),
			COALESCE((SELECT SUM(t.amount_cents) FROM transactions t WHERE t.source_payment_method_id = pm.id AND t.type = 'repayment'), 0),
			COALESCE((SELECT SUM(t.amount_cents + COALESCE(t.fee_cents, 0)) FROM transactions t WHERE t.source_payment_method_id = pm.id AND t.type = 'transfer'), 0)
		FROM payment_methods pm
	`)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to query current portfolio")
		return
	}
	for rows.Next() {
		var chType string
		var initBal, txSum, srcRepay, srcTransfer int64
		if err := rows.Scan(&chType, &initBal, &txSum, &srcRepay, &srcTransfer); err != nil {
			rows.Close()
			writeJSONError(w, http.StatusInternalServerError, "failed to scan portfolio")
			return
		}
		if chType == "liability" {
			curLiabilitiesCents += initBal - txSum
		} else {
			curAssetsCents += initBal + txSum - srcRepay - srcTransfer
		}
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		writeHandlerErr(w, err, "failed to read portfolio")
		return
	}
	rows.Close()

	// 2. Fetch effective cash-flow deltas in the last 5 completed months boundary window in one SQL query.
	now := nowFunc().In(time.Local)
	curMonthStart := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)

	// 6 month labels: curMonthStart-5 .. curMonthStart
	months := make([]time.Time, 6)
	for i := 0; i < 6; i++ {
		months[i] = curMonthStart.AddDate(0, -(5 - i), 0)
	}
	// Cutoff for month i is start of month i+1; for current month (i=5) snapshot is "now" (no rollback).
	earliestCutoffUTC := months[1].UTC().Format(time.RFC3339)

	// Accumulate post-cutoff deltas directly in O(1) memory without buffering every transaction row.
	var postAssetDelta [5]int64
	var postLiabDelta [5]int64

	evRows, err := s.db.QueryContext(ctx, `
		SELECT
			t.transacted_at,
			t.type,
			`+effectiveAmountSQL+`,
			t.amount_cents,
			COALESCE(t.fee_cents, 0),
			COALESCE(pm.type, 'asset'),
			t.source_payment_method_id
		FROM transactions t
		LEFT JOIN payment_methods pm ON t.payment_method_id = pm.id
		WHERE t.transacted_at >= ?
	`, earliestCutoffUTC)
	if err != nil {
		writeHandlerErr(w, err, "failed to query cash flow events")
		return
	}
	for evRows.Next() {
		var (
			tsStr      string
			txType     string
			effCents   int64
			rawCents   int64
			feeCents   int64
			targetType string
			sourcePMID sql.NullInt64
		)
		if err := evRows.Scan(&tsStr, &txType, &effCents, &rawCents, &feeCents, &targetType, &sourcePMID); err != nil {
			evRows.Close()
			writeHandlerErr(w, err, "failed to scan cash flow event")
			return
		}
		parsed, err := time.Parse(time.RFC3339, tsStr)
		if err != nil {
			parsed, err = time.Parse("2006-01-02 15:04:05", tsStr)
			if err != nil {
				continue
			}
		}

		var aDelta, lDelta int64
		if targetType == "liability" {
			// On a liability channel, currentDebt = init - txSum -> tx contributes -effCents to debt
			lDelta -= effCents
		} else {
			aDelta += effCents
		}
		if sourcePMID.Valid {
			if txType == "repayment" {
				aDelta -= rawCents
			} else if txType == "transfer" {
				aDelta -= (rawCents + feeCents)
			}
		}
		for i := 0; i < 5; i++ {
			if !parsed.Before(months[i+1]) {
				postAssetDelta[i] += aDelta
				postLiabDelta[i] += lDelta
			}
		}
	}
	if err := evRows.Err(); err != nil {
		evRows.Close()
		writeHandlerErr(w, err, "failed to read cash flow events")
		return
	}
	evRows.Close()

	points := make([]NetWorthPoint, 0, 6)
	for i := 0; i < 6; i++ {
		assets := curAssetsCents
		liabs := curLiabilitiesCents
		if i < 5 {
			assets -= postAssetDelta[i]
			liabs -= postLiabDelta[i]
		}
		points = append(points, NetWorthPoint{
			Month:            months[i].Format("2006-01"),
			TotalAssets:      float64(assets) / 100.0,
			TotalLiabilities: float64(liabs) / 100.0,
			NetAssets:        float64(assets-liabs) / 100.0,
		})
	}

	writeJSON(w, http.StatusOK, points)
}
