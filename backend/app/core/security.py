"""Request size limits, security headers, and sliding-window rate limiting."""

from __future__ import annotations

from collections import deque
import ipaddress
import logging
from threading import Lock
import time
from typing import Callable

from fastapi import Depends, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint

from app.core.config import Settings, get_settings

logger = logging.getLogger(__name__)


class SlidingWindowRateLimiter:
    """Thread-safe in-memory sliding-window rate limiter per (bucket, client_key)."""

    def __init__(self, max_buckets: int = 20000) -> None:
        self._lock = Lock()
        self._buckets: dict[str, deque[float]] = {}
        self._max_buckets = max_buckets

    def check(self, key: str, limit: int, window_seconds: float = 60.0) -> tuple[bool, int]:
        """Record a hit and return (allowed, retry_after_seconds)."""
        if limit <= 0:
            return True, 0
        now = time.monotonic()
        cutoff = now - window_seconds

        with self._lock:
            if key not in self._buckets and len(self._buckets) >= self._max_buckets:
                # Prune stale empty buckets to keep memory bounded under load
                stale = [
                    k
                    for k, dq in self._buckets.items()
                    if not dq or dq[-1] < cutoff
                ]
                for k in stale:
                    self._buckets.pop(k, None)
                if len(self._buckets) >= self._max_buckets:
                    oldest = next(iter(self._buckets))
                    self._buckets.pop(oldest, None)

            dq = self._buckets.setdefault(key, deque())
            while dq and dq[0] <= cutoff:
                dq.popleft()

            if len(dq) >= limit:
                retry_after = max(1, int(window_seconds - (now - dq[0])) + 1)
                return False, retry_after

            dq.append(now)
            return True, 0

    def reset(self) -> None:
        """Reset all tracked counters (useful in isolated test runs)."""
        with self._lock:
            self._buckets.clear()


_rate_limiter = SlidingWindowRateLimiter()


def get_rate_limiter() -> SlidingWindowRateLimiter:
    """Return shared rate limiter singleton."""
    return _rate_limiter


def _is_trusted_proxy(ip_str: str, trusted_cidrs: list[str]) -> bool:
    """Return True only when the immediate TCP peer belongs to configured proxy CIDRs."""
    if not ip_str or not trusted_cidrs:
        return False
    try:
        ip_obj = ipaddress.ip_address(ip_str)
    except ValueError:
        return False

    for raw_cidr in trusted_cidrs:
        try:
            network = ipaddress.ip_network(raw_cidr, strict=False)
        except ValueError:
            continue
        if ip_obj in network:
            return True
    return False


def _resolve_client_key(request: Request, scope: str, settings: Settings) -> str:
    """Identify caller without trusting spoofable X-Forwarded-For from untrusted peers."""
    peer_host = request.client.host if request.client else "unknown"
    client_host = peer_host

    if _is_trusted_proxy(peer_host, settings.trusted_proxy_cidrs):
        forwarded_raw = request.headers.get("x-forwarded-for", "")
        if forwarded_raw:
            hops = [hop.strip() for hop in forwarded_raw.split(",") if hop.strip()]
            for hop in reversed(hops):
                try:
                    ipaddress.ip_address(hop)
                except ValueError:
                    continue
                if not _is_trusted_proxy(hop, settings.trusted_proxy_cidrs):
                    client_host = hop
                    break

    # Partition authenticated vs anonymous callers safely without storing raw tokens
    auth_header = request.headers.get("authorization", "")
    token_marker = f"auth:{hash(auth_header)}" if auth_header else "anon"
    return f"{scope}:{client_host}:{token_marker}"


def make_rate_limit_dependency(
    scope: str,
    limit_selector: Callable[[Settings], int],
    window_seconds: float = 60.0,
) -> Callable[[Request, Settings], None]:
    """Build a FastAPI dependency enforcing per-scope sliding-window rate limits."""

    def _enforce_rate_limit(
        request: Request,
        settings: Settings = Depends(get_settings),
    ) -> None:
        if not settings.rate_limit_enabled:
            return

        limit = limit_selector(settings)
        key = _resolve_client_key(request, scope, settings)
        allowed, retry_after = _rate_limiter.check(
            key=key,
            limit=limit,
            window_seconds=window_seconds,
        )
        if not allowed:
            logger.warning("Rate limit exceeded on scope=%s", scope)
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many requests. Please slow down and try again shortly.",
                headers={"Retry-After": str(retry_after)},
            )

    return _enforce_rate_limit


rate_limit_write = make_rate_limit_dependency(
    scope="write",
    limit_selector=lambda s: s.rate_limit_write_per_minute,
)
rate_limit_ai = make_rate_limit_dependency(
    scope="ai",
    limit_selector=lambda s: s.rate_limit_ai_per_minute,
)
rate_limit_matching = make_rate_limit_dependency(
    scope="matching",
    limit_selector=lambda s: s.rate_limit_matching_per_minute,
)
rate_limit_read = make_rate_limit_dependency(
    scope="read",
    limit_selector=lambda s: s.rate_limit_default_per_minute,
)


class RequestBodyLimitMiddleware(BaseHTTPMiddleware):
    """Reject oversized HTTP request payloads cleanly with HTTP 413."""

    def __init__(self, app: object, max_bytes: int = 1_048_576) -> None:
        super().__init__(app)  # type: ignore[arg-type]
        self.max_bytes = max_bytes

    async def dispatch(
        self,
        request: Request,
        call_next: RequestResponseEndpoint,
    ) -> Response:
        content_length = request.headers.get("content-length")
        if content_length is not None:
            try:
                if int(content_length) > self.max_bytes:
                    return JSONResponse(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        content={
                            "error": "payload_too_large",
                            "detail": f"Request payload exceeds maximum limit of {self.max_bytes} bytes.",
                        },
                    )
            except ValueError:
                return JSONResponse(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    content={
                        "error": "invalid_content_length",
                        "detail": "Invalid Content-Length header.",
                    },
                )

        if request.method in {"POST", "PUT", "PATCH"}:
            body = await request.body()
            if len(body) > self.max_bytes:
                return JSONResponse(
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    content={
                        "error": "payload_too_large",
                        "detail": f"Request payload exceeds maximum limit of {self.max_bytes} bytes.",
                    },
                )

        return await call_next(request)


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Attach standard HTTP security headers and prevent caching of private responses."""

    async def dispatch(
        self,
        request: Request,
        call_next: RequestResponseEndpoint,
    ) -> Response:
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault(
            "Permissions-Policy",
            "camera=(), microphone=(), geolocation=()",
        )

        path = request.url.path
        if (
            path.startswith("/api/orders")
            or path.startswith("/api/notifications")
            or "authorization" in request.headers
        ):
            response.headers["Cache-Control"] = "no-store, private"

        return response
