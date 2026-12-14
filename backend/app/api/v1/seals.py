import base64
from datetime import datetime, timezone
from decimal import Decimal
import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile, status
from sqlalchemy import delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_public_db
from app.core.security import decrypt_tenant_blob, encrypt_tenant_blob
from app.core.storage import get_storage
from app.core.tenant import (
    AuthContext,
    assert_can_use_seals,
    get_authorized_seal_ids,
    get_current_context,
    get_tenant_db,
    is_seal_manager,
    require_min_role,
)
from app.models.entities import Seal, SealPermission, TenantMember, User
from app.schemas.dto import SealOut, SealPermissionOut, SealPermissionsPutRequest, SealStatusPatch
from app.services.seal_extractor import (
    build_watermarked_preview,
    extract_seal_from_image,
    generate_demo_paper_photo_png,
)

router = APIRouter(prefix="/seals", tags=["电子章资产库"])


def _normalize_dt(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _seal_to_out(seal: Seal, *, can_use: bool = True, authorized_member_count: int = 0) -> SealOut:
    return SealOut(
        id=seal.id,
        tenant_id=seal.tenant_id,
        name=seal.name,
        entity_name=seal.entity_name,
        seal_type=seal.seal_type,
        width_mm=float(seal.width_mm),
        height_mm=float(seal.height_mm),
        status=seal.status,
        usage_count=seal.usage_count,
        preview_url=f"/api/v1/seals/{seal.id}/preview",
        can_use=can_use,
        authorized_member_count=authorized_member_count,
        created_at=seal.created_at,
    )


async def _load_seal_permissions_out(
    seal_id: uuid.UUID,
    tenant_id: uuid.UUID,
    db: AsyncSession,
    pub_db: AsyncSession,
) -> list[SealPermissionOut]:
    perms = (
        await db.execute(
            select(SealPermission)
            .where(SealPermission.seal_id == seal_id, SealPermission.member_id.is_not(None))
            .order_by(SealPermission.created_at.asc())
        )
    ).scalars().all()
    if not perms:
        return []

    member_ids = {p.member_id for p in perms if p.member_id}
    granter_ids = {p.granted_by for p in perms if p.granted_by}

    member_rows = (
        await pub_db.execute(
            select(TenantMember, User)
            .join(User, User.id == TenantMember.user_id)
            .where(TenantMember.tenant_id == tenant_id, TenantMember.id.in_(member_ids))
        )
    ).all()
    member_map = {m.id: (m, u) for m, u in member_rows}

    granter_map: dict[uuid.UUID, str] = {}
    if granter_ids:
        g_rows = (await pub_db.execute(select(User.id, User.display_name).where(User.id.in_(granter_ids)))).all()
        granter_map = {uid: uname for uid, uname in g_rows}

    now = datetime.now(timezone.utc)
    result: list[SealPermissionOut] = []
    for p in perms:
        if not p.member_id or p.member_id not in member_map:
            continue
        m, u = member_map[p.member_id]
        exp_norm = _normalize_dt(p.expires_at)
        result.append(
            SealPermissionOut(
                id=p.id,
                seal_id=p.seal_id,
                member_id=m.id,
                user_id=u.id,
                display_name=u.display_name,
                email=u.email,
                member_role=m.role,
                member_status=m.status,
                granted_by_name=granter_map.get(p.granted_by) if p.granted_by else None,
                expires_at=p.expires_at,
                is_expired=bool(exp_norm is not None and exp_norm <= now),
                created_at=p.created_at,
            )
        )
    return result


@router.get("", response_model=list[SealOut])
async def list_seals(
    status_filter: str | None = Query(default=None, alias="status"),
    usable_only: bool = Query(default=False),
    ctx: AuthContext = Depends(get_current_context),
    db: AsyncSession = Depends(get_tenant_db),
    pub_db: AsyncSession = Depends(get_public_db),
):
    stmt = select(Seal).order_by(Seal.created_at.desc())
    if status_filter:
        stmt = stmt.where(Seal.status == status_filter)
    seals = (await db.execute(stmt)).scalars().all()
    if not seals:
        return []

    seal_ids = {s.id for s in seals}
    usable_ids = await get_authorized_seal_ids(db, ctx, seal_ids)

    # 统计每枚印章有效授权的活跃经办人数
    now = datetime.now(timezone.utc)
    active_operator_ids = set(
        (
            await pub_db.execute(
                select(TenantMember.id).where(
                    TenantMember.tenant_id == ctx.tenant_id,
                    TenantMember.role == "operator",
                    TenantMember.status == "active",
                )
            )
        )
        .scalars()
        .all()
    )
    auth_counts: dict[uuid.UUID, int] = {}
    if active_operator_ids:
        valid_perms = (
            await db.execute(
                select(SealPermission.seal_id, SealPermission.member_id).where(
                    SealPermission.seal_id.in_(seal_ids),
                    SealPermission.member_id.in_(active_operator_ids),
                    or_(SealPermission.expires_at.is_(None), SealPermission.expires_at > now),
                )
            )
        ).all()
        seen_pairs: dict[uuid.UUID, set[uuid.UUID]] = {}
        for sid, mid in valid_perms:
            if mid:
                seen_pairs.setdefault(sid, set()).add(mid)
        auth_counts = {sid: len(mids) for sid, mids in seen_pairs.items()}

    outputs: list[SealOut] = []
    for s in seals:
        can_use = s.id in usable_ids
        if usable_only and not (can_use and s.status == "active"):
            continue
        outputs.append(
            _seal_to_out(
                s,
                can_use=can_use,
                authorized_member_count=auth_counts.get(s.id, 0),
            )
        )
    return outputs


@router.get("/demo-paper-photo")
async def get_demo_paper_photo(ctx: AuthContext = Depends(get_current_context)):
    """返回模拟白纸实拍红章图（带光照渐变），供前端实时演示实章抠红去底。"""
    jpeg_bytes = generate_demo_paper_photo_png(ctx.tenant_name, sub_text="业务专用章")
    return Response(content=jpeg_bytes, media_type="image/jpeg")


@router.post("/extract-preview")
async def extract_preview(
    file: UploadFile = File(...),
    threshold: int = Form(default=35, ge=5, le=120),
    gain: float = Form(default=1.35, ge=0.5, le=3.0),
    color_mode: str = Form(default="red"),
    enhance: float = Form(default=0.65, ge=0.0, le=1.0),
    force_extract: bool = Form(default=True),
    _: AuthContext = Depends(get_current_context),
):
    raw = await file.read()
    if len(raw) > 10 * 1024 * 1024:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="图片大小不得超过 10MB")
    try:
        transparent_png = extract_seal_from_image(
            raw,
            threshold=threshold,
            gain=gain,
            color_mode=color_mode,
            force_extract=force_extract,
            enhance=enhance,
        )
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"印章图片解析失败: {exc}") from exc

    return {
        "image_base64": "data:image/png;base64," + base64.b64encode(transparent_png).decode("ascii"),
        "byte_size": len(transparent_png),
    }


