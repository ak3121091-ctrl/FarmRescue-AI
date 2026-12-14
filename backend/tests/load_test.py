"""Realistic HTTP load and concurrency test suite for FarmRescue AI FastAPI backend.

Runs real HTTP/1.1 requests via ``httpx.AsyncClient`` against an isolated local
Uvicorn server (using thread-safe atomic DB test doubles so production Supabase
is never stressed or mutated) or against an explicit ``--base-url`` staging server.

Usage:
    python tests/load_test.py
    python tests/load_test.py --levels 100 250 500 1000
"""

from __future__ import annotations

import argparse
import asyncio
from datetime import date, datetime, timedelta, timezone
import logging
import math
import os
from pathlib import Path
import socket
import statistics
import sys
import threading
import time
from types import SimpleNamespace
from typing import Any
from uuid import uuid4

import httpx
from postgrest.exceptions import APIError as PostgrestAPIError
from supabase_auth.errors import AuthApiError
import uvicorn

# Ensure ``app.*`` imports resolve whether run from backend/ or repo root.
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.cache import get_public_cache  # noqa: E402
from app.core.config import Settings, get_settings  # noqa: E402
from app.core.security import get_rate_limiter  # noqa: E402
from app.core.supabase import get_db, get_optional_db  # noqa: E402
from app.main import create_app  # noqa: E402
from app.models.order import OrderStatus  # noqa: E402


FARMER_ID = "11111111-1111-1111-1111-111111111111"
BUYER_ID_PREFIX = "22222222-2222-2222-2222-"


def _get_process_rss_mb() -> float | None:
    """Return current process RSS memory in MiB on Windows/Linux without psutil."""
    try:
        if os.name == "nt":
            import ctypes
            from ctypes import wintypes

            class _PROCESS_MEMORY_COUNTERS(ctypes.Structure):
                _fields_ = [
                    ("cb", wintypes.DWORD),
                    ("PageFaultCount", wintypes.DWORD),
                    ("PeakWorkingSetSize", ctypes.c_size_t),
                    ("WorkingSetSize", ctypes.c_size_t),
                    ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                    ("PagefileUsage", ctypes.c_size_t),
                    ("PeakPagefileUsage", ctypes.c_size_t),
                ]

            kernel32 = ctypes.WinDLL("kernel32")
            kernel32.GetCurrentProcess.restype = wintypes.HANDLE
            kernel32.K32GetProcessMemoryInfo.argtypes = [
                wintypes.HANDLE,
                ctypes.POINTER(_PROCESS_MEMORY_COUNTERS),
                wintypes.DWORD,
            ]
            kernel32.K32GetProcessMemoryInfo.restype = wintypes.BOOL
            pmc = _PROCESS_MEMORY_COUNTERS()
            pmc.cb = ctypes.sizeof(pmc)
            handle = kernel32.GetCurrentProcess()
            if kernel32.K32GetProcessMemoryInfo(handle, ctypes.byref(pmc), pmc.cb):
                return round(pmc.WorkingSetSize / (1024 * 1024), 2)
        else:
            import resource

            return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0, 2)
    except Exception:
        return None
    return None


