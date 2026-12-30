# syntax=docker/dockerfile:1
# 多阶段构建：前端构建 + Go 零依赖静态编译 + Alpine 轻量运行时（含 BuildKit 缓存挂载）

# ---- 前端构建阶段 ----
FROM --platform=$BUILDPLATFORM node:24-alpine AS frontend-builder
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --prefer-offline --no-audit --no-fund
COPY VERSION /app/VERSION
COPY web/ ./
ARG VITE_APP_VERSION=
ENV VITE_APP_VERSION=${VITE_APP_VERSION}
ENV NODE_OPTIONS=--max-old-space-size=1536
RUN npm run build

# ---- Go 后端构建阶段 ----
FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS backend-builder
ARG TARGETOS=linux
ARG TARGETARCH=amd64
ARG VITE_APP_VERSION=
WORKDIR /app
COPY VERSION /app/VERSION
COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod \
    go mod download
COPY cmd/ ./cmd/
COPY internal/ ./internal/
COPY web/embed.go ./web/
COPY --from=frontend-builder /app/web/dist ./web/dist
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    APP_VER="${VITE_APP_VERSION:-$(tr -d '[:space:]' < /app/VERSION)}" && \
    CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} \
    go build -trimpath -ldflags="-s -w -X ledger/internal/server.Version=${APP_VER}" -o /app/ledger ./cmd/server

# ---- 生产运行阶段 ----
FROM alpine:3.21
RUN apk --no-cache add ca-certificates tzdata
WORKDIR /app

ENV LEDGER_PORT=8080
ENV LEDGER_DB_PATH=/app/data/ledger.db

COPY --from=backend-builder /app/ledger /app/ledger

RUN mkdir -p /app/data
VOLUME ["/app/data"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${LEDGER_PORT:-8080}/api/health || exit 1

ENTRYPOINT ["/app/ledger"]
