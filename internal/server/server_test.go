package server

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"ledger/internal/db"

	_ "modernc.org/sqlite"
)

func TestTransactionLocalWindow(t *testing.T) {
	originalLocal, originalNow := time.Local, nowFunc
	t.Cleanup(func() { time.Local, nowFunc = originalLocal, originalNow })
	for _, tc := range []struct {
		zone  string
		month time.Month
		day   int
	}{
		{"Asia/Singapore", time.December, 10},
		{"America/New_York", time.March, 22},
	} {
		t.Run(tc.zone, func(t *testing.T) {
			loc, err := time.LoadLocation(tc.zone)
			if err != nil {
				t.Fatal(err)
			}
			time.Local = loc
			today := time.Date(2026, tc.month, tc.day, 0, 0, 0, 0, loc)
			nowFunc = func() time.Time { return today.Add(13 * time.Hour).UTC() }
			s, token, cleanup := setupTestServer(t)
			defer cleanup()
			get := func(path string, authorized bool, status int, target any) {
				t.Helper()
				req := httptest.NewRequest("GET", path, nil)
				if authorized {
					req.Header.Set("Authorization", "Bearer "+token)
				}
				rec := httptest.NewRecorder()
				s.ServeHTTP(rec, req)
				if rec.Code != status {
					t.Fatalf("%s: expected %d, got %d: %s", path, status, rec.Code, rec.Body.String())
				}
				if target != nil {
					if err := json.NewDecoder(rec.Body).Decode(target); err != nil {
						t.Fatal(err)
					}
				}
			}
			insert := func(date time.Time, label string) int64 {
				t.Helper()
				row, err := s.db.Exec(`INSERT INTO transactions (amount_cents,description,payment_method_id,category_id,tag_id,transacted_at)
     SELECT -100,?,(SELECT MIN(id) FROM payment_methods), category_id,id,? FROM tags ORDER BY id LIMIT 1`, label, date.UTC().Format(time.RFC3339))
				if err != nil {
					t.Fatal(err)
				}
				id, err := row.LastInsertId()
				if err != nil {
					t.Fatal(err)
				}
				return id
			}
			get("/api/transactions/window", false, 401, nil)
			for _, invalid := range []string{"", "0", "-1", "1.5", "x"} {
				get("/api/transactions/window?days="+invalid, true, 400, nil)
			}
			olderDay := today.AddDate(0, 0, -59)
			for _, hour := range []time.Duration{0, 22 * time.Hour} {
				older := olderDay.Add(hour)
				id := insert(older, "older")
				var gap TransactionWindowResponse
				get("/api/transactions/window", true, 200, &gap)
				if len(gap.Items) != 0 || !gap.HasMore || gap.WindowDays != 30 || gap.NextWindowDays == nil || *gap.NextWindowDays != 60 || gap.LatestOlderAt == nil || *gap.LatestOlderAt != older.UTC().Format(time.RFC3339) {
					t.Fatalf("unexpected empty span: %+v", gap)
				}
				if _, err := s.db.Exec("DELETE FROM transactions WHERE id=?", id); err != nil {
					t.Fatal(err)
				}
			}
			insert(today.AddDate(0, 0, -99), "farther")
			var gap TransactionWindowResponse
			get("/api/transactions/window", true, 200, &gap)
			if len(gap.Items) != 0 || gap.NextWindowDays == nil || *gap.NextWindowDays != 120 {
				t.Fatalf("failed to skip empty spans: %+v", gap)
			}
			insert(today.AddDate(0, 0, -30), "day 31")
			insert(today.AddDate(0, 0, 1), "tomorrow")
			first := insert(today.AddDate(0, 0, -29), "window needle")
			var latest int64
			for range 105 {
				latest = insert(today, "window needle")
			}
			var initial, expanded TransactionWindowResponse
			get("/api/transactions/window", true, 200, &initial)
			if len(initial.Items) != 106 || initial.Items[0].ID != latest || initial.Items[105].ID != first || initial.NextWindowDays == nil || *initial.NextWindowDays != 60 {
				t.Fatalf("bad initial ordering or count: %d records", len(initial.Items))
			}
			get("/api/transactions/window?days=120", true, 200, &expanded)
			if len(expanded.Items) != 108 || !reflect.DeepEqual(initial.Items, expanded.Items[:106]) || expanded.HasMore || expanded.NextWindowDays != nil || expanded.LatestOlderAt != nil {
				t.Fatalf("bad terminal window: %d records", len(expanded.Items))
			}
			var all, legacy, offset []Transaction
			get("/api/transactions?all=1&q=needle", true, 200, &all)
			get("/api/transactions?limit=0&q=needle", true, 200, &legacy)
			get("/api/transactions?limit=2&offset=4&q=needle", true, 200, &offset)
			if len(all) != 106 || len(legacy) != 100 || !reflect.DeepEqual(offset, all[4:6]) {
				t.Fatal("transaction list pagination compatibility failed")
			}
		})
	}
}

func TestHandleHealth(t *testing.T) {
	s := New(nil, nil, "admin123", "secret123")

	req := httptest.NewRequest("GET", "/api/health", nil)
	rec := httptest.NewRecorder()

	s.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rec.Code)
	}

	var resp HealthResponse
	if err := json.NewDecoder(rec.Body).Decode(&resp); err != nil {
		t.Fatalf("failed to decode response: %v", err)
	}

	if resp.Status != "ok" {
		t.Errorf("expected status 'ok', got '%s'", resp.Status)
	}

	// Test disconnected DB returns degraded status and 503
	closedDB, _ := sql.Open("sqlite", ":memory:")
	_ = closedDB.Close()
	sDegraded := New(closedDB, nil, "admin123", "secret123")

	reqDegraded := httptest.NewRequest("GET", "/api/health", nil)
	recDegraded := httptest.NewRecorder()
	sDegraded.ServeHTTP(recDegraded, reqDegraded)

	if recDegraded.Code != http.StatusServiceUnavailable {
		t.Errorf("expected status 503 for degraded health, got %d", recDegraded.Code)
	}

	var respDegraded HealthResponse
	if err := json.NewDecoder(recDegraded.Body).Decode(&respDegraded); err != nil {
		t.Fatalf("failed to decode response: %v", err)
	}
	if respDegraded.Status != "degraded" || respDegraded.DB != "disconnected" {
		t.Errorf("expected status 'degraded' and db 'disconnected', got status '%s' and db '%s'", respDegraded.Status, respDegraded.DB)
	}
}

func TestHandleSPA(t *testing.T) {
	mockFS := fstest.MapFS{
		"index.html": &fstest.MapFile{
			Data: []byte("<html><body>Ledger App</body></html>"),
		},
		"assets/style.css": &fstest.MapFile{
			Data: []byte("body { margin: 0; }"),
		},
	}

	s := New(nil, mockFS, "admin123", "secret123")

	// Test root serves index.html
	reqRoot := httptest.NewRequest("GET", "/", nil)
	recRoot := httptest.NewRecorder()
	s.ServeHTTP(recRoot, reqRoot)
	if recRoot.Code != http.StatusOK {
		t.Errorf("expected 200 for /, got %d", recRoot.Code)
	}
	if recRoot.Body.String() != "<html><body>Ledger App</body></html>" {
		t.Errorf("unexpected body for /: %s", recRoot.Body.String())
	}

	// Test static asset
	reqAsset := httptest.NewRequest("GET", "/assets/style.css", nil)
	recAsset := httptest.NewRecorder()
	s.ServeHTTP(recAsset, reqAsset)
	if recAsset.Code != http.StatusOK {
		t.Errorf("expected 200 for /assets/style.css, got %d", recAsset.Code)
	}
	if recAsset.Body.String() != "body { margin: 0; }" {
		t.Errorf("unexpected body for asset: %s", recAsset.Body.String())
	}

	// Test SPA client-side route fallback to index.html
	reqRoute := httptest.NewRequest("GET", "/dashboard/transactions", nil)
	recRoute := httptest.NewRecorder()
	s.ServeHTTP(recRoute, reqRoute)
	if recRoute.Code != http.StatusOK {
		t.Errorf("expected 200 for SPA route, got %d", recRoute.Code)
	}
	if recRoute.Body.String() != "<html><body>Ledger App</body></html>" {
		t.Errorf("unexpected body for SPA route: %s", recRoute.Body.String())
	}

	// Test API 404 does NOT fallback to index.html
	reqAPI := httptest.NewRequest("GET", "/api/not-found", nil)
	recAPI := httptest.NewRecorder()
	s.ServeHTTP(recAPI, reqAPI)
	if recAPI.Code != http.StatusNotFound {
		t.Errorf("expected 404 for unknown /api/ route, got %d", recAPI.Code)
	}
}

func TestAuth(t *testing.T) {
	s := New(nil, nil, "supersecret", "testtokensecret")

	// Test login with wrong password
	start := time.Now()
	loginBody := strings.NewReader(`{"password":"wrongpassword"}`)
	reqWrong := httptest.NewRequest("POST", "/api/auth/login", loginBody)
	recWrong := httptest.NewRecorder()
	s.ServeHTTP(recWrong, reqWrong)

	duration := time.Since(start)
	if recWrong.Code != http.StatusUnauthorized {
		t.Errorf("expected 401 for wrong password, got %d", recWrong.Code)
	}
	if duration < 450*time.Millisecond {
		t.Errorf("expected anti-bruteforce delay >= 450ms, got %v", duration)
	}

	// Test login with correct password
	loginCorrect := strings.NewReader(`{"password":"supersecret"}`)
	reqCorrect := httptest.NewRequest("POST", "/api/auth/login", loginCorrect)
	recCorrect := httptest.NewRecorder()
	s.ServeHTTP(recCorrect, reqCorrect)

	if recCorrect.Code != http.StatusOK {
		t.Fatalf("expected 200 for correct login, got %d", recCorrect.Code)
	}

	var loginResp LoginResponse
	if err := json.NewDecoder(recCorrect.Body).Decode(&loginResp); err != nil {
		t.Fatalf("failed to decode login response: %v", err)
	}
	if loginResp.Token == "" {
		t.Fatalf("expected non-empty token")
	}

	// Test auth check with valid token
	reqCheck := httptest.NewRequest("GET", "/api/auth/check", nil)
	reqCheck.Header.Set("Authorization", "Bearer "+loginResp.Token)
	recCheck := httptest.NewRecorder()
	s.ServeHTTP(recCheck, reqCheck)

	if recCheck.Code != http.StatusOK {
		t.Errorf("expected 200 for valid token auth check, got %d", recCheck.Code)
	}

	// Test auth check with invalid token
	reqInvalid := httptest.NewRequest("GET", "/api/auth/check", nil)
	reqInvalid.Header.Set("Authorization", "Bearer invalid.token.value")
	recInvalid := httptest.NewRecorder()
	s.ServeHTTP(recInvalid, reqInvalid)

	if recInvalid.Code != http.StatusUnauthorized {
		t.Errorf("expected 401 for invalid token auth check, got %d", recInvalid.Code)
	}

	// Test auth check with no header
	reqNoAuth := httptest.NewRequest("GET", "/api/auth/check", nil)
	recNoAuth := httptest.NewRecorder()
	s.ServeHTTP(recNoAuth, reqNoAuth)

	if recNoAuth.Code != http.StatusUnauthorized {
		t.Errorf("expected 401 for missing token, got %d", recNoAuth.Code)
	}
}

func setupTestServer(t *testing.T) (*Server, string, func()) {
	t.Helper()
	tempDir, err := os.MkdirTemp("", "ledger-server-test-*")
	if err != nil {
		t.Fatalf("failed to create temp dir: %v", err)
	}

	dbPath := filepath.Join(tempDir, "test.db")
	database, err := db.InitDB(dbPath)
	if err != nil {
		os.RemoveAll(tempDir)
		t.Fatalf("InitDB failed: %v", err)
	}

	s := New(database, nil, "admin123", "secret123")
	cleanup := func() {
		_ = database.Close()
		_ = os.RemoveAll(tempDir)
	}

	// Login to get token
	loginReq := httptest.NewRequest("POST", "/api/auth/login", strings.NewReader(`{"password":"admin123"}`))
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, loginReq)
	if rec.Code != http.StatusOK {
		cleanup()
		t.Fatalf("login failed: %d", rec.Code)
	}
	var loginResp LoginResponse
	_ = json.NewDecoder(rec.Body).Decode(&loginResp)

	return s, loginResp.Token, cleanup
}

