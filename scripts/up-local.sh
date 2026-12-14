#!/usr/bin/env bash
set -euo pipefail

# 启动本地 PostgreSQL（如未运行）并以热重载模式启动 FastAPI 后端
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ -f "$ROOT/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT/.env"
  set +a
fi

API_PORT="${API_PORT:-8010}"

if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  echo "==> 确保本地 PostgreSQL 容器已启动..."
  docker compose up -d postgres
else
  echo "==> 未检测到运行中的 Docker，将直接连接当前环境配置的 PostgreSQL..."
fi

PYTHON_BIN="$ROOT/backend/.venv/bin/python"
if [[ ! -x "$PYTHON_BIN" ]]; then
  PYTHON_BIN="$ROOT/.venv/bin/python"
fi
if [[ ! -x "$PYTHON_BIN" ]]; then
  echo "未找到 Python 虚拟环境，请先安装后端依赖：" >&2
  echo "  cd backend && uv venv .venv && uv pip install --python .venv/bin/python -e '.[dev]'" >&2
  exit 1
fi

echo "==> 启动印契云后端 API: http://127.0.0.1:${API_PORT} (docs: /docs)"
exec "$PYTHON_BIN" -m uvicorn app.main:app --app-dir "$ROOT/backend" --host 127.0.0.1 --port "$API_PORT" --reload
