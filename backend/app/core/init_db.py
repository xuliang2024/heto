from sqlalchemy import text

from app.core.database import Base, admin_engine
from app.models import entities  # noqa: F401 - 确保所有 ORM 表注册到 Base.metadata

RLS_TABLES = (
    "seals",
    "seal_permissions",
    "contracts",
    "contract_files",
    "seal_audit_logs",
)


async def init_database_and_rls() -> None:
    """使用管理员连接初始化表结构、赋权给非超级用户 hetong_app，并强制开启 PostgreSQL RLS 与审计防篡改触发器。"""
    async with admin_engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

        # 幂等补充企业档案与印章授权扩展字段（兼容已有数据库平滑升级）
        await conn.execute(text("ALTER TABLE tenants ADD COLUMN IF NOT EXISTS credit_code VARCHAR(64) NOT NULL DEFAULT ''"))
        await conn.execute(text("ALTER TABLE tenants ADD COLUMN IF NOT EXISTS legal_representative VARCHAR(100) NOT NULL DEFAULT ''"))
        await conn.execute(text("ALTER TABLE tenants ADD COLUMN IF NOT EXISTS contact_phone VARCHAR(32) NOT NULL DEFAULT ''"))
        await conn.execute(text("ALTER TABLE tenants ADD COLUMN IF NOT EXISTS address VARCHAR(300) NOT NULL DEFAULT ''"))
        await conn.execute(text("ALTER TABLE tenants ADD COLUMN IF NOT EXISTS bank_accounts JSONB NOT NULL DEFAULT '[]'::jsonb"))
        await conn.execute(text("ALTER TABLE tenants ADD COLUMN IF NOT EXISTS license_files JSONB NOT NULL DEFAULT '[]'::jsonb"))

        await conn.execute(
            text(
                "ALTER TABLE seal_permissions ADD COLUMN IF NOT EXISTS granted_by UUID REFERENCES users(id) ON DELETE SET NULL"
            )
        )
        await conn.execute(
            text("ALTER TABLE seal_permissions ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ")
        )
        await conn.execute(
            text("ALTER TABLE seal_permissions ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now()")
        )
        await conn.execute(
            text(
                """
                CREATE UNIQUE INDEX IF NOT EXISTS uq_seal_permissions_seal_member
                ON seal_permissions (seal_id, member_id)
                WHERE member_id IS NOT NULL
                """
            )
        )

        # 赋权给应用角色 hetong_app（注意：对 seal_audit_logs 仅赋予 SELECT/INSERT）
        await conn.execute(text("GRANT USAGE ON SCHEMA public TO hetong_app"))
        await conn.execute(text("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO hetong_app"))
        await conn.execute(text("REVOKE UPDATE, DELETE ON seal_audit_logs FROM hetong_app"))

        # 对核心租户业务表启用并强制执行 PostgreSQL 行级安全策略（RLS）
        for table in RLS_TABLES:
            await conn.execute(text(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY"))
            await conn.execute(text(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY"))
            await conn.execute(text(f"DROP POLICY IF EXISTS tenant_isolation_policy ON {table}"))
            await conn.execute(
                text(
                    f"""
                    CREATE POLICY tenant_isolation_policy ON {table}
                    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
                    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
                    """
                )
            )

        # 安装审计日志不可篡改触发器（双保险：即便超级用户也禁止 UPDATE/DELETE）
        await conn.execute(
            text(
                """
                CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
                RETURNS trigger AS $$
                BEGIN
                    RAISE EXCEPTION 'seal_audit_logs is append-only and cannot be modified or deleted';
                END;
                $$ LANGUAGE plpgsql;
                """
            )
        )
        await conn.execute(text("DROP TRIGGER IF EXISTS trg_seal_audit_logs_immutable ON seal_audit_logs"))
        await conn.execute(
            text(
                """
                CREATE TRIGGER trg_seal_audit_logs_immutable
                BEFORE UPDATE OR DELETE ON seal_audit_logs
                FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();
                """
            )
        )
