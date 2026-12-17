import base64
from io import BytesIO
from pathlib import Path
import shutil
import subprocess
import tempfile
import uuid

from cryptography.exceptions import InvalidTag
from httpx import ASGITransport, AsyncClient
import numpy as np
from PIL import Image
import pymupdf
import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app.core.database import AdminSessionLocal, AppSessionLocal
from app.core.init_db import init_database_and_rls
from app.core.security import decrypt_tenant_blob, sha256_hex
from app.core.seed import seed_demo_data
from app.core.storage import get_storage
from app.main import app
from app.services.anchor_locator import extract_pdf_metadata_and_anchors
from app.services.pdf_stamper import (
    SealImageInput,
    SeamInstruction,
    StampInstruction,
    apply_stamps_to_pdf,
    has_multiply_blend_mode,
    normalize_pdf_pages,
)
from app.services.sample_factory import build_sample_contract_docx
from app.services.seal_extractor import generate_demo_seal_png

ARTIFACT_DIR = Path(__file__).resolve().parents[1] / ".pytest_cache" / "evidence"


@pytest.fixture(scope="module", autouse=True)
async def bootstrap_db():
    await init_database_and_rls()
    await seed_demo_data()
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    yield


@pytest.fixture
async def client():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as ac:
        yield ac


async def _login(client: AsyncClient, email: str, password: str = "123456") -> dict:
    r = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return r.json()


