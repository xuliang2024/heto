from collections import defaultdict
from collections.abc import Sequence
from datetime import datetime
import json
from math import ceil
from pathlib import Path
from urllib.parse import quote
import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Query, Response, UploadFile, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import open_tenant_session
from app.core.security import sha256_hex, sign_download_token, verify_download_token
from app.core.storage import get_storage
from app.core.tenant import (
    AuthContext,
    assert_can_use_seals,
    get_current_context,
    get_tenant_db,
    require_min_role,
)
from app.models.entities import Contract, ContractFile, Seal
from app.schemas.dto import (
    ContractFileOut,
    ContractOut,
    ContractPageOut,
    ContractStatusCounts,
    SuggestPositionRequest,
    SuggestPositionResponse,
)
from app.services.anchor_locator import extract_pdf_metadata_and_anchors, suggest_stamp_position
from app.services.converter.factory import convert_docx_to_pdf

router = APIRouter(prefix="/contracts", tags=["合同台账与转档"])

WORD_EXTENSIONS = {".doc", ".docx"}
ALLOWED_EXTENSIONS = {".doc", ".docx", ".pdf"}
MAX_UPLOAD_BYTES = 30 * 1024 * 1024  # 30MB
OLE2_MAGIC = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
TEXT_DOC_PREFIXES = (
    b"{\\rtf",
    b"<?xml",
    b"<!doctype html",
    b"<html",
    b"<meta",
    b"<head",
    b"mime-version:",
    b"from:",
)


def build_signed_download_url(tenant_id: uuid.UUID, file_id: uuid.UUID, inline: bool = False) -> str:
    sig, _ = sign_download_token(tenant_id, file_id)
    suffix = "&inline=1" if inline else ""
    return f"/api/v1/contracts/files/{file_id}/download?tid={tenant_id}&sig={sig}{suffix}"


def file_to_out(f: ContractFile) -> ContractFileOut:
    return ContractFileOut(
        id=f.id,
        stage=f.stage,
        original_filename=f.original_filename,
        mime_type=f.mime_type,
        file_size=f.file_size,
        page_count=f.page_count,
        page_dimensions=f.page_dimensions or [],
        sha256=f.sha256,
        download_url=build_signed_download_url(f.tenant_id, f.id, inline=False),
        created_at=f.created_at,
    )


def _build_contract_out(c: Contract, files: Sequence[ContractFile]) -> ContractOut:
    page_count = 0
    for f in reversed(files):
        if f.page_count > 0:
            page_count = f.page_count
            break
    return ContractOut(
        id=c.id,
        tenant_id=c.tenant_id,
        contract_no=c.contract_no,
        title=c.title,
        party_a=c.party_a,
        party_b=c.party_b,
        amount=c.amount,
        status=c.status,
        error_message=c.error_message,
        source_file_id=c.source_file_id,
        converted_file_id=c.converted_file_id,
        stamped_file_id=c.stamped_file_id,
        page_count=page_count,
        files=[file_to_out(f) for f in files],
        created_at=c.created_at,
        updated_at=c.updated_at,
    )


async def _contracts_to_out(db: AsyncSession, contracts: Sequence[Contract]) -> list[ContractOut]:
    if not contracts:
        return []
    contract_ids = [c.id for c in contracts]
    files = (
        await db.execute(
            select(ContractFile)
            .where(ContractFile.contract_id.in_(contract_ids))
            .order_by(ContractFile.created_at.asc())
        )
    ).scalars().all()
    files_by_contract: dict[uuid.UUID, list[ContractFile]] = defaultdict(list)
    for f in files:
        files_by_contract[f.contract_id].append(f)
    return [_build_contract_out(c, files_by_contract.get(c.id, ())) for c in contracts]


async def _contract_to_out(db: AsyncSession, c: Contract) -> ContractOut:
    return (await _contracts_to_out(db, [c]))[0]


def escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _apply_contract_filters(stmt, q: str | None, status_filter: str | None):
    if status_filter and status_filter != "all":
        stmt = stmt.where(Contract.status == status_filter)
    if q and q.strip():
        pattern = f"%{escape_like(q.strip())}%"
        stmt = stmt.where(
            or_(
                Contract.title.ilike(pattern, escape="\\"),
                Contract.contract_no.ilike(pattern, escape="\\"),
                Contract.party_a.ilike(pattern, escape="\\"),
                Contract.party_b.ilike(pattern, escape="\\"),
            )
        )
    return stmt


