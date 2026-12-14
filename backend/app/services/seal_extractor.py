from io import BytesIO
import math
from pathlib import Path
import random

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

SONGTI_CANDIDATES = [
    "/System/Library/Fonts/Supplemental/Songti.ttc",
    "/System/Library/Fonts/STHeiti Medium.ttc",
    "/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc",
    "/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc",
    "/usr/share/fonts/truetype/noto/NotoSerifCJK-Bold.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
]


def _load_cjk_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path in SONGTI_CANDIDATES:
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size=size, index=0)
            except Exception:
                continue
    return ImageFont.load_default()


def _remove_isolated_pixels(mask: np.ndarray, min_neighbors: int = 2) -> np.ndarray:
    """剔除 3x3 邻域中过于孤立的离散噪点像素，防止杂点撑大外接框或污染透明背景。"""
    if mask.shape[0] < 3 or mask.shape[1] < 3:
        return mask
    m = mask.astype(np.uint8)
    padded = np.pad(m, 1, mode="constant", constant_values=0)
    neighbors = (
        padded[:-2, :-2]
        + padded[:-2, 1:-1]
        + padded[:-2, 2:]
        + padded[1:-1, :-2]
        + padded[1:-1, 2:]
        + padded[2:, :-2]
        + padded[2:, 1:-1]
        + padded[2:, 2:]
    )
    return mask & (neighbors >= min_neighbors)


def _estimate_paper_background(rgb_img: Image.Image) -> np.ndarray:
    """估计平滑纸张背景光照色温，用于在白纸阴影/偏黄条件下还原均匀纯白底。"""
    w, h = rgb_img.size
    small_max = 160
    scale = min(1.0, small_max / max(w, h))
    sw = max(16, int(round(w * scale)))
    sh = max(16, int(round(h * scale)))

    small = rgb_img.resize((sw, sh), Image.Resampling.BILINEAR)
    # 两次最大值滤波跨过文字与五角星区域，并用高斯平滑消除块状边界
    bg_small = (
        small.filter(ImageFilter.MaxFilter(size=15))
        .filter(ImageFilter.MaxFilter(size=11))
        .filter(ImageFilter.GaussianBlur(radius=6))
    )
    bg_full = bg_small.resize((w, h), Image.Resampling.BILINEAR)
    return np.array(bg_full, dtype=np.float32)


def _compute_chroma_and_absorption(rgb_norm: np.ndarray, color_mode: str) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """
    计算白平衡纸面上的双通道物理特征：
    - abs_d: 全分辨率目标色吸收密度（红章看绿/蓝吸收，蓝章看红/绿吸收），保留 JPEG 4:2:0 下无损的精细文字笔画；
    - chroma_px: 逐像素色度优势，用于区分印油与黑字/灰阴影；
    - own_ratio: 像素自身色度相对吸收比例，拦截紧邻印章的中性黑字干扰。
    """
    r, g, b = rgb_norm[:, :, 0], rgb_norm[:, :, 1], rgb_norm[:, :, 2]
    if color_mode == "blue":
        abs_d = np.clip(255.0 - (0.75 * r + 0.25 * g), 0.0, 255.0)
        chroma_px = np.maximum(b - r, 0.0) * 0.72 + np.maximum(b - g, 0.0) * 0.28
        own_ratio = np.maximum(b - r, 0.0) / (abs_d + 12.0)
    else:
        abs_d = np.clip(255.0 - (0.78 * g + 0.22 * b), 0.0, 255.0)
        chroma_px = np.maximum(r - g, 0.0) * 0.75 + np.maximum(r - b, 0.0) * 0.25
        own_ratio = np.maximum(r - g, 0.0) / (abs_d + 12.0)
    return chroma_px, abs_d, own_ratio


