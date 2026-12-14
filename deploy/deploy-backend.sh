#!/usr/bin/env bash
set -euo pipefail

# 将后端与部署文件增量同步至线上 API 服务器并重启容器
# 用法：HETONG_SSH_HOST=your-server bash deploy/deploy-backend.sh
# 也可在项目根目录创建 .env.deploy.local（已被 .gitignore 忽略）写入 HETONG_SSH_HOST 等变量
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
if [[ -f "${ROOT_DIR}/.env.deploy.local" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "${ROOT_DIR}/.env.deploy.local"
  set +a
fi

REMOTE_HOST="${HETONG_SSH_HOST:?请设置环境变量 HETONG_SSH_HOST（SSH 主机别名或 user@YOUR_SERVER_IP）}"
REMOTE_DIR="${HETONG_REMOTE_DIR:-/opt/hetong}"
API_HEALTH_URL="${HETONG_API_HEALTH_URL:-https://api.heto.cc/health}"

echo "==> 同步代码到 ${REMOTE_HOST}:${REMOTE_DIR} ..."
ssh "${REMOTE_HOST}" "mkdir -p ${REMOTE_DIR}/backend ${REMOTE_DIR}/deploy ${REMOTE_DIR}/pgdata ${REMOTE_DIR}/storage"

rsync -az --delete \
  --exclude '.venv' \
  --exclude '__pycache__' \
  --exclude '.pytest_cache' \
  --exclude 'storage' \
  --exclude '*.egg-info' \
  --exclude '.env' \
  "${ROOT_DIR}/backend/" "${REMOTE_HOST}:${REMOTE_DIR}/backend/"

rsync -az --delete \
  "${ROOT_DIR}/deploy/" "${REMOTE_HOST}:${REMOTE_DIR}/deploy/"

echo "==> 构建并重启线上容器 ..."
ssh "${REMOTE_HOST}" "chmod +x ${REMOTE_DIR}/deploy/postgres-init.sh && cd ${REMOTE_DIR} && docker compose --env-file .env -f deploy/docker-compose.prod.yml up -d --build"

echo "==> 检查健康接口 (${API_HEALTH_URL}) ..."
curl -fsS "${API_HEALTH_URL}" && echo
