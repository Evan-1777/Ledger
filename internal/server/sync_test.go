package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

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
