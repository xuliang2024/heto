from abc import ABC, abstractmethod


class DocumentConverter(ABC):
    name: str = "base"

    @abstractmethod
    def is_available(self) -> bool:
        raise NotImplementedError

    @abstractmethod
    async def convert_docx_to_pdf(self, docx_bytes: bytes, filename: str = "document.docx") -> bytes:
        raise NotImplementedError