async def _process_contract_conversion(tenant_id: uuid.UUID, contract_id: uuid.UUID, source_file_id: uuid.UUID) -> None:
    """后台异步转档任务：Word -> 定版 PDF + PyMuPDF 坐标锚点抽取。"""
    storage = get_storage()
    async for db in open_tenant_session(tenant_id):
        contract = (await db.execute(select(Contract).where(Contract.id == contract_id))).scalar_one_or_none()
        src_file = (await db.execute(select(ContractFile).where(ContractFile.id == source_file_id))).scalar_one_or_none()
        if not contract or not src_file:
            return
        try:
            raw = storage.get_bytes(tenant_id, src_file.storage_key)
            ext = Path(src_file.original_filename).suffix.lower()
            if ext in WORD_EXTENSIONS:
                pdf_bytes, _ = await convert_docx_to_pdf(raw, filename=src_file.original_filename)
            else:
                pdf_bytes = raw

            anchors = extract_pdf_metadata_and_anchors(pdf_bytes)
            pdf_key = storage.put_bytes(tenant_id, "contracts_pdf", pdf_bytes, ".pdf")
            anchors_key = storage.put_bytes(
                tenant_id,
                "contracts_anchors",
                json.dumps(anchors, ensure_ascii=False).encode("utf-8"),
                ".json",
            )
            stem = Path(src_file.original_filename).stem
            pdf_file = ContractFile(
                id=uuid.uuid4(),
                tenant_id=tenant_id,
                contract_id=contract.id,
                stage="converted_pdf",
                original_filename=f"{stem}_定版.pdf",
                mime_type="application/pdf",
                storage_key=pdf_key,
                file_size=len(pdf_bytes),
                page_count=anchors["page_count"],
                page_dimensions=anchors["page_dimensions"],
                text_anchors_key=anchors_key,
                sha256=sha256_hex(pdf_bytes),
            )
            db.add(pdf_file)
            src_file.page_count = anchors["page_count"]
            src_file.page_dimensions = anchors["page_dimensions"]
            contract.converted_file_id = pdf_file.id
            contract.status = "ready"
            contract.error_message = None
            await db.commit()
        except Exception as exc:
            contract.status = "failed"
            contract.error_message = str(exc)[:500]
            await db.commit()


def _looks_like_text_doc(raw: bytes) -> bool:
    head = raw[:512]
    if head.startswith(b"\xef\xbb\xbf"):
        head = head[3:]
    elif head.startswith((b"\xff\xfe", b"\xfe\xff")):
        try:
            head = head.decode("utf-16", errors="ignore").encode("ascii", errors="ignore")
        except Exception:
            return False
    stripped = head.lstrip().lower()
    return stripped.startswith(TEXT_DOC_PREFIXES)


def _default_mime_for_ext(ext: str) -> str:
    if ext == ".pdf":
        return "application/pdf"
    if ext == ".doc":
        return "application/msword"
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def _validate_file_magic(ext: str, raw: bytes) -> None:
    if ext == ".pdf" and not raw.startswith(b"%PDF"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="文件内容不是有效的 PDF 文档")
    if ext == ".docx" and not (raw.startswith(b"PK") or raw.startswith(OLE2_MAGIC)):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="文件内容不是有效的 DOCX 文档")
    if ext == ".doc" and not (raw.startswith(OLE2_MAGIC) or raw.startswith(b"PK") or _looks_like_text_doc(raw)):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="文件内容不是有效的 DOC 文档")


@router.get("", response_model=list[ContractOut])
async def list_contracts(
    q: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    db: AsyncSession = Depends(get_tenant_db),
):
    stmt = _apply_contract_filters(select(Contract), q, status_filter).order_by(
        Contract.updated_at.desc(), Contract.id.desc()
    )
    contracts = (await db.execute(stmt)).scalars().all()
    return await _contracts_to_out(db, contracts)


@router.get("/page", response_model=ContractPageOut)
async def list_contracts_page(
    q: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=100),
    db: AsyncSession = Depends(get_tenant_db),
):
    status_rows = (
        await db.execute(select(Contract.status, func.count(Contract.id)).group_by(Contract.status))
    ).all()
    status_map = {row[0]: int(row[1]) for row in status_rows}
    counts = ContractStatusCounts(
        all=sum(status_map.values()),
        ready=status_map.get("ready", 0),
        stamped=status_map.get("stamped", 0),
    )

    count_stmt = _apply_contract_filters(select(func.count(Contract.id)), q, status_filter)
    total = int((await db.execute(count_stmt)).scalar_one() or 0)
    total_pages = ceil(total / page_size) if total > 0 else 0
    effective_page = min(page, total_pages) if total_pages > 0 else 1

    if total == 0:
        items: list[ContractOut] = []
    else:
        data_stmt = (
            _apply_contract_filters(select(Contract), q, status_filter)
            .order_by(Contract.updated_at.desc(), Contract.id.desc())
            .offset((effective_page - 1) * page_size)
            .limit(page_size)
        )
        contracts = (await db.execute(data_stmt)).scalars().all()
        items = await _contracts_to_out(db, contracts)

    return ContractPageOut(
        items=items,
        total=total,
        page=effective_page,
        page_size=page_size,
        total_pages=total_pages,
        counts=counts,
    )


@router.get("/{contract_id}", response_model=ContractOut)
async def get_contract(contract_id: uuid.UUID, db: AsyncSession = Depends(get_tenant_db)):
    c = (await db.execute(select(Contract).where(Contract.id == contract_id))).scalar_one_or_none()
    if not c:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="合同不存在或无权访问")
    return await _contract_to_out(db, c)


