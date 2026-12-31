package mobileengine

import (
	"bytes"
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"ledger/internal/db"
	"ledger/internal/server"
)

// SecretStore abstracts platform credential persistence (Android Keystore via mygo.Secrets).
type SecretStore interface {
	Get(key string) (string, error)
	Set(key, value string) error
	Delete(key string) error
}

// MemorySecretStore is an in-memory fallback for tests and headless environments.
type MemorySecretStore struct {
	mu   sync.RWMutex
	data map[string]string
}

func NewMemorySecretStore() *MemorySecretStore {
	return &MemorySecretStore{data: make(map[string]string)}
}

func (m *MemorySecretStore) Get(key string) (string, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	v, ok := m.data[key]
	if !ok {
		return "", os.ErrNotExist
	}
	return v, nil
}

func (m *MemorySecretStore) Set(key, value string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.data[key] = value
	return nil
}

func (m *MemorySecretStore) Delete(key string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.data, key)
	return nil
}

// NetworkState reflects the device's current connectivity reported by MyGo.
type NetworkState struct {
	Online  bool `json:"online"`
	Metered bool `json:"metered"`
}

// MobileSettings holds Android-specific client preferences persisted in local SQLite.
type MobileSettings struct {
	AutoSync               bool   `json:"auto_sync"`
	SyncIntervalMinutes    int    `json:"sync_interval_minutes"` // 0 (manual), 5, 15, 30, 60
	WifiOnlySync           bool   `json:"wifi_only_sync"`
	SyncOnLaunch           bool   `json:"sync_on_launch"`
	SyncOnResume           bool   `json:"sync_on_resume"`
	HapticsEnabled         bool   `json:"haptics_enabled"`
	DefaultEntryType       string `json:"default_entry_type"`        // expense, income, transfer, repayment
	DefaultPaymentMethodID int64  `json:"default_payment_method_id"` // 0 = auto first matching channel
	CompactDensity         bool   `json:"compact_density"`
	ShowSyncBadge          bool   `json:"show_sync_badge"`
}

func DefaultMobileSettings() MobileSettings {
	return MobileSettings{
		AutoSync:               true,
		SyncIntervalMinutes:    15,
		WifiOnlySync:           false,
		SyncOnLaunch:           true,
		SyncOnResume:           true,
		HapticsEnabled:         true,
		DefaultEntryType:       "expense",
		DefaultPaymentMethodID: 0,
		CompactDensity:         false,
		ShowSyncBadge:          true,
	}
}

// ConnectionTestResult reports reachability and latency of a Ledger VPS endpoint.
type ConnectionTestResult struct {
	OK            bool   `json:"ok"`
	URL           string `json:"url"`
	InsecureLocal bool   `json:"insecure_local"`
	LatencyMs     int64  `json:"latency_ms"`
	DBStatus      string `json:"db_status"`
}

// OutboxItem represents one queued offline mutation in local SQLite.
type OutboxItem struct {
	OpID      string `json:"op_id"`
	Seq       int64  `json:"seq"`
	Method    string `json:"method"`
	Path      string `json:"path"`
	Body      string `json:"body"`
	LocalID   int64  `json:"local_id"`
	Status    string `json:"status"` // pending, failed
	LastError string `json:"last_error"`
	CreatedAt string `json:"created_at"`
	UpdatedAt string `json:"updated_at"`
}

// SyncLogEntry records one sync attempt for client diagnostics.
type SyncLogEntry struct {
	ID        int64  `json:"id"`
	Trigger   string `json:"trigger"`
	Pushed    int    `json:"pushed"`
	Pulled    bool   `json:"pulled"`
	Status    string `json:"status"` // ok, skipped, error
	Message   string `json:"message"`
	CreatedAt string `json:"created_at"`
}

