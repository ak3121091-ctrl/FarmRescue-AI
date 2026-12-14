"""Health check route."""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.core.config import Settings, get_settings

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


@router.get(
    "/health",
    response_model=HealthResponse,
    summary="Check backend health",
)
def health_check(settings: Settings = Depends(get_settings)) -> HealthResponse:
    """Return service status and non-sensitive integration readiness flags."""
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
