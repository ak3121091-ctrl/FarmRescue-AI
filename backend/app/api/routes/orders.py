"""Order management endpoints for buyer purchase requests."""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from supabase import Client

from app.core.auth import AuthenticatedUser, get_current_user, require_buyer
from app.core.supabase import (
    extract_rows,
    get_db,
    translate_postgrest_error,
)
from app.models.order import (
    ALLOWED_ORDER_TRANSITIONS,
    OrderCreate,
    OrderListResponse,
    OrderResponse,
    OrderStatus,
    OrderStatusUpdate,
)
from app.models.user import UserRole

router = APIRouter(prefix="/orders", tags=["Orders"])


@router.post(
    "",
    response_model=OrderResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a buyer purchase request",
)
def create_order(
    payload: OrderCreate,
    current_buyer: AuthenticatedUser = Depends(require_buyer),
    db: Client = Depends(get_db),
) -> OrderResponse:
    """Create a purchase request for an available crop listing."""
    if payload.buyer_id != current_buyer.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Submitted buyer_id does not match the authenticated user.",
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
        raise translate_postgrest_error(exc, context="listing lookup for order") from exc

    listing_rows = extract_rows(listing_res)
    if not listing_rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Listing '{payload.listing_id}' not found.",
        )
    listing = listing_rows[0]

    if listing.get("status") != "available":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Listing is currently '{listing.get('status')}' and cannot accept new orders.",
        )

    if str(listing["farmer_id"]) == str(payload.buyer_id):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Farmers cannot place purchase orders on their own listings.",
        )

    available_qty = float(listing["quantity"])
    if payload.quantity > available_qty:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                f"Requested quantity ({payload.quantity:g}) exceeds available "
                f"listing quantity ({available_qty:g} {listing['unit']})."
            ),
        )

    unit_price = float(listing["price_per_unit"])
    total_price = round(payload.quantity * unit_price, 2)

    order_payload = {
        "listing_id": str(payload.listing_id),
        "buyer_id": str(payload.buyer_id),
        "farmer_id": str(listing["farmer_id"]),
        "quantity": payload.quantity,
        "unit_price": unit_price,
        "total_price": total_price,
        "status": OrderStatus.PENDING.value,
        "pickup_date": payload.pickup_date.isoformat() if payload.pickup_date else None,
        "notes": payload.notes,
    }

    try:
        response = db.table("orders").insert(order_payload).execute()
    except Exception as exc:
        raise translate_postgrest_error(exc, context="order creation") from exc

    rows = extract_rows(response)
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Supabase did not return the created order.",
        )
    return OrderResponse.model_validate(rows[0])


@router.get(
    "",
    response_model=OrderListResponse,
    summary="Retrieve orders",
)
def list_orders(
    buyer_id: UUID | None = Query(default=None),
    farmer_id: UUID | None = Query(default=None),
    listing_id: UUID | None = Query(default=None),
    order_status: OrderStatus | None = Query(default=None, alias="status"),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_db),
) -> OrderListResponse:
    """Retrieve orders scoped to the authenticated buyer or farmer."""
    scoped_buyer_id = buyer_id
    scoped_farmer_id = farmer_id

    if current_user.role == UserRole.BUYER:
        if buyer_id is not None and buyer_id != current_user.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Buyers can only view their own orders.",
            )
        scoped_buyer_id = current_user.id
    elif current_user.role == UserRole.FARMER:
        if farmer_id is not None and farmer_id != current_user.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Farmers can only view orders for their own listings.",
            )
        scoped_farmer_id = current_user.id

    try:
        query = db.table("orders").select("*")

        if scoped_buyer_id is not None:
            query = query.eq("buyer_id", str(scoped_buyer_id))
        if scoped_farmer_id is not None:
            query = query.eq("farmer_id", str(scoped_farmer_id))
        if listing_id is not None:
            query = query.eq("listing_id", str(listing_id))
        if order_status is not None:
            query = query.eq("status", order_status.value)

        response = (
            query.order("created_at", desc=True)
            .range(offset, offset + limit - 1)
            .execute()
        )
    except Exception as exc:
        raise translate_postgrest_error(exc, context="orders retrieval") from exc

    rows = extract_rows(response)
    items = [OrderResponse.model_validate(row) for row in rows]
    return OrderListResponse(items=items, count=len(items))


