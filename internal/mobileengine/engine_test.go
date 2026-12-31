package mobileengine

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	"ledger/internal/db"
	"ledger/internal/server"
)

func TestOfflineWritePushAndBidirectionalSync(t *testing.T) {
	// 1. Start mock VPS server with its own SQLite DB
	vpsDBPath := filepath.Join(t.TempDir(), "vps.db")
	vpsDB, err := db.InitDB(vpsDBPath)
	if err != nil {
		t.Fatalf("vps InitDB: %v", err)
	}
	defer vpsDB.Close()

	vpsSrv := server.New(vpsDB, nil, "vps-pass", "vps-secret")
	vpsHTTP := httptest.NewServer(vpsSrv)
	defer vpsHTTP.Close()

	// Seed a remote-only transaction on VPS (as if created from Web UI)
	loginPayload := bytes.NewBufferString(`{"password":"vps-pass"}`)
	loginResp, err := http.Post(vpsHTTP.URL+"/api/auth/login", "application/json", loginPayload)
	if err != nil {
		t.Fatalf("vps login: %v", err)
	}
	var loginData struct {
		Token string `json:"token"`
	}
	_ = json.NewDecoder(loginResp.Body).Decode(&loginData)
	loginResp.Body.Close()

	webTxReq, _ := http.NewRequest(http.MethodPost, vpsHTTP.URL+"/api/transactions", bytes.NewBufferString(
		`{"amount":88.0,"description":"网页端午餐","payment_method_id":1,"category_id":1,"tag_id":1,"transacted_at":"2026-12-29T04:00:00Z","type":"expense"}`,
	))
	webTxReq.Header.Set("Authorization", "Bearer "+loginData.Token)
	webTxReq.Header.Set("Content-Type", "application/json")
	webTxResp, err := http.DefaultClient.Do(webTxReq)
	if err != nil || webTxResp.StatusCode != http.StatusCreated {
		t.Fatalf("seed vps tx failed: err=%v resp=%v", err, webTxResp)
	}
	webTxResp.Body.Close()

	// 2. Start local Android mobileengine (offline first, not connected to VPS yet)
	mobileDBPath := filepath.Join(t.TempDir(), "mobile.db")
	eng, err := New(Options{
		DBPath:     mobileDBPath,
		AppVersion: "1.1.0beta1",
		Secrets:    NewMemorySecretStore(),
	})
	if err != nil {
		t.Fatalf("mobileengine.New: %v", err)
	}
	defer eng.Close()

	handler := eng.HTTPHandler()

	// 3. Record an offline transaction directly against local SQLite
	offReq := httptest.NewRequest(http.MethodPost, "/api/transactions", bytes.NewBufferString(
		`{"amount":25.5,"description":"地铁离线记账","payment_method_id":1,"category_id":1,"tag_id":1,"transacted_at":"2026-12-29T08:30:00Z","type":"expense"}`,
	))
	offReq.Header.Set("Content-Type", "application/json")
	offRec := httptest.NewRecorder()
	handler.ServeHTTP(offRec, offReq)
	if offRec.Code != http.StatusCreated {
		t.Fatalf("offline create tx failed (%d): %s", offRec.Code, offRec.Body.String())
	}

	st := eng.GetSyncStatus()
	if st.PendingOps != 1 || st.TransactionRows != 1 {
		t.Fatalf("expected 1 pending op and 1 local tx, got %+v", st)
	}

	// 4. Connect to VPS -> pushes offline tx AND pulls VPS snapshot containing both transactions!
	st, err = eng.ConnectServer(context.Background(), vpsHTTP.URL, "vps-pass")
	if err != nil {
		t.Fatalf("ConnectServer: %v", err)
	}
	if !st.Connected || st.Syncing || st.PendingOps != 0 || st.FailedOps != 0 {
		t.Fatalf("expected connected, syncing=false, 0 pending ops, got %+v", st)
	}
	if st.TransactionRows != 2 {
		t.Fatalf("expected 2 merged transactions after sync, got %d", st.TransactionRows)
	}

	// 5. Verify local GET /api/transactions returns both items
	listReq := httptest.NewRequest(http.MethodGet, "/api/transactions?all=1", nil)
	listRec := httptest.NewRecorder()
	handler.ServeHTTP(listRec, listReq)
	if listRec.Code != http.StatusOK {
		t.Fatalf("local list status = %d", listRec.Code)
	}
	var items []struct {
		Description string `json:"description"`
	}
	_ = json.Unmarshal(listRec.Body.Bytes(), &items)
	if len(items) != 2 {
		t.Fatalf("expected 2 transactions locally, got %+v", items)
	}

	// 6. Test Wi-Fi only guard on auto sync when network is metered + connection ping + local backup export
	pingRes, err := eng.TestServerConnection(context.Background(), vpsHTTP.URL)
	if err != nil || !pingRes.OK || pingRes.DBStatus != "connected" {
		t.Fatalf("TestServerConnection failed: %+v, err=%v", pingRes, err)
	}
	backupBytes, err := eng.ExportLocalBackupJSON()
	if err != nil || len(backupBytes) < 100 {
		t.Fatalf("ExportLocalBackupJSON failed: len=%d err=%v", len(backupBytes), err)
	}

	updated, err := eng.UpdateSettings(MobileSettings{
		AutoSync:               true,
		SyncIntervalMinutes:    30,
		WifiOnlySync:           true,
		SyncOnLaunch:           true,
		SyncOnResume:           true,
		HapticsEnabled:         false,
		DefaultEntryType:       "income",
		DefaultPaymentMethodID: 2,
		CompactDensity:         true,
		ShowSyncBadge:          true,
	})
	if err != nil || updated.DefaultEntryType != "income" || updated.DefaultPaymentMethodID != 2 || !updated.WifiOnlySync || !updated.CompactDensity {
		t.Fatalf("UpdateSettings mismatch: %+v, err=%v", updated, err)
	}

	eng.SetNetworkState(NetworkState{Online: true, Metered: true})
	if _, err := eng.SyncNow(context.Background(), false, false, "interval"); err != nil {
		t.Fatalf("auto sync skip should not return error: %v", err)
	}
	logs, err := eng.GetSyncLogs(10)
	if err != nil || len(logs) == 0 || logs[0].Status != "skipped" {
		t.Fatalf("expected skipped log on metered wifi-only sync, got %+v", logs)
	}

	// 7. Disconnect preserves local SQLite data
	if err := eng.DisconnectServer(); err != nil {
		t.Fatalf("DisconnectServer: %v", err)
	}
	st = eng.GetSyncStatus()
	if st.Connected || st.TransactionRows != 2 {
		t.Fatalf("expected disconnected with 2 local rows preserved, got %+v", st)
	}
}

