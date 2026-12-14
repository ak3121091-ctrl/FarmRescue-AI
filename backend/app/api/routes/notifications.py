"""Notification endpoints scoped strictly to the authenticated recipient."""

from __future__ import annotations

from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from supabase import Client

from app.core.auth import AuthenticatedUser, get_current_user
from app.core.security import rate_limit_read, rate_limit_write
from app.core.supabase import extract_rows, get_db, translate_postgrest_error
from app.models.notification import (
    DeleteNotificationResponse,
    MarkAllReadResponse,
    NotificationListResponse,
    NotificationResponse,
)

router = APIRouter(prefix="/notifications", tags=["Notifications"])


@router.get(
    "",
    response_model=NotificationListResponse,
    dependencies=[Depends(rate_limit_read)],
    summary="Retrieve authenticated user notifications",
)
def list_notifications(
    unread_only: bool = Query(default=False),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_db),
) -> NotificationListResponse:
    """Return chronological notifications belonging only to the authenticated user."""
    recipient_str = str(current_user.id)
    try:
        query = (
            db.table("notifications")
            .select("*")
            .eq("recipient_id", recipient_str)
        )
        if unread_only:
            query = query.eq("is_read", False)

        list_res = (
            query.order("created_at", desc=True)
            .range(offset, offset + limit - 1)
            .execute()
        )

        unread_res = (
            db.table("notifications")
            .select("id")
            .eq("recipient_id", recipient_str)
            .eq("is_read", False)
            .limit(200)
            .execute()
        )
    except Exception as exc:
        raise translate_postgrest_error(exc, context="notifications retrieval") from exc

    rows = extract_rows(list_res)
    items = [NotificationResponse.model_validate(row) for row in rows]
    unread_rows = extract_rows(unread_res)
    return NotificationListResponse(
        items=items,
        count=len(items),
        unread_count=len(unread_rows),
    )


@router.patch(
    "/read-all",
    response_model=MarkAllReadResponse,
    dependencies=[Depends(rate_limit_write)],
    summary="Mark all notifications as read",
)
def mark_all_notifications_read(
    current_user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_db),
) -> MarkAllReadResponse:
    """Mark every unread notification for the current user as read."""
    now_iso = datetime.now(timezone.utc).isoformat()
    try:
        res = (
            db.table("notifications")
            .update({"is_read": True, "read_at": now_iso})
            .eq("recipient_id", str(current_user.id))
            .eq("is_read", False)
            .execute()
        )
    except Exception as exc:
        raise translate_postgrest_error(exc, context="mark all notifications read") from exc

    return MarkAllReadResponse(updated_count=len(extract_rows(res)))


@router.patch(
    "/{notification_id}/read",
    response_model=NotificationResponse,
    dependencies=[Depends(rate_limit_write)],
    summary="Mark one notification as read",
)
def mark_notification_read(
    notification_id: UUID,
    current_user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_db),
) -> NotificationResponse:
    """Mark a single notification as read after verifying recipient ownership."""
    try:
        existing_res = (
            db.table("notifications")
            .select("*")
            .eq("id", str(notification_id))
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise translate_postgrest_error(exc, context="notification lookup") from exc

    existing_rows = extract_rows(existing_res)
    if not existing_rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Notification '{notification_id}' not found.",
        )

    existing = existing_rows[0]
    if str(existing.get("recipient_id")) != str(current_user.id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to modify this notification.",
        )

    if existing.get("is_read"):
        return NotificationResponse.model_validate(existing)

    now_iso = datetime.now(timezone.utc).isoformat()
    try:
        updated_res = (
            db.table("notifications")
            .update({"is_read": True, "read_at": now_iso})
            .eq("id", str(notification_id))
            .eq("recipient_id", str(current_user.id))
            .execute()
        )
    except Exception as exc:
        raise translate_postgrest_error(exc, context="mark notification read") from exc

    updated_rows = extract_rows(updated_res)
    if not updated_rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Notification '{notification_id}' not found.",
        )
    return NotificationResponse.model_validate(updated_rows[0])


@router.delete(
    "/{notification_id}",
    response_model=DeleteNotificationResponse,
    dependencies=[Depends(rate_limit_write)],
    summary="Delete a notification",
)
def delete_notification(
    notification_id: UUID,
    current_user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_db),
) -> DeleteNotificationResponse:
    """Delete a notification belonging to the authenticated user."""
    try:
        existing_res = (
            db.table("notifications")
            .select("id,recipient_id")
            .eq("id", str(notification_id))
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise translate_postgrest_error(exc, context="notification lookup") from exc

    existing_rows = extract_rows(existing_res)
    if not existing_rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Notification '{notification_id}' not found.",
        )

    if str(existing_rows[0].get("recipient_id")) != str(current_user.id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to delete this notification.",
        )

    try:
        res = (
            db.table("notifications")
            .delete()
            .eq("id", str(notification_id))
            .eq("recipient_id", str(current_user.id))
            .execute()
        )
    except Exception as exc:
        raise translate_postgrest_error(exc, context="notification deletion") from exc

    if not extract_rows(res):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Notification '{notification_id}' not found.",
        )
    return DeleteNotificationResponse(id=notification_id)