@router.get(
    "/{order_id}",
    response_model=OrderResponse,
    summary="Retrieve one order",
)
def get_order(
    order_id: UUID,
    current_user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_db),
) -> OrderResponse:
    """Retrieve a single order if the authenticated user is a participant."""
    try:
        response = (
            db.table("orders")
            .select("*")
            .eq("id", str(order_id))
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise translate_postgrest_error(exc, context="order lookup") from exc

    rows = extract_rows(response)
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Order '{order_id}' not found.",
        )

    order = rows[0]
    is_participant = str(current_user.id) in {
        str(order.get("buyer_id")),
        str(order.get("farmer_id")),
    }
    if current_user.role != UserRole.ADMIN and not is_participant:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to view this order.",
        )

    return OrderResponse.model_validate(order)


@router.patch(
    "/{order_id}/status",
    response_model=OrderResponse,
    summary="Update order status",
)
def update_order_status(
    order_id: UUID,
    payload: OrderStatusUpdate,
    current_user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_db),
) -> OrderResponse:
    """Advance or update an order's lifecycle status with participant and role checks."""
    try:
        existing_res = (
            db.table("orders")
            .select("*")
            .eq("id", str(order_id))
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise translate_postgrest_error(exc, context="order lookup") from exc

    existing_rows = extract_rows(existing_res)
    if not existing_rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Order '{order_id}' not found.",
        )
    existing = existing_rows[0]

    is_buyer = str(current_user.id) == str(existing.get("buyer_id"))
    is_farmer = str(current_user.id) == str(existing.get("farmer_id"))
    is_admin = current_user.role == UserRole.ADMIN

    if not (is_buyer or is_farmer or is_admin):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to update this order.",
        )

    # Buyers may only cancel their own orders; farmers manage fulfillment transitions
    if is_buyer and not is_admin and payload.status != OrderStatus.CANCELLED:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Buyers can only cancel their own orders.",
        )

    current_status = OrderStatus(existing["status"])
    allowed_targets = ALLOWED_ORDER_TRANSITIONS[current_status]
    if payload.status not in allowed_targets:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot transition order from '{current_status.value}' to '{payload.status.value}'.",
        )

    update_fields: dict[str, object] = {"status": payload.status.value}
    if payload.notes is not None:
        update_fields["notes"] = payload.notes

    try:
        updated_res = (
            db.table("orders")
            .update(update_fields)
            .eq("id", str(order_id))
            .execute()
        )
    except Exception as exc:
        raise translate_postgrest_error(exc, context="order status update") from exc

    updated_rows = extract_rows(updated_res)
    if not updated_rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Order '{order_id}' not found.",
        )

    # Keep listing status synchronized when a full-quantity order is confirmed, completed, or cancelled
    _sync_listing_status_for_order(db, existing, current_status, payload.status)

    return OrderResponse.model_validate(updated_rows[0])


def _sync_listing_status_for_order(
    db: Client,
    order: dict,
    previous_status: OrderStatus,
    new_status: OrderStatus,
) -> None:
    """Update parent listing status when order covers the full listing quantity."""
    if previous_status == new_status:
        return

    try:
        listing_res = (
            db.table("listings")
            .select("id,quantity,status")
            .eq("id", str(order["listing_id"]))
            .limit(1)
            .execute()
        )
        listing_rows = extract_rows(listing_res)
        if not listing_rows:
            return
        listing = listing_rows[0]
        full_quantity_ordered = float(order["quantity"]) >= float(listing["quantity"])

        if new_status == OrderStatus.CONFIRMED and full_quantity_ordered and listing["status"] == "available":
            db.table("listings").update({"status": "reserved"}).eq("id", str(listing["id"])).execute()
        elif new_status == OrderStatus.COMPLETED and full_quantity_ordered and listing["status"] in {"available", "reserved"}:
            db.table("listings").update({"status": "sold"}).eq("id", str(listing["id"])).execute()
        elif new_status == OrderStatus.CANCELLED and listing["status"] == "reserved":
            db.table("listings").update({"status": "available"}).eq("id", str(listing["id"])).execute()
    except Exception:
        # Listing synchronization is best-effort after the order status update succeeded
        return
