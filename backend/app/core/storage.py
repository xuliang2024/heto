from pathlib import Path
from uuid import UUID, uuid4

from app.core.config import get_settings


class TenantStorage:
    """按租户前缀强制隔离的文件存储封装（本地落盘，接口与 S3/MinIO 一致）。"""

    def __init__(self, root: str | Path | None = None):
        default_root = Path(__file__).resolve().parents[2] / "storage"
        resolved_root = root or get_settings().STORAGE_ROOT or default_root
        self.root = Path(resolved_root).resolve()
        self.root.mkdir(parents=True, exist_ok=True)

    def _safe_path(self, key: str) -> Path:
        clean = key.lstrip("/")
        if ".." in Path(clean).parts:
            raise ValueError("Path traversal is not allowed")
        full = (self.root / clean).resolve()
        if not str(full).startswith(str(self.root)):
            raise ValueError("Resolved path escapes storage root")
        return full

    def make_key(self, tenant_id: UUID | str, category: str, ext: str = "") -> str:
        safe_ext = ext if not ext or ext.startswith(".") else f".{ext}"
        return f"tenants/{tenant_id}/{category}/{uuid4().hex}{safe_ext}"

    def assert_tenant_key(self, tenant_id: UUID | str, key: str) -> None:
        prefix = f"tenants/{tenant_id}/"
        if not key.startswith(prefix):
            raise PermissionError("Storage key does not belong to current tenant")

    def put_bytes(self, tenant_id: UUID | str, category: str, data: bytes, ext: str = "") -> str:
        key = self.make_key(tenant_id, category, ext)
        path = self._safe_path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return key

    def get_bytes(self, tenant_id: UUID | str, key: str) -> bytes:
        self.assert_tenant_key(tenant_id, key)
        path = self._safe_path(key)
        if not path.exists():
            raise FileNotFoundError(key)
        return path.read_bytes()

    def get_abs_path(self, tenant_id: UUID | str, key: str) -> Path:
        self.assert_tenant_key(tenant_id, key)
        return self._safe_path(key)

    def delete(self, tenant_id: UUID | str, key: str) -> None:
        self.assert_tenant_key(tenant_id, key)
        path = self._safe_path(key)
        if path.exists():
            path.unlink()


def get_storage() -> TenantStorage:
    return TenantStorage()