// SyncStatus summarizes the local engine and VPS sync state for the UI.
type SyncStatus struct {
	Platform        string `json:"platform"`
	AppVersion      string `json:"app_version"`
	Connected       bool   `json:"connected"`
	SessionExpired  bool   `json:"session_expired"`
	ServerURL       string `json:"server_url"`
	InsecureLocal   bool   `json:"insecure_local"`
	Online          bool   `json:"online"`
	Metered         bool   `json:"metered"`
	Syncing         bool   `json:"syncing"`
	LocalRevision   int64  `json:"local_revision"`
	RemoteRevision  int64  `json:"remote_revision"`
	PendingOps      int    `json:"pending_ops"`
	FailedOps       int    `json:"failed_ops"`
	LastSyncAt      string `json:"last_sync_at"`
	LastSyncError   string `json:"last_sync_error"`
	DBSizeBytes     int64  `json:"db_size_bytes"`
	TransactionRows int    `json:"transaction_rows"`
}

// Options configures a mobile Engine instance.
type Options struct {
	DBPath        string
	StaticFS      fs.FS
	AppVersion    string
	Secrets       SecretStore
	HTTPClient    *http.Client
	OnSyncChanged func(SyncStatus)
}

// Engine embeds the Ledger SQLite DB, local HTTP server, durable outbox, and VPS sync loop.
type Engine struct {
	dbPath        string
	db            *sql.DB
	localServer   *server.Server
	localToken    string
	appVersion    string
	secrets       SecretStore
	httpClient    *http.Client
	onSyncChanged func(SyncStatus)
	lifeCtx       context.Context
	lifeCancel    context.CancelFunc

	mu             sync.RWMutex
	network        NetworkState
	syncing        bool
	sessionExpired bool
	remoteRevision int64
	lastSyncAt     string
	lastSyncError  string
	settings       MobileSettings

	syncMu sync.Mutex
}

// New initializes local SQLite, mobile metadata tables, and embedded Ledger server.
func New(opts Options) (*Engine, error) {
	if strings.TrimSpace(opts.DBPath) == "" {
		return nil, errors.New("mobileengine: DBPath is required")
	}
	database, err := db.InitDB(opts.DBPath)
	if err != nil {
		return nil, fmt.Errorf("mobileengine: init db: %w", err)
	}

	if err := initMobileTables(database); err != nil {
		_ = database.Close()
		return nil, fmt.Errorf("mobileengine: init mobile tables: %w", err)
	}

	secretBuf := make([]byte, 32)
	_, _ = rand.Read(secretBuf)
	tokenSecret := hex.EncodeToString(secretBuf)
	localAdmin := hex.EncodeToString(secretBuf[:16])

	srv := server.New(database, opts.StaticFS, localAdmin, tokenSecret)
	localToken, err := issueLocalToken(srv, localAdmin)
	if err != nil {
		_ = database.Close()
		return nil, fmt.Errorf("mobileengine: issue local token: %w", err)
	}

	secrets := opts.Secrets
	if secrets == nil {
		secrets = NewMemorySecretStore()
	}
	client := opts.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: 20 * time.Second}
	}
	version := strings.TrimSpace(opts.AppVersion)
	if version == "" {
		version = "1.1.1-Fix"
	}

	lifeCtx, lifeCancel := context.WithCancel(context.Background())
	eng := &Engine{
		dbPath:        opts.DBPath,
		db:            database,
		localServer:   srv,
		localToken:    localToken,
		appVersion:    version,
		secrets:       secrets,
		httpClient:    client,
		onSyncChanged: opts.OnSyncChanged,
		lifeCtx:       lifeCtx,
		lifeCancel:    lifeCancel,
		network:       NetworkState{Online: true, Metered: false},
		settings:      DefaultMobileSettings(),
	}

	eng.loadPersistedState()
	return eng, nil
}

