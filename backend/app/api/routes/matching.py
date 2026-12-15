"""Rule-based buyer/listing recommendation endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from supabase import Client

from app.utils.dates import market_today
from app.core.auth import AuthenticatedUser, get_optional_current_user
from app.core.cache import PublicTTLCache, get_public_cache
from app.core.config import Settings, get_settings
from app.core.security import rate_limit_matching
from app.core.supabase import (
    extract_rows,
    get_db,
    translate_postgrest_error,
)
from app.models.user import BuyerPreferences, UserRole
from app.services.matching_service import (
    MatchingRequest,
    MatchingResponse,
    rank_buyers_for_listing,
    rank_listings_for_buyer,
)

router = APIRouter(prefix="/matching", tags=["AI Matching"])


def _all_candidates(build_query):
    """Rebuild PostgREST queries per page so range parameters never accumulate."""
    rows = []
    while True:
        page = extract_rows(build_query().order("id").range(len(rows), len(rows) + 199).execute())
        rows.extend(page)
        if len(page) < 200:
            return rows


def _merge_buyer_profile(
    profile: dict,
    overrides: BuyerPreferences | None,
) -> BuyerPreferences:
    """Build BuyerPreferences from a Supabase profile with optional request overrides."""
    base = BuyerPreferences(
        buyer_id=profile["id"],
        buyer_name=profile.get("organization_name") or profile.get("full_name"),
        buyer_type=profile.get("buyer_type"),
        location=profile.get("location") or None,
        latitude=profile.get("latitude"),
        longitude=profile.get("longitude"),
        preferred_crops=profile.get("preferred_crops") or [],
        desired_quantity=profile.get("typical_order_quantity"),
        desired_unit=profile.get("preferred_unit"),
        max_price_per_unit=profile.get("max_price_per_unit"),
    )
    if not overrides:
        return base

    override_data = overrides.model_dump(exclude_unset=True)
    for key, value in override_data.items():
        if value is not None:
            setattr(base, key, value)
    return base


@router.post(
    "/recommend",
    response_model=MatchingResponse,
    dependencies=[Depends(rate_limit_matching)],
    summary="Recommend suitable buyers or surplus crop listings",
)
def recommend_matches(
    payload: MatchingRequest,
    current_user: AuthenticatedUser | None = Depends(get_optional_current_user),
    db: Client = Depends(get_db),
    cache: PublicTTLCache = Depends(get_public_cache),
    settings: Settings = Depends(get_settings),
) -> MatchingResponse:
    """Score and rank compatible listings or buyers using a transparent rule-based engine.

    Weights: Location (35%), Quantity (30%), Freshness/urgency (20%), Price (15%).
    """
    inferred_mode = payload.mode
    if inferred_mode is None:
        if payload.listing_id is not None and payload.buyer_id is None and payload.buyer_preferences is None:
            inferred_mode = "buyers_for_listing"
        elif payload.buyer_id is not None or payload.buyer_preferences is not None:
            inferred_mode = "listings_for_buyer"
        else:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=(
                    "Specify either 'listing_id' (to recommend buyers for a listing) "
                    "or 'buyer_id' / 'buyer_preferences' (to recommend listings for a buyer)."
                ),
            )

    if inferred_mode == "buyers_for_listing":
        if payload.listing_id is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="'listing_id' is required when mode is 'buyers_for_listing'.",
            )
        if current_user is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication is required to match buyers for a listing.",
                headers={"WWW-Authenticate": "Bearer"},
            )
        if current_user.role not in {UserRole.FARMER, UserRole.ADMIN}:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only farmers can request buyer recommendations for a listing.",
            )

        try:
            listing_res = (
                db.table("listings")
                .select("*")
                .eq("id", str(payload.listing_id))
                .limit(1)
                .execute()
            )
        except Exception as exc:
            raise translate_postgrest_error(exc, context="matching lookup") from exc

        listing_rows = extract_rows(listing_res)
        if not listing_rows:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Listing '{payload.listing_id}' not found.",
            )

        listing = listing_rows[0]
        if current_user.role != UserRole.ADMIN and str(listing.get("farmer_id")) != str(current_user.id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You can only request buyer recommendations for your own listings.",
            )

        try:
            buyer_profiles = _all_candidates(lambda: (
                db.table("profiles")
                .select(
                    "id,full_name,organization_name,buyer_type,location,latitude,"
                    "longitude,preferred_crops,typical_order_quantity,preferred_unit,max_price_per_unit"
                )
                .eq("role", "buyer")
            ))
        except Exception as exc:
            raise translate_postgrest_error(exc, context="buyer profiles lookup") from exc

        return rank_buyers_for_listing(
            listing=listing,
            buyer_profiles=buyer_profiles,
            limit=payload.limit,
        )

    # Mode: listings_for_buyer
    buyer_prefs: BuyerPreferences
    if payload.buyer_id is not None:
        if current_user is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication is required when matching by buyer_id.",
                headers={"WWW-Authenticate": "Bearer"},
            )
        if current_user.role not in {UserRole.BUYER, UserRole.ADMIN}:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only buyers can match listings using a buyer profile ID.",
            )
        if current_user.role != UserRole.ADMIN and payload.buyer_id != current_user.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You can only request matches using your own buyer_id.",
            )
        try:
            profile_res = (
                db.table("profiles")
                .select("*")
                .eq("id", str(payload.buyer_id))
                .limit(1)
                .execute()
            )
        except Exception as exc:
            raise translate_postgrest_error(exc, context="buyer profile lookup") from exc

        profile_rows = extract_rows(profile_res)
        if not profile_rows:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Buyer profile '{payload.buyer_id}' not found.",
            )
        buyer_prefs = _merge_buyer_profile(profile_rows[0], payload.buyer_preferences)
    elif payload.buyer_preferences is not None:
        buyer_prefs = payload.buyer_preferences
    else:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Provide 'buyer_id' or 'buyer_preferences' when mode is 'listings_for_buyer'.",
        )

    today = market_today().isoformat()
    cache_key = f"public_listings:matching_candidates:{today}:{payload.include_expired}"
    cached_listings = (
        cache.get(cache_key)
        if settings.public_cache_ttl_seconds > 0
        else None
    )
    if cached_listings is not None:
        listings = cached_listings
    else:
        try:
            def candidates():
                query = (
                    db.table("listings")
                    .select(
                        "id,farmer_id,crop_name,quantity,unit,price_per_unit,location,"
                        "latitude,longitude,harvest_date,expiry_date,freshness_window_days,status"
                    )
                    .eq("status", "available")
                    .gte("quantity", 0.01)
                )
                return query if payload.include_expired else query.gte("expiry_date", today)

            listings = _all_candidates(candidates)
        except Exception as exc:
            raise translate_postgrest_error(exc, context="available listings lookup") from exc

        if settings.public_cache_ttl_seconds > 0:
            cache.set(
                cache_key,
                listings,
                settings.public_cache_ttl_seconds,
            )
    return rank_listings_for_buyer(
        listings=listings,
        buyer=buyer_prefs,
        crop_filter=payload.crop_filter,
        include_expired=payload.include_expired,
        limit=payload.limit,
    )
