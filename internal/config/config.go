package config

import (
	"log"
	"os"
	"strings"
)

// Config holds application configuration.
type Config struct {
	Port          string
	DBPath        string
	AdminPassword string
	TokenSecret   string
	CORSOrigin    string
}

// Load loads configuration from environment variables or falls back to defaults.
func Load() *Config {
	port := os.Getenv("LEDGER_PORT")
	if port == "" {
		port = "8080"
	}

	dbPath := os.Getenv("LEDGER_DB_PATH")
	if dbPath == "" {
		dbPath = "data/ledger.db"
	}

	adminPassword := os.Getenv("LEDGER_ADMIN_PASSWORD")
	if adminPassword == "" {
		adminPassword = "admin123"
		log.Println("[SECURITY WARNING] LEDGER_ADMIN_PASSWORD not set, using default password 'admin123'. Please set LEDGER_ADMIN_PASSWORD in production!")
	}

	// Keep empty when unset so cmd/server loads or generates a persisted secret in SQLite.
	tokenSecret := strings.TrimSpace(os.Getenv("LEDGER_TOKEN_SECRET"))

	return &Config{
		Port:          port,
		DBPath:        dbPath,
		AdminPassword: adminPassword,
		TokenSecret:   tokenSecret,
		CORSOrigin:    strings.TrimSpace(os.Getenv("LEDGER_CORS_ORIGIN")),
	}
}