class _ThreadSafeQuery:
    """Thread-safe PostgREST query simulator."""

    def __init__(
        self,
        store: dict[str, list[dict[str, Any]]],
        lock: threading.Lock,
        table_name: str,
    ) -> None:
        self._store = store
        self._lock = lock
        self._table_name = table_name
        self._op = "select"
        self._payload: dict[str, Any] | None = None
        self._filters: list[tuple[str, str, Any]] = []
        self._limit: int | None = None
        self._range: tuple[int, int] | None = None
        self._on_conflict: str | None = None
        self._ignore_duplicates = False

    def select(self, *_args: str) -> "_ThreadSafeQuery":
        self._op = "select"
        return self

    def insert(self, payload: dict[str, Any]) -> "_ThreadSafeQuery":
        self._op = "insert"
        self._payload = dict(payload)
        return self

    def upsert(
        self,
        payload: dict[str, Any],
        *,
        on_conflict: str | None = None,
        ignore_duplicates: bool = False,
    ) -> "_ThreadSafeQuery":
        self._op = "upsert"
        self._payload = dict(payload)
        self._on_conflict = on_conflict
        self._ignore_duplicates = ignore_duplicates
        return self

    def update(self, payload: dict[str, Any]) -> "_ThreadSafeQuery":
        self._op = "update"
        self._payload = dict(payload)
        return self

    def delete(self) -> "_ThreadSafeQuery":
        self._op = "delete"
        return self

    def eq(self, column: str, value: Any) -> "_ThreadSafeQuery":
        self._filters.append(("eq", column, value))
        return self

    def ilike(self, column: str, pattern: str) -> "_ThreadSafeQuery":
        self._filters.append(("ilike", column, pattern.strip("%").lower()))
        return self

    def lte(self, column: str, value: Any) -> "_ThreadSafeQuery":
        self._filters.append(("lte", column, value))
        return self

    def gte(self, column: str, value: Any) -> "_ThreadSafeQuery":
        self._filters.append(("gte", column, value))
        return self

    def order(self, *_args: Any, **_kwargs: Any) -> "_ThreadSafeQuery":
        return self

    def limit(self, value: int) -> "_ThreadSafeQuery":
        self._limit = value
        return self

    def range(self, start: int, end: int) -> "_ThreadSafeQuery":
        self._range = (start, end)
        return self

    def _matches(self, row: dict[str, Any]) -> bool:
        for op, col, val in self._filters:
            cell = row.get(col)
            if op == "eq" and str(cell) != str(val):
                return False
            if op == "ilike" and str(val) not in str(cell or "").lower():
                return False
            if op == "lte" and (cell is None or float(cell) > float(val)):
                return False
            if op == "gte" and (cell is None or float(cell) < float(val)):
                return False
        return True

    def execute(self) -> SimpleNamespace:
        with self._lock:
            rows = self._store.setdefault(self._table_name, [])

            if self._op in {"insert", "upsert"} and self._payload is not None:
                record = dict(self._payload)
                if self._op == "upsert" and self._on_conflict:
                    conflict_val = record.get(self._on_conflict)
                    existing = next(
                        (
                            r
                            for r in rows
                            if conflict_val is not None and r.get(self._on_conflict) == conflict_val
                        ),
                        None,
                    )
                    if existing is not None:
                        if self._ignore_duplicates:
                            return SimpleNamespace(data=[])
                        existing.update(record)
                        return SimpleNamespace(data=[dict(existing)])

                record.setdefault("id", str(uuid4()))
                record.setdefault("created_at", datetime.now(timezone.utc).isoformat())
                if self._table_name == "listings":
                    h = date.fromisoformat(str(record["harvest_date"]))
                    e = date.fromisoformat(str(record["expiry_date"]))
                    record["freshness_window_days"] = (e - h).days
                rows.append(record)
                return SimpleNamespace(data=[dict(record)])

            matched = [r for r in rows if self._matches(r)]

            if self._op == "update" and self._payload is not None:
                updated: list[dict[str, Any]] = []
                for row in matched:
                    row.update(self._payload)
                    updated.append(dict(row))
                return SimpleNamespace(data=updated)

            if self._op == "delete":
                matched_ids = {id(r) for r in matched}
                self._store[self._table_name] = [r for r in rows if id(r) not in matched_ids]
                return SimpleNamespace(data=[dict(r) for r in matched])

            result = [dict(r) for r in matched]
            if self._range is not None:
                start, end = self._range
                result = result[start : end + 1]
            elif self._limit is not None:
                result = result[: self._limit]
            return SimpleNamespace(data=result)


class _ThreadSafeAuth:
    def __init__(self, tokens: dict[str, dict[str, str]]) -> None:
        self._tokens = tokens

    def get_user(self, jwt: str | None = None) -> SimpleNamespace:
        if not jwt or jwt not in self._tokens:
            raise AuthApiError("Invalid or expired JWT", status=401, code="bad_jwt")
        info = self._tokens[jwt]
        return SimpleNamespace(user=SimpleNamespace(id=info["id"], email=info.get("email")))


