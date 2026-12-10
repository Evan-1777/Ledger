package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"
)

type rateTransportFunc func(*http.Request) (*http.Response, error)

func (f rateTransportFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestExchangeRatePersistence(t *testing.T) {
	s, token, cleanup := setupTestServer(t)
	defer cleanup()
	originalFetch, originalNow, originalTransport := fetchExchangeRateFunc, nowFunc, exchangeRateHTTP.Transport
	t.Cleanup(func() {
		fetchExchangeRateFunc, nowFunc, exchangeRateHTTP.Transport = originalFetch, originalNow, originalTransport
	})
	current := time.Date(2026, 12, 10, 10, 0, 0, 0, time.FixedZone("UTC+8", 8*3600))
	nowFunc = func() time.Time { return current }
	const path = "/api/exchange-rate"
	for _, r := range [][2]string{{"GET", path}, {"PUT", path}, {"POST", path + "/sync"}} {
		if rec := doSubRequest(t, s, r[0], r[1], "", nil); rec.Code != 401 {
			t.Fatal(rec.Code)
		}
	}
	call := func(method, target string, body any) ExchangeRate {
		t.Helper()
		rec := doSubRequest(t, s, method, target, token, body)
		if rec.Code != 200 {
			t.Fatalf("%s: %d %s", target, rec.Code, rec.Body.String())
		}
		var value ExchangeRate
		if err := json.NewDecoder(rec.Body).Decode(&value); err != nil {
			t.Fatal(err)
		}
		return value
	}
	if def := call("GET", path, nil); def.USDCNY != 7.25 || def.Source != "default" || def.UpdatedAt != nil {
		t.Fatal(def)
	}
	manual := call("PUT", path, map[string]float64{"usd_cny": 7.18505})
	if manual.USDCNY != 7.1851 || manual.Source != "manual" || manual.UpdatedAt == nil || *manual.UpdatedAt != "2026-12-10T02:00:00Z" {
		t.Fatal(manual)
	}
	for _, raw := range []string{"0", "0.5", "200", "NaN", "null", "\"7.2\""} {
		req := httptest.NewRequest("PUT", path, strings.NewReader(`{"usd_cny":`+raw+"}"))
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, req)
		if rec.Code != 400 || !reflect.DeepEqual(manual, call("GET", path, nil)) {
			t.Fatalf("validation failed for %s: %d", raw, rec.Code)
		}
	}
	current = current.Add(time.Hour)
	fetchExchangeRateFunc = func(context.Context) (float64, error) { return 7.32123, nil }
	synced := call("POST", path+"/sync", nil)
	if synced.USDCNY != 7.3212 || synced.Source != "sync" || synced.UpdatedAt == nil || *synced.UpdatedAt == *manual.UpdatedAt || !reflect.DeepEqual(synced, call("GET", path, nil)) {
		t.Fatal(synced)
	}
	current = current.Add(time.Hour)
	fetchExchangeRateFunc = fetchExchangeRate
	for _, result := range []struct {
		err    error
		status int
		body   string
	}{
		{err: errors.New("offline")}, {err: context.DeadlineExceeded}, {status: 503}, {status: 200, body: "invalid JSON"},
		{status: 200, body: `{"result":"success","rates":{"CNY":101}}`},
		{status: 200, body: `{"result":"error","rates":{"CNY":7.2}}`},
	} {
		exchangeRateHTTP.Transport = rateTransportFunc(func(req *http.Request) (*http.Response, error) {
			if req.URL.String() != "https://open.er-api.com/v6/latest/USD" {
				t.Fatal(req.URL)
			}
			if result.err != nil {
				return nil, result.err
			}
			return &http.Response{StatusCode: result.status, Body: io.NopCloser(strings.NewReader(result.body))}, nil
		})
		if rec := doSubRequest(t, s, "POST", path+"/sync", token, nil); rec.Code != 502 || !reflect.DeepEqual(synced, call("GET", path, nil)) {
			t.Fatalf("failed sync changed rate: %d %s", rec.Code, rec.Body.String())
		}
	}
}