func TestSettingsCRUDAndGuards(t *testing.T) {
	s, token, cleanup := setupTestServer(t)
	defer cleanup()

	authHeader := "Bearer " + token

	// 1. Create a custom payment method
	pmBody := strings.NewReader(`{"name":"测试信用卡","sort_order":10}`)
	req := httptest.NewRequest("POST", "/api/payment-methods", pmBody)
	req.Header.Set("Authorization", authHeader)
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("failed to create payment method: %d", rec.Code)
	}
	var pm PaymentMethod
	_ = json.NewDecoder(rec.Body).Decode(&pm)

	// 2. Create a custom category excluded from stats
	catBody := strings.NewReader(`{"name":"投资理财","sort_order":10,"exclude_from_stats":true}`)
	req = httptest.NewRequest("POST", "/api/categories", catBody)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("failed to create category: %d", rec.Code)
	}
	var cat Category
	_ = json.NewDecoder(rec.Body).Decode(&cat)
	if !cat.ExcludeFromStats {
		t.Fatalf("expected created category to be excluded from stats")
	}

	// 2a. List reflects the flag
	req = httptest.NewRequest("GET", "/api/categories", nil)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("failed to list categories: %d", rec.Code)
	}
	var listed []Category
	if err := json.NewDecoder(rec.Body).Decode(&listed); err != nil {
		t.Fatalf("failed to decode categories: %v", err)
	}
	var found bool
	for _, item := range listed {
		if item.ID == cat.ID {
			found = true
			if !item.ExcludeFromStats {
				t.Fatalf("expected listed category to be excluded from stats")
			}
		}
	}
	if !found {
		t.Fatalf("created category missing from list")
	}

	// 2b. Update without the flag preserves it
	catUpdate, _ := json.Marshal(map[string]any{"name": "投资理财", "sort_order": 10})
	req = httptest.NewRequest("PUT", "/api/categories/"+strconv.FormatInt(cat.ID, 10), strings.NewReader(string(catUpdate)))
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("failed to update category: %d", rec.Code)
	}
	var updated Category
	_ = json.NewDecoder(rec.Body).Decode(&updated)
	if !updated.ExcludeFromStats {
		t.Fatalf("expected update without the flag to preserve exclusion")
	}

	// 2c. Explicit false restores inclusion
	catUpdate, _ = json.Marshal(map[string]any{"name": "投资理财", "sort_order": 10, "exclude_from_stats": false})
	req = httptest.NewRequest("PUT", "/api/categories/"+strconv.FormatInt(cat.ID, 10), strings.NewReader(string(catUpdate)))
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("failed to update category with explicit flag: %d", rec.Code)
	}
	updated = Category{}
	_ = json.NewDecoder(rec.Body).Decode(&updated)
	if updated.ExcludeFromStats {
		t.Fatalf("expected explicit false to restore inclusion")
	}

	// 3. Create a tag under this category
	tagJSON, _ := json.Marshal(map[string]any{"category_id": cat.ID, "name": "基金定投", "sort_order": 1})
	req = httptest.NewRequest("POST", "/api/tags", strings.NewReader(string(tagJSON)))
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("failed to create tag: %d", rec.Code)
	}
	var tag Tag
	_ = json.NewDecoder(rec.Body).Decode(&tag)

	// 4. Create a transaction referencing them
	txJSON, _ := json.Marshal(map[string]any{
		"amount":            -500.0,
		"description":       "定投买入",
		"payment_method_id": pm.ID,
		"category_id":       cat.ID,
		"tag_id":            tag.ID,
	})
	req = httptest.NewRequest("POST", "/api/transactions", strings.NewReader(string(txJSON)))
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("failed to create transaction: %d, body: %s", rec.Code, rec.Body.String())
	}
	var txItem Transaction
	_ = json.NewDecoder(rec.Body).Decode(&txItem)

	// 5. Test 409 guard: Delete payment method while referenced
	req = httptest.NewRequest("DELETE", strings.ReplaceAll("/api/payment-methods/ID", "ID", strings.TrimSpace(jsonNumber(pm.ID))), nil)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusConflict {
		t.Errorf("expected 409 for referenced payment method deletion, got %d", rec.Code)
	}

	// 6. Test 409 guard: Delete tag while referenced
	req = httptest.NewRequest("DELETE", strings.ReplaceAll("/api/tags/ID", "ID", strings.TrimSpace(jsonNumber(tag.ID))), nil)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusConflict {
		t.Errorf("expected 409 for referenced tag deletion, got %d", rec.Code)
	}

	// 7. Test 409 guard: Delete category while referenced
	req = httptest.NewRequest("DELETE", strings.ReplaceAll("/api/categories/ID", "ID", strings.TrimSpace(jsonNumber(cat.ID))), nil)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusConflict {
		t.Errorf("expected 409 for referenced category deletion, got %d", rec.Code)
	}

	// 8. Delete transaction
	req = httptest.NewRequest("DELETE", strings.ReplaceAll("/api/transactions/ID", "ID", strings.TrimSpace(jsonNumber(txItem.ID))), nil)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for transaction deletion, got %d", rec.Code)
	}

	// 9. Now delete tag -> 200 OK
	req = httptest.NewRequest("DELETE", strings.ReplaceAll("/api/tags/ID", "ID", strings.TrimSpace(jsonNumber(tag.ID))), nil)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Errorf("expected 200 for unreferenced tag deletion, got %d", rec.Code)
	}

	// 10. Delete category -> 200 OK
	req = httptest.NewRequest("DELETE", strings.ReplaceAll("/api/categories/ID", "ID", strings.TrimSpace(jsonNumber(cat.ID))), nil)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Errorf("expected 200 for unreferenced category deletion, got %d", rec.Code)
	}

	// 11. Delete payment method -> 200 OK
	req = httptest.NewRequest("DELETE", strings.ReplaceAll("/api/payment-methods/ID", "ID", strings.TrimSpace(jsonNumber(pm.ID))), nil)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Errorf("expected 200 for unreferenced payment method deletion, got %d", rec.Code)
	}
}

func TestTransactionsCRUD(t *testing.T) {
	s, token, cleanup := setupTestServer(t)
	defer cleanup()

	authHeader := "Bearer " + token

	// 1. Invalid input: tag does not belong to category
	invalidTx, _ := json.Marshal(map[string]any{
		"amount":            -25.5,
		"description":       "早餐",
		"payment_method_id": 1,
		"category_id":       1, // 餐饮美食
		"tag_id":            5, // 地铁 (belongs to 交通出行 cat 2)
	})
	req := httptest.NewRequest("POST", "/api/transactions", strings.NewReader(string(invalidTx)))
	req.Header.Set("Authorization", authHeader)
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for mismatched tag and category, got %d", rec.Code)
	}

	// 2. Valid create: amount = -25.50 (expense)
	validTx, _ := json.Marshal(map[string]any{
		"amount":            -25.5,
		"description":       "午餐快餐",
		"payment_method_id": 1,
		"category_id":       1,
		"tag_id":            1,
		"transacted_at":     "2026-10-01T12:30:00Z",
	})
	req = httptest.NewRequest("POST", "/api/transactions", strings.NewReader(string(validTx)))
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 for valid transaction create, got %d", rec.Code)
	}

	var createdTx Transaction
	_ = json.NewDecoder(rec.Body).Decode(&createdTx)
	if createdTx.AmountCents != -2550 {
		t.Errorf("expected amount_cents -2550, got %d", createdTx.AmountCents)
	}
	if createdTx.Amount != -25.5 {
		t.Errorf("expected amount -25.5, got %v", createdTx.Amount)
	}

	// 3. Update transaction: change amount to -30.00
	updateTx, _ := json.Marshal(map[string]any{
		"amount":            -30.0,
		"description":       "午餐大份",
		"payment_method_id": 1,
		"category_id":       1,
		"tag_id":            1,
		"transacted_at":     "2026-10-01T12:30:00Z",
	})
	req = httptest.NewRequest("PUT", strings.ReplaceAll("/api/transactions/ID", "ID", strings.TrimSpace(jsonNumber(createdTx.ID))), strings.NewReader(string(updateTx)))
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for transaction update, got %d", rec.Code)
	}

	var updatedTx Transaction
	_ = json.NewDecoder(rec.Body).Decode(&updatedTx)
	if updatedTx.AmountCents != -3000 {
		t.Errorf("expected updated amount_cents -3000, got %d", updatedTx.AmountCents)
	}
	if updatedTx.Description != "午餐大份" {
		t.Errorf("expected updated description '午餐大份', got %s", updatedTx.Description)
	}

	// 4. List transactions
	req = httptest.NewRequest("GET", "/api/transactions", nil)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for list transactions, got %d", rec.Code)
	}
	var list []Transaction
	_ = json.NewDecoder(rec.Body).Decode(&list)
	if len(list) != 1 {
		t.Fatalf("expected 1 transaction in list, got %d", len(list))
	}
	if list[0].CategoryName != "餐饮美食" {
		t.Errorf("expected CategoryName '餐饮美食', got '%s'", list[0].CategoryName)
	}
}

func TestStatsSummary(t *testing.T) {
	s, token, cleanup := setupTestServer(t)
	defer cleanup()

	authHeader := "Bearer " + token

	now := time.Date(2026, 10, 28, 20, 0, 0, 0, time.Local)
	nowFunc = func() time.Time { return now }
	t.Cleanup(func() { nowFunc = time.Now })

	// Create income transaction this month
	txIncome, _ := json.Marshal(map[string]any{
		"amount":            8000.0,
		"description":       "工资",
		"payment_method_id": 3,
		"category_id":       5,
		"tag_id":            14,
		"transacted_at":     now.Format(time.RFC3339),
	})
	req := httptest.NewRequest("POST", "/api/transactions", strings.NewReader(string(txIncome)))
	req.Header.Set("Authorization", authHeader)
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("failed to create income: %d", rec.Code)
	}

	// Create expense transaction this week
	txExpense, _ := json.Marshal(map[string]any{
		"amount":            -150.0,
		"description":       "聚餐",
		"payment_method_id": 1,
		"category_id":       1,
		"tag_id":            2,
		"transacted_at":     now.Format(time.RFC3339),
	})
	req = httptest.NewRequest("POST", "/api/transactions", strings.NewReader(string(txExpense)))
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("failed to create expense: %d", rec.Code)
	}

	// Get stats summary
	req = httptest.NewRequest("GET", "/api/stats/summary", nil)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for stats summary, got %d", rec.Code)
	}

	var stats StatsSummaryResponse
	if err := json.NewDecoder(rec.Body).Decode(&stats); err != nil {
		t.Fatalf("failed to decode stats: %v", err)
	}

	if stats.WeekExpense != 150.0 {
		t.Errorf("expected week_expense 150.0, got %v", stats.WeekExpense)
	}
	if stats.MonthExpense != 150.0 {
		t.Errorf("expected month_expense 150.0, got %v", stats.MonthExpense)
	}
	if stats.MonthIncome != 8000.0 {
		t.Errorf("expected month_income 8000.0, got %v", stats.MonthIncome)
	}
	if stats.MonthBalance != 7850.0 {
		t.Errorf("expected month_balance 7850.0, got %v", stats.MonthBalance)
	}
	if stats.SavingsRate <= 0 {
		t.Errorf("expected positive savings_rate, got %v", stats.SavingsRate)
	}
	if len(stats.CategoryDistribution) != 1 {
		t.Errorf("expected 1 category in distribution, got %d", len(stats.CategoryDistribution))
	}
	if len(stats.MonthlyTrends) != 6 {
		t.Errorf("expected 6 monthly trend records, got %d", len(stats.MonthlyTrends))
	}
	if stats.WeekIncome != 8000.0 || stats.LastMonthIncome != 0 {
		t.Errorf("unexpected income summaries: week=%v lastMonth=%v", stats.WeekIncome, stats.LastMonthIncome)
	}
	if len(stats.IncomeCategoryDistribution) != 1 || stats.IncomeCategoryDistribution[0].Amount != 8000.0 || stats.IncomeCategoryDistribution[0].Percentage != 100.0 {
		t.Errorf("unexpected income category distribution: %+v", stats.IncomeCategoryDistribution)
	}
	if len(stats.IncomePaymentDistribution) != 1 || stats.IncomePaymentDistribution[0].Amount != 8000.0 {
		t.Errorf("unexpected income payment distribution: %+v", stats.IncomePaymentDistribution)
	}
}

func TestStatsIncomeAndExclusionFilter(t *testing.T) {
	s, token, cleanup := setupTestServer(t)
	defer cleanup()

	authHeader := "Bearer " + token
	now := time.Date(2026, 10, 28, 20, 0, 0, 0, time.Local)
	nowFunc = func() time.Time { return now }
	t.Cleanup(func() { nowFunc = time.Now })
	monthStart := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
	lastMonthAt := monthStart.AddDate(0, -1, 0).AddDate(0, 0, 14).Add(12 * time.Hour)

	createCategory := func(name, catType string) (int64, int64) {
		res, err := s.db.Exec("INSERT INTO categories (name, sort_order, type) VALUES (?, 90, ?)", name, catType)
		if err != nil {
			t.Fatalf("failed to insert category %s: %v", name, err)
		}
		catID, _ := res.LastInsertId()
		res, err = s.db.Exec("INSERT INTO tags (category_id, name, sort_order) VALUES (?, '默认', 1)", catID)
		if err != nil {
			t.Fatalf("failed to insert tag for %s: %v", name, err)
		}
		tagID, _ := res.LastInsertId()
		return catID, tagID
	}

	insertTx := func(amount int64, txType string, pmID, catID, tagID int64, at time.Time) {
		_, err := s.db.Exec(
			"INSERT INTO transactions (amount_cents, description, payment_method_id, category_id, tag_id, transacted_at, type) VALUES (?, 'stats test', ?, ?, ?, ?, ?)",
			amount, pmID, catID, tagID, at.UTC().Format(time.RFC3339), txType,
		)
		if err != nil {
			t.Fatalf("failed to insert transaction: %v", err)
		}
	}

	bigIncome, bigIncomeTag := createCategory("大额收入", "income")
	smallIncome, smallIncomeTag := createCategory("小额收入", "income")
	transferIncome, transferIncomeTag := createCategory("内部转入", "income")
	normalExpense, normalExpenseTag := createCategory("日常支出测试", "expense")
	excludedExpense, excludedExpenseTag := createCategory("还款测试", "expense")

	insertTx(600000, "income", 1, bigIncome, bigIncomeTag, now)
	insertTx(200000, "income", 1, smallIncome, smallIncomeTag, now)
	insertTx(500000, "income", 1, transferIncome, transferIncomeTag, now)
	insertTx(50000, "income", 1, transferIncome, transferIncomeTag, lastMonthAt)
	insertTx(100000, "income", 1, bigIncome, bigIncomeTag, lastMonthAt)
	insertTx(-20000, "expense", 1, normalExpense, normalExpenseTag, now)
	insertTx(-10000, "expense", 1, normalExpense, normalExpenseTag, lastMonthAt)
	insertTx(-50000, "expense", 2, excludedExpense, excludedExpenseTag, now)
	insertTx(-5000, "expense", 2, excludedExpense, excludedExpenseTag, lastMonthAt)

	fetchStats := func() StatsSummaryResponse {
		req := httptest.NewRequest("GET", "/api/stats/summary", nil)
		req.Header.Set("Authorization", authHeader)
		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200 for stats summary, got %d: %s", rec.Code, rec.Body.String())
		}
		var stats StatsSummaryResponse
		if err := json.NewDecoder(rec.Body).Decode(&stats); err != nil {
			t.Fatalf("failed to decode stats: %v", err)
		}
		return stats
	}

	before := fetchStats()
	if before.WeekIncome != 13000 || before.MonthIncome != 13000 || before.LastMonthIncome != 1500 {
		t.Errorf("unexpected income totals: week=%v month=%v lastMonth=%v", before.WeekIncome, before.MonthIncome, before.LastMonthIncome)
	}
	if before.WeekExpense != 700 || before.MonthExpense != 700 || before.LastMonthExpense != 150 {
		t.Errorf("unexpected expense totals: week=%v month=%v lastMonth=%v", before.WeekExpense, before.MonthExpense, before.LastMonthExpense)
	}
	if before.MonthBalance != 12300 || before.SavingsRate != 94.6 {
		t.Errorf("unexpected balance/savings: balance=%v rate=%v", before.MonthBalance, before.SavingsRate)
	}
	if len(before.IncomeCategoryDistribution) != 3 {
		t.Fatalf("expected 3 income categories, got %d", len(before.IncomeCategoryDistribution))
	}
	wantIncomeOrder := []string{"大额收入", "内部转入", "小额收入"}
	wantIncomeAmounts := []float64{6000, 5000, 2000}
	wantIncomePcts := []float64{46.2, 38.5, 15.4}
	for i, item := range before.IncomeCategoryDistribution {
		if item.Name != wantIncomeOrder[i] || item.Amount != wantIncomeAmounts[i] || item.Percentage != wantIncomePcts[i] {
			t.Errorf("income distribution[%d] = %+v, want name=%s amount=%v percentage=%v", i, item, wantIncomeOrder[i], wantIncomeAmounts[i], wantIncomePcts[i])
		}
		if len(item.Tags) != 1 || item.Tags[0].Percentage != 100.0 {
			t.Errorf("income category %s missing tag drill-down: %+v", item.Name, item.Tags)
		}
	}
	if len(before.PaymentDistribution) != 2 {
		t.Fatalf("expected 2 expense channels, got %d", len(before.PaymentDistribution))
	}
	if before.PaymentDistribution[0].Name != "支付宝" || before.PaymentDistribution[0].Amount != 500 || before.PaymentDistribution[0].Percentage != 71.4 {
		t.Errorf("unexpected leading expense channel: %+v", before.PaymentDistribution[0])
	}
	if len(before.IncomePaymentDistribution) != 1 || before.IncomePaymentDistribution[0].Amount != 13000 || before.IncomePaymentDistribution[0].Percentage != 100 {
		t.Errorf("unexpected income channels: %+v", before.IncomePaymentDistribution)
	}

	if _, err := s.db.Exec("UPDATE categories SET exclude_from_stats = 1 WHERE id IN (?, ?)", transferIncome, excludedExpense); err != nil {
		t.Fatalf("failed to exclude categories: %v", err)
	}

	after := fetchStats()
	if after.WeekIncome != 8000 || after.MonthIncome != 8000 || after.LastMonthIncome != 1000 {
		t.Errorf("excluded income totals wrong: week=%v month=%v lastMonth=%v", after.WeekIncome, after.MonthIncome, after.LastMonthIncome)
	}
	if after.WeekExpense != 200 || after.MonthExpense != 200 || after.LastMonthExpense != 100 {
		t.Errorf("excluded expense totals wrong: week=%v month=%v lastMonth=%v", after.WeekExpense, after.MonthExpense, after.LastMonthExpense)
	}
	if after.MonthBalance != 7800 || after.SavingsRate != 97.5 {
		t.Errorf("excluded balance/savings wrong: balance=%v rate=%v", after.MonthBalance, after.SavingsRate)
	}
	if len(after.IncomeCategoryDistribution) != 2 {
		t.Fatalf("expected 2 included income categories, got %d", len(after.IncomeCategoryDistribution))
	}
	if after.IncomeCategoryDistribution[0].Name != "大额收入" || after.IncomeCategoryDistribution[0].Amount != 6000 || after.IncomeCategoryDistribution[0].Percentage != 75 {
		t.Errorf("unexpected included income category: %+v", after.IncomeCategoryDistribution[0])
	}
	if after.IncomeCategoryDistribution[1].Name != "小额收入" || after.IncomeCategoryDistribution[1].Amount != 2000 || after.IncomeCategoryDistribution[1].Percentage != 25 {
		t.Errorf("unexpected included income category: %+v", after.IncomeCategoryDistribution[1])
	}
	if len(after.CategoryDistribution) != 1 || after.CategoryDistribution[0].Name != "日常支出测试" || after.CategoryDistribution[0].Percentage != 100 {
		t.Errorf("unexpected included expense categories: %+v", after.CategoryDistribution)
	}
	if len(after.PaymentDistribution) != 1 || after.PaymentDistribution[0].Name != "微信支付" || after.PaymentDistribution[0].Amount != 200 || after.PaymentDistribution[0].Percentage != 100 {
		t.Errorf("unexpected included expense channels: %+v", after.PaymentDistribution)
	}
	if len(after.IncomePaymentDistribution) != 1 || after.IncomePaymentDistribution[0].Amount != 8000 {
		t.Errorf("unexpected included income channels: %+v", after.IncomePaymentDistribution)
	}
	lastTrend := after.MonthlyTrends[len(after.MonthlyTrends)-1]
	if lastTrend.Month != now.Format("2006-01") || lastTrend.Expense != 200 || lastTrend.Income != 8000 {
		t.Errorf("unexpected current trend: %+v", lastTrend)
	}
	if !reflect.DeepEqual(after.AssetSummary, before.AssetSummary) {
		t.Errorf("asset summary changed after stats exclusion: before=%+v after=%+v", before.AssetSummary, after.AssetSummary)
	}
}

