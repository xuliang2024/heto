from dataclasses import dataclass
from io import BytesIO
import re

from PIL import Image
import pymupdf

MM_TO_PT = 72.0 / 25.4


@dataclass
class SealImageInput:
    seal_id: str
    png_bytes: bytes
    width_mm: float
    height_mm: float


@dataclass
class StampInstruction:
    seal: SealImageInput
    page: int  # 1-based
    cx_ratio: float
    cy_ratio: float
    angle_deg: float = 0.0


@dataclass
class SeamInstruction:
    enabled: bool = False
    seal: SealImageInput | None = None
    side: str = "right"  # right | left
    y_ratio: float = 0.5
    bleed_mm: float = 0.5
    skip_first_page: bool = False
    group_size: int = 12


def _prepare_rotated_seal(png_bytes: bytes, angle_deg: float) -> tuple[bytes, float, float]:
    """
    在透明画布上平滑旋转印章（围绕正中心），返回 (rotated_png_bytes, scale_w, scale_h)，
    其中 scale_w/scale_h 表示旋转扩展后画布相对原印章尺寸的倍率，保证旋转后印章物理直径不缩小！
    """
    img = Image.open(BytesIO(png_bytes)).convert("RGBA")
    orig_w, orig_h = img.size
    if abs(angle_deg) < 0.05:
        buf = BytesIO()
        img.save(buf, format="PNG")
        return buf.getvalue(), 1.0, 1.0

    # PIL rotate 正数为逆时针，与 CSS rotate 正数顺时针方向相反，故取负号统一前后端视觉旋转方向
    rotated = img.rotate(-angle_deg, resample=Image.Resampling.BICUBIC, expand=True)
    buf = BytesIO()
    rotated.save(buf, format="PNG")
    return buf.getvalue(), rotated.width / orig_w, rotated.height / orig_h


def _slice_seam_seal(png_bytes: bytes, slice_count: int) -> list[bytes]:
    """将完整高清透明印章沿水平宽度严格等分为 slice_count 条竖片。"""
    img = Image.open(BytesIO(png_bytes)).convert("RGBA")
    w, h = img.size
    slices: list[bytes] = []
    for idx in range(slice_count):
        x0 = int(round(idx * w / slice_count))
        x1 = int(round((idx + 1) * w / slice_count))
        if x1 <= x0:
            x1 = min(w, x0 + 1)
        part = img.crop((x0, 0, x1, h))
        buf = BytesIO()
        part.save(buf, format="PNG")
        slices.append(buf.getvalue())
    return slices


def _inject_multiply_blend_mode(doc: pymupdf.Document, page: pymupdf.Page, inserted_content_xrefs: list[int]) -> None:
    """
    为本次盖章新增的内容流注入 PDF 1.4 标准 ExtGState (/BM /Multiply)，
    确保红色印油与正文黑字执行正片叠底混合，黑字纯黑锐利不被发红遮挡。
    """
    if not inserted_content_xrefs:
        return

    gs_xref = doc.get_new_xref()
    doc.update_object(gs_xref, "<< /Type /ExtGState /BM /Multiply /ca 0.94 /CA 0.94 >>")

    # 挂载到页面 Resources/ExtGState 字典中
    page_xref = page.xref
    res_obj = doc.xref_get_key(page_xref, "Resources")
    if res_obj[0] == "xref":
        res_xref = int(res_obj[1].split()[0])
        doc.xref_set_key(res_xref, "ExtGState/GSSealMul", f"{gs_xref} 0 R")
    else:
        doc.xref_set_key(page_xref, "Resources/ExtGState/GSSealMul", f"{gs_xref} 0 R")

    for cxref in inserted_content_xrefs:
        raw = doc.xref_stream(cxref)
        if not raw:
            continue
        wrapped = b"q\n/GSSealMul gs\n" + raw + b"\nQ\n"
        doc.update_stream(cxref, wrapped)


