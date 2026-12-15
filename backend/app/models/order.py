"""Order Pydantic schemas and order lifecycle transitions."""

from decimal import Decimal
from datetime import date, datetime
from enum import Enum
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator


class OrderStatus(str, Enum):
    """Lifecycle states for a buyer purchase request."""

    PENDING = "pending"
    CONFIRMED = "confirmed"
    REJECTED = "rejected"
    READY_FOR_PICKUP = "ready_for_pickup"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


# Explicit state machine to prevent invalid lifecycle transitions
ALLOWED_ORDER_TRANSITIONS: dict[OrderStatus, set[OrderStatus]] = {
    OrderStatus.PENDING: {
        OrderStatus.PENDING,
        OrderStatus.CONFIRMED,
        OrderStatus.REJECTED,
        OrderStatus.CANCELLED,
    },
    OrderStatus.CONFIRMED: {
        OrderStatus.CONFIRMED,
        OrderStatus.READY_FOR_PICKUP,
        OrderStatus.COMPLETED,
        OrderStatus.CANCELLED,
    },
    OrderStatus.READY_FOR_PICKUP: {
        OrderStatus.READY_FOR_PICKUP,
        OrderStatus.COMPLETED,
        OrderStatus.CANCELLED,
    },
    OrderStatus.REJECTED: {OrderStatus.REJECTED},
    OrderStatus.COMPLETED: {OrderStatus.COMPLETED},
    OrderStatus.CANCELLED: {OrderStatus.CANCELLED},
}


class OrderCreate(BaseModel):
    """Payload to submit a buyer purchase request against a listing."""

    listing_id: UUID
    buyer_id: UUID
    quantity: float = Field(..., allow_inf_nan=False, examples=[50.0])

    @field_validator("quantity")
    @classmethod
    def validate_precision(cls, value: float) -> float:
        if Decimal(str(value)).normalize().as_tuple().exponent < -2:
            raise ValueError("Use at most two decimal places")
        return value

    pickup_date: date | None = None
    notes: str | None = Field(default=None, max_length=1000)

    @field_validator("notes")
    @classmethod
    def clean_notes(cls, value: str | None) -> str | None:
        """Trim optional notes."""
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class OrderStatusUpdate(BaseModel):
    """Payload to advance or change an order's status."""

    status: OrderStatus
    notes: str | None = Field(default=None, max_length=1000)

    @field_validator("notes")
    @classmethod
    def clean_notes(cls, value: str | None) -> str | None:
        """Trim optional notes."""
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class ListingSnapshot(BaseModel):
    crop_name: str
    unit: str
    location: str


class OrderResponse(BaseModel):
    """Order record returned by the API."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    listing_id: UUID
    buyer_id: UUID
    farmer_id: UUID
    quantity: float
    listing_snapshot: ListingSnapshot | None = None
    unit_price: float
    total_price: float
    status: OrderStatus
    pickup_date: date | None = None
    notes: str | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None


class OrderListResponse(BaseModel):
    """List wrapper for orders."""

    items: list[OrderResponse]
    count: int
