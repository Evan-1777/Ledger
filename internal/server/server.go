package server

import (
	"database/sql"
	"io"
	"io/fs"
	"net/http"
	"strings"
)

// Server coordinates HTTP handling and application dependencies.
type Server struct {
	db            *sql.DB
	staticFS      fs.FS
	mux           *http.ServeMux
	adminPassword string
	tokenSecret   string
}

// HealthResponse represents the payload returned by /api/health.
type HealthResponse struct {
	Status  string `json:"status"`
	DB      string `json:"db"`
	Version string `json:"version"`
}

// New creates a new Server instance.
func New(database *sql.DB, staticFS fs.FS, adminPassword, tokenSecret string) *Server {
	s := &Server{
		db:            database,
		staticFS:      staticFS,
		mux:           http.NewServeMux(),
		adminPassword: adminPassword,
		tokenSecret:   tokenSecret,
	}

	s.routes()
	return s
}

func (s *Server) routes() {
	// API routes
	s.mux.HandleFunc("GET /api/health", s.handleHealth)

	// Auth routes
	s.mux.HandleFunc("POST /api/auth/login", s.handleLogin)
	s.mux.HandleFunc("GET /api/auth/check", s.handleAuthCheck)
	s.mux.HandleFunc("POST /api/auth/refresh", s.requireAuth(s.handleAuthRefresh))

	// Payment Methods routes
	s.mux.HandleFunc("GET /api/payment-methods", s.requireAuth(s.handleListPaymentMethods))
	s.mux.HandleFunc("POST /api/payment-methods", s.requireAuth(s.handleCreatePaymentMethod))
	s.mux.HandleFunc("PUT /api/payment-methods/{id}", s.requireAuth(s.handleUpdatePaymentMethod))
	s.mux.HandleFunc("POST /api/payment-methods/{id}/calibrate", s.requireAuth(s.handleCalibratePaymentMethod))
	s.mux.HandleFunc("DELETE /api/payment-methods/{id}", s.requireAuth(s.handleDeletePaymentMethod))

	// Categories routes
	s.mux.HandleFunc("GET /api/categories", s.requireAuth(s.handleListCategories))
	s.mux.HandleFunc("POST /api/categories", s.requireAuth(s.handleCreateCategory))
	s.mux.HandleFunc("PUT /api/categories/{id}", s.requireAuth(s.handleUpdateCategory))
	s.mux.HandleFunc("DELETE /api/categories/{id}", s.requireAuth(s.handleDeleteCategory))

	// Tags routes
	s.mux.HandleFunc("GET /api/tags", s.requireAuth(s.handleListTags))
	s.mux.HandleFunc("POST /api/tags", s.requireAuth(s.handleCreateTag))
	s.mux.HandleFunc("PUT /api/tags/{id}", s.requireAuth(s.handleUpdateTag))
	s.mux.HandleFunc("DELETE /api/tags/{id}", s.requireAuth(s.handleDeleteTag))

	// Transactions routes
	s.mux.HandleFunc("GET /api/transactions", s.requireAuth(s.handleListTransactions))
	s.mux.HandleFunc("GET /api/transactions/window", s.requireAuth(s.handleListTransactionWindow))
	s.mux.HandleFunc("POST /api/transactions", s.requireAuth(s.handleCreateTransaction))
	s.mux.HandleFunc("POST /api/transactions/batch-delete", s.requireAuth(s.handleBatchDeleteTransactions))
	s.mux.HandleFunc("POST /api/transactions/batch-update", s.requireAuth(s.handleBatchUpdateTransactions))
	s.mux.HandleFunc("PUT /api/transactions/{id}", s.requireAuth(s.handleUpdateTransaction))
	s.mux.HandleFunc("DELETE /api/transactions/{id}", s.requireAuth(s.handleDeleteTransaction))
	s.mux.HandleFunc("POST /api/transactions/{id}/refund", s.requireAuth(s.handleRefundTransaction))
	s.mux.HandleFunc("DELETE /api/transactions/{id}/refund", s.requireAuth(s.handleCancelRefundTransaction))

	// Transaction templates routes
	s.mux.HandleFunc("GET /api/templates", s.requireAuth(s.handleListTemplates))
	s.mux.HandleFunc("POST /api/templates", s.requireAuth(s.handleCreateTemplate))
	s.mux.HandleFunc("PUT /api/templates/{id}", s.requireAuth(s.handleUpdateTemplate))
	s.mux.HandleFunc("DELETE /api/templates/{id}", s.requireAuth(s.handleDeleteTemplate))

	// Subscription routes
	s.mux.HandleFunc("GET /api/subscription-groups", s.requireAuth(s.handleListSubscriptionGroups))
	s.mux.HandleFunc("POST /api/subscription-groups", s.requireAuth(s.handleCreateSubscriptionGroup))
	s.mux.HandleFunc("PUT /api/subscription-groups/{id}", s.requireAuth(s.handleUpdateSubscriptionGroup))
	s.mux.HandleFunc("DELETE /api/subscription-groups/{id}", s.requireAuth(s.handleDeleteSubscriptionGroup))

	s.mux.HandleFunc("GET /api/subscriptions", s.requireAuth(s.handleListSubscriptions))
	s.mux.HandleFunc("POST /api/subscriptions", s.requireAuth(s.handleCreateSubscription))
	s.mux.HandleFunc("PUT /api/subscriptions/{id}", s.requireAuth(s.handleUpdateSubscription))
	s.mux.HandleFunc("PUT /api/subscriptions/reorder", s.requireAuth(s.handleReorderSubscriptions))
	s.mux.HandleFunc("POST /api/subscriptions/{id}/record", s.requireAuth(s.handleRecordSubscription))
	s.mux.HandleFunc("DELETE /api/subscriptions/{id}", s.requireAuth(s.handleDeleteSubscription))

	// Exchange rate routes
	s.mux.HandleFunc("GET /api/exchange-rate", s.requireAuth(s.handleGetExchangeRate))
	s.mux.HandleFunc("PUT /api/exchange-rate", s.requireAuth(s.handleUpdateExchangeRate))
	s.mux.HandleFunc("POST /api/exchange-rate/sync", s.requireAuth(s.handleSyncExchangeRate))

	// Stats routes
	s.mux.HandleFunc("GET /api/stats/summary", s.requireAuth(s.handleStatsSummary))
	s.mux.HandleFunc("GET /api/stats/range", s.requireAuth(s.handleStatsRange))
	s.mux.HandleFunc("GET /api/stats/net-worth-trend", s.requireAuth(s.handleNetWorthTrend))

	// Budget routes
	s.mux.HandleFunc("GET /api/budgets", s.requireAuth(s.handleListBudgets))
	s.mux.HandleFunc("PUT /api/budgets", s.requireAuth(s.handleUpsertBudget))
	s.mux.HandleFunc("DELETE /api/budgets/{id}", s.requireAuth(s.handleDeleteBudget))

	// Export, import & backup routes
	s.mux.HandleFunc("GET /api/export/transactions.csv", s.requireAuth(s.handleExportTransactionsCSV))
	s.mux.HandleFunc("GET /api/export/backup.json", s.requireAuth(s.handleExportBackupJSON))
	s.mux.HandleFunc("GET /api/export/backup.db", s.requireAuth(s.handleExportBackupDB))
	s.mux.HandleFunc("POST /api/import/transactions.csv", s.requireAuth(s.handleImportTransactionsCSV))

	// Mobile offline sync routes
	s.mux.HandleFunc("GET /api/sync/state", s.requireAuth(s.handleSyncState))
	s.mux.HandleFunc("GET /api/sync/snapshot", s.requireAuth(s.handleSyncSnapshot))
	s.mux.HandleFunc("POST /api/sync/push", s.requireAuth(s.handleSyncPush))

	// Static & SPA fallback
	if s.staticFS != nil {
		s.mux.HandleFunc("/", s.handleSPA)
	}
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")

	status := "ok"
	dbStatus := "connected"
	statusCode := http.StatusOK

	if s.db != nil {
		if err := s.db.PingContext(r.Context()); err != nil {
			status = "degraded"
			dbStatus = "disconnected"
			statusCode = http.StatusServiceUnavailable
		}
	} else {
		dbStatus = "not_configured"
	}

	writeJSON(w, statusCode, HealthResponse{
		Status:  status,
		DB:      dbStatus,
		Version: Version,
	})
}

