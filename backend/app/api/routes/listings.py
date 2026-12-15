"""CRUD endpoints for surplus crop listings."""

from __future__ import annotations

from datetime import timedelta
import logging
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from supabase import Client

from app.utils.dates import market_today
from app.core.auth import AuthenticatedUser, get_optional_current_user, require_farmer
from app.core.cache import PublicTTLCache, get_public_cache
from app.core.config import Settings, get_settings
from app.core.security import rate_limit_read, rate_limit_write
from app.core.supabase import (
    extract_rows,
    get_db,
    translate_postgrest_error,
)
from app.models.listing import (
    DeleteListingResponse,
    ListingCreate,
    ListingListResponse,
    ListingResponse,
    ListingStatus,
    ListingUpdate,
)
from app.models.user import UserRole
from app.services.notification_service import (
    emit_notification_safe,
    notify_matching_buyers_for_listing,
)
from app.models.notification import NotificationType
from app.utils.helpers import parse_iso_date

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/listings", tags=["Listings"])


@router.post(
    "",
    response_model=ListingResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit_write)],
    summary="Create a crop listing",
)
def create_listing(
    payload: ListingCreate,
    background_tasks: BackgroundTasks,
    current_farmer: AuthenticatedUser = Depends(require_farmer),
    db: Client = Depends(get_db),
    cache: PublicTTLCache = Depends(get_public_cache),
) -> ListingResponse:
    """Create a new surplus crop listing for the authenticated farmer."""
    if payload.farmer_id != current_farmer.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Submitted farmer_id does not match the authenticated user.",
        )

    try:
        response = db.table("listings").insert(payload.to_db_payload()).execute()
    except Exception as exc:
        raise translate_postgrest_error(exc, context="listing creation") from exc

    rows = extract_rows(response)
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Supabase did not return the created listing.",
        )

    cache.invalidate_prefix("public_listings")
    created_row = rows[0]
    if (created_row.get("status") == ListingStatus.AVAILABLE.value
            and parse_iso_date(created_row["expiry_date"]) >= market_today()):
        background_tasks.add_task(notify_matching_buyers_for_listing, db, created_row)
    return ListingResponse.model_validate(created_row)


@router.get(
    "",
    response_model=ListingListResponse,
    dependencies=[Depends(rate_limit_read)],
    summary="Retrieve crop listings",
)
def list_listings(
    listing_status: ListingStatus | None = Query(default=None, alias="status"),
    crop_name: str | None = Query(default=None, min_length=1, max_length=120),
    location: str | None = Query(default=None, min_length=1, max_length=200),
    farmer_id: UUID | None = Query(default=None),
    max_price: float | None = Query(default=None, ge=0),
    min_quantity: float | None = Query(default=None, gt=0),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: AuthenticatedUser | None = Depends(get_optional_current_user),
    db: Client = Depends(get_db),
    cache: PublicTTLCache = Depends(get_public_cache),
    settings: Settings = Depends(get_settings),
) -> ListingListResponse:
    """Retrieve crop listings; public access is scoped to available listings."""
    effective_status = listing_status
    scoped_farmer_id = farmer_id

    if listing_status is not None and listing_status != ListingStatus.AVAILABLE:
        if current_user is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication is required to view non-available listings.",
                headers={"WWW-Authenticate": "Bearer"},
            )
        if current_user.role != UserRole.ADMIN:
            if farmer_id is not None and farmer_id != current_user.id:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="You can only view your own non-available listings.",
                )
            scoped_farmer_id = current_user.id
    elif listing_status is None:
        is_owner_query = (
            current_user is not None
            and farmer_id is not None
            and farmer_id == current_user.id
        )
        is_admin = current_user is not None and current_user.role == UserRole.ADMIN
        if not is_owner_query and not is_admin:
            effective_status = ListingStatus.AVAILABLE

    today = market_today().isoformat()
    # Cache ONLY public, non-user-scoped available listing reads briefly for 1000-user read scale
    is_public_cacheable = (
        effective_status == ListingStatus.AVAILABLE
        and scoped_farmer_id is None
        and settings.public_cache_ttl_seconds > 0
    )
    cache_key = (
        f"public_listings:list:{today}:{crop_name or ''}:{location or ''}:"
        f"{max_price if max_price is not None else ''}:{min_quantity if min_quantity is not None else ''}:"
        f"{limit}:{offset}"
    )
    if is_public_cacheable:
        cached = cache.get(cache_key)
        if cached is not None:
            return ListingListResponse.model_validate(cached)

    try:
        query = db.table("listings").select("*")

        if effective_status is not None:
            query = query.eq("status", effective_status.value)
        if effective_status == ListingStatus.AVAILABLE:
            query = query.gte("expiry_date", today).gte("quantity", 0.01)
        if crop_name:
            query = query.ilike("crop_name", f"%{crop_name.strip()}%")
        if location:
            query = query.ilike("location", f"%{location.strip()}%")
        if scoped_farmer_id is not None:
            query = query.eq("farmer_id", str(scoped_farmer_id))
        if max_price is not None:
            query = query.lte("price_per_unit", max_price)
        if min_quantity is not None:
            query = query.gte("quantity", min_quantity)

        response = (
            query.order("created_at", desc=True).order("id")
            .range(offset, offset + limit - 1)
            .execute()
        )
    except Exception as exc:
        logger.warning("Listings retrieval query failed (%s)", type(exc).__name__)
        raise translate_postgrest_error(exc, context="listings retrieval") from exc

    rows = extract_rows(response)
    items = [ListingResponse.model_validate(row) for row in rows]
    result = ListingListResponse(items=items, count=len(items))
    if is_public_cacheable:
        cache.set(cache_key, result.model_dump(mode="json"), settings.public_cache_ttl_seconds)
    return result


