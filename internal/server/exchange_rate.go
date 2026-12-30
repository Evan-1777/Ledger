package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net/http"
	"time"
)

type ExchangeRate struct {
	USDCNY    float64 `json:"usd_cny"`
	UpdatedAt *string `json:"updated_at"`
	Source    string  `json:"source"`
}

const defaultUSDCNY = 7.25

func validUSDCNY(rate float64) bool { return rate >= 1 && rate <= 100 }

func (s *Server) readExchangeRate(ctx context.Context) (ExchangeRate, error) {
	var rate ExchangeRate
	err := s.db.QueryRowContext(ctx, `SELECT
   COALESCE(MAX(value) FILTER (WHERE key = 'usd_cny_rate'), ?),
   MAX(value) FILTER (WHERE key = 'usd_cny_updated_at'),
   COALESCE(MAX(value) FILTER (WHERE key = 'usd_cny_source'), 'default')
 FROM system_meta WHERE key IN ('usd_cny_rate', 'usd_cny_updated_at', 'usd_cny_source')`, defaultUSDCNY).
		Scan(&rate.USDCNY, &rate.UpdatedAt, &rate.Source)
	return rate, err
}

func (s *Server) handleGetExchangeRate(w http.ResponseWriter, r *http.Request) {
	rate, err := s.readExchangeRate(r.Context())
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to read exchange rate")
		return
	}
	writeJSON(w, http.StatusOK, rate)
}

func (s *Server) persistExchangeRate(w http.ResponseWriter, r *http.Request, raw float64, source string) {
	rate := math.Round(raw*10000) / 10000
	updatedAt := nowFunc().UTC().Format(time.RFC3339)
	// A single SQLite statement commits all three values atomically.
	if _, err := s.db.ExecContext(r.Context(), `INSERT INTO system_meta (key, value) VALUES
  ('usd_cny_rate', ?), ('usd_cny_updated_at', ?), ('usd_cny_source', ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value`, rate, updatedAt, source); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to save exchange rate")
		return
	}
	writeJSON(w, http.StatusOK, ExchangeRate{USDCNY: rate, UpdatedAt: &updatedAt, Source: source})
}

func (s *Server) handleUpdateExchangeRate(w http.ResponseWriter, r *http.Request) {
	var req struct {
		USDCNY float64 `json:"usd_cny"`
	}
	if err := decodeJSONBody(w, r, maxJSONBodyBytes, &req); err != nil || !validUSDCNY(req.USDCNY) {
		writeJSONError(w, http.StatusBadRequest, "usd_cny must be a number between 1 and 100")
		return
	}
	s.persistExchangeRate(w, r, req.USDCNY, "manual")
}

func (s *Server) handleSyncExchangeRate(w http.ResponseWriter, r *http.Request) {
	rate, err := fetchExchangeRateFunc(r.Context())
	if err != nil || !validUSDCNY(rate) {
		writeJSONError(w, http.StatusBadGateway, "unable to sync USD/CNY exchange rate")
		return
	}
	s.persistExchangeRate(w, r, rate, "sync")
}

var exchangeRateHTTP = &http.Client{
	Timeout:       6 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

var fetchExchangeRateFunc = fetchExchangeRate

func fetchExchangeRate(ctx context.Context) (float64, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://open.er-api.com/v6/latest/USD", nil)
	if err != nil {
		return 0, err
	}
	resp, err := exchangeRateHTTP.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 0, errors.New("unexpected exchange rate service status")
	}
	var data struct {
		Result string `json:"result"`
		Rates  struct {
			CNY float64 `json:"CNY"`
		} `json:"rates"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&data); err != nil {
		return 0, err
	}
	if data.Result != "success" || !validUSDCNY(data.Rates.CNY) {
		return 0, errors.New("invalid USD/CNY exchange rate response")
	}
	return data.Rates.CNY, nil
}
