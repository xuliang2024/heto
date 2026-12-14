from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
import re
from urllib.parse import quote
import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile, status
from PIL import Image
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.auth import _load_memberships, is_tenant_profile_completed
from app.core.database import get_public_db, open_tenant_session
from app.core.security import create_access_token, decrypt_tenant_blob, encrypt_tenant_blob, hash_password
from app.core.storage import get_storage
from app.core.tenant import (
    ROLE_RANK,
    AuthContext,
    count_member_usable_seals,
    get_current_context,
    get_tenant_db,
    is_seal_manager,
    require_min_role,
)
from app.models.entities import Seal, SealPermission, Tenant, TenantMember, User
from app.schemas.dto import (
    AddMemberRequest,
    AddMemberResponse,
    AuthResponse,
    BankAccountItem,
    CreateWorkspaceRequest,
    CrossTenantAccessPutRequest,
    CrossTenantCandidateOut,
    CrossTenantEnterpriseAccessOut,
    CrossTenantMemberAccessOut,
    CrossTenantSealBriefOut,
    EnterpriseLicenseOut,
    EnterpriseMemberOut,
    EnterpriseProfileOut,
    EnterpriseUpdateRequest,
    MemberOtherTenantOut,
    MemberSealGrantOut,
    MemberSealPermissionsPutRequest,
    UpdateMemberRequest,
)

router = APIRouter(prefix="/enterprise", tags=["企业空间与成员权限管理"])

MAX_BANK_ACCOUNTS = 20
MAX_LICENSE_FILES = 10
MAX_LICENSE_BYTES = 10 * 1024 * 1024
ALLOWED_IMAGE_FORMATS: dict[str, tuple[str, str]] = {
    "JPEG": ("image/jpeg", ".jpg"),
    "PNG": ("image/png", ".png"),
    "WEBP": ("image/webp", ".webp"),
}


def _normalize_bank_accounts(items: list[BankAccountItem]) -> list[dict]:
    if len(items) > MAX_BANK_ACCOUNTS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"银行收款账号最多支持 {MAX_BANK_ACCOUNTS} 条",
        )
    normalized: list[dict] = []
    seen_ids: set[str] = set()
    default_found = False

    for idx, item in enumerate(items, start=1):
        account_name = item.account_name.strip()
        bank_name = item.bank_name.strip()
        account_no = re.sub(r"\s+", "", item.account_no.strip())
        if not account_name or not bank_name or len(account_no) < 4:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"第 {idx} 条收款账号信息不完整，请填写开户名、开户银行及有效银行账号",
            )
        acc_id = item.id.strip()
        if not acc_id or acc_id in seen_ids:
            acc_id = uuid.uuid4().hex[:16]
        seen_ids.add(acc_id)

        is_default = bool(item.is_default) and not default_found
        if is_default:
            default_found = True

        normalized.append(
            {
                "id": acc_id,
                "label": item.label.strip()[:40],
                "account_name": account_name[:200],
                "bank_name": bank_name[:200],
                "account_no": account_no[:48],
                "branch_code": re.sub(r"\s+", "", item.branch_code.strip())[:32],
                "remark": item.remark.strip()[:200],
                "is_default": is_default,
            }
        )

    if normalized and not default_found:
        normalized[0]["is_default"] = True

    return normalized


def _serialize_bank_accounts(raw: list | None) -> list[BankAccountItem]:
    if not isinstance(raw, list):
        return []
    result: list[BankAccountItem] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        account_name = str(item.get("account_name") or "").strip()
        bank_name = str(item.get("bank_name") or "").strip()
        account_no = str(item.get("account_no") or "").strip()
        if not account_name or not bank_name or len(account_no) < 4:
            continue
        result.append(
            BankAccountItem(
                id=str(item.get("id") or ""),
                label=str(item.get("label") or ""),
                account_name=account_name,
                bank_name=bank_name,
                account_no=account_no,
                branch_code=str(item.get("branch_code") or ""),
                remark=str(item.get("remark") or ""),
                is_default=bool(item.get("is_default", False)),
            )
        )
    return result


def _license_dict_to_out(item: dict) -> EnterpriseLicenseOut:
    lid = str(item.get("id") or "")
    return EnterpriseLicenseOut(
        id=lid,
        label=str(item.get("label") or "营业执照"),
        original_filename=str(item.get("original_filename") or "license.jpg"),
        mime_type=str(item.get("mime_type") or "image/jpeg"),
        file_size=int(item.get("file_size") or 0),
        preview_url=f"/api/v1/enterprise/licenses/{lid}",
        download_url=f"/api/v1/enterprise/licenses/{lid}?download=true",
        uploaded_at=str(item.get("uploaded_at") or ""),
    )


