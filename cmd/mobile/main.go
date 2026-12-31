package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/protocol"

	"ledger/internal/mobilebar"
	"ledger/internal/mobileengine"
	"ledger/internal/server"
	"ledger/web"
)

var (
	SyncChangedEvent    = mygo.NewEvent[mobileengine.SyncStatus]("mobile:sync-changed")
	AppResumeEvent      = mygo.NewEvent[string]("mobile:app-resume")
	NetworkChangedEvent = mygo.NewEvent[mobileengine.NetworkState]("mobile:network-changed")
)

type mygoSecretStore struct{}

func (mygoSecretStore) Get(key string) (string, error) {
	b, err := mygo.Secrets.Get(key)
	if err != nil {
		return "", err
	}
	return string(b), nil
}

func (mygoSecretStore) Set(key, value string) error {
	return mygo.Secrets.Set(key, []byte(value))
}

func (mygoSecretStore) Delete(key string) error {
	err := mygo.Secrets.Delete(key)
	if errors.Is(err, mygo.ErrSecretNotFound) {
		return nil
	}
	return err
}

// MobileBridge exposes typed Go methods to the React WebView via MyGo IPC.
type MobileBridge struct {
	mu  sync.RWMutex
	eng *mobileengine.Engine
	win *mygo.Window
}

func (b *MobileBridge) setEngine(eng *mobileengine.Engine) {
	b.mu.Lock()
	b.eng = eng
	b.mu.Unlock()
}

func (b *MobileBridge) setWindow(win *mygo.Window) {
	b.mu.Lock()
	b.win = win
	b.mu.Unlock()
}

func (b *MobileBridge) window() *mygo.Window {
	b.mu.RLock()
	win := b.win
	b.mu.RUnlock()
	return win
}

func (b *MobileBridge) engine() (*mobileengine.Engine, error) {
	b.mu.RLock()
	eng := b.eng
	b.mu.RUnlock()
	if eng == nil {
		return nil, errors.New("本地引擎尚未初始化")
	}
	return eng, nil
}

// GetStatus returns current local SQLite & VPS sync status.
func (b *MobileBridge) GetStatus() (mobileengine.SyncStatus, error) {
	eng, err := b.engine()
	if err != nil {
		return mobileengine.SyncStatus{}, err
	}
	return eng.GetSyncStatus(), nil
}

// GetSettings returns Android-specific client settings.
func (b *MobileBridge) GetSettings() (mobileengine.MobileSettings, error) {
	eng, err := b.engine()
	if err != nil {
		return mobileengine.DefaultMobileSettings(), err
	}
	return eng.GetSettings(), nil
}

// UpdateSettings persists Android-specific client settings.
func (b *MobileBridge) UpdateSettings(next mobileengine.MobileSettings) (mobileengine.MobileSettings, error) {
	eng, err := b.engine()
	if err != nil {
		return mobileengine.DefaultMobileSettings(), err
	}
	return eng.UpdateSettings(next)
}

// ConnectServer validates URL, authenticates against VPS, saves credentials in Android Keystore, and syncs.
func (b *MobileBridge) ConnectServer(ctx context.Context, serverURL, password string) (mobileengine.SyncStatus, error) {
	eng, err := b.engine()
	if err != nil {
		return mobileengine.SyncStatus{}, err
	}
	return eng.ConnectServer(ctx, serverURL, password)
}

// DisconnectServer removes VPS credentials while keeping local SQLite data intact.
func (b *MobileBridge) DisconnectServer() (mobileengine.SyncStatus, error) {
	eng, err := b.engine()
	if err != nil {
		return mobileengine.SyncStatus{}, err
	}
	if err := eng.DisconnectServer(); err != nil {
		return mobileengine.SyncStatus{}, err
	}
	return eng.GetSyncStatus(), nil
}

// SyncNow triggers a manual push/pull sync with the connected VPS.
func (b *MobileBridge) SyncNow(ctx context.Context, forcePull bool) (mobileengine.SyncStatus, error) {
	eng, err := b.engine()
	if err != nil {
		return mobileengine.SyncStatus{}, err
	}
	return eng.SyncNow(ctx, forcePull, true, "manual")
}

// GetOutbox returns queued and failed offline mutations.
func (b *MobileBridge) GetOutbox() ([]mobileengine.OutboxItem, error) {
	eng, err := b.engine()
	if err != nil {
		return nil, err
	}
	return eng.GetOutbox()
}