def normalize_pdf_pages(pdf_bytes: bytes, *, bake_annots: bool = True) -> pymupdf.Document:
    """
    若源 PDF 存在带 /Rotate (90/180/270)、非零 MediaBox 原点或 CropBox != MediaBox 的页面，
    先烘焙批注/表单（可选），再按视觉尺寸与原始旋转角度规范化为 rotation=0 的标准零原点坐标系，
    彻底消除旋转页与 CropBox 偏移引起的方向错乱、页面裁切与落章飘移问题。
    """
    src = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    needs_norm = any(
        (int(page.rotation) % 360) != 0
        or page.cropbox != page.mediabox
        or page.mediabox.x0 != 0
        or page.mediabox.y0 != 0
        for page in src
    )
    if not needs_norm:
        return src

    if bake_annots and hasattr(src, "bake"):
        if any(page.first_annot is not None or page.first_widget is not None for page in src):
            src.bake(annots=True, widgets=True)

    out = pymupdf.open()
    try:
        for idx, page in enumerate(src):
            orig_rot = int(page.rotation) % 360
            vis_rect = page.rect
            if orig_rot:
                # 先将源页旋转归零，使 show_pdf_page 取到准确的未旋转 CropBox 坐标与完整矩阵，
                # 再以 rotate=-orig_rot（PDF 逆时针 -orig_rot == 视觉顺时针 orig_rot）无损还原视觉方向。
                page.set_rotation(0)
            new_page = out.new_page(width=vis_rect.width, height=vis_rect.height)
            new_page.show_pdf_page(new_page.rect, src, idx, rotate=-orig_rot)
    except Exception:
        out.close()
        raise
    finally:
        src.close()
    return out


def _flatten_pdf_to_images(doc: pymupdf.Document, dpi: int = 220) -> bytes:
    """防篡改栅格化输出：将每页以高 DPI 渲染为不可编辑像素 PDF，彻底杜绝抠章与修改正文。"""
    flat = pymupdf.open()
    try:
        zoom = dpi / 72.0
        matrix = pymupdf.Matrix(zoom, zoom)
        for page in doc:
            rect = page.rect
            pix = page.get_pixmap(matrix=matrix, alpha=False)
            img_bytes = pix.tobytes("jpeg", jpg_quality=92)
            new_page = flat.new_page(width=rect.width, height=rect.height)
            new_page.insert_image(new_page.rect, stream=img_bytes)
        flat.set_metadata(
            {
                "producer": "HetongSaaS PyMuPDF Flattened Engine",
                "subject": "Stamped & Tamper-Resistant Contract PDF",
            }
        )
        return flat.tobytes(garbage=3, deflate=True)
    finally:
        flat.close()