func TestValidateServerURLPolicy(t *testing.T) {
	if u, lan, err := ValidateServerURL("192.168.1.10:8080/"); err != nil || !lan || u != "http://192.168.1.10:8080" {
		t.Fatalf("LAN URL mismatch: u=%q lan=%v err=%v", u, lan, err)
	}
	if u, lan, err := ValidateServerURL("http://[::ffff:127.0.0.1]:8080/"); err != nil || !lan || u != "http://[::ffff:127.0.0.1]:8080" {
		t.Fatalf("IPv4-mapped IPv6 loopback mismatch: u=%q lan=%v err=%v", u, lan, err)
	}
	if _, _, err := ValidateServerURL("http://ledger.example.com"); err == nil {
		t.Fatalf("expected public HTTP URL to be rejected")
	}
	if u, lan, err := ValidateServerURL("ledger.example.com"); err != nil || lan || u != "https://ledger.example.com" {
		t.Fatalf("public default HTTPS mismatch: u=%q lan=%v err=%v", u, lan, err)
	}
}

func TestEnqueueOutboxMonotonicSeq(t *testing.T) {
	eng, err := New(Options{
		DBPath:  filepath.Join(t.TempDir(), "seq.db"),
		Secrets: NewMemorySecretStore(),
	})
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	defer eng.Close()

	for i := 0; i < 3; i++ {
		if err := eng.enqueueOutbox(http.MethodPost, "/api/transactions", []byte(`{}`), int64(i+1)); err != nil {
			t.Fatalf("enqueueOutbox %d: %v", i, err)
		}
	}
	items, err := eng.GetOutbox()
	if err != nil || len(items) != 3 {
		t.Fatalf("expected 3 outbox items, got %d err=%v", len(items), err)
	}
	if items[0].Seq != 1 || items[1].Seq != 2 || items[2].Seq != 3 {
		t.Fatalf("expected monotonic seq 1,2,3 got %d,%d,%d", items[0].Seq, items[1].Seq, items[2].Seq)
	}
}