@router.post("/upload", response_model=ContractOut, status_code=status.HTTP_201_CREATED)
async def upload_contract(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    title: str | None = Form(default=None),
    contract_no: str | None = Form(default=None),
    party_a: str = Form(default=""),
    party_b: str = Form(default=""),
    amount: str = Form(default=""),
    sync_convert: bool = Form(default=True),
    ctx: AuthContext = Depends(require_min_role("operator")),
    db: AsyncSession = Depends(get_tenant_db),
):
    filename = file.filename or "contract.pdf"
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="仅支持上传 .doc、.docx 或 .pdf 合同文件")

    raw = await file.read()
    if not raw or len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="文件为空或超过 30MB 限制")
    _validate_file_magic(ext, raw)

    storage = get_storage()
    stem = Path(filename).stem
    contract = Contract(
        id=uuid.uuid4(),
        tenant_id=ctx.tenant_id,
        contract_no=(contract_no or f"HT{datetime.now().strftime('%Y%m%d%H%M%S')}").strip(),
        title=(title or stem).strip(),
        party_a=party_a.strip(),
        party_b=party_b.strip() or ctx.tenant_name,
        amount=amount.strip(),
        status="converting",
        created_by=ctx.user_id,
    )
    db.add(contract)
    await db.flush()

    src_key = storage.put_bytes(ctx.tenant_id, "contracts_src", raw, ext)
    src_file = ContractFile(
        id=uuid.uuid4(),
        tenant_id=ctx.tenant_id,
        contract_id=contract.id,
        stage="source",
        original_filename=filename,
        mime_type=file.content_type or _default_mime_for_ext(ext),
        storage_key=src_key,
        file_size=len(raw),
        sha256=sha256_hex(raw),
    )
    db.add(src_file)
    contract.source_file_id = src_file.id
    await db.commit()

    if sync_convert:
        await _process_contract_conversion(ctx.tenant_id, contract.id, src_file.id)
        await db.refresh(contract)
    else:
        background_tasks.add_task(_process_contract_conversion, ctx.tenant_id, contract.id, src_file.id)

    return await _contract_to_out(db, contract)


@router.post("/{contract_id}/suggest-position", response_model=SuggestPositionResponse)
async def suggest_position(
    contract_id: uuid.UUID,
    payload: SuggestPositionRequest,
    ctx: AuthContext = Depends(get_current_context),
    db: AsyncSession = Depends(get_tenant_db),
):
    contract = (await db.execute(select(Contract).where(Contract.id == contract_id))).scalar_one_or_none()
    if not contract or not contract.converted_file_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="合同不存在或尚未完成 PDF 转档")

    seal = (await db.execute(select(Seal).where(Seal.id == payload.seal_id))).scalar_one_or_none()
    if not seal:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="印章不存在或无权访问")
    await assert_can_use_seals(db, ctx, [seal])

    pdf_file = (
        await db.execute(select(ContractFile).where(ContractFile.id == contract.converted_file_id))
    ).scalar_one_or_none()
    if not pdf_file:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="未找到定版 PDF 文件")

    storage = get_storage()
    if pdf_file.text_anchors_key:
        anchors_data = json.loads(storage.get_bytes(ctx.tenant_id, pdf_file.text_anchors_key).decode("utf-8"))
    else:
        pdf_bytes = storage.get_bytes(ctx.tenant_id, pdf_file.storage_key)
        anchors_data = extract_pdf_metadata_and_anchors(pdf_bytes)

    result = suggest_stamp_position(anchors_data, seal.entity_name)
    return SuggestPositionResponse(**result)


@router.get("/files/{file_id}/download")
async def download_contract_file(
    file_id: uuid.UUID,
    tid: uuid.UUID | None = Query(default=None),
    sig: str | None = Query(default=None),
    inline: bool = Query(default=False),
):
    """
    校验 5 分钟短期签名 Token（绑定 tenant_id + file_id），并强制经过 PostgreSQL RLS 读取文件。
    """
    if not tid or not sig or not verify_download_token(tid, file_id, sig):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="下载链接签名无效或已过期")

    async for db in open_tenant_session(tid):
        cf = (await db.execute(select(ContractFile).where(ContractFile.id == file_id))).scalar_one_or_none()
        if not cf:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="文件不存在或无权访问")

        storage = get_storage()
        data = storage.get_bytes(tid, cf.storage_key)
        disp_type = "inline" if inline else "attachment"
        encoded_name = quote(cf.original_filename)
        return Response(
            content=data,
            media_type=cf.mime_type or "application/octet-stream",
            headers={
                "Content-Disposition": f"{disp_type}; filename*=UTF-8''{encoded_name}",
                "X-Content-SHA256": cf.sha256,
                "Cache-Control": "private, max-age=120",
            },
        )


@router.delete("/{contract_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_contract(
    contract_id: uuid.UUID,
    _: AuthContext = Depends(require_min_role("operator")),
    db: AsyncSession = Depends(get_tenant_db),
):
    c = (await db.execute(select(Contract).where(Contract.id == contract_id))).scalar_one_or_none()
    if not c:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="合同不存在")
    await db.delete(c)
    await db.commit()
