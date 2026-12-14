from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1 import auth, contracts, enterprise, seals, stamping
from app.core.config import get_settings
from app.core.init_db import init_database_and_rls
from app.core.seed import seed_demo_data
from app.services.converter.factory import resolve_converter

settings = get_settings()


@asynccontextmanager
async def lifespan(_: FastAPI):
    await init_database_and_rls()
    if settings.ENV.lower() != "production":
        await seed_demo_data()
    yield


APP_VERSION = "1.0.0"

app = FastAPI(
    title=settings.APP_NAME,
    version=APP_VERSION,
    description="多租户 SaaS 合同与电子章管理系统（PostgreSQL RLS 隔离 + PyMuPDF 盖章与骑缝章引擎）",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition", "X-Content-SHA256"],
)

app.include_router(auth.router, prefix="/api/v1")
app.include_router(enterprise.router, prefix="/api/v1")
app.include_router(seals.router, prefix="/api/v1")
app.include_router(contracts.router, prefix="/api/v1")
app.include_router(stamping.router, prefix="/api/v1")


@app.get("/health")
async def health():
    converter_name = "unavailable"
    try:
        converter_name = resolve_converter().name
    except Exception:
        pass
    return {
        "status": "ok",
        "app": settings.APP_NAME,
        "version": app.version,
        "converter_driver": converter_name,
    }