def normalize_transparent_seal(img: Image.Image, target_size: int = 1000, keep_aspect: bool = False) -> Image.Image:
    """按有效前景裁切多余透明留白，并精确居中放入高清标准画布，确保旋转与骑缝切片不偏心。"""
    rgba = img.convert("RGBA")
    arr = np.array(rgba)
    alpha = arr[:, :, 3]
    fg_mask = _remove_isolated_pixels(alpha > 20, min_neighbors=2)
    ys, xs = np.where(fg_mask)
    if len(xs) == 0 or len(ys) == 0:
        ys, xs = np.where(alpha > 20)
    if len(xs) == 0 or len(ys) == 0:
        return rgba.resize((target_size, target_size), Image.Resampling.LANCZOS)

    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    cropped = rgba.crop((x0, y0, x1, y1))
    bw, bh = cropped.size
    pad = max(16, int(target_size * 0.03))

    if keep_aspect and abs(bw - bh) / max(bw, bh) > 0.15:
        scale = (target_size - pad * 2) / max(bw, bh)
        nw, nh = max(1, int(round(bw * scale))), max(1, int(round(bh * scale)))
        resized = cropped.resize((nw, nh), Image.Resampling.LANCZOS)
        canvas = Image.new("RGBA", (nw + pad * 2, nh + pad * 2), (0, 0, 0, 0))
        canvas.paste(resized, (pad, pad), resized)
        return canvas

    scale = (target_size - pad * 2) / max(bw, bh)
    nw, nh = max(1, int(round(bw * scale))), max(1, int(round(bh * scale)))
    resized = cropped.resize((nw, nh), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (target_size, target_size), (0, 0, 0, 0))
    canvas.paste(resized, ((target_size - nw) // 2, (target_size - nh) // 2), resized)
    return canvas


def extract_seal_from_image(
    image_bytes: bytes,
    threshold: int = 35,
    gain: float = 1.35,
    color_mode: str = "red",
    force_extract: bool = False,
    enhance: float = 0.65,
) -> bytes:
    """
    高清实体印章智能提取引擎：
    - 若原图本身已是透明底 PNG（存在显著透明像素）且未强制抠图，直接高清裁边居中标准化；
    - 若为白纸实拍/扫描照片：
      1) 局部纸张光照白平衡归一化（消除偏色与光照阴影）；
      2) 定位主体并先在 RGB 空间超分至高清工作分辨率，再做亚像素级边缘重建；
      3) 色度门控 × 全分辨率吸收密度双通道融合，恢复细小汉字笔画并拦截黑字干扰；
      4) 保边微孔修补 + 边缘锐化 + 平滑 S 曲线重塑清晰度；
      5) 前景色彩去白底污染，输出 1000px 级纯正均匀透明 PNG。
    """
    img = Image.open(BytesIO(image_bytes)).convert("RGBA")
    arr = np.array(img, dtype=np.float32)

    transparent_ratio = float(np.mean(arr[:, :, 3] < 20))
    if not force_extract and transparent_ratio > 0.18:
        normalized = normalize_transparent_seal(img, target_size=1000, keep_aspect=True)
        buf = BytesIO()
        normalized.save(buf, format="PNG", optimize=True)
        return buf.getvalue()

    enh = float(np.clip(enhance, 0.0, 1.0))
    target_size = 1000

    # 将半透明像素合成到白纸底上，统一走光学白纸去底管线
    alpha_src = arr[:, :, 3:4] / 255.0
    rgb_on_white = arr[:, :, :3] * alpha_src + 255.0 * (1.0 - alpha_src)
    rgb_img = Image.fromarray(np.clip(rgb_on_white, 0, 255).astype(np.uint8), mode="RGB")

    # 1. 纸张光照归一化
    bg = _estimate_paper_background(rgb_img)
    rgb_norm = np.clip(rgb_on_white / np.maximum(bg, 90.0) * 255.0, 0.0, 255.0)

    # 2. 粗定位印章主体包围盒（抗噪过滤），并提前做高清超分再提取边缘
    c_px0, abs0, _ = _compute_chroma_and_absorption(rgb_norm, color_mode)
    c_th0 = max(8.0, float(threshold) * 0.45)
    coarse_mask = _remove_isolated_pixels(
        (c_px0 > c_th0) & (abs0 > max(18.0, float(threshold) * 0.7)),
        min_neighbors=2,
    )
    ys, xs = np.where(coarse_mask)
    if len(xs) == 0 or len(ys) == 0:
        ys, xs = np.where(c_px0 > 8.0)

    h0, w0 = rgb_norm.shape[:2]
    if len(xs) > 0 and len(ys) > 0:
        bw = int(xs.max() - xs.min() + 1)
        bh = int(ys.max() - ys.min() + 1)
        margin = max(10, int(max(bw, bh) * 0.08))
        x0 = max(0, int(xs.min()) - margin)
        y0 = max(0, int(ys.min()) - margin)
        x1 = min(w0, int(xs.max()) + 1 + margin)
        y1 = min(h0, int(ys.max()) + 1 + margin)
    else:
        x0, y0, x1, y1 = 0, 0, w0, h0

    cropped_norm_img = Image.fromarray(rgb_norm[y0:y1, x0:x1].astype(np.uint8), mode="RGB")
    cw, ch = cropped_norm_img.size
    longest = max(cw, ch)

    if longest < target_size:
        upscale_ratio = target_size / max(longest, 1)
        nw = max(1, int(round(cw * upscale_ratio)))
        nh = max(1, int(round(ch * upscale_ratio)))
        work_img = cropped_norm_img.resize((nw, nh), Image.Resampling.LANCZOS)
        # 轻度高频锐化补偿低分辨率实拍图的模糊边缘
        if enh > 0.05:
            work_img = work_img.filter(ImageFilter.UnsharpMask(radius=1.5, percent=int(55 + 75 * enh), threshold=2))
    elif longest > 1400:
        down_scale = 1400 / longest
        work_img = cropped_norm_img.resize(
            (max(1, int(round(cw * down_scale))), max(1, int(round(ch * down_scale)))),
            Image.Resampling.LANCZOS,
        )
    else:
        work_img = cropped_norm_img

    # 3. 高清空间计算色度门控与全分辨率吸收密度
    work_arr = np.array(work_img, dtype=np.float32)
    chroma_px, abs_d, own_ratio = _compute_chroma_and_absorption(work_arr, color_mode)

    # 局部色度包络：补偿 JPEG 4:2:0 色度子采样导致的细笔画色度衰减，同时用 own_ratio 拦住纯黑字
    c_img = Image.fromarray(np.clip(chroma_px, 0, 255).astype(np.uint8), mode="L")
    chroma_local = np.array(c_img.filter(ImageFilter.GaussianBlur(radius=2.2)), dtype=np.float32)
    chroma_eff = np.maximum(chroma_px, chroma_local * 0.85)

    chroma_low = max(4.0, float(threshold) * 0.28)
    chroma_high = max(chroma_low + 10.0, float(threshold) * 0.72)
    gate_chroma = np.clip((chroma_eff - chroma_low) / (chroma_high - chroma_low), 0.0, 1.0)
    gate_ratio = np.clip((own_ratio - 0.03) / 0.10, 0.0, 1.0)
    gate_direct = np.clip((chroma_px - chroma_low * 1.15) / max(10.0, chroma_high - chroma_low), 0.0, 1.0)
    chroma_gate = np.maximum(gate_direct, gate_chroma * gate_ratio)

    abs_th = max(8.0, float(threshold) * 0.65)
    raw_density = np.clip((abs_d - abs_th) * 2.15 * float(gain), 0.0, 255.0)
    raw_alpha = raw_density * chroma_gate

    # 4. 保边印泥微孔修复（只填补笔画与五角星内部细小纸纹白点，不粘连小汉字）
    alpha_f = raw_alpha
    if enh > 0.05:
        a_img = Image.fromarray(np.clip(raw_alpha, 0, 255).astype(np.uint8), mode="L")
        closed3 = np.array(
            a_img.filter(ImageFilter.MaxFilter(size=3)).filter(ImageFilter.MinFilter(size=3)),
            dtype=np.float32,
        )
        w3 = 0.55 * enh
        repaired = np.maximum(raw_alpha, raw_alpha * (1.0 - w3) + closed3 * w3)
        rep_img = Image.fromarray(np.clip(repaired, 0, 255).astype(np.uint8), mode="L")
        sharpened = rep_img.filter(
            ImageFilter.UnsharpMask(radius=1.2, percent=int(40 + 75 * enh), threshold=3)
        )
        alpha_f = np.array(sharpened, dtype=np.float32)

    # 5. 平滑对比度重塑（保留细笔画与顺滑抗锯齿边缘，压实主体不透明度）
    norm_a = np.clip(alpha_f / 255.0, 0.0, 1.0)
    low = 0.05
    high = max(0.58, 0.94 - 0.30 * enh)
    t = np.clip((norm_a - low) / max(high - low, 1e-4), 0.0, 1.0)
    smooth_t = t * t * (3.0 - 2.0 * t)
    blend = 0.45 * enh
    shaped = (1.0 - blend) * t + blend * smooth_t
    if enh > 0.05:
        shaped = np.power(np.clip(shaped, 0.0, 1.0), 1.0 - 0.22 * enh)

    final_alpha = np.clip(shaped * 255.0, 0.0, 255.0)
    clean_mask = _remove_isolated_pixels(final_alpha >= 14.0, min_neighbors=2)
    final_alpha = np.where(clean_mask, final_alpha, 0.0)

    # 6. 纯净印油前景色彩重构（彻底去除白纸灰粉污染，保留轻微真实印泥深浅层次）
    density = np.clip(final_alpha / 255.0, 0.0, 1.0)
    out = np.zeros((work_arr.shape[0], work_arr.shape[1], 4), dtype=np.uint8)
    if color_mode == "blue":
        out[:, :, 0] = np.clip(38.0 - 16.0 * density, 0, 255).astype(np.uint8)
        out[:, :, 1] = np.clip(92.0 - 24.0 * density, 0, 255).astype(np.uint8)
        out[:, :, 2] = np.clip(212.0 - 22.0 * density, 0, 255).astype(np.uint8)
    else:
        out[:, :, 0] = np.clip(224.0 - 22.0 * density, 0, 255).astype(np.uint8)
        out[:, :, 1] = np.clip(34.0 - 14.0 * density, 0, 255).astype(np.uint8)
        out[:, :, 2] = np.clip(34.0 - 14.0 * density, 0, 255).astype(np.uint8)
    out[:, :, 3] = final_alpha.astype(np.uint8)

    extracted = Image.fromarray(out, mode="RGBA")
    normalized = normalize_transparent_seal(extracted, target_size=target_size, keep_aspect=True)
    buf = BytesIO()
    normalized.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def build_watermarked_preview(transparent_png_bytes: bytes, max_size: int = 300) -> bytes:
    """生成用于前端列表展示的降分辨率 + 半透明防盗斜纹水印预览图。"""
    img = Image.open(BytesIO(transparent_png_bytes)).convert("RGBA")
    img.thumbnail((max_size, max_size), Image.Resampling.LANCZOS)
    w, h = img.size

    overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    # 轻量防盗斜线网格
    step = max(36, w // 6)
    for offset in range(-h, w + h, step):
        draw.line([(offset, 0), (offset - h, h)], fill=(110, 110, 110, 38), width=1)

    font = _load_cjk_font(max(13, w // 18))
    label = "仅预览·防盗用"
    for y in (int(h * 0.28), int(h * 0.72)):
        draw.text((int(w * 0.16), y), label, fill=(80, 80, 80, 82), font=font)

    combined = Image.alpha_composite(img, overlay)
    buf = BytesIO()
    combined.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def generate_demo_seal_png(
    entity_name: str,
    sub_text: str = "合同专用章",
    seal_type: str = "contract",
    size: int = 600,
) -> bytes:
    """使用真实中文字体生成高清晰度透明底国标印章 PNG（用于演示种子与测试）。"""
    red = (202, 26, 26, 238)

    if seal_type == "legal_person":
        img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        draw = ImageDraw.Draw(img)
        pad = int(size * 0.08)
        bw = max(8, int(size * 0.06))
        draw.rectangle([pad, pad, size - pad, size - pad], outline=red, width=bw)
        chars = list((sub_text or entity_name or "法人印")[:4])
        while len(chars) < 4:
            chars.append("印")
        font = _load_cjk_font(int(size * 0.32))
        positions = [
            (size * 0.67, size * 0.32),
            (size * 0.67, size * 0.68),
            (size * 0.33, size * 0.32),
            (size * 0.33, size * 0.68),
        ]
        for ch, (px, py) in zip(chars, positions):
            draw.text((px, py), ch, fill=red, font=font, anchor="mm")
        buf = BytesIO()
        img.save(buf, format="PNG")
        return buf.getvalue()

    if seal_type == "finance":
        w, h = size, int(size * 0.67)
        img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        draw = ImageDraw.Draw(img)
        draw.ellipse([24, 24, w - 24, h - 24], outline=red, width=14)
        draw.ellipse([44, 44, w - 44, h - 44], outline=red, width=4)
        font_sub = _load_cjk_font(int(h * 0.14))
        draw.text((w / 2, h * 0.62), sub_text or "财务专用章", fill=red, font=font_sub, anchor="mm")
        font_top = _load_cjk_font(int(h * 0.115))
        name = entity_name[:16]
        n = max(1, len(name))
        rx, ry = w * 0.36, h * 0.32
        for idx, ch in enumerate(name):
            frac = idx / max(1, n - 1) if n > 1 else 0.5
            ang = math.pi * (1.12 + frac * 0.76)
            cx = w / 2 + math.cos(ang) * rx
            cy = h / 2 + math.sin(ang) * ry
            ch_img = Image.new("RGBA", (90, 90), (0, 0, 0, 0))
            ImageDraw.Draw(ch_img).text((45, 45), ch, fill=red, font=font_top, anchor="mm")
            rot = ch_img.rotate(-(math.degrees(ang) + 90), resample=Image.Resampling.BICUBIC, expand=True)
            img.alpha_composite(rot, (int(cx - rot.width / 2), int(cy - rot.height / 2)))
        buf = BytesIO()
        img.save(buf, format="PNG")
        return buf.getvalue()

    # 圆形公章 / 合同专用章
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    cx = cy = size / 2
    r = size * 0.45
    draw.ellipse([cx - r, cy - r, cx + r, cy + r], outline=red, width=max(10, int(size * 0.026)))

    # 中心五角星
    star_r = r * 0.33
    pts = []
    for i in range(5):
        a1 = math.radians(i * 72 - 90)
        a2 = math.radians(i * 72 + 36 - 90)
        pts.append((cx + math.cos(a1) * star_r, cy + math.sin(a1) * star_r))
        pts.append((cx + math.cos(a2) * star_r * 0.41, cy + math.sin(a2) * star_r * 0.41))
    draw.polygon(pts, fill=red)

    # 弧形公司全称
    name = entity_name
    n = max(1, len(name))
    font_ring = _load_cjk_font(int(size * (0.088 if n <= 13 else 0.076)))
    total_deg = 242.0 if n >= 10 else 190.0
    start_deg = -90.0 - total_deg / 2.0
    ring_r = r * 0.76
    for i, ch in enumerate(name):
        deg = start_deg + (i / max(1, n - 1) * total_deg if n > 1 else total_deg / 2.0)
        rad = math.radians(deg)
        px = cx + math.cos(rad) * ring_r
        py = cy + math.sin(rad) * ring_r
        ch_img = Image.new("RGBA", (110, 110), (0, 0, 0, 0))
        ImageDraw.Draw(ch_img).text((55, 55), ch, fill=red, font=font_ring, anchor="mm")
        rot = ch_img.rotate(-(deg + 90), resample=Image.Resampling.BICUBIC, expand=True)
        img.alpha_composite(rot, (int(px - rot.width / 2), int(py - rot.height / 2)))

    if sub_text:
        font_sub = _load_cjk_font(int(size * 0.076))
        draw.text((cx, cy + r * 0.57), sub_text, fill=red, font=font_sub, anchor="mm")

    # 底部 13 位防伪编码
    font_code = _load_cjk_font(int(size * 0.042))
    draw.text((cx, cy + r * 0.78), "3101200894127", fill=red, font=font_code, anchor="mm")

    buf = BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def generate_demo_paper_photo_png(entity_name: str, sub_text: str = "业务专用章") -> bytes:
    """生成带光照渐变与轻微噪点的模拟白纸实拍实体红章图，供实时演示红章抠图接口。"""
    w, h = 520, 520
    rng = random.Random(42)
    y_grid, x_grid = np.mgrid[0:h, 0:w].astype(np.float32)
    # 模拟偏暖不均匀纸张阴影
    shade = (x_grid / w * 0.55 + y_grid / h * 0.45)
    paper = np.zeros((h, w, 3), dtype=np.uint8)
    paper[:, :, 0] = np.clip(246 - shade * 28, 180, 255).astype(np.uint8)
    paper[:, :, 1] = np.clip(242 - shade * 32, 175, 255).astype(np.uint8)
    paper[:, :, 2] = np.clip(230 - shade * 38, 165, 255).astype(np.uint8)

    noise = np.array([[rng.randint(-5, 5) for _ in range(w)] for _ in range(h)], dtype=np.int16)
    for c in range(3):
        paper[:, :, c] = np.clip(paper[:, :, c].astype(np.int16) + noise, 0, 255).astype(np.uint8)

    base = Image.fromarray(paper, mode="RGB").convert("RGBA")
    seal_png = generate_demo_seal_png(entity_name, sub_text=sub_text, seal_type="contract", size=380)
    seal_img = Image.open(BytesIO(seal_png)).convert("RGBA").rotate(-7.5, resample=Image.Resampling.BICUBIC, expand=True)

    # 模拟真实印泥局部轻微颗粒感
    s_arr = np.array(seal_img)
    mask = (np.random.default_rng(7).random(s_arr.shape[:2]) < 0.08)
    s_arr[:, :, 3] = np.where(mask, (s_arr[:, :, 3] * 0.55).astype(np.uint8), s_arr[:, :, 3])
    seal_img = Image.fromarray(s_arr, mode="RGBA")

    base.alpha_composite(seal_img, ((w - seal_img.width) // 2 + 12, (h - seal_img.height) // 2 - 8))
    buf = BytesIO()
    base.convert("RGB").save(buf, format="JPEG", quality=92)
    return buf.getvalue()