def _serialize_license_files(raw: list | None) -> list[EnterpriseLicenseOut]:
    if not isinstance(raw, list):
        return []
    return [_license_dict_to_out(item) for item in raw if isinstance(item, dict) and item.get("id")]


def _normalize_dt(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _is_expired(expires_at: datetime | None, now: datetime) -> bool:
    if expires_at is None:
        return False
    return _normalize_dt(expires_at) <= now  # type: ignore[operator]


async def _build_profile_out(
    tenant: Tenant,
    pub_db: AsyncSession,
    tenant_db: AsyncSession,
) -> EnterpriseProfileOut:
    member_rows = (
        await pub_db.execute(select(TenantMember.status).where(TenantMember.tenant_id == tenant.id))
    ).scalars().all()
    seal_rows = (await tenant_db.execute(select(Seal.status))).scalars().all()

    return EnterpriseProfileOut(
        tenant_id=tenant.id,
        name=tenant.name,
        slug=tenant.slug,
        plan_tier=tenant.plan_tier,
        credit_code=tenant.credit_code or "",
        legal_representative=tenant.legal_representative or "",
        contact_phone=tenant.contact_phone or "",
        address=tenant.address or "",
        bank_accounts=_serialize_bank_accounts(tenant.bank_accounts),
        license_files=_serialize_license_files(tenant.license_files),
        profile_completed=is_tenant_profile_completed(tenant),
        quota_config=tenant.quota_config or {},
        member_count=len(member_rows),
        active_member_count=sum(1 for st in member_rows if st == "active"),
        seal_count=len(seal_rows),
        active_seal_count=sum(1 for st in seal_rows if st == "active"),
        created_at=tenant.created_at,
    )


async def _build_member_out_list(
    tenant_id: uuid.UUID,
    pub_db: AsyncSession,
    tenant_db: AsyncSession,
    only_member_id: uuid.UUID | None = None,
    viewer_ctx: AuthContext | None = None,
) -> list[EnterpriseMemberOut]:
    stmt = (
        select(TenantMember, User)
        .join(User, User.id == TenantMember.user_id)
        .where(TenantMember.tenant_id == tenant_id)
    )
    if only_member_id is not None:
        stmt = stmt.where(TenantMember.id == only_member_id)
    rows = (await pub_db.execute(stmt)).all()
    if not rows:
        return []

    seals = (await tenant_db.execute(select(Seal))).scalars().all()
    seal_map = {s.id: s for s in seals}

    perm_stmt = select(SealPermission).where(SealPermission.member_id.is_not(None))
    if only_member_id is not None:
        perm_stmt = perm_stmt.where(SealPermission.member_id == only_member_id)
    perms = (await tenant_db.execute(perm_stmt.order_by(SealPermission.created_at.asc()))).scalars().all()

    now = datetime.now(timezone.utc)
    grants_by_member: dict[uuid.UUID, list[MemberSealGrantOut]] = {}
    for p in perms:
        if not p.member_id or p.seal_id not in seal_map:
            continue
        seal = seal_map[p.seal_id]
        grants_by_member.setdefault(p.member_id, []).append(
            MemberSealGrantOut(
                seal_id=seal.id,
                seal_name=seal.name,
                seal_type=seal.seal_type,
                seal_status=seal.status,
                expires_at=p.expires_at,
                is_expired=_is_expired(p.expires_at, now),
                created_at=p.created_at,
            )
        )

    # 仅向有管理权的管理员展示成员在「当前管理员同时管理的其他企业」中的归属摘要，严守租户隐私边界
    other_tenants_by_user: dict[uuid.UUID, list[MemberOtherTenantOut]] = {}
    if viewer_ctx is not None and is_seal_manager(viewer_ctx.role):
        managed_other_ids = list(
            (
                await pub_db.execute(
                    select(TenantMember.tenant_id).where(
                        TenantMember.user_id == viewer_ctx.user_id,
                        TenantMember.status == "active",
                        TenantMember.role.in_(("owner", "seal_admin")),
                        TenantMember.tenant_id != tenant_id,
                    )
                )
            )
            .scalars()
            .all()
        )
        if managed_other_ids:
            target_user_ids = [u.id for _, u in rows]
            other_rows = (
                await pub_db.execute(
                    select(TenantMember, Tenant)
                    .join(Tenant, Tenant.id == TenantMember.tenant_id)
                    .where(
                        TenantMember.tenant_id.in_(managed_other_ids),
                        TenantMember.user_id.in_(target_user_ids),
                    )
                    .order_by(Tenant.created_at.asc())
                )
            ).all()
            for om, ot in other_rows:
                usable_cnt = await count_member_usable_seals(ot.id, om.id, om.role, om.status)
                other_tenants_by_user.setdefault(om.user_id, []).append(
                    MemberOtherTenantOut(
                        tenant_id=ot.id,
                        tenant_name=ot.name,
                        role=om.role,
                        status=om.status,
                        usable_seal_count=usable_cnt,
                    )
                )

    items = [
        EnterpriseMemberOut(
            member_id=m.id,
            user_id=u.id,
            email=u.email,
            display_name=u.display_name,
            phone=u.phone,
            role=m.role,
            status=m.status,
            is_seal_manager=is_seal_manager(m.role),
            authorized_seals=grants_by_member.get(m.id, []),
            other_managed_tenants=other_tenants_by_user.get(u.id, []),
            created_at=m.created_at,
        )
        for m, u in rows
    ]
    items.sort(key=lambda x: (-ROLE_RANK.get(x.role, 0), x.created_at))
    return items


async def _count_active_owners(pub_db: AsyncSession, tenant_id: uuid.UUID) -> int:
    val = (
        await pub_db.execute(
            select(func.count(TenantMember.id)).where(
                TenantMember.tenant_id == tenant_id,
                TenantMember.role == "owner",
                TenantMember.status == "active",
            )
        )
    ).scalar_one()
    return int(val or 0)


@router.get("", response_model=EnterpriseProfileOut)
async def get_enterprise_profile(
    ctx: AuthContext = Depends(get_current_context),
    pub_db: AsyncSession = Depends(get_public_db),
    db: AsyncSession = Depends(get_tenant_db),
):
    tenant = (await pub_db.execute(select(Tenant).where(Tenant.id == ctx.tenant_id))).scalar_one_or_none()
    if not tenant:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="企业空间不存在")
    return await _build_profile_out(tenant, pub_db, db)