func TestShouldQueueMutation(t *testing.T) {
	if !shouldQueueMutation(http.MethodPost, "/api/transactions") {
		t.Fatalf("expected POST /api/transactions to queue")
	}
	if !shouldQueueMutation(http.MethodPut, "/api/budgets") {
		t.Fatalf("expected PUT /api/budgets to queue")
	}
	if shouldQueueMutation(http.MethodPost, "/api/import/transactions.csv?dry_run=1") {
		t.Fatalf("expected CSV dry_run preview not to queue into outbox")
	}
	if shouldQueueMutation(http.MethodPost, "/api/import/transactions.csv") {
		t.Fatalf("expected CSV bulk import not to queue into outbox")
	}
	if shouldQueueMutation(http.MethodPost, "/api/exchange-rate/sync") {
		t.Fatalf("expected exchange rate sync not to queue into outbox")
	}
	if shouldQueueMutation(http.MethodPost, "/api/./exchange-rate//sync/") {
		t.Fatalf("expected dot-segment exchange rate sync not to queue into outbox")
	}
	if shouldQueueMutation(http.MethodPost, "/api/mobile/sync") {
		t.Fatalf("expected /api/mobile/* not to queue")
	}
	if shouldQueueMutation(http.MethodGet, "/api/transactions") {
		t.Fatalf("expected GET not to queue")
	}
}

func TestSyncNowPreservesFailedOutboxAndChunksPush(t *testing.T) {
	var pushSizes []int
	snapshotCalls := 0
	mockVPS := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/sync/push":
			var req server.SyncPushRequest
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			pushSizes = append(pushSizes, len(req.Ops))
			results := make([]server.SyncOpResult, len(req.Ops))
			for i, op := range req.Ops {
				results[i] = server.SyncOpResult{OpID: op.OpID, Status: "applied", StatusCode: 200}
			}
			_ = json.NewEncoder(w).Encode(server.SyncPushResponse{Revision: 9, Results: results})
		case "/api/sync/state":
			_ = json.NewEncoder(w).Encode(server.SyncStateResponse{Revision: 99})
		case "/api/sync/snapshot":
			snapshotCalls++
			http.Error(w, "snapshot should not be pulled when failed ops remain", http.StatusInternalServerError)
		default:
			http.NotFound(w, r)
		}
	}))
	defer mockVPS.Close()

	eng, err := New(Options{
		DBPath:  filepath.Join(t.TempDir(), "chunk.db"),
		Secrets: NewMemorySecretStore(),
	})
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	defer eng.Close()

	if err := eng.setSecret("server_url", mockVPS.URL); err != nil {
		t.Fatalf("set server_url: %v", err)
	}
	if err := eng.setSecret("server_token", "tok"); err != nil {
		t.Fatalf("set server_token: %v", err)
	}

	// Insert 1 failed op and 505 pending ops to test chunking and snapshot-overwrite protection.
	if _, err := eng.db.Exec(
		"INSERT INTO mobile_sync_outbox (op_id, seq, method, path, body, local_id, status, last_error, created_at, updated_at) VALUES ('failed-1', 0, 'POST', '/api/transactions', '{}', 0, 'failed', 'bad', '2026-12-30T00:00:00Z', '2026-12-30T00:00:00Z')",
	); err != nil {
		t.Fatalf("insert failed op: %v", err)
	}
	tx, err := eng.db.Begin()
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	for i := 1; i <= 505; i++ {
		if _, err := tx.Exec(
			"INSERT INTO mobile_sync_outbox (op_id, seq, method, path, body, local_id, status, last_error, created_at, updated_at) VALUES (?, ?, 'POST', '/api/transactions', '{}', 0, 'pending', '', '2026-12-30T00:00:00Z', '2026-12-30T00:00:00Z')",
			"p-"+string(rune('0'+(i/100)%10))+string(rune('0'+(i/10)%10))+string(rune('0'+i%10)), i,
		); err != nil {
			t.Fatalf("insert pending op %d: %v", i, err)
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("commit: %v", err)
	}

	if _, err := eng.SyncNow(context.Background(), true, true, "manual"); err != nil {
		t.Fatalf("SyncNow failed: %v", err)
	}
	if len(pushSizes) != 2 || pushSizes[0] != 500 || pushSizes[1] != 5 {
		t.Fatalf("expected push chunks [500, 5], got %v", pushSizes)
	}
	if snapshotCalls != 0 {
		t.Fatalf("expected 0 snapshot pulls while failed op remains, got %d", snapshotCalls)
	}
	items, err := eng.GetOutbox()
	if err != nil || len(items) != 1 || items[0].OpID != "failed-1" || items[0].Status != "failed" {
		t.Fatalf("expected only failed-1 preserved, got %+v err=%v", items, err)
	}
}