func initMobileTables(database *sql.DB) error {
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS mobile_sync_outbox (
			op_id TEXT PRIMARY KEY,
			seq INTEGER NOT NULL,
			method TEXT NOT NULL,
			path TEXT NOT NULL,
			body TEXT NOT NULL DEFAULT '',
			local_id INTEGER NOT NULL DEFAULT 0,
			status TEXT NOT NULL DEFAULT 'pending',
			last_error TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS idx_mobile_outbox_seq ON mobile_sync_outbox(status, seq)`,
		`CREATE TABLE IF NOT EXISTS mobile_client_settings (
			key TEXT PRIMARY KEY,
			value TEXT NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS mobile_sync_logs (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			trigger TEXT NOT NULL,
			pushed INTEGER NOT NULL DEFAULT 0,
			pulled INTEGER NOT NULL DEFAULT 0,
			status TEXT NOT NULL,
			message TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL
		)`,
	}
	for _, stmt := range stmts {
		if _, err := database.Exec(stmt); err != nil {
			return err
		}
	}
	return nil
}

func issueLocalToken(srv *server.Server, password string) (string, error) {
	body, _ := json.Marshal(map[string]string{"password": password})
	req, err := http.NewRequest(http.MethodPost, "/api/auth/login", bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	rec := server.NewResponseBuffer()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		return "", fmt.Errorf("local login failed (%d): %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil || resp.Token == "" {
		return "", errors.New("failed to decode local auth token")
	}
	return resp.Token, nil
}

func (e *Engine) Close() error {
	if e.lifeCancel != nil {
		e.lifeCancel()
	}
	e.syncMu.Lock()
	defer e.syncMu.Unlock()
	if e.db != nil {
		_, _ = e.db.Exec("PRAGMA wal_checkpoint(TRUNCATE);")
		return e.db.Close()
	}
	return nil
}

// Checkpoint flushes WAL frames cleanly when the mobile app goes to background.
func (e *Engine) Checkpoint() {
	if e.db != nil {
		_, _ = e.db.Exec("PRAGMA wal_checkpoint(PASSIVE);")
	}
}

func (e *Engine) loadPersistedState() {
	var raw string
	if err := e.db.QueryRow("SELECT value FROM mobile_client_settings WHERE key = 'settings_json'").Scan(&raw); err == nil && raw != "" {
		s := DefaultMobileSettings()
		if json.Unmarshal([]byte(raw), &s) == nil {
			e.settings = sanitizeSettings(s)
		}
	}
	var lastAt, lastErr string
	if err := e.db.QueryRow("SELECT value FROM mobile_client_settings WHERE key = 'last_sync_at'").Scan(&lastAt); err == nil {
		e.lastSyncAt = lastAt
	}
	if err := e.db.QueryRow("SELECT value FROM mobile_client_settings WHERE key = 'last_sync_error'").Scan(&lastErr); err == nil {
		e.lastSyncError = lastErr
	}
	var expiredFlag string
	if err := e.db.QueryRow("SELECT value FROM mobile_client_settings WHERE key = 'session_expired'").Scan(&expiredFlag); err == nil {
		e.sessionExpired = expiredFlag == "1"
	}
}

func sanitizeSettings(s MobileSettings) MobileSettings {
	switch s.SyncIntervalMinutes {
	case 0, 5, 15, 30, 60:
	default:
		s.SyncIntervalMinutes = 15
	}
	switch s.DefaultEntryType {
	case "expense", "income", "transfer", "repayment":
	default:
		s.DefaultEntryType = "expense"
	}
	if s.DefaultPaymentMethodID < 0 {
		s.DefaultPaymentMethodID = 0
	}
	return s
}

func (e *Engine) GetSettings() MobileSettings {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return e.settings
}

func (e *Engine) UpdateSettings(next MobileSettings) (MobileSettings, error) {
	clean := sanitizeSettings(next)
	raw, err := json.Marshal(clean)
	if err != nil {
		return MobileSettings{}, err
	}
	if _, err := e.db.Exec("INSERT OR REPLACE INTO mobile_client_settings (key, value) VALUES ('settings_json', ?)", string(raw)); err != nil {
		return MobileSettings{}, err
	}
	e.mu.Lock()
	e.settings = clean
	e.mu.Unlock()
	e.notifySyncChanged()
	return clean, nil
}

func (e *Engine) SetNetworkState(state NetworkState) {
	e.mu.Lock()
	wasOffline := !e.network.Online
	e.network = state
	auto := e.settings.AutoSync
	e.mu.Unlock()

	e.notifySyncChanged()
	if wasOffline && state.Online && auto {
		go func() {
			ctx, cancel := context.WithTimeout(e.lifeCtx, 20*time.Second)
			defer cancel()
			_, _ = e.SyncNow(ctx, false, false, "network-online")
		}()
	}
}

func (e *Engine) GetSyncStatus() SyncStatus {
	serverURL, _ := e.getSecret("server_url")
	token, _ := e.getSecret("server_token")
	connected := serverURL != "" && token != ""

	insecureLocal := false
	if serverURL != "" {
		if _, lan, err := ValidateServerURL(serverURL); err == nil {
			insecureLocal = lan
		}
	}

	var localRev int64 = 1
	var revRaw string
	if err := e.db.QueryRow("SELECT value FROM system_meta WHERE key = 'sync_revision'").Scan(&revRaw); err == nil {
		var parsed int64
		if _, scanErr := fmt.Sscanf(revRaw, "%d", &parsed); scanErr == nil && parsed > 0 {
			localRev = parsed
		}
	}

	var pendingCount, failedCount, txCount int
	_ = e.db.QueryRow("SELECT COUNT(*) FROM mobile_sync_outbox WHERE status = 'pending'").Scan(&pendingCount)
	_ = e.db.QueryRow("SELECT COUNT(*) FROM mobile_sync_outbox WHERE status = 'failed'").Scan(&failedCount)
	_ = e.db.QueryRow("SELECT COUNT(*) FROM transactions").Scan(&txCount)

	var dbSize int64
	if info, err := os.Stat(e.dbPath); err == nil {
		dbSize = info.Size()
	}

	e.mu.RLock()
	st := SyncStatus{
		Platform:        "mygo-android",
		AppVersion:      e.appVersion,
		Connected:       connected,
		SessionExpired:  connected && e.sessionExpired,
		ServerURL:       serverURL,
		InsecureLocal:   insecureLocal,
		Online:          e.network.Online,
		Metered:         e.network.Metered,
		Syncing:         e.syncing,
		LocalRevision:   localRev,
		RemoteRevision:  e.remoteRevision,
		PendingOps:      pendingCount,
		FailedOps:       failedCount,
		LastSyncAt:      e.lastSyncAt,
		LastSyncError:   e.lastSyncError,
		DBSizeBytes:     dbSize,
		TransactionRows: txCount,
	}
	e.mu.RUnlock()
	return st
}

func (e *Engine) notifySyncChanged() {
	if e.onSyncChanged != nil {
		e.onSyncChanged(e.GetSyncStatus())
	}
}

// HTTPHandler serves embedded web/dist, local Ledger /api/* backed by SQLite, and /api/mobile/* control routes.
func (e *Engine) HTTPHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/mobile/") {
			e.handleMobileAPI(w, r)
			return
		}

		// Auth endpoints on local mobile engine always report authenticated so offline usage is never blocked.
		if r.URL.Path == "/api/auth/check" && r.Method == http.MethodGet {
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"status":"authenticated","mode":"local-sqlite"}`))
			return
		}

		// Local /api/* requests use the internal local token automatically.
		if strings.HasPrefix(r.URL.Path, "/api/") {
			r.Header.Set("Authorization", "Bearer "+e.localToken)
		}

		if shouldQueueMutation(r.Method, r.URL.RequestURI()) {
			const maxMutationBodyBytes int64 = 5 << 20
			var bodyBytes []byte
			if r.Body != nil {
				var readErr error
				bodyBytes, readErr = io.ReadAll(io.LimitReader(r.Body, maxMutationBodyBytes+1))
				if readErr != nil || int64(len(bodyBytes)) > maxMutationBodyBytes {
					w.Header().Set("Content-Type", "application/json; charset=utf-8")
					w.WriteHeader(http.StatusRequestEntityTooLarge)
					_, _ = w.Write([]byte(`{"error":"request body too large"}`))
					return
				}
				r.Body = io.NopCloser(bytes.NewReader(bodyBytes))
			}

			rec := server.NewResponseBuffer()
			e.localServer.ServeHTTP(rec, r)

			for k, vals := range rec.Header() {
				for _, v := range vals {
					w.Header().Add(k, v)
				}
			}
			w.WriteHeader(rec.Code)
			_, _ = w.Write(rec.Body.Bytes())

			if rec.Code >= 200 && rec.Code < 300 {
				localID := extractJSONID(rec.Body.Bytes())
				_ = e.enqueueOutbox(r.Method, r.URL.RequestURI(), bodyBytes, localID)
				e.notifySyncChanged()
				if e.GetSettings().AutoSync {
					go func() {
						ctx, cancel := context.WithTimeout(e.lifeCtx, 15*time.Second)
						defer cancel()
						_, _ = e.SyncNow(ctx, false, false, "mutation")
					}()
				}
			}
			return
		}

		e.localServer.ServeHTTP(w, r)
	})
}