@router.get(
    "/{listing_id}",
    response_model=ListingResponse,
    summary="Retrieve one crop listing",
)
def get_listing(
    listing_id: UUID,
    current_user: AuthenticatedUser | None = Depends(get_optional_current_user),
    db: Client = Depends(get_db),
) -> ListingResponse:
    """Retrieve a single crop listing; non-available listings require owner auth."""
    try:
        response = (
            db.table("listings")
            .select("*")
            .eq("id", str(listing_id))
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise translate_postgrest_error(exc, context="listing lookup") from exc

    rows = extract_rows(response)
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Listing '{listing_id}' not found.",
        )

    listing = rows[0]
    if (listing.get("status") != ListingStatus.AVAILABLE.value
            or parse_iso_date(listing["expiry_date"]) < market_today()
            or listing["quantity"] <= 0):
        if current_user is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication is required to view this listing.",
                headers={"WWW-Authenticate": "Bearer"},
            )
        if current_user.role != UserRole.ADMIN and str(listing.get("farmer_id")) != str(current_user.id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to view this listing.",
            )

    return ListingResponse.model_validate(listing)


@router.put(
    "/{listing_id}",
    response_model=ListingResponse,
    dependencies=[Depends(rate_limit_write)],
    summary="Update a crop listing",
)
def update_listing(
    listing_id: UUID,
    payload: ListingUpdate,
    current_farmer: AuthenticatedUser = Depends(require_farmer),
    db: Client = Depends(get_db),
    cache: PublicTTLCache = Depends(get_public_cache),
) -> ListingResponse:
    """Update fields on an existing crop listing owned by the authenticated farmer."""
    try:
        existing_res = (
            db.table("listings")
            .select("*")
            .eq("id", str(listing_id))
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise translate_postgrest_error(exc, context="listing lookup") from exc

    existing_rows = extract_rows(existing_res)
    if not existing_rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Listing '{listing_id}' not found.",
        )
    existing = existing_rows[0]

    if str(existing["farmer_id"]) != str(current_farmer.id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only update your own crop listings.",
        )

    update_data = payload.model_dump(exclude_unset=True)
    version = update_data.pop("expected_updated_at", None)
    if {"quantity", "status", "unit"} & update_data.keys() and not version:
        raise HTTPException(409, "Refresh the listing before changing inventory.")
    if not update_data:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No update fields were provided.",
        )

    # Reconcile harvest_date, expiry_date, and freshness_window_days
    effective_harvest = update_data.get("harvest_date") or parse_iso_date(existing["harvest_date"])
    provided_freshness = update_data.pop("freshness_window_days", None)

    if "expiry_date" in update_data and update_data["expiry_date"] is not None:
        effective_expiry = update_data["expiry_date"]
        if provided_freshness is not None and (effective_expiry - effective_harvest).days != provided_freshness:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="expiry_date and freshness_window_days do not match harvest_date.",
            )
    elif provided_freshness is not None:
        effective_expiry = effective_harvest + timedelta(days=provided_freshness)
        update_data["expiry_date"] = effective_expiry
    else:
        effective_expiry = parse_iso_date(existing["expiry_date"])

    if effective_expiry < effective_harvest:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="expiry_date cannot be earlier than harvest_date.",
        )

    # Serialize dates and enums for PostgREST JSON payload
    if "harvest_date" in update_data and update_data["harvest_date"] is not None:
        update_data["harvest_date"] = update_data["harvest_date"].isoformat()
    if "expiry_date" in update_data and update_data["expiry_date"] is not None:
        update_data["expiry_date"] = update_data["expiry_date"].isoformat()
    if "status" in update_data and isinstance(update_data["status"], ListingStatus):
        update_data["status"] = update_data["status"].value

    # Prevent reopening sold/depleted listings without positive inventory
    target_status = str(update_data.get("status", existing.get("status")))
    effective_qty = float(update_data.get("quantity", existing.get("quantity", 0)))
    if target_status == ListingStatus.AVAILABLE.value and effective_qty <= 0:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="An available listing must have quantity greater than 0.",
        )
    if (
        existing.get("status") == ListingStatus.SOLD.value
        and target_status == ListingStatus.AVAILABLE.value
        and float(update_data.get("quantity", 0)) <= 0
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Sold listings cannot be reopened without adding new positive inventory.",
        )

    try:
        query = db.table("listings").update(update_data).eq("id", str(listing_id))
        if version:
            query = query.eq("updated_at", version.isoformat())
        response = query.execute()
    except Exception as exc:
        if "ACTIVE_ORDER" in str(exc):
            raise HTTPException(409, "Finish active orders before changing crop or unit.") from exc
        raise translate_postgrest_error(exc, context="listing update") from exc

    rows = extract_rows(response)
    if not rows and version:
        raise HTTPException(409, "Listing changed. Refresh before editing again.")
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Listing '{listing_id}' not found.",
        )
    cache.invalidate_prefix("public_listings")
    updated = rows[0]
    if (
        existing.get("status") != ListingStatus.EXPIRED.value
        and updated.get("status") == ListingStatus.EXPIRED.value
    ):
        emit_notification_safe(
            db,
            recipient_id=str(current_farmer.id),
            title="Listing marked expired",
            message=f"Your listing for {updated.get('crop_name')} is now marked expired.",
            notification_type=NotificationType.LISTING_EXPIRED,
            related_entity_type="listing",
            related_entity_id=str(listing_id),
            action_url="/dashboard/farmer?tab=listings",
            dedupe_key=f"listing:{listing_id}:expired:{current_farmer.id}",
        )
    return ListingResponse.model_validate(updated)


