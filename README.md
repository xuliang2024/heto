<div align="center">

<img src="frontend/public/brand.svg" alt="印契云 Heto" width="64" height="64">

<h1>印契云 · Heto</h1>

<p><strong>开源的企业级多租户合同与电子印章管理系统</strong> —— PostgreSQL RLS 底层硬隔离、印章信封加密与白纸智能抠图、Word 转 PDF 定版、可视化盖章与多页骑缝签发、不可变用印审计。</p>

<p>React 19 · TypeScript · Tailwind CSS · PDF.js · FastAPI · PostgreSQL 16 (RLS) · PyMuPDF · LibreOffice</p>

</div>

---

> **开箱即用 · 全栈源码开放**
>
> 支持单账号管理多家企业工作空间、跨企业子账号与公章细粒度授权、本地私有化部署与云端托管。
>
> 在线体验：[官网](https://heto.cc) · [控制台工作台](https://heto.cc/console) · [API 文档](https://api.heto.cc/docs)

---

## 在线演示

| 入口 | 地址 | 说明 |
| --- | --- | --- |
| 🖥 官网首页 | <https://heto.cc> | 产品特性总览与首页交互式盖章沙盒 |
| 🖋 控制台工作台 | <https://heto.cc/console> | 多租户盖章工作台、合同台账、电子章库、用印审计与企业管理 |
| ⚙️ API 服务 | <https://api.heto.cc/docs> | FastAPI Swagger 接口文档 |

> 线上演示站仅供功能体验，请勿上传涉密合同或进行压测。

## 产品演示

<table>
<tr>
<td width="100%">
<img src="docs/screenshots/landing-home.png" alt="印契云官网首屏与互动盖章沙盒">
<br><sub><b>官网首屏</b> —— 讲清多租户隔离、印章加密与防篡改签发能力，右侧内置免登录互动盖章体验沙盒。</sub>
</td>
</tr>
</table>

<table>
<tr>
<td width="100%">
<img src="docs/screenshots/studio-stamping.png" alt="盖章工作台">
<br><sub><b>盖章工作台</b> —— 基于 PDF.js 的高清画布，支持规则引擎毫秒级智能预放正章、自由拖拽旋转、多页骑缝章同步预览与跨页拼合检验。</sub>
</td>
</tr>
</table>

<table>
<tr>
<td width="50%">
<img src="docs/screenshots/contracts-ledger.png" alt="合同台账">
<br><sub><b>合同台账</b> —— 完整留存原件、定版 PDF 与历次签发成品版本链，支持筛选检索与 CSV 导出。</sub>
</td>
<td width="50%">
<img src="docs/screenshots/seals-vault.png" alt="电子章库">
<br><sub><b>电子章库</b> —— 白纸实拍红/蓝章智能去底抠图、租户独立信封加密落盘、防盗水印预览与状态冻结。</sub>
</td>
</tr>
<tr>
<td width="50%">
<img src="docs/screenshots/audit-logs.png" alt="用印审计">
<br><sub><b>用印审计</b> —— 数据库级 Append-only 不可变审计存证，记录用印摘要、操作人、IP 与成品 SHA-256 指纹。</sub>
</td>
<td width="50%">
<img src="docs/screenshots/enterprise-manage.png" alt="企业管理">
<br><sub><b>企业管理</b> —— 企业工商档案与对公账户管理、证照留存、成员 RBAC 与跨企业公章细粒度授权。</sub>
</td>
</tr>
</table>

## 核心功能

**多租户与权限治理**

- 共享库 + `tenant_id` + PostgreSQL 16 `FORCE ROW LEVEL SECURITY`，非超级用户 `hetong_app` 会话级强隔离，数据库底层阻断跨租户读写
- 单账号无缝切换多家企业空间，支持集团管理员跨企业批量编排子账号角色与公章授权（含到期时间控制）
- 四级角色体系：`企业管理员（owner）` / `印章管理员（seal_admin）` / `用印经办人（operator）` / `只读审计员（viewer）`

**电子章资产与智能抠图**

- 高清印章原图采用 `HKDF-SHA256` 派生租户独立密钥 + `AES-256-GCM` 信封加密落盘，列表页仅展示带防盗水印缩略图
- 内置白纸实拍红 / 蓝章分离去底与外接居中抠图算法，支持实时调参预览并锁定国标物理尺寸（mm）
- 印章支持启用、冻结、吊销全生命周期管控，冻结后立即阻断用印签发

**合同转档与可视化盖章**

- 策略模式 Word（`.docx`）→ PDF 转档：按环境自动适配 `Cloud API` / `OnlyOffice` / `LibreOffice` / `Local Chrome`
- 规则引擎末页倒序毫秒级智能定位落章位置（零 AI 费用、合同内容不外发第三方）
- 工作台支持拖拽、键盘微调、随机微偏旋转、多页等分骑缝章（超长合同自动分组循环）与跨页拼合检验
- 完整版本链：保留合同原件 → 定版 PDF → 历次已签发成品

**防篡改签发与不可变审计**

- 双安全签发模式：支持**防篡改图像合成**（整页像素融合防抠章/防改文）与**正片叠底保留文字层**（`/BM /Multiply` 便于复制检索）
- PostgreSQL 权限回收 + 触发器强制 `seal_audit_logs` Append-only，连超级用户亦无法修改或删除审计记录
- 所有文件下载采用短期 `HMAC-SHA256` 预签名链接并绑定租户 ID，响应头返回 `X-Content-SHA256` 供完整性核验

## 技术栈

| 层 | 选型 |
| --- | --- |
| 前端 | React 19 · TypeScript 5 · Vite 6 · Tailwind CSS 3 · Lucide · PDF.js |
| 后端 | FastAPI · SQLAlchemy 2 (async) · asyncpg · Pydantic v2 · PyJWT · bcrypt |
| 文档与印章引擎 | PyMuPDF · Pillow · NumPy · python-docx · LibreOffice / Chrome / OnlyOffice |
| 数据与安全 | PostgreSQL 16（`FORCE RLS` + 审计触发器）· cryptography（HKDF + AES-256-GCM） |
| 部署 | Docker Compose · Nginx · Cloudflare Pages |

## 目录结构

```text
.
├── backend/                     FastAPI 后端服务
│   ├── app/
│   │   ├── api/v1/              路由模块：auth / enterprise / seals / contracts / stamping
│   │   ├── core/                配置、数据库连接、RLS 初始化、信封加密、存储隔离与演示种子
│   │   ├── models/              SQLAlchemy ORM 实体定义
│   │   ├── schemas/             Pydantic 请求与响应模型
│   │   └── services/            印章抠图、规则落章定位、PDF 盖章与骑缝合成、DOCX 转档适配器
│   ├── tests/                   pytest 全链路 E2E 验收测试（含 RLS 与审计不可变验证）
│   ├── Dockerfile               含 LibreOffice 与中文字体的生产后端镜像
│   └── pyproject.toml
├── frontend/                    React + TypeScript 前端（官网 + 控制台工作台）
│   ├── src/
│   │   ├── api/                 类型安全的 API 客户端
│   │   ├── components/          盖章工作台、合同台账、电子章库、用印审计、企业管理与官网沙盒
│   │   └── types/               前后端契约类型定义
│   └── vite.config.ts
├── deploy/                      生产部署模板（Docker Compose / Nginx / PostgreSQL RLS 角色初始化）
├── deployments/releases/        脱敏发布与回滚记录台账（Git 归档）
├── docs/                        技术架构文档、部署指南、发布流程与产品截图
├── scripts/                     本地环境自检、一键启动与版本发布脚本（release.py）
├── CHANGELOG.md                 语义化版本变更日志
├── docker-compose.yml           本地开发 / 一键自托管编排
└── .env.example                 本地环境变量模板
```

## 快速开始

### 前置依赖

- **Docker**（推荐，用于一键启动已配置 RLS 角色的 PostgreSQL 16）
- **Python 3.11+**（推荐配合 `uv`）与 **Node.js 20+**
- 本机安装 **LibreOffice** 或 **Google Chrome / Chromium** 作为本地 Word 转 PDF 引擎（容器模式已内置 LibreOffice）

### 1. 克隆项目并准备配置

```bash
git clone https://github.com/xuliang2024/heto.git
cd heto
cp .env.example .env
```

### 2. 启动 PostgreSQL 16（自动初始化 RLS 非超管角色）

```bash
docker compose up -d postgres
```

### 3. 安装并启动后端

```bash
cd backend
uv venv .venv
uv pip install --python .venv/bin/python -e ".[dev]"
cd ..

# 自检环境与数据库 RLS 角色
python3 scripts/check_local_env.py

# 启动后端 API（默认监听 127.0.0.1:8010）
bash scripts/up-local.sh
```

> 本地开发模式下（`ENV=development`），后端启动会自动写入两家虚构演示企业、加密电子章与一份 3 页示例合同，开箱可体验。

### 4. 启动前端

```bash
cd frontend
npm install
npm run dev
```

打开 <http://127.0.0.1:5173>，点击进入控制台，可使用本地演示账号登录：

| 演示企业 | 邮箱 | 密码 | 体验特性 |
| --- | --- | --- | --- |
| 星云智联科技有限公司 | `demo@xingyun.example` | `123456` | 企业管理员，支持在两家企业间无缝切换与经办人授权对比 |
| 明远数科信息技术有限公司 | `admin@mingyuan.example` | `123456` | 独立隔离租户，便于验证 PostgreSQL RLS 跨租户不可见 |

> 你也可以直接点击「注册企业空间」创建全新独立租户。

### 本地端口一览

| 服务 | 地址 |
| --- | --- |
| 前端开发站（官网 + 控制台） | <http://127.0.0.1:5173> |
| 后端 API 与 Swagger 文档 | <http://127.0.0.1:8010> · <http://127.0.0.1:8010/docs> |
| PostgreSQL 16 | `127.0.0.1:5432` |

### 运行全链路测试

```bash
cd backend
.venv/bin/pytest -v tests/test_full_e2e.py
```

测试覆盖：多租户鉴权、PostgreSQL RLS 底层隔离、印章抠图与 AES-256-GCM 密文校验、Word 上传转档与智能定位、双模式盖章与 25 页超长骑缝章、冻结阻断、审计日志防篡改触发器与跨企业授权流转。

## 版本管理与上线发布

项目采用统一语义化版本（SemVer：`vMAJOR.MINOR.PATCH`），所有发版、打 Tag、线上部署、推送代码与创建 GitHub Release 统一由 [`scripts/release.py`](scripts/release.py) 在仓库级并发锁内完成：

```bash
python3 scripts/release.py status --online                                       # 查看当前版本、待发布提交与发布锁
python3 scripts/release.py ship --bump patch --target frontend --note "说明"      # 发版并上线前端（支持 --dry-run）
python3 scripts/release.py ship --bump minor --target all --note "说明"           # 先后端后前端全量上线 + 推代码与 Tag
python3 scripts/release.py rollback --to v1.0.0 --target all                     # 基于临时 worktree 应急回滚
```

完整的分支模型、提交规范、发版门禁、回滚演练与故障处理详见 [`docs/release-process.md`](docs/release-process.md)；变更历史见 [`CHANGELOG.md`](CHANGELOG.md)。

## Docker 一键运行与生产部署

如希望直接通过容器启动完整后端（内置 LibreOffice 与中文字体）和数据库：

```bash
cp .env.example .env
docker compose up -d --build
curl http://127.0.0.1:8010/health
```

生产环境配置（HTTPS 反向代理、密钥轮换注意事项与 Cloudflare Pages 托管）详见 [`docs/deployment.md`](docs/deployment.md)。

## 文档

| 文档 | 内容 |
| --- | --- |
| [`docs/technical-architecture.md`](docs/technical-architecture.md) | 系统拓扑、PostgreSQL FORCE RLS 隔离、印章信封加密、双模式盖章与不可变审计设计 |
| [`docs/deployment.md`](docs/deployment.md) | 本地开发、Docker Compose 一键自托管与生产部署运维指南 |
| [`docs/release-process.md`](docs/release-process.md) | 版本管理规范、一键发版上线流程、Tag/Release 推送与应急回滚指南 |
| [`CHANGELOG.md`](CHANGELOG.md) | 语义化版本变更记录 |
| [`AGENTS.md`](AGENTS.md) | 架构安全红线、验证命令与贡献者发布纪律 |

## 参与贡献

欢迎提交 [Issue](https://github.com/xuliang2024/heto/issues) 反馈问题或提出功能建议，也欢迎直接发起 Pull Request。提交前请确保后端 `pytest` 与前端 `npm run build` 均通过。

## 许可证

本项目基于 [MIT License](LICENSE) 开源，© 2026 Heto（印契云）。
