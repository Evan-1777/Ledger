//go:build android

package db

import (
	"database/sql"
	"fmt"

	"ledger/internal/db/mygosql"
)

func openSQLite(dbPath string) (*sql.DB, error) {
	database, err := mygosql.Open(dbPath)
	if err != nil {
		return nil, fmt.Errorf("failed to open android sqlite database: %w", err)
	}

	// MyGo plugins/sqlite serializes operations per connection cleanly; single connection avoids lock contention on mobile.
	database.SetMaxOpenConns(1)
	database.SetMaxIdleConns(1)

	if _, err := database.Exec("PRAGMA journal_mode = WAL;"); err != nil {
		_ = database.Close()
		return nil, fmt.Errorf("failed to execute pragma journal_mode: %w", err)
	}
	if _, err := database.Exec("PRAGMA synchronous = NORMAL;"); err != nil {
		_ = database.Close()
		return nil, fmt.Errorf("failed to execute pragma synchronous: %w", err)
	}

	return database, nil
}
