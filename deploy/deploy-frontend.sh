#!/usr/bin/env bash
set -euo pipefail

# 构建前端并部署至 Cloudflare Pages
# 用法：CLOUDFLARE_ACCOUNT_ID=your_account_id bash deploy/deploy-frontend.sh
# 也可在项目根目录创建 .env.deploy.local（已被 .gitignore 忽略）写入 CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_PAGES_PROJECT
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
if [[ -f "${ROOT_DIR}/.env.deploy.local" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "${ROOT_DIR}/.env.deploy.local"
  set +a
fi

CF_ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:?请设置环境变量 CLOUDFLARE_ACCOUNT_ID}"
CF_PAGES_PROJECT="${CLOUDFLARE_PAGES_PROJECT:-heto}"
CF_PAGES_BRANCH="${CLOUDFLARE_PAGES_BRANCH:-main}"

cd "${ROOT_DIR}/frontend"
echo "==> 构建前端生产包 ..."
npm run build

echo "==> 部署至 Cloudflare Pages (${CF_PAGES_PROJECT}) ..."
CLOUDFLARE_ACCOUNT_ID="${CF_ACCOUNT_ID}" wrangler pages deploy dist \
  --project-name="${CF_PAGES_PROJECT}" \
  --branch="${CF_PAGES_BRANCH}" \
  --commit-dirty=true
