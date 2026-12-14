"""Order management endpoints with atomic inventory reservation and listing sync."""

from __future__ import annotations

import logging
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from postgrest.exceptions import APIError as PostgrestAPIError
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

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/orders", tags=["Orders"])

_ACTIVE_ORDER_STATUSES = {
    OrderStatus.PENDING.value,
    OrderStatus.CONFIRMED.value,
    OrderStatus.READY_FOR_PICKUP.value,
}

_RPC_ERROR_STATUS_MAP: dict[str, int] = {
    "LISTING_NOT_FOUND": status.HTTP_404_NOT_FOUND,
    "ORDER_NOT_FOUND": status.HTTP_404_NOT_FOUND,
    "LISTING_UNAVAILABLE": status.HTTP_409_CONFLICT,
    "INVALID_TRANSITION": status.HTTP_409_CONFLICT,
    "SELF_ORDER_FORBIDDEN": status.HTTP_400_BAD_REQUEST,
    "INVALID_QUANTITY": status.HTTP_422_UNPROCESSABLE_ENTITY,
    "INSUFFICIENT_INVENTORY": status.HTTP_422_UNPROCESSABLE_ENTITY,
    "FORBIDDEN_PARTICIPANT": status.HTTP_403_FORBIDDEN,
    "BUYER_ONLY_CANCEL": status.HTTP_403_FORBIDDEN,
}


class _RpcNotDeployedError(Exception):
    """Internal signal when atomic RPC functions have not yet been migrated."""


def _handle_rpc_exception(exc: Exception, context: str) -> None:
    """Translate Postgres RPC business exceptions or PGRST202 missing-function errors."""
    if isinstance(exc, PostgrestAPIError):
        code = str(getattr(exc, "code", None) or "")
        message = str(getattr(exc, "message", None) or str(exc))
        if code == "PGRST202":
            raise _RpcNotDeployedError() from exc

        for prefix, http_status in _RPC_ERROR_STATUS_MAP.items():
            marker = f"{prefix}:"
            if marker in message:
                detail = message.split(marker, 1)[1].strip()
                raise HTTPException(status_code=http_status, detail=detail) from exc

    raise translate_postgrest_error(exc, context=context) from exc


def _create_order_cas_fallback(
    db: Client,
    payload: OrderCreate,
) -> dict:
    """Optimistic compare-and-swap fallback when Postgres RPCs are unavailable."""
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

    remaining_qty = max(0.0, round(available_qty - payload.quantity, 2))
    next_status = "reserved" if remaining_qty <= 0 else "available"

    # Optimistic CAS prevents concurrent double-deduction
    try:
        reserve_res = (
            db.table("listings")
            .update({"quantity": remaining_qty, "status": next_status})
            .eq("id", str(payload.listing_id))
            .eq("status", "available")
            .eq("quantity", listing["quantity"])
            .execute()
        )
    except Exception as exc:
        raise translate_postgrest_error(exc, context="listing inventory reservation") from exc

    if not extract_rows(reserve_res):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Listing inventory changed concurrently. Please refresh and retry.",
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
        # Roll back reserved inventory if order insertion fails
        try:
            db.table("listings").update(
                {"quantity": listing["quantity"], "status": "available"}
            ).eq("id", str(payload.listing_id)).execute()
        except Exception:
            logger.exception("Failed to roll back listing inventory after order insert failure.")
        raise translate_postgrest_error(exc, context="order creation") from exc

    rows = extract_rows(response)
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Supabase did not return the created order.",
        )
    return rows[0]


def _sync_listing_inventory_fallback(
    db: Client,
    order: dict,
    previous_status: OrderStatus,
    new_status: OrderStatus,
) -> None:
    """Synchronize listing remaining quantity and status in fallback mode."""
    if previous_status == new_status:
        return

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

    if (
        new_status in {OrderStatus.REJECTED, OrderStatus.CANCELLED}
        and previous_status.value in _ACTIVE_ORDER_STATUSES
    ):
        restored_qty = round(float(listing["quantity"]) + float(order["quantity"]), 2)
        update_payload: dict[str, object] = {"quantity": restored_qty}
        if listing["status"] in {"reserved", "sold"}:
            update_payload["status"] = "available"
        db.table("listings").update(update_payload).eq("id", str(listing["id"])).execute()
    elif new_status == OrderStatus.COMPLETED:
        sibling_res = (
            db.table("orders")
            .select("id,status")
            .eq("listing_id", str(listing["id"]))
            .execute()
        )
        has_other_active = any(
            str(row.get("id")) != str(order.get("id"))
            and str(row.get("status")) in _ACTIVE_ORDER_STATUSES
            for row in extract_rows(sibling_res)
        )
        if (
            float(listing["quantity"]) <= 0
            and not has_other_active
            and listing["status"] in {"available", "reserved"}
        ):
            db.table("listings").update({"status": "sold"}).eq("id", str(listing["id"])).execute()


def _transition_order_fallback(
    db: Client,
    order_id: UUID,
    current_user: AuthenticatedUser,
    payload: OrderStatusUpdate,
) -> dict:
    """Non-RPC fallback for order status updates and inventory synchronization."""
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

    _sync_listing_inventory_fallback(db, existing, current_status, payload.status)
    return updated_rows[0]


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
    """Create a purchase request and atomically reserve listing inventory."""
    if payload.buyer_id != current_buyer.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Submitted buyer_id does not match the authenticated user.",
        )

    if hasattr(db, "rpc"):
        try:
            rpc_res = db.rpc(
                "create_order_with_inventory",
                {
                    "p_listing_id": str(payload.listing_id),
                    "p_buyer_id": str(payload.buyer_id),
                    "p_quantity": payload.quantity,
                    "p_pickup_date": (
                        payload.pickup_date.isoformat() if payload.pickup_date else None
                    ),
                    "p_notes": payload.notes,
                },
            ).execute()
            rows = extract_rows(rpc_res)
            if not rows:
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail="Supabase did not return the created order.",
                )
            return OrderResponse.model_validate(rows[0])
        except HTTPException:
            raise
        except Exception as exc:
            try:
                _handle_rpc_exception(exc, context="order creation")
            except _RpcNotDeployedError:
                logger.warning(
                    "RPC create_order_with_inventory not found; using CAS fallback. "
                    "Apply backend/migrations/20261214_security_profile_and_order_inventory.sql."
                )

    row = _create_order_cas_fallback(db, payload)
    return OrderResponse.model_validate(row)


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
    """Advance or update an order's status and sync parent listing inventory atomically."""
    if hasattr(db, "rpc"):
        try:
            rpc_res = db.rpc(
                "transition_order_with_inventory",
                {
                    "p_order_id": str(order_id),
                    "p_actor_id": str(current_user.id),
                    "p_actor_role": current_user.role.value,
                    "p_new_status": payload.status.value,
                    "p_notes": payload.notes,
                    "p_update_notes": payload.notes is not None,
                },
            ).execute()
            rows = extract_rows(rpc_res)
            if not rows:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Order '{order_id}' not found.",
                )
            return OrderResponse.model_validate(rows[0])
        except HTTPException:
            raise
        except Exception as exc:
            try:
                _handle_rpc_exception(exc, context="order status update")
            except _RpcNotDeployedError:
                logger.warning(
                    "RPC transition_order_with_inventory not found; using fallback. "
                    "Apply backend/migrations/20261214_security_profile_and_order_inventory.sql."
                )

    row = _transition_order_fallback(db, order_id, current_user, payload)
    return OrderResponse.model_validate(row)
