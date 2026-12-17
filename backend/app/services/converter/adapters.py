import asyncio
from html import escape
from io import BytesIO
from pathlib import Path
import shutil
import tempfile

from docx import Document
from docx.oxml.ns import qn
from docx.table import Table
from docx.text.paragraph import Paragraph
import httpx
import pymupdf

from app.core.config import get_settings
from app.services.converter.base import DocumentConverter

_LIBREOFFICE_LOCK = asyncio.Lock()


def _safe_word_ext(filename: str) -> str:
    ext = Path(filename).suffix.lower()
    return ext if ext in {".doc", ".docx"} else ".docx"


def _word_mime(ext: str) -> str:
    return (
        "application/msword"
        if ext == ".doc"
        else "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )


class CloudConverterAdapter(DocumentConverter):
    """线上生产首选：云端文档转码 API 适配器（腾讯云 CI / 阿里云 IMM / WPS 文档中台）。"""

    name = "cloud"

    def is_available(self) -> bool:
        s = get_settings()
        return bool(s.CLOUD_CONVERTER_ENDPOINT and s.CLOUD_CONVERTER_API_KEY)

    async def convert_docx_to_pdf(self, docx_bytes: bytes, filename: str = "document.docx") -> bytes:
        s = get_settings()
        ext = _safe_word_ext(filename)
        async with httpx.AsyncClient(timeout=45.0) as client:
            resp = await client.post(
                s.CLOUD_CONVERTER_ENDPOINT,
                headers={"Authorization": f"Bearer {s.CLOUD_CONVERTER_API_KEY}"},
                files={"file": (filename, docx_bytes, _word_mime(ext))},
            )
            resp.raise_for_status()
            return resp.content


class OnlyOfficeConverterAdapter(DocumentConverter):
    """自托管高保真引擎：OnlyOffice Document Server ConvertService 适配器。"""

    name = "onlyoffice"

    def is_available(self) -> bool:
        return bool(get_settings().ONLYOFFICE_URL)

    async def convert_docx_to_pdf(self, docx_bytes: bytes, filename: str = "document.docx") -> bytes:
        raise NotImplementedError("请在生产环境配置可访问的对象存储临时 URL 对接 OnlyOffice ConvertService")


class LibreOfficeConverterAdapter(DocumentConverter):
    """Linux Docker 开源转码引擎：LibreOffice Headless 进程隔离适配器。"""

    name = "libreoffice"

    def _find_soffice(self) -> str | None:
        return shutil.which("soffice") or (
            "/Applications/LibreOffice.app/Contents/MacOS/soffice"
            if Path("/Applications/LibreOffice.app/Contents/MacOS/soffice").exists()
            else None
        )

    def is_available(self) -> bool:
        return self._find_soffice() is not None

    async def convert_docx_to_pdf(self, docx_bytes: bytes, filename: str = "document.docx") -> bytes:
        soffice = self._find_soffice()
        if not soffice:
            raise RuntimeError("LibreOffice (soffice) 不可用")
        ext = _safe_word_ext(filename)
        async with _LIBREOFFICE_LOCK:
            with tempfile.TemporaryDirectory(prefix="hetong_lo_") as tmp:
                tmp_dir = Path(tmp)
                in_path = tmp_dir / f"input{ext}"
                in_path.write_bytes(docx_bytes)
                proc = await asyncio.create_subprocess_exec(
                    soffice,
                    "--headless",
                    "--nologo",
                    "--nofirststartwizard",
                    "--convert-to",
                    "pdf",
                    "--outdir",
                    str(tmp_dir),
                    str(in_path),
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                )
                try:
                    _, stderr = await asyncio.wait_for(proc.communicate(), timeout=35.0)
                except asyncio.TimeoutError as exc:
                    proc.kill()
                    raise RuntimeError("LibreOffice 转 PDF 超时") from exc

                out_pdf = tmp_dir / "input.pdf"
                if proc.returncode != 0 or not out_pdf.exists():
                    raise RuntimeError(f"LibreOffice 转换失败: {stderr.decode(errors='ignore')}")
                return out_pdf.read_bytes()


def _iter_block_items(doc: Document):
    body = doc.element.body
    for child in body.iterchildren():
        if child.tag.endswith("}p"):
            yield Paragraph(child, doc)
        elif child.tag.endswith("}tbl"):
            yield Table(child, doc)


def _render_runs_html(p: Paragraph) -> str:
    parts: list[str] = []
    for run in p.runs:
        txt = escape(run.text or "").replace("\n", "<br/>")
        if not txt:
            continue
        styles: list[str] = []
        if run.bold:
            styles.append("font-weight:700")
        if run.italic:
            styles.append("font-style:italic")
        if run.underline:
            styles.append("text-decoration:underline")
        if run.font and run.font.size:
            styles.append(f"font-size:{run.font.size.pt:.1f}pt")
        if styles:
            parts.append(f'<span style="{";".join(styles)}">{txt}</span>')
        else:
            parts.append(txt)
    return "".join(parts) or "&nbsp;"


def _extract_floating_textboxes(p: Paragraph, doc: Document) -> list[tuple[int, str]]:
    """提取 Word 段落内锚定的 wps/vml 浮动文本框（常见于国内合同双栏签章区），按水平偏移排序。"""
    boxes: list[tuple[int, str]] = []
    # 查找所有 DrawingML anchor / inline 中的 txbxContent
    anchors = p._element.xpath(".//*[local-name()='anchor' or local-name()='inline']")
    seen_txbx: set[int] = set()
    for anc in anchors:
        txbxs = anc.xpath(".//*[local-name()='txbxContent']")
        if not txbxs:
            continue
        pos_x = 0
        pos_nodes = anc.xpath(".//*[local-name()='positionH']/*[local-name()='posOffset']")
        if pos_nodes and pos_nodes[0].text and pos_nodes[0].text.strip().lstrip("-").isdigit():
            pos_x = int(pos_nodes[0].text.strip())
        for tb in txbxs:
            if id(tb) in seen_txbx:
                continue
            seen_txbx.add(id(tb))
            inner_ps = [Paragraph(el, doc) for el in tb.xpath("./*[local-name()='p']")]
            lines = [_render_runs_html(ip) for ip in inner_ps]
            text_html = "".join(f"<p>{ln}</p>" for ln in lines if ln)
            if text_html.replace("<p>&nbsp;</p>", "").strip():
                boxes.append((pos_x, text_html))
    boxes.sort(key=lambda item: item[0])
    return boxes


def _docx_to_clean_html(docx_bytes: bytes) -> str:
    doc = Document(BytesIO(docx_bytes))
    html_blocks: list[str] = []

    for block in _iter_block_items(doc):
        if isinstance(block, Paragraph):
            p_styles: list[str] = []
            align_map = {0: "left", 1: "center", 2: "right", 3: "justify"}
            if block.alignment is not None:
                align = align_map.get(int(block.alignment), "left")
                p_styles.append(f"text-align:{align}")
            pf = block.paragraph_format
            if pf.first_line_indent:
                p_styles.append(f"text-indent:{pf.first_line_indent.pt:.1f}pt")
            if pf.space_before:
                p_styles.append(f"margin-top:{pf.space_before.pt:.1f}pt")
            if pf.space_after:
                p_styles.append(f"margin-bottom:{pf.space_after.pt:.1f}pt")

            # 检测手动分页符
            has_page_break = bool(block._element.xpath(".//w:br[@w:type='page']"))
            if has_page_break:
                html_blocks.append('<div style="page-break-before:always;"></div>')

            content = _render_runs_html(block)
            style_attr = f' style="{";".join(p_styles)}"' if p_styles else ""
            html_blocks.append(f"<p{style_attr}>{content}</p>")

            # 还原浮动文本框（如甲乙方双栏签字栏），防跨页断开
            floating = _extract_floating_textboxes(block, doc)
            if floating:
                cols = "".join(f'<div class="float-box">{box_html}</div>' for _, box_html in floating)
                html_blocks.append(f'<div class="float-row">{cols}</div>')

        elif isinstance(block, Table):
            # 识别两列无边框签章表（保护签字区不跨页断开）
            is_borderless = False
            tbl_pr = block._tbl.tblPr
            if tbl_pr is not None:
                borders = tbl_pr.find(qn("w:tblBorders"))
                if borders is not None:
                    vals = [b.get(qn("w:val")) for b in borders]
                    if vals and all(v in ("none", "nil") for v in vals):
                        is_borderless = True

            cls = "sign-table" if is_borderless else "data-table"
            rows_html: list[str] = []
            for r_idx, row in enumerate(block.rows):
                seen_tcs: set[int] = set()
                cells_html: list[str] = []
                for cell in row.cells:
                    tc_id = id(cell._tc)
                    if tc_id in seen_tcs:
                        continue
                    seen_tcs.add(tc_id)
                    colspan = 1
                    tc_pr = cell._tc.tcPr
                    if tc_pr is not None:
                        gs = tc_pr.find(qn("w:gridSpan"))
                        if gs is not None and gs.get(qn("w:val")):
                            colspan = int(gs.get(qn("w:val")))
                    inner = "<br/>".join(_render_runs_html(cp) for cp in cell.paragraphs)
                    tag = "th" if (r_idx == 0 and not is_borderless) else "td"
                    cs_attr = f' colspan="{colspan}"' if colspan > 1 else ""
                    cells_html.append(f"<{tag}{cs_attr}>{inner}</{tag}>")
                rows_html.append("<tr>" + "".join(cells_html) + "</tr>")
            html_blocks.append(f'<table class="{cls}">' + "".join(rows_html) + "</table>")

    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<style>
  @page {{ size: A4; margin: 20mm 18mm 22mm 18mm; }}
  body {{
    font-family: "Songti SC", "STSong", "SimSun", "Noto Serif CJK SC", serif;
    font-size: 10.5pt;
    line-height: 1.72;
    color: #111111;
    margin: 0;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }}
  p {{ margin: 0 0 4pt 0; white-space: pre-wrap; }}
  table.data-table {{
    width: 100%;
    border-collapse: collapse;
    margin: 8pt 0;
    font-size: 9.5pt;
  }}
  table.data-table th, table.data-table td {{
    border: 0.8pt solid #222;
    padding: 4pt 5pt;
    text-align: center;
    vertical-align: middle;
  }}
  table.data-table th {{ background: #efefef; font-weight: 700; }}
  table.sign-table {{
    width: 100%;
    border-collapse: collapse;
    margin-top: 24pt;
    break-inside: avoid;
    page-break-inside: avoid;
  }}
  table.sign-table td {{
    border: none;
    vertical-align: top;
    width: 50%;
    padding: 4pt 10pt 4pt 0;
    text-align: left;
    line-height: 1.95;
  }}
  .float-row {{
    display: flex;
    gap: 18pt;
    margin-top: 20pt;
    break-inside: avoid;
    page-break-inside: avoid;
  }}
  .float-box {{
    flex: 1;
    line-height: 1.9;
  }}
</style>
</head>
<body>
{"".join(html_blocks)}
</body>
</html>"""


class LocalChromeDocxConverter(DocumentConverter):
    """本地开发兜底引擎：在无 LibreOffice/云 API 时，利用 python-docx + 本地 Chrome Headless + PyMuPDF 页码渲染 A4 PDF。"""

    name = "local_chrome"

    def _find_chrome(self) -> str | None:
        cfg = get_settings().CHROME_BIN
        if cfg and Path(cfg).exists():
            return cfg
        for cand in ("google-chrome", "chromium", "chromium-browser"):
            found = shutil.which(cand)
            if found:
                return found
        mac_chrome = Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
        if mac_chrome.exists():
            return str(mac_chrome)
        return None

    def is_available(self) -> bool:
        return self._find_chrome() is not None

    async def _normalize_to_docx(self, raw_bytes: bytes, filename: str) -> bytes:
        if raw_bytes.startswith(b"PK"):
            return raw_bytes
        textutil = shutil.which("textutil")
        if not textutil:
            raise RuntimeError("当前本地兜底引擎仅支持 .docx，转换 .doc 请安装 LibreOffice 或配置云文档转换 API")
        ext = _safe_word_ext(filename)
        with tempfile.TemporaryDirectory(prefix="hetong_tu_") as tmp:
            tmp_dir = Path(tmp)
            in_path = tmp_dir / f"input{ext}"
            out_path = tmp_dir / "output.docx"
            in_path.write_bytes(raw_bytes)
            proc = await asyncio.create_subprocess_exec(
                textutil,
                "-convert",
                "docx",
                "-output",
                str(out_path),
                str(in_path),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            try:
                _, stderr = await asyncio.wait_for(proc.communicate(), timeout=20.0)
            except asyncio.TimeoutError as exc:
                proc.kill()
                raise RuntimeError("textutil 转换 .doc 超时") from exc
            if proc.returncode != 0 or not out_path.exists():
                raise RuntimeError(f"textutil 转换 .doc 失败: {stderr.decode(errors='ignore')}")
            return out_path.read_bytes()

    async def convert_docx_to_pdf(self, docx_bytes: bytes, filename: str = "document.docx") -> bytes:
        chrome = self._find_chrome()
        if not chrome:
            raise RuntimeError("未找到 Google Chrome，请安装 LibreOffice 或配置云文档转换 API")

        normalized_docx = await self._normalize_to_docx(docx_bytes, filename)
        html_str = _docx_to_clean_html(normalized_docx)
        with tempfile.TemporaryDirectory(prefix="hetong_chrome_") as tmp:
            tmp_dir = Path(tmp)
            html_path = tmp_dir / "contract.html"
            pdf_path = tmp_dir / "contract.pdf"
            html_path.write_text(html_str, encoding="utf-8")

            proc = await asyncio.create_subprocess_exec(
                chrome,
                "--headless=new",
                "--disable-gpu",
                "--no-sandbox",
                "--no-pdf-header-footer",
                f"--print-to-pdf={pdf_path}",
                html_path.as_uri(),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            try:
                _, stderr = await asyncio.wait_for(proc.communicate(), timeout=30.0)
            except asyncio.TimeoutError as exc:
                proc.kill()
                raise RuntimeError("Chrome Headless 渲染 PDF 超时") from exc

            if proc.returncode != 0 or not pdf_path.exists():
                raise RuntimeError(f"Chrome 转换 PDF 失败: {stderr.decode(errors='ignore')}")

            # 使用 PyMuPDF 补回底居中页码（Chrome --no-pdf-header-footer 不含页码）
            raw_pdf = pdf_path.read_bytes()
            doc = pymupdf.open(stream=raw_pdf, filetype="pdf")
            try:
                for idx, page in enumerate(doc):
                    label = str(idx + 1)
                    tw = pymupdf.get_text_length(label, fontname="helv", fontsize=9.5)
                    x = (page.rect.width - tw) / 2.0
                    y = page.rect.height - 28.0
                    page.insert_text((x, y), label, fontname="helv", fontsize=9.5, color=(0.3, 0.3, 0.3))
                return doc.tobytes(garbage=3, deflate=True)
            finally:
                doc.close()