@router.patch("", response_model=EnterpriseProfileOut)
async def update_enterprise_profile(
    payload: EnterpriseUpdateRequest,
    ctx: AuthContext = Depends(require_min_role("owner")),
    pub_db: AsyncSession = Depends(get_public_db),
    db: AsyncSession = Depends(get_tenant_db),
):
    tenant = (await pub_db.execute(select(Tenant).where(Tenant.id == ctx.tenant_id))).scalar_one_or_none()
    if not tenant:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="企业空间不存在")

    if payload.name is not None:
        cleaned_name = payload.name.strip()
        if len(cleaned_name) < 2:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="企业全称至少需要 2 个字符")
        tenant.name = cleaned_name
    if payload.credit_code is not None:
        tenant.credit_code = payload.credit_code.strip().upper()
    if payload.legal_representative is not None:
        tenant.legal_representative = payload.legal_representative.strip()
    if payload.contact_phone is not None:
        tenant.contact_phone = payload.contact_phone.strip()
    if payload.address is not None:
        tenant.address = payload.address.strip()
    if payload.bank_accounts is not None:
        tenant.bank_accounts = _normalize_bank_accounts(payload.bank_accounts)

    await pub_db.commit()
    await pub_db.refresh(tenant)
    return await _build_profile_out(tenant, pub_db, db)


@router.post("/licenses", response_model=EnterpriseLicenseOut, status_code=status.HTTP_201_CREATED)
async def upload_enterprise_license(
    file: UploadFile = File(...),
    label: str = Form(default="营业执照", max_length=60),
    ctx: AuthContext = Depends(require_min_role("owner")),
    pub_db: AsyncSession = Depends(get_public_db),
):
    tenant = (await pub_db.execute(select(Tenant).where(Tenant.id == ctx.tenant_id))).scalar_one_or_none()
    if not tenant:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="企业空间不存在")

    existing = list(tenant.license_files) if isinstance(tenant.license_files, list) else []
    if len(existing) >= MAX_LICENSE_FILES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"单家企业最多上传 {MAX_LICENSE_FILES} 张证照图片，请先删除旧图片后再上传",
        )

    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="上传的图片文件为空")
    if len(raw) > MAX_LICENSE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="单张证照图片大小不得超过 10MB",
        )

    try:
        with Image.open(BytesIO(raw)) as img:
            fmt = (img.format or "").upper()
            img.verify()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="无法识别的图片文件，请上传 JPG、PNG 或 WebP 格式图片",
        ) from exc

    if fmt not in ALLOWED_IMAGE_FORMATS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="仅支持 JPG、PNG、WebP 格式的证照图片",
        )

    mime_type, default_ext = ALLOWED_IMAGE_FORMATS[fmt]
    clean_label = (label or "").strip()[:60] or "营业执照"
    raw_filename = Path(file.filename or "").name.strip()
    orig_filename = (raw_filename or f"{clean_label}{default_ext}")[:180]
    if "." not in orig_filename:
        orig_filename = f"{orig_filename}{default_ext}"

    storage = get_storage()
    encrypted_blob = encrypt_tenant_blob(ctx.tenant_id, raw)
    storage_key = storage.put_bytes(ctx.tenant_id, "enterprise_licenses", encrypted_blob, ".bin")

    entry = {
        "id": uuid.uuid4().hex[:16],
        "label": clean_label,
        "original_filename": orig_filename,
        "mime_type": mime_type,
        "storage_key": storage_key,
        "file_size": len(raw),
        "uploaded_at": datetime.now(timezone.utc).isoformat(),
    }

    try:
        tenant.license_files = [*existing, entry]
        await pub_db.commit()
    except Exception:
        storage.delete(ctx.tenant_id, storage_key)
        raise

    return _license_dict_to_out(entry)


