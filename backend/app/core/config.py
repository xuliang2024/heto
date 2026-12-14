from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


_BACKEND_DIR = Path(__file__).resolve().parents[2]
_ROOT_DIR = _BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(str(_ROOT_DIR / ".env"), str(_BACKEND_DIR / ".env")),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_NAME: str = "印契云 SaaS"
    ENV: str = "development"
    ADMIN_DATABASE_URL: str = "postgresql+asyncpg://postgres:postgres@localhost:5432/hetong_saas"
    DATABASE_URL: str = "postgresql+asyncpg://hetong_app:hetong_app_secret@localhost:5432/hetong_saas"
    REDIS_URL: str = "redis://localhost:6379/0"

    JWT_SECRET_KEY: str = "dev-change-this-jwt-secret-in-production-32bytes"
    JWT_EXPIRE_MINUTES: int = 720
    MASTER_KEK_SECRET: str = "dev-change-this-master-kek-secret-in-production"
    DOWNLOAD_SIGN_SECRET: str = "dev-download-sign-secret"
    DOWNLOAD_URL_TTL_SECONDS: int = 300

    STORAGE_ROOT: str = str(_BACKEND_DIR / "storage")
    CONVERTER_DRIVER: str = "auto"
    CLOUD_CONVERTER_ENDPOINT: str = ""
    CLOUD_CONVERTER_API_KEY: str = ""
    ONLYOFFICE_URL: str = ""
    CHROME_BIN: str = ""
    CORS_ORIGINS: str = "http://localhost:5173,http://127.0.0.1:5173"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
