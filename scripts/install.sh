#!/usr/bin/env bash
set -euo pipefail

# Ledger 一键安装与升级脚本（支持 Docker Compose 与二进制两种模式）
# 用法：
#   ./scripts/install.sh docker [version]   # 拉取 GHCR 镜像并启动 docker compose
#   ./scripts/install.sh binary [version]   # 从 GitHub Releases 下载并校验 SHA256

REPO="${LEDGER_REPO:-Evan-1777/Ledger}"
MODE="${1:-docker}"
VERSION="${2:-latest}"

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "错误：缺少必需命令 $1" >&2
    exit 1
  fi
}

install_docker() {
  require_cmd docker
  if [ ! -f .env ] && [ -f .env.example ]; then
    cp .env.example .env
    echo "已生成 .env 模板，请先修改 LEDGER_ADMIN_PASSWORD 后重新运行。"
    exit 0
  fi
  export LEDGER_IMAGE_TAG="$VERSION"
  docker compose pull
  docker compose up -d
  echo "Ledger 容器已启动（tag=${VERSION}）。"
}

install_binary() {
  require_cmd curl
  require_cmd tar

  os="$(uname -s | tr '[:upper:]' '[:lower:]')"
  arch="$(uname -m)"
  case "$arch" in
    x86_64|amd64) arch="amd64" ;;
    aarch64|arm64) arch="arm64" ;;
    *) echo "错误：不支持的架构 $arch" >&2; exit 1 ;;
  esac

  if [ "$VERSION" = "latest" ]; then
    tag="$(curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest" | sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -n1)"
  else
    tag="$VERSION"
  fi
  ver="${tag#v}"
  archive="ledger-${ver}-${os}-${arch}.tar.gz"
  base_url="https://github.com/${REPO}/releases/download/${tag}"

  tmpdir="$(mktemp -d)"
  trap 'rm -rf "$tmpdir"' EXIT

  echo "下载 ${archive} (${tag})..."
  curl -fsSL -o "${tmpdir}/${archive}" "${base_url}/${archive}"
  curl -fsSL -o "${tmpdir}/SHA256SUMS.txt" "${base_url}/SHA256SUMS.txt"

  echo "校验 SHA256..."
  if command -v sha256sum >/dev/null 2>&1; then
    (cd "$tmpdir" && grep " ${archive}\$" SHA256SUMS.txt | sha256sum -c -)
  elif command -v shasum >/dev/null 2>&1; then
    (cd "$tmpdir" && grep " ${archive}\$" SHA256SUMS.txt | shasum -a 256 -c -)
  else
    echo "错误：缺少 sha256sum 或 shasum 命令" >&2
    exit 1
  fi

  install_dir="${LEDGER_INSTALL_DIR:-/usr/local/bin}"
  mkdir -p "$install_dir"
  tar -xzf "${tmpdir}/${archive}" -C "$tmpdir"
  install -m 0755 "${tmpdir}/ledger" "${install_dir}/ledger"
  echo "已安装至 ${install_dir}/ledger (${tag})。"
}

case "$MODE" in
  docker) install_docker ;;
  binary) install_binary ;;
  *)
    echo "用法：$0 {docker|binary} [version]" >&2
    exit 1
    ;;
esac