type rangeStatsFixture struct {
	server                   *Server
	token                    string
	now                      time.Time
	expenseCat, otherExpense int64
	excludedCat, incomeCat   int64
	lunchTag, dinnerTag      int64
	metroTag, salaryTag      int64
	excludedTag              int64
	walletID, cardID         int64
}

func setupRangeStatsFixture(t *testing.T) rangeStatsFixture {
	t.Helper()
	s, token, cleanup := setupTestServer(t)
	t.Cleanup(cleanup)

	now := time.Date(2026, 10, 28, 20, 0, 0, 0, time.Local)
	nowFunc = func() time.Time { return now }
	t.Cleanup(func() { nowFunc = time.Now })

	createCategory := func(name, catType string, tags ...string) (int64, []int64) {
		res, err := s.db.Exec("INSERT INTO categories (name, sort_order, type) VALUES (?, 90, ?)", name, catType)
		if err != nil {
			t.Fatalf("insert category %s: %v", name, err)
		}
		catID, _ := res.LastInsertId()
		tagIDs := make([]int64, 0, len(tags))
		for i, tag := range tags {
			res, err := s.db.Exec("INSERT INTO tags (category_id, name, sort_order) VALUES (?, ?, ?)", catID, tag, i+1)
			if err != nil {
				t.Fatalf("insert tag %s: %v", tag, err)
			}
			tagID, _ := res.LastInsertId()
			tagIDs = append(tagIDs, tagID)
		}
		return catID, tagIDs
	}
	createChannel := func(name string) int64 {
		res, err := s.db.Exec("INSERT INTO payment_methods (name, sort_order, type) VALUES (?, 90, 'asset')", name)
		if err != nil {
			t.Fatalf("insert channel %s: %v", name, err)
		}
		id, _ := res.LastInsertId()
		return id
	}
	insertTx := func(amount int64, txType string, pmID, catID, tagID int64, at time.Time) {
		_, err := s.db.Exec(
			"INSERT INTO transactions (amount_cents, description, payment_method_id, category_id, tag_id, transacted_at, type) VALUES (?, 'range test', ?, ?, ?, ?, ?)",
			amount, pmID, catID, tagID, at.UTC().Format(time.RFC3339), txType,
		)
		if err != nil {
			t.Fatalf("insert transaction: %v", err)
		}
	}

	expenseCat, expenseTags := createCategory("区间餐饮", "expense", "午餐", "晚餐")
	excludedCat, excludedTags := createCategory("区间排除", "expense", "排除")
	otherExpense, otherTags := createCategory("区间交通", "expense", "地铁")
	incomeCat, incomeTags := createCategory("区间薪资", "income", "工资")
	category, _ := s.db.Exec("UPDATE categories SET exclude_from_stats = 1 WHERE id = ?", excludedCat)
	if n, _ := category.RowsAffected(); n != 1 {
		t.Fatalf("failed to exclude category")
	}

	walletID := createChannel("区间钱包")
	cardID := createChannel("区间银行卡")

	local := func(month time.Month, day, hour int) time.Time {
		return time.Date(2026, month, day, hour, 0, 0, 0, time.Local)
	}
	insertTx(-1000, "expense", walletID, expenseCat, expenseTags[0], local(time.October, 1, 0))
	insertTx(-2000, "expense", walletID, expenseCat, expenseTags[1], local(time.October, 5, 12))
	insertTx(-500, "expense", cardID, otherExpense, otherTags[0], local(time.October, 10, 12))
	insertTx(-5000, "expense", cardID, excludedCat, excludedTags[0], local(time.October, 28, 12))
	insertTx(8000, "income", walletID, incomeCat, incomeTags[0], local(time.October, 15, 12))
	insertTx(-1500, "expense", walletID, expenseCat, expenseTags[0], local(time.September, 15, 12))
	insertTx(4000, "income", walletID, incomeCat, incomeTags[0], local(time.September, 20, 12))
	insertTx(-2000, "expense", walletID, expenseCat, expenseTags[0], local(time.September, 29, 12))
	insertTx(-2500, "expense", walletID, otherExpense, otherTags[0], local(time.August, 10, 12))

	return rangeStatsFixture{
		server: s, token: token, now: now,
		expenseCat: expenseCat, otherExpense: otherExpense, excludedCat: excludedCat, incomeCat: incomeCat,
		lunchTag: expenseTags[0], dinnerTag: expenseTags[1], metroTag: otherTags[0], salaryTag: incomeTags[0], excludedTag: excludedTags[0],
		walletID: walletID, cardID: cardID,
	}
}

func (f rangeStatsFixture) fetch(t *testing.T, start, end string, extra string) (int, RangeStatsResponse, string) {
	t.Helper()
	url := "/api/stats/range"
	if start != "" || end != "" {
		url += "?start=" + start + "&end=" + end
	}
	if extra != "" {
		url += "&" + extra
	}
	req := httptest.NewRequest("GET", url, nil)
	req.Header.Set("Authorization", "Bearer "+f.token)
	rec := httptest.NewRecorder()
	f.server.ServeHTTP(rec, req)
	var resp RangeStatsResponse
	if rec.Code == http.StatusOK {
		if err := json.NewDecoder(rec.Body).Decode(&resp); err != nil {
			t.Fatalf("decode range stats: %v", err)
		}
	}
	return rec.Code, resp, rec.Body.String()
}

func TestStatsRange(t *testing.T) {
	f := setupRangeStatsFixture(t)

	status, stats, body := f.fetch(t, "2026-10-01", "2026-10-28", "")
	if status != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", status, body)
	}
	if stats.Days != 28 {
		t.Errorf("days = %d, want 28", stats.Days)
	}
	if stats.Expense != 35 || stats.Income != 80 || stats.Balance != 45 {
		t.Errorf("totals = expense %v income %v balance %v, want 35/80/45", stats.Expense, stats.Income, stats.Balance)
	}
	if stats.PreviousExpense != 15 || stats.PreviousIncome != 40 {
		t.Errorf("previous = %v/%v, want 15/40", stats.PreviousExpense, stats.PreviousIncome)
	}
	if stats.ExpenseCount != 3 || stats.IncomeCount != 1 {
		t.Errorf("counts = %d/%d, want 3/1", stats.ExpenseCount, stats.IncomeCount)
	}
	if len(stats.CategoryDistribution) != 2 {
		t.Fatalf("expense categories = %d, want 2: %+v", len(stats.CategoryDistribution), stats.CategoryDistribution)
	}
	if got := stats.CategoryDistribution[0]; got.Name != "区间餐饮" || got.Amount != 30 || got.Percentage != 85.7 {
		t.Errorf("leading expense category = %+v", got)
	}
	if len(stats.CategoryDistribution[0].Tags) != 2 {
		t.Fatalf("expense tags = %+v, want 2", stats.CategoryDistribution[0].Tags)
	}
	if got := stats.CategoryDistribution[0].Tags[0]; got.Name != "晚餐" || got.Amount != 20 || got.Percentage != 66.7 {
		t.Errorf("leading tag = %+v", got)
	}
	if got := stats.CategoryDistribution[0].Tags[1]; got.Name != "午餐" || got.Amount != 10 || got.Percentage != 33.3 {
		t.Errorf("second tag = %+v", got)
	}
	if len(stats.IncomeCategoryDistribution) != 1 || stats.IncomeCategoryDistribution[0].Amount != 80 || stats.IncomeCategoryDistribution[0].Percentage != 100 {
		t.Errorf("income categories = %+v", stats.IncomeCategoryDistribution)
	}
	if len(stats.PaymentDistribution) != 2 || stats.PaymentDistribution[0].Name != "区间钱包" || stats.PaymentDistribution[0].Amount != 30 || stats.PaymentDistribution[0].Percentage != 85.7 {
		t.Errorf("payment distribution = %+v", stats.PaymentDistribution)
	}
	if len(stats.IncomePaymentDistribution) != 1 || stats.IncomePaymentDistribution[0].Amount != 80 {
		t.Errorf("income payment distribution = %+v", stats.IncomePaymentDistribution)
	}
	if len(stats.MonthlyTrends) != 6 || stats.MonthlyTrends[0].Month != "2026-05" || stats.MonthlyTrends[5].Month != "2026-10" {
		t.Fatalf("trend months = %+v", stats.MonthlyTrends)
	}
	if stats.MonthlyTrends[3].Expense != 25 || stats.MonthlyTrends[4].Expense != 35 || stats.MonthlyTrends[5].Expense != 35 || stats.MonthlyTrends[5].Income != 80 {
		t.Errorf("unexpected trends: %+v", stats.MonthlyTrends)
	}
	if stats.MonthlyTrends[4].Income != 40 {
		t.Errorf("previous month trend income = %v, want 40", stats.MonthlyTrends[4].Income)
	}

	status, defaults, body := f.fetch(t, "", "", "")
	if status != http.StatusOK {
		t.Fatalf("default range status = %d: %s", status, body)
	}
	if defaults.Days != 28 || defaults.Expense != stats.Expense || defaults.Income != stats.Income {
		t.Errorf("default range = %+v, want same month-to-date totals", defaults)
	}

	status, clamped, body := f.fetch(t, "2026-10-01", "2026-10-31", "")
	if status != http.StatusOK {
		t.Fatalf("month-end range status = %d: %s", status, body)
	}
	if clamped.Days != 28 || clamped.PreviousExpense != 35 || clamped.PreviousIncome != 40 {
		t.Errorf("month-end clamp = days %d previous %v/%v, want 28 and 35/40", clamped.Days, clamped.PreviousExpense, clamped.PreviousIncome)
	}
}

func TestStatsRangeFilters(t *testing.T) {
	f := setupRangeStatsFixture(t)

	categoryQuery := "category_id=" + strconv.FormatInt(f.expenseCat, 10)
	status, stats, body := f.fetch(t, "2026-10-01", "2026-10-28", categoryQuery)
	if status != http.StatusOK {
		t.Fatalf("category filter status = %d: %s", status, body)
	}
	if stats.Expense != 30 || stats.Income != 0 || stats.Balance != -30 || stats.ExpenseCount != 2 || stats.IncomeCount != 0 {
		t.Errorf("category filtered totals = %+v", stats)
	}
	if len(stats.CategoryDistribution) != 1 || stats.CategoryDistribution[0].Amount != 30 || stats.CategoryDistribution[0].Percentage != 100 {
		t.Errorf("category filtered distribution = %+v", stats.CategoryDistribution)
	}
	if len(stats.CategoryDistribution[0].Tags) != 2 || len(stats.PaymentDistribution) != 1 || stats.PaymentDistribution[0].Name != "区间钱包" {
		t.Errorf("category filtered drill-down = tags %+v channels %+v", stats.CategoryDistribution[0].Tags, stats.PaymentDistribution)
	}
	if stats.PreviousExpense != 15 || stats.PreviousIncome != 0 {
		t.Errorf("category filtered previous = %v/%v", stats.PreviousExpense, stats.PreviousIncome)
	}
	if stats.MonthlyTrends[5].Expense != 30 || stats.MonthlyTrends[5].Income != 0 {
		t.Errorf("category filtered trend = %+v", stats.MonthlyTrends[5])
	}

	tagQuery := "category_id=" + strconv.FormatInt(f.expenseCat, 10) + "&tag_id=" + strconv.FormatInt(f.lunchTag, 10)
	status, stats, body = f.fetch(t, "2026-10-01", "2026-10-28", tagQuery)
	if status != http.StatusOK {
		t.Fatalf("tag filter status = %d: %s", status, body)
	}
	if stats.Expense != 10 || stats.ExpenseCount != 1 || stats.PreviousExpense != 15 {
		t.Errorf("tag filtered totals = %+v", stats)
	}
	if len(stats.CategoryDistribution) != 1 || len(stats.CategoryDistribution[0].Tags) != 1 {
		t.Fatalf("tag filtered distribution = %+v", stats.CategoryDistribution)
	}
	if tag := stats.CategoryDistribution[0].Tags[0]; tag.Name != "午餐" || tag.Amount != 10 || tag.Percentage != 100 {
		t.Errorf("tag drill-down = %+v", tag)
	}
	if len(stats.PaymentDistribution) != 1 || stats.PaymentDistribution[0].Amount != 10 || stats.PaymentDistribution[0].Percentage != 100 {
		t.Errorf("tag filtered channels = %+v", stats.PaymentDistribution)
	}
	if stats.MonthlyTrends[5].Expense != 10 || stats.MonthlyTrends[5].Income != 0 {
		t.Errorf("tag filtered trend = %+v", stats.MonthlyTrends[5])
	}

	excludedQuery := "category_id=" + strconv.FormatInt(f.excludedCat, 10)
	status, stats, body = f.fetch(t, "2026-10-01", "2026-10-28", excludedQuery)
	if status != http.StatusOK {
		t.Fatalf("excluded filter status = %d: %s", status, body)
	}
	if stats.Expense != 0 || stats.Income != 0 || stats.ExpenseCount != 0 || len(stats.CategoryDistribution) != 0 || len(stats.PaymentDistribution) != 0 {
		t.Errorf("excluded category leaked into range stats: %+v", stats)
	}
	for _, trend := range stats.MonthlyTrends {
		if trend.Expense != 0 || trend.Income != 0 {
			t.Errorf("excluded category leaked into trend: %+v", stats.MonthlyTrends)
		}
	}

	badQueries := []string{
		"?start=2026-10-01",
		"?end=2026-10-28",
		"?start=2026-13-01&end=2026-10-28",
		"?start=2026-10-29&end=2026-10-28",
		"?start=2026-10-01&end=2026-10-28&category_id=0",
		"?start=2026-10-01&end=2026-10-28&category_id=abc",
		"?start=2026-10-01&end=2026-10-28&tag_id=-1",
	}
	for _, query := range badQueries {
		req := httptest.NewRequest("GET", "/api/stats/range"+query, nil)
		req.Header.Set("Authorization", "Bearer "+f.token)
		rec := httptest.NewRecorder()
		f.server.ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest {
			t.Errorf("query %s: status = %d, want 400 (%s)", query, rec.Code, rec.Body.String())
		}
		if !strings.Contains(rec.Body.String(), `"error"`) {
			t.Errorf("query %s: missing JSON error body: %s", query, rec.Body.String())
		}
	}
}

