"""Application configuration loaded from environment variables."""

from functools import lru_cache
import json
from pathlib import Path
from typing import Annotated, Any

from pydantic import AliasChoices, Field, SecretStr, field_validator
from pydantic_settings import (
    BaseSettings,
    NoDecode,
    PydanticBaseSettingsSource,
    SettingsConfigDict,
)

# Resolve backend/.env regardless of the working directory uvicorn is launched from
BACKEND_DIR = Path(__file__).resolve().parents[2]
DEFAULT_ENV_FILE = BACKEND_DIR / ".env"

_PLACEHOLDER_MARKERS = (
    "your-project-ref",
    "your-supabase-",
    "your-gemini-",
    "changeme",
    "replace-me",
)


def _is_real_value(value: str | None) -> bool:
    """Return True if a config value is non-empty and not an example placeholder."""
    if not value:
        return False
    cleaned = value.strip()
    if not cleaned:
        return False
    lowered = cleaned.lower()
    return not any(marker in lowered for marker in _PLACEHOLDER_MARKERS)


class Settings(BaseSettings):
    """Typed runtime settings for FarmRescue AI backend."""

    model_config = SettingsConfigDict(
        env_file=str(DEFAULT_ENV_FILE),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    app_name: str = "FarmRescue AI Backend"
    app_version: str = "1.0.0"
    environment: str = "development"
    debug: bool = False
    host: str = "0.0.0.0"
    port: int = 8000
    api_prefix: str = "/api"

    # CORS configuration for Next.js frontend
    frontend_url: str = "http://localhost:3000"
    cors_origins: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: [
            "http://localhost:3000",
            "http://127.0.0.1:3000",
        ]
    )
    # Reverse proxy CIDRs permitted to supply X-Forwarded-For for rate limiting
    trusted_proxy_cidrs: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: [
            "127.0.0.1/32",
            "::1/128",
        ]
    )

    # Supabase configuration (stored as SecretStr for keys so they never leak in logs/repr)
    supabase_url: str | None = None
    supabase_anon_key: SecretStr | None = None
    supabase_service_role_key: SecretStr | None = None

    # Optional Gemini API configuration
    gemini_api_key: SecretStr | None = Field(
        default=None,
        validation_alias=AliasChoices("GEMINI_API_KEY", "GOOGLE_API_KEY"),
    )
    gemini_model: str = "gemini-4-hydrogen"
    gemini_max_concurrency: int = 8

    # Security, rate limiting, and scalability tuning
    max_request_body_bytes: int = 1_048_576
    rate_limit_enabled: bool = True
    rate_limit_default_per_minute: int = 120
    rate_limit_write_per_minute: int = 40
    rate_limit_ai_per_minute: int = 20
    rate_limit_matching_per_minute: int = 45
    public_cache_ttl_seconds: float = 5.0
    anyio_thread_pool_tokens: int = 120

    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls: type[BaseSettings],
        init_settings: PydanticBaseSettingsSource,
        env_settings: PydanticBaseSettingsSource,
        dotenv_settings: PydanticBaseSettingsSource,
        file_secret_settings: PydanticBaseSettingsSource,
    ) -> tuple[PydanticBaseSettingsSource, ...]:
        """Ignore empty OS env strings so blank shell vars never shadow backend/.env."""

        class _NonEmptyEnvSource(PydanticBaseSettingsSource):
            def __init__(self, inner: PydanticBaseSettingsSource) -> None:
                super().__init__(settings_cls)
                self._inner = inner

            def get_field_value(self, field: Any, field_name: str) -> tuple[Any, str, bool]:
                return self._inner.get_field_value(field, field_name)

            def __call__(self) -> dict[str, Any]:
                raw = self._inner()
                return {
                    k: v
                    for k, v in raw.items()
                    if not (isinstance(v, str) and not v.strip())
                }

        return (
            init_settings,
            _NonEmptyEnvSource(env_settings),
            dotenv_settings,
            file_secret_settings,
        )

    @field_validator("cors_origins", mode="before")
    @classmethod
    def parse_cors_origins(cls, value: object) -> list[str]:
        """Accept either a JSON array or a comma-separated list of origins."""
        return cls._parse_string_list(
            value,
            default=["http://localhost:3000", "http://127.0.0.1:3000"],
        )

    @field_validator("trusted_proxy_cidrs", mode="before")
    @classmethod
    def parse_trusted_proxy_cidrs(cls, value: object) -> list[str]:
        """Accept either a JSON array or comma-separated list of trusted proxy CIDRs."""
        return cls._parse_string_list(value, default=["127.0.0.1/32", "::1/128"])

    @staticmethod
    def _parse_string_list(value: object, *, default: list[str]) -> list[str]:
        """Parse comma-separated or JSON array strings uniformly."""
        if value is None or value == "":
            return list(default)
        if isinstance(value, str):
            stripped = value.strip()
            if stripped.startswith("["):
                parsed = json.loads(stripped)
                if isinstance(parsed, list):
                    return [str(item).strip() for item in parsed if str(item).strip()]
            return [item.strip() for item in stripped.split(",") if item.strip()]
        if isinstance(value, list):
            return [str(item).strip() for item in value if str(item).strip()]
        return list(default)

    @property
    def allowed_origins(self) -> list[str]:
        """Combine configured CORS origins with FRONTEND_URL without duplicates."""
        origins = list(self.cors_origins)
        if self.frontend_url and self.frontend_url.strip():
            frontend = self.frontend_url.strip().rstrip("/")
            if frontend not in origins:
                origins.append(frontend)
        return origins

    @property
    def effective_supabase_key(self) -> str | None:
        """Return the preferred Supabase key (service role first, then anon)."""
        if self.supabase_service_role_key:
            raw = self.supabase_service_role_key.get_secret_value().strip()
            if _is_real_value(raw):
                return raw
        if self.supabase_anon_key:
            raw = self.supabase_anon_key.get_secret_value().strip()
            if _is_real_value(raw):
                return raw
        return None

    @property
    def is_supabase_configured(self) -> bool:
        """Check whether Supabase URL and at least one API key are configured."""
        if not _is_real_value(self.supabase_url):
            return False
        url = (self.supabase_url or "").strip()
        if not (url.startswith("https://") or url.startswith("http://")):
            return False
        return self.effective_supabase_key is not None

    @property
    def effective_gemini_key(self) -> str | None:
        """Return the Gemini API key if present and non-placeholder."""
        if not self.gemini_api_key:
            return None
        raw = self.gemini_api_key.get_secret_value().strip()
        return raw if _is_real_value(raw) else None

    @property
    def is_gemini_configured(self) -> bool:
        """Check whether Gemini API credentials are configured."""
        return self.effective_gemini_key is not None


@lru_cache(maxsize=4)
def _load_settings_for_mtime(env_mtime_ns: int | None) -> Settings:
    """Load and cache Settings keyed by the .env file modification timestamp."""
    _ = env_mtime_ns
    return Settings()


def get_settings() -> Settings:
    """Return cached settings, automatically refreshing if backend/.env changes."""
    try:
        mtime_ns = DEFAULT_ENV_FILE.stat().st_mtime_ns if DEFAULT_ENV_FILE.exists() else None
    except OSError:
        mtime_ns = None
    return _load_settings_for_mtime(mtime_ns)
