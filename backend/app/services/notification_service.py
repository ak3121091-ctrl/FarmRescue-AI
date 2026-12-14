"""Safe notification emission helpers backed by deduplicated inserts."""

from __future__ import annotations

import logging
from typing import Any

from supabase import Client

from app.core.supabase import extract_rows
from app.models.notification import NotificationType
from app.models.user import BuyerPreferences
from app.services.matching_service import rank_buyers_for_listing

logger = logging.getLogger(__name__)


def emit_notification_safe(
    db: Client,
    *,
    recipient_id: str,
    title: str,
    message: str,
    notification_type: NotificationType,
    related_entity_type: str | None = None,
    related_entity_id: str | None = None,
    action_url: str | None = None,
    dedupe_key: str | None = None,
) -> None:
    """Insert a deduplicated notification without failing the caller's main action."""
    payload: dict[str, Any] = {
        "recipient_id": str(recipient_id),
        "title": title[:180],
        "message": message[:1000],
        "type": notification_type.value,
        "related_entity_type": related_entity_type,
        "related_entity_id": str(related_entity_id) if related_entity_id else None,
        "action_url": action_url,
        "dedupe_key": dedupe_key,
        "is_read": False,
    }
    try:
        if dedupe_key and hasattr(db.table("notifications"), "upsert"):
            db.table("notifications").upsert(
                payload,
                on_conflict="dedupe_key",
                ignore_duplicates=True,
            ).execute()
        else:
            db.table("notifications").insert(payload).execute()
    except Exception as exc:
        logger.warning(
            "Non-fatal notification emission failure (%s): type=%s",
            type(exc).__name__,
            notification_type.value,
        )


def notify_matching_buyers_for_listing(
    db: Client,
    listing: dict[str, Any],
    min_score: float = 65.0,
    max_recipients: int = 10,
) -> None:
    """Notify relevant buyers when a new available surplus crop listing matches them."""
    if listing.get("status") != "available" or not listing.get("id"):
        return

    try:
        buyers_res = (
            db.table("profiles")
            .select(
                "id,full_name,organization_name,buyer_type,location,latitude,"
                "longitude,preferred_crops,typical_order_quantity,preferred_unit,max_price_per_unit"
            )
            .eq("role", "buyer")
            .limit(100)
            .execute()
        )
        buyer_profiles = extract_rows(buyers_res)
        if not buyer_profiles:
            return

        ranked = rank_buyers_for_listing(
            listing=listing,
            buyer_profiles=buyer_profiles,
            limit=max_recipients,
        )
        listing_id = str(listing["id"])
        crop_name = str(listing.get("crop_name") or "surplus produce")
        location = str(listing.get("location") or "your region")

        for rec in ranked.recommendations:
            if rec.total_score < min_score:
                continue
            buyer_id = str(rec.target_id)
            if buyer_id == str(listing.get("farmer_id")):
                continue
            emit_notification_safe(
                db,
                recipient_id=buyer_id,
                title=f"Matching {crop_name} available",
                message=(
                    f"{crop_name} in {location} scored {rec.total_score:.0f}/100 "
                    "for your sourcing criteria."
                ),
                notification_type=NotificationType.LISTING_MATCH_AVAILABLE,
                related_entity_type="listing",
                related_entity_id=listing_id,
                action_url=f"/dashboard/buyer?tab=marketplace&listingId={listing_id}",
                dedupe_key=f"match:listing:{listing_id}:buyer:{buyer_id}",
            )
    except Exception as exc:
        logger.warning("Failed to fan out matching buyer notifications (%s)", type(exc).__name__)
        _ = BuyerPreferences  # keeps static typing references clean
