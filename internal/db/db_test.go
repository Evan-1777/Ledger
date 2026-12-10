package db

import (
	"database/sql"
	"os"
	"path/filepath"
	"testing"
)

func TestSubscriptionCurrencyAndOrderMigration(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ledger.db")
	open := func() *sql.DB {
		t.Helper()
		database, err := InitDB(path)
		if err != nil {
			t.Fatal(err)
		}
		return database
	}
	database := open()
	exec := func(query string) {
		t.Helper()
		if _, err := database.Exec(query); err != nil {
			t.Fatal(err)
		}
	}
	exec("ALTER TABLE subscriptions DROP COLUMN currency; ALTER TABLE subscriptions DROP COLUMN sort_order;")
	exec("INSERT INTO subscription_groups(id, name) VALUES (1, 'Media')")
	exec(`INSERT INTO subscriptions(group_id,name,amount_cents,billing_day,status) VALUES
  (1,'Later',321,20,'paused'),(1,'Earlier',222,3,'active'),(1,'Same day',199,3,'active'),
  (NULL,'Loose',499,12,'active'),(NULL,'Loose first',100,1,'paused')`)
	database.Close()
	database = open()
	rows, err := database.Query("SELECT id, group_id, name, amount_cents, billing_day, status, currency, sort_order FROM subscriptions ORDER BY id")
	if err != nil {
		t.Fatal(err)
	}
	orders := []int{3, 1, 2, 2, 1}
	names := []string{"Later", "Earlier", "Same day", "Loose", "Loose first"}
	amounts := []int{321, 222, 199, 499, 100}
	days := []int{20, 3, 3, 12, 1}
	for i := range orders {
		var id, amount, day, order int
		var group sql.NullInt64
		var name, status, currency string
		if !rows.Next() {
			t.Fatal("missing migrated subscription", i)
		}
		if err := rows.Scan(&id, &group, &name, &amount, &day, &status, &currency, &order); err != nil {
			t.Fatal(err)
		}
		wantStatus := "active"
		if i == 0 || i == 4 {
			wantStatus = "paused"
		}
		if id != i+1 || group.Valid != (i < 3) || (group.Valid && group.Int64 != 1) || name != names[i] || amount != amounts[i] || day != days[i] || status != wantStatus || currency != "CNY" || order != orders[i] {
			t.Fatalf("unexpected migrated row: %d %v %s %d %d %s %s %d", id, group, name, amount, day, status, currency, order)
		}
	}
	if rows.Next() {
		t.Fatal("unexpected extra row")
	}
	if err := rows.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := database.Exec("UPDATE subscriptions SET currency = 'EUR' WHERE id = 1"); err == nil {
		t.Fatal("invalid currency accepted")
	}
	exec("UPDATE subscriptions SET sort_order = 9, currency = 'USD' WHERE id = 1")
	database.Close()
	database = open()
	defer database.Close()
	var order int
	var currency string
	if err := database.QueryRow("SELECT sort_order, currency FROM subscriptions WHERE id = 1").Scan(&order, &currency); err != nil || order != 9 || currency != "USD" {
		t.Fatalf("second migration changed subscription: %d %s %v", order, currency, err)
	}
}