def _auth_header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.asyncio
async def test_01_health_and_multi_tenant_auth(client: AsyncClient):
    r = await client.get("/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"

    # 错误密码拦截
    bad = await client.post("/api/v1/auth/login", json={"email": "demo@xingyun.example", "password": "wrong"})
    assert bad.status_code == 401

    # 林致远登录并验证所属两家演示租户
    wen = await _login(client, "demo@xingyun.example")
    assert len(wen["memberships"]) >= 2
    t_jmx = next(m for m in wen["memberships"] if m["slug"] == "xingyun")
    t_hw = next(m for m in wen["memberships"] if m["slug"] == "mingyuan")

    # 切换至另一合法租户
    sw = await client.post(
        "/api/v1/auth/switch-tenant",
        headers=_auth_header(wen["access_token"]),
        json={"tenant_id": t_hw["tenant_id"]},
    )
    assert sw.status_code == 200
    assert sw.json()["active_tenant"]["tenant_id"] == t_hw["tenant_id"]

    # 陈明远（仅属明远数科）试图切换至星云智联 -> 必须 403 拒绝
    yang = await _login(client, "admin@mingyuan.example")
    forbidden = await client.post(
        "/api/v1/auth/switch-tenant",
        headers=_auth_header(yang["access_token"]),
        json={"tenant_id": t_jmx["tenant_id"]},
    )
    assert forbidden.status_code == 403


@pytest.mark.asyncio
async def test_02_postgresql_rls_hard_isolation(client: AsyncClient):
    wen = await _login(client, "demo@xingyun.example")
    yang = await _login(client, "admin@mingyuan.example")
    t_jmx_id = wen["active_tenant"]["tenant_id"]
    t_hw_id = yang["active_tenant"]["tenant_id"]
    assert t_jmx_id != t_hw_id

    # 1. 数据库底层 RLS 硬隔离验证：不带任何 WHERE tenant_id 直接全表查询
    async with AppSessionLocal() as s:
        # 未设置租户上下文时默认 0 行
        await s.execute(text("SELECT set_config('app.current_tenant_id', '', false)"))
        none_rows = (await s.execute(text("SELECT id, tenant_id FROM seals"))).fetchall()
        assert len(none_rows) == 0

        # 设置为租户 A
        await s.execute(text("SELECT set_config('app.current_tenant_id', :tid, false)"), {"tid": t_jmx_id})
        rows_a = (await s.execute(text("SELECT id, tenant_id FROM seals"))).fetchall()
        assert len(rows_a) >= 4
        assert all(str(r[1]) == t_jmx_id for r in rows_a)

        # 切换为租户 B
        await s.execute(text("SELECT set_config('app.current_tenant_id', :tid, false)"), {"tid": t_hw_id})
        rows_b = (await s.execute(text("SELECT id, tenant_id FROM seals"))).fetchall()
        assert len(rows_b) >= 2
        assert all(str(r[1]) == t_hw_id for r in rows_b)
        assert {r[0] for r in rows_a}.isdisjoint({r[0] for r in rows_b})
        await s.execute(text("SELECT set_config('app.current_tenant_id', '', false)"))

    # 2. API 层跨租户越权访问验证
    jmx_contracts = (await client.get("/api/v1/contracts", headers=_auth_header(wen["access_token"]))).json()
    jmx_seals = (await client.get("/api/v1/seals", headers=_auth_header(wen["access_token"]))).json()
    assert len(jmx_contracts) >= 1 and len(jmx_seals) >= 1

    target_contract_id = jmx_contracts[0]["id"]
    target_seal_id = jmx_seals[0]["id"]

    # 陈明远试图越权读取/删除/使用星云智联的合同与印章 -> 全部 404 不可见
    assert (await client.get(f"/api/v1/contracts/{target_contract_id}", headers=_auth_header(yang["access_token"]))).status_code == 404
    assert (await client.get(f"/api/v1/seals/{target_seal_id}/preview", headers=_auth_header(yang["access_token"]))).status_code == 404
    assert (
        await client.patch(
            f"/api/v1/seals/{target_seal_id}/status",
            headers=_auth_header(yang["access_token"]),
            json={"status": "frozen"},
        )
    ).status_code == 404


@pytest.mark.asyncio
async def test_03_seal_envelope_encryption_and_red_extraction(client: AsyncClient):
    wen = await _login(client, "demo@xingyun.example")
    yang = await _login(client, "admin@mingyuan.example")
    headers = _auth_header(wen["access_token"])

    # 1. 拉取模拟带光照阴影的白纸实拍红章图
    photo_resp = await client.get("/api/v1/seals/demo-paper-photo", headers=headers)
    assert photo_resp.status_code == 200
    paper_bytes = photo_resp.content
    (ARTIFACT_DIR / "seal_paper_input.jpg").write_bytes(paper_bytes)

    # 2. 调用红章抠图接口并量化检验抠图质量
    ext_resp = await client.post(
        "/api/v1/seals/extract-preview",
        headers=headers,
        files={"file": ("paper.jpg", paper_bytes, "image/jpeg")},
        data={"threshold": "35", "gain": "1.35", "color_mode": "red", "force_extract": "true"},
    )
    assert ext_resp.status_code == 200, ext_resp.text
    b64_data = ext_resp.json()["image_base64"].split(",", 1)[1]
    png_bytes = base64.b64decode(b64_data)
    (ARTIFACT_DIR / "seal_extracted_transparent.png").write_bytes(png_bytes)

    arr = np.array(Image.open(BytesIO(png_bytes)).convert("RGBA"))
    transparent_ratio = float(np.mean(arr[:, :, 3] < 20))
    opaque_mask = arr[:, :, 3] > 60
    opaque_ratio = float(np.mean(opaque_mask))
    assert transparent_ratio > 0.55, f"白纸去底不足: {transparent_ratio}"
    assert opaque_ratio > 0.03, f"有效红章像素过少: {opaque_ratio}"
    # 有效像素平均红度显著高于绿蓝
    r_mean = float(arr[opaque_mask, 0].mean())
    g_mean = float(arr[opaque_mask, 1].mean())
    assert r_mean - g_mean > 100.0

    # 3. 创建入库并验证磁盘密文（非明文 PNG）与跨租户密钥解密失败
    create_resp = await client.post(
        "/api/v1/seals",
        headers=headers,
        files={"file": ("paper.jpg", paper_bytes, "image/jpeg")},
        data={
            "name": "测试抠图业务章",
            "entity_name": "星云智联科技有限公司",
            "seal_type": "contract",
            "width_mm": "42",
            "height_mm": "42",
            "force_extract": "true",
        },
    )
    assert create_resp.status_code == 201, create_resp.text
    seal_id = create_resp.json()["id"]

    # 直接检查存储密文
    async with AppSessionLocal() as s:
        await s.execute(text("SELECT set_config('app.current_tenant_id', :tid, false)"), {"tid": wen["active_tenant"]["tenant_id"]})
        row = (await s.execute(text("SELECT encrypted_key, preview_key FROM seals WHERE id = :id"), {"id": seal_id})).one()
        enc_key, prev_key = row[0], row[1]

    storage = get_storage()
    disk_enc = storage.get_bytes(wen["active_tenant"]["tenant_id"], enc_key)
    assert disk_enc.startswith(b"HTENC1")
    assert not disk_enc.startswith(b"\x89PNG")

    # 用正确租户密钥可解密还原标准 PNG
    decrypted = decrypt_tenant_blob(wen["active_tenant"]["tenant_id"], disk_enc)
    assert decrypted.startswith(b"\x89PNG")

    # 用其他租户密钥尝试解密必然触发密码学认证失败
    with pytest.raises(InvalidTag):
        decrypt_tenant_blob(yang["active_tenant"]["tenant_id"], disk_enc)

    # 校验防盗水印预览图不同于高清原图
    disk_prev = storage.get_bytes(wen["active_tenant"]["tenant_id"], prev_key)
    assert disk_prev.startswith(b"\x89PNG")
    assert disk_prev != decrypted


@pytest.mark.asyncio
async def test_04_docx_upload_convert_rule_locate_and_dual_mode_stamping(client: AsyncClient):
    wen = await _login(client, "demo@xingyun.example")
    headers = _auth_header(wen["access_token"])

    # 1. 伪造魔数拦截测试
    fake = await client.post(
        "/api/v1/contracts/upload",
        headers=headers,
        files={"file": ("evil.docx", b"not-a-zip-docx", "application/octet-stream")},
    )
    assert fake.status_code == 400

    # 2. 上传真实 3 页《液晶拼接屏销售合同》.docx
    docx_bytes = build_sample_contract_docx(contract_no="TEST20261214001")
    up = await client.post(
        "/api/v1/contracts/upload",
        headers=headers,
        files={"file": ("液晶拼接屏销售合同_验收测试.docx", docx_bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
        data={
            "title": "液晶拼接屏销售合同（验收测试）",
            "contract_no": "TEST20261214001",
            "party_a": "明远数科信息技术有限公司",
            "party_b": "星云智联科技有限公司",
            "amount": "¥33,420",
            "sync_convert": "true",
        },
    )
    assert up.status_code == 201, up.text
    contract = up.json()
    assert contract["status"] == "ready"
    assert contract["page_count"] == 3

    # 获取合同专用章
    seals = (await client.get("/api/v1/seals", headers=headers)).json()
    contract_seal = next(s for s in seals if s["name"] == "合同专用章")

    # 3. 规则自动预放验收：必须精准命中第 3 页右侧乙方栏，绝不误盖到第 1 页
    loc = await client.post(
        f"/api/v1/contracts/{contract['id']}/suggest-position",
        headers=headers,
        json={"seal_id": contract_seal["id"]},
    )
    assert loc.status_code == 200, loc.text
    loc_data = loc.json()
    assert loc_data["matched"] is True
    assert loc_data["page"] == 3, f"应命中末页第3页，实际命中第 {loc_data['page']} 页"
    assert loc_data["cx_ratio"] > 0.45, f"乙方在右侧栏，实际 cx_ratio={loc_data['cx_ratio']}"
    assert loc_data["elapsed_ms"] < 200.0

    # 4. 模式 A 验收：vector_overlay（保留文字层 + /BM /Multiply 正片叠底 + 3 页右侧骑缝章）
    stamp_vec = await client.post(
        f"/api/v1/contracts/{contract['id']}/stamp",
        headers=headers,
        json={
            "stamps": [
                {
                    "seal_id": contract_seal["id"],
                    "page": loc_data["page"],
                    "cx_ratio": loc_data["cx_ratio"],
                    "cy_ratio": loc_data["cy_ratio"],
                    "angle_deg": -8.0,
                }
            ],
            "seam": {
                "enabled": True,
                "seal_id": contract_seal["id"],
                "side": "right",
                "y_ratio": 0.50,
                "bleed_mm": 0.5,
            },
            "output_mode": "vector_overlay",
        },
    )
    assert stamp_vec.status_code == 200, stamp_vec.text
    vec_res = stamp_vec.json()
    dl_url = vec_res["output_file"]["download_url"]

    # 下载并三方校验 SHA-256
    dl_resp = await client.get(dl_url)
    assert dl_resp.status_code == 200
    vec_pdf = dl_resp.content
    assert sha256_hex(vec_pdf) == vec_res["output_sha256"]
    assert dl_resp.headers["X-Content-SHA256"] == vec_res["output_sha256"]

    # 校验 /BM /Multiply 正片叠底与可选中文字层及每页印章对象数量
    assert has_multiply_blend_mode(vec_pdf), "未检测到 /BM /Multiply 正片叠底混合状态"
    doc_vec = pymupdf.open(stream=vec_pdf, filetype="pdf")
    assert len(doc_vec) == 3
    full_text = "\n".join(p.get_text() for p in doc_vec)
    assert "星云智联科技有限公司" in full_text
    assert "33420" in full_text
    img_counts = [len(p.get_images()) for p in doc_vec]
    assert img_counts == [1, 1, 2], f"预期3页图片数 [1,1,2]（骑缝+末页正章），实际 {img_counts}"

    # 渲染真实签发 3 页样张 PNG 保存到证据目录，供测试报告直观验收
    for idx, page in enumerate(doc_vec, start=1):
        pix = page.get_pixmap(dpi=144)
        pix.save(str(ARTIFACT_DIR / f"stamped_vector_page_{idx}.png"))
    doc_vec.close()

    # 5. 模式 B 验收：flattened_image（防篡改栅格化，不可提取正文、不可分离抠章）
    stamp_flat = await client.post(
        f"/api/v1/contracts/{contract['id']}/stamp",
        headers=headers,
        json={
            "stamps": [
                {
                    "seal_id": contract_seal["id"],
                    "page": 3,
                    "cx_ratio": loc_data["cx_ratio"],
                    "cy_ratio": loc_data["cy_ratio"],
                    "angle_deg": -8.0,
                }
            ],
            "seam": {
                "enabled": True,
                "seal_id": contract_seal["id"],
                "side": "right",
                "y_ratio": 0.50,
            },
            "output_mode": "flattened_image",
            "dpi": 200,
        },
    )
    assert stamp_flat.status_code == 200, stamp_flat.text
    flat_res = stamp_flat.json()
    flat_dl = await client.get(flat_res["output_file"]["download_url"])
    assert flat_dl.status_code == 200
    assert sha256_hex(flat_dl.content) == flat_res["output_sha256"]

    doc_flat = pymupdf.open(stream=flat_dl.content, filetype="pdf")
    assert len(doc_flat) == 3
    assert all(p.get_text().strip() == "" for p in doc_flat), "栅格化防篡改 PDF 不应保留可编辑文字层"
    assert all(len(p.get_images()) == 1 for p in doc_flat), "栅格化后每页仅应为 1 张像素融合整图（防止抠章）"
    doc_flat.close()

    # 6. 下载签名防篡改测试（前导零注入、篡改签名尾部、篡改租户 tid 均须 403 拒绝）
    assert (await client.get(dl_url.replace("sig=", "sig=0000"))).status_code == 403
    assert (await client.get(dl_url[:-1] + ("0" if dl_url[-1] != "0" else "1"))).status_code == 403
    assert (await client.get(dl_url.replace(f"tid={wen['active_tenant']['tenant_id']}", f"tid={uuid.uuid4()}"))).status_code == 403


@pytest.mark.asyncio
async def test_05_edge_cases_rotated_pdf_and_long_25page_seam():
    seal_png = generate_demo_seal_png("星云智联科技有限公司", "合同专用章", "contract")
    seal_in = SealImageInput(seal_id="s1", png_bytes=seal_png, width_mm=42.0, height_mm=42.0)

    # 1. 带 90°/180°/270° 旋转、父节点继承旋转、非零 MediaBox/CropBox 与批注的像素级无损规范化测试
    def _build_oriented_doc(mediabox, rot: int, cropbox=None, inherit_rot: bool = False) -> bytes:
        x0, y0, x1, y1 = mediabox
        d = pymupdf.open()
        p = d.new_page(width=x1 - x0, height=y1 - y0)
        if x0 != 0 or y0 != 0:
            d.xref_set_key(p.xref, "MediaBox", f"[{x0} {y0} {x1} {y1}]")
            tmp = d.tobytes()
            d.close()
            d = pymupdf.open(stream=tmp, filetype="pdf")
            p = d[0]
        r = p.rect
        # 在未旋转坐标系四个象限画不同色块 + 文字 + Ink 批注
        p.draw_rect(pymupdf.Rect(r.x0 + 30, r.y0 + 30, r.x0 + 110, r.y0 + 70), color=(0.1, 0.3, 0.9), fill=(0.1, 0.3, 0.9))
        p.draw_rect(pymupdf.Rect(r.x1 - 110, r.y1 - 70, r.x1 - 30, r.y1 - 30), color=(0.1, 0.7, 0.2), fill=(0.1, 0.7, 0.2))
        p.insert_text((r.x0 + r.width * 0.4, r.y0 + r.height * 0.5), "ROTATED-CONTRACT", fontsize=16, color=(0, 0, 0))
        p.add_ink_annot([[(r.x0 + 120, r.y0 + 160), (r.x0 + 200, r.y0 + 180), (r.x0 + 260, r.y0 + 150)]])
        if cropbox is not None:
            d.xref_set_key(p.xref, "CropBox", f"[{cropbox[0]} {cropbox[1]} {cropbox[2]} {cropbox[3]}]")
        raw = d.tobytes()
        d.close()

        d2 = pymupdf.open(stream=raw, filetype="pdf")
        if rot:
            if inherit_rot:
                d2.xref_set_key(d2[0].xref, "Rotate", "null")
                parent_ref = int(d2.xref_get_key(d2[0].xref, "Parent")[1].split()[0])
                d2.xref_set_key(parent_ref, "Rotate", str(rot))
            else:
                d2[0].set_rotation(rot)
        out_b = d2.tobytes()
        d2.close()
        return out_b

    for case_name, mb, rot, cb, inh in [
        ("landscape_rot90", (0, 0, 842, 595), 90, None, False),
        ("landscape_rot180", (0, 0, 842, 595), 180, None, False),
        ("landscape_rot270", (0, 0, 842, 595), 270, None, False),
        ("portrait_rot90", (0, 0, 595, 842), 90, None, False),
        ("inherited_rot270", (0, 0, 842, 595), 270, None, True),
        ("nonzero_mb_crop_rot270", (100, 200, 942, 795), 270, (140, 230, 900, 760), False),
    ]:
        case_bytes = _build_oriented_doc(mb, rot, cropbox=cb, inherit_rot=inh)
        ref_doc = pymupdf.open(stream=case_bytes, filetype="pdf")
        ref_pix = ref_doc[0].get_pixmap(dpi=72, annots=True)
        ref_arr = np.frombuffer(ref_pix.samples, dtype=np.uint8).reshape(ref_pix.height, ref_pix.width, ref_pix.n)
        ref_doc.close()

        norm_doc = normalize_pdf_pages(case_bytes, bake_annots=True)
        assert norm_doc[0].rotation == 0, f"{case_name} 规范化后 rotation 应为 0"
        norm_pix = norm_doc[0].get_pixmap(dpi=72, annots=True)
        norm_arr = np.frombuffer(norm_pix.samples, dtype=np.uint8).reshape(norm_pix.height, norm_pix.width, norm_pix.n)
        assert norm_arr.shape == ref_arr.shape, f"{case_name} 尺寸不一致: {norm_arr.shape} vs {ref_arr.shape}"
        max_diff = int(np.max(np.abs(ref_arr.astype(int) - norm_arr.astype(int))))
        assert max_diff == 0, f"{case_name} 规范化前后像素偏差非零: max_diff={max_diff}"
        norm_doc.close()

    # 2. 高度仿真“2页横向扫描件 + /Rotate 270 竖版合同”在 flattened_image 与 vector_overlay 双模式下的盖章与骑缝章测试
    from PIL import ImageDraw

    portrait_scan = Image.new("RGB", (595, 842), (255, 255, 255))
    drw = ImageDraw.Draw(portrait_scan)
    # 视觉顶部蓝色合同标题条（旧 BUG 会把顶部 247pt 裁切丢失）
    drw.rectangle([40, 30, 555, 110], fill=(20, 80, 220))
    # 视觉底部绿色页脚条（旧 BUG 会在底部产生 247pt 纯白空白）
    drw.rectangle([40, 760, 555, 810], fill=(20, 170, 60))
    # 将正向竖图顺时针转 90° 存为底层横向扫描图，并配合 /Rotate 270 显示为正向竖版
    landscape_buf = BytesIO()
    portrait_scan.rotate(-90, expand=True).save(landscape_buf, format="JPEG", quality=95)
    landscape_jpg = landscape_buf.getvalue()

    scan_doc = pymupdf.open()
    for pno in range(2):
        sp = scan_doc.new_page(width=842, height=595)
        sp.insert_image(sp.rect, stream=landscape_jpg)
        # 在未旋转坐标系中对应视觉右下角区域写入文本，验证锚点坐标提取是否落在视觉象限
        sp.insert_text((180, 440), f"乙方盖章区 P{pno + 1}", fontsize=14, fontname="china-s", color=(0, 0, 0))
    scan_raw = scan_doc.tobytes()
    scan_doc.close()

    rot_scan_doc = pymupdf.open(stream=scan_raw, filetype="pdf")
    for sp in rot_scan_doc:
        sp.set_rotation(270)
    rot_scan_bytes = rot_scan_doc.tobytes()
    rot_scan_doc.close()

    # 校验旋转页锚点定位：视觉尺寸应为 595x842，文本块坐标须在 [0, 1] 范围内且与视觉位置吻合
    rot_anchors = extract_pdf_metadata_and_anchors(rot_scan_bytes)
    assert rot_anchors["page_count"] == 2
    assert rot_anchors["page_dimensions"][0]["width_pt"] == 595.0
    assert rot_anchors["page_dimensions"][0]["height_pt"] == 842.0
    assert rot_anchors["page_dimensions"][0]["rotation"] == 270
    p1_blk = next(b for b in rot_anchors["blocks_by_page"][0] if "乙方盖章区" in b["text"])
    assert 0.0 <= p1_blk["x0"] < p1_blk["x1"] <= 1.0
    assert 0.0 <= p1_blk["y0"] < p1_blk["y1"] <= 1.0
    # 未旋转 (x=180, y=440) 在 842x595 经 /Rotate 270（逆时针 90°）后，视觉位于右侧下方 (cx≈0.74, cy≈0.75)
    assert 0.65 < p1_blk["cx"] < 0.85, f"旋转页锚点 cx 错位: {p1_blk}"
    assert 0.65 < p1_blk["cy"] < 0.88, f"旋转页锚点 cy 错位: {p1_blk}"

    for mode in ("flattened_image", "vector_overlay"):
        stamped_rot, meta_rot = apply_stamps_to_pdf(
            rot_scan_bytes,
            stamps=[StampInstruction(seal=seal_in, page=2, cx_ratio=0.5, cy_ratio=0.5, angle_deg=-5.0)],
            seam=SeamInstruction(enabled=True, seal=seal_in, side="right", y_ratio=0.36),
            output_mode=mode,
            dpi=150,
        )
        assert meta_rot["page_count"] == 2
        if mode == "vector_overlay":
            assert has_multiply_blend_mode(stamped_rot)

        chk = pymupdf.open(stream=stamped_rot, filetype="pdf")
        for pidx, page in enumerate(chk):
            assert page.rotation == 0
            # 经 /Rotate 270 规范化后应严格为竖版 595 x 842
            assert page.rect.height > page.rect.width
            assert abs(page.rect.width - 595.0) < 1.0 and abs(page.rect.height - 842.0) < 1.0

            pix = page.get_pixmap(dpi=72)
            arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)

            # 顶部蓝色标题条必须存在且未被裁切
            top_bar = arr[40:100, 100:490, :3]
            blue_px = int(np.sum((top_bar[:, :, 2].astype(int) - top_bar[:, :, 0].astype(int)) > 100))
            assert blue_px > 10000, f"[{mode}] P{pidx + 1} 顶部标题区域被裁切或方向错乱: blue_px={blue_px}"

            # 底部绿色页脚条必须存在（证明底部没有出现 247pt 大白边）
            bottom_bar = arr[765:805, 100:490, :3]
            green_px = int(np.sum((bottom_bar[:, :, 1].astype(int) - bottom_bar[:, :, 0].astype(int)) > 80))
            assert green_px > 8000, f"[{mode}] P{pidx + 1} 底部页脚区域缺失或方向错乱: green_px={green_px}"

            # 右侧边缘 36% 高度附近必须命中骑缝红章
            seam_cy = int(round(0.36 * pix.height))
            seam_patch = arr[seam_cy - 60 : seam_cy + 60, pix.width - 70 : pix.width, :3]
            seam_red = int(np.sum((seam_patch[:, :, 0].astype(int) - seam_patch[:, :, 1].astype(int)) > 80))
            assert seam_red > 150, f"[{mode}] P{pidx + 1} 右侧骑缝章未命中预期位置: seam_red={seam_red}"

            # 第 2 页正中心必须命中正章
            if pidx == 1:
                cy, cx = pix.height // 2, pix.width // 2
                center_patch = arr[cy - 55 : cy + 55, cx - 55 : cx + 55, :3]
                center_red = int(np.sum((center_patch[:, :, 0].astype(int) - center_patch[:, :, 1].astype(int)) > 80))
                assert center_red > 250, f"[{mode}] 第2页正中心未命中正章: center_red={center_red}"
        chk.close()

    # 3. 非平衡内容流（无外层 q/Q）叠加正片叠底回归测试：印章位置不飘移且不破坏原页图形状态栈
    unb_doc = pymupdf.open()
    up = unb_doc.new_page(width=595, height=842)
    up.insert_text((50, 80), "UNBALANCED-STREAM", fontsize=14)
    unb_raw = unb_doc.tobytes()
    unb_doc.close()

    unb_edit = pymupdf.open(stream=unb_raw, filetype="pdf")
    cxref = unb_edit[0].get_contents()[0]
    unb_edit.update_stream(cxref, b"0.8 0 0 0.8 10 20 cm\nBT\n1 0 0 1 50 760 Tm\n/helv 14 Tf [<4869>]TJ\nET\n")
    unb_bytes = unb_edit.tobytes()
    unb_edit.close()

    stamped_unb, _ = apply_stamps_to_pdf(
        unb_bytes,
        stamps=[StampInstruction(seal=seal_in, page=1, cx_ratio=0.5, cy_ratio=0.5, angle_deg=0.0)],
        seam=None,
        output_mode="vector_overlay",
    )
    assert has_multiply_blend_mode(stamped_unb)
    chk_unb = pymupdf.open(stream=stamped_unb, filetype="pdf")
    # 校验每个内容流中 /GSSealMul 仅出现在印章绘制流，不包裹独立 q/Q 包装流
    for stream_xref in chk_unb[0].get_contents():
        sraw = chk_unb.xref_stream(stream_xref)
        if b"/GSSealMul" in sraw:
            assert b"Do" in sraw, f"非印章包装流被误注入 /GSSealMul: {sraw!r}"
    pix_unb = chk_unb[0].get_pixmap(dpi=100)
    arr_unb = np.frombuffer(pix_unb.samples, dtype=np.uint8).reshape(pix_unb.height, pix_unb.width, pix_unb.n)
    uy, ux = pix_unb.height // 2, pix_unb.width // 2
    unb_patch = arr_unb[uy - 55 : uy + 55, ux - 55 : ux + 55, :3]
    assert int(np.sum((unb_patch[:, :, 0].astype(int) - unb_patch[:, :, 1].astype(int)) > 80)) > 200
    chk_unb.close()

    # 4. 25 页超长合同分组循环骑缝章测试（group_size=12 -> 3 组：12 + 12 + 1）
    long_doc = pymupdf.open()
    for i in range(25):
        p = long_doc.new_page(width=595, height=842)
        p.insert_text((60, 80), f"Long Contract Page {i + 1}", fontsize=12)
    long_bytes = long_doc.tobytes()
    long_doc.close()

    stamped_long, meta_long = apply_stamps_to_pdf(
        long_bytes,
        stamps=[],
        seam=SeamInstruction(enabled=True, seal=seal_in, side="right", y_ratio=0.5, group_size=12),
        output_mode="vector_overlay",
    )
    assert meta_long["seam"]["groups"] == 3
    assert meta_long["seam"]["sliced_pages"] == 25
    chk_long = pymupdf.open(stream=stamped_long, filetype="pdf")
    assert all(len(p.get_images()) == 1 for p in chk_long)
    chk_long.close()


@pytest.mark.asyncio
async def test_06_frozen_seal_blocked_and_audit_log_immutable(client: AsyncClient):
    wen = await _login(client, "demo@xingyun.example")
    headers = _auth_header(wen["access_token"])

    seals = (await client.get("/api/v1/seals", headers=headers)).json()
    contracts = (await client.get("/api/v1/contracts", headers=headers)).json()
    target_seal = next(s for s in seals if s["name"] == "测试抠图业务章")
    target_contract = contracts[0]

    # 冻结印章
    fr = await client.patch(f"/api/v1/seals/{target_seal['id']}/status", headers=headers, json={"status": "frozen"})
    assert fr.status_code == 200
    assert fr.json()["status"] == "frozen"

    # 尝试使用冻结印章盖章 -> 必须拒绝 400
    blocked = await client.post(
        f"/api/v1/contracts/{target_contract['id']}/stamp",
        headers=headers,
        json={
            "stamps": [{"seal_id": target_seal["id"], "page": 1, "cx_ratio": 0.5, "cy_ratio": 0.5, "angle_deg": 0}],
            "seam": {"enabled": False},
            "output_mode": "vector_overlay",
        },
    )
    assert blocked.status_code == 400

    # 验证审计日志列表存在记录
    logs = (await client.get("/api/v1/audit-logs", headers=headers)).json()
    assert len(logs) >= 2
    log_id = logs[0]["id"]

    # 数据库级不可篡改验证：连管理员执行 UPDATE / DELETE 也必须被触发器拦截！
    async with AdminSessionLocal() as adm:
        with pytest.raises(DBAPIError):
            await adm.execute(text("UPDATE seal_audit_logs SET summary = 'tampered' WHERE id = :id"), {"id": log_id})
        await adm.rollback()

        with pytest.raises(DBAPIError):
            await adm.execute(text("DELETE FROM seal_audit_logs WHERE id = :id"), {"id": log_id})
        await adm.rollback()


@pytest.mark.asyncio
async def test_07_concurrent_multi_tenant_rls_and_stamping_stress(client: AsyncClient):
    """高并发连接池回归测试：租户 A 与租户 B 并发交替读取、盖章签发（含 commit+refresh），验证 0 报错且 0 串租户。"""
    import asyncio

    wen = await _login(client, "demo@xingyun.example")
    yang = await _login(client, "admin@mingyuan.example")
    h_jmx = _auth_header(wen["access_token"])
    h_hw = _auth_header(yang["access_token"])
    tid_jmx = wen["active_tenant"]["tenant_id"]
    tid_hw = yang["active_tenant"]["tenant_id"]

    jmx_c = (await client.get("/api/v1/contracts", headers=h_jmx)).json()[0]
    jmx_s = next(s for s in (await client.get("/api/v1/seals", headers=h_jmx)).json() if s["status"] == "active")
    hw_c = (await client.get("/api/v1/contracts", headers=h_hw)).json()[0]
    hw_s = next(s for s in (await client.get("/api/v1/seals", headers=h_hw)).json() if s["status"] == "active")

    async def read_seals_and_assert(headers: dict, expected_tid: str):
        r = await client.get("/api/v1/seals", headers=headers)
        assert r.status_code == 200
        items = r.json()
        assert len(items) >= 2
        assert all(it["tenant_id"] == expected_tid for it in items)

    async def stamp_once(headers: dict, cid: str, sid: str):
        r = await client.post(
            f"/api/v1/contracts/{cid}/stamp",
            headers=headers,
            json={
                "stamps": [{"seal_id": sid, "page": 3, "cx_ratio": 0.65, "cy_ratio": 0.18, "angle_deg": -6.0}],
                "seam": {"enabled": True, "seal_id": sid, "side": "right", "y_ratio": 0.5},
                "output_mode": "vector_overlay",
            },
        )
        assert r.status_code == 200, r.text
        return r.json()["output_sha256"]

    tasks = [
        read_seals_and_assert(h_jmx, tid_jmx),
        read_seals_and_assert(h_hw, tid_hw),
        stamp_once(h_jmx, jmx_c["id"], jmx_s["id"]),
        read_seals_and_assert(h_hw, tid_hw),
        stamp_once(h_hw, hw_c["id"], hw_s["id"]),
        read_seals_and_assert(h_jmx, tid_jmx),
        read_seals_and_assert(h_hw, tid_hw),
        stamp_once(h_jmx, jmx_c["id"], jmx_s["id"]),
        read_seals_and_assert(h_jmx, tid_jmx),
        stamp_once(h_hw, hw_c["id"], hw_s["id"]),
    ]
    results = await asyncio.gather(*tasks)
    assert len(results) == 10


@pytest.mark.asyncio
async def test_08_enterprise_registration_profile_workspace_and_members(client: AsyncClient):
    """验证注册后企业档案补全、多企业空间创建、成员邀请/新建、角色状态管理与最后管理员保护。"""
    suffix = uuid.uuid4().hex[:8]
    owner_email = f"owner_{suffix}@ent-test.cn"
    colleague_email = f"op_{suffix}@ent-test.cn"

    # 1. 新用户注册并创建首家企业 -> 初始档案未补全
    reg = await client.post(
        "/api/v1/auth/register",
        json={
            "email": owner_email,
            "password": "password123",
            "display_name": "测试创始人",
            "tenant_name": f"星海测试科技_{suffix}",
        },
    )
    assert reg.status_code == 201, reg.text
    owner_session = reg.json()
    assert owner_session["active_tenant"]["profile_completed"] is False
    h_owner = _auth_header(owner_session["access_token"])

    # 2. 查询并补全企业档案信息
    prof0 = await client.get("/api/v1/enterprise", headers=h_owner)
    assert prof0.status_code == 200
    assert prof0.json()["profile_completed"] is False

    upd = await client.patch(
        "/api/v1/enterprise",
        headers=h_owner,
        json={
            "name": f"星海智能科技有限公司_{suffix}",
            "credit_code": "91440300MA5TEST001",
            "legal_representative": "测试创始人",
            "contact_phone": "0755-88886666",
            "address": "深圳市南山区科技园南区 1 号",
        },
    )
    assert upd.status_code == 200, upd.text
    assert upd.json()["profile_completed"] is True
    assert upd.json()["credit_code"] == "91440300MA5TEST001"

    me_after = await client.get("/api/v1/auth/me", headers=h_owner)
    assert me_after.status_code == 200
    assert me_after.json()["active_tenant"]["profile_completed"] is True
    assert me_after.json()["active_tenant"]["tenant_name"] == f"星海智能科技有限公司_{suffix}"

    # 3. 已登录用户创建第二家子公司工作空间
    ws2 = await client.post(
        "/api/v1/enterprise/workspaces",
        headers=h_owner,
        json={
            "tenant_name": f"星海华东分公司_{suffix}",
            "credit_code": "91310115MA5TEST002",
            "legal_representative": "测试创始人",
            "contact_phone": "021-66668888",
        },
    )
    assert ws2.status_code == 201, ws2.text
    ws2_session = ws2.json()
    assert len(ws2_session["memberships"]) == 2
    assert ws2_session["active_tenant"]["profile_completed"] is True
    h_ws2 = _auth_header(ws2_session["access_token"])

    # 4. 成员管理：未注册邮箱缺姓名/密码被 400 拒绝
    bad_add = await client.post(
        "/api/v1/enterprise/members",
        headers=h_ws2,
        json={"email": colleague_email, "role": "operator"},
    )
    assert bad_add.status_code == 400

    # 正常新增未注册同事账号
    added_new = await client.post(
        "/api/v1/enterprise/members",
        headers=h_ws2,
        json={
            "email": colleague_email,
            "role": "operator",
            "display_name": "李经办",
            "password": "password123",
        },
    )
    assert added_new.status_code == 201, added_new.text
    assert added_new.json()["created_new_user"] is True
    op_member_id = added_new.json()["member"]["member_id"]

    # 直接将已有演示账号拉入本企业（无需传密码）
    added_existing = await client.post(
        "/api/v1/enterprise/members",
        headers=h_ws2,
        json={"email": "demo@xingyun.example", "role": "viewer"},
    )
    assert added_existing.status_code == 201, added_existing.text
    assert added_existing.json()["created_new_user"] is False
    viewer_member_id = added_existing.json()["member"]["member_id"]

    # 重复添加同邮箱 -> 409
    dup = await client.post(
        "/api/v1/enterprise/members",
        headers=h_ws2,
        json={"email": colleague_email, "role": "viewer"},
    )
    assert dup.status_code == 409

    # 5. 唯一活跃 owner 不可降级、不可停用自身、不可移出自身
    members = (await client.get("/api/v1/enterprise/members", headers=h_ws2)).json()
    owner_member = next(m for m in members if m["email"] == owner_email)
    assert (
        await client.patch(
            f"/api/v1/enterprise/members/{owner_member['member_id']}",
            headers=h_ws2,
            json={"role": "operator"},
        )
    ).status_code == 400
    assert (
        await client.patch(
            f"/api/v1/enterprise/members/{owner_member['member_id']}",
            headers=h_ws2,
            json={"status": "disabled"},
        )
    ).status_code == 400
    assert (
        await client.delete(f"/api/v1/enterprise/members/{owner_member['member_id']}", headers=h_ws2)
    ).status_code == 400

    # 6. 新同事可正常登录；停用后被 403 拦截；恢复后可用；移出后失效
    op_login = await _login(client, colleague_email, "password123")
    h_op = _auth_header(op_login["access_token"])
    assert (await client.get("/api/v1/enterprise", headers=h_op)).status_code == 200
    # 普通 operator 无权修改企业资料或添加成员
    assert (await client.patch("/api/v1/enterprise", headers=h_op, json={"address": "越权修改"})).status_code == 403

    dis = await client.patch(
        f"/api/v1/enterprise/members/{op_member_id}",
        headers=h_ws2,
        json={"status": "disabled"},
    )
    assert dis.status_code == 200
    assert (await client.get("/api/v1/enterprise", headers=h_op)).status_code == 403

    re_en = await client.patch(
        f"/api/v1/enterprise/members/{op_member_id}",
        headers=h_ws2,
        json={"status": "active"},
    )
    assert re_en.status_code == 200
    assert (await client.get("/api/v1/enterprise", headers=h_op)).status_code == 200

    rm = await client.delete(f"/api/v1/enterprise/members/{viewer_member_id}", headers=h_ws2)
    assert rm.status_code == 204


@pytest.mark.asyncio
async def test_09_seal_authorization_enforcement_expiry_and_rls(client: AsyncClient):
    """验证公章白名单授权、无水印预览/定位/正章+骑缝盖章全链路硬拦截、过期失效与跨租户 RLS 隔离。"""
    from datetime import datetime, timedelta, timezone

    suffix = uuid.uuid4().hex[:8]
    owner_email = f"auth_owner_{suffix}@seal-test.cn"
    op_email = f"auth_op_{suffix}@seal-test.cn"
    viewer_email = f"auth_viewer_{suffix}@seal-test.cn"

    reg = await client.post(
        "/api/v1/auth/register",
        json={
            "email": owner_email,
            "password": "password123",
            "display_name": "授权测试管理员",
            "tenant_name": f"公章授权测试企业_{suffix}",
        },
    )
    assert reg.status_code == 201
    h_owner = _auth_header(reg.json()["access_token"])

    # 入库两枚公章：合同专用章 + 公司公章
    contract_png = generate_demo_seal_png(f"公章授权测试企业_{suffix}", "合同专用章", "contract")
    official_png = generate_demo_seal_png(f"公章授权测试企业_{suffix}", "", "official")

    s1 = (
        await client.post(
            "/api/v1/seals",
            headers=h_owner,
            files={"file": ("contract_seal.png", contract_png, "image/png")},
            data={
                "name": "合同专用章",
                "entity_name": f"公章授权测试企业_{suffix}",
                "seal_type": "contract",
                "width_mm": "42",
                "height_mm": "42",
                "force_extract": "false",
            },
        )
    )
    assert s1.status_code == 201, s1.text
    seal_contract = s1.json()

    s2 = (
        await client.post(
            "/api/v1/seals",
            headers=h_owner,
            files={"file": ("official_seal.png", official_png, "image/png")},
            data={
                "name": "公司公章",
                "entity_name": f"公章授权测试企业_{suffix}",
                "seal_type": "official",
                "width_mm": "42",
                "height_mm": "42",
                "force_extract": "false",
            },
        )
    )
    assert s2.status_code == 201, s2.text
    seal_official = s2.json()

    # 上传一份 3 页合同
    docx_bytes = build_sample_contract_docx(contract_no=f"AUTH{suffix}")
    up = await client.post(
        "/api/v1/contracts/upload",
        headers=h_owner,
        files={"file": ("授权验证合同.docx", docx_bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
        data={"title": "公章授权验证合同", "sync_convert": "true"},
    )
    assert up.status_code == 201, up.text
    contract_id = up.json()["id"]

    # 添加 operator 和 viewer
    op_resp = await client.post(
        "/api/v1/enterprise/members",
        headers=h_owner,
        json={"email": op_email, "role": "operator", "display_name": "经办小王", "password": "password123"},
    )
    assert op_resp.status_code == 201
    op_member_id = op_resp.json()["member"]["member_id"]

    vw_resp = await client.post(
        "/api/v1/enterprise/members",
        headers=h_owner,
        json={"email": viewer_email, "role": "viewer", "display_name": "审计小李", "password": "password123"},
    )
    assert vw_resp.status_code == 201

    h_op = _auth_header((await _login(client, op_email, "password123"))["access_token"])
    h_vw = _auth_header((await _login(client, viewer_email, "password123"))["access_token"])

    # 1. 未授权状态全链路硬拦截
    op_seals = (await client.get("/api/v1/seals", headers=h_op)).json()
    assert len(op_seals) == 2
    assert all(s["can_use"] is False for s in op_seals)
    assert (await client.get("/api/v1/seals?usable_only=true", headers=h_op)).json() == []

    # 带水印预览允许查看，无水印清晰图禁止未授权拉取
    assert (await client.get(f"/api/v1/seals/{seal_contract['id']}/preview?clean=false", headers=h_op)).status_code == 200
    assert (await client.get(f"/api/v1/seals/{seal_contract['id']}/preview?clean=true", headers=h_op)).status_code == 403
    assert (
        await client.post(
            f"/api/v1/contracts/{contract_id}/suggest-position",
            headers=h_op,
            json={"seal_id": seal_contract["id"]},
        )
    ).status_code == 403
    assert (
        await client.post(
            f"/api/v1/contracts/{contract_id}/stamp",
            headers=h_op,
            json={
                "stamps": [{"seal_id": seal_contract["id"], "page": 3, "cx_ratio": 0.65, "cy_ratio": 0.2, "angle_deg": 0}],
                "seam": {"enabled": False},
                "output_mode": "vector_overlay",
            },
        )
    ).status_code == 403

    # viewer 审计员同样无权盖章/拉无水印图/上传合同
    assert (await client.get(f"/api/v1/seals/{seal_contract['id']}/preview?clean=true", headers=h_vw)).status_code == 403
    assert (
        await client.post(
            f"/api/v1/contracts/{contract_id}/stamp",
            headers=h_vw,
            json={
                "stamps": [{"seal_id": seal_contract["id"], "page": 3, "cx_ratio": 0.65, "cy_ratio": 0.2, "angle_deg": 0}],
                "seam": {"enabled": False},
                "output_mode": "vector_overlay",
            },
        )
    ).status_code == 403

    # 2. 按印章维度授予「合同专用章」（未授予「公司公章」）
    grant_resp = await client.put(
        f"/api/v1/seals/{seal_contract['id']}/permissions",
        headers=h_owner,
        json={"grants": [{"member_id": op_member_id, "expires_at": None}]},
    )
    assert grant_resp.status_code == 200, grant_resp.text
    assert len(grant_resp.json()) == 1
    assert grant_resp.json()[0]["member_id"] == op_member_id

    op_seals_after = (await client.get("/api/v1/seals", headers=h_op)).json()
    by_id = {s["id"]: s for s in op_seals_after}
    assert by_id[seal_contract["id"]]["can_use"] is True
    assert by_id[seal_contract["id"]]["authorized_member_count"] == 1
    assert by_id[seal_official["id"]]["can_use"] is False

    # 已获授权的合同专用章可拉无水印图、智能定位、并成功盖正章+骑缝章
    assert (await client.get(f"/api/v1/seals/{seal_contract['id']}/preview?clean=true", headers=h_op)).status_code == 200
    assert (
        await client.post(
            f"/api/v1/contracts/{contract_id}/suggest-position",
            headers=h_op,
            json={"seal_id": seal_contract["id"]},
        )
    ).status_code == 200
    ok_stamp = await client.post(
        f"/api/v1/contracts/{contract_id}/stamp",
        headers=h_op,
        json={
            "stamps": [{"seal_id": seal_contract["id"], "page": 3, "cx_ratio": 0.65, "cy_ratio": 0.2, "angle_deg": -4}],
            "seam": {"enabled": True, "seal_id": seal_contract["id"], "side": "right", "y_ratio": 0.5},
            "output_mode": "vector_overlay",
        },
    )
    assert ok_stamp.status_code == 200, ok_stamp.text

    # 骑缝章混入未授权的「公司公章」-> 必须整体 403 拒绝！
    mixed_denied = await client.post(
        f"/api/v1/contracts/{contract_id}/stamp",
        headers=h_op,
        json={
            "stamps": [{"seal_id": seal_contract["id"], "page": 3, "cx_ratio": 0.65, "cy_ratio": 0.2, "angle_deg": 0}],
            "seam": {"enabled": True, "seal_id": seal_official["id"], "side": "right", "y_ratio": 0.5},
            "output_mode": "vector_overlay",
        },
    )
    assert mixed_denied.status_code == 403

    # 3. 按成员维度修改为已过期授权 -> 立即失效拦截
    expired_ts = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
    exp_put = await client.put(
        f"/api/v1/enterprise/members/{op_member_id}/seal-permissions",
        headers=h_owner,
        json={"grants": [{"seal_id": seal_contract["id"], "expires_at": expired_ts}]},
    )
    assert exp_put.status_code == 200, exp_put.text
    assert exp_put.json()["authorized_seals"][0]["is_expired"] is True

    assert (await client.get("/api/v1/seals?usable_only=true", headers=h_op)).json() == []
    assert (
        await client.post(
            f"/api/v1/contracts/{contract_id}/stamp",
            headers=h_op,
            json={
                "stamps": [{"seal_id": seal_contract["id"], "page": 3, "cx_ratio": 0.65, "cy_ratio": 0.2, "angle_deg": 0}],
                "seam": {"enabled": False},
                "output_mode": "vector_overlay",
            },
        )
    ).status_code == 403

    # 4. 跨租户隔离验证：其他企业管理员（陈明远）无法查看或篡改本企业成员与公章授权
    h_yang = _auth_header((await _login(client, "admin@mingyuan.example"))["access_token"])
    assert (await client.get(f"/api/v1/seals/{seal_contract['id']}/permissions", headers=h_yang)).status_code == 404
    assert (
        await client.put(
            f"/api/v1/seals/{seal_contract['id']}/permissions",
            headers=h_yang,
            json={"grants": []},
        )
    ).status_code == 404
    assert (
        await client.put(
            f"/api/v1/enterprise/members/{op_member_id}/seal-permissions",
            headers=h_yang,
            json={"grants": []},
        )
    ).status_code == 404
    assert (await client.delete(f"/api/v1/enterprise/members/{op_member_id}", headers=h_yang)).status_code == 404


@pytest.mark.asyncio
async def test_10_contracts_and_audit_logs_pagination(client: AsyncClient):
    """验证合同台账与用印审计的服务端真分页、状态/模式统计、LIKE 转义检索、页码越界回退及 RLS 隔离。"""
    suffix = uuid.uuid4().hex[:8]
    owner_email = f"page_owner_{suffix}@page-test.cn"

    reg = await client.post(
        "/api/v1/auth/register",
        json={
            "email": owner_email,
            "password": "password123",
            "display_name": "分页测试管理员",
            "tenant_name": f"分页验证科技_{suffix}",
        },
    )
    assert reg.status_code == 201, reg.text
    h_owner = _auth_header(reg.json()["access_token"])

    # 入库一枚公章用于产生审计记录
    seal_png = generate_demo_seal_png(f"分页验证科技_{suffix}", "合同专用章", "contract")
    seal_resp = await client.post(
        "/api/v1/seals",
        headers=h_owner,
        files={"file": ("seal.png", seal_png, "image/png")},
        data={
            "name": "合同专用章",
            "entity_name": f"分页验证科技_{suffix}",
            "seal_type": "contract",
            "width_mm": "42",
            "height_mm": "42",
            "force_extract": "false",
        },
    )
    assert seal_resp.status_code == 201, seal_resp.text
    seal_id = seal_resp.json()["id"]

    # 创建 3 份极简 PDF 合同（含通配符测试标题）
    def make_simple_pdf(label: str) -> bytes:
        doc = pymupdf.open()
        page = doc.new_page(width=595, height=842)
        page.insert_text((72, 100), label, fontsize=14)
        data = doc.tobytes()
        doc.close()
        return data

    specs = [
        ("采购框架协议_Alpha", f"PG-{suffix}-01", "甲方一", "乙方A", "¥10,000"),
        ("100%_折扣补充协议", f"PG-{suffix}-02", "甲方二", "乙方B", "¥20,000"),
        ("运维服务合同_Gamma", f"PG-{suffix}-03", "甲方三", "乙方C", "¥30,000"),
    ]
    created_ids: list[str] = []
    for title, cno, pa, pb, amt in specs:
        up = await client.post(
            "/api/v1/contracts/upload",
            headers=h_owner,
            files={"file": (f"{cno}.pdf", make_simple_pdf(title), "application/pdf")},
            data={
                "title": title,
                "contract_no": cno,
                "party_a": pa,
                "party_b": pb,
                "amount": amt,
                "sync_convert": "true",
            },
        )
        assert up.status_code == 201, up.text
        created_ids.append(up.json()["id"])

    # 给前 2 份合同盖章：第 1 份盖 2 次（flattened_image），第 2 份盖 1 次（vector_overlay），第 3 份保持 ready
    for cid, mode in [
        (created_ids[0], "flattened_image"),
        (created_ids[0], "flattened_image"),
        (created_ids[1], "vector_overlay"),
    ]:
        st = await client.post(
            f"/api/v1/contracts/{cid}/stamp",
            headers=h_owner,
            json={
                "stamps": [{"seal_id": seal_id, "page": 1, "cx_ratio": 0.5, "cy_ratio": 0.5, "angle_deg": 0}],
                "seam": {"enabled": False},
                "output_mode": mode,
                "dpi": 150,
            },
        )
        assert st.status_code == 200, st.text

    # 1. 合同台账分页：第 1 页 & 第 2 页无重复且总数/文件版本链完整
    cp1 = (await client.get("/api/v1/contracts/page?page=1&page_size=2", headers=h_owner)).json()
    assert cp1["total"] == 3
    assert cp1["page"] == 1
    assert cp1["page_size"] == 2
    assert cp1["total_pages"] == 2
    assert cp1["counts"] == {"all": 3, "ready": 1, "stamped": 2}
    assert len(cp1["items"]) == 2
    assert all(len(it["files"]) >= 2 for it in cp1["items"])

    cp2 = (await client.get("/api/v1/contracts/page?page=2&page_size=2", headers=h_owner)).json()
    assert cp2["page"] == 2
    assert len(cp2["items"]) == 1
    page_ids = [it["id"] for it in cp1["items"]] + [it["id"] for it in cp2["items"]]
    assert set(page_ids) == set(created_ids)

    # 页码越界自动回退到末页
    cp_over = (await client.get("/api/v1/contracts/page?page=99&page_size=2", headers=h_owner)).json()
    assert cp_over["page"] == 2
    assert [it["id"] for it in cp_over["items"]] == [it["id"] for it in cp2["items"]]

    # 状态筛选：total 变化但 counts 仍保持租户全量分布
    cp_ready = (await client.get("/api/v1/contracts/page?status=ready&page=1&page_size=10", headers=h_owner)).json()
    assert cp_ready["total"] == 1
    assert cp_ready["items"][0]["id"] == created_ids[2]
    assert cp_ready["counts"] == {"all": 3, "ready": 1, "stamped": 2}

    # LIKE 特殊字符 '%' 精确转义：只应命中含 "100%" 的那一条，绝不能匹配全部
    cp_like = (await client.get("/api/v1/contracts/page", params={"q": "100%"}, headers=h_owner)).json()
    assert cp_like["total"] == 1
    assert cp_like["items"][0]["id"] == created_ids[1]

    # 2. 用印审计分页：3 条日志（2 flattened_image + 1 vector_overlay）
    ap1 = (await client.get("/api/v1/audit-logs/page?page=1&page_size=2", headers=h_owner)).json()
    assert ap1["total"] == 3
    assert ap1["page"] == 1
    assert ap1["total_pages"] == 2
    assert ap1["counts"] == {"all": 3, "flattened_image": 2, "vector_overlay": 1}
    assert len(ap1["items"]) == 2

    ap2 = (await client.get("/api/v1/audit-logs/page?page=2&page_size=2", headers=h_owner)).json()
    assert ap2["page"] == 2
    assert len(ap2["items"]) == 1
    assert set(it["id"] for it in ap1["items"]).isdisjoint(set(it["id"] for it in ap2["items"]))

    # 审计页码越界回退
    ap_over = (await client.get("/api/v1/audit-logs/page?page=8&page_size=2", headers=h_owner)).json()
    assert ap_over["page"] == 2
    assert [it["id"] for it in ap_over["items"]] == [it["id"] for it in ap2["items"]]

    # 安全模式筛选与搜索
    ap_flat = (
        await client.get("/api/v1/audit-logs/page?output_mode=flattened_image&page=1&page_size=10", headers=h_owner)
    ).json()
    assert ap_flat["total"] == 2
    assert all(it["output_mode"] == "flattened_image" for it in ap_flat["items"])
    assert ap_flat["counts"] == {"all": 3, "flattened_image": 2, "vector_overlay": 1}

    sha_prefix = ap1["items"][0]["output_sha256"][:12]
    ap_search = (await client.get("/api/v1/audit-logs/page", params={"q": sha_prefix}, headers=h_owner)).json()
    assert ap_search["total"] >= 1
    assert any(it["id"] == ap1["items"][0]["id"] for it in ap_search["items"])

    # 3. RLS 隔离：其他租户（陈明远）分页结果中不会出现本测试租户的合同或审计日志
    h_yang = _auth_header((await _login(client, "admin@mingyuan.example"))["access_token"])
    yang_cp = (await client.get("/api/v1/contracts/page", params={"q": suffix}, headers=h_yang)).json()
    assert yang_cp["total"] == 0
    assert yang_cp["items"] == []
    yang_ap = (await client.get("/api/v1/audit-logs/page", params={"q": f"分页验证科技_{suffix}"}, headers=h_yang)).json()
    assert yang_ap["total"] == 0
    assert yang_ap["items"] == []


@pytest.mark.asyncio
async def test_11_enterprise_bank_accounts_and_licenses(client: AsyncClient):
    """验证企业多银行收款账号维护、多营业执照加密上传/预览/下载/删除、权限边界与跨租户隔离。"""
    suffix = uuid.uuid4().hex[:8]
    reg = await client.post(
        "/api/v1/auth/register",
        json={
            "email": f"bank_lic_{suffix}@example.com",
            "password": "password123",
            "display_name": "档案管理员",
            "tenant_name": f"档案验证科技_{suffix}有限公司",
        },
    )
    assert reg.status_code == 201, reg.text
    owner_token = reg.json()["access_token"]
    h_owner = _auth_header(owner_token)

    # 1. 初始档案：银行账号与证照均为空，且尚未完善
    p0 = (await client.get("/api/v1/enterprise", headers=h_owner)).json()
    assert p0["bank_accounts"] == []
    assert p0["license_files"] == []
    assert p0["profile_completed"] is False

    # 2. 添加两条收款账号（均未指定默认 -> 自动归默认到第一条，且账号空白字符被清洗）
    upd1 = await client.patch(
        "/api/v1/enterprise",
        headers=h_owner,
        json={
            "bank_accounts": [
                {
                    "label": "基本户",
                    "account_name": f"档案验证科技_{suffix}有限公司",
                    "bank_name": "招商银行深圳高新园支行",
                    "account_no": "7559 1234 5610 801",
                    "branch_code": "3085 8400 1012",
                    "remark": "默认对公账户",
                    "is_default": False,
                },
                {
                    "label": "一般户",
                    "account_name": f"档案验证科技_{suffix}有限公司",
                    "bank_name": "中国建设银行深圳科技园支行",
                    "account_no": "44250100004800001234",
                    "branch_code": "",
                    "remark": "项目回款专户",
                    "is_default": False,
                },
            ]
        },
    )
    assert upd1.status_code == 200, upd1.text
    p1 = upd1.json()
    assert len(p1["bank_accounts"]) == 2
    assert p1["bank_accounts"][0]["account_no"] == "755912345610801"
    assert p1["bank_accounts"][0]["branch_code"] == "308584001012"
    assert p1["bank_accounts"][0]["is_default"] is True
    assert p1["bank_accounts"][1]["is_default"] is False
    # 新增银行账号不影响原有「已完善」判定规则
    assert p1["profile_completed"] is False

    # 3. 切换默认收款账号为第二条并验证持久化
    acc_ids = [a["id"] for a in p1["bank_accounts"]]
    assert all(acc_ids)
    upd2 = await client.patch(
        "/api/v1/enterprise",
        headers=h_owner,
        json={
            "bank_accounts": [
                {**p1["bank_accounts"][0], "is_default": False},
                {**p1["bank_accounts"][1], "is_default": True},
            ]
        },
    )
    assert upd2.status_code == 200, upd2.text
    p2 = upd2.json()
    assert p2["bank_accounts"][0]["is_default"] is False
    assert p2["bank_accounts"][1]["is_default"] is True

    # 4. 营业执照上传校验：非法文件必须 400 拒绝
    bad_up = await client.post(
        "/api/v1/enterprise/licenses",
        headers=h_owner,
        files={"file": ("not_image.txt", b"hello not an image", "text/plain")},
        data={"label": "营业执照正本"},
    )
    assert bad_up.status_code == 400

    # 5. 上传两张合法证照（PNG + JPEG）
    def make_img_bytes(fmt: str, color: tuple[int, int, int]) -> bytes:
        buf = BytesIO()
        Image.new("RGB", (240, 160), color=color).save(buf, format=fmt)
        return buf.getvalue()

    png_bytes = make_img_bytes("PNG", (220, 40, 40))
    jpg_bytes = make_img_bytes("JPEG", (30, 90, 200))

    up_png = await client.post(
        "/api/v1/enterprise/licenses",
        headers=h_owner,
        files={"file": ("营业执照正本.png", png_bytes, "image/png")},
        data={"label": "营业执照正本"},
    )
    assert up_png.status_code == 201, up_png.text
    lic1 = up_png.json()
    assert lic1["label"] == "营业执照正本"
    assert lic1["mime_type"] == "image/png"
    assert lic1["file_size"] == len(png_bytes)
    assert "storage_key" not in lic1

    up_jpg = await client.post(
        "/api/v1/enterprise/licenses",
        headers=h_owner,
        files={"file": ("开户许可证.jpg", jpg_bytes, "image/jpeg")},
        data={"label": "开户许可证"},
    )
    assert up_jpg.status_code == 201, up_jpg.text
    lic2 = up_jpg.json()
    assert lic2["mime_type"] == "image/jpeg"

    # 6. 预览与下载接口验证（支持 Header Bearer 与 ?token= 查询参数，原图字节无损一致）
    prev_resp = await client.get(f"{lic1['preview_url']}?token={owner_token}")
    assert prev_resp.status_code == 200
    assert prev_resp.headers["content-type"].startswith("image/png")
    assert prev_resp.content == png_bytes

    dl_resp = await client.get(lic2["download_url"], headers=h_owner)
    assert dl_resp.status_code == 200
    assert "attachment;" in dl_resp.headers.get("content-disposition", "")
    assert dl_resp.content == jpg_bytes

    # 7. 角色权限验证：普通经办人可查看和下载，但不能修改银行账号或上传/删除证照
    op_email = f"op_lic_{suffix}@example.com"
    add_op = await client.post(
        "/api/v1/enterprise/members",
        headers=h_owner,
        json={
            "email": op_email,
            "role": "operator",
            "display_name": "普通经办人",
            "password": "password123",
        },
    )
    assert add_op.status_code == 201, add_op.text
    op_token = (await _login(client, op_email, "password123"))["access_token"]
    h_op = _auth_header(op_token)

    op_prof = await client.get("/api/v1/enterprise", headers=h_op)
    assert op_prof.status_code == 200
    assert len(op_prof.json()["bank_accounts"]) == 2
    assert len(op_prof.json()["license_files"]) == 2

    op_view = await client.get(lic1["preview_url"], headers=h_op)
    assert op_view.status_code == 200
    assert op_view.content == png_bytes

    assert (await client.patch("/api/v1/enterprise", headers=h_op, json={"bank_accounts": []})).status_code == 403
    assert (
        await client.post(
            "/api/v1/enterprise/licenses",
            headers=h_op,
            files={"file": ("x.png", png_bytes, "image/png")},
            data={"label": "越权上传"},
        )
    ).status_code == 403
    assert (await client.delete(f"/api/v1/enterprise/licenses/{lic1['id']}", headers=h_op)).status_code == 403

    # 8. 跨租户隔离验证：其他企业管理员（陈明远）无法查看或删除本企业证照
    h_yang = _auth_header((await _login(client, "admin@mingyuan.example"))["access_token"])
    assert (await client.get(lic1["preview_url"], headers=h_yang)).status_code == 404
    assert (await client.delete(f"/api/v1/enterprise/licenses/{lic1['id']}", headers=h_yang)).status_code == 404

    # 9. 管理员删除证照后列表减少且原预览地址 404
    del_resp = await client.delete(f"/api/v1/enterprise/licenses/{lic1['id']}", headers=h_owner)
    assert del_resp.status_code == 204
    assert (await client.get(lic1["preview_url"], headers=h_owner)).status_code == 404

    p_final = (await client.get("/api/v1/enterprise", headers=h_owner)).json()
    assert [f["id"] for f in p_final["license_files"]] == [lic2["id"]]





@pytest.mark.asyncio
async def test_12_cross_tenant_subaccount_authorization_and_switching(client: AsyncClient):
    """验证多企业共享同一子账号、跨企业候选引入、一站式多公司公章授权、隐私隔离与子账号企业切换及失效平滑回退。"""
    suffix = uuid.uuid4().hex[:8]
    boss_email = f"boss_{suffix}@group-test.cn"
    sub_email = f"sub_{suffix}@group-test.cn"

    def make_pdf(label: str) -> bytes:
        doc = pymupdf.open()
        page = doc.new_page(width=595, height=842)
        page.insert_text((72, 100), label, fontsize=14)
        data = doc.tobytes()
        doc.close()
        return data

    async def create_seal(headers: dict, seal_name: str, entity_name: str, seal_type: str) -> dict:
        png = generate_demo_seal_png(entity_name, seal_name if seal_type != "official" else "", seal_type)
        resp = await client.post(
            "/api/v1/seals",
            headers=headers,
            files={"file": (f"{seal_name}.png", png, "image/png")},
            data={
                "name": seal_name,
                "entity_name": entity_name,
                "seal_type": seal_type,
                "width_mm": "42",
                "height_mm": "42",
                "force_extract": "false",
            },
        )
        assert resp.status_code == 201, resp.text
        return resp.json()

    async def upload_pdf(headers: dict, title: str, cno: str) -> dict:
        resp = await client.post(
            "/api/v1/contracts/upload",
            headers=headers,
            files={"file": (f"{cno}.pdf", make_pdf(title), "application/pdf")},
            data={"title": title, "contract_no": cno, "sync_convert": "true"},
        )
        assert resp.status_code == 201, resp.text
        return resp.json()

    # 1. 老板注册公司 A 并创建公司 B
    name_a = f"星合上海公司_{suffix}"
    name_b = f"星合深圳公司_{suffix}"
    reg_a = await client.post(
        "/api/v1/auth/register",
        json={"email": boss_email, "password": "password123", "display_name": "集团老板", "tenant_name": name_a},
    )
    assert reg_a.status_code == 201, reg_a.text
    sess_a = reg_a.json()
    tid_a = sess_a["active_tenant"]["tenant_id"]
    h_a = _auth_header(sess_a["access_token"])

    ws_b = await client.post(
        "/api/v1/enterprise/workspaces",
        headers=h_a,
        json={"tenant_name": name_b},
    )
    assert ws_b.status_code == 201, ws_b.text
    sess_b = ws_b.json()
    tid_b = sess_b["active_tenant"]["tenant_id"]
    h_b = _auth_header(sess_b["access_token"])

    # 为公司 A 和公司 B 各自入库两枚印章及一份合同
    seal_a_contract = await create_seal(h_a, "A合同专用章", name_a, "contract")
    seal_a_official = await create_seal(h_a, "A公司公章", name_a, "official")
    contract_a = await upload_pdf(h_a, "A公司采购合同", f"CA-{suffix}")

    seal_b_contract = await create_seal(h_b, "B合同专用章", name_b, "contract")
    seal_b_official = await create_seal(h_b, "B公司公章", name_b, "official")
    contract_b = await upload_pdf(h_b, "B公司销售合同", f"CB-{suffix}")

    # 2. 在公司 A 创建子账号并初始授予 A合同专用章
    add_sub = await client.post(
        "/api/v1/enterprise/members",
        headers=h_a,
        json={
            "email": sub_email,
            "role": "operator",
            "display_name": "跨企经办小伊",
            "password": "subpassword",
            "seal_ids": [seal_a_contract["id"]],
        },
    )
    assert add_sub.status_code == 201, add_sub.text
    assert add_sub.json()["created_new_user"] is True
    sub_member_a = add_sub.json()["member"]["member_id"]

    # 3. 公司 B 可在候选列表看到来自公司 A 的子账号；陌生企业（陈明远）绝不泄露该子账号
    cand_b = await client.get("/api/v1/enterprise/cross-tenant-candidates", headers=h_b)
    assert cand_b.status_code == 200, cand_b.text
    hit = next((c for c in cand_b.json() if c["email"] == sub_email), None)
    assert hit is not None
    assert name_a in hit["other_tenants"]

    yang_sess = await _login(client, "admin@mingyuan.example")
    h_yang = _auth_header(yang_sess["access_token"])
    tid_hw = yang_sess["active_tenant"]["tenant_id"]
    cand_yang = await client.get("/api/v1/enterprise/cross-tenant-candidates", headers=h_yang)
    assert cand_yang.status_code == 200
    assert all(c["email"] != sub_email for c in cand_yang.json())

    # 4. 在公司 A 通过一站式跨企业接口同时将子账号加入公司 B 并配置两家公司公章授权
    cross_get = await client.get(f"/api/v1/enterprise/members/{sub_member_a}/cross-tenant-access", headers=h_a)
    assert cross_get.status_code == 200, cross_get.text
    cross_data = cross_get.json()
    assert [t["tenant_id"] for t in cross_data["tenants"]] == [tid_a, tid_b]
    assert cross_data["tenants"][0]["is_member"] is True
    assert cross_data["tenants"][1]["is_member"] is False

    cross_put = await client.put(
        f"/api/v1/enterprise/members/{sub_member_a}/cross-tenant-access",
        headers=h_a,
        json={
            "items": [
                {
                    "tenant_id": tid_a,
                    "enabled": True,
                    "role": "operator",
                    "status": "active",
                    "grants": [
                        {"seal_id": seal_a_contract["id"], "expires_at": None},
                        {"seal_id": seal_a_official["id"], "expires_at": None},
                    ],
                },
                {
                    "tenant_id": tid_b,
                    "enabled": True,
                    "role": "operator",
                    "status": "active",
                    "grants": [
                        {"seal_id": seal_b_official["id"], "expires_at": None},
                    ],
                },
            ]
        },
    )
    assert cross_put.status_code == 200, cross_put.text
    put_tenants = {t["tenant_id"]: t for t in cross_put.json()["tenants"]}
    assert put_tenants[tid_b]["is_member"] is True
    assert [g["seal_id"] for g in put_tenants[tid_b]["grants"]] == [seal_b_official["id"]]

    # 校验成员列表里展示跨企业关联摘要
    members_a = (await client.get("/api/v1/enterprise/members", headers=h_a)).json()
    sub_row_a = next(m for m in members_a if m["email"] == sub_email)
    assert len(sub_row_a["other_managed_tenants"]) == 1
    assert sub_row_a["other_managed_tenants"][0]["tenant_id"] == tid_b
    assert sub_row_a["other_managed_tenants"][0]["usable_seal_count"] == 1

    # 5. 第三方无关企业（明远数科）也能独立输入邮箱添加同一子账号并授予其公章（短密码不误报 422）
    hw_seals = (await client.get("/api/v1/seals", headers=h_yang)).json()
    hw_contract_seal = next(s for s in hw_seals if s["status"] == "active")
    add_sub_hw = await client.post(
        "/api/v1/enterprise/members",
        headers=h_yang,
        json={
            "email": sub_email,
            "role": "operator",
            "password": "123",
            "seal_ids": [hw_contract_seal["id"]],
        },
    )
    assert add_sub_hw.status_code == 201, add_sub_hw.text
    assert add_sub_hw.json()["created_new_user"] is False

    # 集团老板视角绝不泄露明远数科归属，且试图越权提交明远数科 tenant_id 必须 403
    cross_get_2 = (await client.get(f"/api/v1/enterprise/members/{sub_member_a}/cross-tenant-access", headers=h_a)).json()
    assert all(t["tenant_id"] != tid_hw for t in cross_get_2["tenants"])
    cross_forbid = await client.put(
        f"/api/v1/enterprise/members/{sub_member_a}/cross-tenant-access",
        headers=h_a,
        json={
            "items": [
                {"tenant_id": tid_hw, "enabled": False, "role": "operator", "status": "active", "grants": []},
            ]
        },
    )
    assert cross_forbid.status_code == 403

    # 6. 子账号登录后可看到全部 3 家企业与各自可用公章数，不可新建企业空间，并可自由切换企业使用对应公章
    sub_login = await _login(client, sub_email, "subpassword")
    sub_memberships = {m["tenant_id"]: m for m in sub_login["memberships"]}
    assert set(sub_memberships.keys()) == {tid_a, tid_b, tid_hw}
    assert sub_memberships[tid_a]["usable_seal_count"] == 2
    assert sub_memberships[tid_b]["usable_seal_count"] == 1
    assert sub_memberships[tid_hw]["usable_seal_count"] == 1

    # 普通子账号禁止新建企业空间
    h_sub_init = _auth_header(sub_login["access_token"])
    assert (
        await client.post("/api/v1/enterprise/workspaces", headers=h_sub_init, json={"tenant_name": "子账号越权公司"})
    ).status_code == 403

    # 切到公司 A：可用 A公司公章盖 A合同；跨租户用 B公司公章被 404 拒绝
    sw_a = await client.post("/api/v1/auth/switch-tenant", headers=h_sub_init, json={"tenant_id": tid_a})
    assert sw_a.status_code == 200, sw_a.text
    token_sub_a = sw_a.json()["access_token"]
    h_sub_a = _auth_header(token_sub_a)
    stamp_a_ok = await client.post(
        f"/api/v1/contracts/{contract_a['id']}/stamp",
        headers=h_sub_a,
        json={
            "stamps": [{"seal_id": seal_a_official["id"], "page": 1, "cx_ratio": 0.5, "cy_ratio": 0.5, "angle_deg": 0}],
            "seam": {"enabled": False},
            "output_mode": "vector_overlay",
        },
    )
    assert stamp_a_ok.status_code == 200, stamp_a_ok.text
    assert (
        await client.post(
            f"/api/v1/contracts/{contract_a['id']}/stamp",
            headers=h_sub_a,
            json={
                "stamps": [{"seal_id": seal_b_official["id"], "page": 1, "cx_ratio": 0.5, "cy_ratio": 0.5, "angle_deg": 0}],
                "seam": {"enabled": False},
                "output_mode": "vector_overlay",
            },
        )
    ).status_code == 404

    # 切到公司 B：可用 B公司公章盖 B合同；未授权的 B合同专用章被 403 拦截
    sw_b = await client.post("/api/v1/auth/switch-tenant", headers=h_sub_a, json={"tenant_id": tid_b})
    assert sw_b.status_code == 200, sw_b.text
    h_sub_b = _auth_header(sw_b.json()["access_token"])
    stamp_b_ok = await client.post(
        f"/api/v1/contracts/{contract_b['id']}/stamp",
        headers=h_sub_b,
        json={
            "stamps": [{"seal_id": seal_b_official["id"], "page": 1, "cx_ratio": 0.5, "cy_ratio": 0.5, "angle_deg": 0}],
            "seam": {"enabled": False},
            "output_mode": "vector_overlay",
        },
    )
    assert stamp_b_ok.status_code == 200, stamp_b_ok.text
    assert (
        await client.post(
            f"/api/v1/contracts/{contract_b['id']}/stamp",
            headers=h_sub_b,
            json={
                "stamps": [{"seal_id": seal_b_contract["id"], "page": 1, "cx_ratio": 0.5, "cy_ratio": 0.5, "angle_deg": 0}],
                "seam": {"enabled": False},
                "output_mode": "vector_overlay",
            },
        )
    ).status_code == 403

    # 切到明远数科：仅可见已授权印章可用
    sw_hw = await client.post("/api/v1/auth/switch-tenant", headers=h_sub_b, json={"tenant_id": tid_hw})
    assert sw_hw.status_code == 200, sw_hw.text
    h_sub_hw = _auth_header(sw_hw.json()["access_token"])
    hw_usable = (await client.get("/api/v1/seals?usable_only=true", headers=h_sub_hw)).json()
    assert [s["id"] for s in hw_usable] == [hw_contract_seal["id"]]

    # 7. 将子账号从公司 A 移出后：原公司 A Token 调业务接口立即 403，调 /auth/me 自动平滑回退至其他有效企业
    remove_a = await client.put(
        f"/api/v1/enterprise/members/{sub_member_a}/cross-tenant-access",
        headers=h_a,
        json={
            "items": [
                {"tenant_id": tid_a, "enabled": False, "role": "operator", "status": "active", "grants": []},
            ]
        },
    )
    assert remove_a.status_code == 200, remove_a.text

    assert (await client.get("/api/v1/enterprise", headers=h_sub_a)).status_code == 403
    me_fallback = await client.get("/api/v1/auth/me", headers=h_sub_a)
    assert me_fallback.status_code == 200, me_fallback.text
    fb_data = me_fallback.json()
    assert fb_data["active_tenant"]["tenant_id"] != tid_a
    assert tid_a not in {m["tenant_id"] for m in fb_data["memberships"]}
    assert tid_b in {m["tenant_id"] for m in fb_data["memberships"]}
    assert (await client.get("/api/v1/enterprise", headers=_auth_header(fb_data["access_token"]))).status_code == 200

    # 清理明远数科演示租户的测试成员，保持演示数据整洁
    hw_members = (await client.get("/api/v1/enterprise/members", headers=h_yang)).json()
    sub_hw_member = next(m for m in hw_members if m["email"] == sub_email)
    assert (await client.delete(f"/api/v1/enterprise/members/{sub_hw_member['member_id']}", headers=h_yang)).status_code == 204


def _build_real_legacy_doc_bytes() -> bytes:
    """使用本机 soffice 或 macOS textutil 将样本 .docx 转为真实 OLE2 二进制 .doc。"""
    docx_bytes = build_sample_contract_docx(contract_no="TESTDOC20261217")
    with tempfile.TemporaryDirectory(prefix="hetong_test_doc_") as tmp:
        tmp_dir = Path(tmp)
        src = tmp_dir / "sample.docx"
        src.write_bytes(docx_bytes)
        out = tmp_dir / "sample.doc"
        soffice = shutil.which("soffice")
        textutil = shutil.which("textutil")
        if soffice:
            subprocess.run(
                [soffice, "--headless", "--nologo", "--nofirststartwizard", "--convert-to", "doc", "--outdir", str(tmp_dir), str(src)],
                check=True,
                capture_output=True,
            )
        elif textutil:
            subprocess.run(
                [textutil, "-convert", "doc", "-output", str(out), str(src)],
                check=True,
                capture_output=True,
            )
        else:
            pytest.skip("当前环境未安装 soffice 或 textutil，跳过二进制 .doc 生成测试")
        raw = out.read_bytes()
        assert raw.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1")
        return raw


@pytest.mark.asyncio
async def test_13_legacy_doc_upload_conversion_and_validation(client: AsyncClient):
    wen = await _login(client, "demo@xingyun.example")
    headers = _auth_header(wen["access_token"])

    # 1. 伪造 .doc 魔数与非法扩展名拦截
    fake_doc = await client.post(
        "/api/v1/contracts/upload",
        headers=headers,
        files={"file": ("evil.doc", b"not-a-valid-doc", "application/msword")},
    )
    assert fake_doc.status_code == 400

    bad_ext = await client.post(
        "/api/v1/contracts/upload",
        headers=headers,
        files={"file": ("notes.txt", b"plain text", "text/plain")},
    )
    assert bad_ext.status_code == 400
    assert ".doc" in bad_ext.json()["detail"]

    created_ids: list[str] = []
    try:
        # 2. 上传真实二进制 OLE2 .doc 合同并定版为 PDF
        doc_bytes = _build_real_legacy_doc_bytes()
        up_doc = await client.post(
            "/api/v1/contracts/upload",
            headers=headers,
            files={"file": ("旧版格式销售合同.doc", doc_bytes, "application/msword")},
            data={"title": "旧版格式销售合同", "sync_convert": "true"},
        )
        assert up_doc.status_code == 201, up_doc.text
        c_doc = up_doc.json()
        created_ids.append(c_doc["id"])
        assert c_doc["status"] == "ready", c_doc.get("error_message")
        assert c_doc["page_count"] >= 1
        pdf_file = next(f for f in c_doc["files"] if f["stage"] == "converted_pdf")
        dl = await client.get(pdf_file["download_url"])
        assert dl.status_code == 200 and dl.content.startswith(b"%PDF")

        # 3. 上传常见 OA/ERP 导出的 RTF 伪 .doc 合同
        rtf_bytes = br"{\rtf1\ansi\deff0 {\fonttbl {\f0 Arial;}} \f0\fs24 Legacy RTF Contract Party A and Party B}"
        up_rtf = await client.post(
            "/api/v1/contracts/upload",
            headers=headers,
            files={"file": ("ERP导出合同.doc", rtf_bytes, "application/msword")},
            data={"title": "ERP导出合同", "sync_convert": "true"},
        )
        assert up_rtf.status_code == 201, up_rtf.text
        c_rtf = up_rtf.json()
        created_ids.append(c_rtf["id"])
        assert c_rtf["status"] == "ready", c_rtf.get("error_message")
        assert c_rtf["page_count"] >= 1

        # 4. 兼容把 OLE2 .doc 手动改后缀为 .docx 的误操作
        up_renamed = await client.post(
            "/api/v1/contracts/upload",
            headers=headers,
            files={"file": ("改后缀旧合同.docx", doc_bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
            data={"title": "改后缀旧合同", "sync_convert": "true"},
        )
        assert up_renamed.status_code == 201, up_renamed.text
        c_ren = up_renamed.json()
        created_ids.append(c_ren["id"])
        assert c_ren["status"] == "ready", c_ren.get("error_message")
        assert c_ren["page_count"] >= 1
    finally:
        for cid in created_ids:
            await client.delete(f"/api/v1/contracts/{cid}", headers=headers)
