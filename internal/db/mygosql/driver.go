package mygosql

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"io"
	"sync"
	"time"

	"github.com/egoist/mygo/plugins/sqlite"
)

var errRollbackSentinel = errors.New("mygosql: rollback")

// Open opens a database/sql DB backed by MyGo's plugins/sqlite native module.
// Every statement must be a single SQL statement (no multi-statement scripts).
func Open(path string) (*sql.DB, error) {
	return sql.OpenDB(&connector{path: path}), nil
}

type connector struct {
	path string
}

func (c *connector) Connect(ctx context.Context) (driver.Conn, error) {
	db, err := sqlite.Open(ctx, c.path, sqlite.OpenOptions{
		BusyTimeout: 5 * time.Second,
	})
	if err != nil {
		return nil, err
	}
	return &conn{db: db}, nil
}

func (c *connector) Driver() driver.Driver { return &drv{} }

type drv struct{}

func (d *drv) Open(name string) (driver.Conn, error) {
	return (&connector{path: name}).Connect(context.Background())
}

type txReq struct {
	isQuery bool
	query   string
	args    []any
	finish  string // "", "commit", "rollback"
	reply   chan txResp
}

type txResp struct {
	res  sqlite.Result
	rows sqlite.Rows
	err  error
}

type activeTx struct {
	mu     sync.Mutex
	reqCh  chan txReq
	doneCh chan error
	done   chan struct{}
	closed bool
}

func (a *activeTx) send(req txReq) (txResp, error) {
	a.mu.Lock()
	if a.closed {
		a.mu.Unlock()
		return txResp{}, driver.ErrBadConn
	}
	select {
	case a.reqCh <- req:
	case <-a.done:
		a.mu.Unlock()
		return txResp{}, driver.ErrBadConn
	}
	a.mu.Unlock()
	select {
	case resp := <-req.reply:
		return resp, nil
	case <-a.done:
		return txResp{}, driver.ErrBadConn
	}
}

type conn struct {
	mu sync.Mutex
	db *sqlite.DB
	tx *activeTx
}

func (c *conn) Prepare(query string) (driver.Stmt, error) {
	return &stmt{c: c, query: query}, nil
}

func (c *conn) PrepareContext(_ context.Context, query string) (driver.Stmt, error) {
	return &stmt{c: c, query: query}, nil
}

func (c *conn) Close() error {
	c.mu.Lock()
	tx := c.tx
	c.tx = nil
	db := c.db
	c.db = nil
	c.mu.Unlock()

	if tx != nil {
		_ = tx.finish("rollback")
	}
	if db != nil {
		return db.Close()
	}
	return nil
}

func (c *conn) Ping(ctx context.Context) error {
	c.mu.Lock()
	db := c.db
	c.mu.Unlock()
	if db == nil {
		return driver.ErrBadConn
	}
	_, err := db.Query(ctx, "SELECT 1")
	return err
}

func (c *conn) Begin() (driver.Tx, error) {
	return c.BeginTx(context.Background(), driver.TxOptions{})
}

func (c *conn) BeginTx(ctx context.Context, _ driver.TxOptions) (driver.Tx, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.db == nil {
		return nil, driver.ErrBadConn
	}
	if c.tx != nil {
		return nil, errors.New("mygosql: transaction already active")
	}

	reqCh := make(chan txReq)
	doneCh := make(chan error, 1)
	done := make(chan struct{})
	startedCh := make(chan error, 1)

	go func() {
		defer close(done)
		started := false
		err := c.db.TransactionFunc(ctx, func(stx *sqlite.Tx) error {
			started = true
			startedCh <- nil
			for req := range reqCh {
				switch req.finish {
				case "commit":
					return nil
				case "rollback":
					return errRollbackSentinel
				}
				if req.isQuery {
					rows, qErr := stx.Query(req.query, req.args...)
					req.reply <- txResp{rows: rows, err: qErr}
				} else {
					res, eErr := stx.Execute(req.query, req.args...)
					req.reply <- txResp{res: res, err: eErr}
				}
			}
			return errRollbackSentinel
		})
		if !started {
			startedCh <- err
		}
		if errors.Is(err, errRollbackSentinel) {
			doneCh <- nil
		} else {
			doneCh <- err
		}
	}()

	if err := <-startedCh; err != nil {
		return nil, err
	}

	atx := &activeTx{reqCh: reqCh, doneCh: doneCh, done: done}
	c.tx = atx
	return &sqlTx{c: c, atx: atx}, nil
}