func TestTokenRefreshLegacyFallbackExpirySuppressionAndSnapshotRedaction(t *testing.T) {
	var refreshCalls atomic.Int32
	var stateCalls atomic.Int32
	var return404 atomic.Bool
	var return401 atomic.Bool
	var lastAuth atomic.Value
	lastAuth.Store("")

	newExp := time.Now().Add(30 * 24 * time.Hour).Unix()
	refreshedToken := fmt.Sprintf("%d.refreshed-sig", newExp)
	expiringToken := fmt.Sprintf("%d.old-sig", time.Now().Add(2*24*time.Hour).Unix())

	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/auth/refresh", func(w http.ResponseWriter, r *http.Request) {
		refreshCalls.Add(1)
		if return404.Load() {
			http.NotFound(w, r)
			return
		}
		if return401.Load() {
			http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"token": refreshedToken, "expires_at": newExp})
	})
	mux.HandleFunc("POST /api/auth/login", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"token": refreshedToken, "expires_at": newExp})
	})
	mux.HandleFunc("POST /api/sync/push", func(w http.ResponseWriter, r *http.Request) {
		lastAuth.Store(r.Header.Get("Authorization"))
		if return401.Load() {
			http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
			return
		}
		var req server.SyncPushRequest
		_ = json.NewDecoder(r.Body).Decode(&req)
		results := make([]server.SyncOpResult, 0, len(req.Ops))
		for _, op := range req.Ops {
			results = append(results, server.SyncOpResult{OpID: op.OpID, Status: "applied", StatusCode: http.StatusCreated})
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(server.SyncPushResponse{Revision: 2, Results: results})
	})
	mux.HandleFunc("GET /api/sync/state", func(w http.ResponseWriter, r *http.Request) {
		stateCalls.Add(1)
		lastAuth.Store(r.Header.Get("Authorization"))
		if return401.Load() {
			http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(server.SyncStateResponse{Revision: 2})
	})
	mux.HandleFunc("GET /api/sync/snapshot", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(server.SyncSnapshot{
			Revision: 2,
			SystemMeta: map[string]string{
				"auth_token_secret": "must-never-persist",
				"sync_revision":     "2",
			},
		})
	})
	mockVPS := httptest.NewServer(mux)
	defer mockVPS.Close()

	dbPath := filepath.Join(t.TempDir(), "mobile_refresh.db")
	secrets := NewMemorySecretStore()
	eng, err := New(Options{DBPath: dbPath, Secrets: secrets})
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	_ = eng.setSecret("server_url", mockVPS.URL)
	_ = eng.setSecret("server_token", expiringToken)

	// 1. Expiring token triggers silent refresh and persists new token; snapshot ignores auth_*.
	if _, err := eng.SyncNow(context.Background(), true, false, "interval"); err != nil {
		t.Fatalf("SyncNow refresh failed: %v", err)
	}
	if refreshCalls.Load() != 1 {
		t.Fatalf("expected 1 refresh call, got %d", refreshCalls.Load())
	}
	if got, _ := eng.getSecret("server_token"); got != refreshedToken {
		t.Fatalf("expected refreshed token persisted, got %q", got)
	}
	if gotAuth, _ := lastAuth.Load().(string); gotAuth != "Bearer "+refreshedToken {
		t.Fatalf("expected sync to use refreshed token, got %q", gotAuth)
	}
	var leaked int
	_ = eng.db.QueryRow("SELECT COUNT(*) FROM system_meta WHERE key LIKE 'auth_%'").Scan(&leaked)
	if leaked != 0 {
		t.Fatalf("expected no auth_* keys in local system_meta, got %d", leaked)
	}

	// 2. Legacy server returning 404 on refresh degrades silently without failing sync.
	return404.Store(true)
	_ = eng.setSecret("server_token", expiringToken)
	if _, err := eng.SyncNow(context.Background(), false, true, "manual"); err != nil {
		t.Fatalf("legacy 404 refresh should not fail sync: %v", err)
	}
	if got, _ := eng.getSecret("server_token"); got != expiringToken {
		t.Fatalf("expected original token kept on 404 fallback, got %q", got)
	}

	// 3. 401 marks session_expired persistently and suppresses background sync retries.
	return404.Store(false)
	return401.Store(true)
	_ = eng.setSecret("server_token", strconv.FormatInt(time.Now().Add(20*24*time.Hour).Unix(), 10)+".valid-window")
	if _, err := eng.SyncNow(context.Background(), false, true, "manual"); err == nil {
		t.Fatalf("expected error on 401")
	}
	if !eng.GetSyncStatus().SessionExpired {
		t.Fatalf("expected SessionExpired=true after 401")
	}
	_ = eng.Close()

	eng2, err := New(Options{DBPath: dbPath, Secrets: secrets})
	if err != nil {
		t.Fatalf("reopen New: %v", err)
	}
	defer eng2.Close()
	if !eng2.GetSyncStatus().SessionExpired {
		t.Fatalf("expected SessionExpired persisted across restart")
	}

	callsBefore := stateCalls.Load()
	if _, err := eng2.SyncNow(context.Background(), false, false, "interval"); err != nil {
		t.Fatalf("suppressed background sync should return nil error, got %v", err)
	}
	if stateCalls.Load() != callsBefore {
		t.Fatalf("expected background sync suppressed when session expired")
	}

	// 4. Re-authenticating via ConnectServer directly (without DisconnectServer) clears expiry and flushes outbox.
	return401.Store(false)
	if _, err := eng2.db.Exec(
		"INSERT INTO mobile_sync_outbox (op_id, seq, method, path, body, local_id, status, last_error, created_at, updated_at) VALUES ('queued-1', 1, 'POST', '/api/transactions', '{}', 0, 'pending', '', '2026-12-31T00:00:00Z', '2026-12-31T00:00:00Z')",
	); err != nil {
		t.Fatalf("seed outbox: %v", err)
	}
	st, err := eng2.ConnectServer(context.Background(), mockVPS.URL, "admin-pass")
	if err != nil {
		t.Fatalf("ConnectServer recovery failed: %v", err)
	}
	if st.SessionExpired || st.PendingOps != 0 || !st.Connected {
		t.Fatalf("expected recovered status without pending ops, got %+v", st)
	}
}
