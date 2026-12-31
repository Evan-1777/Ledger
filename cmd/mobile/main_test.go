package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/apptest"

	"ledger/internal/mobileengine"
)

func TestMain(m *testing.M) {
	os.Exit(apptest.Run(m))
}

func TestMobileBridgeHeadless(t *testing.T) {
	apptest.Reset()

	eng, err := initMobileEngine(t.TempDir())
	if err != nil {
		t.Fatalf("initMobileEngine: %v", err)
	}
	defer eng.Close()

	bridge := &MobileBridge{}
	bridge.setEngine(eng)

	st, err := bridge.GetStatus()
	if err != nil {
		t.Fatalf("GetStatus: %v", err)
	}
	if st.Platform != "mygo-android" || st.Connected {
		t.Fatalf("unexpected initial status: %+v", st)
	}

	settings, err := bridge.UpdateSettings(mobileengine.MobileSettings{
		AutoSync:            true,
		SyncIntervalMinutes: 30,
		WifiOnlySync:        true,
		SyncOnResume:        false,
		HapticsEnabled:      false,
		DefaultEntryType:    "transfer",
		CompactDensity:      true,
		ShowSyncBadge:       true,
	})
	if err != nil {
		t.Fatalf("UpdateSettings: %v", err)
	}
	if settings.SyncIntervalMinutes != 30 || settings.DefaultEntryType != "transfer" || !settings.CompactDensity {
		t.Fatalf("settings mismatch: %+v", settings)
	}

	// Verify haptics & system bars do not panic in headless apptest mode (with and without window)
	bridge.ImpactLight()
	bridge.ImpactSelection()
	bridge.ImpactSuccess()
	bridge.ImpactError()
	if backup, err := bridge.ExportLocalBackup(); err != nil || len(backup) == 0 {
		t.Fatalf("ExportLocalBackup failed: err=%v len=%d", err, len(backup))
	}
	if err := bridge.ShareExport("invalid"); err == nil {
		t.Fatalf("expected ShareExport with invalid kind to return error")
	}
	bridge.SetStatusBar("dark", "none")
	bridge.SetStatusBar("light", "top")
	bridge.SetStatusBar("light", "both")
	bridge.SetStatusBar("system", "")

	win := mygo.NewWindow(mygo.WindowOptions{
		Title:           "Ledger",
		URL:             "/",
		BackgroundColor: "light-dark(#ffffff, #1f1f1f)",
	})
	defer win.Close()
	bridge.setWindow(win)
	bridge.SetStatusBar("dark", "none")
	bridge.SetStatusBar("light", "top")
	bridge.SetStatusBar("light", "both")
	bridge.SetStatusBar("system", "")

	// Verify local HTTPHandler responds to /api/health, /api/auth/check, and /api/mobile/status
	h := eng.HTTPHandler()
	for _, path := range []string{"/api/health", "/api/auth/check", "/api/mobile/status", "/"} {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s expected 200, got %d (%s)", path, rec.Code, rec.Body.String())
		}
	}

	// Verify SyncNow without server returns clear error
	if _, err := bridge.SyncNow(context.Background(), false); err == nil {
		t.Fatalf("expected SyncNow without server to return error")
	}
}