func (a *activeTx) finish(kind string) error {
	a.mu.Lock()
	if a.closed {
		a.mu.Unlock()
		return nil
	}
	a.closed = true
	select {
	case a.reqCh <- txReq{finish: kind}:
	case <-a.done:
	}
	close(a.reqCh)
	a.mu.Unlock()
	return <-a.doneCh
}

type sqlTx struct {
	c   *conn
	atx *activeTx
}

func (t *sqlTx) Commit() error {
	t.c.mu.Lock()
	if t.c.tx == t.atx {
		t.c.tx = nil
	}
	t.c.mu.Unlock()
	return t.atx.finish("commit")
}

func (t *sqlTx) Rollback() error {
	t.c.mu.Lock()
	if t.c.tx == t.atx {
		t.c.tx = nil
	}
	t.c.mu.Unlock()
	return t.atx.finish("rollback")
}

func (c *conn) ExecContext(ctx context.Context, query string, args []driver.NamedValue) (driver.Result, error) {
	c.mu.Lock()
	db := c.db
	tx := c.tx
	c.mu.Unlock()

	if db == nil {
		return nil, driver.ErrBadConn
	}
	goArgs, err := convertArgs(args)
	if err != nil {
		return nil, err
	}
	if tx != nil {
		reply := make(chan txResp, 1)
		resp, err := tx.send(txReq{isQuery: false, query: query, args: goArgs, reply: reply})
		if err != nil {
			return nil, err
		}
		if resp.err != nil {
			return nil, resp.err
		}
		return execResult(resp.res), nil
	}
	res, err := db.Execute(ctx, query, goArgs...)
	if err != nil {
		return nil, err
	}
	return execResult(res), nil
}

func (c *conn) QueryContext(ctx context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	c.mu.Lock()
	db := c.db
	tx := c.tx
	c.mu.Unlock()

	if db == nil {
		return nil, driver.ErrBadConn
	}
	goArgs, err := convertArgs(args)
	if err != nil {
		return nil, err
	}
	if tx != nil {
		reply := make(chan txResp, 1)
		resp, err := tx.send(txReq{isQuery: true, query: query, args: goArgs, reply: reply})
		if err != nil {
			return nil, err
		}
		if resp.err != nil {
			return nil, resp.err
		}
		return &rowsIter{cols: resp.rows.Columns, vals: resp.rows.Values}, nil
	}
	rows, err := db.Query(ctx, query, goArgs...)
	if err != nil {
		return nil, err
	}
	return &rowsIter{cols: rows.Columns, vals: rows.Values}, nil
}

type stmt struct {
	c     *conn
	query string
}

func (s *stmt) Close() error  { return nil }
func (s *stmt) NumInput() int { return -1 }

func (s *stmt) Exec(args []driver.Value) (driver.Result, error) {
	return s.c.ExecContext(context.Background(), s.query, valuesToNamed(args))
}

func (s *stmt) ExecContext(ctx context.Context, args []driver.NamedValue) (driver.Result, error) {
	return s.c.ExecContext(ctx, s.query, args)
}

func (s *stmt) Query(args []driver.Value) (driver.Rows, error) {
	return s.c.QueryContext(context.Background(), s.query, valuesToNamed(args))
}

func (s *stmt) QueryContext(ctx context.Context, args []driver.NamedValue) (driver.Rows, error) {
	return s.c.QueryContext(ctx, s.query, args)
}

type execResult sqlite.Result

func (r execResult) LastInsertId() (int64, error) { return r.LastInsertID, nil }
func (r execResult) RowsAffected() (int64, error) { return r.Changes, nil }

type rowsIter struct {
	cols []string
	vals [][]any
	idx  int
}

func (r *rowsIter) Columns() []string { return r.cols }
func (r *rowsIter) Close() error      { return nil }

func (r *rowsIter) Next(dest []driver.Value) error {
	if r.idx >= len(r.vals) {
		return io.EOF
	}
	row := r.vals[r.idx]
	r.idx++
	for i := range dest {
		if i < len(row) {
			dest[i] = row[i]
		} else {
			dest[i] = nil
		}
	}
	return nil
}

func valuesToNamed(args []driver.Value) []driver.NamedValue {
	named := make([]driver.NamedValue, len(args))
	for i, v := range args {
		named[i] = driver.NamedValue{Ordinal: i + 1, Value: v}
	}
	return named
}

func convertArgs(args []driver.NamedValue) ([]any, error) {
	out := make([]any, len(args))
	for i, a := range args {
		switch v := a.Value.(type) {
		case nil, int64, float64, bool, string, []byte:
			out[i] = v
		case time.Time:
			out[i] = v.Format(time.RFC3339Nano)
		default:
			return nil, fmt.Errorf("mygosql: unsupported arg type %T", a.Value)
		}
	}
	return out, nil
}
