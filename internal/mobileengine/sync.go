package mobileengine

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"time"

	"ledger/internal/server"
)

const tokenRefreshWindow = 15 * 24 * time.Hour

var errSessionExpired = errors.New("云端会话已过期，请重新验证密码以恢复同步")

// ValidateServerURL normalizes raw server URL and enforces HTTPS on public hosts while allowing HTTP on private LAN/localhost.
func ValidateServerURL(raw string) (string, bool, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", false, errors.New("请输入服务器地址")
	}
	candidate := trimmed
	if !strings.Contains(candidate, "://") {
		hostPart := strings.SplitN(strings.SplitN(candidate, "/", 2)[0], ":", 2)[0]
		if isPrivateOrLocalHost(hostPart) {
			candidate = "http://" + candidate
		} else {
			candidate = "https://" + candidate
		}
	}
	parsed, err := url.Parse(candidate)
	if err != nil || parsed.Hostname() == "" {
		return "", false, errors.New("服务器地址格式无效")
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return "", false, errors.New("服务器地址仅支持 http:// 或 https:// 协议")
	}
	if parsed.User != nil {
		return "", false, errors.New("服务器地址不应包含凭据信息")
	}
	cleanPath := strings.TrimRight(parsed.Path, "/")
	normalized := parsed.Scheme + "://" + parsed.Host + cleanPath
	if parsed.Scheme == "https" {
		return normalized, false, nil
	}
	if isPrivateOrLocalHost(parsed.Hostname()) {
		return normalized, true, nil
	}
	return "", false, errors.New("公网服务器仅支持 HTTPS 连接，请改用 https:// 地址")
}

func isPrivateOrLocalHost(host string) bool {
	h := strings.Trim(strings.ToLower(strings.TrimSpace(host)), "[]")
	if h == "" {
		return false
	}
	if h == "localhost" || strings.HasSuffix(h, ".local") {
		return true
	}
	addr, err := netip.ParseAddr(h)
	if err != nil {
		return false
	}
	addr = addr.Unmap()
	return addr.IsLoopback() || addr.IsPrivate() || addr.IsLinkLocalUnicast()
}

func (e *Engine) getSecret(key string) (string, error) {
	v, err := e.secrets.Get(key)
	if err == nil && v != "" {
		return v, nil
	}
	// Fallback to local settings table if SecretStore is unavailable.
	var stored string
	if dbErr := e.db.QueryRow("SELECT value FROM mobile_client_settings WHERE key = ?", "secret_"+key).Scan(&stored); dbErr == nil && stored != "" {
		return stored, nil
	}
	return "", err
}

func (e *Engine) setSecret(key, value string) error {
	err := e.secrets.Set(key, value)
	if err != nil {
		// Fallback persistence when OS keyring is unavailable (e.g. headless Linux)
		_, dbErr := e.db.Exec("INSERT OR REPLACE INTO mobile_client_settings (key, value) VALUES (?, ?)", "secret_"+key, value)
		return dbErr
	}
	_, _ = e.db.Exec("DELETE FROM mobile_client_settings WHERE key = ?", "secret_"+key)
	return nil
}

func (e *Engine) deleteSecret(key string) error {
	_ = e.secrets.Delete(key)
	_, err := e.db.Exec("DELETE FROM mobile_client_settings WHERE key = ?", "secret_"+key)
	return err
}

