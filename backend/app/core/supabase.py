"""Supabase client management and database error utilities."""

from __future__ import annotations

from functools import lru_cache
import logging
from typing import Any

from fastapi import Depends
from postgrest.exceptions import APIError as PostgrestAPIError
from supabase import Client, create_client

from app.core.config import Settings, get_settings

logger = logging.getLogger(__name__)


class SupabaseConfigurationError(Exception):
    """Raised when Supabase credentials are missing or invalid."""

    def __init__(
        self,
        message: str = (
            "Supabase is not configured. Set SUPABASE_URL and "
            "SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_ANON_KEY) in backend/.env."
        ),
    ) -> None:
        super().__init__(message)
        self.message = message


class DatabaseOperationError(Exception):
    """Raised when a Supabase database query fails safely without leaking secrets."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code


@lru_cache(maxsize=4)
def _build_supabase_client(url: str, key: str) -> Client:
    """Create and cache a Supabase client for a given URL/key pair."""
    return create_client(url, key)


def get_supabase_client(settings: Settings | None = None) -> Client:
    """Return an initialized Supabase client or raise SupabaseConfigurationError."""
    cfg = settings or get_settings()
    if not cfg.is_supabase_configured or not cfg.supabase_url or not cfg.effective_supabase_key:
        raise SupabaseConfigurationError()

    try:
        return _build_supabase_client(
            cfg.supabase_url.strip(),
            cfg.effective_supabase_key,
        )
    except Exception as exc:
        logger.error("Failed to initialize Supabase client: %s", type(exc).__name__)
        raise SupabaseConfigurationError(
            "Supabase client could not be initialized. Verify SUPABASE_URL and key format."
        ) from exc


def get_optional_supabase_client(settings: Settings | None = None) -> Client | None:
    """Return a Supabase client when configured, or None without raising."""
    cfg = settings or get_settings()
    if not cfg.is_supabase_configured:
        return None
    try:
        return get_supabase_client(cfg)
    except SupabaseConfigurationError:
        return None


def get_db(settings: Settings = Depends(get_settings)) -> Client:
    """FastAPI dependency returning a configured Supabase client."""
    return get_supabase_client(settings)


def get_optional_db(settings: Settings = Depends(get_settings)) -> Client | None:
    """FastAPI dependency returning a Supabase client when configured, else None."""
    return get_optional_supabase_client(settings)


def _safe_error_text(value: object, max_len: int = 300) -> str:
    """Format PostgREST error fields for server logs without leaking long payloads."""
    if not value:
        return ""
    text = " ".join(str(value).split())
    return text[:max_len]


def translate_postgrest_error(exc: Exception, context: str = "database operation") -> DatabaseOperationError:
    """Convert PostgREST/Supabase exceptions into safe, descriptive HTTP errors."""
    if isinstance(exc, PostgrestAPIError):
        code = getattr(exc, "code", None)
        message = _safe_error_text(getattr(exc, "message", "") or str(exc))
        details = _safe_error_text(getattr(exc, "details", ""))
        hint = _safe_error_text(getattr(exc, "hint", ""))
        combined = f"{message} {details} {hint}".lower()

        logger.warning(
            "PostgREST error during %s: code=%s message=%r hint=%r details=%r",
            context,
            code,
            message,
            hint,
            details,
        )

        # Authentication / API key / JWT errors (e.g. stale or mismatched key in .env)
        if (
            code in {"PGRST301", "PGRST302", "PGRST303"}
            or "invalid api key" in combined
            or "invalid jwt" in combined
            or "jwserror" in combined
        ):
            return DatabaseOperationError(
                "Supabase rejected the configured API key or JWT. Verify SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_ANON_KEY) in backend/.env.",
                status_code=503,
            )

        # Missing table or unapplied schema cache
        if code == "PGRST205" or "schema cache" in combined or "does not exist" in combined:
            return DatabaseOperationError(
                f"Required database table or column was not found during {context}. Ensure backend/supabase_schema.sql has been executed in Supabase.",
                status_code=503,
            )

        # Map common PostgreSQL constraint codes to appropriate 4xx status codes
        if code == "23503":  # foreign_key_violation
            return DatabaseOperationError(
                f"Referenced record does not exist during {context} (foreign key constraint).",
                status_code=400,
            )
        if code == "23505":  # unique_violation
            return DatabaseOperationError(
                f"Duplicate record conflict during {context}.",
                status_code=409,
            )
        if code == "23514":  # check_violation
            return DatabaseOperationError(
                f"Data failed database validation constraints during {context}.",
                status_code=422,
            )
        if code == "22P02":  # invalid_text_representation (e.g. malformed UUID)
            return DatabaseOperationError(
                f"Invalid identifier format provided for {context}.",
                status_code=400,
            )
        if code == "42501" or "row-level security" in combined or "permission denied" in combined:
            return DatabaseOperationError(
                "Database permission denied. Check Supabase RLS policies or configure SUPABASE_SERVICE_ROLE_KEY.",
                status_code=403,
            )
        if code == "PGRST116":  # single row expected, 0 or >1 returned
            return DatabaseOperationError("Requested record was not found.", status_code=404)

        return DatabaseOperationError(
            f"Database error occurred during {context}.",
            status_code=502,
        )

    logger.exception("Unexpected error during %s (%s)", context, type(exc).__name__)
    return DatabaseOperationError(
        f"Could not complete {context} against Supabase.",
        status_code=502,
    )


def extract_rows(response: Any) -> list[dict[str, Any]]:
    """Safely extract row dicts from a Supabase response object."""
    data = getattr(response, "data", None)
    if data is None:
        return []
    if isinstance(data, list):
        return data
    if isinstance(data, dict):
        return [data]
    return []
