package mobileengine

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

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
	if _, _, err := ValidateServerURL("http://ledger.example.com"); err == nil {
		t.Fatalf("expected public HTTP URL to be rejected")
	}
	if u, lan, err := ValidateServerURL("ledger.example.com"); err != nil || lan || u != "https://ledger.example.com" {
		t.Fatalf("public default HTTPS mismatch: u=%q lan=%v err=%v", u, lan, err)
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
	if shouldQueueMutation(http.MethodPost, "/api/mobile/sync") {
		t.Fatalf("expected /api/mobile/* not to queue")
	}
	if shouldQueueMutation(http.MethodGet, "/api/transactions") {
		t.Fatalf("expected GET not to queue")
	}
}