@router.delete(
    "/{listing_id}",
    response_model=DeleteListingResponse,
    dependencies=[Depends(rate_limit_write)],
    summary="Delete a crop listing",
)
def delete_listing(
    listing_id: UUID,
    current_farmer: AuthenticatedUser = Depends(require_farmer),
    db: Client = Depends(get_db),
    cache: PublicTTLCache = Depends(get_public_cache),
) -> DeleteListingResponse:
    """Delete a crop listing owned by the authenticated farmer."""
    try:
        existing_res = (
            db.table("listings")
            .select("id,farmer_id")
            .eq("id", str(listing_id))
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise translate_postgrest_error(exc, context="listing lookup") from exc

    existing_rows = extract_rows(existing_res)
    if not existing_rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Listing '{listing_id}' not found.",
        )

    if str(existing_rows[0]["farmer_id"]) != str(current_farmer.id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only delete your own crop listings.",
        )

    try:
        linked = db.table("orders").select("id").eq("listing_id", str(listing_id)).limit(1).execute()
        if extract_rows(linked):
            raise HTTPException(409, "Listings with order history cannot be deleted.")
        response = (
            db.table("listings")
            .delete()
            .eq("id", str(listing_id))
            .execute()
        )
    except HTTPException:
        raise
    except Exception as exc:
        if getattr(exc, "code", None) in {"23503", "23001"}:
            raise HTTPException(409, "Listings with order history cannot be deleted.") from exc
        raise translate_postgrest_error(exc, context="listing deletion") from exc

    rows = extract_rows(response)
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Listing '{listing_id}' not found.",
        )
    cache.invalidate_prefix("public_listings")
    return DeleteListingResponse(id=listing_id)
