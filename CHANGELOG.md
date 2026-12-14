# 更新日志（Changelog）

本文件记录印契云（Heto）的正式版本变更，遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/) 与语义化版本规范（SemVer）。

<!-- release-anchor -->

## [v1.1.0] - 2026-12-14

新增语义化版本管理脚本、并发锁保护、自动 CHANGELOG/Tag/GitHub Release 推送与应急回滚 SOP

### 新增功能
- feat(release): 新增语义化版本管理、并发锁发布脚本与完整上线流程文档 (`4550941`)

## [v1.0.0] - 2026-12-14

### 首个开源版本发布

- **多租户硬隔离**：基于 PostgreSQL 16 `FORCE ROW LEVEL SECURITY` 与非超管应用角色 `hetong_app` 实现数据库底层强隔离，支持单账号多企业空间切换、四级角色与跨企业公章细粒度授权。
- **电子章资产加密与智能抠图**：高清透明印章原图采用 `HKDF-SHA256` + `AES-256-GCM` 按租户独立信封加密落盘，支持白纸实拍红/蓝章去底抠图与防盗水印缩略图预览。
- **合同全链路与可视化盖章**：策略模式 `.docx` → PDF 定版转档、末页倒序毫秒级规则预放落章、PDF.js 高清画布拖拽微调、多页等分骑缝章与跨页拼合检验；无待盖章合同时自动引导直接上传新合同。
- **双模式防篡改签发与不可变审计**：支持防篡改图像合成与 `/BM /Multiply` 正片叠底保留文字层双模式；PostgreSQL 权限回收与触发器保障 `seal_audit_logs` 不可修改或删除。