func jsonNumber(id int64) string {
	b, _ := json.Marshal(id)
	return string(b)
}

func TestErrorHandlingAndStatsFailFast(t *testing.T) {
	s, token, cleanup := setupTestServer(t)
	defer cleanup()

	authHeader := "Bearer " + token

	// 1. Duplicate payment method returns 400
	pmBody := strings.NewReader(`{"name":"微信支付","sort_order":1}`) // "微信支付" already exists from seed
	req := httptest.NewRequest("POST", "/api/payment-methods", pmBody)
	req.Header.Set("Authorization", authHeader)
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for duplicate payment method, got %d", rec.Code)
	}

	// 2. Duplicate category returns 400
	catBody := strings.NewReader(`{"name":"餐饮美食","sort_order":1}`) // "餐饮美食" already exists from seed
	req = httptest.NewRequest("POST", "/api/categories", catBody)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for duplicate category, got %d", rec.Code)
	}

	// 3. Now simulate DB failure: close underlying DB connection
	_ = s.db.Close()

	// 3a. Stats summary on broken DB MUST return 500 (not fake 200 with 0s)
	reqStats := httptest.NewRequest("GET", "/api/stats/summary", nil)
	reqStats.Header.Set("Authorization", authHeader)
	recStats := httptest.NewRecorder()
	s.ServeHTTP(recStats, reqStats)
	if recStats.Code != http.StatusInternalServerError {
		t.Fatalf("expected 500 for stats summary with closed DB, got %d", recStats.Code)
	}

	// 3b. Create payment method on broken DB MUST return 500 (not 400 "already exists")
	pmNew := strings.NewReader(`{"name":"全新渠道","sort_order":99}`)
	reqBrokenPM := httptest.NewRequest("POST", "/api/payment-methods", pmNew)
	reqBrokenPM.Header.Set("Authorization", authHeader)
	recBrokenPM := httptest.NewRecorder()
	s.ServeHTTP(recBrokenPM, reqBrokenPM)
	if recBrokenPM.Code != http.StatusInternalServerError {
		t.Fatalf("expected 500 for payment method creation on broken DB, got %d", recBrokenPM.Code)
	}

	// 3c. Create transaction on broken DB MUST return 500 (not 400 "payment method does not exist")
	txJSON, _ := json.Marshal(map[string]any{
		"amount":            -10.0,
		"description":       "测试",
		"payment_method_id": 1,
		"category_id":       1,
		"tag_id":            1,
	})
	reqBrokenTx := httptest.NewRequest("POST", "/api/transactions", strings.NewReader(string(txJSON)))
	reqBrokenTx.Header.Set("Authorization", authHeader)
	recBrokenTx := httptest.NewRecorder()
	s.ServeHTTP(recBrokenTx, reqBrokenTx)
	if recBrokenTx.Code != http.StatusInternalServerError {
		t.Fatalf("expected 500 for transaction validation on broken DB, got %d", recBrokenTx.Code)
	}
}

func TestPaymentMethodsAssetAndLiability(t *testing.T) {
	s, token, cleanup := setupTestServer(t)
	defer cleanup()

	authHeader := "Bearer " + token

	// 1. Create asset channel with initial balance
	assetBody := strings.NewReader(`{"name":"招商储蓄卡","sort_order":10,"type":"asset","initial_balance":5000.0,"credit_limit":0}`)
	req := httptest.NewRequest("POST", "/api/payment-methods", assetBody)
	req.Header.Set("Authorization", authHeader)
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 for asset channel creation, got %d: %s", rec.Code, rec.Body.String())
	}
	var assetPM PaymentMethod
	if err := json.NewDecoder(rec.Body).Decode(&assetPM); err != nil {
		t.Fatalf("decode assetPM failed: %v", err)
	}
	if assetPM.Type != "asset" || assetPM.InitialBalance != 5000.0 || assetPM.CreditLimit != 0 {
		t.Errorf("unexpected assetPM: %+v", assetPM)
	}

	// 2. Create liability channel with credit limit and initial debt
	liabBody := strings.NewReader(`{"name":"京东白条","sort_order":11,"type":"liability","initial_balance":200.0,"credit_limit":6000.0}`)
	req = httptest.NewRequest("POST", "/api/payment-methods", liabBody)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 for liability channel creation, got %d: %s", rec.Code, rec.Body.String())
	}
	var liabPM PaymentMethod
	if err := json.NewDecoder(rec.Body).Decode(&liabPM); err != nil {
		t.Fatalf("decode liabPM failed: %v", err)
	}
	if liabPM.Type != "liability" || liabPM.InitialBalance != 200.0 || liabPM.CreditLimit != 6000.0 {
		t.Errorf("unexpected liabPM: %+v", liabPM)
	}

	// 3. Test invalid channel type returns 400
	invalidBody := strings.NewReader(`{"name":"非法渠道","sort_order":12,"type":"invalid_type"}`)
	req = httptest.NewRequest("POST", "/api/payment-methods", invalidBody)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for invalid channel type, got %d", rec.Code)
	}

	// 3b. Test rejection of negative balance or negative credit limit
	negBalBody := strings.NewReader(`{"name":"负余额渠道","sort_order":13,"type":"asset","initial_balance":-100.0}`)
	req = httptest.NewRequest("POST", "/api/payment-methods", negBalBody)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for negative initial balance, got %d", rec.Code)
	}

	negLimitBody := strings.NewReader(`{"name":"负额度渠道","sort_order":14,"type":"liability","initial_balance":0.0,"credit_limit":-5000.0}`)
	req = httptest.NewRequest("POST", "/api/payment-methods", negLimitBody)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for negative credit limit, got %d", rec.Code)
	}

	negUpdateBody := strings.NewReader(`{"name":"京东白条金卡","sort_order":11,"type":"liability","credit_limit":-10.0}`)
	req = httptest.NewRequest("PUT", "/api/payment-methods/"+strconv.FormatInt(liabPM.ID, 10), negUpdateBody)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for updating negative credit limit, got %d", rec.Code)
	}

	// 4. Update liability channel credit limit and initial balance
	updateBody := strings.NewReader(`{"name":"京东白条金卡","sort_order":11,"type":"liability","initial_balance":0.0,"credit_limit":10000.0}`)
	req = httptest.NewRequest("PUT", "/api/payment-methods/"+strconv.FormatInt(liabPM.ID, 10), updateBody)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for update liability channel, got %d: %s", rec.Code, rec.Body.String())
	}
	var updatedPM PaymentMethod
	if err := json.NewDecoder(rec.Body).Decode(&updatedPM); err != nil {
		t.Fatalf("decode updatedPM failed: %v", err)
	}
	if updatedPM.Name != "京东白条金卡" || updatedPM.CreditLimit != 10000.0 || updatedPM.InitialBalance != 0.0 {
		t.Errorf("unexpected updatedPM: %+v", updatedPM)
	}

	// 5. List payment methods and check presence
	reqList := httptest.NewRequest("GET", "/api/payment-methods", nil)
	reqList.Header.Set("Authorization", authHeader)
	recList := httptest.NewRecorder()
	s.ServeHTTP(recList, reqList)
	if recList.Code != http.StatusOK {
		t.Fatalf("expected 200 for list payment methods, got %d", recList.Code)
	}
	var list []PaymentMethod
	if err := json.NewDecoder(recList.Body).Decode(&list); err != nil {
		t.Fatalf("decode list failed: %v", err)
	}
	foundAsset := false
	foundLiab := false
	for _, it := range list {
		if it.ID == assetPM.ID && it.Type == "asset" && it.InitialBalance == 5000.0 {
			foundAsset = true
		}
		if it.ID == liabPM.ID && it.Type == "liability" && it.CreditLimit == 10000.0 {
			foundLiab = true
		}
	}
	if !foundAsset || !foundLiab {
		t.Errorf("expected to find both created channels in list, foundAsset=%v, foundLiab=%v", foundAsset, foundLiab)
	}
}

func TestStatsSummaryWithAssetsAndLiabilities(t *testing.T) {
	s, token, cleanup := setupTestServer(t)
	defer cleanup()

	authHeader := "Bearer " + token

	// Clear pre-seeded payment methods to have clean deterministic totals
	if _, err := s.db.Exec("DELETE FROM payment_methods;"); err != nil {
		t.Fatalf("failed to clear payment methods: %v", err)
	}

	// Create Bank Card: Asset with initial balance 5000.00
	pmAssetRes, err := s.db.Exec("INSERT INTO payment_methods (name, sort_order, type, initial_balance_cents, credit_limit_cents) VALUES ('招行储蓄卡', 1, 'asset', 500000, 0)")
	if err != nil {
		t.Fatalf("failed to insert asset pm: %v", err)
	}
	assetPMID, _ := pmAssetRes.LastInsertId()

	// Create Credit Card: Liability with initial debt 0.00, credit limit 20000.00
	pmLiabRes, err := s.db.Exec("INSERT INTO payment_methods (name, sort_order, type, initial_balance_cents, credit_limit_cents) VALUES ('招行信用卡', 2, 'liability', 0, 2000000)")
	if err != nil {
		t.Fatalf("failed to insert liability pm: %v", err)
	}
	liabPMID, _ := pmLiabRes.LastInsertId()

	// Get existing category and tag
	var catID, tagID int64
	err = s.db.QueryRow("SELECT id FROM categories LIMIT 1").Scan(&catID)
	if err != nil {
		t.Fatalf("failed to get category: %v", err)
	}
	err = s.db.QueryRow("SELECT id FROM tags WHERE category_id = ? LIMIT 1", catID).Scan(&tagID)
	if err != nil {
		t.Fatalf("failed to get tag: %v", err)
	}

	nowISO := time.Now().UTC().Format(time.RFC3339)

	// 1. Bank card income: +10,000.00 (1,000,000 cents)
	_, err = s.db.Exec("INSERT INTO transactions (amount_cents, description, payment_method_id, category_id, tag_id, transacted_at) VALUES (1000000, '主业薪资', ?, ?, ?, ?)", assetPMID, catID, tagID, nowISO)
	if err != nil {
		t.Fatalf("failed to insert income: %v", err)
	}

	// 2. Bank card expense: -2,000.00 (-200,000 cents)
	_, err = s.db.Exec("INSERT INTO transactions (amount_cents, description, payment_method_id, category_id, tag_id, transacted_at) VALUES (-200000, '数码采购', ?, ?, ?, ?)", assetPMID, catID, tagID, nowISO)
	if err != nil {
		t.Fatalf("failed to insert bank expense: %v", err)
	}

	// 3. Credit card expense: -3,000.00 (-300,000 cents)
	_, err = s.db.Exec("INSERT INTO transactions (amount_cents, description, payment_method_id, category_id, tag_id, transacted_at) VALUES (-300000, '机票预订', ?, ?, ?, ?)", liabPMID, catID, tagID, nowISO)
	if err != nil {
		t.Fatalf("failed to insert cc expense: %v", err)
	}

	// Request stats summary
	req := httptest.NewRequest("GET", "/api/stats/summary", nil)
	req.Header.Set("Authorization", authHeader)
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for stats summary, got %d: %s", rec.Code, rec.Body.String())
	}

	var stats StatsSummaryResponse
	if err := json.NewDecoder(rec.Body).Decode(&stats); err != nil {
		t.Fatalf("failed to decode stats: %v", err)
	}

	// Assert asset summary
	// Bank Card balance: 5000 + 10000 - 2000 = 13000.00
	if stats.AssetSummary.TotalAssets != 13000.00 {
		t.Errorf("expected TotalAssets 13000.00, got %v", stats.AssetSummary.TotalAssets)
	}

	// Credit Card debt: 0 - (-3000) = 3000.00
	if stats.AssetSummary.TotalLiabilities != 3000.00 {
		t.Errorf("expected TotalLiabilities 3000.00, got %v", stats.AssetSummary.TotalLiabilities)
	}

	// Net Assets: 13000 - 3000 = 10000.00
	if stats.AssetSummary.NetAssets != 10000.00 {
		t.Errorf("expected NetAssets 10000.00, got %v", stats.AssetSummary.NetAssets)
	}

	if len(stats.AssetSummary.AssetChannels) != 1 {
		t.Fatalf("expected 1 asset channel, got %d", len(stats.AssetSummary.AssetChannels))
	}
	ac := stats.AssetSummary.AssetChannels[0]
	if ac.RemainingBalance != 13000.00 || ac.Percentage != 100.0 {
		t.Errorf("unexpected asset channel stat: %+v", ac)
	}

	if len(stats.AssetSummary.LiabilityChannels) != 1 {
		t.Fatalf("expected 1 liability channel, got %d", len(stats.AssetSummary.LiabilityChannels))
	}
	lc := stats.AssetSummary.LiabilityChannels[0]
	if lc.CurrentDebt != 3000.00 || lc.RemainingCredit != 17000.00 || lc.CreditLimit != 20000.00 || lc.UsageRate != 15.0 {
		t.Errorf("unexpected liability channel stat: %+v", lc)
	}

	// Overpayment test: Add 4000.00 repayment/income to the liability channel so current debt becomes -1000.00
	_, err = s.db.Exec("INSERT INTO transactions (amount_cents, description, payment_method_id, category_id, tag_id, transacted_at) VALUES (400000, '多还款', ?, ?, ?, ?)", liabPMID, catID, tagID, nowISO)
	if err != nil {
		t.Fatalf("failed to insert overpayment: %v", err)
	}

	reqOver := httptest.NewRequest("GET", "/api/stats/summary", nil)
	reqOver.Header.Set("Authorization", authHeader)
	recOver := httptest.NewRecorder()
	s.ServeHTTP(recOver, reqOver)
	if recOver.Code != http.StatusOK {
		t.Fatalf("expected 200 for stats summary with overpayment, got %d", recOver.Code)
	}
	var statsOver StatsSummaryResponse
	_ = json.NewDecoder(recOver.Body).Decode(&statsOver)
	if len(statsOver.AssetSummary.LiabilityChannels) > 0 {
		overLC := statsOver.AssetSummary.LiabilityChannels[0]
		// Debt should be 3000 - 4000 = -1000
		if overLC.CurrentDebt != -1000.00 {
			t.Errorf("expected CurrentDebt -1000.00, got %v", overLC.CurrentDebt)
		}
		// Remaining credit must clamp to credit limit (20000.00), NOT 21000.00
		if overLC.RemainingCredit != 20000.00 {
			t.Errorf("expected clamped RemainingCredit 20000.00, got %v", overLC.RemainingCredit)
		}
		if overLC.UsageRate != 0.0 {
			t.Errorf("expected clamped UsageRate 0.0, got %v", overLC.UsageRate)
		}
	}

	// Verify 409 guard on deleting channel with transaction reference
	reqDel := httptest.NewRequest("DELETE", "/api/payment-methods/"+strconv.FormatInt(liabPMID, 10), nil)
	reqDel.Header.Set("Authorization", authHeader)
	recDel := httptest.NewRecorder()
	s.ServeHTTP(recDel, reqDel)
	if recDel.Code != http.StatusConflict {
		t.Errorf("expected 409 Conflict when deleting referenced channel, got %d", recDel.Code)
	}
}

