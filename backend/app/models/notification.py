"""Pydantic schemas for user notifications."""

from __future__ import annotations

from datetime import datetime
from enum import Enum
from uuid import UUID

from pydantic import BaseModel, ConfigDict


class NotificationType(str, Enum):
    """Supported notification event types."""

    ORDER_PLACED = "order_placed"
    ORDER_RECEIVED = "order_received"
    ORDER_CONFIRMED = "order_confirmed"
    ORDER_REJECTED = "order_rejected"
    ORDER_READY_FOR_PICKUP = "order_ready_for_pickup"
    ORDER_COMPLETED = "order_completed"
    ORDER_CANCELLED = "order_cancelled"
    LISTING_LOW_STOCK = "listing_low_stock"
    LISTING_RESERVED = "listing_reserved"
    LISTING_EXPIRED = "listing_expired"
    LISTING_MATCH_AVAILABLE = "listing_match_available"


class NotificationResponse(BaseModel):
    """Notification item returned by the API."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    recipient_id: UUID
    title: str
    message: str
    type: NotificationType
    related_entity_type: str | None = None
    related_entity_id: UUID | None = None
    action_url: str | None = None
    is_read: bool = False
    read_at: datetime | None = None
    created_at: datetime | None = None


class NotificationListResponse(BaseModel):
    """Paginated notification list wrapper with unread count."""

    items: list[NotificationResponse]
    count: int
    unread_count: int


class MarkAllReadResponse(BaseModel):
    """Summary returned when marking all notifications as read."""

    updated_count: int


class DeleteNotificationResponse(BaseModel):
    """Confirmation returned after deleting a notification."""

    deleted: bool = True
    id: UUID