@router.get("/licenses/{license_id}")
async def get_enterprise_license(
    license_id: str,
    download: bool = Query(default=False, description="是否作为附件下载原图"),
    ctx: AuthContext = Depends(get_current_context),
    pub_db: AsyncSession = Depends(get_public_db),
):
    tenant = (await pub_db.execute(select(Tenant).where(Tenant.id == ctx.tenant_id))).scalar_one_or_none()
    if not tenant:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="企业空间不存在")

    items = tenant.license_files if isinstance(tenant.license_files, list) else []
    target = next((x for x in items if isinstance(x, dict) and x.get("id") == license_id), None)
    if not target or not target.get("storage_key"):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="证照图片不存在或无权访问")

    storage = get_storage()
    try:
        enc_bytes = storage.get_bytes(ctx.tenant_id, str(target["storage_key"]))
        plain_bytes = decrypt_tenant_blob(ctx.tenant_id, enc_bytes)
    except (FileNotFoundError, PermissionError, ValueError) as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="证照图片文件不存在") from exc

    mime_type = str(target.get("mime_type") or "image/jpeg")
    filename = re.sub(r"[\r\n\"]+", "", str(target.get("original_filename") or f"{license_id}.jpg"))
    ext_map = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
    ascii_fallback = f"license_{license_id}{ext_map.get(mime_type, '.jpg')}"
    headers = {
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
    }
    if download:
        headers["Content-Disposition"] = f'attachment; filename="{ascii_fallback}"; filename*=UTF-8\'\'{quote(filename)}'
    else:
        headers["Content-Disposition"] = f'inline; filename="{ascii_fallback}"; filename*=UTF-8\'\'{quote(filename)}'

    return Response(content=plain_bytes, media_type=mime_type, headers=headers)


@router.delete("/licenses/{license_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_enterprise_license(
    license_id: str,
    ctx: AuthContext = Depends(require_min_role("owner")),
    pub_db: AsyncSession = Depends(get_public_db),
):
    tenant = (await pub_db.execute(select(Tenant).where(Tenant.id == ctx.tenant_id))).scalar_one_or_none()
    if not tenant:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="企业空间不存在")

    existing = list(tenant.license_files) if isinstance(tenant.license_files, list) else []
    target = next((x for x in existing if isinstance(x, dict) and x.get("id") == license_id), None)
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="证照图片不存在")

    tenant.license_files = [x for x in existing if not (isinstance(x, dict) and x.get("id") == license_id)]
    await pub_db.commit()

    storage_key = target.get("storage_key")
    if storage_key:
        try:
            get_storage().delete(ctx.tenant_id, str(storage_key))
        except Exception:
            pass


@router.post("/workspaces", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
async def create_workspace(
    payload: CreateWorkspaceRequest,
    ctx: AuthContext = Depends(require_min_role("owner")),
    pub_db: AsyncSession = Depends(get_public_db),
):
    cleaned_name = payload.tenant_name.strip()
    if len(cleaned_name) < 2:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="企业全称至少需要 2 个字符")

    base_slug = re.sub(r"[^a-z0-9]+", "-", cleaned_name.lower()).strip("-") or "org"
    slug = f"{base_slug}-{uuid.uuid4().hex[:6]}"

    tenant = Tenant(
        name=cleaned_name,
        slug=slug,
        plan_tier="pro",
        credit_code=payload.credit_code.strip().upper(),
        legal_representative=payload.legal_representative.strip(),
        contact_phone=payload.contact_phone.strip(),
        address=payload.address.strip(),
    )
    pub_db.add(tenant)
    await pub_db.flush()

    member = TenantMember(tenant_id=tenant.id, user_id=ctx.user_id, role="owner", status="active")
    pub_db.add(member)
    await pub_db.commit()

    memberships = await _load_memberships(pub_db, ctx.user_id)
    active = next(m for m in memberships if m.tenant_id == tenant.id)
    token = create_access_token(ctx.user_id, active.tenant_id, active.role)
    return AuthResponse(
        access_token=token,
        user_id=ctx.user_id,
        email=ctx.user_email,
        display_name=ctx.display_name,
        active_tenant=active,
        memberships=memberships,
    )


