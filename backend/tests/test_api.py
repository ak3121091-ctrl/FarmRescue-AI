"""Backend unit and API integration tests (with isolated test doubles for DB)."""

from __future__ import annotations

from datetime import date, timedelta
import logging
from types import SimpleNamespace
from uuid import uuid4

from fastapi.testclient import TestClient
from postgrest.exceptions import APIError as PostgrestAPIError
from supabase_auth.errors import AuthApiError

from app.core.config import Settings, get_settings
from app.core.supabase import get_db, get_optional_db, translate_postgrest_error
from app.main import create_app
from app.models.order import ALLOWED_ORDER_TRANSITIONS, OrderStatus
from app.models.user import BuyerPreferences, ProfileResponse
from app.services.matching_service import (
    FRESHNESS_WEIGHT,
    LOCATION_WEIGHT,
    PRICE_WEIGHT,
    QUANTITY_WEIGHT,
    evaluate_pair,
)


class _InMemoryTableQuery:
    """Minimal PostgREST-like query double for testing FastAPI routes without live Supabase."""

    def __init__(self, store: dict[str, list[dict]], table_name: str) -> None:
        self._store = store
        self._table_name = table_name
        self._op = "select"
        self._payload: dict | None = None
        self._filters: list[tuple[str, str, object]] = []
        self._limit: int | None = None
        self._range: tuple[int, int] | None = None

    def select(self, *_args: str) -> "_InMemoryTableQuery":
        self._op = "select"
        return self

    def insert(self, payload: dict) -> "_InMemoryTableQuery":
        self._op = "insert"
        self._payload = dict(payload)
        return self

    def update(self, payload: dict) -> "_InMemoryTableQuery":
        self._op = "update"
        self._payload = dict(payload)
        return self

    def delete(self) -> "_InMemoryTableQuery":
        self._op = "delete"
        return self

    def eq(self, column: str, value: object) -> "_InMemoryTableQuery":
        self._filters.append(("eq", column, value))
        return self

    def ilike(self, column: str, pattern: str) -> "_InMemoryTableQuery":
        self._filters.append(("ilike", column, pattern.strip("%").lower()))
        return self

    def lte(self, column: str, value: object) -> "_InMemoryTableQuery":
        self._filters.append(("lte", column, value))
        return self

    def gte(self, column: str, value: object) -> "_InMemoryTableQuery":
        self._filters.append(("gte", column, value))
        return self

    def order(self, *_args: object, **_kwargs: object) -> "_InMemoryTableQuery":
        return self

    def limit(self, value: int) -> "_InMemoryTableQuery":
        self._limit = value
        return self

    def range(self, start: int, end: int) -> "_InMemoryTableQuery":
        self._range = (start, end)
        return self

    def _matches(self, row: dict) -> bool:
        for op, col, val in self._filters:
            cell = row.get(col)
            if op == "eq" and str(cell) != str(val):
                return False
            if op == "ilike" and str(val) not in str(cell or "").lower():
                return False
            if op == "lte" and (cell is None or float(cell) > float(val)):  # type: ignore[arg-type]
                return False
            if op == "gte" and (cell is None or float(cell) < float(val)):  # type: ignore[arg-type]
                return False
        return True

    def execute(self) -> SimpleNamespace:
        rows = self._store.setdefault(self._table_name, [])

        if self._op == "insert" and self._payload is not None:
            record = dict(self._payload)
            record.setdefault("id", str(uuid4()))
            if self._table_name == "listings":
                h = date.fromisoformat(str(record["harvest_date"]))
                e = date.fromisoformat(str(record["expiry_date"]))
                record["freshness_window_days"] = (e - h).days
            rows.append(record)
            return SimpleNamespace(data=[record])

        matched = [r for r in rows if self._matches(r)]

        if self._op == "update" and self._payload is not None:
            updated: list[dict] = []
            for row in matched:
                row.update(self._payload)
                if self._table_name == "listings":
                    h = date.fromisoformat(str(row["harvest_date"]))
                    e = date.fromisoformat(str(row["expiry_date"]))
                    row["freshness_window_days"] = (e - h).days
                updated.append(dict(row))
            return SimpleNamespace(data=updated)

        if self._op == "delete":
            deleted = [dict(r) for r in matched]
            self._store[self._table_name] = [r for r in rows if r not in matched]
            return SimpleNamespace(data=deleted)

        # select
        result = [dict(r) for r in matched]
        if self._range is not None:
            start, end = self._range
            result = result[start : end + 1]
        elif self._limit is not None:
            result = result[: self._limit]
        return SimpleNamespace(data=result)


class _FakeAuthClient:
    """Minimal Supabase Auth double verifying bearer tokens."""

    def __init__(self, tokens: dict[str, dict[str, str]] | None = None) -> None:
        self._tokens = tokens or {}

    def get_user(self, jwt: str | None = None) -> SimpleNamespace | None:
        if not jwt or jwt not in self._tokens:
            raise AuthApiError("Invalid or expired JWT", status=401, code="bad_jwt")
        info = self._tokens[jwt]
        return SimpleNamespace(user=SimpleNamespace(id=info["id"], email=info.get("email")))


