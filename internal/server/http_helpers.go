package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"log"
	"math"
	"net/http"
	"strconv"
	"strings"
)

const (
	maxJSONBodyBytes     int64 = 1 << 20 // 1 MiB
	maxSyncPushBodyBytes int64 = 5 << 20 // 5 MiB
	maxAmountYuan              = 1e12    // 1 trillion yuan safely avoids int64 cent overflow
)

// Version is injected at build time via -ldflags "-X ledger/internal/server.Version=...".
var Version = "dev"

type rowScanner interface {
	Scan(dest ...any) error
}

// ResponseBuffer is a lightweight in-process http.ResponseWriter used for internal
// dispatch (offline sync replay and mobile export) without importing net/http/httptest.
type ResponseBuffer struct {
	header http.Header
	Code   int
	Body   bytes.Buffer
}

func NewResponseBuffer() *ResponseBuffer {
	return &ResponseBuffer{
		header: make(http.Header),
		Code:   http.StatusOK,
	}
}

func (b *ResponseBuffer) Header() http.Header { return b.header }

func (b *ResponseBuffer) WriteHeader(code int) {
	b.Code = code
}

func (b *ResponseBuffer) Write(p []byte) (int, error) {
	return b.Body.Write(p)
}

func writeJSON(w http.ResponseWriter, statusCode int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(statusCode)
	_ = json.NewEncoder(w).Encode(data)
}

func writeJSONError(w http.ResponseWriter, statusCode int, message string) {
	writeJSON(w, statusCode, map[string]string{"error": message})
}

func writeHandlerErr(w http.ResponseWriter, err error, fallback string) {
	var brErr *badRequestError
	if errors.As(err, &brErr) {
		writeJSONError(w, http.StatusBadRequest, brErr.Error())
		return
	}
	log.Printf("[server error] %s: %v", fallback, err)
	writeJSONError(w, http.StatusInternalServerError, fallback)
}

func isUniqueConstraintError(err error) bool {
	if err == nil {
		return false
	}
	return strings.Contains(strings.ToLower(err.Error()), "unique")
}

type badRequestError struct {
	msg string
}

func (e *badRequestError) Error() string { return e.msg }

func badRequest(msg string) error { return &badRequestError{msg: msg} }

func decodeJSONBody(w http.ResponseWriter, r *http.Request, maxBytes int64, dst any) error {
	if r.Body == nil {
		return badRequest("invalid request body")
	}
	limited := http.MaxBytesReader(w, r.Body, maxBytes)
	if err := json.NewDecoder(limited).Decode(dst); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			return badRequest("request body too large")
		}
		return badRequest("invalid request body")
	}
	return nil
}

func decodeOptionalJSONBody(w http.ResponseWriter, r *http.Request, maxBytes int64, dst any) error {
	if r.Body == nil || r.ContentLength == 0 {
		return nil
	}
	limited := http.MaxBytesReader(w, r.Body, maxBytes)
	if err := json.NewDecoder(limited).Decode(dst); err != nil {
		if errors.Is(err, io.EOF) {
			return nil
		}
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			return badRequest("request body too large")
		}
		return badRequest("invalid request body")
	}
	return nil
}

func parsePathID(r *http.Request, name string) (int64, error) {
	id, err := strconv.ParseInt(r.PathValue(name), 10, 64)
	if err != nil || id <= 0 {
		return 0, badRequest("invalid id")
	}
	return id, nil
}

func toCentsChecked(v float64, allowNegative bool) (int64, error) {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0, badRequest("amount must be a finite number")
	}
	if !allowNegative && v < 0 {
		return 0, badRequest("amount cannot be negative")
	}
	if math.Abs(v) > maxAmountYuan {
		return 0, badRequest("amount exceeds supported range")
	}
	return int64(math.Round(v * 100)), nil
}

func uniquePositiveIDs(ids []int64, maxLen int) ([]int64, error) {
	if len(ids) == 0 || len(ids) > maxLen {
		return nil, badRequest("ids must contain between 1 and 500 positive integers")
	}
	unique := make([]int64, 0, len(ids))
	seen := make(map[int64]struct{}, len(ids))
	for _, id := range ids {
		if id <= 0 {
			return nil, badRequest("ids must contain positive integers")
		}
		if _, ok := seen[id]; !ok {
			seen[id] = struct{}{}
			unique = append(unique, id)
		}
	}
	return unique, nil
}

// buildFTS5TrigramQuery quotes the user query as a literal phrase for FTS5 trigram matching.
func buildFTS5TrigramQuery(raw string) string {
	return `"` + strings.ReplaceAll(raw, `"`, `""`) + `"`
}

// csvSafeCell neutralizes spreadsheet formula injection on text fields.
func csvSafeCell(s string) string {
	if s == "" {
		return s
	}
	switch s[0] {
	case '=', '+', '-', '@', '\t', '\r':
		return "'" + s
	default:
		return s
	}
}
