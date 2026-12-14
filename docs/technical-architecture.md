# 印契云（Heto）技术架构

读者：后端、前端、运维与安全审计人员  
配套文档：[部署指南](deployment.md)

## 1. 总体定位与选型

印契云（Heto）是一套面向企业与集团的多租户合同与电子印章签发系统，核心目标是在**数据库底层隔离、印章资产防泄露、合同签发防篡改、审计日志不可抵赖**四个维度做到工程级闭环：

| 层 | 技术选型 | 核心职责 |
| --- | --- | --- |
| Web 前端 | React 19 · TypeScript 5 · Vite 6 · Tailwind CSS · PDF.js | 官网与交互沙盒、多租户工作台、高清 PDF 画布落章与骑缝预览 |
| API 与引擎 | FastAPI · SQLAlchemy 2 (async) · asyncpg · PyMuPDF · Pillow · NumPy | 多租户鉴权、白纸红章抠图、规则落章定位、双模式 PDF 盖章与骑缝合成 |
| 文档转档 | 策略模式适配器（Cloud API / OnlyOffice / LibreOffice / Headless Chrome） | `.docx` → 定版 PDF 保真转换，完整保留原件与定版版本链 |
| 数据与隔离 | PostgreSQL 16（`FORCE ROW LEVEL SECURITY` + 不可变触发器） | 租户数据行级强隔离、审计日志 Append-only 硬约束 |
| 文件存储 | 租户前缀隔离存储 + HKDF-SHA256 / AES-256-GCM 信封加密 | 印章原图密文落盘、合同三阶段文件隔离存储与短期预签名下载 |

## 2. 系统拓扑

```mermaid
flowchart LR
    Browser["浏览器 (官网 / 工作台)"] --> Pages["静态托管 (Cloudflare Pages / Nginx)"]
    Browser -->|"HTTPS + Bearer JWT"| Proxy["Nginx 反向代理"]
    Proxy --> API["FastAPI 后端"]

    subgraph Backend["应用与处理引擎"]
        API --> Auth["多租户鉴权与角色权限"]
        API --> Extractor["印章提取与防盗水印"]
        API --> Converter["DOCX 转 PDF 策略引擎"]
        API --> Stamper["PyMuPDF 盖章 / 骑缝合成引擎"]
    end

    subgraph Data["数据与安全边界"]
        PG["PostgreSQL 16 (FORCE RLS + 审计触发器)"]
        Storage["租户隔离文件存储 (AES-256-GCM 密文印章)"]
    end

    API -->|"hetong_app (非超管 + SET LOCAL tenant_id)"| PG
    API --> Storage
```

## 3. 多租户硬隔离（PostgreSQL FORCE RLS）

### 3.1 双角色数据库权限分离

系统严格区分两个数据库连接，不依赖开发人员自觉加 `WHERE tenant_id = ?`：

- **`ADMIN_DATABASE_URL`（超级用户 / 迁移角色）**：仅在服务启动初始化阶段（`backend/app/core/init_db.py`）用于建表、增量补字段、安装 RLS 策略与审计触发器，不进入任何业务接口。
- **`DATABASE_URL`（`hetong_app` 应用角色）**：通过 `deploy/postgres-init.sh` 创建为 `NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`，并在每次租户请求事务中通过 `SET LOCAL app.current_tenant_id = '<tenant_id>'` 注入当前租户 UUID。

受 `ENABLE ROW LEVEL SECURITY` 与 `FORCE ROW LEVEL SECURITY` 双重保护的核心业务表包括：
- `seals`（电子印章）
- `seal_permissions`（公章细粒度授权）
- `contracts`（合同主表）
- `contract_files`（合同原件 / 定版 PDF / 已签发成品）
- `seal_audit_logs`（用印审计存证）

当会话未注入 `app.current_tenant_id` 时，所有受保护表默认返回 0 行；跨租户读、改、删在数据库层即被拦截，彻底消除漏写过滤条件导致的越权风险。

### 3.2 四级角色与跨企业公章授权

一个账号可归属多家企业空间并在顶部实时切换（签发携带目标 `tenant_id` 的独立 JWT）。每家企业内实行四级角色：