func TestInitDB(t *testing.T) {
	tempDir, err := os.MkdirTemp("", "ledger-db-test-*")
	if err != nil {
		t.Fatalf("failed to create temp dir: %v", err)
	}
	defer os.RemoveAll(tempDir)

	dbPath := filepath.Join(tempDir, "test.db")
	database, err := InitDB(dbPath)
	if err != nil {
		t.Fatalf("InitDB failed: %v", err)
	}
	defer database.Close()

	var journalMode string
	err = database.QueryRow("PRAGMA journal_mode;").Scan(&journalMode)
	if err != nil {
		t.Fatalf("failed to query journal_mode: %v", err)
	}

	if journalMode != "wal" {
		t.Errorf("expected journal_mode 'wal', got '%s'", journalMode)
	}

	// Verify payment methods seeded (4 asset + 1 liability)
	var pmCount int
	if err := database.QueryRow("SELECT COUNT(*) FROM payment_methods").Scan(&pmCount); err != nil {
		t.Fatalf("failed to query payment_methods count: %v", err)
	}
	if pmCount != 5 {
		t.Errorf("expected 5 payment methods, got %d", pmCount)
	}

	// Verify credit card seeded correctly
	var ccType string
	var ccInitBal, ccLimit int64
	err = database.QueryRow("SELECT type, initial_balance_cents, credit_limit_cents FROM payment_methods WHERE name = '招商信用卡'").
		Scan(&ccType, &ccInitBal, &ccLimit)
	if err != nil {
		t.Fatalf("failed to query credit card: %v", err)
	}
	if ccType != "liability" || ccInitBal != 0 || ccLimit != 2000000 {
		t.Errorf("unexpected credit card config: type=%s, initBal=%d, limit=%d", ccType, ccInitBal, ccLimit)
	}

	// Verify categories seeded (5 defaults + 1 system repayment + 1 system transfer category)
	var catCount int
	if err := database.QueryRow("SELECT COUNT(*) FROM categories").Scan(&catCount); err != nil {
		t.Fatalf("failed to query categories count: %v", err)
	}
	if catCount != 7 {
		t.Errorf("expected 7 categories (5 default + 1 repayment + 1 transfer), got %d", catCount)
	}

	// Verify user categories default to included while system categories are excluded
	var statsIncluded, systemExcluded int
	if err := database.QueryRow("SELECT COUNT(*) FROM categories WHERE exclude_from_stats = 0").Scan(&statsIncluded); err != nil {
		t.Fatalf("failed to query exclude_from_stats: %v", err)
	}
	if statsIncluded != 5 {
		t.Errorf("expected 5 user categories included in stats, got %d", statsIncluded)
	}
	if err := database.QueryRow("SELECT COUNT(*) FROM categories WHERE type = 'system' AND exclude_from_stats = 1").Scan(&systemExcluded); err != nil {
		t.Fatalf("failed to query system category exclusion: %v", err)
	}
	if systemExcluded != 2 {
		t.Errorf("expected 2 system categories excluded from stats, got %d", systemExcluded)
	}

	// Verify tags seeded (16 defaults + 1 system repayment tag + 1 system transfer tag)
	var tagCount int
	if err := database.QueryRow("SELECT COUNT(*) FROM tags").Scan(&tagCount); err != nil {
		t.Fatalf("failed to query tags count: %v", err)
	}
	if tagCount != 18 {
		t.Errorf("expected 18 tags (16 default + 1 repayment + 1 transfer), got %d", tagCount)
	}

	// Verify idempotency on second InitDB call
	database2, err := InitDB(dbPath)
	if err != nil {
		t.Fatalf("second InitDB failed: %v", err)
	}
	defer database2.Close()

	// Delete a seeded payment method and a seeded category
	if _, err := database2.Exec("DELETE FROM payment_methods WHERE name = '现金钞票'"); err != nil {
		t.Fatalf("failed to delete payment method: %v", err)
	}
	if _, err := database2.Exec("DELETE FROM tags WHERE category_id = (SELECT id FROM categories WHERE name = '休闲娱乐')"); err != nil {
		t.Fatalf("failed to delete category tags: %v", err)
	}
	if _, err := database2.Exec("DELETE FROM categories WHERE name = '休闲娱乐'"); err != nil {
		t.Fatalf("failed to delete category: %v", err)
	}

	database3, err := InitDB(dbPath)
	if err != nil {
		t.Fatalf("third InitDB failed: %v", err)
	}
	defer database3.Close()

	if err := database3.QueryRow("SELECT COUNT(*) FROM payment_methods").Scan(&pmCount); err != nil {
		t.Fatalf("failed to query payment_methods count after re-init: %v", err)
	}
	if pmCount != 4 {
		t.Errorf("anti-resurrection check failed: expected 4 payment methods after delete, got %d", pmCount)
	}

	if err := database3.QueryRow("SELECT COUNT(*) FROM categories").Scan(&catCount); err != nil {
		t.Fatalf("failed to query categories count after re-init: %v", err)
	}
	if catCount != 6 {
		t.Errorf("anti-resurrection check failed: expected 6 categories after delete (7 - 1), got %d", catCount)
	}

	// Verify foreign key restriction on transactions
	_, err = database3.Exec("INSERT INTO transactions (amount_cents, description, payment_method_id, category_id, tag_id, transacted_at) VALUES (100, 'test', 9999, 9999, 9999, '2026-10-01T12:00:00Z')")
	if err == nil {
		t.Errorf("expected foreign key constraint violation error, got nil")
	}

	// Verify multi-connection pool foreign_keys and busy_timeout inheritance
	conn1, err := database3.Conn(t.Context())
	if err != nil {
		t.Fatalf("failed to open conn1: %v", err)
	}
	defer conn1.Close()

	conn2, err := database3.Conn(t.Context())
	if err != nil {
		t.Fatalf("failed to open conn2: %v", err)
	}
	defer conn2.Close()

	var fk2 int
	if err := conn2.QueryRowContext(t.Context(), "PRAGMA foreign_keys;").Scan(&fk2); err != nil {
		t.Fatalf("failed to query foreign_keys on conn2: %v", err)
	}
	if fk2 != 1 {
		t.Errorf("expected foreign_keys=1 on conn2, got %d", fk2)
	}

	var bt2 int
	if err := conn2.QueryRowContext(t.Context(), "PRAGMA busy_timeout;").Scan(&bt2); err != nil {
		t.Fatalf("failed to query busy_timeout on conn2: %v", err)
	}
	if bt2 != 5000 {
		t.Errorf("expected busy_timeout=5000 on conn2, got %d", bt2)
	}

	_, err = conn2.ExecContext(t.Context(), "INSERT INTO transactions (amount_cents, description, payment_method_id, category_id, tag_id, transacted_at) VALUES (100, 'test', 9999, 9999, 9999, '2026-10-01T12:00:00Z')")
	if err == nil {
		t.Errorf("expected foreign key violation on conn2, got nil")
	}
}

