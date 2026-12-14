"""Health and readiness check routes."""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from app.core.config import Settings, get_settings
from app.core.supabase import get_optional_supabase_client

router = APIRouter(tags=["Health"])


class IntegrationStatus(BaseModel):
    """Availability flags for external services (no secrets exposed)."""

    supabase_configured: bool
    gemini_configured: bool


class HealthResponse(BaseModel):
    """Health check response schema."""

    status: str
    service: str
    version: str
    environment: str
    integrations: IntegrationStatus
    timestamp: datetime


class ReadinessResponse(BaseModel):
    """Readiness probe verifying live database reachability."""

    ready: bool
    database: str
    timestamp: datetime


@router.get(
    "/health",
    response_model=HealthResponse,
    summary="Check backend health",
)
def health_check(settings: Settings = Depends(get_settings)) -> HealthResponse:
    """Return service liveness and non-sensitive integration readiness flags."""
    return HealthResponse(
        status="ok",
        service=settings.app_name,
        version=settings.app_version,
        environment=settings.environment,
        integrations=IntegrationStatus(
            supabase_configured=settings.is_supabase_configured,
            gemini_configured=settings.is_gemini_configured,
        ),
        timestamp=datetime.now(timezone.utc),
    )


@router.get(
    "/ready",
    response_model=ReadinessResponse,
    summary="Verify backend database readiness",
)
def readiness_check(settings: Settings = Depends(get_settings)) -> ReadinessResponse:
    """Verify Supabase database connectivity without exposing credentials."""
    client = get_optional_supabase_client(settings)
    if client is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase is not configured.",
        )

    try:
        client.table("listings").select("id").limit(1).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Database readiness check failed ({type(exc).__name__}).",
        ) from exc

    return ReadinessResponse(
        ready=True,
        database="connected",
        timestamp=datetime.now(timezone.utc),
    )