@router.post("", response_model=SealOut, status_code=status.HTTP_201_CREATED)
async def create_seal(
    file: UploadFile = File(...),
    name: str = Form(..., min_length=1, max_length=120),
    entity_name: str = Form(..., min_length=1, max_length=200),
    seal_type: str = Form(default="contract"),
    width_mm: float = Form(default=42.0, ge=10.0, le=80.0),
    height_mm: float = Form(default=42.0, ge=10.0, le=80.0),
    threshold: int = Form(default=35, ge=5, le=120),
    gain: float = Form(default=1.35, ge=0.5, le=3.0),
    color_mode: str = Form(default="red"),
    enhance: float = Form(default=0.65, ge=0.0, le=1.0),
    force_extract: bool = Form(default=False),
    ctx: AuthContext = Depends(require_min_role("seal_admin")),
    db: AsyncSession = Depends(get_tenant_db),
):
    raw = await file.read()
    if not raw or len(raw) > 10 * 1024 * 1024:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="无效的印章图片（上限 10MB）")

    try:
        transparent_png = extract_seal_from_image(
            raw,
            threshold=threshold,
            gain=gain,
            color_mode=color_mode,
            force_extract=force_extract,
            enhance=enhance,
        )
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"印章标准化失败: {exc}") from exc

    storage = get_storage()
    # 高清原图按租户独立密钥 AES-256-GCM 加密存储
    encrypted_blob = encrypt_tenant_blob(ctx.tenant_id, transparent_png)
    preview_png = build_watermarked_preview(transparent_png)

    encrypted_key = storage.put_bytes(ctx.tenant_id, "seals_enc", encrypted_blob, ".bin")
    preview_key = storage.put_bytes(ctx.tenant_id, "seals_preview", preview_png, ".png")

    seal = Seal(
        tenant_id=ctx.tenant_id,
        name=name.strip(),
        entity_name=entity_name.strip(),
        seal_type=seal_type,
        width_mm=Decimal(f"{width_mm:.2f}"),
        height_mm=Decimal(f"{height_mm:.2f}"),
        encrypted_key=encrypted_key,
        preview_key=preview_key,
        status="active",
        created_by=ctx.user_id,
    )
    db.add(seal)
    await db.commit()
    await db.refresh(seal)
    return _seal_to_out(seal)