@router.get("/members", response_model=list[EnterpriseMemberOut])
async def list_enterprise_members(
    ctx: AuthContext = Depends(get_current_context),
    pub_db: AsyncSession = Depends(get_public_db),
    db: AsyncSession = Depends(get_tenant_db),
):
    return await _build_member_out_list(ctx.tenant_id, pub_db, db, viewer_ctx=ctx)


@router.get("/cross-tenant-candidates", response_model=list[CrossTenantCandidateOut])
async def list_cross_tenant_candidates(
    ctx: AuthContext = Depends(require_min_role("owner")),
    pub_db: AsyncSession = Depends(get_public_db),
):
    """返回当前管理员名下其他企业（owner 权限）中尚未加入当前企业的成员，供一键复用引入。"""
    owned_other_ids = list(
        (
            await pub_db.execute(
                select(TenantMember.tenant_id).where(
                    TenantMember.user_id == ctx.user_id,
                    TenantMember.role == "owner",
                    TenantMember.status == "active",
                    TenantMember.tenant_id != ctx.tenant_id,
                )
            )
        )
        .scalars()
        .all()
    )
    if not owned_other_ids:
        return []

    current_user_ids = set(
        (
            await pub_db.execute(
                select(TenantMember.user_id).where(TenantMember.tenant_id == ctx.tenant_id)
            )
        )
        .scalars()
        .all()
    )

    rows = (
        await pub_db.execute(
            select(User, Tenant.name)
            .join(TenantMember, TenantMember.user_id == User.id)
            .join(Tenant, Tenant.id == TenantMember.tenant_id)
            .where(TenantMember.tenant_id.in_(owned_other_ids))
            .order_by(Tenant.created_at.asc(), User.created_at.asc())
        )
    ).all()

    candidates: dict[uuid.UUID, CrossTenantCandidateOut] = {}
    for user, tenant_name in rows:
        if user.id in current_user_ids:
            continue
        item = candidates.get(user.id)
        if item is None:
            candidates[user.id] = CrossTenantCandidateOut(
                user_id=user.id,
                email=user.email,
                display_name=user.display_name,
                phone=user.phone,
                other_tenants=[tenant_name],
            )
        elif tenant_name not in item.other_tenants:
            item.other_tenants.append(tenant_name)

    return list(candidates.values())


@router.post("/members", response_model=AddMemberResponse, status_code=status.HTTP_201_CREATED)
async def add_enterprise_member(
    payload: AddMemberRequest,
    ctx: AuthContext = Depends(require_min_role("owner")),
    pub_db: AsyncSession = Depends(get_public_db),
    db: AsyncSession = Depends(get_tenant_db),
):
    email = payload.email.strip().lower()
    if "@" not in email or "." not in email.split("@", 1)[-1]:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="请输入有效的邮箱地址")

    user = (await pub_db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    created_new_user = False

    if user is not None:
        existing_member = (
            await pub_db.execute(
                select(TenantMember).where(
                    TenantMember.tenant_id == ctx.tenant_id,
                    TenantMember.user_id == user.id,
                )
            )
        ).scalar_one_or_none()
        if existing_member:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="该邮箱已是当前企业成员，请在成员列表中修改角色或启用状态",
            )
    else:
        display_name = (payload.display_name or "").strip()
        raw_password = payload.password or ""
        if not display_name or len(raw_password) < 6:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="该邮箱尚未注册，请填写成员姓名与初始密码（至少 6 位）",
            )
        user = User(
            email=email,
            phone=(payload.phone or "").strip() or None,
            password_hash=hash_password(raw_password),
            display_name=display_name,
        )
        pub_db.add(user)
        await pub_db.flush()
        created_new_user = True

    # 预先校验可选初始授权印章（确保属于当前租户后再提交成员）
    unique_seal_ids = list(dict.fromkeys(payload.seal_ids))
    if unique_seal_ids and payload.role == "operator":
        valid_seals = (await db.execute(select(Seal.id).where(Seal.id.in_(unique_seal_ids)))).scalars().all()
        if len(valid_seals) != len(unique_seal_ids):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="部分待授权印章不存在或不属于当前企业")

    member = TenantMember(
        tenant_id=ctx.tenant_id,
        user_id=user.id,
        role=payload.role,
        status="active",
    )
    pub_db.add(member)
    await pub_db.commit()
    await pub_db.refresh(member)

    # 成员记录提交后再写入受 RLS 保护的印章授权
    if unique_seal_ids and payload.role == "operator":
        for sid in unique_seal_ids:
            db.add(
                SealPermission(
                    tenant_id=ctx.tenant_id,
                    seal_id=sid,
                    member_id=member.id,
                    granted_by=ctx.user_id,
                )
            )
        await db.commit()

    out = (await _build_member_out_list(ctx.tenant_id, pub_db, db, only_member_id=member.id, viewer_ctx=ctx))[0]
    return AddMemberResponse(member=out, created_new_user=created_new_user)


