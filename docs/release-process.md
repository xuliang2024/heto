# 版本管理与上线发布流程

目标：让每一次代码合入、版本号递增、打 Tag、推送 GitHub、部署线上与应急回滚都有**唯一入口、可追溯台账、并发安全保护与失败自动回退**。

---

## 一、怎么管理版本

### 1. 语义化版本号规则（SemVer）

本项目采用单一语义化版本体系 **`vMAJOR.MINOR.PATCH`**（如 `v1.0.0`、`v1.0.1`、`v1.1.0`），对外开源版本与线上运行版本完全统一：

| 递增级别 | 命令参数 | 适用场景 | 示例 |
| --- | --- | --- | --- |
| **修订号（Patch）** | `--bump patch` | Bug 修复、文案/样式微调、性能优化、安全补丁（完全向后兼容） | `v1.0.0` → `v1.0.1` |
| **次版本号（Minor）** | `--bump minor` | 新增功能、新增界面或向后兼容的 API 能力、工程能力增强 | `v1.0.1` → `v1.1.0` |
| **主版本号（Major）** | `--bump major` | 不兼容的架构重构、数据库破坏性变更或接口破坏性升级 | `v1.1.0` → `v2.0.0` |

**版本号同步与不可复用原则：**
- 每次发版由 `scripts/release.py` 自动同步更新以下 4 处，杜绝“代码版本、Tag、线上运行版本各说各话”：
  1. `backend/pyproject.toml`（`version`）
  2. `backend/app/main.py`（`APP_VERSION`，并由 `GET /health` 的 `version` 字段实时对外暴露）
  3. `frontend/package.json`（`version`）
  4. `CHANGELOG.md` 与 `deployments/releases/vX.Y.Z.json`
- 已分配的版本号永不复用。`release.py` 会同时扫描 Git Tags 与 `deployments/releases/*.json`，避免删除本地 tag 后误撞号。

### 2. 分支模型

采用轻量、低摩擦的**主干开发（Trunk-Based）**模式：

- **`main` 分支**：唯一长期主干分支，**始终保持可构建、可测试、可上线**状态；所有正式版本 Tag 均从 `main` 产生。
- **短期功能/修复分支**：日常改动推荐切出短期分支开发，验证通过后合并回 `main`：
  - `feat/<简短主题>`：新功能（如 `feat/batch-seal-export`）
  - `fix/<简短主题>`：问题修复（如 `fix/studio-empty-state`）
  - `docs/<简短主题>`：文档调整
  - `chore/<简短主题>`：脚本、构建、依赖升级
- 合并策略：小改动可在本机完成验证后快进/普通合并到 `main`；外部贡献通过 GitHub Pull Request 合并。

### 3. 提交信息规范（Conventional Commits）

推荐统一使用语义化提交前缀，`scripts/release.py` 会自动读取自上一版本以来的提交，按类别生成 `CHANGELOG.md` 与 GitHub Release 说明：

| 前缀 | 含义 | 自动归类 |
| --- | --- | --- |
| `feat:` | 新增功能或产品交互升级 | 新增功能 |
| `fix:` | Bug 修复或异常兜底 | 问题修复 |
| `docs:` / `refactor:` / `perf:` / `chore:` / `test:` | 文档、重构、性能、工程与测试 | 文档与工程优化 |

示例：
```bash
git commit -m "feat(studio): 无待盖章合同时引导直接上传新合同"
git commit -m "fix(rls): 修正切换企业空间时的瞬时 404 状态残留"
```

---

## 二、怎么上线发布（标准 SOP）

所有正式上线动作统一通过 **`scripts/release.py`** 完成，不要手工零散执行 `deploy/*.sh` + 手动打 tag + 手动推代码。

```mermaid
flowchart LR
    A["1. 提交业务代码到 main"] --> B["2. release.py status 检查"]
    B --> C["3. release.py ship --dry-run 预演"]
    C --> D["4. 加锁 + 门禁校验 (构建 / 测试)"]
    D --> E["5. 同步版本号 + CHANGELOG + 打附注 Tag"]
    E --> F["6. 部署上线 (先后端后前端) + 线上核验"]
    F -->|"核验通过"| G["7. 推送 main 与该 Tag + 创建 GitHub Release"]
    F -->|"部署失败"| H["自动删除本地 Tag 并回退版本提交 (不污染远端)"]
```

### 第 0 步：一次性配置本机部署参数（仅首次）

敏感部署参数绝不写入 Git 仓库，统一保存在项目根目录的 `.env.deploy.local`（已被 `.gitignore` 忽略）：

```bash
# .env.deploy.local（仅保存于本机）
HETONG_SSH_HOST=your-ssh-host
HETONG_API_HEALTH_URL=https://api.heto.cc/health
HETONG_WEB_URL=https://heto.cc
CLOUDFLARE_ACCOUNT_ID=your-cloudflare-account-id
CLOUDFLARE_PAGES_PROJECT=heto
```

### 第 1 步：提交业务代码并检查当前状态

发版前必须先把本次功能或修复提交到 `main` 分支，保证工作区干净：

```bash
git status
python3 scripts/release.py status --online
```

确认输出满足：
- 位于 `main` 分支且工作区干净；
- 发布锁处于空闲状态（`🔓 空闲`）；
- 待发布提交列表符合本次预期。

### 第 2 步：预演本次发版计划（推荐）

