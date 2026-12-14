#!/usr/bin/env python3
"""Verify the local Heto (印契云) development environment.

Checks `.env`, PostgreSQL connectivity (both admin and non-superuser RLS role),
core Python dependencies, available DOCX -> PDF converter drivers, and the
frontend Node.js toolchain.
"""

from __future__ import annotations

import asyncio
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = ROOT / "backend"


def ensure_venv() -> None:
    """Re-exec inside the project virtualenv when present."""
    for venv_dir in (BACKEND_DIR / ".venv", ROOT / ".venv"):
        venv_python = venv_dir / "bin" / "python"
        if not venv_python.exists():
            continue
        if Path(sys.prefix).resolve() == venv_dir.resolve():
            return
        try:
            os.execv(str(venv_python), [str(venv_python), str(Path(__file__).resolve()), *sys.argv[1:]])
        except OSError as exc:
            print(f"[WARN] could not re-exec into {venv_python}: {exc}", file=sys.stderr)
        return


def load_env(path: Path) -> None:
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def check(name: str, ok: bool, detail: str) -> bool:
    mark = "OK" if ok else "MISSING"
    print(f"[{mark}] {name}: {detail}")
    return ok


def warn(name: str, detail: str) -> None:
    print(f"[WARN] {name}: {detail}")


async def check_postgres(label: str, raw_url: str, verify_rls_role: bool = False) -> tuple[bool, str]:
    try:
        import asyncpg
    except ImportError:
        return False, f"asyncpg not installed in {sys.executable}"

    dsn = raw_url.replace("postgresql+asyncpg://", "postgresql://", 1)
    try:
        conn = await asyncpg.connect(dsn, timeout=5)
        try:
            version = await conn.fetchval("SHOW server_version")
            if verify_rls_role:
                row = await conn.fetchrow(
                    "SELECT current_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user"
                )
                if row and (row["rolsuper"] or row["rolbypassrls"]):
                    return False, f"role '{row['current_user']}' bypasses RLS (use NOSUPERUSER NOBYPASSRLS)"
                return True, f"{version} (role={row['current_user']}, RLS enforced)"
            return True, str(version)
        finally:
            await conn.close()
    except Exception as exc:
        return False, str(exc)


def detect_converters() -> list[str]:
    found: list[str] = []
    if os.environ.get("CLOUD_CONVERTER_ENDPOINT"):
        found.append("cloud")
    if os.environ.get("ONLYOFFICE_URL"):
        found.append("onlyoffice")
    if shutil.which("soffice") or shutil.which("libreoffice"):
        found.append("libreoffice")
    chrome_candidates = [
        os.environ.get("CHROME_BIN", ""),
        shutil.which("google-chrome") or "",
        shutil.which("chromium") or "",
        shutil.which("chromium-browser") or "",
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ]
    if any(p and Path(p).exists() for p in chrome_candidates):
        found.append("local_chrome")
    return found


def main() -> int:
    ensure_venv()
    # backend/.env takes precedence over root .env (matches pydantic-settings)
    load_env(BACKEND_DIR / ".env")
    load_env(ROOT / ".env")

    failures = 0
    env_found = (ROOT / ".env").exists() or (BACKEND_DIR / ".env").exists()
    if env_found:
        check(".env", True, "found")
    else:
        warn(".env", "not found, falling back to default local settings (run: cp .env.example .env)")

    admin_url = os.environ.get(
        "ADMIN_DATABASE_URL",
        "postgresql+asyncpg://postgres:postgres@localhost:5432/hetong_saas",
    )
    app_url = os.environ.get(
        "DATABASE_URL",
        "postgresql+asyncpg://hetong_app:hetong_app_secret@localhost:5432/hetong_saas",
    )

    for pkg in ("fastapi", "sqlalchemy", "asyncpg", "pymupdf", "cryptography", "docx"):
        try:
            __import__(pkg)
            check(f"python:{pkg}", True, "installed")
        except ImportError:
            failures += not check(f"python:{pkg}", False, f"missing in {sys.executable}")

    ok_admin, detail_admin = asyncio.run(check_postgres("PostgreSQL (admin)", admin_url, verify_rls_role=False))
    failures += not check("PostgreSQL (admin)", ok_admin, detail_admin)

    ok_app, detail_app = asyncio.run(check_postgres("PostgreSQL (app/RLS)", app_url, verify_rls_role=True))
    failures += not check("PostgreSQL (app/RLS)", ok_app, detail_app)

    converters = detect_converters()
    failures += not check(
        "DOCX->PDF converter",
        bool(converters),
        ", ".join(converters) if converters else "none found (install LibreOffice or Chrome, or configure cloud/OnlyOffice)",
    )

    node = shutil.which("node")
    if node:
        proc = subprocess.run([node, "-v"], capture_output=True, text=True)
        check("Node.js", proc.returncode == 0, (proc.stdout or "").strip() or node)
    else:
        warn("Node.js", "not found (required for frontend development)")

    print("RESULT", "PASS" if failures == 0 else f"FAIL ({failures})")
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