func TestRepaymentFullFlowAndInvariants(t *testing.T) {
	s, token, cleanup := setupTestServer(t)
	defer cleanup()

	authHeader := "Bearer " + token

	// 1. Check system repayment category and tag mutation guards
	var sysCatID, sysTagID string
	err := s.db.QueryRow("SELECT value FROM system_meta WHERE key = 'system_category_repayment_id'").Scan(&sysCatID)
	if err != nil {
		t.Fatalf("failed to query system repayment category id: %v", err)
	}
	err = s.db.QueryRow("SELECT value FROM system_meta WHERE key = 'system_tag_repayment_id'").Scan(&sysTagID)
	if err != nil {
		t.Fatalf("failed to query system repayment tag id: %v", err)
	}

	// Try to update system category -> 400
	req := httptest.NewRequest("PUT", "/api/categories/"+sysCatID, strings.NewReader(`{"name":"试图重命名"}`))
	req.Header.Set("Authorization", authHeader)
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Errorf("expected 400 when updating system category, got %d", rec.Code)
	}

	// Try to delete system category -> 400
	req = httptest.NewRequest("DELETE", "/api/categories/"+sysCatID, nil)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Errorf("expected 400 when deleting system category, got %d", rec.Code)
	}

	// Try to update system tag -> 400
	req = httptest.NewRequest("PUT", "/api/tags/"+sysTagID, strings.NewReader(`{"name":"试图重命名标签"}`))
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Errorf("expected 400 when updating system tag, got %d", rec.Code)
	}

	// Try to delete system tag -> 400
	req = httptest.NewRequest("DELETE", "/api/tags/"+sysTagID, nil)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Errorf("expected 400 when deleting system tag, got %d", rec.Code)
	}

	// 2. Query payment methods for asset and liability channels
	var assetPMID, liabPMID int64
	err = s.db.QueryRow("SELECT id FROM payment_methods WHERE type = 'asset' AND name = '招商银行卡'").Scan(&assetPMID)
	if err != nil {
		t.Fatalf("failed to query asset channel: %v", err)
	}
	err = s.db.QueryRow("SELECT id FROM payment_methods WHERE type = 'liability' AND name = '招商信用卡'").Scan(&liabPMID)
	if err != nil {
		t.Fatalf("failed to query liability channel: %v", err)
	}

	// 3. Validation checks for repayment
	// Repayment with negative amount -> 400
	repayNeg, _ := json.Marshal(map[string]any{
		"type":              "repayment",
		"amount":            -100.0,
		"payment_method_id": liabPMID,
	})
	req = httptest.NewRequest("POST", "/api/transactions", strings.NewReader(string(repayNeg)))
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for negative repayment amount, got %d", rec.Code)
	}

	// Repayment with target payment method being asset -> 400
	repayWrongTarget, _ := json.Marshal(map[string]any{
		"type":              "repayment",
		"amount":            100.0,
		"payment_method_id": assetPMID,
	})
	req = httptest.NewRequest("POST", "/api/transactions", strings.NewReader(string(repayWrongTarget)))
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for non-liability target channel, got %d", rec.Code)
	}

	// Repayment with source payment method being liability -> 400
	repayWrongSource, _ := json.Marshal(map[string]any{
		"type":                     "repayment",
		"amount":                   100.0,
		"payment_method_id":        liabPMID,
		"source_payment_method_id": liabPMID,
	})
	req = httptest.NewRequest("POST", "/api/transactions", strings.NewReader(string(repayWrongSource)))
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for non-asset source channel, got %d", rec.Code)
	}

	// 4. Initial state: add an income to asset channel and expense to credit card
	nowISO := time.Now().UTC().Format(time.RFC3339)
	var normalCatID, normalTagID int64
	err = s.db.QueryRow("SELECT id FROM categories WHERE name = '餐饮美食'").Scan(&normalCatID)
	if err != nil {
		t.Fatalf("failed to query category 餐饮美食: %v", err)
	}
	err = s.db.QueryRow("SELECT id FROM tags WHERE category_id = ? LIMIT 1", normalCatID).Scan(&normalTagID)
	if err != nil {
		t.Fatalf("failed to query tag: %v", err)
	}

	// Income 10,000.00 to asset channel (招商银行卡)
	incJSON, _ := json.Marshal(map[string]any{
		"type":              "income",
		"amount":            10000.0,
		"description":       "工资收入",
		"payment_method_id": assetPMID,
		"category_id":       normalCatID,
		"tag_id":            normalTagID,
		"transacted_at":     nowISO,
	})
	req = httptest.NewRequest("POST", "/api/transactions", strings.NewReader(string(incJSON)))
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("failed to insert initial income: %d", rec.Code)
	}

	// Expense 2,000.00 on credit card
	expJSON, _ := json.Marshal(map[string]any{
		"type":              "expense",
		"amount":            -2000.0,
		"description":       "数码消费",
		"payment_method_id": liabPMID,
		"category_id":       normalCatID,
		"tag_id":            normalTagID,
		"transacted_at":     nowISO,
	})
	req = httptest.NewRequest("POST", "/api/transactions", strings.NewReader(string(expJSON)))
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("failed to insert initial expense: %d", rec.Code)
	}

	// 5. Create a valid repayment of 500.00 (from 招商银行卡 to 招商信用卡)
	repayJSON, _ := json.Marshal(map[string]any{
		"type":                     "repayment",
		"amount":                   500.0,
		"description":              "偿还信用卡",
		"payment_method_id":        liabPMID,
		"source_payment_method_id": assetPMID,
		"transacted_at":            nowISO,
	})
	req = httptest.NewRequest("POST", "/api/transactions", strings.NewReader(string(repayJSON)))
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("failed to create repayment: %d, body: %s", rec.Code, rec.Body.String())
	}
	var createdRepay Transaction
	if err := json.NewDecoder(rec.Body).Decode(&createdRepay); err != nil {
		t.Fatalf("failed to decode created repayment: %v", err)
	}

	if createdRepay.Type != "repayment" {
		t.Errorf("expected type 'repayment', got '%s'", createdRepay.Type)
	}
	if createdRepay.Amount != 500.0 {
		t.Errorf("expected amount 500.0, got %v", createdRepay.Amount)
	}
	if createdRepay.SourcePaymentMethodID == nil || *createdRepay.SourcePaymentMethodID != assetPMID {
		t.Errorf("expected source_payment_method_id %d, got %v", assetPMID, createdRepay.SourcePaymentMethodID)
	}
	if createdRepay.SourcePaymentMethodName != "招商银行卡" {
		t.Errorf("expected source_payment_method_name '招商银行卡', got %v", createdRepay.SourcePaymentMethodName)
	}

	// 6. Test PUT update on the repayment transaction
	updateRepayJSON, _ := json.Marshal(map[string]any{
		"type":                     "repayment",
		"amount":                   600.0,
		"description":              "偿还信用卡(更新为600)",
		"payment_method_id":        liabPMID,
		"source_payment_method_id": assetPMID,
		"category_id":              createdRepay.CategoryID,
		"tag_id":                   createdRepay.TagID,
		"transacted_at":            nowISO,
	})
	req = httptest.NewRequest("PUT", "/api/transactions/"+strconv.FormatInt(createdRepay.ID, 10), strings.NewReader(string(updateRepayJSON)))
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("failed to update repayment: %d, body: %s", rec.Code, rec.Body.String())
	}
	var updatedRepay Transaction
	if err := json.NewDecoder(rec.Body).Decode(&updatedRepay); err != nil {
		t.Fatalf("failed to decode updated repayment: %v", err)
	}
	if updatedRepay.Amount != 600.0 || updatedRepay.Description != "偿还信用卡(更新为600)" {
		t.Errorf("unexpected updated repayment: %+v", updatedRepay)
	}

	// 7. Verify filtering & list isolation
	// GET /api/transactions?type=income
	req = httptest.NewRequest("GET", "/api/transactions?type=income", nil)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	var incList []Transaction
	_ = json.NewDecoder(rec.Body).Decode(&incList)
	for _, item := range incList {
		if item.Type == "repayment" {
			t.Errorf("repayment transaction leaked into ?type=income: %+v", item)
		}
	}

	// GET /api/transactions?type=repayment
	req = httptest.NewRequest("GET", "/api/transactions?type=repayment", nil)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	var repayList []Transaction
	_ = json.NewDecoder(rec.Body).Decode(&repayList)
	if len(repayList) != 1 || repayList[0].ID != createdRepay.ID {
		t.Errorf("expected exactly 1 repayment in ?type=repayment, got %d", len(repayList))
	}

	// 8. Verify macro assets, liabilities, and net asset conservation
	req = httptest.NewRequest("GET", "/api/stats/summary", nil)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("failed to query stats summary: %d", rec.Code)
	}
	var stats StatsSummaryResponse
	_ = json.NewDecoder(rec.Body).Decode(&stats)

	// Stat isolation check:
	// MonthExpense must be exactly 2000.00
	if stats.MonthExpense != 2000.00 {
		t.Errorf("expected MonthExpense 2000.00, got %v", stats.MonthExpense)
	}
	// MonthIncome must be exactly 10000.00 (NOT 10600.00)
	if stats.MonthIncome != 10000.00 {
		t.Errorf("expected MonthIncome 10000.00, got %v", stats.MonthIncome)
	}

	// Category distribution must NOT contain the repayment category
	for _, catDist := range stats.CategoryDistribution {
		if catDist.Name == "债务偿还" {
			t.Errorf("repayment category leaked into category distribution: %+v", catDist)
		}
	}

	// Asset balance check:
	// 招商银行卡: init(0) + income(10000) - source_repayment(600) = 9400.00
	// 招商信用卡 debt: init(0) - [expense(-2000) + repayment(600)] = 0 - (-1400) = 1400.00
	// Total Assets: 9400.00
	// Total Liabilities: 1400.00
	// Net Assets: 9400.00 - 1400.00 = 8000.00 (Prior to repayment: Assets 10000, Liabilities 2000, Net Assets 8000)
	var actualAssetBal, actualLiabDebt float64
	for _, a := range stats.AssetSummary.AssetChannels {
		if a.Name == "招商银行卡" {
			actualAssetBal = a.RemainingBalance
		}
	}
	for _, l := range stats.AssetSummary.LiabilityChannels {
		if l.Name == "招商信用卡" {
			actualLiabDebt = l.CurrentDebt
		}
	}

	if actualAssetBal != 9400.00 {
		t.Errorf("expected 招商银行卡 balance 9400.00, got %v", actualAssetBal)
	}
	if actualLiabDebt != 1400.00 {
		t.Errorf("expected 招商信用卡 debt 1400.00, got %v", actualLiabDebt)
	}
	if stats.AssetSummary.TotalAssets != 9400.00 {
		t.Errorf("expected TotalAssets 9400.00, got %v", stats.AssetSummary.TotalAssets)
	}
	if stats.AssetSummary.TotalLiabilities != 1400.00 {
		t.Errorf("expected TotalLiabilities 1400.00, got %v", stats.AssetSummary.TotalLiabilities)
	}
	if stats.AssetSummary.NetAssets != 8000.00 {
		t.Errorf("expected NetAssets 8000.00, got %v", stats.AssetSummary.NetAssets)
	}

	// 9. Test External Source Repayment (source_payment_method_id = nil / external)
	repayExtJSON, _ := json.Marshal(map[string]any{
		"type":              "repayment",
		"amount":            400.0,
		"description":       "外部资金偿还信用卡",
		"payment_method_id": liabPMID,
		"transacted_at":     nowISO,
	})
	req = httptest.NewRequest("POST", "/api/transactions", strings.NewReader(string(repayExtJSON)))
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("failed to create external repayment: %d, body: %s", rec.Code, rec.Body.String())
	}

	// Verify stats after external repayment:
	// Debt reduces by another 400.00 -> 1000.00
	// 招商银行卡 balance stays at 9400.00
	// Total assets stays at 9400.00, Total liabilities becomes 1000.00, Net Assets becomes 8400.00
	req = httptest.NewRequest("GET", "/api/stats/summary", nil)
	req.Header.Set("Authorization", authHeader)
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("failed to query stats summary after external repayment: %d", rec.Code)
	}
	var statsExt StatsSummaryResponse
	_ = json.NewDecoder(rec.Body).Decode(&statsExt)

	actualLiabDebt = 0
	for _, l := range statsExt.AssetSummary.LiabilityChannels {
		if l.Name == "招商信用卡" {
			actualLiabDebt = l.CurrentDebt
		}
	}
	if actualLiabDebt != 1000.00 {
		t.Errorf("expected 招商信用卡 debt 1000.00 after external repayment, got %v", actualLiabDebt)
	}
	if statsExt.AssetSummary.TotalAssets != 9400.00 {
		t.Errorf("expected TotalAssets 9400.00, got %v", statsExt.AssetSummary.TotalAssets)
	}
	if statsExt.AssetSummary.TotalLiabilities != 1000.00 {
		t.Errorf("expected TotalLiabilities 1000.00, got %v", statsExt.AssetSummary.TotalLiabilities)
	}
	if statsExt.AssetSummary.NetAssets != 8400.00 {
		t.Errorf("expected NetAssets 8400.00, got %v", statsExt.AssetSummary.NetAssets)
	}

	// 10. Verify 409 guard when channel is ONLY referenced as source_payment_method_id
	createPMBody := strings.NewReader(`{"name":"专属转出卡","type":"asset","initial_balance":0,"sort_order":99}`)
	reqNewPM := httptest.NewRequest("POST", "/api/payment-methods", createPMBody)
	reqNewPM.Header.Set("Authorization", authHeader)
	recNewPM := httptest.NewRecorder()
	s.ServeHTTP(recNewPM, reqNewPM)
	if recNewPM.Code != http.StatusCreated {
		t.Fatalf("failed to create test asset channel: %d", recNewPM.Code)
	}
	var testPM PaymentMethod
	_ = json.NewDecoder(recNewPM.Body).Decode(&testPM)

	// Create repayment solely referencing testPM as source_payment_method_id
	repaySrcOnlyJSON, _ := json.Marshal(map[string]any{
		"type":                     "repayment",
		"amount":                   100.0,
		"description":              "测试仅转出删除守卫",
		"payment_method_id":        liabPMID,
		"source_payment_method_id": testPM.ID,
		"transacted_at":            nowISO,
	})
	reqSrcRepay := httptest.NewRequest("POST", "/api/transactions", strings.NewReader(string(repaySrcOnlyJSON)))
	reqSrcRepay.Header.Set("Authorization", authHeader)
	recSrcRepay := httptest.NewRecorder()
	s.ServeHTTP(recSrcRepay, reqSrcRepay)
	if recSrcRepay.Code != http.StatusCreated {
		t.Fatalf("failed to create repayment referencing testPM as source: %d", recSrcRepay.Code)
	}

	// Attempt to delete testPM - must return 409 Conflict, NOT 500 FK error
	reqDelSrcPM := httptest.NewRequest("DELETE", "/api/payment-methods/"+strconv.FormatInt(testPM.ID, 10), nil)
	reqDelSrcPM.Header.Set("Authorization", authHeader)
	recDelSrcPM := httptest.NewRecorder()
	s.ServeHTTP(recDelSrcPM, reqDelSrcPM)
	if recDelSrcPM.Code != http.StatusConflict {
		t.Errorf("expected 409 Conflict when deleting channel referenced as source_payment_method_id, got %d (body: %s)", recDelSrcPM.Code, recDelSrcPM.Body.String())
	}
}

