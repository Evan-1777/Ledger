package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"ledger/internal/db"
)

func TestSyncStateSnapshotAndIdempotentPush(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "sync_test.db")
	database, err := db.InitDB(dbPath)
	if err != nil {
		t.Fatalf("InitDB: %v", err)
	}
	defer database.Close()

	srv := New(database, nil, "secret", "token-secret")
	token := createToken("token-secret", 4102444800)

	doReq := func(method, path string, body any) *httptest.ResponseRecorder {
		var rdr *bytes.Reader
		if body != nil {
			b, _ := json.Marshal(body)
			rdr = bytes.NewReader(b)
		} else {
			rdr = bytes.NewReader(nil)
		}
		req := httptest.NewRequest(method, path, rdr)
		req.Header.Set("Authorization", "Bearer "+token)
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		return rec
	}

	// 1. Initial sync state
	rec := doReq(http.MethodGet, "/api/sync/state", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("sync state status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var st SyncStateResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &st); err != nil {
		t.Fatalf("decode sync state: %v", err)
	}
	if st.Revision != 1 {
		t.Fatalf("expected initial revision 1, got %d", st.Revision)
	}
	if st.Counts["categories"] == 0 || st.Counts["payment_methods"] == 0 {
		t.Fatalf("expected seeded counts, got %+v", st.Counts)
	}

	// 2. Push chained offline ops: create category (local_id=9001), create tag (local_id=9002), create transaction referencing both
	pushBody := SyncPushRequest{
		Ops: []SyncOp{
			{
				OpID:    "op-cat-1",
				Method:  http.MethodPost,
				Path:    "/api/categories",
				Body:    json.RawMessage(`{"name":"离线测试分类","type":"expense"}`),
				LocalID: 9001,
			},
			{
				OpID:    "op-tag-1",
				Method:  http.MethodPost,
				Path:    "/api/tags",
				Body:    json.RawMessage(`{"category_id":9001,"name":"离线标签"}`),
				LocalID: 9002,
			},
			{
				OpID:   "op-tx-1",
				Method: http.MethodPost,
				Path:   "/api/transactions",
				Body:   json.RawMessage(`{"amount":38.5,"description":"离线咖啡","payment_method_id":1,"category_id":9001,"tag_id":9002,"transacted_at":"2026-12-29T09:00:00Z","type":"expense"}`),
			},
			{
				OpID:   "op-bad-1",
				Method: http.MethodDelete,
				Path:   "/api/transactions/999999",
			},
		},
	}

	rec = doReq(http.MethodPost, "/api/sync/push", pushBody)
	if rec.Code != http.StatusOK {
		t.Fatalf("sync push status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var pushResp SyncPushResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &pushResp); err != nil {
		t.Fatalf("decode push response: %v", err)
	}
	if len(pushResp.Results) != 4 {
		t.Fatalf("expected 4 results, got %d", len(pushResp.Results))
	}
	for i := 0; i < 3; i++ {
		if pushResp.Results[i].Status != "applied" {
			t.Fatalf("op %d expected applied, got %+v", i, pushResp.Results[i])
		}
	}
	if pushResp.Results[3].Status != "failed" || pushResp.Results[3].StatusCode != http.StatusNotFound {
		t.Fatalf("op 3 expected failed 404, got %+v", pushResp.Results[3])
	}
	if pushResp.Revision <= st.Revision {
		t.Fatalf("expected revision to increment, before=%d after=%d", st.Revision, pushResp.Revision)
	}

	// 3. Re-push same op_id must be idempotent (duplicate) and NOT duplicate transactions
	rec = doReq(http.MethodPost, "/api/sync/push", SyncPushRequest{
		Ops: pushBody.Ops[:3],
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("re-push status = %d", rec.Code)
	}
	var dupResp SyncPushResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &dupResp)
	for i, res := range dupResp.Results {
		if res.Status != "duplicate" {
			t.Fatalf("re-push op %d expected duplicate, got %+v", i, res)
		}
	}

	// 4. Snapshot contains exactly 1 transaction
	rec = doReq(http.MethodGet, "/api/sync/snapshot", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("snapshot status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var snap SyncSnapshot
	if err := json.Unmarshal(rec.Body.Bytes(), &snap); err != nil {
		t.Fatalf("decode snapshot: %v", err)
	}
	if len(snap.Transactions) != 1 || snap.Transactions[0].Description != "离线咖啡" {
		t.Fatalf("unexpected snapshot transactions: %+v", snap.Transactions)
	}
}

func TestAuthSecretPersistenceRefreshAndSnapshotRedaction(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "auth_persist.db")
	database, err := db.InitDB(dbPath)
	if err != nil {
		t.Fatalf("InitDB: %v", err)
	}

	secret1, err := db.EnsureAuthTokenSecret(database)
	if err != nil {
		t.Fatalf("EnsureAuthTokenSecret #1: %v", err)
	}
	if len(secret1) != 64 {
		t.Fatalf("expected 64-char hex secret, got len=%d", len(secret1))
	}

	srv1 := New(database, nil, "admin-pass", secret1)
	loginReq := httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader(`{"password":"admin-pass"}`))
	loginRec := httptest.NewRecorder()
	srv1.ServeHTTP(loginRec, loginReq)
	if loginRec.Code != http.StatusOK {
		t.Fatalf("login status = %d, body = %s", loginRec.Code, loginRec.Body.String())
	}
	var loginResp LoginResponse
	if err := json.Unmarshal(loginRec.Body.Bytes(), &loginResp); err != nil {
		t.Fatalf("decode login response: %v", err)
	}

	// Simulate restart with the same SQLite database.
	if err := database.Close(); err != nil {
		t.Fatalf("close db: %v", err)
	}
	database2, err := db.InitDB(dbPath)
	if err != nil {
		t.Fatalf("reopen InitDB: %v", err)
	}
	defer database2.Close()

	secret2, err := db.EnsureAuthTokenSecret(database2)
	if err != nil {
		t.Fatalf("EnsureAuthTokenSecret #2: %v", err)
	}
	if secret2 != secret1 {
		t.Fatalf("expected persisted secret %q, got %q", secret1, secret2)
	}

	srv2 := New(database2, nil, "admin-pass", secret2)

	// Old token must still work after restart.
	for _, path := range []string{"/api/auth/check", "/api/sync/state"} {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.Header.Set("Authorization", "Bearer "+loginResp.Token)
		rec := httptest.NewRecorder()
		srv2.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s after restart status = %d, body = %s", path, rec.Code, rec.Body.String())
		}
	}

	// Refresh with valid token returns 200 and a usable token.
	refreshReq := httptest.NewRequest(http.MethodPost, "/api/auth/refresh", nil)
	refreshReq.Header.Set("Authorization", "Bearer "+loginResp.Token)
	refreshRec := httptest.NewRecorder()
	srv2.ServeHTTP(refreshRec, refreshReq)
	if refreshRec.Code != http.StatusOK {
		t.Fatalf("refresh status = %d, body = %s", refreshRec.Code, refreshRec.Body.String())
	}
	var refreshResp LoginResponse
	if err := json.Unmarshal(refreshRec.Body.Bytes(), &refreshResp); err != nil {
		t.Fatalf("decode refresh response: %v", err)
	}
	if refreshResp.Token == "" || refreshResp.ExpiresAt <= time.Now().Unix() {
		t.Fatalf("unexpected refresh response: %+v", refreshResp)
	}

	checkRefreshed := httptest.NewRequest(http.MethodGet, "/api/auth/check", nil)
	checkRefreshed.Header.Set("Authorization", "Bearer "+refreshResp.Token)
	checkRec := httptest.NewRecorder()
	srv2.ServeHTTP(checkRec, checkRefreshed)
	if checkRec.Code != http.StatusOK {
		t.Fatalf("refreshed token check status = %d", checkRec.Code)
	}

	// Invalid refresh requests return 401.
	expiredToken := createToken(secret2, time.Now().Add(-time.Hour).Unix())
	for name, tok := range map[string]string{
		"missing":  "",
		"tampered": loginResp.Token + "x",
		"expired":  expiredToken,
	} {
		req := httptest.NewRequest(http.MethodPost, "/api/auth/refresh", nil)
		if tok != "" {
			req.Header.Set("Authorization", "Bearer "+tok)
		}
		rec := httptest.NewRecorder()
		srv2.ServeHTTP(rec, req)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("refresh (%s) expected 401, got %d", name, rec.Code)
		}
	}

	// Empty secret must never verify any token.
	forgedEmpty := createToken("", time.Now().Add(time.Hour).Unix())
	if verifyToken("", forgedEmpty) {
		t.Fatalf("verifyToken accepted token signed with empty secret")
	}

	// Snapshot must exclude auth_* keys from system_meta.
	if _, err := database2.Exec("INSERT OR REPLACE INTO system_meta (key, value) VALUES ('auth_extra_secret', 'should-not-leak')"); err != nil {
		t.Fatalf("insert auth_extra_secret: %v", err)
	}
	snap, err := srv2.BuildSyncSnapshot()
	if err != nil {
		t.Fatalf("BuildSyncSnapshot: %v", err)
	}
	for k := range snap.SystemMeta {
		if strings.HasPrefix(k, "auth_") {
			t.Fatalf("BuildSyncSnapshot leaked auth key %q", k)
		}
	}
}
