package server

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"ledger/internal/db"
	_ "modernc.org/sqlite"
)

func setupEnhancedTestServer(t *testing.T) (*Server, string, func(method, path string, body any, wantCode int, out any)) {
	t.Helper()
	dbPath := filepath.Join(t.TempDir(), "test.db")
	database, err := db.InitDB(dbPath)
	if err != nil {
		t.Fatalf("InitDB failed: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })

	srv := New(database, nil, "admin123", "test-secret")
	loginBody, _ := json.Marshal(map[string]string{"password": "admin123"})
	req := httptest.NewRequest(http.MethodPost, "/api/auth/login", bytes.NewReader(loginBody))
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("login failed: %d %s", rec.Code, rec.Body.String())
	}
	var loginRes struct {
		Token string `json:"token"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &loginRes)

	doReq := func(method, path string, body any, wantCode int, out any) {
		t.Helper()
		var reader *bytes.Reader
		if body != nil {
			b, err := json.Marshal(body)
			if err != nil {
				t.Fatalf("marshal body: %v", err)
			}
			reader = bytes.NewReader(b)
		} else {
			reader = bytes.NewReader(nil)
		}
		r := httptest.NewRequest(method, path, reader)
		r.Header.Set("Authorization", "Bearer "+loginRes.Token)
		if body != nil {
			r.Header.Set("Content-Type", "application/json")
		}
		w := httptest.NewRecorder()
		srv.ServeHTTP(w, r)
		if w.Code != wantCode {
			t.Fatalf("%s %s: expected status %d, got %d: %s", method, path, wantCode, w.Code, w.Body.String())
		}
		if out != nil {
			if err := json.Unmarshal(w.Body.Bytes(), out); err != nil {
				t.Fatalf("%s %s: decode response: %v (%s)", method, path, err, w.Body.String())
			}
		}
	}

	return srv, loginRes.Token, doReq
}

func TestPartialRefundAndNetAccounting(t *testing.T) {
	_, _, doReq := setupEnhancedTestServer(t)

	var cats []Category
	doReq(http.MethodGet, "/api/categories", nil, http.StatusOK, &cats)
	var pms []PaymentMethod
	doReq(http.MethodGet, "/api/payment-methods", nil, http.StatusOK, &pms)

	expenseCat := cats[0]
	expenseTag := expenseCat.Tags[0]
	assetPM := pms[0]

	var created Transaction
	doReq(http.MethodPost, "/api/transactions", map[string]any{
		"type":              "expense",
		"amount":            100.00,
		"description":       "星巴克精品咖啡豆礼盒",
		"payment_method_id": assetPM.ID,
		"category_id":       expenseCat.ID,
		"tag_id":            expenseTag.ID,
		"transacted_at":     time.Now().UTC().Format(time.RFC3339),
	}, http.StatusCreated, &created)

	// Invalid partial refund exceeding original amount
	doReq(http.MethodPost, "/api/transactions/"+strconvI(created.ID)+"/refund", map[string]any{"amount": 120.0}, http.StatusBadRequest, nil)

	// Partial refund of 35.50 -> net expense 64.50
	var refunded Transaction
	doReq(http.MethodPost, "/api/transactions/"+strconvI(created.ID)+"/refund", map[string]any{"amount": 35.50}, http.StatusOK, &refunded)
	if refunded.RefundAmountCents != 3550 || math.Abs(refunded.RefundAmount-35.50) > 1e-6 || refunded.RefundedAt == nil {
		t.Fatalf("unexpected partial refund payload: %+v", refunded)
	}

	var summary StatsSummaryResponse
	doReq(http.MethodGet, "/api/stats/summary", nil, http.StatusOK, &summary)
	if math.Abs(summary.MonthExpense-64.50) > 1e-6 {
		t.Fatalf("expected net month expense 64.50, got %.2f", summary.MonthExpense)
	}
	if math.Abs(summary.AssetSummary.TotalAssets-(-64.50)) > 1e-6 {
		t.Fatalf("expected net asset balance -64.50, got %.2f", summary.AssetSummary.TotalAssets)
	}

	var rangeStats RangeStatsResponse
	doReq(http.MethodGet, "/api/stats/range", nil, http.StatusOK, &rangeStats)
	if rangeStats.ExpenseCount != 1 || math.Abs(rangeStats.Expense-64.50) > 1e-6 {
		t.Fatalf("expected range expense count 1 and net 64.50, got count=%d exp=%.2f", rangeStats.ExpenseCount, rangeStats.Expense)
	}

	// Full refund (empty body) -> net 0 and count 0
	doReq(http.MethodPost, "/api/transactions/"+strconvI(created.ID)+"/refund", nil, http.StatusOK, &refunded)
	if refunded.RefundAmountCents != 10000 {
		t.Fatalf("expected full refund 10000 cents, got %d", refunded.RefundAmountCents)
	}
	doReq(http.MethodGet, "/api/stats/range", nil, http.StatusOK, &rangeStats)
	if rangeStats.ExpenseCount != 0 || rangeStats.Expense != 0 {
		t.Fatalf("expected 0 after full refund, got count=%d exp=%.2f", rangeStats.ExpenseCount, rangeStats.Expense)
	}

	// Cancel refund -> restores full 100.00
	var cleared Transaction
	doReq(http.MethodDelete, "/api/transactions/"+strconvI(created.ID)+"/refund", nil, http.StatusOK, &cleared)
	if cleared.RefundAmountCents != 0 || cleared.RefundedAt != nil {
		t.Fatalf("expected refund cleared, got %+v", cleared)
	}
}

func TestFTS5SearchAndRenameSync(t *testing.T) {
	_, _, doReq := setupEnhancedTestServer(t)

	var cats []Category
	doReq(http.MethodGet, "/api/categories", nil, http.StatusOK, &cats)
	var pms []PaymentMethod
	doReq(http.MethodGet, "/api/payment-methods", nil, http.StatusOK, &pms)

	cat := cats[0]
	tag := cat.Tags[0]
	pm := pms[0]

	doReq(http.MethodPost, "/api/transactions", map[string]any{
		"type":              "expense",
		"amount":            42.0,
		"description":       "手冲埃塞俄比亚咖啡",
		"payment_method_id": pm.ID,
		"category_id":       cat.ID,
		"tag_id":            tag.ID,
	}, http.StatusCreated, nil)

	// 3+ char Chinese FTS5 search
	var found []Transaction
	doReq(http.MethodGet, "/api/transactions?all=1&q=埃塞俄比亚", nil, http.StatusOK, &found)
	if len(found) != 1 {
		t.Fatalf("expected 1 match for FTS5 query, got %d", len(found))
	}

	// 2-char Chinese LIKE fallback search
	doReq(http.MethodGet, "/api/transactions?all=1&q=手冲", nil, http.StatusOK, &found)
	if len(found) != 1 {
		t.Fatalf("expected 1 match for 2-char query, got %d", len(found))
	}

	// Rename category and verify FTS5 auto-syncs via trigger
	doReq(http.MethodPut, "/api/categories/"+strconvI(cat.ID), map[string]any{
		"name":       "精致茶饮美食",
		"sort_order": cat.SortOrder,
	}, http.StatusOK, nil)

	doReq(http.MethodGet, "/api/transactions?all=1&q=精致茶饮", nil, http.StatusOK, &found)
	if len(found) != 1 {
		t.Fatalf("expected FTS5 trigger sync after category rename, got %d", len(found))
	}
}

func TestTemplatesAndBatchOperations(t *testing.T) {
	_, _, doReq := setupEnhancedTestServer(t)

	var cats []Category
	doReq(http.MethodGet, "/api/categories", nil, http.StatusOK, &cats)
	var pms []PaymentMethod
	doReq(http.MethodGet, "/api/payment-methods", nil, http.StatusOK, &pms)

	cat1 := cats[0]
	cat2 := cats[1]
	pm1 := pms[0]
	pm2 := pms[1]

	// Create template
	var tpl TransactionTemplate
	doReq(http.MethodPost, "/api/templates", map[string]any{
		"name":              "早高峰地铁",
		"type":              "expense",
		"amount":            5.0,
		"description":       "通勤地铁",
		"payment_method_id": pm1.ID,
		"category_id":       cat1.ID,
		"tag_id":            cat1.Tags[0].ID,
	}, http.StatusCreated, &tpl)
	if tpl.ID == 0 || tpl.Name != "早高峰地铁" || tpl.CategoryName != cat1.Name {
		t.Fatalf("unexpected created template: %+v", tpl)
	}

	var tpls []TransactionTemplate
	doReq(http.MethodGet, "/api/templates", nil, http.StatusOK, &tpls)
	if len(tpls) != 1 {
		t.Fatalf("expected 1 template, got %d", len(tpls))
	}

	// Create two transactions and batch update them
	var tx1, tx2 Transaction
	doReq(http.MethodPost, "/api/transactions", map[string]any{
		"type": "expense", "amount": 10, "description": "批量测试一",
		"payment_method_id": pm1.ID, "category_id": cat1.ID, "tag_id": cat1.Tags[0].ID,
	}, http.StatusCreated, &tx1)
	doReq(http.MethodPost, "/api/transactions", map[string]any{
		"type": "expense", "amount": 20, "description": "批量测试二",
		"payment_method_id": pm1.ID, "category_id": cat1.ID, "tag_id": cat1.Tags[0].ID,
	}, http.StatusCreated, &tx2)

	var batchUpRes struct {
		Updated int64 `json:"updated"`
	}
	doReq(http.MethodPost, "/api/transactions/batch-update", map[string]any{
		"ids":               []int64{tx1.ID, tx2.ID},
		"category_id":       cat2.ID,
		"tag_id":            cat2.Tags[0].ID,
		"payment_method_id": pm2.ID,
	}, http.StatusOK, &batchUpRes)
	if batchUpRes.Updated != 2 {
		t.Fatalf("expected 2 updated, got %d", batchUpRes.Updated)
	}

	// Verify updated category is searchable via FTS5
	var found []Transaction
	doReq(http.MethodGet, "/api/transactions?all=1&category_id="+strconvI(cat2.ID), nil, http.StatusOK, &found)
	if len(found) != 2 || found[0].PaymentMethodID != pm2.ID {
		t.Fatalf("batch update did not apply cleanly: %+v", found)
	}

	// Batch delete
	var batchDelRes struct {
		Deleted int64 `json:"deleted"`
	}
	doReq(http.MethodPost, "/api/transactions/batch-delete", map[string]any{
		"ids": []int64{tx1.ID, tx2.ID},
	}, http.StatusOK, &batchDelRes)
	if batchDelRes.Deleted != 2 {
		t.Fatalf("expected 2 deleted, got %d", batchDelRes.Deleted)
	}

	// Delete template
	doReq(http.MethodDelete, "/api/templates/"+strconvI(tpl.ID), nil, http.StatusOK, nil)
}

func TestMultiCycleSubscriptionAndOneClickRecord(t *testing.T) {
	_, _, doReq := setupEnhancedTestServer(t)

	var cats []Category
	doReq(http.MethodGet, "/api/categories", nil, http.StatusOK, &cats)
	var pms []PaymentMethod
	doReq(http.MethodGet, "/api/payment-methods", nil, http.StatusOK, &pms)

	// Set exchange rate to 7.20
	doReq(http.MethodPut, "/api/exchange-rate", map[string]any{"usd_cny": 7.20}, http.StatusOK, nil)

	// Create yearly USD subscription
	var sub Subscription
	doReq(http.MethodPost, "/api/subscriptions", map[string]any{
		"name":              "iCloud+ 年付",
		"amount":            10.00,
		"billing_cycle":     "yearly",
		"billing_month":     6,
		"billing_day":       15,
		"currency":          "USD",
		"status":            "active",
		"category_id":       cats[0].ID,
		"tag_id":            cats[0].Tags[0].ID,
		"payment_method_id": pms[0].ID,
	}, http.StatusCreated, &sub)
	if sub.BillingCycle != "yearly" || sub.BillingMonth == nil || *sub.BillingMonth != 6 {
		t.Fatalf("unexpected yearly subscription: %+v", sub)
	}

	// One-click record uses saved defaults and converts 10 USD * 7.20 = 72.00 CNY
	var recRes struct {
		Transaction  Transaction  `json:"transaction"`
		Subscription Subscription `json:"subscription"`
	}
	doReq(http.MethodPost, "/api/subscriptions/"+strconvI(sub.ID)+"/record", map[string]any{}, http.StatusCreated, &recRes)
	if recRes.Transaction.AmountCents != -7200 || recRes.Transaction.Description != "iCloud+ 年付" {
		t.Fatalf("unexpected recorded tx: %+v", recRes.Transaction)
	}
	if recRes.Subscription.LastRecordedAt == nil {
		t.Fatalf("expected last_recorded_at to be populated")
	}

	// Weekly validation: day 8 fails
	doReq(http.MethodPost, "/api/subscriptions", map[string]any{
		"name":          "周卡测试",
		"amount":        9.9,
		"billing_cycle": "weekly",
		"billing_day":   8,
		"status":        "active",
	}, http.StatusBadRequest, nil)
}

func TestLegacyDBLosslessUpgradeWithRefundAndFTS(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "legacy.db")
	raw, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("open raw db: %v", err)
	}
	_, err = raw.Exec(`
		CREATE TABLE categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, sort_order INTEGER DEFAULT 0, type TEXT NOT NULL DEFAULT 'expense', exclude_from_stats INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
		CREATE TABLE tags (id INTEGER PRIMARY KEY AUTOINCREMENT, category_id INTEGER NOT NULL, name TEXT NOT NULL, sort_order INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(category_id, name));
		CREATE TABLE payment_methods (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, sort_order INTEGER DEFAULT 0, type TEXT NOT NULL DEFAULT 'asset', initial_balance_cents INTEGER NOT NULL DEFAULT 0, credit_limit_cents INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
		CREATE TABLE transactions (id INTEGER PRIMARY KEY AUTOINCREMENT, amount_cents INTEGER NOT NULL, description TEXT NOT NULL, payment_method_id INTEGER NOT NULL, category_id INTEGER NOT NULL, tag_id INTEGER NOT NULL, transacted_at TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'expense', source_payment_method_id INTEGER DEFAULT NULL, fee_cents INTEGER NOT NULL DEFAULT 0, refunded_at TEXT DEFAULT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
		CREATE TABLE subscriptions (id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER DEFAULT NULL, name TEXT NOT NULL, amount_cents INTEGER NOT NULL, billing_day INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'active', currency TEXT NOT NULL DEFAULT 'CNY', sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
		CREATE TABLE system_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
		INSERT INTO system_meta (key, value) VALUES ('seed_initialized', 'true');
		INSERT INTO categories (id, name, type) VALUES (1, '餐饮', 'expense');
		INSERT INTO tags (id, category_id, name) VALUES (1, 1, '午餐');
		INSERT INTO payment_methods (id, name, type) VALUES (1, '微信', 'asset');
		INSERT INTO transactions (id, amount_cents, description, payment_method_id, category_id, tag_id, transacted_at, type, refunded_at) VALUES (1, -5500, '老库已退款外卖订单', 1, 1, 1, '2026-12-01T10:00:00Z', 'expense', '2026-12-02T10:00:00Z');
		INSERT INTO subscriptions (id, name, amount_cents, billing_day) VALUES (1, '老库订阅服务', 1800, 5);
	`)
	if err != nil {
		t.Fatalf("seed legacy schema: %v", err)
	}
	_ = raw.Close()

	upgraded, err := db.InitDB(dbPath)
	if err != nil {
		t.Fatalf("InitDB upgrade failed: %v", err)
	}
	defer upgraded.Close()

	var refundCents int64
	if err := upgraded.QueryRow("SELECT refund_amount_cents FROM transactions WHERE id = 1").Scan(&refundCents); err != nil {
		t.Fatalf("query migrated refund_amount_cents: %v", err)
	}
	if refundCents != 5500 {
		t.Fatalf("expected backfilled refund_amount_cents=5500, got %d", refundCents)
	}

	var cycle string
	if err := upgraded.QueryRow("SELECT billing_cycle FROM subscriptions WHERE id = 1").Scan(&cycle); err != nil {
		t.Fatalf("query migrated billing_cycle: %v", err)
	}
	if cycle != "monthly" {
		t.Fatalf("expected default billing_cycle=monthly, got %q", cycle)
	}

	var ftsMatch int
	if err := upgraded.QueryRow(`SELECT COUNT(*) FROM transactions_fts WHERE transactions_fts MATCH '"外卖订单"'`).Scan(&ftsMatch); err != nil {
		t.Fatalf("query backfilled fts5: %v", err)
	}
	if ftsMatch != 1 {
		t.Fatalf("expected FTS5 backfill to index legacy transaction, got %d", ftsMatch)
	}
}

func TestExportCSVJSONAndSQLiteBackup(t *testing.T) {
	srv, token, doReq := setupEnhancedTestServer(t)

	var cats []Category
	doReq(http.MethodGet, "/api/categories", nil, http.StatusOK, &cats)
	var pms []PaymentMethod
	doReq(http.MethodGet, "/api/payment-methods", nil, http.StatusOK, &pms)

	var tx Transaction
	doReq(http.MethodPost, "/api/transactions", map[string]any{
		"type":              "expense",
		"amount":            100.00,
		"description":       "导出测试账单",
		"payment_method_id": pms[0].ID,
		"category_id":       cats[0].ID,
		"tag_id":            cats[0].Tags[0].ID,
		"transacted_at":     time.Now().UTC().Format(time.RFC3339),
	}, http.StatusCreated, &tx)
	doReq(http.MethodPost, "/api/transactions/"+strconvI(tx.ID)+"/refund", map[string]any{"amount": 25.00}, http.StatusOK, nil)

	// 1. CSV export with UTF-8 BOM and net amount
	reqCSV := httptest.NewRequest(http.MethodGet, "/api/export/transactions.csv", nil)
	reqCSV.Header.Set("Authorization", "Bearer "+token)
	recCSV := httptest.NewRecorder()
	srv.ServeHTTP(recCSV, reqCSV)
	if recCSV.Code != http.StatusOK {
		t.Fatalf("csv export status %d: %s", recCSV.Code, recCSV.Body.String())
	}
	csvBytes := recCSV.Body.Bytes()
	if !bytes.HasPrefix(csvBytes, []byte{0xEF, 0xBB, 0xBF}) {
		t.Fatalf("expected UTF-8 BOM in csv export")
	}
	csvStr := string(csvBytes[3:])
	if !strings.Contains(csvStr, "导出测试账单") || !strings.Contains(csvStr, "-75.00") || !strings.Contains(csvStr, "部分退款") {
		t.Fatalf("unexpected csv content: %s", csvStr)
	}

	// 2. JSON snapshot export
	var snapshot backupPayload
	doReq(http.MethodGet, "/api/export/backup.json", nil, http.StatusOK, &snapshot)
	if snapshot.Version != 1 || len(snapshot.Transactions) != 1 || snapshot.Transactions[0].RefundAmountCents != 2500 {
		t.Fatalf("unexpected json backup payload: %+v", snapshot)
	}

	// 3. Consistent SQLite VACUUM INTO backup
	reqDB := httptest.NewRequest(http.MethodGet, "/api/export/backup.db", nil)
	reqDB.Header.Set("Authorization", "Bearer "+token)
	recDB := httptest.NewRecorder()
	srv.ServeHTTP(recDB, reqDB)
	if recDB.Code != http.StatusOK {
		t.Fatalf("db backup status %d: %s", recDB.Code, recDB.Body.String())
	}
	backupPath := filepath.Join(t.TempDir(), "downloaded.db")
	if err := os.WriteFile(backupPath, recDB.Body.Bytes(), 0o600); err != nil {
		t.Fatalf("write backup db: %v", err)
	}
	bDB, err := sql.Open("sqlite", backupPath)
	if err != nil {
		t.Fatalf("open backup db: %v", err)
	}
	defer bDB.Close()
	var desc string
	if err := bDB.QueryRow("SELECT description FROM transactions WHERE id = ?", tx.ID).Scan(&desc); err != nil {
		t.Fatalf("query backup db: %v", err)
	}
	if desc != "导出测试账单" {
		t.Fatalf("unexpected backup description: %q", desc)
	}
}

func TestMonthlyAndCategoryBudgets(t *testing.T) {
	_, _, doReq := setupEnhancedTestServer(t)

	var cats []Category
	doReq(http.MethodGet, "/api/categories", nil, http.StatusOK, &cats)
	var pms []PaymentMethod
	doReq(http.MethodGet, "/api/payment-methods", nil, http.StatusOK, &pms)

	var expCat Category
	for _, c := range cats {
		if c.Type == "expense" && !c.ExcludeFromStats && len(c.Tags) > 0 {
			expCat = c
			break
		}
	}

	// Set total monthly budget = 1000 and category budget = 100
	var list []BudgetProgress
	doReq(http.MethodPut, "/api/budgets", map[string]any{"amount": 1000}, http.StatusOK, &list)
	doReq(http.MethodPut, "/api/budgets", map[string]any{"category_id": expCat.ID, "amount": 100}, http.StatusOK, &list)
	if len(list) != 2 || list[0].CategoryID != nil || list[1].CategoryID == nil {
		t.Fatalf("unexpected initial budgets: %+v", list)
	}

	// Add 120 expense, then partial refund 30 -> net spent 90 (warning on 100 cat budget, normal on 1000 total)
	var tx Transaction
	doReq(http.MethodPost, "/api/transactions", map[string]any{
		"type":              "expense",
		"amount":            120.0,
		"description":       "预算测试消费",
		"payment_method_id": pms[0].ID,
		"category_id":       expCat.ID,
		"tag_id":            expCat.Tags[0].ID,
		"transacted_at":     time.Now().UTC().Format(time.RFC3339),
	}, http.StatusCreated, &tx)
	doReq(http.MethodPost, "/api/transactions/"+strconvI(tx.ID)+"/refund", map[string]any{"amount": 30.0}, http.StatusOK, nil)

	doReq(http.MethodGet, "/api/budgets", nil, http.StatusOK, &list)
	if list[0].SpentCents != 9000 || list[0].Status != "normal" {
		t.Fatalf("unexpected total budget progress: %+v", list[0])
	}
	if list[1].SpentCents != 9000 || list[1].Status != "warning" || list[1].UsageRate != 90 {
		t.Fatalf("unexpected category budget progress: %+v", list[1])
	}

	// Update category budget to 80 -> now 90/80 exceeded
	doReq(http.MethodPut, "/api/budgets", map[string]any{"category_id": expCat.ID, "amount": 80}, http.StatusOK, &list)
	if list[1].Status != "exceeded" || list[1].RemainingCents != -1000 {
		t.Fatalf("expected exceeded budget, got %+v", list[1])
	}

	// Delete category budget
	doReq(http.MethodDelete, "/api/budgets/"+strconvI(list[1].ID), nil, http.StatusOK, nil)
	doReq(http.MethodGet, "/api/budgets", nil, http.StatusOK, &list)
	if len(list) != 1 {
		t.Fatalf("expected 1 remaining budget, got %d", len(list))
	}
}

func TestAssetCalibrationAndNetWorthTrend(t *testing.T) {
	_, _, doReq := setupEnhancedTestServer(t)

	var cats []Category
	doReq(http.MethodGet, "/api/categories", nil, http.StatusOK, &cats)
	var expCat, incCat Category
	for _, c := range cats {
		if c.Type == "expense" && !c.ExcludeFromStats && len(c.Tags) > 0 && expCat.ID == 0 {
			expCat = c
		}
		if c.Type == "income" && len(c.Tags) > 0 && incCat.ID == 0 {
			incCat = c
		}
	}

	var bank, card PaymentMethod
	doReq(http.MethodPost, "/api/payment-methods", map[string]any{
		"name":            "校准测试储蓄卡",
		"type":            "asset",
		"initial_balance": 1000.0,
	}, http.StatusCreated, &bank)
	doReq(http.MethodPost, "/api/payment-methods", map[string]any{
		"name":            "校准测试信用卡",
		"type":            "liability",
		"initial_balance": 500.0,
		"credit_limit":    5000.0,
	}, http.StatusCreated, &card)

	// Current month: +2000 income on bank, -300 expense on card -> net worth +1700 this month
	now := time.Now().UTC().Format(time.RFC3339)
	doReq(http.MethodPost, "/api/transactions", map[string]any{
		"type": "income", "amount": 2000.0, "description": "工资",
		"payment_method_id": bank.ID, "category_id": incCat.ID, "tag_id": incCat.Tags[0].ID,
		"transacted_at": now,
	}, http.StatusCreated, nil)
	doReq(http.MethodPost, "/api/transactions", map[string]any{
		"type": "expense", "amount": 300.0, "description": "刷卡购物",
		"payment_method_id": card.ID, "category_id": expCat.ID, "tag_id": expCat.Tags[0].ID,
		"transacted_at": now,
	}, http.StatusCreated, nil)

	// Calibrate bank from 3000 -> 3500 (+500 initial_balance) and card debt from 800 -> 700 (-100 initial_balance)
	var calBank calibrateResponse
	doReq(http.MethodPost, "/api/payment-methods/"+strconvI(bank.ID)+"/calibrate", map[string]any{
		"target_balance": 3500.0,
	}, http.StatusOK, &calBank)
	if math.Abs(calBank.Delta-500.0) > 0.001 || math.Abs(calBank.CurrentValue-3500.0) > 0.001 {
		t.Fatalf("unexpected bank calibration: %+v", calBank)
	}

	var calCard calibrateResponse
	doReq(http.MethodPost, "/api/payment-methods/"+strconvI(card.ID)+"/calibrate", map[string]any{
		"target_balance": 700.0,
	}, http.StatusOK, &calCard)
	if math.Abs(calCard.Delta-(-100.0)) > 0.001 || math.Abs(calCard.CurrentValue-700.0) > 0.001 {
		t.Fatalf("unexpected card calibration: %+v", calCard)
	}

	// Verify calibration did NOT pollute monthly stats
	var summary StatsSummaryResponse
	doReq(http.MethodGet, "/api/stats/summary", nil, http.StatusOK, &summary)
	if math.Abs(summary.MonthExpense-300.0) > 0.001 || math.Abs(summary.MonthIncome-2000.0) > 0.001 {
		t.Fatalf("calibration polluted stats: exp=%.2f inc=%.2f", summary.MonthExpense, summary.MonthIncome)
	}

	// Verify 6-month net worth trend: current month = 2800 (3500-700), previous month = 2800 - 1700 = 1100
	var trend []NetWorthPoint
	doReq(http.MethodGet, "/api/stats/net-worth-trend", nil, http.StatusOK, &trend)
	if len(trend) != 6 {
		t.Fatalf("expected 6 net worth points, got %d", len(trend))
	}
	cur := trend[5]
	prev := trend[4]
	if math.Abs(cur.NetAssets-2800.0) > 0.001 {
		t.Fatalf("expected current net assets 2800, got %+v", cur)
	}
	if math.Abs(prev.NetAssets-1100.0) > 0.001 {
		t.Fatalf("expected previous month net assets 1100, got %+v", prev)
	}
}

func TestImportTransactionsCSVRoundTripAndValidation(t *testing.T) {
	srv, token, doReq := setupEnhancedTestServer(t)

	// Prepare CSV with UTF-8 BOM, valid expense + partial refund, new category/tag, and one invalid row
	csvContent := "\xEF\xBB\xBF交易时间,类型,金额(元),退款金额(元),手续费(元),分类,细分标签,支付渠道,来源渠道,备注\n" +
		"2026-12-20 12:30:00,支出,-88.50,18.50,0,旅行度假,景区门票,微信支付,,植物园门票\n" +
		"2026-12-21,收入,500.00,0,0,工资薪酬,奖金,招商银行卡,,项目奖金\n" +
		"2026-12-22,支出,abc,0,0,餐饮美食,午餐,微信支付,,坏数据行\n"

	// 1. Dry-run preview does not write to DB
	reqDry := httptest.NewRequest(http.MethodPost, "/api/import/transactions.csv?dry_run=1", strings.NewReader(csvContent))
	reqDry.Header.Set("Authorization", "Bearer "+token)
	reqDry.Header.Set("Content-Type", "text/csv; charset=utf-8")
	recDry := httptest.NewRecorder()
	srv.ServeHTTP(recDry, reqDry)
	if recDry.Code != http.StatusOK {
		t.Fatalf("dry run status %d: %s", recDry.Code, recDry.Body.String())
	}
	var dryRes CSVImportResponse
	if err := json.Unmarshal(recDry.Body.Bytes(), &dryRes); err != nil {
		t.Fatalf("unmarshal dry run: %v", err)
	}
	if !dryRes.DryRun || dryRes.ValidRows != 2 || dryRes.SkippedRows != 1 || dryRes.Imported != 0 {
		t.Fatalf("unexpected dry run result: %+v", dryRes)
	}

	// 2. Commit import
	reqImp := httptest.NewRequest(http.MethodPost, "/api/import/transactions.csv", strings.NewReader(csvContent))
	reqImp.Header.Set("Authorization", "Bearer "+token)
	reqImp.Header.Set("Content-Type", "text/csv; charset=utf-8")
	recImp := httptest.NewRecorder()
	srv.ServeHTTP(recImp, reqImp)
	if recImp.Code != http.StatusOK {
		t.Fatalf("import status %d: %s", recImp.Code, recImp.Body.String())
	}
	var impRes CSVImportResponse
	if err := json.Unmarshal(recImp.Body.Bytes(), &impRes); err != nil {
		t.Fatalf("unmarshal import: %v", err)
	}
	if impRes.Imported != 2 {
		t.Fatalf("expected 2 imported rows, got %+v", impRes)
	}

	// 3. Verify FTS5 search finds imported item & partial refund preserved
	var found []Transaction
	doReq(http.MethodGet, "/api/transactions?all=1&q=植物园门票", nil, http.StatusOK, &found)
	if len(found) != 1 || found[0].AmountCents != -8850 || found[0].RefundAmountCents != 1850 || found[0].CategoryName != "旅行度假" {
		t.Fatalf("unexpected imported transaction: %+v", found)
	}
}

func TestTemplateUpdateAndTagEndpoints(t *testing.T) {
	_, _, doReq := setupEnhancedTestServer(t)

	var cats []Category
	doReq(http.MethodGet, "/api/categories", nil, http.StatusOK, &cats)
	var pms []PaymentMethod
	doReq(http.MethodGet, "/api/payment-methods", nil, http.StatusOK, &pms)

	cat := cats[0]
	pm := pms[0]

	// 1. Create -> update -> 404/400 on templates
	var created TransactionTemplate
	doReq(http.MethodPost, "/api/templates", map[string]any{
		"name":              "早间咖啡",
		"type":              "expense",
		"amount":            18,
		"description":       "美式",
		"payment_method_id": pm.ID,
		"category_id":       cat.ID,
		"tag_id":            cat.Tags[0].ID,
	}, http.StatusCreated, &created)

	var updated TransactionTemplate
	doReq(http.MethodPut, "/api/templates/"+strconvI(created.ID), map[string]any{
		"name":              "午间咖啡",
		"type":              "expense",
		"amount":            26.5,
		"description":       "拿铁",
		"payment_method_id": pm.ID,
		"category_id":       cat.ID,
		"tag_id":            cat.Tags[0].ID,
		"sort_order":        3,
	}, http.StatusOK, &updated)
	if updated.Name != "午间咖啡" || updated.AmountCents != 2650 || updated.SortOrder != 3 {
		t.Fatalf("unexpected updated template: %+v", updated)
	}

	doReq(http.MethodPut, "/api/templates/999999", map[string]any{
		"name":              "不存在",
		"type":              "expense",
		"amount":            10,
		"payment_method_id": pm.ID,
		"category_id":       cat.ID,
		"tag_id":            cat.Tags[0].ID,
	}, http.StatusNotFound, nil)
	doReq(http.MethodPut, "/api/templates/not-an-id", map[string]any{}, http.StatusBadRequest, nil)

	// 2. List & update tags (filter, invalid category_id, rename, duplicate conflict)
	var allTags []Tag
	doReq(http.MethodGet, "/api/tags", nil, http.StatusOK, &allTags)
	if len(allTags) == 0 {
		t.Fatalf("expected seeded tags")
	}

	var catTags []Tag
	doReq(http.MethodGet, "/api/tags?category_id="+strconvI(cat.ID), nil, http.StatusOK, &catTags)
	if len(catTags) < 2 {
		t.Fatalf("expected >=2 tags for category %d, got %d", cat.ID, len(catTags))
	}
	doReq(http.MethodGet, "/api/tags?category_id=abc", nil, http.StatusBadRequest, nil)

	var renamed Tag
	doReq(http.MethodPut, "/api/tags/"+strconvI(catTags[0].ID), map[string]any{
		"name":       "早午餐",
		"sort_order": 5,
	}, http.StatusOK, &renamed)
	if renamed.Name != "早午餐" || renamed.SortOrder != 5 {
		t.Fatalf("unexpected renamed tag: %+v", renamed)
	}
	// Duplicate sibling name -> 400
	doReq(http.MethodPut, "/api/tags/"+strconvI(catTags[0].ID), map[string]any{
		"name": catTags[1].Name,
	}, http.StatusBadRequest, nil)
	// Empty name -> 400
	doReq(http.MethodPut, "/api/tags/"+strconvI(catTags[0].ID), map[string]any{
		"name": "   ",
	}, http.StatusBadRequest, nil)
	// Missing id -> 404
	doReq(http.MethodPut, "/api/tags/999999", map[string]any{
		"name": "不存在标签",
	}, http.StatusNotFound, nil)
}

func strconvI(v int64) string {
	return json.Number(bytes.TrimSpace([]byte(func() string {
		b, _ := json.Marshal(v)
		return string(b)
	}()))).String()
}