// handleSPA serves static files with SPA fallback to index.html.
func (s *Server) handleSPA(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, "/api/") {
		http.NotFound(w, r)
		return
	}

	path := strings.TrimPrefix(r.URL.Path, "/")
	if path == "" {
		path = "index.html"
	}

	f, err := s.staticFS.Open(path)
	if err != nil {
		s.serveIndexFallback(w, r)
		return
	}

	stat, err := f.Stat()
	if err != nil || stat.IsDir() {
		_ = f.Close()
		s.serveIndexFallback(w, r)
		return
	}

	s.serveFile(w, r, stat.Name(), f, stat)
}

func (s *Server) serveIndexFallback(w http.ResponseWriter, r *http.Request) {
	indexFile, err := s.staticFS.Open("index.html")
	if err != nil {
		http.NotFound(w, r)
		return
	}
	stat, err := indexFile.Stat()
	if err != nil {
		_ = indexFile.Close()
		http.NotFound(w, r)
		return
	}
	s.serveFile(w, r, "index.html", indexFile, stat)
}

func (s *Server) serveFile(w http.ResponseWriter, r *http.Request, name string, file fs.File, stat fs.FileInfo) {
	defer file.Close()
	rs, ok := file.(io.ReadSeeker)
	if !ok {
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	http.ServeContent(w, r, name, stat.ModTime(), rs)
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	headers := w.Header()
	headers.Set("X-Content-Type-Options", "nosniff")
	headers.Set("X-Frame-Options", "DENY")
	headers.Set("Referrer-Policy", "same-origin")
	if isSyncTrackableMutation(r.Method, r.URL.Path) {
		capture := &statusCaptureWriter{ResponseWriter: w, status: http.StatusOK}
		s.mux.ServeHTTP(capture, r)
		if capture.status >= 200 && capture.status < 300 {
			_, _ = s.bumpSyncRevision()
		}
		return
	}
	s.mux.ServeHTTP(w, r)
}