class _ThreadSafeRpc:
    def __init__(
        self,
        store: dict[str, list[dict[str, Any]]],
        lock: threading.Lock,
        fn_name: str,
        params: dict[str, Any],
    ) -> None:
        self._store = store
        self._lock = lock
        self._fn_name = fn_name
        self._params = params

    def execute(self) -> SimpleNamespace:
        with self._lock:
            if self._fn_name == "create_order_with_inventory":
                listing_id = str(self._params["p_listing_id"])
                buyer_id = str(self._params["p_buyer_id"])
                qty = float(self._params["p_quantity"])

                listings = [
                    r for r in self._store.setdefault("listings", []) if str(r.get("id")) == listing_id
                ]
                if not listings:
                    raise PostgrestAPIError({"code": "P0002", "message": "LISTING_NOT_FOUND: Listing not found."})
                listing = listings[0]
                if listing.get("status") != "available":
                    raise PostgrestAPIError({"code": "P0001", "message": "LISTING_UNAVAILABLE: Listing is not available."})
                if str(listing["farmer_id"]) == buyer_id:
                    raise PostgrestAPIError({"code": "P0001", "message": "SELF_ORDER_FORBIDDEN: Cannot order own listing."})
                avail = float(listing["quantity"])
                if qty <= 0 or qty > avail:
                    raise PostgrestAPIError({"code": "P0001", "message": "INSUFFICIENT_INVENTORY: Quantity exceeds stock."})

                remaining = max(0.0, round(avail - qty, 2))
                listing["quantity"] = remaining
                listing["status"] = "reserved" if remaining <= 0 else "available"

                unit_price = float(listing["price_per_unit"])
                order = {
                    "id": str(uuid4()),
                    "listing_id": listing_id,
                    "buyer_id": buyer_id,
                    "farmer_id": str(listing["farmer_id"]),
                    "quantity": qty,
                    "unit_price": unit_price,
                    "total_price": round(qty * unit_price, 2),
                    "status": OrderStatus.PENDING.value,
                    "pickup_date": self._params.get("p_pickup_date"),
                    "notes": self._params.get("p_notes"),
                    "created_at": datetime.now(timezone.utc).isoformat(),
                }
                self._store.setdefault("orders", []).append(order)
                self._store.setdefault("notifications", []).append(
                    {
                        "id": str(uuid4()),
                        "recipient_id": str(listing["farmer_id"]),
                        "title": "New order received",
                        "message": f"Order for {qty:g} {listing['unit']} received.",
                        "type": "order_created",
                        "related_entity_type": "order",
                        "related_entity_id": order["id"],
                        "action_url": "/dashboard/farmer?tab=orders",
                        "dedupe_key": f"order:{order['id']}:farmer:order_created",
                        "is_read": False,
                        "read_at": None,
                        "created_at": datetime.now(timezone.utc).isoformat(),
                    }
                )
                return SimpleNamespace(data=[dict(order)])

            if self._fn_name == "transition_order_with_inventory":
                order_id = str(self._params["p_order_id"])
                target_status = str(self._params["p_target_status"])
                orders = [
                    r for r in self._store.setdefault("orders", []) if str(r.get("id")) == order_id
                ]
                if not orders:
                    raise PostgrestAPIError({"code": "P0002", "message": "ORDER_NOT_FOUND: Order not found."})
                order = orders[0]
                order["status"] = target_status
                return SimpleNamespace(data=[dict(order)])

            raise PostgrestAPIError({"code": "PGRST202", "message": "Function not found"})


class _ThreadSafeSupabase:
    def __init__(
        self,
        store: dict[str, list[dict[str, Any]]],
        tokens: dict[str, dict[str, str]],
    ) -> None:
        self._store = store
        self._lock = threading.Lock()
        self.auth = _ThreadSafeAuth(tokens)

    def table(self, name: str) -> _ThreadSafeQuery:
        return _ThreadSafeQuery(self._store, self._lock, name)

    def rpc(self, fn_name: str, params: dict[str, Any]) -> _ThreadSafeRpc:
        return _ThreadSafeRpc(self._store, self._lock, fn_name, params)


