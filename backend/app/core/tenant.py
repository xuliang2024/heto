from collections.abc import AsyncGenerator
from dataclasses import dataclass
from datetime import datetime, timezone
from uuid import UUID

from fastapi import Depends, HTTPException, Query, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import jwt
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_public_db, open_tenant_session
from app.core.security import decode_access_token
from app.models.entities import Seal, SealPermission, Tenant, TenantMember, User

bearer_scheme = HTTPBearer(auto_error=False)

ROLE_RANK = {
    "viewer": 1,
    "operator": 2,
    "seal_admin": 3,
    "owner": 4,
}


@dataclass
class AuthContext:
    user_id: UUID
    member_id: UUID
    user_email: str
    display_name: str
    tenant_id: UUID
    tenant_name: str
    role: str
    client_ip: str


def _resolve_client_ip(request: Request) -> str:
    for header in ("cf-connecting-ip", "x-real-ip", "x-forwarded-for"):
        val = request.headers.get(header)
        if val:
            first = val.split(",")[0].strip()
            if first:
                return first[:64]
    return request.client.host if request.client else "127.0.0.1"


async def get_current_context(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    token_query: str | None = Query(default=None, alias="token"),
    db: AsyncSession = Depends(get_public_db),
) -> AuthContext:
    raw_token = credentials.credentials if credentials else token_query
    if not raw_token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="未提供认证凭证")
    try:
        payload = decode_access_token(raw_token)
        user_id = UUID(payload["sub"])
        tenant_id = UUID(payload["tid"])
    except (jwt.PyJWTError, KeyError, ValueError) as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="登录凭证无效或已过期") from exc

    stmt = (
        select(User, Tenant, TenantMember)
        .join(TenantMember, TenantMember.user_id == User.id)
        .join(Tenant, Tenant.id == TenantMember.tenant_id)
        .where(
            User.id == user_id,
            Tenant.id == tenant_id,
            TenantMember.status == "active",
        )
    )
    row = (await db.execute(stmt)).first()
    if not row:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="无权访问当前企业租户空间")

    user, tenant, member = row
    client_ip = _resolve_client_ip(request)
    return AuthContext(
        user_id=user.id,
        member_id=member.id,
        user_email=user.email,
        display_name=user.display_name,
        tenant_id=tenant.id,
        tenant_name=tenant.name,
        role=member.role,
        client_ip=client_ip,
    )


async def get_tenant_db(ctx: AuthContext = Depends(get_current_context)) -> AsyncGenerator[AsyncSession, None]:
    """每个租户请求强制注入 PostgreSQL RLS 租户变量 app.current_tenant_id。"""
    async for session in open_tenant_session(ctx.tenant_id):
        yield session


def require_min_role(min_role: str):
    async def checker(ctx: AuthContext = Depends(get_current_context)) -> AuthContext:
        if ROLE_RANK.get(ctx.role, 0) < ROLE_RANK.get(min_role, 99):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"权限不足：该操作至少需要 {min_role} 角色（当前为 {ctx.role}）",
            )
        return ctx

    return checker


def is_seal_manager(role: str) -> bool:
    """owner 与 seal_admin 默认拥有全部启用印章的使用权与授权管理权。"""
    return ROLE_RANK.get(role, 0) >= ROLE_RANK["seal_admin"]


async def get_authorized_seal_ids(db: AsyncSession, ctx: AuthContext, candidate_seal_ids: set[UUID] | None = None) -> set[UUID]:
    """返回当前用户在当前租户内拥有使用授权的印章 ID 集合（不校验印章冻结状态）。"""
    if ctx.role == "viewer" or ROLE_RANK.get(ctx.role, 0) < ROLE_RANK["operator"]:
        return set()
    if is_seal_manager(ctx.role):
        if candidate_seal_ids is not None:
            return set(candidate_seal_ids)
        stmt = select(Seal.id)
        return set((await db.execute(stmt)).scalars().all())

    now = datetime.now(timezone.utc)
    stmt = select(SealPermission.seal_id).where(
        SealPermission.member_id == ctx.member_id,
        or_(SealPermission.expires_at.is_(None), SealPermission.expires_at > now),
    )
    if candidate_seal_ids is not None:
        if not candidate_seal_ids:
            return set()
        stmt = stmt.where(SealPermission.seal_id.in_(candidate_seal_ids))
    return set((await db.execute(stmt)).scalars().all())


async def count_member_usable_seals(
    tenant_id: UUID,
    member_id: UUID,
    role: str,
    member_status: str = "active",
) -> int:
    """在目标租户 RLS 上下文中统计指定成员当前实际可用的启用印章数量。"""
    if member_status != "active" or role == "viewer" or ROLE_RANK.get(role, 0) < ROLE_RANK["operator"]:
        return 0
    async for tdb in open_tenant_session(tenant_id):
        if is_seal_manager(role):
            val = (
                await tdb.execute(select(func.count(Seal.id)).where(Seal.status == "active"))
            ).scalar_one()
            return int(val or 0)
        now = datetime.now(timezone.utc)
        val = (
            await tdb.execute(
                select(func.count(func.distinct(Seal.id)))
                .join(SealPermission, SealPermission.seal_id == Seal.id)
                .where(
                    Seal.status == "active",
                    SealPermission.member_id == member_id,
                    or_(SealPermission.expires_at.is_(None), SealPermission.expires_at > now),
                )
            )
        ).scalar_one()
        return int(val or 0)
    return 0


async def assert_can_use_seals(db: AsyncSession, ctx: AuthContext, seals: list[Seal]) -> None:
    """强校验当前用户是否获准使用目标印章列表；任意一枚未授权或已过期即抛出 403。"""
    if not seals:
        return
    if ctx.role == "viewer" or ROLE_RANK.get(ctx.role, 0) < ROLE_RANK["operator"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="当前角色无用印权限，请联系企业管理员调整权限",
        )
    if is_seal_manager(ctx.role):
        return

    allowed = await get_authorized_seal_ids(db, ctx, {s.id for s in seals})
    denied = [s.name for s in seals if s.id not in allowed]
    if denied:
        names = "、".join(f"「{n}」" for n in denied)
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"您未获得印章{names}的使用授权（或授权已过期），请联系企业管理员或印章管理员授权",
        )