func shouldQueueMutation(method, requestURI string) bool {
	if !server.IsSyncReplayAllowed(method, requestURI) {
		return false
	}
	if u, err := url.ParseRequestURI(requestURI); err == nil {
		dryRun := u.Query().Get("dry_run")
		if dryRun == "1" || strings.EqualFold(dryRun, "true") {
			return false
		}
	}
	return true
}

func extractJSONID(body []byte) int64 {
	var parsed struct {
		ID int64 `json:"id"`
	}
	if err := json.Unmarshal(body, &parsed); err == nil && parsed.ID > 0 {
		return parsed.ID
	}
	return 0
}

func (e *Engine) enqueueOutbox(method, path string, body []byte, localID int64) error {
	now := time.Now().UTC().Format(time.RFC3339Nano)
	opID := uuid.NewString()
	_, err := e.db.Exec(
		`INSERT INTO mobile_sync_outbox (op_id, seq, method, path, body, local_id, status, last_error, created_at, updated_at)
		 SELECT ?, COALESCE(MAX(seq), 0) + 1, ?, ?, ?, ?, 'pending', '', ?, ? FROM mobile_sync_outbox`,
		opID, method, path, string(body), localID, now, now,
	)
	return err
}

func (e *Engine) handleMobileAPI(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	writeErr := func(code int, msg string) {
		w.WriteHeader(code)
		_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
	}
	writeOK := func(v any) {
		w.WriteHeader(http.StatusOK)
		_ = json.NewEncoder(w).Encode(v)
	}

	switch {
	case r.Method == http.MethodGet && r.URL.Path == "/api/mobile/status":
		writeOK(e.GetSyncStatus())
	case r.Method == http.MethodGet && r.URL.Path == "/api/mobile/settings":
		writeOK(e.GetSettings())
	case r.Method == http.MethodPut && r.URL.Path == "/api/mobile/settings":
		var req MobileSettings
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
			writeErr(http.StatusBadRequest, "无效的客户端设置参数")
			return
		}
		updated, err := e.UpdateSettings(req)
		if err != nil {
			writeErr(http.StatusInternalServerError, err.Error())
			return
		}
		writeOK(updated)
	case r.Method == http.MethodPost && r.URL.Path == "/api/mobile/ping":
		var req struct {
			ServerURL string `json:"server_url"`
		}
		_ = json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req)
		res, err := e.TestServerConnection(r.Context(), req.ServerURL)
		if err != nil {
			writeErr(http.StatusBadGateway, err.Error())
			return
		}
		writeOK(res)
	case r.Method == http.MethodGet && r.URL.Path == "/api/mobile/backup.json":
		data, err := e.ExportLocalBackupJSON()
		if err != nil {
			writeErr(http.StatusInternalServerError, err.Error())
			return
		}
		w.Header().Set("Content-Disposition", `attachment; filename="ledger-mobile-backup.json"`)
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(data)
	case r.Method == http.MethodPost && r.URL.Path == "/api/mobile/connect":
		var req struct {
			ServerURL string `json:"server_url"`
			Password  string `json:"password"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
			writeErr(http.StatusBadRequest, "无效的连接请求")
			return
		}
		st, err := e.ConnectServer(r.Context(), req.ServerURL, req.Password)
		if err != nil {
			writeErr(http.StatusBadRequest, err.Error())
			return
		}
		writeOK(st)
	case r.Method == http.MethodPost && r.URL.Path == "/api/mobile/disconnect":
		if err := e.DisconnectServer(); err != nil {
			writeErr(http.StatusInternalServerError, err.Error())
			return
		}
		writeOK(e.GetSyncStatus())
	case r.Method == http.MethodPost && r.URL.Path == "/api/mobile/sync":
		var req struct {
			ForcePull bool `json:"force_pull"`
		}
		_ = json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req)
		st, err := e.SyncNow(r.Context(), req.ForcePull, true, "manual")
		if err != nil {
			writeErr(http.StatusBadGateway, err.Error())
			return
		}
		writeOK(st)
	case r.Method == http.MethodGet && r.URL.Path == "/api/mobile/outbox":
		items, err := e.GetOutbox()
		if err != nil {
			writeErr(http.StatusInternalServerError, err.Error())
			return
		}
		writeOK(items)
	case r.Method == http.MethodPost && r.URL.Path == "/api/mobile/outbox/retry":
		if err := e.RetryFailedOps(); err != nil {
			writeErr(http.StatusInternalServerError, err.Error())
			return
		}
		st, err := e.SyncNow(r.Context(), false, true, "retry")
		if err != nil {
			writeErr(http.StatusBadGateway, err.Error())
			return
		}
		writeOK(st)
	case r.Method == http.MethodDelete && strings.HasPrefix(r.URL.Path, "/api/mobile/outbox/"):
		opID := strings.TrimPrefix(r.URL.Path, "/api/mobile/outbox/")
		if err := e.DiscardOp(opID); err != nil {
			writeErr(http.StatusBadRequest, err.Error())
			return
		}
		writeOK(e.GetSyncStatus())
	case r.Method == http.MethodGet && r.URL.Path == "/api/mobile/logs":
		logs, err := e.GetSyncLogs(20)
		if err != nil {
			writeErr(http.StatusInternalServerError, err.Error())
			return
		}
		writeOK(logs)
	case r.Method == http.MethodDelete && r.URL.Path == "/api/mobile/logs":
		if err := e.ClearSyncLogs(); err != nil {
			writeErr(http.StatusInternalServerError, err.Error())
			return
		}
		writeOK(map[string]bool{"ok": true})
	default:
		writeErr(http.StatusNotFound, "not found")
	}
}

// StartBackgroundSync periodically runs SyncNow according to SyncIntervalMinutes until ctx is canceled.
func (e *Engine) StartBackgroundSync(ctx context.Context) {
	go func() {
		ticker := time.NewTicker(1 * time.Minute)
		defer ticker.Stop()
		lastTickSync := time.Now()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				settings := e.GetSettings()
				if !settings.AutoSync || settings.SyncIntervalMinutes <= 0 {
					continue
				}
				if now.Sub(lastTickSync) < time.Duration(settings.SyncIntervalMinutes)*time.Minute {
					continue
				}
				lastTickSync = now
				syncCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
				_, _ = e.SyncNow(syncCtx, false, false, "interval")
				cancel()
			}
		}
	}()
}
