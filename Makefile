.PHONY: all build build-web build-server lint lint-backend lint-frontend test test-unit test-backend test-backend-race test-frontend test-e2e check dev-server dev-web clean

GO_ENV := GOMAXPROCS=2
NODE_ENV_MEM := NODE_OPTIONS=--max-old-space-size=1536
APP_VERSION := $(shell cat VERSION 2>/dev/null || echo dev)
GO_LDFLAGS := -s -w -X ledger/internal/server.Version=$(APP_VERSION)

all: build

# Build web frontend static assets
build-web:
	@echo "Building frontend..."
	@cd web && $(NODE_ENV_MEM) npm run build

# Build Go backend single binary with embedded assets
build-server:
	@echo "Building single binary ($(APP_VERSION))..."
	@mkdir -p bin
	@$(GO_ENV) CGO_ENABLED=0 go build -trimpath -ldflags="$(GO_LDFLAGS)" -o bin/ledger ./cmd/server

# Complete pipeline: build frontend then compile single binary
build: build-web build-server

lint-backend:
	@echo "Checking Go formatting & vet..."
	@unformatted=$$(gofmt -l cmd internal web/embed.go); \
	if [ -n "$$unformatted" ]; then echo "Unformatted files: $$unformatted"; exit 1; fi
	@$(GO_ENV) go vet ./cmd/... ./internal/... ./web

lint-frontend:
	@echo "Checking Web TypeScript, ESLint & design tokens..."
	@cd web && $(NODE_ENV_MEM) npm run lint

# Static checks for both backend and frontend
lint: lint-backend lint-frontend

# Fast targeted unit tests (Go + Vitest non-isolated pure unit project)
test-unit:
	@$(GO_ENV) go test -count=1 -p 2 -parallel 2 -timeout 60s ./internal/mobileengine/... ./internal/server/... ./internal/db/... ./cmd/mobile/...
	@cd web && $(NODE_ENV_MEM) npx vitest run --project unit

# Backend unit/integration tests (resource-capped)
test-backend:
	@$(GO_ENV) go test -count=1 -p 2 -parallel 2 -timeout 120s ./cmd/... ./internal/... ./web

# Backend race detector tests
test-backend-race:
	@$(GO_ENV) go test -race -count=1 -p 2 -parallel 2 -timeout 120s ./cmd/... ./internal/... ./web

# Frontend unit & component tests (tiered projects via vitest.config.ts)
test-frontend:
	@cd web && $(NODE_ENV_MEM) npm run test

# Web E2E tests (Playwright, single worker against isolated temp SQLite)
test-e2e:
	@cd web && $(NODE_ENV_MEM) npm run test:e2e

# Run backend and frontend test suites
test: test-backend test-frontend

# Full static check + tests
check: lint test

# Run Go backend for local development
dev-server:
	@go run ./cmd/server

# Run Vite frontend dev server with HMR
dev-web:
	@cd web && npm run dev

# Clean generated build artifacts and restore fallback index
clean:
	@rm -rf bin web/playwright-report web/test-results
	@rm -rf web/dist/*
	@echo '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8" /><title>Ledger</title></head><body><div id="root"></div></body></html>' > web/dist/index.html
