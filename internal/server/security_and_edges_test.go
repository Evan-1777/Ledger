package server

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestCSVExportNeutralizesFormulaInjection(t *testing.T) {
	s, token, cleanup := setupTestServer(t)
	defer cleanup()

	body := `{"type":"expense","amount":12.34,"description":"=SUM(A1:A2)","payment_method_id":1,"category_id":1,"tag_id":1}`
	req := httptest.NewRequest(http.MethodPost, "/api/transactions", strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create tx failed: %d %s", rec.Code, rec.Body.String())
	}

	expReq := httptest.NewRequest(http.MethodGet, "/api/export/transactions.csv", nil)
	expReq.Header.Set("Authorization", "Bearer "+token)
	expRec := httptest.NewRecorder()
	s.ServeHTTP(expRec, expReq)
	if expRec.Code != http.StatusOK {
		t.Fatalf("export csv failed: %d", expRec.Code)
	}

	raw := bytes.TrimPrefix(expRec.Body.Bytes(), []byte{0xEF, 0xBB, 0xBF})
	rows, err := csv.NewReader(bytes.NewReader(raw)).ReadAll()
	if err != nil {
		t.Fatalf("parse csv failed: %v", err)
	}
	if len(rows) < 2 {
		t.Fatalf("expected header + data row, got %d", len(rows))
	}
	// Column 11 is description, column 3 is amount(元).
	if got := rows[1][11]; got != "'=SUM(A1:A2)" {
		t.Fatalf("expected formula-neutralized description, got %q", got)
	}
	if got := rows[1][3]; got != "-12.34" {
		t.Fatalf("expected numeric amount preserved without quote prefix, got %q", got)
	}
}

func TestCSVImportTransferAndRepaymentUseSystemCategories(t *testing.T) {
	s, token, cleanup := setupTestServer(t)
	defer cleanup()

	// Seed contains asset channels (id 1..4) and liability channel (招商信用卡 id 5).
	csvData := strings.Join([]string{
		"交易时间,类型,金额(元),手续费(元),支付渠道,来源渠道,备注",
		"2026-10-15 10:00:00,转账,200.00,1.50,支付宝,微信支付,零钱转出",
		"2026-10-15 11:00:00,还款,500.00,0,招商信用卡,招商银行卡,信用卡还款",
	}, "\n")

	req := httptest.NewRequest(http.MethodPost, "/api/import/transactions.csv", strings.NewReader(csvData))
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("import failed: %d %s", rec.Code, rec.Body.String())
	}

	var resp CSVImportResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode import response: %v", err)
	}
	if resp.Imported != 2 || resp.SkippedRows != 0 {
		t.Fatalf("expected 2 imported and 0 skipped, got %+v", resp)
	}

	listReq := httptest.NewRequest(http.MethodGet, "/api/transactions?all=1", nil)
	listReq.Header.Set("Authorization", "Bearer "+token)
	listRec := httptest.NewRecorder()
	s.ServeHTTP(listRec, listReq)
	var txs []Transaction
	if err := json.Unmarshal(listRec.Body.Bytes(), &txs); err != nil {
		t.Fatalf("decode transactions: %v", err)
	}
	if len(txs) != 2 {
		t.Fatalf("expected 2 transactions, got %d", len(txs))
	}
	for _, tx := range txs {
		if tx.CategoryID <= 0 || tx.TagID <= 0 {
			t.Fatalf("expected valid system category/tag IDs, got %+v", tx)
		}
	}
}

func TestValidationRejectsOversizedBodyAndNonFiniteAmounts(t *testing.T) {
	s, token, cleanup := setupTestServer(t)
	defer cleanup()

	huge := `{"password":"` + strings.Repeat("a", int(maxJSONBodyBytes)+64) + `"}`
	req := httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader(huge))
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for oversized login body, got %d", rec.Code)
	}

	// Overflow amount (> 1e12 yuan) must be rejected on budget, transaction, and subscription endpoints.
	cases := []struct {
		method string
		path   string
		body   string
	}{
		{http.MethodPut, "/api/budgets", `{"amount":1e20}`},
		{http.MethodPost, "/api/transactions", `{"type":"expense","amount":1e20,"description":"overflow","payment_method_id":1,"category_id":1,"tag_id":1}`},
		{http.MethodPost, "/api/payment-methods", `{"name":"溢出账户","initial_balance":1e20}`},
		{http.MethodPost, "/api/subscriptions", `{"name":"溢出订阅","amount":1e20,"billing_day":1}`},
	}
	for _, tc := range cases {
		r := httptest.NewRequest(tc.method, tc.path, strings.NewReader(tc.body))
		r.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		if w.Code != http.StatusBadRequest {
			t.Fatalf("%s %s expected 400 for overflow amount, got %d (%s)", tc.method, tc.path, w.Code, w.Body.String())
		}
	}
}