class _FakeRpcCall:
    """In-memory stand-in for Supabase RPC execution with execute()."""

    def __init__(self, store: dict[str, list[dict]], fn_name: str, params: dict) -> None:
        self._store = store
        self._fn_name = fn_name
        self._params = params

    def execute(self) -> SimpleNamespace:
        if self._fn_name == "create_order_with_inventory":
            listing_id = str(self._params["p_listing_id"])
            buyer_id = str(self._params["p_buyer_id"])
            qty = float(self._params["p_quantity"])
            listings = [r for r in self._store.setdefault("listings", []) if str(r.get("id")) == listing_id]
            if not listings:
                raise PostgrestAPIError({"code": "P0002", "message": f"LISTING_NOT_FOUND: Listing '{listing_id}' not found."})
            listing = listings[0]
            if listing.get("status") != "available":
                raise PostgrestAPIError({"code": "P0001", "message": f"LISTING_UNAVAILABLE: Listing is currently '{listing.get('status')}' and cannot accept new orders."})
            if str(listing["farmer_id"]) == buyer_id:
                raise PostgrestAPIError({"code": "P0001", "message": "SELF_ORDER_FORBIDDEN: Farmers cannot place purchase orders on their own listings."})
            avail = float(listing["quantity"])
            if qty <= 0:
                raise PostgrestAPIError({"code": "P0001", "message": "INVALID_QUANTITY: Requested quantity must be greater than 0."})
            if qty > avail:
                raise PostgrestAPIError({"code": "P0001", "message": f"INSUFFICIENT_INVENTORY: Requested quantity ({qty:g}) exceeds available listing quantity ({avail:g} {listing['unit']})."})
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
            }
            self._store.setdefault("orders", []).append(order)
            return SimpleNamespace(data=[dict(order)])

        if self._fn_name == "transition_order_with_inventory":
            order_id = str(self._params["p_order_id"])
            actor_id = str(self._params["p_actor_id"])
            actor_role = str(self._params["p_actor_role"])
            new_status = OrderStatus(str(self._params["p_new_status"]))
            orders = [r for r in self._store.setdefault("orders", []) if str(r.get("id")) == order_id]
            if not orders:
                raise PostgrestAPIError({"code": "P0002", "message": f"ORDER_NOT_FOUND: Order '{order_id}' not found."})
            order = orders[0]
            is_buyer = str(order["buyer_id"]) == actor_id
            is_farmer = str(order["farmer_id"]) == actor_id
            is_admin = actor_role == "admin"
            if not (is_buyer or is_farmer or is_admin):
                raise PostgrestAPIError({"code": "42501", "message": "FORBIDDEN_PARTICIPANT: You do not have permission to update this order."})
            if is_buyer and not is_admin and new_status != OrderStatus.CANCELLED:
                raise PostgrestAPIError({"code": "42501", "message": "BUYER_ONLY_CANCEL: Buyers can only cancel their own orders."})
            prev_status = OrderStatus(str(order["status"]))
            if new_status not in ALLOWED_ORDER_TRANSITIONS[prev_status]:
                raise PostgrestAPIError({"code": "P0001", "message": f"INVALID_TRANSITION: Cannot transition order from '{prev_status.value}' to '{new_status.value}'."})
            order["status"] = new_status.value
            if self._params.get("p_update_notes"):
                order["notes"] = self._params.get("p_notes")
            listings = [r for r in self._store.setdefault("listings", []) if str(r.get("id")) == str(order["listing_id"])]
            if listings and prev_status != new_status:
                listing = listings[0]
                active = {"pending", "confirmed", "ready_for_pickup"}
                if new_status in {OrderStatus.REJECTED, OrderStatus.CANCELLED} and prev_status.value in active:
                    listing["quantity"] = round(float(listing["quantity"]) + float(order["quantity"]), 2)
                    if listing["status"] in {"reserved", "sold"}:
                        listing["status"] = "available"
                elif new_status == OrderStatus.COMPLETED:
                    has_other = any(
                        str(r.get("id")) != order_id
                        and str(r.get("listing_id")) == str(listing["id"])
                        and str(r.get("status")) in active
                        for r in self._store.get("orders", [])
                    )
                    if float(listing["quantity"]) <= 0 and not has_other and listing["status"] in {"available", "reserved"}:
                        listing["status"] = "sold"
            return SimpleNamespace(data=[dict(order)])

        raise PostgrestAPIError({"code": "PGRST202", "message": f"Could not find function {self._fn_name}"})


class _FakeSupabaseClient:
    def __init__(
        self,
        initial_store: dict[str, list[dict]] | None = None,
        tokens: dict[str, dict[str, str]] | None = None,
    ) -> None:
        self.store = initial_store or {"profiles": [], "listings": [], "orders": []}
        self.auth = _FakeAuthClient(tokens)

    def table(self, name: str) -> _InMemoryTableQuery:
        return _InMemoryTableQuery(self.store, name)

    def rpc(self, fn_name: str, params: dict) -> _FakeRpcCall:
        return _FakeRpcCall(self.store, fn_name, params)


