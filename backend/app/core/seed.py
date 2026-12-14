from decimal import Decimal
import json
import uuid

from sqlalchemy import select, text

from app.core.database import AppSessionLocal
from app.core.security import encrypt_tenant_blob, hash_password, sha256_hex
from app.core.storage import get_storage
from app.models.entities import Contract, ContractFile, Seal, SealPermission, Tenant, TenantMember, User
from app.services.anchor_locator import extract_pdf_metadata_and_anchors
from app.services.converter.factory import convert_docx_to_pdf
from app.services.sample_factory import build_sample_contract_docx
from app.services.seal_extractor import build_watermarked_preview, generate_demo_seal_png


async def seed_demo_data() -> None:
    """幂等写入两家演示企业租户、用户、加密电子章与一份真实转档好的 3 页合同，方便开箱体验。"""
    storage = get_storage()
    already_seeded = False
    async with AppSessionLocal() as db:
        existing = (await db.execute(select(Tenant).where(Tenant.slug == "xingyun"))).scalar_one_or_none()
        if existing:
            # 幂等补齐演示企业的扩展档案字段（仅当字段为空时写入，不覆盖手工编辑）
            demo_profiles = {
                "xingyun": {
                    "credit_code": "91310000MA0000010X",
                    "legal_representative": "林致远",
                    "contact_phone": "021-50000101",
                    "address": "示例市高新技术产业园区星云大道 88 号",
                    "bank_accounts": [
                        {
                            "id": "demo-xy-basic",
                            "label": "基本户",
                            "account_name": "星云智联科技有限公司",
                            "bank_name": "示例银行股份有限公司高新科技支行",
                            "account_no": "6222020000000001001",
                            "branch_code": "308100000001",
                            "remark": "对公收款及开票默认账户（演示数据）",
                            "is_default": True,
                        }
                    ],
                },
                "mingyuan": {
                    "credit_code": "91330000MA0000020Y",
                    "legal_representative": "陈明远",
                    "contact_phone": "0571-50000202",
                    "address": "示例市数字经济创新区明远路 168 号",
                    "bank_accounts": [
                        {
                            "id": "demo-my-basic",
                            "label": "基本户",
                            "account_name": "明远数科信息技术有限公司",
                            "bank_name": "示例商业银行股份有限公司创新区支行",
                            "account_no": "6222020000000002002",
                            "branch_code": "102100000002",
                            "remark": "对公基本存款账户（演示数据）",
                            "is_default": True,
                        }
                    ],
                },
            }
            changed = False
            for slug_key, prof in demo_profiles.items():
                t = (await db.execute(select(Tenant).where(Tenant.slug == slug_key))).scalar_one_or_none()
                if t and not t.credit_code:
                    t.credit_code = prof["credit_code"]
                    t.legal_representative = prof["legal_representative"]
                    t.contact_phone = prof["contact_phone"]
                    t.address = prof["address"]
                    changed = True
                if t and not t.bank_accounts:
                    t.bank_accounts = list(prof["bank_accounts"])
                    changed = True
            if changed:
                await db.commit()
            already_seeded = True

    if already_seeded:
        await _ensure_demo_seal_permission()
        return

    async with AppSessionLocal() as db:

        # 1. 创建两家虚构演示租户
        t_xy = Tenant(
            id=uuid.uuid4(),
            name="星云智联科技有限公司",
            slug="xingyun",
            plan_tier="enterprise",
            credit_code="91310000MA0000010X",
            legal_representative="林致远",
            contact_phone="021-50000101",
            address="示例市高新技术产业园区星云大道 88 号",
            bank_accounts=[
                {
                    "id": "demo-xy-basic",
                    "label": "基本户",
                    "account_name": "星云智联科技有限公司",
                    "bank_name": "示例银行股份有限公司高新科技支行",
                    "account_no": "6222020000000001001",
                    "branch_code": "308100000001",
                    "remark": "对公收款及开票默认账户（演示数据）",
                    "is_default": True,
                }
            ],
            quota_config={"monthly_stamps": 500, "used_stamps": 12},
            converter_driver="auto",
        )
        t_my = Tenant(
            id=uuid.uuid4(),
            name="明远数科信息技术有限公司",
            slug="mingyuan",
            plan_tier="pro",
            credit_code="91330000MA0000020Y",
            legal_representative="陈明远",
            contact_phone="0571-50000202",
            address="示例市数字经济创新区明远路 168 号",
            bank_accounts=[
                {
                    "id": "demo-my-basic",
                    "label": "基本户",
                    "account_name": "明远数科信息技术有限公司",
                    "bank_name": "示例商业银行股份有限公司创新区支行",
                    "account_no": "6222020000000002002",
                    "branch_code": "102100000002",
                    "remark": "对公基本存款账户（演示数据）",
                    "is_default": True,
                }
            ],
            quota_config={"monthly_stamps": 200, "used_stamps": 5},
            converter_driver="auto",
        )
        db.add_all([t_xy, t_my])

        # 2. 创建演示用户（林致远可在两家企业间体验切换；陈明远仅属于明远数科，方便隔离验证）
        u_lin = User(
            id=uuid.uuid4(),
            email="demo@xingyun.example",
            phone="13800138001",
            password_hash=hash_password("123456"),
            display_name="林致远",
        )
        u_chen = User(
            id=uuid.uuid4(),
            email="admin@mingyuan.example",
            phone="13800138002",
            password_hash=hash_password("123456"),
            display_name="陈明远",
        )
        db.add_all([u_lin, u_chen])
        await db.flush()

        db.add_all(
            [
                TenantMember(tenant_id=t_xy.id, user_id=u_lin.id, role="owner", status="active"),
                TenantMember(tenant_id=t_my.id, user_id=u_lin.id, role="operator", status="active"),
                TenantMember(tenant_id=t_my.id, user_id=u_chen.id, role="owner", status="active"),
            ]
        )
        await db.commit()

    # 3. 按租户注入 RLS 上下文分别初始化印章和真实示例合同
    async def _seed_tenant_assets(tenant: Tenant, owner_id: uuid.UUID, seal_specs: list[tuple], with_contract: bool):
        async with AppSessionLocal() as s:
            await s.execute(text("SELECT set_config('app.current_tenant_id', :tid, false)"), {"tid": str(tenant.id)})
            for name, entity, sub_text, stype, w_mm, h_mm in seal_specs:
                png = generate_demo_seal_png(entity, sub_text=sub_text, seal_type=stype)
                enc_blob = encrypt_tenant_blob(tenant.id, png)
                prev_png = build_watermarked_preview(png)
                enc_key = storage.put_bytes(tenant.id, "seals_enc", enc_blob, ".bin")
                prev_key = storage.put_bytes(tenant.id, "seals_preview", prev_png, ".png")
                s.add(
                    Seal(
                        tenant_id=tenant.id,
                        name=name,
                        entity_name=entity,
                        seal_type=stype,
                        width_mm=Decimal(str(w_mm)),
                        height_mm=Decimal(str(h_mm)),
                        encrypted_key=enc_key,
                        preview_key=prev_key,
                        status="active",
                        created_by=owner_id,
                    )
                )

            if with_contract:
                docx_bytes = build_sample_contract_docx()
                pdf_bytes, _ = await convert_docx_to_pdf(docx_bytes, filename="液晶拼接屏销售合同.docx")
                anchors = extract_pdf_metadata_and_anchors(pdf_bytes)

                contract = Contract(
                    id=uuid.uuid4(),
                    tenant_id=tenant.id,
                    contract_no="HT-DEMO-20260001",
                    title="液晶拼接屏销售合同",
                    party_a="明远数科信息技术有限公司",
                    party_b="星云智联科技有限公司",
                    amount="¥33,420",
                    status="ready",
                    created_by=owner_id,
                )
                s.add(contract)
                await s.flush()

                src_key = storage.put_bytes(tenant.id, "contracts_src", docx_bytes, ".docx")
                src_file = ContractFile(
                    id=uuid.uuid4(),
                    tenant_id=tenant.id,
                    contract_id=contract.id,
                    stage="source",
                    original_filename="65寸液晶拼接屏销售合同.docx",
                    mime_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    storage_key=src_key,
                    file_size=len(docx_bytes),
                    page_count=anchors["page_count"],
                    page_dimensions=anchors["page_dimensions"],
                    sha256=sha256_hex(docx_bytes),
                )
                pdf_key = storage.put_bytes(tenant.id, "contracts_pdf", pdf_bytes, ".pdf")
                anchors_key = storage.put_bytes(
                    tenant.id,
                    "contracts_anchors",
                    json.dumps(anchors, ensure_ascii=False).encode("utf-8"),
                    ".json",
                )
                pdf_file = ContractFile(
                    id=uuid.uuid4(),
                    tenant_id=tenant.id,
                    contract_id=contract.id,
                    stage="converted_pdf",
                    original_filename="液晶拼接屏销售合同_定版.pdf",
                    mime_type="application/pdf",
                    storage_key=pdf_key,
                    file_size=len(pdf_bytes),
                    page_count=anchors["page_count"],
                    page_dimensions=anchors["page_dimensions"],
                    text_anchors_key=anchors_key,
                    sha256=sha256_hex(pdf_bytes),
                )
                s.add_all([src_file, pdf_file])
                contract.source_file_id = src_file.id
                contract.converted_file_id = pdf_file.id

            await s.commit()
            await s.execute(text("SELECT set_config('app.current_tenant_id', '', false)"))

    await _seed_tenant_assets(
        t_xy,
        u_lin.id,
        [
            ("合同专用章", "星云智联科技有限公司", "合同专用章", "contract", 42, 42),
            ("公司公章", "星云智联科技有限公司", "", "official", 42, 42),
            ("财务专用章", "星云智联科技有限公司", "财务专用章", "finance", 45, 30),
            ("法人名章", "林致远", "林致远印", "legal_person", 18, 18),
        ],
        with_contract=True,
    )
    await _seed_tenant_assets(
        t_my,
        u_chen.id,
        [
            ("合同专用章", "明远数科信息技术有限公司", "合同专用章", "contract", 42, 42),
            ("公司公章", "明远数科信息技术有限公司", "", "official", 42, 42),
        ],
        with_contract=True,
    )
    await _ensure_demo_seal_permission()