使用 `--dry-run` 检查将分配的新版本号、变更日志摘要和部署目标，不产生任何写操作：

```bash
python3 scripts/release.py ship --bump patch --target frontend --note "优化工作台空状态上传引导" --dry-run
```

### 第 3 步：一键发版、上线、打 Tag 并推送代码

按本次改动涉及的范围选择对应命令：

```bash
# 场景 A：仅改动前端（构建校验 -> 升版/打 Tag -> 部署 Cloudflare Pages 并校验 -> 推代码与 Tag + 发 Release）
python3 scripts/release.py ship --bump patch --target frontend --note "优化工作台空状态上传引导"

# 场景 B：仅改动后端（语法与 E2E 校验 -> 升版/打 Tag -> 同步重建线上容器并校验 /health 版本 -> 推代码与 Tag + 发 Release）
python3 scripts/release.py ship --bump patch --target backend --note "修复合同转档边界异常"

# 场景 C：前后端联合发版（严格先部署并核验后端，再部署并核验前端，最后推送代码、Tag 与 Release）
python3 scripts/release.py ship --bump minor --target all --note "新增跨企业子账号公章授权"

# 场景 D：仅发布文档/开源代码版本（构建校验 -> 升版/打 Tag -> 推送代码、Tag 与 Release，不触发服务器部署）
python3 scripts/release.py ship --bump minor --target none --note "完善版本管理与发布流程文档"
```

### 常用参数速查

| 参数 | 说明 |
| --- | --- |
| `--bump patch\|minor\|major` | 按 SemVer 自动递增版本号（与 `--version` 二选一） |
| `--version vX.Y.Z` | 显式指定目标版本号 |
| `--target frontend\|backend\|all\|none` | 上线范围，默认 `all` |
| `--note "..."` | 本次发版一句话摘要，写入 `CHANGELOG.md`、Tag 与 GitHub Release |
| `--dry-run` | 仅预演计划，零副作用 |
| `--wait N` | 遇到并发发布锁占用时的最长等待秒数（默认 `60`） |
| `--skip-tests` | 跳过后端本地 `pytest`（仅当本地未启测试库且已单独验证时使用，会如实记入发布台账） |
| `--no-push` | 仅完成本地打版与线上部署，暂不推送到 GitHub |
| `--no-github-release` | 推送代码与 Tag，但不调用 `gh release create` |
| `--allow-dirty` | 紧急排障豁免脏工作区（不推荐，发布记录将标记 `dirty: true`） |

---

## 三、应急回滚流程

当某个已上线版本出现严重缺陷，需要立即恢复到历史稳定版本时，使用 `rollback` 子命令：

```bash
# 预演回滚计划
python3 scripts/release.py rollback --to v1.0.0 --target all --dry-run

# 执行应急回滚（可指定 frontend / backend / all）
python3 scripts/release.py rollback --to v1.0.0 --target all --note "回滚至 v1.0.0 稳定版"
```

**回滚工作原理（安全无破坏）：**
1. 获取仓库级独占锁，防止回滚期间有其他发布介入；
2. 通过 `git worktree add --detach` 在系统临时目录检出目标历史 Tag 的精确快照，**完全不影响当前分支与未提交代码**；
3. 在该快照目录中调用对应的部署脚本恢复线上环境，并自动做健康/入口核验；
4. 清理临时 worktree，并在 `deployments/releases/rollback-*.json` 留存回滚记录。

> 注意：若新版本包含**不可逆的数据库表结构变更**（如删列/改类型），代码回滚前需先评估数据库向后兼容性。因此日常开发务必坚持「先加字段/兼容双读，后废弃旧字段」的平滑演进原则。

---

## 四、并发保护与故障排查

### 1. 多终端 / 多 Agent 并发锁

- 锁文件位于 `<git-common-dir>/heto-release.lock`（跨 worktree 生效），由操作系统 `flock` 维护。
- 进程正常退出或异常崩溃后内核会自动释放锁，**不存在残留死锁**。
- 随时运行 `python3 scripts/release.py status` 可查看锁状态及持锁 PID。

### 2. 部署失败后的自动回退

`ship` 采用「**先部署核验、再推送远端**」顺序：
- 若部署或线上核验失败，脚本会自动删除本地新建的 Tag 并 `git reset --hard` 回退本次 `chore(release)` 提交，**绝不会把未上线成功的坏版本推送到 GitHub**。
- 排查修复问题后，直接重新提交修复并再次运行 `release.py ship` 即可。

### 3. 部署已成功但 `git push` 因网络波动失败

此时线上已生效、本地已完成提交和打 Tag，只需补推本次分支与精确 Tag（**切勿使用 `git push --tags`**）：

```bash
git push origin main
git push origin v1.0.1
gh release create v1.0.1 --generate-notes
```

### 4. 相关文件一览

| 文件 | 用途 |
| --- | --- |
| [`scripts/release.py`](../scripts/release.py) | 唯一版本管理、上线发布与回滚入口 |
| [`CHANGELOG.md`](../CHANGELOG.md) | 面向用户的标准版本更新日志 |
| `deployments/releases/*.json` | 脱敏发布与回滚台账（Git 归档） |
| [`AGENTS.md`](../AGENTS.md) | 贡献者与 AI 助手强制遵守的安全与发布纪律 |
| [`docs/deployment.md`](deployment.md) | 服务器初始化、Nginx 反代与环境变量配置详情 |