func TestTransferFullFlowAndInvariants(t *testing.T) {
	s, token, cleanup := setupTestServer(t)
	defer cleanup()

	authHeader := "Bearer " + token

	// 1. Verify Category API type support and system transfer protection
	reqCats := httptest.NewRequest("GET", "/api/categories", nil)
	reqCats.Header.Set("Authorization", authHeader)
	recCats := httptest.NewRecorder()
	s.ServeHTTP(recCats, reqCats)
	if recCats.Code != http.StatusOK {
		t.Fatalf("expected 200 for list categories, got %d", recCats.Code)
	}

	var catList []Category
	if err := json.NewDecoder(recCats.Body).Decode(&catList); err != nil {
		t.Fatalf("failed to decode categories: %v", err)
	}

	var transferCatID, transferTagID int64
	for _, c := range catList {
		if c.Type == "" {
			t.Errorf("category %s has empty type", c.Name)
		}
		if c.Name == "职业收入" && c.Type != "income" {
			t.Errorf("expected 职业收入 to be 'income', got '%s'", c.Type)
		}
		if c.Name == "餐饮美食" && c.Type != "expense" {
			t.Errorf("expected 餐饮美食 to be 'expense', got '%s'", c.Type)
		}
		if c.Name == "账户转账" {
			if c.Type != "system" {
				t.Errorf("expected 账户转账 to be 'system', got '%s'", c.Type)
			}
			transferCatID = c.ID
			if len(c.Tags) > 0 {
				transferTagID = c.Tags[0].ID
			}
		}
	}

	if transferCatID == 0 || transferTagID == 0 {
		t.Fatalf("expected system transfer category and tag to exist, got catID=%d, tagID=%d", transferCatID, transferTagID)
	}

	// 1.1 Verify immutable guard on system transfer category
	reqUpdateSysCat := httptest.NewRequest("PUT", "/api/categories/"+strconv.FormatInt(transferCatID, 10), strings.NewReader(`{"name":"改名转账"}`))
	reqUpdateSysCat.Header.Set("Authorization", authHeader)
	recUpdateSysCat := httptest.NewRecorder()
	s.ServeHTTP(recUpdateSysCat, reqUpdateSysCat)
	if recUpdateSysCat.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for updating system transfer category, got %d", recUpdateSysCat.Code)
	}

	reqDelSysCat := httptest.NewRequest("DELETE", "/api/categories/"+strconv.FormatInt(transferCatID, 10), nil)
	reqDelSysCat.Header.Set("Authorization", authHeader)
	recDelSysCat := httptest.NewRecorder()
	s.ServeHTTP(recDelSysCat, reqDelSysCat)
	if recDelSysCat.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for deleting system transfer category, got %d", recDelSysCat.Code)
	}

	// 1.2 Verify immutable guard on system transfer tag
	reqUpdateSysTag := httptest.NewRequest("PUT", "/api/tags/"+strconv.FormatInt(transferTagID, 10), strings.NewReader(`{"name":"改名标签"}`))
	reqUpdateSysTag.Header.Set("Authorization", authHeader)
	recUpdateSysTag := httptest.NewRecorder()
	s.ServeHTTP(recUpdateSysTag, reqUpdateSysTag)
	if recUpdateSysTag.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for updating system transfer tag, got %d", recUpdateSysTag.Code)
	}

	reqDelSysTag := httptest.NewRequest("DELETE", "/api/tags/"+strconv.FormatInt(transferTagID, 10), nil)
	reqDelSysTag.Header.Set("Authorization", authHeader)
	recDelSysTag := httptest.NewRecorder()
	s.ServeHTTP(recDelSysTag, reqDelSysTag)
	if recDelSysTag.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for deleting system transfer tag, got %d", recDelSysTag.Code)
	}

	// 1.3 Verify creating categories with type
	reqCreateIncome := httptest.NewRequest("POST", "/api/categories", strings.NewReader(`{"name":"副业兼职","sort_order":10,"type":"income"}`))
	reqCreateIncome.Header.Set("Authorization", authHeader)
	recCreateIncome := httptest.NewRecorder()
	s.ServeHTTP(recCreateIncome, reqCreateIncome)
	if recCreateIncome.Code != http.StatusCreated {
		t.Fatalf("expected 201 for creating income category, got %d", recCreateIncome.Code)
	}
	var newIncomeCat Category
	_ = json.NewDecoder(recCreateIncome.Body).Decode(&newIncomeCat)
	if newIncomeCat.Type != "income" {
		t.Errorf("expected new category type to be 'income', got '%s'", newIncomeCat.Type)
	}

	// Update category without type - type must be preserved
	reqUpdateCatNoType := httptest.NewRequest("PUT", "/api/categories/"+strconv.FormatInt(newIncomeCat.ID, 10), strings.NewReader(`{"name":"副业兼职改名"}`))
	reqUpdateCatNoType.Header.Set("Authorization", authHeader)
	recUpdateCatNoType := httptest.NewRecorder()
	s.ServeHTTP(recUpdateCatNoType, reqUpdateCatNoType)
	if recUpdateCatNoType.Code != http.StatusOK {
		t.Fatalf("expected 200 for update category without type, got %d", recUpdateCatNoType.Code)
	}
	var updatedCat Category
	_ = json.NewDecoder(recUpdateCatNoType.Body).Decode(&updatedCat)
	if updatedCat.Type != "income" {
		t.Errorf("expected preserved category type 'income', got '%s'", updatedCat.Type)
	}

	// 2. Prepare Payment Methods for Transfer
	// Set initial balance: 招商银行卡 = 5000.00, 微信支付 = 500.00
	reqPMs := httptest.NewRequest("GET", "/api/payment-methods", nil)
	reqPMs.Header.Set("Authorization", authHeader)
	recPMs := httptest.NewRecorder()
	s.ServeHTTP(recPMs, reqPMs)
	var pmList []PaymentMethod
	_ = json.NewDecoder(recPMs.Body).Decode(&pmList)

	var bankPM, wechatPM, creditPM PaymentMethod
	for _, pm := range pmList {
		if pm.Name == "招商银行卡" {
			bankPM = pm
		} else if pm.Name == "微信支付" {
			wechatPM = pm
		} else if pm.Name == "招商信用卡" {
			creditPM = pm
		}
	}

	// Set initial balances via PUT
	initBalBank := 5000.00
	updBankReq := httptest.NewRequest("PUT", "/api/payment-methods/"+strconv.FormatInt(bankPM.ID, 10), strings.NewReader(`{"name":"招商银行卡","sort_order":3,"type":"asset","initial_balance":5000}`))
	updBankReq.Header.Set("Authorization", authHeader)
	recUpdBank := httptest.NewRecorder()
	s.ServeHTTP(recUpdBank, updBankReq)

	initBalWechat := 500.00
	updWechatReq := httptest.NewRequest("PUT", "/api/payment-methods/"+strconv.FormatInt(wechatPM.ID, 10), strings.NewReader(`{"name":"微信支付","sort_order":1,"type":"asset","initial_balance":500}`))
	updWechatReq.Header.Set("Authorization", authHeader)
	recUpdWechat := httptest.NewRecorder()
	s.ServeHTTP(recUpdWechat, updWechatReq)

	_ = initBalBank
	_ = initBalWechat

	// Initial Stats before any transaction
	reqStatsBefore := httptest.NewRequest("GET", "/api/stats/summary", nil)
	reqStatsBefore.Header.Set("Authorization", authHeader)
	recStatsBefore := httptest.NewRecorder()
	s.ServeHTTP(recStatsBefore, reqStatsBefore)
	var statsBefore StatsSummaryResponse
	_ = json.NewDecoder(recStatsBefore.Body).Decode(&statsBefore)

	initialTotalAssets := statsBefore.AssetSummary.TotalAssets
	initialNetAssets := statsBefore.AssetSummary.NetAssets

	// 3. Transfer Validation Errors
	nowISO := time.Now().UTC().Format(time.RFC3339)

	// 3.1 Negative amount
	badAmtJSON, _ := json.Marshal(map[string]any{
		"type":                     "transfer",
		"amount":                   -100.0,
		"description":              "非法负金额",
		"payment_method_id":        wechatPM.ID,
		"source_payment_method_id": bankPM.ID,
		"transacted_at":            nowISO,
	})
	reqBadAmt := httptest.NewRequest("POST", "/api/transactions", strings.NewReader(string(badAmtJSON)))
	reqBadAmt.Header.Set("Authorization", authHeader)
	recBadAmt := httptest.NewRecorder()
	s.ServeHTTP(recBadAmt, reqBadAmt)
	if recBadAmt.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for negative transfer amount, got %d", recBadAmt.Code)
	}

	// 3.2 Missing source channel
	noSrcJSON, _ := json.Marshal(map[string]any{
		"type":              "transfer",
		"amount":            100.0,
		"description":       "无来源渠道",
		"payment_method_id": wechatPM.ID,
		"transacted_at":     nowISO,
	})
	reqNoSrc := httptest.NewRequest("POST", "/api/transactions", strings.NewReader(string(noSrcJSON)))
	reqNoSrc.Header.Set("Authorization", authHeader)
	recNoSrc := httptest.NewRecorder()
	s.ServeHTTP(recNoSrc, reqNoSrc)
	if recNoSrc.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for transfer without source channel, got %d", recNoSrc.Code)
	}

	// 3.3 Source channel equals target channel
	sameChanJSON, _ := json.Marshal(map[string]any{
		"type":                     "transfer",
		"amount":                   100.0,
		"description":              "自转自",
		"payment_method_id":        wechatPM.ID,
		"source_payment_method_id": wechatPM.ID,
		"transacted_at":            nowISO,
	})
	reqSameChan := httptest.NewRequest("POST", "/api/transactions", strings.NewReader(string(sameChanJSON)))
	reqSameChan.Header.Set("Authorization", authHeader)
	recSameChan := httptest.NewRecorder()
	s.ServeHTTP(recSameChan, reqSameChan)
	if recSameChan.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for self-transfer, got %d", recSameChan.Code)
	}

	// 3.4 Target channel is liability channel
	targetLiabJSON, _ := json.Marshal(map[string]any{
		"type":                     "transfer",
		"amount":                   100.0,
		"description":              "目标为负债",
		"payment_method_id":        creditPM.ID,
		"source_payment_method_id": bankPM.ID,
		"transacted_at":            nowISO,
	})
	reqTargetLiab := httptest.NewRequest("POST", "/api/transactions", strings.NewReader(string(targetLiabJSON)))
	reqTargetLiab.Header.Set("Authorization", authHeader)
	recTargetLiab := httptest.NewRecorder()
	s.ServeHTTP(recTargetLiab, reqTargetLiab)
	if recTargetLiab.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for transfer to liability channel, got %d", recTargetLiab.Code)
	}

	// 3.5 Source channel is liability channel
	srcLiabJSON, _ := json.Marshal(map[string]any{
		"type":                     "transfer",
		"amount":                   100.0,
		"description":              "来源为负债",
		"payment_method_id":        wechatPM.ID,
		"source_payment_method_id": creditPM.ID,
		"transacted_at":            nowISO,
	})
	reqSrcLiab := httptest.NewRequest("POST", "/api/transactions", strings.NewReader(string(srcLiabJSON)))
	reqSrcLiab.Header.Set("Authorization", authHeader)
	recSrcLiab := httptest.NewRecorder()
	s.ServeHTTP(recSrcLiab, reqSrcLiab)
	if recSrcLiab.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for transfer from liability channel, got %d", recSrcLiab.Code)
	}

	// 4. Successful Transfer Creation (1000.00 from bank to wechat)
	validTransferJSON, _ := json.Marshal(map[string]any{
		"type":                     "transfer",
		"amount":                   1000.00,
		"description":              "银行卡转微信零钱充值",
		"payment_method_id":        wechatPM.ID,
		"source_payment_method_id": bankPM.ID,
		"transacted_at":            nowISO,
	})
	reqValidTransfer := httptest.NewRequest("POST", "/api/transactions", strings.NewReader(string(validTransferJSON)))
	reqValidTransfer.Header.Set("Authorization", authHeader)
	recValidTransfer := httptest.NewRecorder()
	s.ServeHTTP(recValidTransfer, reqValidTransfer)
	if recValidTransfer.Code != http.StatusCreated {
		t.Fatalf("expected 201 for valid transfer, got %d (body: %s)", recValidTransfer.Code, recValidTransfer.Body.String())
	}

	var createdTx Transaction
	if err := json.NewDecoder(recValidTransfer.Body).Decode(&createdTx); err != nil {
		t.Fatalf("failed to decode created transfer: %v", err)
	}
	if createdTx.Type != "transfer" {
		t.Errorf("expected type 'transfer', got '%s'", createdTx.Type)
	}
	if createdTx.Amount != 1000.00 || createdTx.AmountCents != 100000 {
		t.Errorf("expected amount 1000.00 (cents 100000), got %v (cents %d)", createdTx.Amount, createdTx.AmountCents)
	}
	if createdTx.SourcePaymentMethodID == nil || *createdTx.SourcePaymentMethodID != bankPM.ID {
		t.Errorf("expected source_payment_method_id %d, got %v", bankPM.ID, createdTx.SourcePaymentMethodID)
	}
	if createdTx.SourcePaymentMethodName != "招商银行卡" {
		t.Errorf("expected source_payment_method_name '招商银行卡', got '%s'", createdTx.SourcePaymentMethodName)
	}
	if createdTx.PaymentMethodName != "微信支付" {
		t.Errorf("expected payment_method_name '微信支付', got '%s'", createdTx.PaymentMethodName)
	}
	if createdTx.CategoryName != "账户转账" || createdTx.TagName != "资金互转" {
		t.Errorf("expected auto-bound category '账户转账' and tag '资金互转', got cat '%s', tag '%s'", createdTx.CategoryName, createdTx.TagName)
	}

	// 5. Query Filter ?type=transfer
	reqFilterTransfer := httptest.NewRequest("GET", "/api/transactions?type=transfer", nil)
	reqFilterTransfer.Header.Set("Authorization", authHeader)
	recFilterTransfer := httptest.NewRecorder()
	s.ServeHTTP(recFilterTransfer, reqFilterTransfer)
	if recFilterTransfer.Code != http.StatusOK {
		t.Fatalf("expected 200 for ?type=transfer, got %d", recFilterTransfer.Code)
	}
	var transferList []Transaction
	_ = json.NewDecoder(recFilterTransfer.Body).Decode(&transferList)
	if len(transferList) != 1 || transferList[0].ID != createdTx.ID {
		t.Errorf("expected 1 transfer transaction in filter, got %d", len(transferList))
	}

	// 6. Macro Asset Portfolio & Invariants Verification
	reqStatsAfter := httptest.NewRequest("GET", "/api/stats/summary", nil)
	reqStatsAfter.Header.Set("Authorization", authHeader)
	recStatsAfter := httptest.NewRecorder()
	s.ServeHTTP(recStatsAfter, reqStatsAfter)
	var statsAfter StatsSummaryResponse
	_ = json.NewDecoder(recStatsAfter.Body).Decode(&statsAfter)

	var actualBankBal, actualWechatBal float64
	for _, a := range statsAfter.AssetSummary.AssetChannels {
		if a.Name == "招商银行卡" {
			actualBankBal = a.RemainingBalance
		} else if a.Name == "微信支付" {
			actualWechatBal = a.RemainingBalance
		}
	}

	// Bank balance: 5000 - 1000 = 4000
	if actualBankBal != 4000.00 {
		t.Errorf("expected 招商银行卡 balance 4000.00 after transfer, got %v", actualBankBal)
	}
	// Wechat balance: 500 + 1000 = 1500
	if actualWechatBal != 1500.00 {
		t.Errorf("expected 微信支付 balance 1500.00 after transfer, got %v", actualWechatBal)
	}

	// Invariant: TotalAssets and NetAssets must remain strictly constant!
	if statsAfter.AssetSummary.TotalAssets != initialTotalAssets {
		t.Errorf("invariance violated: TotalAssets changed from %v to %v", initialTotalAssets, statsAfter.AssetSummary.TotalAssets)
	}
	if statsAfter.AssetSummary.NetAssets != initialNetAssets {
		t.Errorf("invariance violated: NetAssets changed from %v to %v", initialNetAssets, statsAfter.AssetSummary.NetAssets)
	}

	// 7. P&L isolation: MonthExpense, MonthIncome, CategoryDistribution must be 0 (unaffected by transfer)
	if statsAfter.MonthExpense != 0 {
		t.Errorf("P&L polluted: expected MonthExpense 0, got %v", statsAfter.MonthExpense)
	}
	if statsAfter.MonthIncome != 0 {
		t.Errorf("P&L polluted: expected MonthIncome 0, got %v", statsAfter.MonthIncome)
	}
	if len(statsAfter.CategoryDistribution) != 0 {
		t.Errorf("P&L polluted: expected CategoryDistribution empty, got %d items", len(statsAfter.CategoryDistribution))
	}
}

