from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import os
from typing import Any
from uuid import UUID

import bcrypt
import jwt
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from app.core.config import get_settings

ENVELOPE_MAGIC = b"HTENC1"


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))


def create_access_token(user_id: UUID, tenant_id: UUID, role: str) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "tid": str(tenant_id),
        "role": role,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=settings.JWT_EXPIRE_MINUTES)).timestamp()),
    }
    return jwt.encode(payload, settings.JWT_SECRET_KEY, algorithm="HS256")


def decode_access_token(token: str) -> dict[str, Any]:
    settings = get_settings()
    return jwt.decode(token, settings.JWT_SECRET_KEY, algorithms=["HS256"])


def _derive_tenant_dek(tenant_id: UUID | str) -> bytes:
    """基于主密钥 KEK + tenant_id 通过 HKDF 派生每租户独立的 256-bit DEK。"""
    settings = get_settings()
    hkdf = HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=f"hetong-tenant-dek:{tenant_id}".encode("utf-8"),
        info=b"seal-envelope-aes256gcm",
    )
    return hkdf.derive(settings.MASTER_KEK_SECRET.encode("utf-8"))


def encrypt_tenant_blob(tenant_id: UUID | str, plaintext: bytes) -> bytes:
    """AES-256-GCM 租户隔离加密，返回 MAGIC + 12B nonce + ciphertext(含tag)。"""
    dek = _derive_tenant_dek(tenant_id)
    nonce = os.urandom(12)
    aad = f"tenant:{tenant_id}".encode("utf-8")
    ct = AESGCM(dek).encrypt(nonce, plaintext, aad)
    return ENVELOPE_MAGIC + nonce + ct


def decrypt_tenant_blob(tenant_id: UUID | str, blob: bytes) -> bytes:
    """解密租户加密资产；若租户不匹配或数据被篡改将抛出 InvalidTag。"""
    if not blob.startswith(ENVELOPE_MAGIC) or len(blob) <= len(ENVELOPE_MAGIC) + 12:
        raise ValueError("Invalid encrypted blob format")
    dek = _derive_tenant_dek(tenant_id)
    nonce = blob[len(ENVELOPE_MAGIC) : len(ENVELOPE_MAGIC) + 12]
    ct = blob[len(ENVELOPE_MAGIC) + 12 :]
    aad = f"tenant:{tenant_id}".encode("utf-8")
    return AESGCM(dek).decrypt(nonce, ct, aad)


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sign_download_token(tenant_id: UUID | str, file_id: UUID | str, ttl_seconds: int | None = None) -> tuple[str, int]:
    """生成短期防篡改文件下载签名，绑定 tenant_id + file_id + 过期时间。"""
    settings = get_settings()
    ttl = ttl_seconds or settings.DOWNLOAD_URL_TTL_SECONDS
    exp = int((datetime.now(timezone.utc) + timedelta(seconds=ttl)).timestamp())
    msg = f"{tenant_id}:{file_id}:{exp}".encode("utf-8")
    sig = hmac.new(settings.DOWNLOAD_SIGN_SECRET.encode("utf-8"), msg, hashlib.sha256).hexdigest()
    return f"{exp}.{sig}", exp


def verify_download_token(tenant_id: UUID | str, file_id: UUID | str, token: str) -> bool:
    settings = get_settings()
    try:
        exp_str, sig = token.split(".", 1)
        if not exp_str.isdigit() or exp_str.startswith("0"):
            return False
        exp = int(exp_str)
    except ValueError:
        return False
    if exp < int(datetime.now(timezone.utc).timestamp()):
        return False
    msg = f"{tenant_id}:{file_id}:{exp}".encode("utf-8")
    expected = hmac.new(settings.DOWNLOAD_SIGN_SECRET.encode("utf-8"), msg, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, sig)
