import re
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.security import HTTPAuthorizationCredentials
import jwt
from sqlalchemy import case, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_public_db
from app.core.security import create_access_token, decode_access_token, hash_password, verify_password
from app.core.tenant import (
    AuthContext,
    bearer_scheme,
    count_member_usable_seals,
    get_current_context,
)
from app.models.entities import Tenant, TenantMember, User
from app.schemas.dto import (
    AuthResponse,
    LoginRequest,
    RegisterRequest,
    SwitchTenantRequest,
    TenantMembershipOut,
)

router = APIRouter(prefix="/auth", tags=["认证与多租户上下文"])


def is_tenant_profile_completed(tenant: Tenant) -> bool:
    return bool(
        (tenant.credit_code or "").strip()
        and (tenant.legal_representative or "").strip()
        and (tenant.contact_phone or "").strip()
    )


async def _load_memberships(db: AsyncSession, user_id: uuid.UUID) -> list[TenantMembershipOut]:
    role_order = case(
        (TenantMember.role == "owner", 0),
        (TenantMember.role == "admin", 1),
        (TenantMember.role == "operator", 2),
        else_=3,
    )
    stmt = (
        select(Tenant, TenantMember)
        .join(TenantMember, TenantMember.tenant_id == Tenant.id)
        .where(TenantMember.user_id == user_id, TenantMember.status == "active")
        .order_by(Tenant.created_at.asc(), role_order.asc(), Tenant.id.asc())
    )
    rows = (await db.execute(stmt)).all()
    result: list[TenantMembershipOut] = []
    for t, m in rows:
        usable_seal_count = await count_member_usable_seals(t.id, m.id, m.role, m.status)
        result.append(
            TenantMembershipOut(
                tenant_id=t.id,
                tenant_name=t.name,
                slug=t.slug,
                plan_tier=t.plan_tier,
                role=m.role,
                profile_completed=is_tenant_profile_completed(t),
                usable_seal_count=usable_seal_count,
                quota_config=t.quota_config,
            )
        )
    return result


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
async def register(payload: RegisterRequest, db: AsyncSession = Depends(get_public_db)):
    exists = (await db.execute(select(User).where(User.email == payload.email.lower()))).scalar_one_or_none()
    if exists:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="该邮箱已注册")

    base_slug = re.sub(r"[^a-z0-9]+", "-", payload.tenant_name.lower()).strip("-") or "org"
    slug = f"{base_slug}-{uuid.uuid4().hex[:6]}"

    tenant = Tenant(name=payload.tenant_name.strip(), slug=slug, plan_tier="pro")
    user = User(
        email=payload.email.strip().lower(),
        password_hash=hash_password(payload.password),
        display_name=payload.display_name.strip(),
    )
    db.add_all([tenant, user])
    await db.flush()

    member = TenantMember(tenant_id=tenant.id, user_id=user.id, role="owner", status="active")
    db.add(member)
    await db.commit()

    memberships = await _load_memberships(db, user.id)
    active = memberships[0]
    token = create_access_token(user.id, active.tenant_id, active.role)
    return AuthResponse(
        access_token=token,
        user_id=user.id,
        email=user.email,
        display_name=user.display_name,
        active_tenant=active,
        memberships=memberships,
    )


@router.post("/login", response_model=AuthResponse)
async def login(payload: LoginRequest, db: AsyncSession = Depends(get_public_db)):
    user = (await db.execute(select(User).where(User.email == payload.email.strip().lower()))).scalar_one_or_none()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="邮箱或密码错误")

    memberships = await _load_memberships(db, user.id)
    if not memberships:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="账号未归属任何有效企业租户")

    active = memberships[0]
    if payload.tenant_id:
        matched = next((m for m in memberships if m.tenant_id == payload.tenant_id), None)
        if not matched:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="无权登录指定企业租户")
        active = matched

    token = create_access_token(user.id, active.tenant_id, active.role)
    return AuthResponse(
        access_token=token,
        user_id=user.id,
        email=user.email,
        display_name=user.display_name,
        active_tenant=active,
        memberships=memberships,
    )


@router.post("/switch-tenant", response_model=AuthResponse)
async def switch_tenant(
    payload: SwitchTenantRequest,
    ctx: AuthContext = Depends(get_current_context),
    db: AsyncSession = Depends(get_public_db),
):
    memberships = await _load_memberships(db, ctx.user_id)
    target = next((m for m in memberships if m.tenant_id == payload.tenant_id), None)
    if not target:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="您不是目标企业的成员，禁止跨租户切换")

    token = create_access_token(ctx.user_id, target.tenant_id, target.role)
    return AuthResponse(
        access_token=token,
        user_id=ctx.user_id,
        email=ctx.user_email,
        display_name=ctx.display_name,
        active_tenant=target,
        memberships=memberships,
    )


@router.get("/me", response_model=AuthResponse)
async def get_me(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    token_query: str | None = Query(default=None, alias="token"),
    db: AsyncSession = Depends(get_public_db),
):
    raw_token = credentials.credentials if credentials else token_query
    if not raw_token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="未提供认证凭证")
    try:
        payload = decode_access_token(raw_token)
        user_id = uuid.UUID(payload["sub"])
        token_tenant_id = uuid.UUID(payload["tid"])
    except (jwt.PyJWTError, KeyError, ValueError) as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="登录凭证无效或已过期") from exc

    user = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="用户账号不存在或已失效")

    memberships = await _load_memberships(db, user.id)
    if not memberships:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="账号未归属任何有效企业租户")

    # 若当前企业已被停用或移出但用户仍属其他活跃企业，自动平滑回退至首个有效企业空间
    active = next((m for m in memberships if m.tenant_id == token_tenant_id), memberships[0])
    token = create_access_token(user.id, active.tenant_id, active.role)
    return AuthResponse(
        access_token=token,
        user_id=user.id,
        email=user.email,
        display_name=user.display_name,
        active_tenant=active,
        memberships=memberships,
    )
