# AGENTS.md — Heto (印契云) 仓库工作须知

本文件面向参与本仓库开发的贡献者与 AI 编程助手，约定架构红线、安全边界与发布纪律。

## 核心架构红线

1. **PostgreSQL 行级安全（RLS）不可绕过**
   - 业务接口必须使用非超级用户 `hetong_app`（`NOSUPERUSER NOBYPASSRLS`）建立连接，并在会话中通过 `SET LOCAL app.current_tenant_id = '<tenant_id>'` 注入租户上下文。
   - `admin_engine`（`ADMIN_DATABASE_URL`）仅限表结构初始化、RLS 策略和触发器维护，禁止用于普通业务请求。
2. **印章原图信封加密**
   - 高清透明印章 PNG 必须通过 `HKDF-SHA256(MASTER_KEK_SECRET, tenant_id)` 派生租户密钥并用 `AES-256-GCM` 加密落盘；对外列表预览图仅返回带防盗水印的缩略图。
3. **审计日志不可篡改**
   - `seal_audit_logs` 同时受 `REVOKE UPDATE, DELETE` 与数据库触发器 `trg_seal_audit_logs_immutable` 保护，任何代码不得尝试修改或删除审计记录。
4. **零敏感信息入库**
   - 严禁将生产服务器 IP、SSH 别名、Cloudflare Account ID、真实密码/密钥、本机绝对路径或真实企业/个人合同数据提交至 Git 仓库。
   - 本机发布参数统一写在 `.env.deploy.local`（已被 `.gitignore` 忽略）。

## 常用开发与验证命令

```bash
# 本地环境自检
python3 scripts/check_local_env.py

# 启动本地数据库与后端 API（默认端口 8010）
bash scripts/up-local.sh

# 后端全链路 E2E 测试（含 RLS 隔离、抠图、双模式盖章、审计防篡改）
cd backend && .venv/bin/pytest -v tests/test_full_e2e.py

# 前端类型检查与生产构建
cd frontend && npm run build
```

## 发布纪律

- 前端静态站通过 `deploy/deploy-frontend.sh` 部署（需通过环境变量或 `.env.deploy.local` 提供 `CLOUDFLARE_ACCOUNT_ID`）。
- 后端服务通过 `deploy/deploy-backend.sh` 同步并重建容器（需提供 `HETONG_SSH_HOST`，线上密钥仅保存在服务器 `/opt/hetong/.env`）。
- 发布前务必先完成类型检查、构建与测试验证，并确认工作树中没有未清理的敏感或临时文件。