def _unconfigured_settings() -> Settings:
    return Settings(
        _env_file=None,  # type: ignore[call-arg]
        supabase_url=None,
        supabase_anon_key=None,
        supabase_service_role_key=None,
        gemini_api_key=None,
    )


def test_health_and_unconfigured_supabase_returns_503() -> None:
    app = create_app()
    app.dependency_overrides[get_settings] = _unconfigured_settings
    client = TestClient(app)

    health = client.get("/api/health")
    assert health.status_code == 200
    body = health.json()
    assert body["status"] == "ok"
    assert body["integrations"]["supabase_configured"] is False
    assert body["integrations"]["gemini_configured"] is False

    # DB route must NOT fake success when Supabase is unconfigured
    listings_res = client.get("/api/listings")
    assert listings_res.status_code == 503
    assert listings_res.json()["error"] == "supabase_not_configured"


def test_ai_endpoints_use_safe_fallback_without_gemini_key() -> None:
    app = create_app()
    app.dependency_overrides[get_settings] = _unconfigured_settings
    client = TestClient(app)

    desc_res = client.post(
        "/api/ai/generate-description",
        json={
            "crop_name": "Roma Tomatoes",
            "quantity": 120,
            "unit": "kg",
            "price_per_unit": 1.5,
            "location": "Salinas, CA",
            "harvest_date": date.today().isoformat(),
            "freshness_window_days": 4,
            "tone": "urgent",
        },
    )
    assert desc_res.status_code == 200
    desc_body = desc_res.json()
    assert desc_body["used_ai"] is False
    assert desc_body["provider"] == "fallback_template"
    assert "Roma Tomatoes" in desc_body["description"]

    chat_res = client.post(
        "/api/ai/chat",
        json={"message": "How does the matching score work?"},
    )
    assert chat_res.status_code == 200
    chat_body = chat_res.json()
    assert chat_body["used_ai"] is False
    assert "35%" in chat_body["reply"]
    assert "30%" in chat_body["reply"]


def test_matching_weights_and_scoring_transparency() -> None:
    today = date.today()
    listing = {
        "id": str(uuid4()),
        "farmer_id": str(uuid4()),
        "crop_name": "Strawberries",
        "quantity": 100.0,
        "unit": "kg",
        "price_per_unit": 2.0,
        "location": "Fresno, CA",
        "harvest_date": today.isoformat(),
        "expiry_date": (today + timedelta(days=2)).isoformat(),
        "freshness_window_days": 2,
    }
    buyer = BuyerPreferences(
        location="Fresno, CA",
        desired_quantity=80.0,
        desired_unit="kg",
        max_price_per_unit=3.0,
        preferred_crops=["Strawberries"],
    )

    total_score, breakdown, explanation, crop_match = evaluate_pair(
        listing=listing,
        buyer=buyer,
        reference_date=today,
    )

    assert breakdown.location.weight == LOCATION_WEIGHT == 0.35
    assert breakdown.quantity.weight == QUANTITY_WEIGHT == 0.30
    assert breakdown.freshness.weight == FRESHNESS_WEIGHT == 0.20
    assert breakdown.price.weight == PRICE_WEIGHT == 0.15
    assert total_score == 100.0
    assert crop_match is True
    assert "Score 100.0/100" in explanation


