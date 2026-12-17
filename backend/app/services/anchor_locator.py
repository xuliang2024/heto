import time
from typing import Any

import pymupdf

from app.services.pdf_stamper import normalize_pdf_pages

SIGN_CONTEXT_KEYWORDS = (
    "公司盖章",
    "盖章",
    "签章",
    "法定代表人",
    "授权代表",
    "委托代表",
    "签字",
    "日期",
    "乙方",
    "甲方",
    "供方",
    "需方",
)


def extract_pdf_metadata_and_anchors(pdf_bytes: bytes) -> dict[str, Any]:
    """抽取 PDF 每页视觉尺寸与归一化文本块坐标（支持带旋转/裁切框/非零 MediaBox 的 PDF）。"""
    raw_doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    try:
        orig_rotations = [int(p.rotation) % 360 for p in raw_doc]
        needs_norm = any(
            orig_rotations[i] != 0
            or p.cropbox != p.mediabox
            or p.mediabox.x0 != 0
            or p.mediabox.y0 != 0
            for i, p in enumerate(raw_doc)
        )
        if needs_norm:
            raw_doc.close()
            doc = normalize_pdf_pages(pdf_bytes, bake_annots=False)
        else:
            doc = raw_doc
    except Exception:
        raw_doc.close()
        raise

    try:
        pages_meta: list[dict[str, Any]] = []
        blocks_by_page: list[list[dict[str, Any]]] = []

        for idx, page in enumerate(doc):
            rect = page.rect  # 已归一化为 rotation=0 的视觉有效矩形
            w = float(rect.width) or 595.28
            h = float(rect.height) or 841.89
            pages_meta.append(
                {
                    "page": idx + 1,
                    "width_pt": round(w, 2),
                    "height_pt": round(h, 2),
                    "rotation": orig_rotations[idx],
                }
            )

            page_blocks: list[dict[str, Any]] = []
            for blk in page.get_text("blocks"):
                x0, y0, x1, y1, text, *_ = blk
                clean = (text or "").strip()
                if not clean:
                    continue
                page_blocks.append(
                    {
                        "x0": round(float(x0) / w, 4),
                        "y0": round(float(y0) / h, 4),
                        "x1": round(float(x1) / w, 4),
                        "y1": round(float(y1) / h, 4),
                        "cx": round(float((x0 + x1) / 2.0) / w, 4),
                        "cy": round(float((y0 + y1) / 2.0) / h, 4),
                        "text": clean,
                    }
                )
            blocks_by_page.append(page_blocks)

        return {
            "page_count": len(doc),
            "page_dimensions": pages_meta,
            "blocks_by_page": blocks_by_page,
        }
    finally:
        doc.close()


def _normalize_company_tokens(entity_name: str) -> list[str]:
    clean = (entity_name or "").strip()
    if not clean:
        return []
    tokens = [clean]
    # 去掉常见括弧与公司后缀生成核心简称
    core = clean
    for suffix in ("有限责任公司", "股份有限公司", "科技有限公司", "有限公司", "（上海）", "(上海)", "（北京）", "(北京)"):
        core = core.replace(suffix, "")
    core = core.strip("（）() ")
    if len(core) >= 2 and core not in tokens:
        tokens.append(core)
    return tokens