func TestOldDatabaseUpgrade(t *testing.T) {
	tempDir, err := os.MkdirTemp("", "ledger-old-db-test-*")
	if err != nil {
		t.Fatalf("failed to create temp dir: %v", err)
	}
	defer os.RemoveAll(tempDir)

	dbPath := filepath.Join(tempDir, "old_ledger.db")

	// Simulate old database before system_meta existed
	rawDB, err := InitDB(dbPath)
	if err != nil {
		t.Fatalf("failed to create initial db: %v", err)
	}

	// Drop system_meta and clear default seeds to simulate a custom old database
	if _, err := rawDB.Exec("DROP TABLE IF EXISTS system_meta;"); err != nil {
		t.Fatalf("failed to drop system_meta: %v", err)
	}
	if _, err := rawDB.Exec("DELETE FROM tags;"); err != nil {
		t.Fatalf("failed to clear tags: %v", err)
	}
	if _, err := rawDB.Exec("DELETE FROM categories;"); err != nil {
		t.Fatalf("failed to clear categories: %v", err)
	}
	if _, err := rawDB.Exec("DELETE FROM payment_methods;"); err != nil {
		t.Fatalf("failed to clear payment_methods: %v", err)
	}

	// User had custom data
	if _, err := rawDB.Exec("INSERT INTO payment_methods (name, sort_order) VALUES ('老用户自定义渠道', 1);"); err != nil {
		t.Fatalf("failed to insert custom method: %v", err)
	}
	if _, err := rawDB.Exec("INSERT INTO categories (name, sort_order) VALUES ('老用户专属分类', 1);"); err != nil {
		t.Fatalf("failed to insert custom category: %v", err)
	}
	rawDB.Close()

	// Now upgrade image/container: InitDB runs on old database
	upgradedDB, err := InitDB(dbPath)
	if err != nil {
		t.Fatalf("InitDB on old database failed: %v", err)
	}
	defer upgradedDB.Close()

	// Verify system_meta created
	var metaVal string
	err = upgradedDB.QueryRow("SELECT value FROM system_meta WHERE key = 'seed_initialized'").Scan(&metaVal)
	if err != nil {
		t.Fatalf("failed to query system_meta after upgrade: %v", err)
	}
	if metaVal != "true" {
		t.Errorf("expected seed_initialized='true', got '%s'", metaVal)
	}

	// Verify defaults were NOT reinjected
	var pmCount int
	if err := upgradedDB.QueryRow("SELECT COUNT(*) FROM payment_methods").Scan(&pmCount); err != nil {
		t.Fatalf("failed to count payment_methods: %v", err)
	}
	if pmCount != 1 {
		t.Errorf("expected only 1 custom payment method, got %d (defaults were wrongly reinjected)", pmCount)
	}

	var catCount int
	if err := upgradedDB.QueryRow("SELECT COUNT(*) FROM categories").Scan(&catCount); err != nil {
		t.Fatalf("failed to count categories: %v", err)
	}
	// 1 custom user category + 1 system repayment category ('债务偿还') + 1 system transfer category ('账户转账') = 3
	if catCount != 3 {
		t.Errorf("expected 3 categories (1 custom + 1 repayment + 1 transfer), got %d", catCount)
	}
	var defaultCatCount int
	if err := upgradedDB.QueryRow("SELECT COUNT(*) FROM categories WHERE name IN ('餐饮美食', '交通出行', '居家生活', '休闲娱乐', '职业收入')").Scan(&defaultCatCount); err != nil {
		t.Fatalf("failed to count default categories: %v", err)
	}
	if defaultCatCount != 0 {
		t.Errorf("expected 0 default categories reinjected, got %d", defaultCatCount)
	}
}

func TestPaymentMethodsMigration(t *testing.T) {
	tempDir, err := os.MkdirTemp("", "ledger-migration-test-*")
	if err != nil {
		t.Fatalf("failed to create temp dir: %v", err)
	}
	defer os.RemoveAll(tempDir)

	dbPath := filepath.Join(tempDir, "migration.db")

	// Construct an old database manually with old payment_methods schema (no type, initial_balance_cents, credit_limit_cents)
	rawDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("failed to open raw sqlite: %v", err)
	}

	oldSchema := `
	CREATE TABLE payment_methods (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT UNIQUE NOT NULL,
		sort_order INTEGER DEFAULT 0,
		created_at TEXT DEFAULT CURRENT_TIMESTAMP
	);
	CREATE TABLE categories (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT UNIQUE NOT NULL,
		sort_order INTEGER DEFAULT 0,
		created_at TEXT DEFAULT CURRENT_TIMESTAMP
	);
	CREATE TABLE system_meta (
		key TEXT PRIMARY KEY,
		value TEXT NOT NULL
	);
	INSERT INTO system_meta (key, value) VALUES ('seed_initialized', 'true');
	INSERT INTO payment_methods (name, sort_order) VALUES ('历史存量银行卡', 1);
	`
	if _, err := rawDB.Exec(oldSchema); err != nil {
		rawDB.Close()
		t.Fatalf("failed to create old schema: %v", err)
	}
	rawDB.Close()

	// Call InitDB to trigger hot migration on the old DB which already has seed_initialized = 'true'
	upgradedDB, err := InitDB(dbPath)
	if err != nil {
		t.Fatalf("InitDB failed on migration test: %v", err)
	}
	defer upgradedDB.Close()

	// Inspect table_info to confirm columns added
	rows, err := upgradedDB.Query("PRAGMA table_info(payment_methods)")
	if err != nil {
		t.Fatalf("failed to query table_info: %v", err)
	}
	defer rows.Close()

	hasType := false
	hasInitialBalance := false
	hasCreditLimit := false

	for rows.Next() {
		var cid int
		var name, colType string
		var notNull, pk int
		var dfltValue sql.NullString
		if err := rows.Scan(&cid, &name, &colType, &notNull, &dfltValue, &pk); err != nil {
			t.Fatalf("failed to scan table_info row: %v", err)
		}
		switch name {
		case "type":
			hasType = true
		case "initial_balance_cents":
			hasInitialBalance = true
		case "credit_limit_cents":
			hasCreditLimit = true
		}
	}

	if !hasType || !hasInitialBalance || !hasCreditLimit {
		t.Errorf("migration failed to add all columns: hasType=%v, hasInitBal=%v, hasCreditLimit=%v",
			hasType, hasInitialBalance, hasCreditLimit)
	}

	// Verify old row values
	var colType string
	var initBal, limit int64
	err = upgradedDB.QueryRow("SELECT type, initial_balance_cents, credit_limit_cents FROM payment_methods WHERE name = '历史存量银行卡'").
		Scan(&colType, &initBal, &limit)
	if err != nil {
		t.Fatalf("failed to query migrated row: %v", err)
	}

	if colType != "asset" {
		t.Errorf("expected default type 'asset', got '%s'", colType)
	}
	if initBal != 0 {
		t.Errorf("expected default initial_balance_cents 0, got %d", initBal)
	}
	if limit != 0 {
		t.Errorf("expected default credit_limit_cents 0, got %d", limit)
	}

	// Verify anti-resurrection: seed defaults not reinjected
	var pmCount int
	if err := upgradedDB.QueryRow("SELECT COUNT(*) FROM payment_methods").Scan(&pmCount); err != nil {
		t.Fatalf("failed to count payment_methods: %v", err)
	}
	if pmCount != 1 {
		t.Errorf("expected only 1 payment method, got %d (seeds were wrongly reinjected)", pmCount)
	}
}