| 角色 | 说明 |
| --- | --- |
| `owner`（企业管理员） | 企业档案、成员管理、跨企业子账号编排、电子章管理与用印签发 |
| `seal_admin`（印章管理员） | 管理电子章生命周期（新增 / 冻结 / 吊销）与成员用章授权 |
| `operator`（用印经办人） | 上传合同、对**已获授权且未过期**的公章执行盖章签发 |
| `viewer`（只读审计员） | 只读查看合同台账、下载成品与核验用印审计日志，禁止上传与盖章 |

## 4. 电子印章资产保护与智能抠图

### 4.1 租户级信封加密（HKDF + AES-256-GCM）

- 每个租户使用 `HKDF-SHA256(ikm=MASTER_KEK_SECRET, info=tenant_id)` 派生独立 256-bit 数据密钥，使用 `AES-256-GCM` 对透明背景高清印章 PNG 加密落盘（自定义密文头 `HTENC1` + 随机 Nonce + AAD 认证）。
- 即便发生磁盘文件泄露，其他租户密钥解密亦会触发 `InvalidTag` 认证异常。
- 电子章列表页只下发带斜向防盗水印的低清预览图（`preview_key`），高清无水印原图仅在通过授权校验后参与工作台画布合成或后端签发。

### 4.2 白纸实拍红 / 蓝章提取

`backend/app/services/seal_extractor.py` 基于 NumPy + Pillow 对白纸实拍或扫描印章照片执行：
1. 局部背景亮度估计与光照阴影补偿；
2. 红 / 蓝通道色度分离与可调阈值（`threshold`）/ 增益（`gain`）/ 印泥增强（`enhance`）；
3. 有效印章像素外接矩形自动裁剪、居中归一化并输出高透明 PNG，前端锁定国标物理尺寸（mm）。

## 5. 合同转档、规则定位与双模式防篡改签发

### 5.1 策略模式 Word → PDF 转档

`backend/app/services/converter/` 通过统一接口 `DocumentConverter` 自动或按配置选择驱动：
1. `cloud`：外部高保真云转码 API；
2. `onlyoffice`：自托管 OnlyOffice Document Server；
3. `libreoffice`：容器内置 `libreoffice-writer` + `fonts-noto-cjk` 中文字体；
4. `local_chrome`：本地开发兜底（`python-docx` → HTML → Headless Chrome 打印 A4 PDF）。

单份合同完整保留 `source`（原件）→ `converted_pdf`（定版 PDF）→ `stamped_pdf`（历次签发成品）版本链。

### 5.2 毫秒级规则预放落章

`backend/app/services/anchor_locator.py` 在定版 PDF 生成阶段离线提取每页文本块坐标并持久化为锚点 JSON。打开盖章工作台时，按**末页倒序**优先匹配当前企业名称与「甲方 / 乙方 / 盖章 / 签章」锚点，毫秒级计算归一化落章坐标 `(cx_ratio, cy_ratio)` —— **零 AI 调用费用、合同全文不外发第三方**。

### 5.3 正章、多页骑缝章与双安全签发模式

`backend/app/services/pdf_stamper.py` 基于 `PyMuPDF` 实现：
- **精确物理尺寸换算**：按 `width_mm × height_mm`（1 mm = `72 / 25.4` pt）与归一化中心坐标落章，兼容含 `90°/180°/270°` 旋转页面的 PDF。
- **多页自动等分骑缝章**：支持左/右边缘、纵向比例同步、跳过封面首页，以及超过单组页数（默认 12 页）自动分组循环切片。
- **双安全输出模式**：
  - `flattened_image`（推荐，防篡改图像合成）：以高 DPI 将文本与红章像素融合为整页不可编辑图像，防止分离抠取红章或二次篡改条款。
  - `vector_overlay`（保留可选中文字层）：以 PDF `/BM /Multiply` 正片叠底混合模式叠加印章，正文保持可复制检索且体积更小。

## 6. 不可变审计与预签名下载

- **数据库级 Append-only 审计**：`seal_audit_logs` 既回收了应用角色的 `UPDATE` / `DELETE` 权限，又挂载了 `BEFORE UPDATE OR DELETE` 触发器 `trg_seal_audit_logs_immutable`，连数据库管理员也无法直接篡改或删除历史用印记录。
- **成品存证与短期预签名下载**：每次签发写入成品 `SHA-256` 指纹、操作人、IP、落章明细与摘要；所有文件下载链接附带 `HMAC-SHA256(DOWNLOAD_SIGN_SECRET)` 短期签名（默认 300 秒过期）并绑定 `tenant_id`，任意参数篡改返回 `403`。