// ConnectServer validates URL, authenticates against VPS, stores credentials in Keystore, and runs an initial sync.
func (e *Engine) ConnectServer(ctx context.Context, rawURL, password string) (SyncStatus, error) {
	normalized, _, err := ValidateServerURL(rawURL)
	if err != nil {
		return e.GetSyncStatus(), err
	}
	trimmedPass := strings.TrimSpace(password)
	if trimmedPass == "" {
		return e.GetSyncStatus(), errors.New("请输入管理员密码")
	}

	payload, _ := json.Marshal(map[string]string{"password": trimmedPass})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, normalized+"/api/auth/login", bytes.NewReader(payload))
	if err != nil {
		return e.GetSyncStatus(), err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	resp, err := e.httpClient.Do(req)
	if err != nil {
		return e.GetSyncStatus(), fmt.Errorf("无法连接服务器：%w", err)
	}
	defer resp.Body.Close()

	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode == http.StatusUnauthorized {
		return e.GetSyncStatus(), errors.New("管理员密码错误")
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return e.GetSyncStatus(), fmt.Errorf("服务器登录失败 (HTTP %d)", resp.StatusCode)
	}

	var loginResp struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(body, &loginResp); err != nil || loginResp.Token == "" {
		return e.GetSyncStatus(), errors.New("服务器返回了无效的会话凭证")
	}

	if err := e.setSecret("server_url", normalized); err != nil {
		return e.GetSyncStatus(), fmt.Errorf("保存服务器地址失败：%w", err)
	}
	if err := e.setSecret("server_token", loginResp.Token); err != nil {
		return e.GetSyncStatus(), fmt.Errorf("保存凭据失败：%w", err)
	}
	e.setSessionExpired(false)

	e.notifySyncChanged()
	return e.SyncNow(ctx, true, true, "connect")
}

// DisconnectServer removes VPS credentials while keeping local SQLite data intact.
func (e *Engine) DisconnectServer() error {
	_ = e.deleteSecret("server_token")
	_ = e.deleteSecret("server_url")
	e.mu.Lock()
	e.remoteRevision = 0
	e.lastSyncError = ""
	e.sessionExpired = false
	e.mu.Unlock()
	_, _ = e.db.Exec("INSERT OR REPLACE INTO mobile_client_settings (key, value) VALUES ('last_sync_error', '')")
	_, _ = e.db.Exec("INSERT OR REPLACE INTO mobile_client_settings (key, value) VALUES ('session_expired', '0')")
	e.notifySyncChanged()
	return nil
}