func TestTransactionsMigration(t *testing.T) {
	tempDir, err := os.MkdirTemp("", "ledger-tx-migration-test-*")
	if err != nil {
		t.Fatalf("failed to create temp dir: %v", err)
	}
	defer os.RemoveAll(tempDir)

	dbPath := filepath.Join(tempDir, "migration.db")

	// Construct an old database manually with transactions schema without type and source_payment_method_id
	rawDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("failed to open raw db: %v", err)
	}

	oldSchema := `
	CREATE TABLE categories (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT UNIQUE NOT NULL,
		sort_order INTEGER DEFAULT 0,
		created_at TEXT DEFAULT CURRENT_TIMESTAMP
	);
	CREATE TABLE tags (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
		name TEXT NOT NULL,
		sort_order INTEGER DEFAULT 0,
		created_at TEXT DEFAULT CURRENT_TIMESTAMP
	);
	CREATE TABLE payment_methods (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT UNIQUE NOT NULL,
		sort_order INTEGER DEFAULT 0,
		type TEXT NOT NULL DEFAULT 'asset',
		initial_balance_cents INTEGER NOT NULL DEFAULT 0,
		credit_limit_cents INTEGER NOT NULL DEFAULT 0,
		created_at TEXT DEFAULT CURRENT_TIMESTAMP
	);
	CREATE TABLE transactions (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		amount_cents INTEGER NOT NULL,
		description TEXT NOT NULL,
		payment_method_id INTEGER NOT NULL REFERENCES payment_methods(id),
		category_id INTEGER NOT NULL REFERENCES categories(id),
		tag_id INTEGER NOT NULL REFERENCES tags(id),
		transacted_at TEXT NOT NULL,
		created_at TEXT DEFAULT CURRENT_TIMESTAMP
	);
	INSERT INTO categories (name, sort_order) VALUES ('餐饮', 1);
	INSERT INTO tags (category_id, name, sort_order) VALUES (1, '午餐', 1);
	INSERT INTO payment_methods (name, sort_order) VALUES ('招商银行', 1);
	INSERT INTO transactions (amount_cents, description, payment_method_id, category_id, tag_id, transacted_at)
	VALUES (-5000, '旧支出', 1, 1, 1, '2026-09-01T12:00:00Z');
	INSERT INTO transactions (amount_cents, description, payment_method_id, category_id, tag_id, transacted_at)
	VALUES (8000, '旧收入', 1, 1, 1, '2026-09-02T12:00:00Z');
	`
	if _, err := rawDB.Exec(oldSchema); err != nil {
		t.Fatalf("failed to create old schema: %v", err)
	}
	rawDB.Close()

	// Upgrade via InitDB
	upgradedDB, err := InitDB(dbPath)
	if err != nil {
		t.Fatalf("InitDB failed to upgrade: %v", err)
	}
	defer upgradedDB.Close()

	// Verify columns exist
	rows, err := upgradedDB.Query("PRAGMA table_info(transactions)")
	if err != nil {
		t.Fatalf("failed to query table_info: %v", err)
	}
	defer rows.Close()

	hasType := false
	hasSourcePM := false
	hasRefundedAt := false
	for rows.Next() {
		var cid int
		var name, colType string
		var notNull, pk int
		var dfltValue sql.NullString
		if err := rows.Scan(&cid, &name, &colType, &notNull, &dfltValue, &pk); err != nil {
			t.Fatalf("failed to scan table_info: %v", err)
		}
		if name == "type" {
			hasType = true
		}
		if name == "source_payment_method_id" {
			hasSourcePM = true
		}
		if name == "refunded_at" {
			hasRefundedAt = true
		}
	}
	if !hasType || !hasSourcePM || !hasRefundedAt {
		t.Fatalf("transactions columns missing: hasType=%v, hasSourcePM=%v, hasRefundedAt=%v", hasType, hasSourcePM, hasRefundedAt)
	}

	// 存量行数不变，且补列的退款状态为空
	var txCount int
	if err := upgradedDB.QueryRow("SELECT COUNT(*) FROM transactions").Scan(&txCount); err != nil {
		t.Fatalf("failed to count transactions: %v", err)
	}
	if txCount != 2 {
		t.Errorf("expected 2 surviving transactions, got %d", txCount)
	}
	var refundedAt sql.NullString
	if err := upgradedDB.QueryRow("SELECT refunded_at FROM transactions WHERE description = '旧支出'").Scan(&refundedAt); err != nil {
		t.Fatalf("failed to query refunded_at: %v", err)
	}
	if refundedAt.Valid {
		t.Errorf("expected legacy row to have NULL refunded_at, got %q", refundedAt.String)
	}

	// Verify backfilled type values
	var expType, incType string
	if err := upgradedDB.QueryRow("SELECT type FROM transactions WHERE description = '旧支出'").Scan(&expType); err != nil {
		t.Fatalf("failed to query old expense: %v", err)
	}
	if expType != "expense" {
		t.Errorf("expected 'expense' for negative amount, got '%s'", expType)
	}
	if err := upgradedDB.QueryRow("SELECT type FROM transactions WHERE description = '旧收入'").Scan(&incType); err != nil {
		t.Fatalf("failed to query old income: %v", err)
	}
	if incType != "income" {
		t.Errorf("expected 'income' for positive amount, got '%s'", incType)
	}

	// Verify system repayment category and tag injected
	var sysCatID, sysTagID string
	if err := upgradedDB.QueryRow("SELECT value FROM system_meta WHERE key = 'system_category_repayment_id'").Scan(&sysCatID); err != nil {
		t.Fatalf("failed to query system_category_repayment_id: %v", err)
	}
	if err := upgradedDB.QueryRow("SELECT value FROM system_meta WHERE key = 'system_tag_repayment_id'").Scan(&sysTagID); err != nil {
		t.Fatalf("failed to query system_tag_repayment_id: %v", err)
	}
	if sysCatID == "" || sysTagID == "" {
		t.Errorf("system IDs empty: catID=%s, tagID=%s", sysCatID, sysTagID)
	}
}