@router.patch("/members/{member_id}", response_model=EnterpriseMemberOut)
async def update_enterprise_member(
    member_id: uuid.UUID,
    payload: UpdateMemberRequest,
    ctx: AuthContext = Depends(require_min_role("owner")),
    pub_db: AsyncSession = Depends(get_public_db),
    db: AsyncSession = Depends(get_tenant_db),
):
    member = (
        await pub_db.execute(
            select(TenantMember).where(
                TenantMember.id == member_id,
                TenantMember.tenant_id == ctx.tenant_id,
            )
        )
    ).scalar_one_or_none()
    if not member:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="企业成员不存在")

    next_role = payload.role if payload.role is not None else member.role
    next_status = payload.status if payload.status is not None else member.status

    if member.user_id == ctx.user_id and next_status != "active":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="禁止停用当前登录账号自身")

    was_active_owner = member.role == "owner" and member.status == "active"
    will_be_active_owner = next_role == "owner" and next_status == "active"
    if was_active_owner and not will_be_active_owner:
        if await _count_active_owners(pub_db, ctx.tenant_id) <= 1:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="企业至少需要保留一名活跃的企业管理员（owner）",
            )

    member.role = next_role
    member.status = next_status
    await pub_db.commit()

    return (await _build_member_out_list(ctx.tenant_id, pub_db, db, only_member_id=member.id, viewer_ctx=ctx))[0]


@router.delete("/members/{member_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_enterprise_member(
    member_id: uuid.UUID,
    ctx: AuthContext = Depends(require_min_role("owner")),
    pub_db: AsyncSession = Depends(get_public_db),
):
    member = (
        await pub_db.execute(
            select(TenantMember).where(
                TenantMember.id == member_id,
                TenantMember.tenant_id == ctx.tenant_id,
            )
        )
    ).scalar_one_or_none()
    if not member:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="企业成员不存在")

    if member.user_id == ctx.user_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="不能将当前登录账号自身移出企业")

    if member.role == "owner" and member.status == "active":
        if await _count_active_owners(pub_db, ctx.tenant_id) <= 1:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="企业至少需要保留一名活跃的企业管理员（owner）",
            )

    await pub_db.delete(member)
    await pub_db.commit()


@router.put("/members/{member_id}/seal-permissions", response_model=EnterpriseMemberOut)
async def put_member_seal_permissions(
    member_id: uuid.UUID,
    payload: MemberSealPermissionsPutRequest,
    ctx: AuthContext = Depends(require_min_role("seal_admin")),
    pub_db: AsyncSession = Depends(get_public_db),
    db: AsyncSession = Depends(get_tenant_db),
):
    member = (
        await pub_db.execute(
            select(TenantMember).where(
                TenantMember.id == member_id,
                TenantMember.tenant_id == ctx.tenant_id,
            )
        )
    ).scalar_one_or_none()
    if not member:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="企业成员不存在")

    if is_seal_manager(member.role):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="企业管理员与印章管理员默认拥有全部启用印章的使用权，无需单独授权",
        )
    if member.role == "viewer":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="只读审计员无用印权限，如需授权请先将其角色调整为「用印经办人」",
        )

    dedup: dict[uuid.UUID, datetime | None] = {}
    for g in payload.grants:
        dedup[g.seal_id] = _normalize_dt(g.expires_at)

    if dedup:
        valid_ids = set((await db.execute(select(Seal.id).where(Seal.id.in_(dedup.keys())))).scalars().all())
        if len(valid_ids) != len(dedup):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="部分印章不存在或不属于当前企业")

    await db.execute(delete(SealPermission).where(SealPermission.member_id == member.id))
    for sid, exp in dedup.items():
        db.add(
            SealPermission(
                tenant_id=ctx.tenant_id,
                seal_id=sid,
                member_id=member.id,
                granted_by=ctx.user_id,
                expires_at=exp,
            )
        )
    await db.commit()

    return (await _build_member_out_list(ctx.tenant_id, pub_db, db, only_member_id=member.id, viewer_ctx=ctx))[0]