// SyncNow pushes pending local outbox operations to VPS and pulls the latest snapshot when remote revision advanced.
func (e *Engine) SyncNow(ctx context.Context, forcePull, manual bool, trigger string) (status SyncStatus, retErr error) {
	e.syncMu.Lock()
	defer e.syncMu.Unlock()

	serverURL, _ := e.getSecret("server_url")
	token, _ := e.getSecret("server_token")
	if serverURL == "" || token == "" {
		if manual {
			return e.GetSyncStatus(), errors.New("尚未连接云端服务器")
		}
		return e.GetSyncStatus(), nil
	}

	e.mu.RLock()
	netState := e.network
	settings := e.settings
	expired := e.sessionExpired
	e.mu.RUnlock()

	if !manual && expired {
		return e.GetSyncStatus(), nil
	}

	if !netState.Online {
		msg := "当前处于离线状态，变更已暂存本地队列"
		if manual {
			e.recordSyncLog(trigger, 0, false, "skipped", msg)
			return e.GetSyncStatus(), errors.New(msg)
		}
		return e.GetSyncStatus(), nil
	}

	if !manual && settings.WifiOnlySync && netState.Metered {
		e.recordSyncLog(trigger, 0, false, "skipped", "已开启仅 Wi-Fi 同步，跳过移动网络自动同步")
		return e.GetSyncStatus(), nil
	}

	e.mu.Lock()
	e.syncing = true
	e.mu.Unlock()
	e.notifySyncChanged()

	defer func() {
		e.mu.Lock()
		e.syncing = false
		e.mu.Unlock()
		status = e.GetSyncStatus()
		e.notifySyncChanged()
	}()

	refreshedToken, err := e.refreshTokenIfNeeded(ctx, serverURL, token)
	if err != nil {
		e.handleSyncFailure(trigger, 0, err)
		return e.GetSyncStatus(), err
	}
	token = refreshedToken

	pushedCount, err := e.pushPendingOutbox(ctx, serverURL, token)
	if err != nil {
		e.handleSyncFailure(trigger, pushedCount, err)
		return e.GetSyncStatus(), err
	}

	// Check remaining pending/failed ops before pulling snapshot so local unpushed edits are never overwritten.
	var remainingUnsynced int
	_ = e.db.QueryRow("SELECT COUNT(*) FROM mobile_sync_outbox WHERE status IN ('pending', 'failed')").Scan(&remainingUnsynced)

	state, err := e.fetchRemoteState(ctx, serverURL, token)
	if err != nil {
		e.handleSyncFailure(trigger, pushedCount, err)
		return e.GetSyncStatus(), err
	}

	e.mu.Lock()
	e.remoteRevision = state.Revision
	e.mu.Unlock()

	var localRev int64
	var revStr string
	if err := e.db.QueryRow("SELECT value FROM system_meta WHERE key = 'sync_revision'").Scan(&revStr); err == nil {
		localRev, _ = strconv.ParseInt(revStr, 10, 64)
	}

	pulled := false
	if remainingUnsynced == 0 && (forcePull || localRev == 0 || state.Revision != localRev) {
		snap, err := e.fetchRemoteSnapshot(ctx, serverURL, token)
		if err != nil {
			e.handleSyncFailure(trigger, pushedCount, err)
			return e.GetSyncStatus(), err
		}
		if err := e.applyRemoteSnapshot(snap); err != nil {
			e.handleSyncFailure(trigger, pushedCount, err)
			return e.GetSyncStatus(), err
		}
		pulled = true
	}

	now := time.Now().UTC().Format(time.RFC3339)
	e.mu.Lock()
	e.lastSyncAt = now
	e.lastSyncError = ""
	e.sessionExpired = false
	e.mu.Unlock()
	_, _ = e.db.Exec("INSERT OR REPLACE INTO mobile_client_settings (key, value) VALUES ('last_sync_at', ?)", now)
	_, _ = e.db.Exec("INSERT OR REPLACE INTO mobile_client_settings (key, value) VALUES ('last_sync_error', '')")
	_, _ = e.db.Exec("INSERT OR REPLACE INTO mobile_client_settings (key, value) VALUES ('session_expired', '0')")

	msg := fmt.Sprintf("推送 %d 条", pushedCount)
	if pulled {
		msg += fmt.Sprintf("，拉取版本 r%d", state.Revision)
	} else {
		msg += "，本地已是最新"
	}
	e.recordSyncLog(trigger, pushedCount, pulled, "ok", msg)
	return e.GetSyncStatus(), nil
}

func (e *Engine) setSyncError(msg string) {
	e.mu.Lock()
	e.lastSyncError = msg
	e.mu.Unlock()
	_, _ = e.db.Exec("INSERT OR REPLACE INTO mobile_client_settings (key, value) VALUES ('last_sync_error', ?)", msg)
}

func (e *Engine) setSessionExpired(expired bool) {
	e.mu.Lock()
	e.sessionExpired = expired
	e.mu.Unlock()
	flag := "0"
	if expired {
		flag = "1"
	}
	_, _ = e.db.Exec("INSERT OR REPLACE INTO mobile_client_settings (key, value) VALUES ('session_expired', ?)", flag)
}

func (e *Engine) handleSyncFailure(trigger string, pushedCount int, err error) {
	if errors.Is(err, errSessionExpired) {
		e.setSessionExpired(true)
	}
	e.setSyncError(err.Error())
	e.recordSyncLog(trigger, pushedCount, false, "error", err.Error())
}

func parseTokenExpiry(token string) (time.Time, bool) {
	expStr, _, ok := strings.Cut(token, ".")
	if !ok {
		return time.Time{}, false
	}
	expUnix, err := strconv.ParseInt(expStr, 10, 64)
	if err != nil || expUnix <= 0 {
		return time.Time{}, false
	}
	return time.Unix(expUnix, 0), true
}