func TestStatsHalfOpenIntervalIncludesSubSecondEndOfMonth(t *testing.T) {
	s, token, cleanup := setupTestServer(t)
	defer cleanup()

	origNow := nowFunc
	fixed := time.Date(2026, 10, 15, 12, 0, 0, 0, time.Local)
	nowFunc = func() time.Time { return fixed }
	defer func() { nowFunc = origNow }()

	endOfMonthSubSec := time.Date(2026, 10, 31, 23, 59, 59, 500_000_000, time.Local).UTC().Format(time.RFC3339Nano)
	body, _ := json.Marshal(map[string]any{
		"type":              "expense",
		"amount":            88.5,
		"description":       "月末子秒账单",
		"payment_method_id": 1,
		"category_id":       1,
		"tag_id":            1,
		"transacted_at":     endOfMonthSubSec,
	})
	req := httptest.NewRequest(http.MethodPost, "/api/transactions", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create sub-second tx failed: %d %s", rec.Code, rec.Body.String())
	}

	sReq := httptest.NewRequest(http.MethodGet, "/api/stats/summary", nil)
	sReq.Header.Set("Authorization", "Bearer "+token)
	sRec := httptest.NewRecorder()
	s.ServeHTTP(sRec, sReq)
	var summary StatsSummaryResponse
	if err := json.Unmarshal(sRec.Body.Bytes(), &summary); err != nil {
		t.Fatalf("decode summary: %v", err)
	}
	if summary.MonthExpense != 88.5 {
		t.Fatalf("expected month_expense 88.5 including sub-second end-of-month tx, got %v", summary.MonthExpense)
	}
}

func TestSyncPushBlocksServerOnlyEndpointsAndBumpsRevisionOnce(t *testing.T) {
	s, token, cleanup := setupTestServer(t)
	defer cleanup()

	beforeRev, err := s.currentSyncRevision()
	if err != nil {
		t.Fatalf("read initial rev: %v", err)
	}

	payload := `{
		"ops": [
			{"op_id":"op-blocked-fx","method":"POST","path":"/api/exchange-rate/sync"},
			{"op_id":"op-blocked-fx-dot","method":"POST","path":"/api/./exchange-rate//sync/"},
			{"op_id":"op-blocked-csv","method":"POST","path":"/api/import/transactions.csv"},
			{"op_id":"op-blocked-sync-dot","method":"POST","path":"/api/./sync/push"},
			{"op_id":"op-tx-1","method":"POST","path":"/api/transactions","body":{"type":"expense","amount":10,"description":"同步1","payment_method_id":1,"category_id":1,"tag_id":1}},
			{"op_id":"op-tx-2","method":"POST","path":"/api/transactions","body":{"type":"expense","amount":20,"description":"同步2","payment_method_id":1,"category_id":1,"tag_id":1}}
		]
	}`
	req := httptest.NewRequest(http.MethodPost, "/api/sync/push", strings.NewReader(payload))
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("sync push failed: %d %s", rec.Code, rec.Body.String())
	}

	var resp SyncPushResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode sync push response: %v", err)
	}
	if len(resp.Results) != 6 {
		t.Fatalf("expected 6 results, got %d", len(resp.Results))
	}
	for i := 0; i < 4; i++ {
		if resp.Results[i].Status != "failed" {
			t.Fatalf("expected blocked endpoint result[%d] to fail, got %+v", i, resp.Results[i])
		}
	}
	if resp.Results[4].Status != "applied" || resp.Results[5].Status != "applied" {
		t.Fatalf("expected transaction ops to apply, got %+v %+v", resp.Results[4], resp.Results[5])
	}
	if resp.Revision != beforeRev+1 {
		t.Fatalf("expected single revision bump from %d to %d, got %d", beforeRev, beforeRev+1, resp.Revision)
	}
}

func TestSecurityHeadersPresent(t *testing.T) {
	s, _, cleanup := setupTestServer(t)
	defer cleanup()

	req := httptest.NewRequest(http.MethodGet, "/api/health", nil)
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("missing X-Content-Type-Options: nosniff")
	}
	if rec.Header().Get("X-Frame-Options") != "DENY" {
		t.Fatalf("missing X-Frame-Options: DENY")
	}
	if rec.Header().Get("Referrer-Policy") != "same-origin" {
		t.Fatalf("missing Referrer-Policy: same-origin")
	}
}