def test_listings_matching_and_orders_flow() -> None:
    farmer_id = str(uuid4())
    buyer_id = str(uuid4())
    today = date.today()

    fake_db = _FakeSupabaseClient(
        {
            "profiles": [
                {
                    "id": farmer_id,
                    "email": "farmer@farmrescue.example",
                    "full_name": "Sun Valley Farms",
                    "role": "farmer",
                    "location": "Fresno, CA",
                },
                {
                    "id": buyer_id,
                    "full_name": "Green Table Kitchen",
                    "organization_name": "Green Table Kitchen",
                    "role": "buyer",
                    "buyer_type": "restaurant",
                    "location": "Fresno, CA",
                    "preferred_crops": ["Heirloom Tomatoes"],
                    "typical_order_quantity": 50.0,
                    "preferred_unit": "kg",
                    "max_price_per_unit": 2.5,
                },
            ],
            "listings": [],
            "orders": [],
        },
        tokens={
            "farmer-token": {"id": farmer_id, "email": "farmer@farmrescue.example"},
            "buyer-token": {"id": buyer_id, "email": "buyer@farmrescue.example"},
        },
    )

    app = create_app()
    app.dependency_overrides[get_settings] = _unconfigured_settings
    app.dependency_overrides[get_db] = lambda: fake_db
    client = TestClient(app)

    # Create listing as authenticated farmer
    create_res = client.post(
        "/api/listings",
        headers={"Authorization": "Bearer farmer-token"},
        json={
            "farmer_id": farmer_id,
            "crop_name": "Heirloom Tomatoes",
            "quantity": 100,
            "unit": "kg",
            "price_per_unit": 1.8,
            "location": "Fresno, CA",
            "harvest_date": today.isoformat(),
            "freshness_window_days": 3,
            "description": "Ripe surplus tomatoes ready for immediate pickup.",
        },
    )
    assert create_res.status_code == 201
    listing = create_res.json()
    listing_id = listing["id"]
    assert listing["freshness_window_days"] == 3

    # Update listing as owning farmer
    upd_res = client.put(
        f"/api/listings/{listing_id}",
        headers={"Authorization": "Bearer farmer-token"},
        json={"price_per_unit": 1.6},
    )
    assert upd_res.status_code == 200
    assert upd_res.json()["price_per_unit"] == 1.6

    # Match buyers for listing as owning farmer
    match_res = client.post(
        "/api/matching/recommend",
        headers={"Authorization": "Bearer farmer-token"},
        json={"listing_id": listing_id},
    )
    assert match_res.status_code == 200
    match_body = match_res.json()
    assert match_body["mode"] == "buyers_for_listing"
    assert match_body["engine_type"] == "rule_based_weighted_scoring"
    assert len(match_body["recommendations"]) == 1

    # Match listings for buyer preferences (public discovery)
    buyer_match_res = client.post(
        "/api/matching/recommend",
        json={
            "buyer_preferences": {
                "location": "Fresno, CA",
                "desired_quantity": 80,
                "desired_unit": "kg",
                "max_price_per_unit": 2.0,
                "preferred_crops": ["Heirloom Tomatoes"],
            }
        },
    )
    assert buyer_match_res.status_code == 200
    assert buyer_match_res.json()["mode"] == "listings_for_buyer"
    assert len(buyer_match_res.json()["recommendations"]) == 1

    # Filter public available listings
    list_res = client.get("/api/listings", params={"crop_name": "Tomato", "status": "available"})
    assert list_res.status_code == 200
    assert list_res.json()["count"] == 1

    # Create order as authenticated buyer
    order_res = client.post(
        "/api/orders",
        headers={"Authorization": "Bearer buyer-token"},
        json={
            "listing_id": listing_id,
            "buyer_id": buyer_id,
            "quantity": 100,
            "notes": "Pickup tomorrow morning",
        },
    )
    assert order_res.status_code == 201
    order = order_res.json()
    assert order["total_price"] == 160.0
    assert order["status"] == "pending"

    # List and retrieve order as buyer
    orders_list = client.get(
        "/api/orders",
        headers={"Authorization": "Bearer buyer-token"},
        params={"buyer_id": buyer_id},
    )
    assert orders_list.status_code == 200
    assert orders_list.json()["count"] == 1
    single_order = client.get(
        f"/api/orders/{order['id']}",
        headers={"Authorization": "Bearer buyer-token"},
    )
    assert single_order.status_code == 200
    assert single_order.json()["id"] == order["id"]

    # Advance order status -> confirmed as farmer (should mark full-qty listing as reserved)
    patch_res = client.patch(
        f"/api/orders/{order['id']}/status",
        headers={"Authorization": "Bearer farmer-token"},
        json={"status": "confirmed"},
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["status"] == "confirmed"

    # Reserved listing requires owner auth
    get_listing_res = client.get(
        f"/api/listings/{listing_id}",
        headers={"Authorization": "Bearer farmer-token"},
    )
    assert get_listing_res.status_code == 200
    assert get_listing_res.json()["status"] == "reserved"

    # Invalid transition (confirmed -> pending) must fail with 409
    bad_patch = client.patch(
        f"/api/orders/{order['id']}/status",
        headers={"Authorization": "Bearer farmer-token"},
        json={"status": "pending"},
    )
    assert bad_patch.status_code == 409

    # Delete listing as owning farmer
    del_res = client.delete(
        f"/api/listings/{listing_id}",
        headers={"Authorization": "Bearer farmer-token"},
    )
    assert del_res.status_code == 200
    assert del_res.json()["deleted"] is True


def test_postgrest_error_translation_and_safe_logging(caplog) -> None:  # type: ignore[no-untyped-def]
    caplog.set_level(logging.WARNING, logger="app.core.supabase")

    invalid_key_exc = PostgrestAPIError(
        {
            "message": "Invalid API key",
            "code": None,
            "hint": "Double check your Supabase `anon` or `service_role` API key.",
            "details": None,
        }
    )
    translated_auth = translate_postgrest_error(invalid_key_exc, context="listings retrieval")
    assert translated_auth.status_code == 503
    assert "SUPABASE_URL" in translated_auth.message
    assert "Invalid API key" in caplog.text

    missing_table_exc = PostgrestAPIError(
        {
            "message": "Could not find the table 'public.listings' in the schema cache",
            "code": "PGRST205",
            "hint": None,
            "details": None,
        }
    )
    translated_schema = translate_postgrest_error(missing_table_exc, context="listings retrieval")
    assert translated_schema.status_code == 503
    assert "supabase_schema.sql" in translated_schema.message
    assert "PGRST205" in caplog.text


def test_create_listing_auth_and_authorization() -> None:
    farmer_id = str(uuid4())
    other_farmer_id = str(uuid4())
    buyer_id = str(uuid4())
    today = date.today()

    fake_db = _FakeSupabaseClient(
        {
            "profiles": [
                {
                    "id": farmer_id,
                    "email": "farmer@farmrescue.example",
                    "full_name": "Verified Farmer",
                    "role": "farmer",
                    "location": "Fresno, CA",
                },
                {
                    "id": buyer_id,
                    "email": "buyer@farmrescue.example",
                    "full_name": "Verified Buyer",
                    "role": "buyer",
                    "buyer_type": "retailer",
                    "location": "Fresno, CA",
                },
            ],
            "listings": [],
            "orders": [],
        },
        tokens={
            "valid-farmer-token": {"id": farmer_id, "email": "farmer@farmrescue.example"},
            "valid-buyer-token": {"id": buyer_id, "email": "buyer@farmrescue.example"},
        },
    )

    app = create_app()
    app.dependency_overrides[get_settings] = _unconfigured_settings
    app.dependency_overrides[get_db] = lambda: fake_db
    client = TestClient(app)

    base_payload = {
        "farmer_id": farmer_id,
        "crop_name": "Valencia Oranges",
        "quantity": 200,
        "unit": "kg",
        "price_per_unit": 1.25,
        "location": "Fresno, CA",
        "harvest_date": today.isoformat(),
        "freshness_window_days": 7,
        "description": "Sweet surplus oranges packed in crates.",
    }

    # 1. Missing token -> 401
    missing_res = client.post("/api/listings", json=base_payload)
    assert missing_res.status_code == 401

    # 2. Invalid token -> 401
    invalid_res = client.post(
        "/api/listings",
        headers={"Authorization": "Bearer invalid-token"},
        json=base_payload,
    )
    assert invalid_res.status_code == 401

    # 3. Wrong role (buyer attempting to create a listing) -> 403
    wrong_role_res = client.post(
        "/api/listings",
        headers={"Authorization": "Bearer valid-buyer-token"},
        json={**base_payload, "farmer_id": buyer_id},
    )
    assert wrong_role_res.status_code == 403

    # 4. Mismatched farmer_id (farmer spoofing another farmer_id) -> 403
    mismatch_res = client.post(
        "/api/listings",
        headers={"Authorization": "Bearer valid-farmer-token"},
        json={**base_payload, "farmer_id": other_farmer_id},
    )
    assert mismatch_res.status_code == 403

    # 5. Valid farmer + matching farmer_id -> 201
    valid_res = client.post(
        "/api/listings",
        headers={"Authorization": "Bearer valid-farmer-token"},
        json=base_payload,
    )
    assert valid_res.status_code == 201
    assert valid_res.json()["farmer_id"] == farmer_id
    assert len(fake_db.store["listings"]) == 1


def test_listings_orders_matching_and_ai_authorization_boundaries() -> None:
    farmer_1_id = str(uuid4())
    farmer_2_id = str(uuid4())
    buyer_1_id = str(uuid4())
    buyer_2_id = str(uuid4())
    today = date.today()
    avail_listing_id = str(uuid4())
    draft_listing_id = str(uuid4())
    order_id = str(uuid4())

    fake_db = _FakeSupabaseClient(
        {
            "profiles": [
                {"id": farmer_1_id, "email": "f1@example.com", "full_name": "Farmer One", "role": "farmer", "location": "Fresno, CA"},
                {"id": farmer_2_id, "email": "f2@example.com", "full_name": "Farmer Two", "role": "farmer", "location": "Fresno, CA"},
                {"id": buyer_1_id, "email": "b1@example.com", "full_name": "Buyer One", "role": "buyer", "location": "Fresno, CA"},
                {"id": buyer_2_id, "email": "b2@example.com", "full_name": "Buyer Two", "role": "buyer", "location": "Salinas, CA"},
            ],
            "listings": [
                {
                    "id": avail_listing_id,
                    "farmer_id": farmer_1_id,
                    "crop_name": "Carrots",
                    "quantity": 100.0,
                    "unit": "kg",
                    "price_per_unit": 1.2,
                    "location": "Fresno, CA",
                    "harvest_date": today.isoformat(),
                    "expiry_date": (today + timedelta(days=5)).isoformat(),
                    "freshness_window_days": 5,
                    "description": "Public available carrots",
                    "status": "available",
                },
                {
                    "id": draft_listing_id,
                    "farmer_id": farmer_1_id,
                    "crop_name": "Private Draft Peaches",
                    "quantity": 50.0,
                    "unit": "kg",
                    "price_per_unit": 2.0,
                    "location": "Fresno, CA",
                    "harvest_date": today.isoformat(),
                    "expiry_date": (today + timedelta(days=3)).isoformat(),
                    "freshness_window_days": 3,
                    "description": "Unpublished draft",
                    "status": "draft",
                },
            ],
            "orders": [
                {
                    "id": order_id,
                    "listing_id": avail_listing_id,
                    "buyer_id": buyer_1_id,
                    "farmer_id": farmer_1_id,
                    "quantity": 20.0,
                    "unit_price": 1.2,
                    "total_price": 24.0,
                    "status": "pending",
                    "pickup_date": None,
                    "notes": "Private buyer note",
                }
            ],
        },
        tokens={
            "f1-token": {"id": farmer_1_id, "email": "f1@example.com"},
            "f2-token": {"id": farmer_2_id, "email": "f2@example.com"},
            "b1-token": {"id": buyer_1_id, "email": "b1@example.com"},
            "b2-token": {"id": buyer_2_id, "email": "b2@example.com"},
        },
    )

    app = create_app()
    app.dependency_overrides[get_settings] = _unconfigured_settings
    app.dependency_overrides[get_db] = lambda: fake_db
    app.dependency_overrides[get_optional_db] = lambda: fake_db
    client = TestClient(app)

    # --- Public vs Private Listing Discovery ---
    pub_list = client.get("/api/listings")
    assert pub_list.status_code == 200
    assert [item["id"] for item in pub_list.json()["items"]] == [avail_listing_id]
    assert client.get(f"/api/listings/{avail_listing_id}").status_code == 200

    assert client.get("/api/listings", params={"status": "draft"}).status_code == 401
    assert client.get(f"/api/listings/{draft_listing_id}").status_code == 401
    assert client.get(f"/api/listings/{draft_listing_id}", headers={"Authorization": "Bearer f2-token"}).status_code == 403
    assert client.get(f"/api/listings/{draft_listing_id}", headers={"Authorization": "Bearer f1-token"}).status_code == 200

    # --- AI Chat Draft Listing Protection ---
    assert client.post("/api/ai/chat", json={"message": "Tell me about this listing", "listing_id": draft_listing_id}).status_code == 401
    assert client.post("/api/ai/chat", headers={"Authorization": "Bearer f2-token"}, json={"message": "Tell me about this listing", "listing_id": draft_listing_id}).status_code == 403
    assert client.post("/api/ai/chat", headers={"Authorization": "Bearer f1-token"}, json={"message": "Tell me about this listing", "listing_id": draft_listing_id}).status_code == 200
    # Contextual fallback should vary by query rather than repeating a static welcome banner
    tomato_chat = client.post(
        "/api/ai/chat",
        json={"message": "Do you have tomatoes?"},
    )
    assert tomato_chat.status_code == 200
    assert "Welcome to FarmRescue AI!" not in tomato_chat.json()["reply"]

    farmer_chat = client.post(
        "/api/ai/chat",
        json={"message": "How do farmers sell surplus produce?"},
    )
    assert farmer_chat.status_code == 200
    assert "POST /api/listings" in farmer_chat.json()["reply"]

    assert client.post("/api/ai/chat", json={"message": "Tell me about carrots", "listing_id": avail_listing_id}).status_code == 200

    # --- Listing Update & Delete Ownership ---
    assert client.put(f"/api/listings/{avail_listing_id}", json={"price_per_unit": 1.0}).status_code == 401
    assert client.put(f"/api/listings/{avail_listing_id}", headers={"Authorization": "Bearer bad"}, json={"price_per_unit": 1.0}).status_code == 401
    assert client.put(f"/api/listings/{avail_listing_id}", headers={"Authorization": "Bearer b1-token"}, json={"price_per_unit": 1.0}).status_code == 403
    assert client.put(f"/api/listings/{avail_listing_id}", headers={"Authorization": "Bearer f2-token"}, json={"price_per_unit": 1.0}).status_code == 403

    assert client.delete(f"/api/listings/{draft_listing_id}").status_code == 401
    assert client.delete(f"/api/listings/{draft_listing_id}", headers={"Authorization": "Bearer bad"}).status_code == 401
    assert client.delete(f"/api/listings/{draft_listing_id}", headers={"Authorization": "Bearer b1-token"}).status_code == 403
    assert client.delete(f"/api/listings/{draft_listing_id}", headers={"Authorization": "Bearer f2-token"}).status_code == 403
    assert client.delete(f"/api/listings/{draft_listing_id}", headers={"Authorization": "Bearer f1-token"}).status_code == 200

    # --- Orders Creation, Access, and Role Transitions ---
    order_payload = {"listing_id": avail_listing_id, "buyer_id": buyer_1_id, "quantity": 10}
    assert client.post("/api/orders", json=order_payload).status_code == 401
    assert client.post("/api/orders", headers={"Authorization": "Bearer bad"}, json=order_payload).status_code == 401
    assert client.post("/api/orders", headers={"Authorization": "Bearer f1-token"}, json={**order_payload, "buyer_id": farmer_1_id}).status_code == 403
    assert client.post("/api/orders", headers={"Authorization": "Bearer b2-token"}, json=order_payload).status_code == 403

    assert client.get("/api/orders").status_code == 401
    assert client.get("/api/orders", headers={"Authorization": "Bearer bad"}).status_code == 401
    assert client.get("/api/orders", headers={"Authorization": "Bearer b2-token"}, params={"buyer_id": buyer_1_id}).status_code == 403
    assert client.get("/api/orders", headers={"Authorization": "Bearer f2-token"}, params={"farmer_id": farmer_1_id}).status_code == 403
    assert client.get("/api/orders", headers={"Authorization": "Bearer b2-token"}).json()["count"] == 0
    assert client.get("/api/orders", headers={"Authorization": "Bearer b1-token"}).json()["count"] == 1
    assert client.get("/api/orders", headers={"Authorization": "Bearer f1-token"}).json()["count"] == 1

    assert client.get(f"/api/orders/{order_id}").status_code == 401
    assert client.get(f"/api/orders/{order_id}", headers={"Authorization": "Bearer b2-token"}).status_code == 403
    assert client.get(f"/api/orders/{order_id}", headers={"Authorization": "Bearer f2-token"}).status_code == 403
    assert client.get(f"/api/orders/{order_id}", headers={"Authorization": "Bearer b1-token"}).status_code == 200
    assert client.get(f"/api/orders/{order_id}", headers={"Authorization": "Bearer f1-token"}).status_code == 200

    assert client.patch(f"/api/orders/{order_id}/status", json={"status": "confirmed"}).status_code == 401
    assert client.patch(f"/api/orders/{order_id}/status", headers={"Authorization": "Bearer b2-token"}, json={"status": "cancelled"}).status_code == 403
    assert client.patch(f"/api/orders/{order_id}/status", headers={"Authorization": "Bearer f2-token"}, json={"status": "confirmed"}).status_code == 403
    # Buyer cannot self-confirm an order, but can cancel their own order
    assert client.patch(f"/api/orders/{order_id}/status", headers={"Authorization": "Bearer b1-token"}, json={"status": "confirmed"}).status_code == 403
    assert client.patch(f"/api/orders/{order_id}/status", headers={"Authorization": "Bearer b1-token"}, json={"status": "cancelled"}).status_code == 200

    # --- Matching Authorization ---
    assert client.post("/api/matching/recommend", json={"listing_id": avail_listing_id}).status_code == 401
    assert client.post("/api/matching/recommend", headers={"Authorization": "Bearer b1-token"}, json={"listing_id": avail_listing_id}).status_code == 403
    assert client.post("/api/matching/recommend", headers={"Authorization": "Bearer f2-token"}, json={"listing_id": avail_listing_id}).status_code == 403
    assert client.post("/api/matching/recommend", headers={"Authorization": "Bearer f1-token"}, json={"listing_id": avail_listing_id}).status_code == 200

    assert client.post("/api/matching/recommend", json={"buyer_id": buyer_1_id}).status_code == 401
    assert client.post("/api/matching/recommend", headers={"Authorization": "Bearer f1-token"}, json={"buyer_id": buyer_1_id}).status_code == 403
    assert client.post("/api/matching/recommend", headers={"Authorization": "Bearer b2-token"}, json={"buyer_id": buyer_1_id}).status_code == 403
    assert client.post("/api/matching/recommend", headers={"Authorization": "Bearer b1-token"}, json={"buyer_id": buyer_1_id}).status_code == 200

    # Public matching with inline buyer_preferences works, while invalid tokens still 401
    assert client.post("/api/matching/recommend", json={"buyer_preferences": {"location": "Fresno, CA"}}).status_code == 200
    assert client.post("/api/matching/recommend", headers={"Authorization": "Bearer bad"}, json={"buyer_preferences": {"location": "Fresno, CA"}}).status_code == 401


def test_blank_env_var_does_not_shadow_dotenv_gemini_key(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    env_file = tmp_path / ".env"
    env_file.write_text("GEMINI_API_KEY=test-placeholder-key-12345\n", encoding="utf-8")
    monkeypatch.setenv("GEMINI_API_KEY", "")

    loaded = Settings(_env_file=str(env_file))  # type: ignore[call-arg]
    assert loaded.is_gemini_configured is True


def test_order_inventory_reservation_restoration_and_listing_sync() -> None:
    farmer_id = str(uuid4())
    buyer_a_id = str(uuid4())
    buyer_b_id = str(uuid4())
    listing_id = str(uuid4())
    today = date.today()

    fake_db = _FakeSupabaseClient(
        {
            "profiles": [
                {"id": farmer_id, "role": "farmer", "full_name": "Nashik Farmer", "location": "Nashik"},
                {"id": buyer_a_id, "role": "buyer", "full_name": "Buyer A", "location": "Pune"},
                {"id": buyer_b_id, "role": "buyer", "full_name": "Buyer B", "location": "Pune"},
            ],
            "listings": [
                {
                    "id": listing_id,
                    "farmer_id": farmer_id,
                    "crop_name": "Nashik Onions",
                    "quantity": 100.0,
                    "unit": "kg",
                    "price_per_unit": 25.0,
                    "location": "Nashik, Maharashtra",
                    "harvest_date": today.isoformat(),
                    "expiry_date": (today + timedelta(days=5)).isoformat(),
                    "freshness_window_days": 5,
                    "description": "Fresh graded onions.",
                    "status": "available",
                }
            ],
            "orders": [],
        },
        tokens={
            "farmer-token": {"id": farmer_id, "email": "farmer@example.com"},
            "buyer-a-token": {"id": buyer_a_id, "email": "buyera@example.com"},
            "buyer-b-token": {"id": buyer_b_id, "email": "buyerb@example.com"},
        },
    )

    app = create_app()
    app.dependency_overrides[get_settings] = _unconfigured_settings
    app.dependency_overrides[get_db] = lambda: fake_db
    client = TestClient(app)

    # Buyer A orders 60 kg -> remaining 40 kg stays available
    res_a = client.post(
        "/api/orders",
        headers={"Authorization": "Bearer buyer-a-token"},
        json={"listing_id": listing_id, "buyer_id": buyer_a_id, "quantity": 60},
    )
    assert res_a.status_code == 201
    order_a_id = res_a.json()["id"]
    assert fake_db.store["listings"][0]["quantity"] == 40.0
    assert fake_db.store["listings"][0]["status"] == "available"

    # Buyer B attempts to over-order 50 kg -> rejected with 422
    over_res = client.post(
        "/api/orders",
        headers={"Authorization": "Bearer buyer-b-token"},
        json={"listing_id": listing_id, "buyer_id": buyer_b_id, "quantity": 50},
    )
    assert over_res.status_code == 422

    # Buyer B orders remaining 40 kg -> quantity becomes 0 and listing becomes reserved
    res_b = client.post(
        "/api/orders",
        headers={"Authorization": "Bearer buyer-b-token"},
        json={"listing_id": listing_id, "buyer_id": buyer_b_id, "quantity": 40},
    )
    assert res_b.status_code == 201
    order_b_id = res_b.json()["id"]
    assert fake_db.store["listings"][0]["quantity"] == 0.0
    assert fake_db.store["listings"][0]["status"] == "reserved"

    # Buyer B cancels -> restores 40 kg and reopens listing to available
    cancel_b = client.patch(
        f"/api/orders/{order_b_id}/status",
        headers={"Authorization": "Bearer buyer-b-token"},
        json={"status": "cancelled"},
    )
    assert cancel_b.status_code == 200
    assert fake_db.store["listings"][0]["quantity"] == 40.0
    assert fake_db.store["listings"][0]["status"] == "available"

    # Buyer B re-orders 40 kg -> Farmer confirms A & completes A while B is still pending -> stays reserved
    res_b2 = client.post(
        "/api/orders",
        headers={"Authorization": "Bearer buyer-b-token"},
        json={"listing_id": listing_id, "buyer_id": buyer_b_id, "quantity": 40},
    )
    assert res_b2.status_code == 201
    order_b2_id = res_b2.json()["id"]
    assert fake_db.store["listings"][0]["status"] == "reserved"

    assert client.patch(
        f"/api/orders/{order_a_id}/status",
        headers={"Authorization": "Bearer farmer-token"},
        json={"status": "confirmed"},
    ).status_code == 200
    assert client.patch(
        f"/api/orders/{order_a_id}/status",
        headers={"Authorization": "Bearer farmer-token"},
        json={"status": "completed"},
    ).status_code == 200
    assert fake_db.store["listings"][0]["status"] == "reserved"

    # Complete second split order -> listing transitions to sold
    assert client.patch(
        f"/api/orders/{order_b2_id}/status",
        headers={"Authorization": "Bearer farmer-token"},
        json={"status": "confirmed"},
    ).status_code == 200
    assert client.patch(
        f"/api/orders/{order_b2_id}/status",
        headers={"Authorization": "Bearer farmer-token"},
        json={"status": "completed"},
    ).status_code == 200
    assert fake_db.store["listings"][0]["status"] == "sold"


def test_profile_response_schema_supports_indian_fields() -> None:
    profile = ProfileResponse.model_validate(
        {
            "id": str(uuid4()),
            "email": "farmer@example.in",
            "full_name": "Ramesh Patil",
            "organization_name": "Patil Farms",
            "role": "farmer",
            "role_locked": True,
            "buyer_type": None,
            "phone": "+919822112233",
            "state": "Maharashtra",
            "district": "Nashik",
            "city_village": "Lasalgaon",
            "location": "Lasalgaon, Nashik, Maharashtra",
            "farm_location": "Pimpalgaon Road",
            "main_crops": ["Onions", "Tomatoes"],
            "typical_available_quantity": 400.0,
            "preferred_crops": [],
            "typical_order_quantity": None,
            "preferred_unit": "kg",
            "max_price_per_unit": None,
        }
    )
    assert profile.state == "Maharashtra"
    assert profile.district == "Nashik"
    assert profile.city_village == "Lasalgaon"
    assert profile.main_crops == ["Onions", "Tomatoes"]
    assert profile.role_locked is True
