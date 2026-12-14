# 部署与运维指南

本文覆盖三种运行方式：**本地开发**、**Docker Compose 一键体验**、**Linux 生产服务器 + Cloudflare Pages 托管**。

---

## 一、本地开发运行

### 1. 准备环境变量与数据库

```bash
cp .env.example .env
docker compose up -d postgres
```

`docker-compose.yml` 会自动挂载 `deploy/postgres-init.sh`，在 PostgreSQL 16 首次初始化时创建非超级用户 `hetong_app`（`NOSUPERUSER NOBYPASSRLS`），确保行级安全策略（RLS）在本地与生产保持一致。

### 2. 安装并启动后端

```bash
cd backend
uv venv .venv
uv pip install --python .venv/bin/python -e ".[dev]"
cd ..

# 自检环境（PostgreSQL 角色、Python 依赖、转档驱动）
python3 scripts/check_local_env.py

# 启动后端（默认监听 http://127.0.0.1:8010）
bash scripts/up-local.sh
```

> 本地开发模式下（`ENV=development`），后端启动会自动幂等写入两家虚构演示企业、加密电子章和一份 3 页示例合同。

### 3. 安装并启动前端

```bash
cd frontend
npm install
npm run dev
```

访问 <http://127.0.0.1:5173>，Vite 已内置 `/api` 与 `/health` 代理指向 `http://127.0.0.1:8010`。

---

## 二、Docker Compose 一键自托管（后端 + 数据库）

如果不想在本机配置 Python 与 LibreOffice，可以直接使用容器运行完整后端（容器镜像内已预装 `libreoffice-writer` 与 `fonts-noto-cjk` 中文字体）：

```bash
cp .env.example .env
docker compose up -d --build
```

启动后验证健康检查：

```bash
curl http://127.0.0.1:8010/health
```

随后按需启动前端开发服务器，或将 `frontend` 构建后的静态资源交给任意 Nginx / CDN 托管。

---

## 三、生产环境部署（Linux + Docker + Nginx + Cloudflare Pages）

### 1. 服务器初始化（Linux / Ubuntu）

在目标服务器准备持久化目录并生成生产 `.env`：

```bash
sudo mkdir -p /opt/hetong/{backend,deploy,pgdata,storage}
cp deploy/production.env.example /opt/hetong/.env
chmod 600 /opt/hetong/.env
```

编辑 `/opt/hetong/.env`，务必使用高强度随机值替换所有 `CHANGE_ME_*` 项：

```bash
# 可用以下命令生成 64 位十六进制随机密钥
openssl rand -hex 32
```

重点检查以下配置项：
- `ENV="production"`（生产环境不会自动写入演示种子数据）
- `POSTGRES_ADMIN_PASSWORD` / `POSTGRES_APP_PASSWORD`（与 `ADMIN_DATABASE_URL`、`DATABASE_URL` 一致）
- `JWT_SECRET_KEY`、`MASTER_KEK_SECRET`、`DOWNLOAD_SIGN_SECRET`（三者须各自独立）
- `CORS_ORIGINS`（配置为你的前端正式域名，逗号分隔）

### 2. 启动生产容器

在服务器 `/opt/hetong` 目录下运行：

```bash
chmod +x deploy/postgres-init.sh
docker compose --env-file .env -f deploy/docker-compose.prod.yml up -d --build
curl -fsS http://127.0.0.1:8093/health
```

后端容器默认仅绑定宿主机回环地址 `127.0.0.1:8093`，不直接暴露到公网。

### 3. 配置 Nginx HTTPS 反向代理

参考模板 [`deploy/nginx.api.heto.cc.conf`](../deploy/nginx.api.heto.cc.conf)，将其中的域名与证书路径替换为你的实际 API 域名并重载 Nginx：

```bash
sudo cp deploy/nginx.api.heto.cc.conf /etc/nginx/sites-available/heto-api.conf
sudo ln -sfn /etc/nginx/sites-available/heto-api.conf /etc/nginx/sites-enabled/heto-api.conf
sudo nginx -t && sudo systemctl reload nginx
```

### 4. 部署前端静态站（Cloudflare Pages 或自托管 Nginx）

编辑 `frontend/.env.production` 将 `VITE_API_BASE_URL` 指向你的生产 API 地址，然后构建：

```bash
cd frontend
npm ci
npm run build
```

如需部署到 Cloudflare Pages，可使用内置脚本（建议在项目根目录创建 `.env.deploy.local` 保存个人发布参数，该文件已被 `.gitignore` 忽略）：

```bash
# .env.deploy.local 示例（不会被 Git 追踪）
HETONG_SSH_HOST=your-ssh-host
HETONG_API_HEALTH_URL=https://api.example.com/health
CLOUDFLARE_ACCOUNT_ID=your-cloudflare-account-id
CLOUDFLARE_PAGES_PROJECT=heto
```

日常发布建议统一通过 [`scripts/release.py`](../scripts/release.py) 执行（内含并发锁、门禁校验、自动升版与打 Tag、先后端后前端核验、推送代码与 GitHub Release），完整 SOP 见 [`docs/release-process.md`](release-process.md)：

```bash
# 查看当前版本与待发布提交
python3 scripts/release.py status --online

# 一键发版上线（可选 frontend / backend / all / none，支持 --dry-run 预演）
python3 scripts/release.py ship --bump patch --target frontend --note "本次更新说明"
python3 scripts/release.py ship --bump minor --target all --note "本次更新说明"
```

如需脱离版本管理脚本单独调试底层部署脚本，仍可直接运行：

```bash
bash deploy/deploy-backend.sh
bash deploy/deploy-frontend.sh
```

---

## 四、生产运维安全清单

- [ ] `MASTER_KEK_SECRET` 一经启用请妥善离线备份，**切勿随意更换**，否则既有密文印章将无法解密。
- [ ] 确保应用连接 `DATABASE_URL` 使用的是 `NOSUPERUSER NOBYPASSRLS` 角色（可运行 `python3 scripts/check_local_env.py` 校验）。
- [ ] 定期备份 `/opt/hetong/pgdata`（建议 `pg_dump` 逻辑备份）与 `/opt/hetong/storage`（加密印章与合同原件/成品文件）。
- [ ] 保持服务器 `/opt/hetong/.env` 权限为 `600`，避免任何密钥进入 Git 历史或前端构建包。