async def _load_cross_tenant_access(
    target_user: User,
    ctx: AuthContext,
    pub_db: AsyncSession,
) -> CrossTenantMemberAccessOut:
    """加载目标用户在当前操作人拥有管理权（owner/seal_admin）的全部活跃企业中的归属与公章授权。"""
    managed_rows = (
        await pub_db.execute(
            select(Tenant, TenantMember.role)
            .join(TenantMember, TenantMember.tenant_id == Tenant.id)
            .where(
                TenantMember.user_id == ctx.user_id,
                TenantMember.status == "active",
                TenantMember.role.in_(("owner", "seal_admin")),
            )
            .order_by(Tenant.created_at.asc())
        )
    ).all()

    managed_ids = [t.id for t, _ in managed_rows]
    target_members = (
        await pub_db.execute(
            select(TenantMember).where(
                TenantMember.user_id == target_user.id,
                TenantMember.tenant_id.in_(managed_ids),
            )
        )
    ).scalars().all()
    target_map = {m.tenant_id: m for m in target_members}

    now = datetime.now(timezone.utc)
    tenant_items: list[CrossTenantEnterpriseAccessOut] = []
    for tenant, op_role in managed_rows:
        tm = target_map.get(tenant.id)
        # 若操作人在非当前企业仅是 seal_admin，且目标用户尚未加入该企业，因无法拉人则跳过展示以保持界面简洁
        if tm is None and op_role != "owner":
            continue

        seals_out: list[CrossTenantSealBriefOut] = []
        grants_out: list[MemberSealGrantOut] = []
        async for tdb in open_tenant_session(tenant.id):
            seals = (await tdb.execute(select(Seal).order_by(Seal.created_at.desc()))).scalars().all()
            seal_map = {s.id: s for s in seals}
            seals_out = [
                CrossTenantSealBriefOut(
                    id=s.id,
                    name=s.name,
                    entity_name=s.entity_name,
                    seal_type=s.seal_type,
                    status=s.status,
                )
                for s in seals
            ]
            if tm is not None:
                perms = (
                    await tdb.execute(
                        select(SealPermission)
                        .where(SealPermission.member_id == tm.id)
                        .order_by(SealPermission.created_at.asc())
                    )
                ).scalars().all()
                for p in perms:
                    seal = seal_map.get(p.seal_id)
                    if not seal:
                        continue
                    grants_out.append(
                        MemberSealGrantOut(
                            seal_id=seal.id,
                            seal_name=seal.name,
                            seal_type=seal.seal_type,
                            seal_status=seal.status,
                            expires_at=p.expires_at,
                            is_expired=_is_expired(p.expires_at, now),
                            created_at=p.created_at,
                        )
                    )

        tenant_items.append(
            CrossTenantEnterpriseAccessOut(
                tenant_id=tenant.id,
                tenant_name=tenant.name,
                is_current_tenant=tenant.id == ctx.tenant_id,
                operator_role=op_role,
                can_manage_membership=op_role == "owner",
                is_member=tm is not None,
                member_id=tm.id if tm else None,
                role=tm.role if tm else None,
                status=tm.status if tm else None,
                seals=seals_out,
                grants=grants_out,
            )
        )

    # 排序：当前企业首位，其余按已加入优先、原企业创建顺序排列
    tenant_items.sort(key=lambda x: (0 if x.is_current_tenant else 1, 0 if x.is_member else 1))
    return CrossTenantMemberAccessOut(
        user_id=target_user.id,
        email=target_user.email,
        display_name=target_user.display_name,
        is_self=target_user.id == ctx.user_id,
        tenants=tenant_items,
    )


@router.get("/members/{member_id}/cross-tenant-access", response_model=CrossTenantMemberAccessOut)
async def get_member_cross_tenant_access(
    member_id: uuid.UUID,
    ctx: AuthContext = Depends(require_min_role("seal_admin")),
    pub_db: AsyncSession = Depends(get_public_db),
):
    row = (
        await pub_db.execute(
            select(TenantMember, User)
            .join(User, User.id == TenantMember.user_id)
            .where(TenantMember.id == member_id, TenantMember.tenant_id == ctx.tenant_id)
        )
    ).first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="企业成员不存在")
    _, target_user = row
    return await _load_cross_tenant_access(target_user, ctx, pub_db)


