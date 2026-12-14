"""Supabase Auth bearer token verification and role-based access dependencies."""

from __future__ import annotations

import logging
from uuid import UUID

from fastapi import Depends, HTTPException, Security, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel
from supabase import Client
from supabase_auth.errors import AuthError, AuthRetryableError

from app.core.supabase import extract_rows, get_db, translate_postgrest_error
from app.models.user import UserRole

logger = logging.getLogger(__name__)

# auto_error=False ensures missing/malformed headers deterministically return HTTP 401
_bearer_scheme = HTTPBearer(auto_error=False)

_UNAUTHORIZED_HEADERS = {"WWW-Authenticate": "Bearer"}


class AuthenticatedUser(BaseModel):
    """Verified Supabase user and database profile role."""

    id: UUID
    email: str | None = None
    role: UserRole


def _verify_credentials(
    credentials: HTTPAuthorizationCredentials,
    db: Client,
) -> AuthenticatedUser:
    """Verify non-empty Bearer credentials via Supabase Auth and load profile role."""
    if credentials.scheme.lower() != "bearer" or not credentials.credentials.strip():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid Authorization Bearer token.",
            headers=_UNAUTHORIZED_HEADERS,
        )

    token = credentials.credentials.strip()

    try:
        user_response = db.auth.get_user(token)
    except AuthRetryableError as exc:
        logger.warning("Transient Supabase Auth error during token verification (%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication service is temporarily unavailable.",
        ) from exc
    except AuthError as exc:
        logger.warning("Rejected Supabase access token (%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired Supabase access token.",
            headers=_UNAUTHORIZED_HEADERS,
        ) from exc
    except Exception as exc:
        logger.exception("Unexpected error during Supabase token verification (%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate Supabase access token.",
            headers=_UNAUTHORIZED_HEADERS,
        ) from exc

    auth_user = getattr(user_response, "user", None) if user_response is not None else None
    raw_user_id = getattr(auth_user, "id", None) if auth_user is not None else None
    if not raw_user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired Supabase access token.",
            headers=_UNAUTHORIZED_HEADERS,
        )

    try:
        user_id = UUID(str(raw_user_id))
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authenticated user identifier is invalid.",
            headers=_UNAUTHORIZED_HEADERS,
        ) from exc

    try:
        profile_res = (
            db.table("profiles")
            .select("id,email,role")
            .eq("id", str(user_id))
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise translate_postgrest_error(exc, context="profile role verification") from exc

    profile_rows = extract_rows(profile_res)
    if not profile_rows:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User profile not found. Complete profile registration before performing this action.",
        )

    profile = profile_rows[0]
    try:
        role = UserRole(str(profile.get("role", "")))
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User profile does not have a valid role assigned.",
        ) from exc

    return AuthenticatedUser(
        id=user_id,
        email=profile.get("email") or getattr(auth_user, "email", None),
        role=role,
    )


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Security(_bearer_scheme),
    db: Client = Depends(get_db),
) -> AuthenticatedUser:
    """Require and verify a Supabase access token and load the user's profile role."""
    if credentials is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid Authorization Bearer token.",
            headers=_UNAUTHORIZED_HEADERS,
        )
    return _verify_credentials(credentials, db)


def get_optional_current_user(
    credentials: HTTPAuthorizationCredentials | None = Security(_bearer_scheme),
    db: Client = Depends(get_db),
) -> AuthenticatedUser | None:
    """Verify Bearer token when provided, or return None for anonymous requests."""
    if credentials is None:
        return None
    return _verify_credentials(credentials, db)


def get_optional_bearer_credentials(
    credentials: HTTPAuthorizationCredentials | None = Security(_bearer_scheme),
) -> HTTPAuthorizationCredentials | None:
    """Extract optional Bearer credentials without requiring a database connection."""
    return credentials


def verify_optional_credentials(
    credentials: HTTPAuthorizationCredentials | None,
    db: Client,
) -> AuthenticatedUser | None:
    """Verify optional credentials against a supplied Supabase client."""
    if credentials is None:
        return None
    return _verify_credentials(credentials, db)


def require_farmer(
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> AuthenticatedUser:
    """Ensure the authenticated Supabase user holds the 'farmer' role."""
    if current_user.role != UserRole.FARMER:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only users with the 'farmer' role are permitted to perform this action.",
        )
    return current_user


def require_buyer(
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> AuthenticatedUser:
    """Ensure the authenticated Supabase user holds the 'buyer' role."""
    if current_user.role != UserRole.BUYER:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only users with the 'buyer' role are permitted to perform this action.",
        )
    return current_user