def suggest_stamp_position(anchors_data: dict[str, Any], entity_name: str) -> dict[str, Any]:
    """
    轻量确定性规则自动预放引擎（0 AI 费用、毫秒级、不外发数据）：
    1. 从最后一页倒序扫描（最多回看末 3 页，末页加分最高）；
    2. 优先匹配包含本公司主体名称且同栏附近出现签章关键词（盖章/签章/法定代表人/日期）的区块；
    3. 避免误命中第 1 页顶部的合同抬头信息；
    4. 若未匹配到公司名，退化匹配末页的“公司盖章/法定代表人”锚点。
    """
    t0 = time.perf_counter()
    blocks_by_page: list[list[dict[str, Any]]] = anchors_data.get("blocks_by_page") or []
    total_pages = len(blocks_by_page)
    if total_pages == 0:
        return {
            "matched": False,
            "page": 1,
            "cx_ratio": 0.68,
            "cy_ratio": 0.72,
            "angle_deg": -7.0,
            "matched_text": "",
            "reason": "未检测到文本层（可能为纯图片扫描件），请手动拖拽调整位置",
            "elapsed_ms": round((time.perf_counter() - t0) * 1000, 2),
        }

    company_tokens = _normalize_company_tokens(entity_name)
    start_idx = max(0, total_pages - 3)
    best: dict[str, Any] | None = None

    for p_idx in range(total_pages - 1, start_idx - 1, -1):
        page_num = p_idx + 1
        blocks = blocks_by_page[p_idx]
        if not blocks:
            continue

        # 末页加权，第 1 页若多页则降权（避免盖到合同首页抬头）
        page_bonus = 35.0 if page_num == total_pages else (12.0 if page_num == total_pages - 1 else 0.0)
        if total_pages > 1 and page_num == 1:
            page_bonus -= 40.0

        for blk in blocks:
            text = blk["text"]
            score = page_bonus
            matched_company = False
            matched_sign_kw = False

            if company_tokens:
                if company_tokens[0] in text:
                    score += 65.0
                    matched_company = True
                elif len(company_tokens) > 1 and company_tokens[1] in text:
                    score += 45.0
                    matched_company = True

            # 检查自身及周边同栏文本块是否包含签章关键词
            nearby_sign_blocks: list[dict[str, Any]] = []
            for kw in SIGN_CONTEXT_KEYWORDS:
                if kw in text:
                    score += 22.0 if kw in ("公司盖章", "盖章", "签章", "法定代表人") else 8.0
                    matched_sign_kw = True

            for other in blocks:
                if other is blk:
                    continue
                same_col = abs(other["cx"] - blk["cx"]) < 0.24
                near_vert = -0.04 <= (other["y0"] - blk["y0"]) <= 0.22
                if same_col and near_vert:
                    if any(k in other["text"] for k in ("公司盖章", "盖章", "签章", "法定代表人", "日期")):
                        nearby_sign_blocks.append(other)
                        score += 18.0
                        matched_sign_kw = True

            if not matched_company and not matched_sign_kw:
                continue

            # 精准计算推荐圆心：若同栏下方有“盖章/法定代表人”块，则取主体名与盖章行之间的视觉中心
            target_cx = blk["cx"]
            target_cy = blk["cy"]
            if matched_company and nearby_sign_blocks:
                sign_y = max(b["cy"] for b in nearby_sign_blocks)
                target_cy = min(0.92, (blk["y0"] + sign_y) / 2.0 + 0.015)
                target_cx = (blk["x0"] + min(blk["x1"], blk["x0"] + 0.32)) / 2.0
            elif matched_company:
                target_cy = min(0.92, blk["cy"] + 0.035)
                target_cx = (blk["x0"] + min(blk["x1"], blk["x0"] + 0.30)) / 2.0

            target_cx = max(0.12, min(0.88, round(target_cx, 4)))
            target_cy = max(0.08, min(0.92, round(target_cy, 4)))

            cand = {
                "score": score,
                "matched": True,
                "page": page_num,
                "cx_ratio": target_cx,
                "cy_ratio": target_cy,
                "angle_deg": -8.0 if target_cx >= 0.5 else 6.0,
                "matched_text": text.replace("\n", " ")[:60],
                "reason": (
                    f"末页倒序规则命中「{entity_name}」及签章上下文"
                    if matched_company and matched_sign_kw
                    else (f"命中公司主体「{entity_name}」" if matched_company else "命中末页签章锚点关键词")
                ),
            }
            if best is None or cand["score"] > best["score"]:
                best = cand

    elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
    if best and best["score"] >= 35.0:
        best.pop("score", None)
        best["elapsed_ms"] = elapsed_ms
        return best

    return {
        "matched": False,
        "page": total_pages,
        "cx_ratio": 0.68,
        "cy_ratio": 0.72,
        "angle_deg": -7.0,
        "matched_text": "",
        "reason": "未找到明确签章关键词（如纯扫描件），已默认定位至末页右下方供微调",
        "elapsed_ms": elapsed_ms,
    }