@router.get("/{seal_id}/preview")
async def get_seal_preview(
    seal_id: uuid.UUID,
    clean: bool = Query(default=False, description="盖章工作台画布叠放时返回无水印透明图（仅限授权用户）"),
    ctx: AuthContext = Depends(get_current_context),
    db: AsyncSession = Depends(get_tenant_db),
):
    seal = (await db.execute(select(Seal).where(Seal.id == seal_id))).scalar_one_or_none()
    if not seal:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="印章不存在或无权访问")

    storage = get_storage()
    if clean:
        # 强制校验用印授权，防止未授权成员拉取无水印印章原图
        await assert_can_use_seals(db, ctx, [seal])
        # 仅在已鉴权且处于工作台画布预览时解密（高清原图仅在后端合成使用）
        enc_bytes = storage.get_bytes(ctx.tenant_id, seal.encrypted_key)
        plain_png = decrypt_tenant_blob(ctx.tenant_id, enc_bytes)
        return Response(content=plain_png, media_type="image/png", headers={"Cache-Control": "private, max-age=120"})

    prev_bytes = storage.get_bytes(ctx.tenant_id, seal.preview_key)
    return Response(content=prev_bytes, media_type="image/png", headers={"Cache-Control": "private, max-age=120"})


@router.get("/{seal_id}/permissions", response_model=list[SealPermissionOut])
async def list_seal_permissions(
    seal_id: uuid.UUID,
    ctx: AuthContext = Depends(require_min_role("seal_admin")),
    db: AsyncSession = Depends(get_tenant_db),
    pub_db: AsyncSession = Depends(get_public_db),
):
    seal = (await db.execute(select(Seal).where(Seal.id == seal_id))).scalar_one_or_none()
    if not seal:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="印章不存在或无权访问")
    return await _load_seal_permissions_out(seal_id, ctx.tenant_id, db, pub_db)


@router.put("/{seal_id}/permissions", response_model=list[SealPermissionOut])
async def put_seal_permissions(
    seal_id: uuid.UUID,
    payload: SealPermissionsPutRequest,
    ctx: AuthContext = Depends(require_min_role("seal_admin")),
    db: AsyncSession = Depends(get_tenant_db),
    pub_db: AsyncSession = Depends(get_public_db),
):
    seal = (await db.execute(select(Seal).where(Seal.id == seal_id))).scalar_one_or_none()
    if not seal:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="印章不存在或无权访问")

    dedup: dict[uuid.UUID, datetime | None] = {}
    for g in payload.grants:
        dedup[g.member_id] = _normalize_dt(g.expires_at)

    if dedup:
        members = (
            await pub_db.execute(
                select(TenantMember).where(
                    TenantMember.tenant_id == ctx.tenant_id,
                    TenantMember.id.in_(dedup.keys()),
                )
            )
        ).scalars().all()
        if len(members) != len(dedup):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="部分待授权成员不存在或不属于当前企业")
        for m in members:
            if is_seal_manager(m.role):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="企业管理员与印章管理员默认拥有全部启用印章使用权，无需单独授权",
                )
            if m.role == "viewer":
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="只读审计员无用印权限，请先在企业管理中将其调整为「用印经办人」",
                )

    await db.execute(delete(SealPermission).where(SealPermission.seal_id == seal_id))
    for mid, exp in dedup.items():
        db.add(
            SealPermission(
                tenant_id=ctx.tenant_id,
                seal_id=seal_id,
                member_id=mid,
                granted_by=ctx.user_id,
                expires_at=exp,
            )
        )
    await db.commit()
    return await _load_seal_permissions_out(seal_id, ctx.tenant_id, db, pub_db)


@router.patch("/{seal_id}/status", response_model=SealOut)
async def update_seal_status(
    seal_id: uuid.UUID,
    payload: SealStatusPatch,
    _: AuthContext = Depends(require_min_role("seal_admin")),
    db: AsyncSession = Depends(get_tenant_db),
):
    seal = (await db.execute(select(Seal).where(Seal.id == seal_id))).scalar_one_or_none()
    if not seal:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="印章不存在")
    seal.status = payload.status
    await db.commit()
    await db.refresh(seal)
    return _seal_to_out(seal)