@router.put("/members/{member_id}/cross-tenant-access", response_model=CrossTenantMemberAccessOut)
async def put_member_cross_tenant_access(
    member_id: uuid.UUID,
    payload: CrossTenantAccessPutRequest,
    ctx: AuthContext = Depends(require_min_role("seal_admin")),
    pub_db: AsyncSession = Depends(get_public_db),
):
    """一站式保存目标成员在当前操作人拥有管理权的多家企业中的归属关系、角色与公章授权。"""
    row = (
        await pub_db.execute(
            select(TenantMember, User)
            .join(User, User.id == TenantMember.user_id)
            .where(TenantMember.id == member_id, TenantMember.tenant_id == ctx.tenant_id)
        )
    ).first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="企业成员不存在")
    _, target_user = row

    seen_tids: set[uuid.UUID] = set()
    for item in payload.items:
        if item.tenant_id in seen_tids:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="提交的企业列表包含重复项")
        seen_tids.add(item.tenant_id)

    managed_rows = (
        await pub_db.execute(
            select(TenantMember.tenant_id, TenantMember.role).where(
                TenantMember.user_id == ctx.user_id,
                TenantMember.status == "active",
                TenantMember.role.in_(("owner", "seal_admin")),
            )
        )
    ).all()
    managed_map = {tid: role for tid, role in managed_rows}

    existing_members = (
        await pub_db.execute(
            select(TenantMember).where(
                TenantMember.user_id == target_user.id,
                TenantMember.tenant_id.in_(managed_map.keys()) if managed_map else False,
            )
        )
    ).scalars().all()
    existing_map = {m.tenant_id: m for m in existing_members}

    # 第一阶段：全量权限、角色护栏与各租户印章归属预校验
    validated_grants: dict[uuid.UUID, dict[uuid.UUID, datetime | None]] = {}
    for item in payload.items:
        if item.tenant_id not in managed_map:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="无权管理指定企业空间")
        op_role = managed_map[item.tenant_id]
        existing = existing_map.get(item.tenant_id)

        if op_role != "owner":
            if existing is None and item.enabled:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="仅企业管理员可将成员加入企业空间")
            if existing is not None and not item.enabled:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="仅企业管理员可将成员移出企业空间")
            if existing is not None and item.enabled and (item.role != existing.role or item.status != existing.status):
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="仅企业管理员可调整成员角色或启停状态")

        if target_user.id == ctx.user_id:
            if existing is not None and not item.enabled:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="不能将当前登录账号自身移出企业")
            if existing is not None and item.enabled and item.status != "active":
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="禁止停用当前登录账号自身")

        was_active_owner = bool(existing and existing.role == "owner" and existing.status == "active")
        will_be_active_owner = bool(item.enabled and item.role == "owner" and item.status == "active")
        if was_active_owner and not will_be_active_owner:
            if await _count_active_owners(pub_db, item.tenant_id) <= 1:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="企业至少需要保留一名活跃的企业管理员（owner）",
                )

        if item.enabled:
            dedup: dict[uuid.UUID, datetime | None] = {}
            for g in item.grants:
                dedup[g.seal_id] = _normalize_dt(g.expires_at)
            if item.role != "operator":
                if dedup:
                    if is_seal_manager(item.role):
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail="企业管理员与印章管理员默认拥有全部启用印章的使用权，无需单独授权",
                        )
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="只读审计员无用印权限，无法单独授权公章",
                    )
            else:
                if dedup:
                    async for tdb in open_tenant_session(item.tenant_id):
                        valid_ids = set(
                            (await tdb.execute(select(Seal.id).where(Seal.id.in_(dedup.keys())))).scalars().all()
                        )
                        if len(valid_ids) != len(dedup):
                            raise HTTPException(
                                status_code=status.HTTP_404_NOT_FOUND,
                                detail="部分印章不存在或不属于目标企业",
                            )
                validated_grants[item.tenant_id] = dedup

    # 第二阶段：更新成员关系（pub_db）
    member_id_by_tenant: dict[uuid.UUID, uuid.UUID] = {}
    for item in payload.items:
        existing = existing_map.get(item.tenant_id)
        if not item.enabled:
            if existing is not None:
                await pub_db.delete(existing)
            continue
        if existing is None:
            new_member = TenantMember(
                tenant_id=item.tenant_id,
                user_id=target_user.id,
                role=item.role,
                status=item.status,
            )
            pub_db.add(new_member)
            await pub_db.flush()
            member_id_by_tenant[item.tenant_id] = new_member.id
        else:
            existing.role = item.role
            existing.status = item.status
            member_id_by_tenant[item.tenant_id] = existing.id

    await pub_db.commit()

    # 第三阶段：逐租户在 RLS 上下文中写入经办人公章授权
    for item in payload.items:
        if not item.enabled or item.role != "operator":
            continue
        mid = member_id_by_tenant[item.tenant_id]
        dedup = validated_grants.get(item.tenant_id, {})
        async for tdb in open_tenant_session(item.tenant_id):
            await tdb.execute(delete(SealPermission).where(SealPermission.member_id == mid))
            for sid, exp in dedup.items():
                tdb.add(
                    SealPermission(
                        tenant_id=item.tenant_id,
                        seal_id=sid,
                        member_id=mid,
                        granted_by=ctx.user_id,
                        expires_at=exp,
                    )
                )
            await tdb.commit()

    return await _load_cross_tenant_access(target_user, ctx, pub_db)