func (e *Engine) refreshTokenIfNeeded(ctx context.Context, serverURL, token string) (string, error) {
	exp, ok := parseTokenExpiry(token)
	if !ok {
		return token, nil
	}
	remaining := time.Until(exp)
	if remaining <= 0 || remaining >= tokenRefreshWindow {
		return token, nil
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, serverURL+"/api/auth/refresh", nil)
	if err != nil {
		return token, nil
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/json")

	resp, err := e.httpClient.Do(req)
	if err != nil {
		return token, nil
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusUnauthorized {
		return "", errSessionExpired
	}
	if resp.StatusCode != http.StatusOK {
		return token, nil
	}

	var refreshed struct {
		Token string `json:"token"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&refreshed); err != nil || refreshed.Token == "" {
		return token, nil
	}
	if err := e.setSecret("server_token", refreshed.Token); err != nil {
		return token, nil
	}
	return refreshed.Token, nil
}

const maxSyncPushBatchSize = 500

func (e *Engine) pushPendingOutbox(ctx context.Context, serverURL, token string) (int, error) {
	rows, err := e.db.Query(`SELECT op_id, method, path, body, local_id FROM mobile_sync_outbox WHERE status = 'pending' ORDER BY seq ASC`)
	if err != nil {
		return 0, err
	}
	var ops []server.SyncOp
	for rows.Next() {
		var opID, method, path, body string
		var localID int64
		if err := rows.Scan(&opID, &method, &path, &body, &localID); err != nil {
			rows.Close()
			return 0, err
		}
		var rawBody json.RawMessage
		if strings.TrimSpace(body) != "" {
			rawBody = json.RawMessage(body)
		}
		ops = append(ops, server.SyncOp{
			OpID:    opID,
			Method:  method,
			Path:    path,
			Body:    rawBody,
			LocalID: localID,
		})
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return 0, err
	}
	rows.Close()
	if len(ops) == 0 {
		return 0, nil
	}

	pushed := 0
	for start := 0; start < len(ops); start += maxSyncPushBatchSize {
		end := start + maxSyncPushBatchSize
		if end > len(ops) {
			end = len(ops)
		}
		batch := ops[start:end]

		payload, _ := json.Marshal(server.SyncPushRequest{Ops: batch})
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, serverURL+"/api/sync/push", bytes.NewReader(payload))
		if err != nil {
			return pushed, err
		}
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Accept", "application/json")

		resp, err := e.httpClient.Do(req)
		if err != nil {
			return pushed, fmt.Errorf("推送离线变更失败：%w", err)
		}
		bodyBytes, readErr := io.ReadAll(io.LimitReader(resp.Body, 5<<20))
		resp.Body.Close()
		if readErr != nil {
			return pushed, fmt.Errorf("读取同步推送结果失败：%w", readErr)
		}
		if resp.StatusCode == http.StatusUnauthorized {
			return pushed, errSessionExpired
		}
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return pushed, fmt.Errorf("云端同步推送失败 (HTTP %d)", resp.StatusCode)
		}

		var pushResp server.SyncPushResponse
		if err := json.Unmarshal(bodyBytes, &pushResp); err != nil {
			return pushed, fmt.Errorf("解析同步推送结果失败：%w", err)
		}

		tx, err := e.db.Begin()
		if err != nil {
			return pushed, err
		}
		batchPushed := 0
		now := time.Now().UTC().Format(time.RFC3339)
		for _, res := range pushResp.Results {
			switch res.Status {
			case "applied", "duplicate":
				if _, err := tx.Exec("DELETE FROM mobile_sync_outbox WHERE op_id = ?", res.OpID); err != nil {
					_ = tx.Rollback()
					return pushed, err
				}
				batchPushed++
			default:
				if _, err := tx.Exec(
					"UPDATE mobile_sync_outbox SET status = 'failed', last_error = ?, updated_at = ? WHERE op_id = ?",
					res.Error, now, res.OpID,
				); err != nil {
					_ = tx.Rollback()
					return pushed, err
				}
			}
		}
		if err := tx.Commit(); err != nil {
			_ = tx.Rollback()
			return pushed, err
		}
		pushed += batchPushed
	}
	return pushed, nil
}

func (e *Engine) fetchRemoteState(ctx context.Context, serverURL, token string) (*server.SyncStateResponse, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, serverURL+"/api/sync/state", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/json")

	resp, err := e.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("查询云端版本失败：%w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized {
		return nil, errSessionExpired
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("查询云端状态失败 (HTTP %d)", resp.StatusCode)
	}
	var st server.SyncStateResponse
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&st); err != nil {
		return nil, err
	}
	return &st, nil
}

func (e *Engine) fetchRemoteSnapshot(ctx context.Context, serverURL, token string) (*server.SyncSnapshot, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, serverURL+"/api/sync/snapshot", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/json")

	resp, err := e.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("拉取云端快照失败：%w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized {
		return nil, errSessionExpired
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("拉取云端快照失败 (HTTP %d)", resp.StatusCode)
	}
	var snap server.SyncSnapshot
	if err := json.NewDecoder(io.LimitReader(resp.Body, 64<<20)).Decode(&snap); err != nil {
		return nil, err
	}
	return &snap, nil
}

// applyRemoteSnapshot atomically replaces the 8 replicated ledger tables in strict foreign-key order and rebuilds FTS5.
func (e *Engine) applyRemoteSnapshot(snap *server.SyncSnapshot) error {
	tx, err := e.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	// Delete children before parents to honor FOREIGN KEY RESTRICT.
	clearTables := []string{
		"transactions_fts",
		"transactions",
		"transaction_templates",
		"subscriptions",
		"subscription_groups",
		"budgets",
		"tags",
		"categories",
		"payment_methods",
	}
	for _, tbl := range clearTables {
		if _, err := tx.Exec("DELETE FROM " + tbl); err != nil {
			return fmt.Errorf("clear %s: %w", tbl, err)
		}
	}

	// Insert parents before children.
	for _, c := range snap.Categories {
		if _, err := tx.Exec(
			"INSERT INTO categories (id, name, sort_order, type, exclude_from_stats, created_at) VALUES (?, ?, ?, ?, ?, ?)",
			c.ID, c.Name, c.SortOrder, c.Type, c.ExcludeFromStats, c.CreatedAt,
		); err != nil {
			return fmt.Errorf("insert category %d: %w", c.ID, err)
		}
	}
	for _, t := range snap.Tags {
		if _, err := tx.Exec(
			"INSERT INTO tags (id, category_id, name, sort_order, created_at) VALUES (?, ?, ?, ?, ?)",
			t.ID, t.CategoryID, t.Name, t.SortOrder, t.CreatedAt,
		); err != nil {
			return fmt.Errorf("insert tag %d: %w", t.ID, err)
		}
	}
	for _, pm := range snap.PaymentMethods {
		if _, err := tx.Exec(
			"INSERT INTO payment_methods (id, name, sort_order, type, initial_balance_cents, credit_limit_cents, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
			pm.ID, pm.Name, pm.SortOrder, pm.Type, pm.InitialBalanceCents, pm.CreditLimitCents, pm.CreatedAt,
		); err != nil {
			return fmt.Errorf("insert payment_method %d: %w", pm.ID, err)
		}
	}
	for _, row := range snap.Transactions {
		if _, err := tx.Exec(
			`INSERT INTO transactions (id, amount_cents, description, payment_method_id, category_id, tag_id,
			 transacted_at, type, source_payment_method_id, fee_cents, refunded_at, refund_amount_cents, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			row.ID, row.AmountCents, row.Description, row.PaymentMethodID, row.CategoryID, row.TagID,
			row.TransactedAt, row.Type, row.SourcePaymentMethodID, row.FeeCents, row.RefundedAt, row.RefundAmountCents, row.CreatedAt,
		); err != nil {
			return fmt.Errorf("insert transaction %d: %w", row.ID, err)
		}
	}
	for _, tpl := range snap.TransactionTemplates {
		if _, err := tx.Exec(
			`INSERT INTO transaction_templates (id, name, type, amount_cents, fee_cents, description,
			 payment_method_id, source_payment_method_id, category_id, tag_id, sort_order, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			tpl.ID, tpl.Name, tpl.Type, tpl.AmountCents, tpl.FeeCents, tpl.Description,
			tpl.PaymentMethodID, tpl.SourcePaymentMethodID, tpl.CategoryID, tpl.TagID, tpl.SortOrder, tpl.CreatedAt,
		); err != nil {
			return fmt.Errorf("insert template %d: %w", tpl.ID, err)
		}
	}
	for _, g := range snap.SubscriptionGroups {
		if _, err := tx.Exec(
			"INSERT INTO subscription_groups (id, name, sort_order, created_at) VALUES (?, ?, ?, ?)",
			g.ID, g.Name, g.SortOrder, g.CreatedAt,
		); err != nil {
			return fmt.Errorf("insert subscription_group %d: %w", g.ID, err)
		}
	}
	for _, s := range snap.Subscriptions {
		if _, err := tx.Exec(
			`INSERT INTO subscriptions (id, group_id, name, amount_cents, billing_day, status, currency,
			 sort_order, billing_cycle, billing_month, category_id, tag_id, payment_method_id, last_recorded_at, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			s.ID, s.GroupID, s.Name, s.AmountCents, s.BillingDay, s.Status, s.Currency,
			s.SortOrder, s.BillingCycle, s.BillingMonth, s.CategoryID, s.TagID, s.PaymentMethodID, s.LastRecordedAt, s.CreatedAt,
		); err != nil {
			return fmt.Errorf("insert subscription %d: %w", s.ID, err)
		}
	}
	for _, b := range snap.Budgets {
		if _, err := tx.Exec(
			"INSERT INTO budgets (id, category_id, amount_cents, updated_at) VALUES (?, ?, ?, ?)",
			b.ID, b.CategoryID, b.AmountCents, b.UpdatedAt,
		); err != nil {
			return fmt.Errorf("insert budget %d: %w", b.ID, err)
		}
	}

	for k, v := range snap.SystemMeta {
		if strings.HasPrefix(k, "auth_") {
			continue
		}
		if _, err := tx.Exec("INSERT OR REPLACE INTO system_meta (key, value) VALUES (?, ?)", k, v); err != nil {
			return fmt.Errorf("upsert system_meta %s: %w", k, err)
		}
	}
	if _, err := tx.Exec("INSERT OR REPLACE INTO system_meta (key, value) VALUES ('sync_revision', ?)", strconv.FormatInt(snap.Revision, 10)); err != nil {
		return err
	}

	return tx.Commit()
}

func (e *Engine) GetOutbox() ([]OutboxItem, error) {
	rows, err := e.db.Query(`SELECT op_id, seq, method, path, body, local_id, status, last_error, created_at, updated_at
		FROM mobile_sync_outbox ORDER BY seq ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]OutboxItem, 0)
	for rows.Next() {
		var it OutboxItem
		if err := rows.Scan(&it.OpID, &it.Seq, &it.Method, &it.Path, &it.Body, &it.LocalID, &it.Status, &it.LastError, &it.CreatedAt, &it.UpdatedAt); err != nil {
			return nil, err
		}
		items = append(items, it)
	}
	return items, rows.Err()
}

func (e *Engine) RetryFailedOps() error {
	now := time.Now().UTC().Format(time.RFC3339)
	_, err := e.db.Exec("UPDATE mobile_sync_outbox SET status = 'pending', last_error = '', updated_at = ? WHERE status = 'failed'", now)
	e.notifySyncChanged()
	return err
}

func (e *Engine) DiscardOp(opID string) error {
	trimmed := strings.TrimSpace(opID)
	if trimmed == "" {
		return errors.New("op_id 不能为空")
	}
	_, err := e.db.Exec("DELETE FROM mobile_sync_outbox WHERE op_id = ?", trimmed)
	e.notifySyncChanged()
	return err
}

func (e *Engine) recordSyncLog(trigger string, pushed int, pulled bool, status, message string) {
	pulledInt := 0
	if pulled {
		pulledInt = 1
	}
	now := time.Now().UTC().Format(time.RFC3339)
	_, _ = e.db.Exec(
		"INSERT INTO mobile_sync_logs (trigger, pushed, pulled, status, message, created_at) VALUES (?, ?, ?, ?, ?, ?)",
		trigger, pushed, pulledInt, status, message, now,
	)
	// Keep latest 50 log entries bounded.
	_, _ = e.db.Exec("DELETE FROM mobile_sync_logs WHERE id NOT IN (SELECT id FROM mobile_sync_logs ORDER BY id DESC LIMIT 50)")
}

func (e *Engine) GetSyncLogs(limit int) ([]SyncLogEntry, error) {
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	rows, err := e.db.Query(
		"SELECT id, trigger, pushed, pulled, status, message, created_at FROM mobile_sync_logs ORDER BY id DESC LIMIT ?",
		limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]SyncLogEntry, 0)
	for rows.Next() {
		var entry SyncLogEntry
		var pulledInt int
		if err := rows.Scan(&entry.ID, &entry.Trigger, &entry.Pushed, &pulledInt, &entry.Status, &entry.Message, &entry.CreatedAt); err != nil {
			return nil, err
		}
		entry.Pulled = pulledInt != 0
		out = append(out, entry)
	}
	return out, rows.Err()
}

func (e *Engine) ClearSyncLogs() error {
	_, err := e.db.Exec("DELETE FROM mobile_sync_logs")
	return err
}

// TestServerConnection checks /api/health on the given or currently saved VPS URL and measures RTT.
func (e *Engine) TestServerConnection(ctx context.Context, rawURL string) (ConnectionTestResult, error) {
	target := strings.TrimSpace(rawURL)
	if target == "" {
		saved, _ := e.getSecret("server_url")
		target = saved
	}
	normalized, lan, err := ValidateServerURL(target)
	if err != nil {
		return ConnectionTestResult{}, err
	}

	start := time.Now()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, normalized+"/api/health", nil)
	if err != nil {
		return ConnectionTestResult{}, err
	}
	req.Header.Set("Accept", "application/json")
	resp, err := e.httpClient.Do(req)
	if err != nil {
		return ConnectionTestResult{}, fmt.Errorf("服务器不可达：%w", err)
	}
	defer resp.Body.Close()
	latency := time.Since(start).Milliseconds()

	if resp.StatusCode != http.StatusOK {
		return ConnectionTestResult{}, fmt.Errorf("健康检查失败 (HTTP %d)", resp.StatusCode)
	}
	var health server.HealthResponse
	_ = json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&health)
	return ConnectionTestResult{
		OK:            health.Status == "ok",
		URL:           normalized,
		InsecureLocal: lan,
		LatencyMs:     latency,
		DBStatus:      health.DB,
	}, nil
}

// ExportLocalBackupJSON exports a full JSON snapshot directly from the local mobile SQLite database.
func (e *Engine) ExportLocalBackupJSON() ([]byte, error) {
	snap, err := e.localServer.BuildSyncSnapshot()
	if err != nil {
		return nil, fmt.Errorf("导出本地备份失败：%w", err)
	}
	return json.MarshalIndent(snap, "", "  ")
}