async def _ensure_demo_seal_permission() -> None:
    """为明远数科信息技术有限公司的经办人（林致远）幂等初始化一条合同专用章授权示例（未授权公司公章，便于体验）。"""
    async with AppSessionLocal() as pub:
        my = (await pub.execute(select(Tenant).where(Tenant.slug == "mingyuan"))).scalar_one_or_none()
        if not my:
            return
        u_lin = (await pub.execute(select(User).where(User.email == "demo@xingyun.example"))).scalar_one_or_none()
        u_chen = (await pub.execute(select(User).where(User.email == "admin@mingyuan.example"))).scalar_one_or_none()
        if not u_lin:
            return
        lin_member = (
            await pub.execute(
                select(TenantMember).where(TenantMember.tenant_id == my.id, TenantMember.user_id == u_lin.id)
            )
        ).scalar_one_or_none()
        if not lin_member or lin_member.role != "operator":
            return

    async with AppSessionLocal() as s:
        await s.execute(text("SELECT set_config('app.current_tenant_id', :tid, false)"), {"tid": str(my.id)})
        existing_perm = (await s.execute(select(SealPermission).limit(1))).scalar_one_or_none()
        if not existing_perm:
            contract_seal = (
                await s.execute(select(Seal).where(Seal.seal_type == "contract").limit(1))
            ).scalar_one_or_none()
            if contract_seal:
                s.add(
                    SealPermission(
                        tenant_id=my.id,
                        seal_id=contract_seal.id,
                        member_id=lin_member.id,
                        granted_by=u_chen.id if u_chen else None,
                    )
                )
                await s.commit()
        await s.execute(text("SELECT set_config('app.current_tenant_id', '', false)"))
