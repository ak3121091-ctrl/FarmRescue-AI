"""AI assistant endpoints for crop listing copy and platform Q&A."""

from __future__ import annotations

import logging
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials
from supabase import Client

from app.core.auth import get_optional_bearer_credentials, verify_optional_credentials
from app.core.config import Settings, get_settings
from app.core.security import rate_limit_ai
from app.core.supabase import extract_rows, get_optional_db
from app.models.user import UserRole
from app.services.ai_service import (
    AIChatRequest,
    AIChatResponse,
    GenerateDescriptionRequest,
    GenerateDescriptionResponse,
    answer_platform_chat,
    generate_crop_description,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/ai", tags=["AI Assistant"])


@router.post(
    "/generate-description",
    response_model=GenerateDescriptionResponse,
    dependencies=[Depends(rate_limit_ai)],
    summary="Generate a clear crop listing description",
)
async def generate_description_endpoint(
    payload: GenerateDescriptionRequest,
    settings: Settings = Depends(get_settings),
) -> GenerateDescriptionResponse:
    """Generate a buyer-ready crop description via Gemini with a safe fallback."""
    return await generate_crop_description(payload, settings=settings)


@router.post(
    "/chat",
    response_model=AIChatResponse,
    dependencies=[Depends(rate_limit_ai)],
    summary="Ask questions about crop listings and FarmRescue AI",
)
async def ai_chat_endpoint(
    payload: AIChatRequest,
    credentials: HTTPAuthorizationCredentials | None = Depends(get_optional_bearer_credentials),
    db: Client | None = Depends(get_optional_db),
    settings: Settings = Depends(get_settings),
) -> AIChatResponse:
    """Answer questions about crop listings and platform workflows.

    Uses Gemini when GEMINI_API_KEY is configured and enriches answers with live
    listings from Supabase when available; falls back gracefully otherwise.
    """
    listings_context: list[dict[str, Any]] = []

    if db is not None:
        current_user = verify_optional_credentials(credentials, db) if credentials is not None else None
        try:
            if payload.listing_id is not None:
                res = (
                    db.table("listings")
                    .select("id,farmer_id,crop_name,quantity,unit,price_per_unit,location,harvest_date,expiry_date,status,description")
                    .eq("id", str(payload.listing_id))
                    .limit(1)
                    .execute()
                )
                listings_context = extract_rows(res)
                if not listings_context:
                    raise HTTPException(
                        status_code=status.HTTP_404_NOT_FOUND,
                        detail=f"Listing '{payload.listing_id}' not found.",
                    )
                target_listing = listings_context[0]
                if target_listing.get("status") != "available":
                    if current_user is None:
                        raise HTTPException(
                            status_code=status.HTTP_401_UNAUTHORIZED,
                            detail="Authentication is required to inspect this listing.",
                            headers={"WWW-Authenticate": "Bearer"},
                        )
                    if current_user.role != UserRole.ADMIN and str(target_listing.get("farmer_id")) != str(current_user.id):
                        raise HTTPException(
                            status_code=status.HTTP_403_FORBIDDEN,
                            detail="You do not have permission to access this listing.",
                        )
                target_listing.pop("farmer_id", None)
            elif payload.include_live_listings:
                res = (
                    db.table("listings")
                    .select("id,crop_name,quantity,unit,price_per_unit,location,harvest_date,expiry_date,status,description")
                    .eq("status", "available")
                    .order("created_at", desc=True)
                    .limit(15)
                    .execute()
                )
                listings_context = extract_rows(res)
        except HTTPException:
            raise
        except Exception as exc:
            logger.warning("Skipping live listing context due to Supabase error: %s", type(exc).__name__)
            listings_context = []

    return await answer_platform_chat(
        payload,
        listings_context=listings_context,
        settings=settings,
    )