func TestTransferTransactionWithFee(t *testing.T) {
	s, token, cleanup := setupTestServer(t)
	defer cleanup()

	authHeader := "Bearer " + token

	// 1. Set up clean accounts: Bank Card (Asset, init 5000), Wechat (Asset, init 500)
	if _, err := s.db.Exec("DELETE FROM payment_methods;"); err != nil {
		t.Fatalf("failed to clear payment methods: %v", err)
	}
	pmBank, err := s.db.Exec("INSERT INTO payment_methods (name, sort_order, type, initial_balance_cents, credit_limit_cents) VALUES ('招商银行卡', 1, 'asset', 500000, 0)")
	if err != nil {
		t.Fatalf("failed to insert bank pm: %v", err)
	}
	bankID, _ := pmBank.LastInsertId()

	pmWechat, err := s.db.Exec("INSERT INTO payment_methods (name, sort_order, type, initial_balance_cents, credit_limit_cents) VALUES ('微信支付', 2, 'asset', 50000, 0)")
	if err != nil {
		t.Fatalf("failed to insert wechat pm: %v", err)
	}
	wechatID, _ := pmWechat.LastInsertId()

	nowISO := time.Now().UTC().Format(time.RFC3339)

	// Baseline stats
	reqStatsBefore := httptest.NewRequest("GET", "/api/stats/summary", nil)
	reqStatsBefore.Header.Set("Authorization", authHeader)
	recStatsBefore := httptest.NewRecorder()
	s.ServeHTTP(recStatsBefore, reqStatsBefore)
	var statsBefore StatsSummaryResponse
	_ = json.NewDecoder(recStatsBefore.Body).Decode(&statsBefore)
	initialTotalAssets := statsBefore.AssetSummary.TotalAssets // 5500.00
	initialNetAssets := statsBefore.AssetSummary.NetAssets     // 5500.00

	// 2. Negative fee test -> 400 Bad Request
	negFeeJSON, _ := json.Marshal(map[string]any{
		"type":                     "transfer",
		"amount":                   1000.00,
		"fee":                      -1.5,
		"description":              "非法负手续费",
		"payment_method_id":        wechatID,
		"source_payment_method_id": bankID,
		"transacted_at":            nowISO,
	})
	reqNegFee := httptest.NewRequest("POST", "/api/transactions", strings.NewReader(string(negFeeJSON)))
	reqNegFee.Header.Set("Authorization", authHeader)
	recNegFee := httptest.NewRecorder()
	s.ServeHTTP(recNegFee, reqNegFee)
	if recNegFee.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for negative fee, got %d", recNegFee.Code)
	}

	// 3. Create transfer with fee: 1000.00 transfer with 2.00 fee
	validTransferJSON, _ := json.Marshal(map[string]any{
		"type":                     "transfer",
		"amount":                   1000.00,
		"fee":                      2.00,
		"description":              "跨行转账含手续费",
		"payment_method_id":        wechatID,
		"source_payment_method_id": bankID,
		"transacted_at":            nowISO,
	})
	reqValid := httptest.NewRequest("POST", "/api/transactions", strings.NewReader(string(validTransferJSON)))
	reqValid.Header.Set("Authorization", authHeader)
	recValid := httptest.NewRecorder()
	s.ServeHTTP(recValid, reqValid)
	if recValid.Code != http.StatusCreated {
		t.Fatalf("expected 201 for valid transfer with fee, got %d: %s", recValid.Code, recValid.Body.String())
	}

	var createdTx Transaction
	if err := json.NewDecoder(recValid.Body).Decode(&createdTx); err != nil {
		t.Fatalf("failed to decode created transfer: %v", err)
	}
	if createdTx.Fee != 2.00 || createdTx.FeeCents != 200 {
		t.Errorf("expected fee 2.00 (fee_cents 200), got %v (fee_cents %d)", createdTx.Fee, createdTx.FeeCents)
	}

	// Verify directly in DB
	var dbFeeCents int64
	err = s.db.QueryRow("SELECT fee_cents FROM transactions WHERE id = ?", createdTx.ID).Scan(&dbFeeCents)
	if err != nil {
		t.Fatalf("failed to query transaction fee_cents from db: %v", err)
	}
	if dbFeeCents != 200 {
		t.Errorf("expected fee_cents 200 in db, got %d", dbFeeCents)
	}

	// 4. Update transaction fee: change fee to 5.00
	updateTransferJSON, _ := json.Marshal(map[string]any{
		"type":                     "transfer",
		"amount":                   1000.00,
		"fee":                      5.00,
		"description":              "修改手续费为5元",
		"payment_method_id":        wechatID,
		"source_payment_method_id": bankID,
		"category_id":              createdTx.CategoryID,
		"tag_id":                   createdTx.TagID,
		"transacted_at":            nowISO,
	})
	reqUpdate := httptest.NewRequest("PUT", "/api/transactions/"+strconv.FormatInt(createdTx.ID, 10), strings.NewReader(string(updateTransferJSON)))
	reqUpdate.Header.Set("Authorization", authHeader)
	recUpdate := httptest.NewRecorder()
	s.ServeHTTP(recUpdate, reqUpdate)
	if recUpdate.Code != http.StatusOK {
		t.Fatalf("expected 200 for update transfer fee, got %d: %s", recUpdate.Code, recUpdate.Body.String())
	}

	var updatedTx Transaction
	_ = json.NewDecoder(recUpdate.Body).Decode(&updatedTx)
	if updatedTx.Fee != 5.00 || updatedTx.FeeCents != 500 {
		t.Errorf("expected updated fee 5.00 (cents 500), got %v (cents %d)", updatedTx.Fee, updatedTx.FeeCents)
	}

	// 5. Macro Asset Portfolio & Invariants Verification with fee = 5.00
	reqStatsAfter := httptest.NewRequest("GET", "/api/stats/summary", nil)
	reqStatsAfter.Header.Set("Authorization", authHeader)
	recStatsAfter := httptest.NewRecorder()
	s.ServeHTTP(recStatsAfter, reqStatsAfter)
	var statsAfter StatsSummaryResponse
	_ = json.NewDecoder(recStatsAfter.Body).Decode(&statsAfter)

	var actualBankBal, actualWechatBal float64
	for _, a := range statsAfter.AssetSummary.AssetChannels {
		if a.Name == "招商银行卡" {
			actualBankBal = a.RemainingBalance
		} else if a.Name == "微信支付" {
			actualWechatBal = a.RemainingBalance
		}
	}

	// Bank balance: 5000 - (1000 + 5) = 3995.00
	if actualBankBal != 3995.00 {
		t.Errorf("expected 招商银行卡 balance 3995.00 after transfer with fee, got %v", actualBankBal)
	}
	// Wechat balance: 500 + 1000 = 1500.00
	if actualWechatBal != 1500.00 {
		t.Errorf("expected 微信支付 balance 1500.00 after transfer, got %v", actualWechatBal)
	}

	// Invariant: TotalAssets and NetAssets should decrease exactly by fee (5.00)!
	expectedAssets := initialTotalAssets - 5.00
	if statsAfter.AssetSummary.TotalAssets != expectedAssets {
		t.Errorf("expected TotalAssets %v, got %v", expectedAssets, statsAfter.AssetSummary.TotalAssets)
	}
	expectedNet := initialNetAssets - 5.00
	if statsAfter.AssetSummary.NetAssets != expectedNet {
		t.Errorf("expected NetAssets %v, got %v", expectedNet, statsAfter.AssetSummary.NetAssets)
	}

	// P&L isolation: MonthExpense, MonthIncome, CategoryDistribution must be 0
	if statsAfter.MonthExpense != 0 {
		t.Errorf("P&L polluted: expected MonthExpense 0, got %v", statsAfter.MonthExpense)
	}
	if statsAfter.MonthIncome != 0 {
		t.Errorf("P&L polluted: expected MonthIncome 0, got %v", statsAfter.MonthIncome)
	}
	if len(statsAfter.CategoryDistribution) != 0 {
		t.Errorf("P&L polluted: expected CategoryDistribution empty, got %d items", len(statsAfter.CategoryDistribution))
	}
}