func TestCategoriesMigration(t *testing.T) {
	tempDir, err := os.MkdirTemp("", "ledger-cat-migration-test-*")
	if err != nil {
		t.Fatalf("failed to create temp dir: %v", err)
	}
	defer os.RemoveAll(tempDir)

	dbPath := filepath.Join(tempDir, "cat_migration.db")

	// Construct an old database manually with old categories schema (no type)
	rawDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("failed to open raw db: %v", err)
	}

	oldSchema := `
	CREATE TABLE categories (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT UNIQUE NOT NULL,
		sort_order INTEGER DEFAULT 0,
		created_at TEXT DEFAULT CURRENT_TIMESTAMP
	);
	CREATE TABLE tags (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
		name TEXT NOT NULL,
		sort_order INTEGER DEFAULT 0,
		created_at TEXT DEFAULT CURRENT_TIMESTAMP
	);
	CREATE TABLE payment_methods (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT UNIQUE NOT NULL,
		sort_order INTEGER DEFAULT 0,
		created_at TEXT DEFAULT CURRENT_TIMESTAMP
	);
	CREATE TABLE system_meta (
		key TEXT PRIMARY KEY,
		value TEXT NOT NULL
	);
	INSERT INTO system_meta (key, value) VALUES ('seed_initialized', 'true');
	INSERT INTO categories (name, sort_order) VALUES ('餐饮美食', 1);
	INSERT INTO categories (name, sort_order) VALUES ('职业收入', 5);
	INSERT INTO categories (name, sort_order) VALUES ('债务偿还', 999);
	`
	if _, err := rawDB.Exec(oldSchema); err != nil {
		rawDB.Close()
		t.Fatalf("failed to create old schema: %v", err)
	}
	rawDB.Close()

	// Upgrade via InitDB
	upgradedDB, err := InitDB(dbPath)
	if err != nil {
		t.Fatalf("InitDB failed to upgrade: %v", err)
	}
	defer upgradedDB.Close()

	// Verify columns exist
	rows, err := upgradedDB.Query("PRAGMA table_info(categories)")
	if err != nil {
		t.Fatalf("failed to query table_info: %v", err)
	}
	defer rows.Close()

	hasType := false
	hasExcludeFromStats := false
	for rows.Next() {
		var cid int
		var name, colType string
		var notNull, pk int
		var dfltValue sql.NullString
		if err := rows.Scan(&cid, &name, &colType, &notNull, &dfltValue, &pk); err != nil {
			t.Fatalf("failed to scan table_info: %v", err)
		}
		switch name {
		case "type":
			hasType = true
		case "exclude_from_stats":
			hasExcludeFromStats = true
		}
	}
	if !hasType {
		t.Fatalf("categories table missing type column")
	}
	if !hasExcludeFromStats {
		t.Fatalf("categories table missing exclude_from_stats column")
	}

	var upgradedCatCount, upgradedIncluded, upgradedSystemExcluded int
	if err := upgradedDB.QueryRow("SELECT COUNT(*) FROM categories").Scan(&upgradedCatCount); err != nil {
		t.Fatalf("failed to count categories: %v", err)
	}
	if err := upgradedDB.QueryRow("SELECT COUNT(*) FROM categories WHERE exclude_from_stats = 0").Scan(&upgradedIncluded); err != nil {
		t.Fatalf("failed to query exclude_from_stats: %v", err)
	}
	if err := upgradedDB.QueryRow("SELECT COUNT(*) FROM categories WHERE type = 'system' AND exclude_from_stats = 1").Scan(&upgradedSystemExcluded); err != nil {
		t.Fatalf("failed to query system category exclusion: %v", err)
	}
	if upgradedSystemExcluded != 2 || upgradedIncluded != upgradedCatCount-upgradedSystemExcluded {
		t.Errorf("unexpected category scope after upgrade: total=%d included=%d systemExcluded=%d", upgradedCatCount, upgradedIncluded, upgradedSystemExcluded)
	}

	// Verify backfilled type values
	var foodType, incType, repType, transType string
	if err := upgradedDB.QueryRow("SELECT type FROM categories WHERE name = '餐饮美食'").Scan(&foodType); err != nil {
		t.Fatalf("failed to query 餐饮美食: %v", err)
	}
	if foodType != "expense" {
		t.Errorf("expected default 'expense' for 餐饮美食, got '%s'", foodType)
	}

	if err := upgradedDB.QueryRow("SELECT type FROM categories WHERE name = '职业收入'").Scan(&incType); err != nil {
		t.Fatalf("failed to query 职业收入: %v", err)
	}
	if incType != "income" {
		t.Errorf("expected 'income' for 职业收入, got '%s'", incType)
	}

	if err := upgradedDB.QueryRow("SELECT type FROM categories WHERE name = '债务偿还'").Scan(&repType); err != nil {
		t.Fatalf("failed to query 债务偿还: %v", err)
	}
	if repType != "system" {
		t.Errorf("expected 'system' for 债务偿还, got '%s'", repType)
	}

	if err := upgradedDB.QueryRow("SELECT type FROM categories WHERE name = '账户转账'").Scan(&transType); err != nil {
		t.Fatalf("failed to query 账户转账: %v", err)
	}
	if transType != "system" {
		t.Errorf("expected 'system' for 账户转账, got '%s'", transType)
	}

	// Verify system transfer category and tag injected into system_meta
	var sysCatID, sysTagID string
	if err := upgradedDB.QueryRow("SELECT value FROM system_meta WHERE key = 'system_category_transfer_id'").Scan(&sysCatID); err != nil {
		t.Fatalf("failed to query system_category_transfer_id: %v", err)
	}
	if err := upgradedDB.QueryRow("SELECT value FROM system_meta WHERE key = 'system_tag_transfer_id'").Scan(&sysTagID); err != nil {
		t.Fatalf("failed to query system_tag_transfer_id: %v", err)
	}
	if sysCatID == "" || sysTagID == "" {
		t.Errorf("transfer system IDs empty: catID=%s, tagID=%s", sysCatID, sysTagID)
	}

	// User corrects 职业收入 to 'expense'
	if _, err := upgradedDB.Exec("UPDATE categories SET type = 'expense' WHERE name = '职业收入'"); err != nil {
		t.Fatalf("failed to update 职业收入 to expense: %v", err)
	}
	upgradedDB.Close()

	// Simulate subsequent reboot: verify user correction is preserved and NOT overwritten
	rebootDB, err := InitDB(dbPath)
	if err != nil {
		t.Fatalf("InitDB failed on reboot: %v", err)
	}
	defer rebootDB.Close()

	var afterRebootIncType string
	if err := rebootDB.QueryRow("SELECT type FROM categories WHERE name = '职业收入'").Scan(&afterRebootIncType); err != nil {
		t.Fatalf("failed to query 职业收入 after reboot: %v", err)
	}
	if afterRebootIncType != "expense" {
		t.Errorf("expected 'expense' after reboot (user correction preserved), got '%s'", afterRebootIncType)
	}
}

