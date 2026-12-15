"""Order management endpoints backed strictly by atomic PostgreSQL RPCs."""

from __future__ import annotations

import logging
import math
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from postgrest.exceptions import APIError as PostgrestAPIError
from supabase import Client

from app.core.auth import AuthenticatedUser, get_current_user, require_buyer
from app.core.cache import PublicTTLCache, get_public_cache
from app.core.security import rate_limit_read, rate_limit_write
from app.core.supabase import (
    extract_rows,
    get_db,
    translate_postgrest_error,
)
from app.models.order import (
    OrderCreate,
    OrderListResponse,
    OrderResponse,
    OrderStatus,
    OrderStatusUpdate,
)
from app.models.user import UserRole

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/orders", tags=["Orders"])

_RPC_ERROR_STATUS_MAP: dict[str, int] = {
    "LISTING_NOT_FOUND": status.HTTP_404_NOT_FOUND,
    "ORDER_NOT_FOUND": status.HTTP_404_NOT_FOUND,
    "LISTING_UNAVAILABLE": status.HTTP_409_CONFLICT,
    "INVALID_TRANSITION": status.HTTP_409_CONFLICT,
    "SELF_ORDER_FORBIDDEN": status.HTTP_400_BAD_REQUEST,
    "INVALID_PICKUP": 422,
    "INVALID_QUANTITY": status.HTTP_400_BAD_REQUEST,
    "INSUFFICIENT_INVENTORY": status.HTTP_409_CONFLICT,
    "FORBIDDEN_PARTICIPANT": status.HTTP_403_FORBIDDEN,
    "BUYER_ONLY_CANCEL": status.HTTP_403_FORBIDDEN,
}


def _raise_for_rpc_exception(exc: Exception, context: str) -> None:
    """Translate PostgreSQL RPC exceptions cleanly, failing closed with 503 if RPC missing."""
    if isinstance(exc, PostgrestAPIError):
        code = str(getattr(exc, "code", None) or "")
        message = str(getattr(exc, "message", None) or str(exc))
        if code == "PGRST202":
            logger.error(
                "Required atomic RPC missing during %s (PGRST202); failing closed.",
                context,
            )
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    "Atomic order service is temporarily unavailable because required "
                    "database functions are not deployed."
                ),
            ) from exc

        for prefix, http_status in _RPC_ERROR_STATUS_MAP.items():
            marker = f"{prefix}:"
            if marker in message:
                detail = message.split(marker, 1)[1].strip()
                raise HTTPException(status_code=http_status, detail=detail) from exc

    raise translate_postgrest_error(exc, context=context) from exc


@router.post(
    "",
    response_model=OrderResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit_write)],
    summary="Create a buyer purchase request",
)
def create_order(
    payload: OrderCreate,
    current_buyer: AuthenticatedUser = Depends(require_buyer),
    db: Client = Depends(get_db),
    cache: PublicTTLCache = Depends(get_public_cache),
) -> OrderResponse:
    """Create a purchase request using atomic database-side inventory reservation."""
    if payload.buyer_id != current_buyer.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Submitted buyer_id does not match the authenticated user.",
        )

    if not math.isfinite(payload.quantity) or payload.quantity <= 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Order quantity must be greater than 0.",
        )

    if not hasattr(db, "rpc"):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Atomic order processing requires RPC support on the database client.",
        )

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
    except HTTPException:
        raise
    except Exception as exc:
        _raise_for_rpc_exception(exc, context="order creation")

    rows = extract_rows(rpc_res)
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Supabase did not return the created order.",
        )

    cache.invalidate_prefix("public_listings")
    return OrderResponse.model_validate(rows[0])


@router.get(
    "",
    response_model=OrderListResponse,
    dependencies=[Depends(rate_limit_read)],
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
    """Retrieve orders scoped strictly to the authenticated buyer or farmer."""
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
            query.order("created_at", desc=True).order("id")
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
    dependencies=[Depends(rate_limit_read)],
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
    dependencies=[Depends(rate_limit_write)],
    summary="Update order status",
)
def update_order_status(
    order_id: UUID,
    payload: OrderStatusUpdate,
    current_user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_db),
    cache: PublicTTLCache = Depends(get_public_cache),
) -> OrderResponse:
    """Advance or update an order's status using atomic PostgreSQL RPC synchronization."""
    if not hasattr(db, "rpc"):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Atomic order status transitions require RPC support on the database client.",
        )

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
    except HTTPException:
        raise
    except Exception as exc:
        _raise_for_rpc_exception(exc, context="order status update")

    rows = extract_rows(rpc_res)
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Order '{order_id}' not found.",
        )

    cache.invalidate_prefix("public_listings")
    return OrderResponse.model_validate(rows[0])