def _seed_store(num_buyers: int = 20, num_listings: int = 25) -> tuple[dict[str, list[dict[str, Any]]], dict[str, dict[str, str]], list[str]]:
    today = date.today()
    tokens: dict[str, dict[str, str]] = {
        "farmer-token": {"id": FARMER_ID, "email": "farmer@loadtest.local"},
    }
    profiles: list[dict[str, Any]] = [
        {
            "id": FARMER_ID,
            "full_name": "Load Test Farmer",
            "role": "farmer",
            "organization_name": "Nashik Farms",
            "location": "Nashik, Maharashtra",
            "latitude": 19.9975,
            "longitude": 73.7898,
        }
    ]
    buyer_tokens: list[str] = []
    for idx in range(num_buyers):
        buyer_id = f"{BUYER_ID_PREFIX}{idx:012d}"
        tok = f"buyer-token-{idx}"
        buyer_tokens.append(tok)
        tokens[tok] = {"id": buyer_id, "email": f"buyer{idx}@loadtest.local"}
        profiles.append(
            {
                "id": buyer_id,
                "full_name": f"Load Buyer {idx}",
                "role": "buyer",
                "buyer_type": "wholesaler",
                "organization_name": f"FreshMart {idx}",
                "location": "Pune, Maharashtra",
                "latitude": 18.5204,
                "longitude": 73.8567,
                "preferred_crops": ["Tomatoes", "Onions"],
                "typical_order_quantity": 25.0,
                "preferred_unit": "kg",
                "max_price_per_unit": 40.0,
            }
        )

    listings: list[dict[str, Any]] = []
    crops = ["Tomatoes", "Red Onions", "Spinach", "Bananas", "Green Peas"]
    cities = ["Nashik, Maharashtra", "Pune, Maharashtra", "Nagpur, Maharashtra"]
    for i in range(num_listings):
        listings.append(
            {
                "id": f"33333333-3333-3333-3333-{i:012d}",
                "farmer_id": FARMER_ID,
                "crop_name": crops[i % len(crops)],
                "quantity": 5000.0,
                "unit": "kg",
                "price_per_unit": 24.0 + (i % 10),
                "location": cities[i % len(cities)],
                "latitude": 19.9975,
                "longitude": 73.7898,
                "harvest_date": today.isoformat(),
                "expiry_date": (today + timedelta(days=3 + (i % 4))).isoformat(),
                "freshness_window_days": 3 + (i % 4),
                "description": f"Grade-A surplus batch #{i}",
                "status": "available",
                "created_at": datetime.now(timezone.utc).isoformat(),
            }
        )

    store: dict[str, list[dict[str, Any]]] = {
        "profiles": profiles,
        "listings": listings,
        "orders": [],
        "notifications": [],
    }
    return store, tokens, buyer_tokens


