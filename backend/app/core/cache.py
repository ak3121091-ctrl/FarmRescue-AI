"""Thread-safe short-TTL cache strictly for public, non-sensitive marketplace reads."""

from __future__ import annotations

import copy
from threading import Lock
import time
from typing import Any


class PublicTTLCache:
    """In-memory TTL cache for public marketplace listings (never user-private data)."""

    def __init__(self, max_entries: int = 256) -> None:
        self._max_entries = max_entries
        self._lock = Lock()
        self._entries: dict[str, tuple[float, Any]] = {}

    def get(self, key: str) -> Any | None:
        """Return a deep copy of a cached public value if not expired."""
        now = time.monotonic()
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                return None
            expires_at, value = entry
            if now >= expires_at:
                self._entries.pop(key, None)
                return None
            return copy.deepcopy(value)

    def set(self, key: str, value: Any, ttl_seconds: float) -> None:
        """Store a deep copy of public data with a bounded TTL."""
        if ttl_seconds <= 0:
            return
        expires_at = time.monotonic() + ttl_seconds
        with self._lock:
            if len(self._entries) >= self._max_entries:
                # Evict expired entries first, then oldest entry
                now = time.monotonic()
                expired = [k for k, (exp, _) in self._entries.items() if now >= exp]
                for k in expired:
                    self._entries.pop(k, None)
                if len(self._entries) >= self._max_entries:
                    oldest_key = next(iter(self._entries))
                    self._entries.pop(oldest_key, None)
            self._entries[key] = (expires_at, copy.deepcopy(value))

    def invalidate_prefix(self, prefix: str) -> None:
        """Invalidate all keys sharing a prefix."""
        with self._lock:
            keys = [k for k in self._entries if k.startswith(prefix)]
            for k in keys:
                self._entries.pop(k, None)

    def clear(self) -> None:
        """Clear all cached entries."""
        with self._lock:
            self._entries.clear()


_public_cache = PublicTTLCache()


def get_public_cache() -> PublicTTLCache:
    """Return the shared public cache singleton."""
    return _public_cache
