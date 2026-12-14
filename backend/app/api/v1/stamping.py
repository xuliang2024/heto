from math import ceil
from pathlib import Path
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.contracts import build_signed_download_url, escape_like, file_to_out
from app.core.database import get_public_db
from app.core.security import decrypt_tenant_blob, sha256_hex
from app.core.storage import get_storage
from app.core.tenant import (
    AuthContext,
    assert_can_use_seals,
    get_current_context,
    get_tenant_db,
    require_min_role,
)
from app.models.entities import Contract, ContractFile, Seal, SealAuditLog, Tenant
from app.schemas.dto import (
    AuditLogModeCounts,
    AuditLogOut,
    AuditLogPageOut,
    StampContractRequest,
    StampContractResponse,
)
from app.services.anchor_locator import extract_pdf_metadata_and_anchors
from app.services.pdf_stamper import (
    SealImageInput,
    SeamInstruction,
    StampInstruction,
    apply_stamps_to_pdf,
)

router = APIRouter(tags=["盖章合成与不可变审计"])


@router.post("/contracts/{contract_id}/stamp", response_model=StampContractResponse)
async def stamp_contract(
    contract_id: uuid.UUID,
    payload: StampContractRequest,
    ctx: AuthContext = Depends(require_min_role("operator")),
    db: AsyncSession = Depends(get_tenant_db),
    pub_db: AsyncSession = Depends(get_public_db),
):
    if not payload.stamps and not payload.seam.enabled:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="请至少放置一枚正章或开启骑缝章")

    contract = (await db.execute(select(Contract).where(Contract.id == contract_id))).scalar_one_or_none()
    if not contract or not contract.converted_file_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="合同不存在或尚未生成定版 PDF")

    base_file = (
        await db.execute(select(ContractFile).where(ContractFile.id == contract.converted_file_id))
    ).scalar_one_or_none()
    if not base_file:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="未找到可盖章的定版 PDF 文件")

    # 收集涉及的所有印章并校验租户归属与启用状态
    seal_ids = {s.seal_id for s in payload.stamps}
    if payload.seam.enabled:
        if not payload.seam.seal_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="开启骑缝章时必须指定骑缝用印")
        seal_ids.add(payload.seam.seal_id)

    seals = (await db.execute(select(Seal).where(Seal.id.in_(seal_ids)))).scalars().all()
    seal_map = {s.id: s for s in seals}
    for sid in seal_ids:
        seal = seal_map.get(sid)
        if not seal:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="指定印章不存在或不属于当前租户")

    # 强制校验当前用户是否获准使用所选全部公章（含正章与骑缝章）
    await assert_can_use_seals(db, ctx, list(seal_map.values()))

    for sid in seal_ids:
        seal = seal_map[sid]
        if seal.status != "active":
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"印章「{seal.name}」已停用/冻结，禁止用印")

    storage = get_storage()
    # 内存中解密租户加密高清印章原图
    seal_img_inputs: dict[uuid.UUID, SealImageInput] = {}
    for sid, seal in seal_map.items():
        enc_bytes = storage.get_bytes(ctx.tenant_id, seal.encrypted_key)
        plain_png = decrypt_tenant_blob(ctx.tenant_id, enc_bytes)
        seal_img_inputs[sid] = SealImageInput(
            seal_id=str(sid),
            png_bytes=plain_png,
            width_mm=float(seal.width_mm),
            height_mm=float(seal.height_mm),
        )

    stamp_instructions = [
        StampInstruction(
            seal=seal_img_inputs[st.seal_id],
            page=st.page,
            cx_ratio=st.cx_ratio,
            cy_ratio=st.cy_ratio,
            angle_deg=st.angle_deg,
        )
        for st in payload.stamps
    ]

    seam_instruction = SeamInstruction(
        enabled=payload.seam.enabled,
        seal=seal_img_inputs[payload.seam.seal_id] if (payload.seam.enabled and payload.seam.seal_id) else None,
        side=payload.seam.side,
        y_ratio=payload.seam.y_ratio,
        bleed_mm=payload.seam.bleed_mm,
        skip_first_page=payload.seam.skip_first_page,
        group_size=payload.seam.group_size,
    )

    base_pdf_bytes = storage.get_bytes(ctx.tenant_id, base_file.storage_key)
    try:
        stamped_pdf_bytes, engine_meta = apply_stamps_to_pdf(
            base_pdf_bytes,
            stamps=stamp_instructions,
            seam=seam_instruction,
            output_mode=payload.output_mode,
            dpi=payload.dpi,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    out_hash = sha256_hex(stamped_pdf_bytes)
    out_meta = extract_pdf_metadata_and_anchors(stamped_pdf_bytes)
    out_key = storage.put_bytes(ctx.tenant_id, "contracts_stamped", stamped_pdf_bytes, ".pdf")
    clean_title = Path(contract.title).name.replace("/", "_")
    out_filename = f"{clean_title}_{contract.contract_no}_已盖章.pdf"

    out_file = ContractFile(
        id=uuid.uuid4(),
        tenant_id=ctx.tenant_id,
        contract_id=contract.id,
        stage="stamped_pdf",
        original_filename=out_filename,
        mime_type="application/pdf",
        storage_key=out_key,
        file_size=len(stamped_pdf_bytes),
        page_count=out_meta["page_count"],
        page_dimensions=out_meta["page_dimensions"],
        sha256=out_hash,
    )
    db.add(out_file)
    await db.flush()

    # 累加用印次数
    summary_parts: list[str] = []
    used_counts: dict[uuid.UUID, int] = {}
    for st in payload.stamps:
        used_counts[st.seal_id] = used_counts.get(st.seal_id, 0) + 1
    for sid, cnt in used_counts.items():
        seal_map[sid].usage_count += cnt
        summary_parts.append(f"{seal_map[sid].name} ×{cnt}")
    if payload.seam.enabled and payload.seam.seal_id:
        seal_map[payload.seam.seal_id].usage_count += 1
        side_cn = "右侧" if payload.seam.side == "right" else "左侧"
        summary_parts.append(f"骑缝章（{out_meta['page_count']}页{side_cn}）")

    summary = " + ".join(summary_parts)
    audit = SealAuditLog(
        id=uuid.uuid4(),
        tenant_id=ctx.tenant_id,
        contract_id=contract.id,
        source_file_id=base_file.id,
        output_file_id=out_file.id,
        operator_id=ctx.user_id,
        operator_name=ctx.display_name,
        contract_title=contract.title,
        summary=summary,
        stamp_payload={
            "stamps": [s.model_dump(mode="json") for s in payload.stamps],
            "seam": payload.seam.model_dump(mode="json"),
            "engine_meta": engine_meta,
        },
        output_mode=payload.output_mode,
        output_sha256=out_hash,
        client_ip=ctx.client_ip,
    )
    db.add(audit)
    contract.stamped_file_id = out_file.id
    contract.status = "stamped"
    await db.commit()
    await db.refresh(out_file)

    # 累加租户本月已用配额
    tenant = (await pub_db.execute(select(Tenant).where(Tenant.id == ctx.tenant_id))).scalar_one_or_none()
    if tenant:
        qc = dict(tenant.quota_config or {})
        qc["used_stamps"] = int(qc.get("used_stamps", 0)) + 1
        tenant.quota_config = qc
        await pub_db.commit()

    return StampContractResponse(
        contract_id=contract.id,
        output_file=file_to_out(out_file),
        audit_log_id=audit.id,
        output_mode=payload.output_mode,
        summary=summary,
        output_sha256=out_hash,
    )


def _audit_log_to_out(tenant_id: uuid.UUID, log: SealAuditLog) -> AuditLogOut:
    return AuditLogOut(
        id=log.id,
        contract_id=log.contract_id,
        output_file_id=log.output_file_id,
        operator_name=log.operator_name,
        contract_title=log.contract_title,
        summary=log.summary,
        stamp_payload=log.stamp_payload,
        output_mode=log.output_mode,
        output_sha256=log.output_sha256,
        client_ip=log.client_ip,
        download_url=build_signed_download_url(tenant_id, log.output_file_id, inline=False),
        created_at=log.created_at,
    )


def _apply_audit_filters(stmt, q: str | None, output_mode: str | None):
    if output_mode and output_mode != "all":
        stmt = stmt.where(SealAuditLog.output_mode == output_mode)
    if q and q.strip():
        pattern = f"%{escape_like(q.strip())}%"
        stmt = stmt.where(
            or_(
                SealAuditLog.contract_title.ilike(pattern, escape="\\"),
                SealAuditLog.operator_name.ilike(pattern, escape="\\"),
                SealAuditLog.summary.ilike(pattern, escape="\\"),
                SealAuditLog.output_sha256.ilike(pattern, escape="\\"),
                SealAuditLog.client_ip.ilike(pattern, escape="\\"),
            )
        )
    return stmt


@router.get("/audit-logs", response_model=list[AuditLogOut])
async def list_audit_logs(
    ctx: AuthContext = Depends(get_current_context),
    db: AsyncSession = Depends(get_tenant_db),
):
    logs = (
        await db.execute(
            select(SealAuditLog).order_by(SealAuditLog.created_at.desc(), SealAuditLog.id.desc()).limit(200)
        )
    ).scalars().all()
    return [_audit_log_to_out(ctx.tenant_id, log) for log in logs]


@router.get("/audit-logs/page", response_model=AuditLogPageOut)
async def list_audit_logs_page(
    q: str | None = Query(default=None),
    output_mode: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=100),
    ctx: AuthContext = Depends(get_current_context),
    db: AsyncSession = Depends(get_tenant_db),
):
    mode_rows = (
        await db.execute(select(SealAuditLog.output_mode, func.count(SealAuditLog.id)).group_by(SealAuditLog.output_mode))
    ).all()
    mode_map = {row[0]: int(row[1]) for row in mode_rows}
    total_all = sum(mode_map.values())
    flattened_cnt = mode_map.get("flattened_image", 0)
    counts = AuditLogModeCounts(
        all=total_all,
        flattened_image=flattened_cnt,
        vector_overlay=mode_map.get("vector_overlay", max(0, total_all - flattened_cnt)),
    )

    count_stmt = _apply_audit_filters(select(func.count(SealAuditLog.id)), q, output_mode)
    total = int((await db.execute(count_stmt)).scalar_one() or 0)
    total_pages = ceil(total / page_size) if total > 0 else 0
    effective_page = min(page, total_pages) if total_pages > 0 else 1

    if total == 0:
        items: list[AuditLogOut] = []
    else:
        data_stmt = (
            _apply_audit_filters(select(SealAuditLog), q, output_mode)
            .order_by(SealAuditLog.created_at.desc(), SealAuditLog.id.desc())
            .offset((effective_page - 1) * page_size)
            .limit(page_size)
        )
        logs = (await db.execute(data_stmt)).scalars().all()
        items = [_audit_log_to_out(ctx.tenant_id, log) for log in logs]

    return AuditLogPageOut(
        items=items,
        total=total,
        page=effective_page,
        page_size=page_size,
        total_pages=total_pages,
        counts=counts,
    )