func TestListTransactionsFilters(t *testing.T) {
	s, token, cleanup := setupTestServer(t)
	defer cleanup()
	authHeader := "Bearer " + token

	getJSON := func(path string, target any) {
		t.Helper()
		req := httptest.NewRequest("GET", path, nil)
		req.Header.Set("Authorization", authHeader)
		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s failed: %d %s", path, rec.Code, rec.Body.String())
		}
		if err := json.NewDecoder(rec.Body).Decode(target); err != nil {
			t.Fatalf("decode %s: %v", path, err)
		}
	}

	var categories []Category
	getJSON("/api/categories", &categories)
	categoryByName := map[string]Category{}
	for _, item := range categories {
		categoryByName[item.Name] = item
	}
	var methods []PaymentMethod
	getJSON("/api/payment-methods", &methods)
	methodByName := map[string]PaymentMethod{}
	for _, item := range methods {
		methodByName[item.Name] = item
	}

	food := categoryByName["餐饮美食"]
	transport := categoryByName["交通出行"]
	incomeCat := categoryByName["职业收入"]
	lunch := food.Tags[0]
	metro := transport.Tags[0]
	salary := incomeCat.Tags[0]
	wechat := methodByName["微信支付"]
	alipay := methodByName["支付宝"]
	bank := methodByName["招商银行卡"]
	cash := methodByName["现金钞票"]
	credit := methodByName["招商信用卡"]

	create := func(body map[string]any) Transaction {
		t.Helper()
		payload, _ := json.Marshal(body)
		req := httptest.NewRequest("POST", "/api/transactions", strings.NewReader(string(payload)))
		req.Header.Set("Authorization", authHeader)
		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, req)
		if rec.Code != http.StatusCreated {
			t.Fatalf("create %v failed: %d %s", body["description"], rec.Code, rec.Body.String())
		}
		var created Transaction
		if err := json.NewDecoder(rec.Body).Decode(&created); err != nil {
			t.Fatalf("decode created transaction: %v", err)
		}
		return created
	}

	lunchTx := create(map[string]any{
		"type": "expense", "amount": -25.5, "description": "午餐 · 牛肉面",
		"payment_method_id": wechat.ID, "category_id": food.ID, "tag_id": lunch.ID,
		"transacted_at": "2026-10-01T12:30:00Z",
	})
	metroTx := create(map[string]any{
		"type": "expense", "amount": -4.0, "description": "地铁通勤",
		"payment_method_id": alipay.ID, "category_id": transport.ID, "tag_id": metro.ID,
		"transacted_at": "2026-10-02T08:00:00Z",
	})
	incomeTx := create(map[string]any{
		"type": "income", "amount": 8000, "description": "八月工资",
		"payment_method_id": bank.ID, "category_id": incomeCat.ID, "tag_id": salary.ID,
		"transacted_at": "2026-10-03T09:00:00Z",
	})
	transferTx := create(map[string]any{
		"type": "transfer", "amount": 1000, "fee": 1.5, "description": "账户互转",
		"payment_method_id": bank.ID, "source_payment_method_id": alipay.ID,
		"transacted_at": "2026-10-04T10:00:00Z",
	})
	repaymentTx := create(map[string]any{
		"type": "repayment", "amount": 500, "description": "信用卡还款",
		"payment_method_id": credit.ID, "source_payment_method_id": cash.ID,
		"transacted_at": "2026-10-05T11:00:00Z",
	})

	list := func(query string) []Transaction {
		t.Helper()
		var items []Transaction
		getJSON("/api/transactions?"+query, &items)
		return items
	}
	ids := func(items []Transaction) []int64 {
		result := make([]int64, 0, len(items))
		for _, item := range items {
			result = append(result, item.ID)
		}
		return result
	}
	sameIDs := func(label string, got []int64, want ...int64) {
		t.Helper()
		if len(got) != len(want) {
			t.Fatalf("%s: expected %v, got %v", label, want, got)
		}
		counts := map[int64]int{}
		for _, id := range got {
			counts[id]++
		}
		for _, id := range want {
			if counts[id] == 0 {
				t.Fatalf("%s: expected %v, got %v", label, want, got)
			}
			counts[id]--
		}
	}

	// 未过滤列表按时间倒序
	ordered := list("")
	wantOrder := []int64{repaymentTx.ID, transferTx.ID, incomeTx.ID, metroTx.ID, lunchTx.ID}
	if len(ordered) != len(wantOrder) {
		t.Fatalf("expected %d transactions, got %d", len(wantOrder), len(ordered))
	}
	for i, item := range ordered {
		if item.ID != wantOrder[i] {
			t.Fatalf("order[%d]: expected %d, got %d", i, wantOrder[i], item.ID)
		}
	}
	// 未知 type 保持不过滤
	sameIDs("unknown type", ids(list("type=bogus")), wantOrder...)

	// 单维度与组合维度
	sameIDs("category", ids(list("category_id="+strconv.FormatInt(food.ID, 10))), lunchTx.ID)
	sameIDs("tag", ids(list("tag_id="+strconv.FormatInt(metro.ID, 10))), metroTx.ID)
	sameIDs("type+category", ids(list("type=expense&category_id="+strconv.FormatInt(food.ID, 10))), lunchTx.ID)
	sameIDs("type+tag", ids(list("type=expense&tag_id="+strconv.FormatInt(metro.ID, 10))), metroTx.ID)

	// 支付渠道双边匹配：目标渠道、转账转出、还款来源
	sameIDs("channel target", ids(list("payment_method_id="+strconv.FormatInt(wechat.ID, 10))), lunchTx.ID)
	sameIDs("channel transfer source", ids(list("payment_method_id="+strconv.FormatInt(alipay.ID, 10))), metroTx.ID, transferTx.ID)
	sameIDs("channel repayment source", ids(list("payment_method_id="+strconv.FormatInt(cash.ID, 10))), repaymentTx.ID)
	sameIDs("channel bank", ids(list("payment_method_id="+strconv.FormatInt(bank.ID, 10))), incomeTx.ID, transferTx.ID)

	// 关键词命中描述、分类名、标签名、目标渠道名与转出渠道名
	sameIDs("keyword description", ids(list(url.Values{"q": {"牛肉"}}.Encode())), lunchTx.ID)
	sameIDs("keyword category", ids(list(url.Values{"q": {"交通出行"}}.Encode())), metroTx.ID)
	sameIDs("keyword tag", ids(list(url.Values{"q": {"地铁"}}.Encode())), metroTx.ID)
	sameIDs("keyword target channel", ids(list(url.Values{"q": {"支付宝"}}.Encode())), metroTx.ID, transferTx.ID)
	sameIDs("keyword source channel", ids(list(url.Values{"q": {"现金钞票"}}.Encode())), repaymentTx.ID)
	sameIDs("keyword trimmed", ids(list(url.Values{"q": {"  地铁  "}}.Encode())), metroTx.ID)

	// 通配符按字面量匹配，无命中时返回空数组而非 null
	emptyReq := httptest.NewRequest("GET", "/api/transactions?"+url.Values{"q": {"不存在的记录"}}.Encode(), nil)
	emptyReq.Header.Set("Authorization", authHeader)
	emptyRec := httptest.NewRecorder()
	s.ServeHTTP(emptyRec, emptyReq)
	if strings.TrimSpace(emptyRec.Body.String()) != "[]" {
		t.Errorf("expected empty array for unmatched keyword, got %s", emptyRec.Body.String())
	}
	sameIDs("literal percent", ids(list(url.Values{"q": {"%"}}.Encode())))
	sameIDs("literal underscore", ids(list(url.Values{"q": {"_"}}.Encode())))
	sameIDs("percent literal content", ids(list(url.Values{"q": {"100%"}}.Encode())))

	// 非法维度参数返回 400，文案以参数名开头
	expectBadRequest := func(query, prefix string) {
		t.Helper()
		req := httptest.NewRequest("GET", "/api/transactions?"+query, nil)
		req.Header.Set("Authorization", authHeader)
		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("%s: expected 400, got %d", query, rec.Code)
		}
		var payload map[string]string
		if err := json.NewDecoder(rec.Body).Decode(&payload); err != nil {
			t.Fatalf("%s: decode error body: %v", query, err)
		}
		if !strings.HasPrefix(payload["error"], prefix) {
			t.Errorf("%s: expected error starting with %q, got %q", query, prefix, payload["error"])
		}
	}
	expectBadRequest("category_id=abc", "category_id")
	expectBadRequest("tag_id=0", "tag_id")
	expectBadRequest("payment_method_id=-1", "payment_method_id")

	// limit 与 offset 语义不变
	if got := len(list("limit=2")); got != 2 {
		t.Errorf("expected limit=2 to return 2 rows, got %d", got)
	}
	if got := len(list("limit=2&offset=4")); got != 1 {
		t.Errorf("expected limit=2&offset=4 to return 1 row, got %d", got)
	}
}

func TestTransactionRefundFlow(t *testing.T) {
	s, token, cleanup := setupTestServer(t)
	defer cleanup()

	authHeader := "Bearer " + token

	now := time.Date(2026, 10, 28, 20, 0, 0, 0, time.Local)
	nowFunc = func() time.Time { return now }
	t.Cleanup(func() { nowFunc = time.Now })

	do := func(method, path, body, auth string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if auth != "" {
			req.Header.Set("Authorization", auth)
		}
		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, req)
		return rec
	}
	create := func(payload map[string]any) Transaction {
		t.Helper()
		raw, _ := json.Marshal(payload)
		rec := do("POST", "/api/transactions", string(raw), authHeader)
		if rec.Code != http.StatusCreated {
			t.Fatalf("failed to create transaction: %d %s", rec.Code, rec.Body.String())
		}
		var item Transaction
		if err := json.NewDecoder(rec.Body).Decode(&item); err != nil {
			t.Fatalf("failed to decode created transaction: %v", err)
		}
		return item
	}
	decodeTx := func(rec *httptest.ResponseRecorder) Transaction {
		t.Helper()
		var item Transaction
		if err := json.NewDecoder(rec.Body).Decode(&item); err != nil {
			t.Fatalf("failed to decode transaction: %v", err)
		}
		return item
	}
	summary := func() StatsSummaryResponse {
		t.Helper()
		rec := do("GET", "/api/stats/summary", "", authHeader)
		if rec.Code != http.StatusOK {
			t.Fatalf("failed to get stats summary: %d %s", rec.Code, rec.Body.String())
		}
		var stats StatsSummaryResponse
		if err := json.NewDecoder(rec.Body).Decode(&stats); err != nil {
			t.Fatalf("failed to decode stats summary: %v", err)
		}
		return stats
	}
	refundPath := func(id int64) string {
		return "/api/transactions/" + strconv.FormatInt(id, 10) + "/refund"
	}

	// 1. 支出退款：资产余额、当月支出与分布同步回落
	expense := create(map[string]any{
		"type": "expense", "amount": -100.0, "description": "退货商品",
		"payment_method_id": 1, "category_id": 1, "tag_id": 1,
		"transacted_at": now.Format(time.RFC3339),
	})
	if expense.RefundedAt != nil {
		t.Errorf("expected new transaction to carry no refunded_at, got %q", *expense.RefundedAt)
	}

	before := summary()
	if before.MonthExpense != 100.0 {
		t.Fatalf("expected month_expense 100 before refund, got %v", before.MonthExpense)
	}
	if before.AssetSummary.TotalAssets != -100.0 {
		t.Fatalf("expected total_assets -100 before refund, got %v", before.AssetSummary.TotalAssets)
	}
	if len(before.CategoryDistribution) != 1 || len(before.PaymentDistribution) != 1 {
		t.Fatalf("expected one category and one payment channel before refund, got %d / %d",
			len(before.CategoryDistribution), len(before.PaymentDistribution))
	}

	rec := do("POST", refundPath(expense.ID), "", authHeader)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for refund, got %d %s", rec.Code, rec.Body.String())
	}
	refunded := decodeTx(rec)
	if refunded.RefundedAt == nil || *refunded.RefundedAt == "" {
		t.Fatalf("expected refunded_at to be set, got %v", refunded.RefundedAt)
	}
	firstRefundAt := *refunded.RefundedAt

	// 1.1 已退款账单仍留在流水窗口内
	listRec := do("GET", "/api/transactions", "", authHeader)
	if listRec.Code != http.StatusOK {
		t.Fatalf("expected 200 for list transactions, got %d", listRec.Code)
	}
	var list []Transaction
	if err := json.NewDecoder(listRec.Body).Decode(&list); err != nil {
		t.Fatalf("failed to decode transactions: %v", err)
	}
	if len(list) != 1 || list[0].ID != expense.ID {
		t.Fatalf("expected refunded transaction to stay in list, got %+v", list)
	}
	if list[0].RefundedAt == nil {
		t.Errorf("expected list row to carry refunded_at")
	}

	// 1.2 全部金额聚合回落
	after := summary()
	if after.MonthExpense != 0 {
		t.Errorf("expected month_expense 0 after refund, got %v", after.MonthExpense)
	}
	if after.AssetSummary.TotalAssets != 0 {
		t.Errorf("expected total_assets 0 after refund, got %v", after.AssetSummary.TotalAssets)
	}
	if len(after.CategoryDistribution) != 0 || len(after.PaymentDistribution) != 0 {
		t.Errorf("expected empty distributions after refund, got %d / %d",
			len(after.CategoryDistribution), len(after.PaymentDistribution))
	}
	lastTrend := after.MonthlyTrends[len(after.MonthlyTrends)-1]
	if lastTrend.Month != now.Format("2006-01") || lastTrend.Expense != 0 {
		t.Errorf("expected current month trend expense 0 after refund, got %+v", after.MonthlyTrends)
	}

	// 1.3 重复退款幂等
	rec = do("POST", refundPath(expense.ID), "", authHeader)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for repeated refund, got %d", rec.Code)
	}
	if got := decodeTx(rec).RefundedAt; got == nil || *got != firstRefundAt {
		t.Errorf("expected repeated refund to keep %q, got %v", firstRefundAt, got)
	}

	// 1.4 编辑已退款账单不清除退款状态
	editRaw, _ := json.Marshal(map[string]any{
		"type": "expense", "amount": -80.0, "description": "退货商品改价",
		"payment_method_id": 1, "category_id": 1, "tag_id": 1,
		"transacted_at": now.Format(time.RFC3339),
	})
	rec = do("PUT", "/api/transactions/"+strconv.FormatInt(expense.ID, 10), string(editRaw), authHeader)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for editing refunded transaction, got %d %s", rec.Code, rec.Body.String())
	}
	edited := decodeTx(rec)
	if edited.RefundedAt == nil || *edited.RefundedAt != firstRefundAt {
		t.Errorf("expected edit to keep refunded_at %q, got %v", firstRefundAt, edited.RefundedAt)
	}
	if got := summary().MonthExpense; got != 0 {
		t.Errorf("expected month_expense 0 for edited refunded transaction, got %v", got)
	}

	// 1.5 撤销退款恢复账务
	rec = do("DELETE", refundPath(expense.ID), "", authHeader)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for cancel refund, got %d %s", rec.Code, rec.Body.String())
	}
	if restored := decodeTx(rec); restored.RefundedAt != nil {
		t.Errorf("expected refunded_at cleared, got %q", *restored.RefundedAt)
	}
	restored := summary()
	if restored.MonthExpense != 80.0 {
		t.Errorf("expected month_expense 80 after cancel refund, got %v", restored.MonthExpense)
	}
	if restored.AssetSummary.TotalAssets != -80.0 {
		t.Errorf("expected total_assets -80 after cancel refund, got %v", restored.AssetSummary.TotalAssets)
	}

	// 2. 收入退款对称成立
	income := create(map[string]any{
		"type": "income", "amount": 8000.0, "description": "八月工资",
		"payment_method_id": 3, "category_id": 5, "tag_id": 14,
		"transacted_at": now.Format(time.RFC3339),
	})
	if got := summary().MonthIncome; got != 8000.0 {
		t.Fatalf("expected month_income 8000 before refund, got %v", got)
	}
	rec = do("POST", refundPath(income.ID), "", authHeader)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for income refund, got %d %s", rec.Code, rec.Body.String())
	}
	incomeRefunded := summary()
	if incomeRefunded.MonthIncome != 0 {
		t.Errorf("expected month_income 0 after refund, got %v", incomeRefunded.MonthIncome)
	}
	if len(incomeRefunded.IncomeCategoryDistribution) != 0 || len(incomeRefunded.IncomePaymentDistribution) != 0 {
		t.Errorf("expected empty income distributions after refund, got %d / %d",
			len(incomeRefunded.IncomeCategoryDistribution), len(incomeRefunded.IncomePaymentDistribution))
	}
	rec = do("DELETE", refundPath(income.ID), "", authHeader)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for cancel income refund, got %d", rec.Code)
	}
	if got := summary().MonthIncome; got != 8000.0 {
		t.Errorf("expected month_income 8000 after cancel refund, got %v", got)
	}

	// 3. 可退款范围：转账与还款拒绝
	transfer := create(map[string]any{
		"type": "transfer", "amount": 100.0, "description": "账户互转",
		"payment_method_id": 1, "source_payment_method_id": 2,
		"transacted_at": now.Format(time.RFC3339),
	})
	repayment := create(map[string]any{
		"type": "repayment", "amount": 50.0, "description": "信用卡还款",
		"payment_method_id": 5, "source_payment_method_id": 1,
		"transacted_at": now.Format(time.RFC3339),
	})
	for _, tc := range []struct {
		name string
		id   int64
	}{
		{"transfer", transfer.ID},
		{"repayment", repayment.ID},
	} {
		for _, method := range []string{"POST", "DELETE"} {
			rec = do(method, refundPath(tc.id), "", authHeader)
			if rec.Code != http.StatusBadRequest {
				t.Errorf("expected 400 for %s %s refund, got %d", method, tc.name, rec.Code)
			}
		}
	}

	// 4. 边界与鉴权
	if rec = do("POST", refundPath(999999), "", authHeader); rec.Code != http.StatusNotFound {
		t.Errorf("expected 404 for missing transaction refund, got %d", rec.Code)
	}
	if rec = do("DELETE", refundPath(999999), "", authHeader); rec.Code != http.StatusNotFound {
		t.Errorf("expected 404 for missing transaction cancel refund, got %d", rec.Code)
	}
	if rec = do("POST", "/api/transactions/abc/refund", "", authHeader); rec.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for non-numeric id, got %d", rec.Code)
	}
	if rec = do("POST", refundPath(expense.ID), "", ""); rec.Code != http.StatusUnauthorized {
		t.Errorf("expected 401 without token, got %d", rec.Code)
	}
	if rec = do("DELETE", refundPath(expense.ID), "", ""); rec.Code != http.StatusUnauthorized {
		t.Errorf("expected 401 without token for cancel refund, got %d", rec.Code)
	}
}
