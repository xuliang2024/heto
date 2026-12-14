from app.core.config import get_settings
from app.services.converter.adapters import (
    CloudConverterAdapter,
    LibreOfficeConverterAdapter,
    LocalChromeDocxConverter,
    OnlyOfficeConverterAdapter,
)
from app.services.converter.base import DocumentConverter


def resolve_converter(preferred: str = "auto") -> DocumentConverter:
    driver = (preferred or get_settings().CONVERTER_DRIVER or "auto").lower()
    mapping: dict[str, DocumentConverter] = {
        "cloud": CloudConverterAdapter(),
        "onlyoffice": OnlyOfficeConverterAdapter(),
        "libreoffice": LibreOfficeConverterAdapter(),
        "local_chrome": LocalChromeDocxConverter(),
    }
    if driver != "auto" and driver in mapping:
        adapter = mapping[driver]
        if adapter.is_available():
            return adapter

    for name in ("cloud", "onlyoffice", "libreoffice", "local_chrome"):
        adapter = mapping[name]
        if adapter.is_available():
            return adapter
    raise RuntimeError("当前环境未找到可用的 Word 转 PDF 转换引擎")


async def convert_docx_to_pdf(docx_bytes: bytes, filename: str = "document.docx", driver: str = "auto") -> tuple[bytes, str]:
    adapter = resolve_converter(driver)
    pdf_bytes = await adapter.convert_docx_to_pdf(docx_bytes, filename=filename)
    return pdf_bytes, adapter.name