def apply_stamps_to_pdf(
    pdf_bytes: bytes,
    stamps: list[StampInstruction],
    seam: SeamInstruction | None = None,
    output_mode: str = "flattened_image",
    dpi: int = 220,
) -> tuple[bytes, dict]:
    """
    工业级 PDF 落章与骑缝章合成引擎：
    - 物理毫米严格换算 pt
    - 旋转页视觉坐标系自动归一化
    - /BM /Multiply 正片叠底
    - 常规与超长文档分组骑缝切片
    - 支持 vector_overlay（保留文字层）与 flattened_image（防篡改防抠章）双模式
    """
    doc = normalize_pdf_pages(pdf_bytes, bake_annots=True)
    try:
        total_pages = len(doc)
        if total_pages == 0:
            raise ValueError("PDF 文档页数为 0，无法盖章")

        page_new_contents: dict[int, list[int]] = {i: [] for i in range(total_pages)}
        wrapped_pages: set[int] = set()

        def _ensure_wrapped(page_idx: int, page: pymupdf.Page) -> None:
            if page_idx not in wrapped_pages:
                # 先确保原页面内容流图形状态平衡，防止 insert_image 自动补插的 q/Q 包装流混入印章内容流
                page.wrap_contents()
                wrapped_pages.add(page_idx)

        # 1. 施加正章
        for inst in stamps:
            if inst.page < 1 or inst.page > total_pages:
                raise ValueError(f"盖章页码 {inst.page} 超出文档范围（1..{total_pages}）")
            page_idx = inst.page - 1
            page = doc[page_idx]
            _ensure_wrapped(page_idx, page)
            before_xrefs = set(page.get_contents())

            rot_png, sw_scale, sh_scale = _prepare_rotated_seal(inst.seal.png_bytes, inst.angle_deg)
            seal_w_pt = inst.seal.width_mm * MM_TO_PT * sw_scale
            seal_h_pt = inst.seal.height_mm * MM_TO_PT * sh_scale

            cx_pt = inst.cx_ratio * page.rect.width
            cy_pt = inst.cy_ratio * page.rect.height
            rect = pymupdf.Rect(
                cx_pt - seal_w_pt / 2.0,
                cy_pt - seal_h_pt / 2.0,
                cx_pt + seal_w_pt / 2.0,
                cy_pt + seal_h_pt / 2.0,
            )
            page.insert_image(rect, stream=rot_png, overlay=True, keep_proportion=False)

            after_xrefs = page.get_contents()
            added = [x for x in after_xrefs if x not in before_xrefs]
            page_new_contents[page_idx].extend(added)

        # 2. 施加多页骑缝章（支持超长文档自动分组循环）
        seam_meta = {"enabled": False, "groups": 0, "sliced_pages": 0}
        if seam and seam.enabled and seam.seal:
            target_indices = [i for i in range(total_pages) if not (seam.skip_first_page and i == 0)]
            if len(target_indices) >= 2:
                full_w_pt = seam.seal.width_mm * MM_TO_PT
                full_h_pt = seam.seal.height_mm * MM_TO_PT
                bleed_pt = seam.bleed_mm * MM_TO_PT

                # <= 20 页直接整本均分；> 20 页按 group_size 分组循环，防止切片过窄
                if len(target_indices) <= 20:
                    groups = [target_indices]
                else:
                    gsize = max(2, min(20, seam.group_size))
                    groups = [target_indices[i : i + gsize] for i in range(0, len(target_indices), gsize)]

                seam_meta = {"enabled": True, "groups": len(groups), "sliced_pages": len(target_indices)}

                for grp in groups:
                    if len(grp) == 1:
                        # 尾组只剩 1 页时取完整切片贴边
                        slices = _slice_seam_seal(seam.seal.png_bytes, 2)[:1]
                        slice_w_pt = full_w_pt / 2.0
                    else:
                        slices = _slice_seam_seal(seam.seal.png_bytes, len(grp))
                        slice_w_pt = full_w_pt / len(grp)

                    for page_idx, slice_png in zip(grp, slices):
                        page = doc[page_idx]
                        _ensure_wrapped(page_idx, page)
                        before_xrefs = set(page.get_contents())
                        cy_pt = seam.y_ratio * page.rect.height
                        y0 = cy_pt - full_h_pt / 2.0
                        y1 = cy_pt + full_h_pt / 2.0
                        if seam.side == "left":
                            x0 = -bleed_pt
                            x1 = slice_w_pt - bleed_pt
                        else:
                            x0 = page.rect.width - slice_w_pt + bleed_pt
                            x1 = page.rect.width + bleed_pt

                        page.insert_image(
                            pymupdf.Rect(x0, y0, x1, y1),
                            stream=slice_png,
                            overlay=True,
                            keep_proportion=False,
                        )
                        after_xrefs = page.get_contents()
                        added = [x for x in after_xrefs if x not in before_xrefs]
                        page_new_contents[page_idx].extend(added)

        # 3. 为所有新增印章图层注入 /BM /Multiply 正片叠底
        for page_idx, cxrefs in page_new_contents.items():
            if cxrefs:
                _inject_multiply_blend_mode(doc, doc[page_idx], cxrefs)

        # 4. 按安全模式导出
        if output_mode == "flattened_image":
            out_bytes = _flatten_pdf_to_images(doc, dpi=dpi)
        else:
            doc.set_metadata({"producer": "HetongSaaS PyMuPDF Vector Overlay Engine"})
            out_bytes = doc.tobytes(garbage=3, deflate=True)

        return out_bytes, {
            "page_count": total_pages,
            "stamps_count": len(stamps),
            "seam": seam_meta,
            "output_mode": output_mode,
        }
    finally:
        doc.close()


def has_multiply_blend_mode(pdf_bytes: bytes) -> bool:
    """校验 PDF 内部是否包含标准正片叠底混合状态 /BM /Multiply（供验收测试使用）。"""
    return bool(re.search(rb"/BM\s*/Multiply", pdf_bytes))
