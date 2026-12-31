package server

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
)

const authTokenTTL = 30 * 24 * time.Hour

type LoginRequest struct {
	Password string `json:"password"`
}

type LoginResponse struct {
	Token     string `json:"token"`
	ExpiresAt int64  `json:"expires_at"`
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	var req LoginRequest
	if err := decodeJSONBody(w, r, maxJSONBodyBytes, &req); err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	match := subtle.ConstantTimeCompare([]byte(req.Password), []byte(s.adminPassword)) == 1
	if !match {
		timer := time.NewTimer(500 * time.Millisecond)
		select {
		case <-timer.C:
		case <-r.Context().Done():
			timer.Stop()
			return
		}
		writeJSONError(w, http.StatusUnauthorized, "invalid password")
		return
	}

	expiresAt := time.Now().Add(authTokenTTL).Unix()
	writeJSON(w, http.StatusOK, LoginResponse{
		Token:     createToken(s.tokenSecret, expiresAt),
		ExpiresAt: expiresAt,
	})
}

func (s *Server) handleAuthRefresh(w http.ResponseWriter, r *http.Request) {
	expiresAt := time.Now().Add(authTokenTTL).Unix()
	writeJSON(w, http.StatusOK, LoginResponse{
		Token:     createToken(s.tokenSecret, expiresAt),
		ExpiresAt: expiresAt,
	})
}

func (s *Server) handleAuthCheck(w http.ResponseWriter, r *http.Request) {
	token := extractBearerToken(r)
	if token == "" || !verifyToken(s.tokenSecret, token) {
		writeJSONError(w, http.StatusUnauthorized, "unauthorized")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "authenticated"})
}

func (s *Server) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		token := extractBearerToken(r)
		if token == "" || !verifyToken(s.tokenSecret, token) {
			writeJSONError(w, http.StatusUnauthorized, "unauthorized")
			return
		}
		next(w, r)
	}
}

func extractBearerToken(r *http.Request) string {
	authHeader := r.Header.Get("Authorization")
	if authHeader == "" {
		return ""
	}
	parts := strings.SplitN(authHeader, " ", 2)
	if len(parts) == 2 && strings.EqualFold(parts[0], "Bearer") {
		return strings.TrimSpace(parts[1])
	}
	return ""
}

func createToken(secret string, expiresAt int64) string {
	msg := strconv.FormatInt(expiresAt, 10)
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(msg))
	return fmt.Sprintf("%s.%s", msg, hex.EncodeToString(mac.Sum(nil)))
}

func verifyToken(secret string, token string) bool {
	if secret == "" {
		return false
	}
	expStr, sigHex, ok := strings.Cut(token, ".")
	if !ok || strings.Contains(sigHex, ".") {
		return false
	}

	expiresAt, err := strconv.ParseInt(expStr, 10, 64)
	if err != nil || time.Now().Unix() > expiresAt {
		return false
	}

	sig, err := hex.DecodeString(sigHex)
	if err != nil {
		return false
	}

	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(expStr))
	return hmac.Equal(sig, mac.Sum(nil))
}