// RetryFailedOps resets failed offline items to pending and immediately retries sync.
func (b *MobileBridge) RetryFailedOps(ctx context.Context) (mobileengine.SyncStatus, error) {
	eng, err := b.engine()
	if err != nil {
		return mobileengine.SyncStatus{}, err
	}
	if err := eng.RetryFailedOps(); err != nil {
		return mobileengine.SyncStatus{}, err
	}
	return eng.SyncNow(ctx, false, true, "retry")
}

// DiscardOp removes a single queued or failed offline operation from the local outbox.
func (b *MobileBridge) DiscardOp(opID string) (mobileengine.SyncStatus, error) {
	eng, err := b.engine()
	if err != nil {
		return mobileengine.SyncStatus{}, err
	}
	if err := eng.DiscardOp(opID); err != nil {
		return mobileengine.SyncStatus{}, err
	}
	return eng.GetSyncStatus(), nil
}

// GetSyncLogs returns recent client sync attempts.
func (b *MobileBridge) GetSyncLogs() ([]mobileengine.SyncLogEntry, error) {
	eng, err := b.engine()
	if err != nil {
		return nil, err
	}
	return eng.GetSyncLogs(25)
}

// TestConnection checks VPS health endpoint reachability and latency.
func (b *MobileBridge) TestConnection(ctx context.Context, serverURL string) (mobileengine.ConnectionTestResult, error) {
	eng, err := b.engine()
	if err != nil {
		return mobileengine.ConnectionTestResult{}, err
	}
	return eng.TestServerConnection(ctx, serverURL)
}

// ExportLocalBackup returns a formatted JSON snapshot of local SQLite data.
func (b *MobileBridge) ExportLocalBackup() (string, error) {
	eng, err := b.engine()
	if err != nil {
		return "", err
	}
	data, err := eng.ExportLocalBackupJSON()
	if err != nil {
		return "", err
	}
	return string(data), nil
}

// ShareLocalBackup writes a local JSON snapshot file and opens the native system share sheet.
func (b *MobileBridge) ShareLocalBackup() error {
	return b.ShareExport("json")
}

// ShareExport generates a local CSV, JSON, or SQLite backup file and opens the native Android share sheet.
func (b *MobileBridge) ShareExport(kind string) error {
	eng, err := b.engine()
	if err != nil {
		return err
	}
	var path, ext, prefix string
	switch kind {
	case "csv":
		path, ext, prefix = "/api/export/transactions.csv", "csv", "ledger-transactions"
	case "json":
		path, ext, prefix = "/api/export/backup.json", "json", "ledger-backup"
	case "db":
		path, ext, prefix = "/api/export/backup.db", "db", "ledger-backup"
	default:
		return errors.New("不支持的导出格式")
	}
	req, err := http.NewRequest(http.MethodGet, path, nil)
	if err != nil {
		return err
	}
	rec := server.NewResponseBuffer()
	eng.HTTPHandler().ServeHTTP(rec, req)
	if rec.Code < 200 || rec.Code >= 300 {
		return errors.New("生成导出文件失败")
	}
	tmpDir, err := os.MkdirTemp("", "ledger-export-*")
	if err != nil {
		return err
	}
	filename := prefix + "-" + time.Now().Format("20060102") + "." + ext
	tmpPath := filepath.Join(tmpDir, filename)
	if err := os.WriteFile(tmpPath, rec.Body.Bytes(), 0o600); err != nil {
		_ = os.RemoveAll(tmpDir)
		return err
	}
	return mygo.Share(mygo.ShareOptions{
		Files: []string{tmpPath},
		Title: filename,
	})
}

func (b *MobileBridge) hapticsEnabled() bool {
	eng, err := b.engine()
	return err != nil || eng.GetSettings().HapticsEnabled
}

// ClearSyncLogs clears local sync diagnostic logs.
func (b *MobileBridge) ClearSyncLogs() error {
	eng, err := b.engine()
	if err != nil {
		return err
	}
	return eng.ClearSyncLogs()
}

// ImpactLight triggers light haptic feedback when enabled in client settings.
func (b *MobileBridge) ImpactLight() {
	if b.hapticsEnabled() {
		mygo.Haptics.Light()
	}
}

// ImpactSelection triggers selection haptic feedback when enabled in client settings.
func (b *MobileBridge) ImpactSelection() {
	if b.hapticsEnabled() {
		mygo.Haptics.Selection()
	}
}

// ImpactSuccess triggers success haptic feedback when enabled in client settings.
func (b *MobileBridge) ImpactSuccess() {
	if b.hapticsEnabled() {
		mygo.Haptics.Success()
	}
}