func TestOldDatabaseWithCustomTransferCategoryUpgrade(t *testing.T) {
	tempDir, err := os.MkdirTemp("", "ledger-custom-transfer-test-*")
	if err != nil {
		t.Fatalf("failed to create temp dir: %v", err)
	}
	defer os.RemoveAll(tempDir)

	dbPath := filepath.Join(tempDir, "old_custom_transfer.db")

	rawDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("failed to open raw sqlite: %v", err)
	}

	oldSchema := `
	CREATE TABLE categories (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT UNIQUE NOT NULL,
		sort_order INTEGER DEFAULT 0,
		created_at TEXT DEFAULT CURRENT_TIMESTAMP
	);
	CREATE TABLE tags (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
		name TEXT NOT NULL,
		sort_order INTEGER DEFAULT 0,
		created_at TEXT DEFAULT CURRENT_TIMESTAMP
	);
	CREATE TABLE payment_methods (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT UNIQUE NOT NULL,
		sort_order INTEGER DEFAULT 0,
		created_at TEXT DEFAULT CURRENT_TIMESTAMP
	);
	CREATE TABLE transactions (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		amount_cents INTEGER NOT NULL,
		description TEXT NOT NULL,
		payment_method_id INTEGER NOT NULL REFERENCES payment_methods(id) ON DELETE RESTRICT,
		category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
		tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE RESTRICT,
		transacted_at TEXT NOT NULL,
		type TEXT NOT NULL DEFAULT 'expense',
		created_at TEXT DEFAULT CURRENT_TIMESTAMP
	);
	CREATE TABLE system_meta (
		key TEXT PRIMARY KEY,
		value TEXT NOT NULL
	);
	INSERT INTO system_meta (key, value) VALUES ('seed_initialized', 'true');
	-- Old user had created their own '账户转账' category before the feature existed
	INSERT INTO categories (name, sort_order) VALUES ('账户转账', 10);
	INSERT INTO payment_methods (name, sort_order) VALUES ('旧银行卡', 1);
	INSERT INTO tags (category_id, name, sort_order) VALUES (1, '旧标签', 1);
	INSERT INTO transactions (amount_cents, description, payment_method_id, category_id, tag_id, transacted_at, type)
	VALUES (-1200, '历史转账支出', 1, 1, 1, '2026-09-01T12:00:00Z', 'expense');
	`
	if _, err := rawDB.Exec(oldSchema); err != nil {
		rawDB.Close()
		t.Fatalf("failed to create old schema: %v", err)
	}
	rawDB.Close()

	upgradedDB, err := InitDB(dbPath)
	if err != nil {
		t.Fatalf("InitDB failed to upgrade: %v", err)
	}
	defer upgradedDB.Close()

	var transType string
	if err := upgradedDB.QueryRow("SELECT type FROM categories WHERE name = '账户转账'").Scan(&transType); err != nil {
		t.Fatalf("failed to query 账户转账: %v", err)
	}
	if transType != "system" {
		t.Errorf("expected 'system' for pre-existing 账户转账, got '%s'", transType)
	}

	var sysCatID string
	if err := upgradedDB.QueryRow("SELECT value FROM system_meta WHERE key = 'system_category_transfer_id'").Scan(&sysCatID); err != nil {
		t.Fatalf("failed to query system_category_transfer_id: %v", err)
	}
	if sysCatID != "1" {
		t.Errorf("expected system_category_transfer_id to match user's category (1), got %s", sysCatID)
	}

	var excluded int
	if err := upgradedDB.QueryRow("SELECT exclude_from_stats FROM categories WHERE name = '账户转账'").Scan(&excluded); err != nil {
		t.Fatalf("failed to query exclude_from_stats: %v", err)
	}
	if excluded != 1 {
		t.Errorf("expected pre-existing 账户转账 to be excluded from stats, got %d", excluded)
	}

	// The legacy expense under the converted category must not enter stats.
	var countedLegacy, totalLegacy int
	if err := upgradedDB.QueryRow(`
		SELECT COUNT(*) FROM transactions t
		JOIN categories c ON c.id = t.category_id
		WHERE c.exclude_from_stats = 0
	`).Scan(&countedLegacy); err != nil {
		t.Fatalf("failed to count legacy transactions in stats: %v", err)
	}
	if countedLegacy != 0 {
		t.Errorf("expected legacy expense under 账户转账 to be excluded from stats, got %d counted", countedLegacy)
	}
	if err := upgradedDB.QueryRow("SELECT COUNT(*) FROM transactions").Scan(&totalLegacy); err != nil {
		t.Fatalf("failed to count legacy transactions: %v", err)
	}
	if totalLegacy != 1 {
		t.Errorf("expected legacy transaction preserved, got %d", totalLegacy)
	}
}

