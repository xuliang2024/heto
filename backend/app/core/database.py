from collections.abc import AsyncGenerator
from uuid import UUID

from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from app.core.config import get_settings


class Base(DeclarativeBase):
    pass


settings = get_settings()

# 业务应用连接池：强制走非超级用户 hetong_app，保障 PostgreSQL RLS 生效
app_engine = create_async_engine(settings.DATABASE_URL, pool_pre_ping=True, future=True)
AppSessionLocal = async_sessionmaker(app_engine, expire_on_commit=False, class_=AsyncSession)

# 管理员连接池：仅用于表结构初始化与 RLS Policy 安装
admin_engine = create_async_engine(settings.ADMIN_DATABASE_URL, pool_pre_ping=True, future=True)
AdminSessionLocal = async_sessionmaker(admin_engine, expire_on_commit=False, class_=AsyncSession)


async def get_public_db() -> AsyncGenerator[AsyncSession, None]:
    """公共认证表会话（不绑定单一租户 RLS，仅限 auth / tenant 成员查询）。"""
    async with AppSessionLocal() as session:
        yield session


async def open_tenant_session(tenant_id: UUID | str) -> AsyncGenerator[AsyncSession, None]:
    """
    打开已注入 PostgreSQL RLS 租户上下文的数据库会话。
    使用 after_begin + SET LOCAL（is_local=true）：
    - 每次事务开始自动在当前物理连接绑定租户 ID，即便 session 内多次 commit/refresh 跨连接也 100% 安全；
    - 事务提交或回滚后 PostgreSQL 内核自动清除 LOCAL 变量，连接归还连接池零残留、零并发串租户风险。
    """
    tid = str(tenant_id)
    async with AppSessionLocal() as session:
        @event.listens_for(session.sync_session, "after_begin")
        def _set_tenant_local(_sess, _tx, connection):
            connection.execute(
                text("SELECT set_config('app.current_tenant_id', :tid, true)"),
                {"tid": tid},
            )

        yield session