// ImpactError triggers error haptic feedback when enabled in client settings.
func (b *MobileBridge) ImpactError() {
	if b.hapticsEnabled() {
		mygo.Haptics.Error()
	}
}

// SetStatusBar updates Android system bar icon appearance, window canvas color,
// and modal scrim overlays across system bar insets.
func (b *MobileBridge) SetStatusBar(theme, scrim string) {
	win := b.window()
	var scrimColor uint32
	switch theme {
	case "dark":
		mygo.SystemBars.SetStyle(mygo.BarStyleLight)
		if win != nil {
			_ = win.SetBackgroundColor("#1f1f1f")
		}
		scrimColor = 0xB8171717
	case "light":
		mygo.SystemBars.SetStyle(mygo.BarStyleDark)
		if win != nil {
			_ = win.SetBackgroundColor("#ffffff")
		}
		scrimColor = 0x33000000
	default:
		mygo.SystemBars.SetStyle(mygo.BarStyleAuto)
		if win != nil {
			_ = win.SetBackgroundColor("light-dark(#ffffff, #1f1f1f)")
		}
	}

	var topARGB, bottomARGB uint32
	switch scrim {
	case "top":
		topARGB = scrimColor
	case "both":
		topARGB = scrimColor
		bottomARGB = scrimColor
	}
	_ = mobilebar.SetScrim(context.Background(), topARGB, bottomARGB, true)
}

func initMobileEngine(dataDir string) (*mobileengine.Engine, error) {
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return nil, err
	}
	staticFS, err := web.DistFS()
	if err != nil {
		return nil, err
	}
	version := mygo.App.Version()
	if version == "" {
		version = "1.1.1-Fix"
	}
	return mobileengine.New(mobileengine.Options{
		DBPath:     filepath.Join(dataDir, "ledger_mobile.db"),
		StaticFS:   staticFS,
		AppVersion: version,
		Secrets:    mygoSecretStore{},
		OnSyncChanged: func(st mobileengine.SyncStatus) {
			SyncChangedEvent.Broadcast(st)
		},
	})
}

func main() {
	bridge := &MobileBridge{}
	mygo.BindAs("MobileBridge", bridge)

	bgCtx, bgCancel := context.WithCancel(context.Background())
	defer bgCancel()

	var eng *mobileengine.Engine

	mygo.App.WhenReady(func() {
		dataDir, err := mygo.App.Path(mygo.PathUserData)
		if err != nil || dataDir == "" {
			dataDir = filepath.Join(os.TempDir(), "ledger-mobile")
		}

		eng, err = initMobileEngine(dataDir)
		if err != nil {
			log.Printf("ledger mobile init error: %v", err)
			return
		}
		bridge.setEngine(eng)

		if err := protocol.Handle("mygo", eng.HTTPHandler()); err != nil {
			log.Printf("ledger protocol handle error: %v", err)
		}

		netStatus := mygo.Network.Status()
		eng.SetNetworkState(mobileengine.NetworkState{
			Online:  netStatus.Online,
			Metered: netStatus.Metered,
		})

		mygo.Network.OnChanged(func(ns mygo.NetworkStatus) {
			st := mobileengine.NetworkState{Online: ns.Online, Metered: ns.Metered}
			eng.SetNetworkState(st)
			NetworkChangedEvent.Broadcast(st)
		})

		mygo.App.OnActivate(func(_ bool) {
			AppResumeEvent.Broadcast(time.Now().UTC().Format(time.RFC3339))
			if eng.GetSettings().SyncOnResume {
				go func() {
					ctx, cancel := context.WithTimeout(bgCtx, 15*time.Second)
					defer cancel()
					_, _ = eng.SyncNow(ctx, false, false, "resume")
				}()
			}
		})

		mygo.Power.OnSuspend(func() {
			eng.Checkpoint()
		})

		eng.StartBackgroundSync(bgCtx)

		if eng.GetSettings().SyncOnLaunch {
			go func() {
				ctx, cancel := context.WithTimeout(bgCtx, 15*time.Second)
				defer cancel()
				_, _ = eng.SyncNow(ctx, false, false, "launch")
			}()
		}

		win := mygo.NewWindow(mygo.WindowOptions{
			Title:           "Ledger",
			URL:             "/",
			BackgroundColor: "light-dark(#ffffff, #1f1f1f)",
		})
		bridge.setWindow(win)
		win.Show()
	})

	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
	if eng != nil {
		_ = eng.Close()
	}
}