func TestSubscriptionTables(t *testing.T) {
	tempDir, err := os.MkdirTemp("", "ledger-subscription-db-test-*")
	if err != nil {
		t.Fatalf("failed to create temp dir: %v", err)
	}
	defer os.RemoveAll(tempDir)

	dbPath := filepath.Join(tempDir, "subscriptions.db")
	database, err := InitDB(dbPath)
	if err != nil {
		t.Fatalf("InitDB failed: %v", err)
	}

	for _, table := range []string{"subscription_groups", "subscriptions"} {
		var count int
		if err := database.QueryRow("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?", table).Scan(&count); err != nil {
			t.Fatalf("failed to inspect %s: %v", table, err)
		}
		if count != 1 {
			t.Fatalf("expected table %s to exist", table)
		}
	}

	res, err := database.Exec("INSERT INTO subscription_groups (name, sort_order) VALUES ('影音娱乐', 1)")
	if err != nil {
		t.Fatalf("failed to insert group: %v", err)
	}
	groupID, _ := res.LastInsertId()

	res, err = database.Exec("INSERT INTO subscriptions (group_id, name, amount_cents, billing_day) VALUES (?, 'Netflix', 6800, 15)", groupID)
	if err != nil {
		t.Fatalf("failed to insert subscription: %v", err)
	}
	subID, _ := res.LastInsertId()

	// Group deletion detaches its subscriptions instead of cascading.
	if _, err := database.Exec("DELETE FROM subscription_groups WHERE id = ?", groupID); err != nil {
		t.Fatalf("failed to delete group: %v", err)
	}
	var remainingGroup sql.NullInt64
	if err := database.QueryRow("SELECT group_id FROM subscriptions WHERE id = ?", subID).Scan(&remainingGroup); err != nil {
		t.Fatalf("expected subscription to survive group deletion: %v", err)
	}
	if remainingGroup.Valid {
		t.Errorf("expected group_id NULL after group deletion, got %d", remainingGroup.Int64)
	}

	// Constraints reject invalid billing days and statuses.
	for _, stmt := range []string{
		"INSERT INTO subscriptions (name, amount_cents, billing_day) VALUES ('bad day 0', 100, 0)",
		"INSERT INTO subscriptions (name, amount_cents, billing_day) VALUES ('bad day 32', 100, 32)",
		"INSERT INTO subscriptions (name, amount_cents, billing_day, status) VALUES ('bad status', 100, 1, 'archived')",
		"INSERT INTO subscriptions (name, amount_cents, billing_day) VALUES ('bad amount', 0, 1)",
	} {
		if _, err := database.Exec(stmt); err == nil {
			t.Errorf("expected constraint rejection for %q", stmt)
		}
	}

	// Group names are unique case-insensitively.
	if _, err := database.Exec("INSERT INTO subscription_groups (name) VALUES ('Apple')"); err != nil {
		t.Fatalf("failed to insert Apple group: %v", err)
	}
	if _, err := database.Exec("INSERT INTO subscription_groups (name) VALUES ('apple')"); err == nil {
		t.Error("expected case-insensitive unique rejection for group name")
	}
	database.Close()

	// Re-running InitDB keeps tables and data idempotent.
	rebootDB, err := InitDB(dbPath)
	if err != nil {
		t.Fatalf("second InitDB failed: %v", err)
	}
	defer rebootDB.Close()

	var groupCount, subCount int
	if err := rebootDB.QueryRow("SELECT COUNT(*) FROM subscription_groups").Scan(&groupCount); err != nil {
		t.Fatalf("failed to count groups: %v", err)
	}
	if groupCount != 1 {
		t.Errorf("expected 1 group after re-init, got %d", groupCount)
	}
	if err := rebootDB.QueryRow("SELECT COUNT(*) FROM subscriptions").Scan(&subCount); err != nil {
		t.Fatalf("failed to count subscriptions: %v", err)
	}
	if subCount != 1 {
		t.Errorf("expected 1 subscription after re-init, got %d", subCount)
	}
}