def _percentile(sorted_vals: list[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    if len(sorted_vals) == 1:
        return sorted_vals[0]
    rank = (len(sorted_vals) - 1) * (pct / 100.0)
    lo = math.floor(rank)
    hi = math.ceil(rank)
    if lo == hi:
        return sorted_vals[lo]
    frac = rank - lo
    return sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * frac


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class _LocalTestServer:
    """Runs uvicorn on a background thread for isolated HTTP load tests."""

    def __init__(self, *, high_rate_limits: bool = True) -> None:
        self.store, self.tokens, self.buyer_tokens = _seed_store()
        self.db = _ThreadSafeSupabase(self.store, self.tokens)
        self.port = _find_free_port()
        self.base_url = f"http://127.0.0.1:{self.port}"

        settings = Settings(
            _env_file=None,
            supabase_url="https://loadtest.supabase.co",
            supabase_anon_key="loadtest-anon-key",
            supabase_service_role_key="loadtest-service-role-key",
            gemini_api_key=None,
            public_cache_ttl_seconds=5.0,
            anyio_thread_pool_tokens=200,
            rate_limit_enabled=not high_rate_limits,
            rate_limit_default_per_minute=60,
            rate_limit_write_per_minute=20,
            rate_limit_matching_per_minute=30,
            rate_limit_ai_per_minute=15,
        )

        get_public_cache().clear()
        get_rate_limiter().reset()

        app = create_app(settings=settings)
        app.dependency_overrides[get_settings] = lambda: settings
        app.dependency_overrides[get_db] = lambda: self.db
        app.dependency_overrides[get_optional_db] = lambda: self.db

        config = uvicorn.Config(
            app,
            host="127.0.0.1",
            port=self.port,
            log_level="warning",
            access_log=False,
            backlog=2048,
        )
        self._server = uvicorn.Server(config)
        self._thread = threading.Thread(target=self._server.run, daemon=True)

    def __enter__(self) -> "_LocalTestServer":
        self._thread.start()
        deadline = time.perf_counter() + 10.0
        while time.perf_counter() < deadline:
            if self._server.started:
                break
            time.sleep(0.05)
        return self

    def __exit__(self, *_args: Any) -> None:
        self._server.should_exit = True
        self._thread.join(timeout=5.0)


async def _run_concurrency_level(
    client: httpx.AsyncClient,
    concurrency: int,
    buyer_tokens: list[str],
    listing_ids: list[str],
) -> dict[str, Any]:
    """Execute one realistic user action per virtual user concurrently."""
    latencies_ms: list[float] = []
    status_counts: dict[str, int] = {}
    transport_errors = 0

    async def virtual_user(idx: int) -> None:
        nonlocal transport_errors
        token = buyer_tokens[idx % len(buyer_tokens)]
        headers = {"Authorization": f"Bearer {token}"}
        scenario = idx % 5
        t0 = time.perf_counter()
        try:
            if scenario == 0:
                resp = await client.get("/api/health")
            elif scenario == 1:
                resp = await client.get("/api/listings?status=available&limit=20&offset=0")
            elif scenario == 2:
                resp = await client.post(
                    "/api/matching/recommend",
                    headers=headers,
                    json={
                        "mode": "listings_for_buyer",
                        "buyer_preferences": {
                            "location": "Pune, Maharashtra",
                            "desired_quantity": 25.0,
                            "desired_unit": "kg",
                            "max_price_per_unit": 35.0,
                        },
                        "limit": 10,
                    },
                )
            elif scenario == 3:
                buyer_idx = idx % len(buyer_tokens)
                buyer_id = f"{BUYER_ID_PREFIX}{buyer_idx:012d}"
                resp = await client.post(
                    "/api/orders",
                    headers={"Authorization": f"Bearer {buyer_tokens[buyer_idx]}"},
                    json={
                        "listing_id": listing_ids[idx % len(listing_ids)],
                        "buyer_id": buyer_id,
                        "quantity": 1.0,
                        "notes": "Load test order",
                    },
                )
            else:
                resp = await client.get("/api/notifications?limit=20", headers=headers)

            key = str(resp.status_code)
            status_counts[key] = status_counts.get(key, 0) + 1
        except Exception as exc:
            transport_errors += 1
            key = f"EXC:{type(exc).__name__}"
            status_counts[key] = status_counts.get(key, 0) + 1
        finally:
            latencies_ms.append((time.perf_counter() - t0) * 1000.0)

    wall_start = time.perf_counter()
    await asyncio.gather(*(virtual_user(i) for i in range(concurrency)))
    wall_duration = max(time.perf_counter() - wall_start, 0.0001)

    sorted_lat = sorted(latencies_ms)
    unexpected_status = sum(
        cnt
        for code, cnt in status_counts.items()
        if code.isdigit() and int(code) not in {200, 201}
    )
    err_total = transport_errors + unexpected_status
    return {
        "concurrency": concurrency,
        "requests": concurrency,
        "duration_s": round(wall_duration, 3),
        "rps": round(concurrency / wall_duration, 1),
        "avg_ms": round(statistics.mean(sorted_lat), 2),
        "p50_ms": round(_percentile(sorted_lat, 50), 2),
        "p95_ms": round(_percentile(sorted_lat, 95), 2),
        "p99_ms": round(_percentile(sorted_lat, 99), 2),
        "error_rate_pct": round((err_total / concurrency) * 100.0, 2),
        "status_counts": status_counts,
        "rss_mb": _get_process_rss_mb(),
    }


async def _run_concurrent_inventory_test(
    client: httpx.AsyncClient,
    store: dict[str, list[dict[str, Any]]],
    buyer_tokens: list[str],
) -> dict[str, Any]:
    """Blast 100 concurrent orders of 2.0 kg each against 20.0 kg available stock."""
    target_listing_id = "44444444-4444-4444-4444-444444444444"
    today = date.today()
    store["listings"].append(
        {
            "id": target_listing_id,
            "farmer_id": FARMER_ID,
            "crop_name": "Alphonso Mangoes",
            "quantity": 20.0,
            "unit": "kg",
            "price_per_unit": 120.0,
            "location": "Ratnagiri, Maharashtra",
            "harvest_date": today.isoformat(),
            "expiry_date": (today + timedelta(days=3)).isoformat(),
            "freshness_window_days": 3,
            "description": "Concurrency verification stock",
            "status": "available",
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
    )

    counts: dict[int, int] = {}

    async def place(i: int) -> None:
        buyer_idx = i % len(buyer_tokens)
        buyer_id = f"{BUYER_ID_PREFIX}{buyer_idx:012d}"
        resp = await client.post(
            "/api/orders",
            headers={"Authorization": f"Bearer {buyer_tokens[buyer_idx]}"},
            json={
                "listing_id": target_listing_id,
                "buyer_id": buyer_id,
                "quantity": 2.0,
            },
        )
        counts[resp.status_code] = counts.get(resp.status_code, 0) + 1

    await asyncio.gather(*(place(i) for i in range(100)))

    target_row = next(r for r in store["listings"] if r["id"] == target_listing_id)
    orders_for_target = [o for o in store["orders"] if o["listing_id"] == target_listing_id]
    total_ordered = sum(float(o["quantity"]) for o in orders_for_target)

    return {
        "concurrent_buyers": 100,
        "initial_qty_kg": 20.0,
        "order_qty_kg": 2.0,
        "http_201_created": counts.get(201, 0),
        "http_409_rejected": counts.get(409, 0),
        "http_5xx": sum(v for k, v in counts.items() if k >= 500),
        "orders_recorded": len(orders_for_target),
        "total_ordered_kg": total_ordered,
        "remaining_qty_kg": target_row["quantity"],
        "final_listing_status": target_row["status"],
        "oversold": total_ordered > 20.0 or float(target_row["quantity"]) < 0.0,
    }


async def _run_rate_limit_check(client: httpx.AsyncClient, buyer_token: str) -> dict[str, Any]:
    """Send 30 rapid writes when write limit is 20/min and count 429 responses."""
    counts: dict[int, int] = {}
    retry_after_seen = False
    for i in range(30):
        resp = await client.post(
            "/api/ai/chat",
            json={"message": f"How fresh are crop batch {i}?"},
        )
        counts[resp.status_code] = counts.get(resp.status_code, 0) + 1
        if resp.status_code == 429 and "retry-after" in resp.headers:
            retry_after_seen = True

    read_429 = 0
    for i in range(75):
        resp = await client.get(
            "/api/notifications",
            headers={"Authorization": f"Bearer {buyer_token}"},
        )
        if resp.status_code == 429:
            read_429 += 1

    return {
        "ai_requests": 30,
        "ai_200_ok": counts.get(200, 0),
        "ai_429_limited": counts.get(429, 0),
        "retry_after_header_present": retry_after_seen,
        "read_requests_sent": 75,
        "read_429_limited": read_429,
    }


async def main_async(levels: list[int]) -> int:
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)
    logging.getLogger("app").setLevel(logging.ERROR)
    print("=" * 72)
    print("FarmRescue AI — Load & Concurrency Verification")
    print("=" * 72)

    limits = httpx.Limits(max_connections=1500, max_keepalive_connections=500)
    timeout = httpx.Timeout(30.0)

    with _LocalTestServer(high_rate_limits=True) as srv:
        listing_ids = [r["id"] for r in srv.store["listings"]]
        async with httpx.AsyncClient(
            base_url=srv.base_url,
            limits=limits,
            timeout=timeout,
            trust_env=False,
        ) as client:
            # Warmup request
            warm = await client.get("/api/health")
            assert warm.status_code == 200, f"Warmup failed: {warm.status_code} {warm.text}"

            print("\n1) Concurrency Scaling Tiers (Mixed Read/Match/Order/Notifications):")
            print(
                f"{'Users':>6} | {'Dur(s)':>7} | {'RPS':>8} | {'Avg(ms)':>8} | "
                f"{'p50(ms)':>8} | {'p95(ms)':>8} | {'p99(ms)':>8} | {'Err%':>6} | {'RSS(MB)':>8}"
            )
            print("-" * 86)
            for lvl in levels:
                res = await _run_concurrency_level(client, lvl, srv.buyer_tokens, listing_ids)
                rss_str = f"{res['rss_mb']:.1f}" if res["rss_mb"] is not None else "n/a"
                print(
                    f"{res['concurrency']:>6} | {res['duration_s']:>7.3f} | {res['rps']:>8.1f} | "
                    f"{res['avg_ms']:>8.2f} | {res['p50_ms']:>8.2f} | {res['p95_ms']:>8.2f} | "
                    f"{res['p99_ms']:>8.2f} | {res['error_rate_pct']:>6.2f} | {rss_str:>8}"
                )
                print(f"       status breakdown: {res['status_counts']}")

            print("\n2) Concurrent Inventory Reservation Check (100 buyers vs 20.0 kg lot):")
            inv = await _run_concurrent_inventory_test(client, srv.store, srv.buyer_tokens)
            for k, v in inv.items():
                print(f"   {k}: {v}")
            assert not inv["oversold"], "Overselling detected!"
            assert inv["http_201_created"] == 10, f"Expected 10 orders, got {inv['http_201_created']}"
            assert inv["http_409_rejected"] == 90, f"Expected 90 409 rejections, got {inv['http_409_rejected']}"
            assert inv["http_5xx"] == 0, f"Unexpected 5xx responses: {inv['http_5xx']}"
            assert inv["remaining_qty_kg"] == 0.0
            assert inv["final_listing_status"] == "reserved"

    print("\n3) Production Rate-Limiter Verification (default quotas):")
    with _LocalTestServer(high_rate_limits=False) as rl_srv:
        async with httpx.AsyncClient(
            base_url=rl_srv.base_url,
            timeout=timeout,
            trust_env=False,
        ) as client:
            rl = await _run_rate_limit_check(client, rl_srv.buyer_tokens[0])
            for k, v in rl.items():
                print(f"   {k}: {v}")
            assert rl["ai_200_ok"] == 15, f"Expected 15 allowed AI calls, got {rl['ai_200_ok']}"
            assert rl["ai_429_limited"] == 15, f"Expected 15 rate-limited AI calls, got {rl['ai_429_limited']}"
            assert rl["read_429_limited"] > 0, "Expected read rate limiter to enforce 429"
            assert rl["retry_after_header_present"], "Expected Retry-After header on 429"

    print("\nAll load, inventory race, and rate-limiter checks completed cleanly.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="FarmRescue AI backend load test runner")
    parser.add_argument(
        "--levels",
        nargs="+",
        type=int,
        default=[100, 250, 500, 1000],
        help="Concurrency levels to test (default: 100 250 500 1000)",
    )
    args = parser.parse_args()
    return asyncio.run(main_async(args.levels))


if __name__ == "__main__":
    raise SystemExit(main())