func TestSubscriptionTablesUpgrade(t *testing.T) {
	tempDir, err := os.MkdirTemp("", "ledger-subscription-upgrade-test-*")
	if err != nil {
		t.Fatalf("failed to create temp dir: %v", err)
	}
	defer os.RemoveAll(tempDir)

	dbPath := filepath.Join(tempDir, "old_ledger.db")

	// Database created before subscriptions existed, with live records.
	rawDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("failed to open raw sqlite: %v", err)
	}
	oldSchema := `
	CREATE TABLE categories (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT UNIQUE NOT NULL,
		sort_order INTEGER DEFAULT 0,
		created_at TEXT DEFAULT CURRENT_TIMESTAMP
	);
	CREATE TABLE tags (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
		name TEXT NOT NULL,
		sort_order INTEGER DEFAULT 0,
		created_at TEXT DEFAULT CURRENT_TIMESTAMP
	);
	CREATE TABLE payment_methods (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT UNIQUE NOT NULL,
		sort_order INTEGER DEFAULT 0,
		created_at TEXT DEFAULT CURRENT_TIMESTAMP
	);
	CREATE TABLE transactions (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		amount_cents INTEGER NOT NULL,
		description TEXT NOT NULL,
		payment_method_id INTEGER NOT NULL REFERENCES payment_methods(id) ON DELETE RESTRICT,
		category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
		tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE RESTRICT,
		transacted_at TEXT NOT NULL,
		type TEXT NOT NULL DEFAULT 'expense',
		created_at TEXT DEFAULT CURRENT_TIMESTAMP
	);
	INSERT INTO categories (name, sort_order) VALUES ('餐饮美食', 1);
	INSERT INTO tags (category_id, name, sort_order) VALUES (1, '午餐', 1);
	INSERT INTO payment_methods (name, sort_order) VALUES ('旧银行卡', 1);
	INSERT INTO transactions (amount_cents, description, payment_method_id, category_id, tag_id, transacted_at)
	VALUES (-2500, '旧账单', 1, 1, 1, '2026-09-01T12:00:00Z');
	`
	if _, err := rawDB.Exec(oldSchema); err != nil {
		rawDB.Close()
		t.Fatalf("failed to create old schema: %v", err)
	}
	rawDB.Close()

	upgradedDB, err := InitDB(dbPath)
	if err != nil {
		t.Fatalf("InitDB failed to upgrade: %v", err)
	}
	defer upgradedDB.Close()

	for _, table := range []string{"subscription_groups", "subscriptions"} {
		var count int
		if err := upgradedDB.QueryRow("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?", table).Scan(&count); err != nil {
			t.Fatalf("failed to inspect %s: %v", table, err)
		}
		if count != 1 {
			t.Fatalf("expected table %s after upgrade", table)
		}
	}

	var txCount, pmCount int
	if err := upgradedDB.QueryRow("SELECT COUNT(*) FROM transactions").Scan(&txCount); err != nil {
		t.Fatalf("failed to count transactions: %v", err)
	}
	if txCount != 1 {
		t.Errorf("expected legacy transaction preserved, got %d", txCount)
	}
	if err := upgradedDB.QueryRow("SELECT COUNT(*) FROM payment_methods").Scan(&pmCount); err != nil {
		t.Fatalf("failed to count payment methods: %v", err)
	}
	if pmCount != 1 {
		t.Errorf("expected legacy payment method preserved, got %d", pmCount)
	}
}
