"""Transparent rule-based matching engine for FarmRescue AI.

This module intentionally implements an explicit, deterministic weighted scoring
algorithm (no machine learning model) so every recommendation is explainable
and easy to audit or tune later.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field

from app.models.user import BuyerPreferences, BuyerType
from app.utils.dates import market_today
from app.utils.helpers import (
    convert_to_kg_if_weight,
    haversine_km,
    normalize_text,
    parse_iso_date,
    tokenize_location,
)

# Explicit scoring weights required by FarmRescue AI specification
LOCATION_WEIGHT = 0.35
QUANTITY_WEIGHT = 0.30
FRESHNESS_WEIGHT = 0.20
PRICE_WEIGHT = 0.15


class FactorBreakdown(BaseModel):
    """Individual rule-based factor score (0-100) and weight."""

    score: float = Field(..., ge=0, le=100)
    weight: float
    weighted_contribution: float
    reason: str


class ScoreBreakdown(BaseModel):
    """Full transparent breakdown of the 4 matching criteria."""

    location: FactorBreakdown
    quantity: FactorBreakdown
    freshness: FactorBreakdown
    price: FactorBreakdown


class MatchingRequest(BaseModel):
    """Request payload for POST /api/matching/recommend.

    Supports two workflows:
    1. Buyer -> Listings ('listings_for_buyer'): supply buyer_id or buyer preferences
       to rank available surplus crop listings.
    2. Farmer -> Buyers ('buyers_for_listing'): supply listing_id to rank registered
       buyer profiles for that crop listing.
    """

    mode: Literal["listings_for_buyer", "buyers_for_listing"] | None = None
    listing_id: UUID | None = None
    buyer_id: UUID | None = None
    buyer_preferences: BuyerPreferences | None = None
    crop_filter: str | None = Field(default=None, max_length=120)
    include_expired: bool = False
    limit: int = Field(default=10, ge=1, le=50)


class MatchRecommendation(BaseModel):
    """Single ranked recommendation with score breakdown and explanation."""

    target_type: Literal["listing", "buyer"]
    target_id: UUID
    title: str
    crop_name: str | None = None
    location: str | None = None
    price_per_unit: float | None = None
    quantity: float | None = None
    unit: str | None = None
    buyer_type: BuyerType | None = None
    crop_preference_match: bool | None = None
    total_score: float = Field(..., ge=0, le=100)
    breakdown: ScoreBreakdown
    explanation: str


class MatchingResponse(BaseModel):
    """Response payload for POST /api/matching/recommend."""

    mode: Literal["listings_for_buyer", "buyers_for_listing"]
    engine_type: str = "rule_based_weighted_scoring"
    weights: dict[str, float] = Field(
        default_factory=lambda: {
            "location": LOCATION_WEIGHT,
            "quantity": QUANTITY_WEIGHT,
            "freshness": FRESHNESS_WEIGHT,
            "price": PRICE_WEIGHT,
        }
    )
    total_candidates_evaluated: int
    recommendations: list[MatchRecommendation]


def _score_location(
    listing_location: str | None,
    listing_lat: float | None,
    listing_lon: float | None,
    buyer_location: str | None,
    buyer_lat: float | None,
    buyer_lon: float | None,
) -> tuple[float, str]:
    """Compute location compatibility score (0-100) using coordinates or text tokens."""
    if (
        listing_lat is not None
        and listing_lon is not None
        and buyer_lat is not None
        and buyer_lon is not None
    ):
        distance_km = haversine_km(listing_lat, listing_lon, buyer_lat, buyer_lon)
        if distance_km <= 10:
            return 100.0, f"Very close proximity ({distance_km:.1f} km apart)."
        if distance_km <= 25:
            return 88.0, f"Nearby location ({distance_km:.1f} km apart)."
        if distance_km <= 50:
            return 74.0, f"Regional proximity ({distance_km:.1f} km apart)."
        if distance_km <= 100:
            return 55.0, f"Moderate distance ({distance_km:.1f} km apart)."
        if distance_km <= 250:
            return 30.0, f"Long-distance haul ({distance_km:.1f} km apart)."
        return 10.0, f"Distant location ({distance_km:.1f} km apart)."

    norm_listing = normalize_text(listing_location)
    norm_buyer = normalize_text(buyer_location)

    if not norm_listing or not norm_buyer:
        return 40.0, "Location missing for one party; assigned neutral baseline."

    if norm_listing == norm_buyer:
        return 100.0, f"Exact location match ({listing_location})."

    listing_tokens = tokenize_location(listing_location)
    buyer_tokens = tokenize_location(buyer_location)

    if listing_tokens and buyer_tokens and listing_tokens[0] == buyer_tokens[0]:
        return 90.0, f"Same city/area ({listing_tokens[0]})."

    overlap = set(listing_tokens) & set(buyer_tokens)
    if overlap:
        return 65.0, f"Shared region ({', '.join(sorted(overlap))})."

    # Fallback substring check for unstructured location strings
    if norm_listing in norm_buyer or norm_buyer in norm_listing:
        return 70.0, f"Overlapping location ({listing_location} / {buyer_location})."

    return 20.0, f"Different locations ({listing_location} vs {buyer_location})."


def _score_quantity(
    listing_qty: float,
    listing_unit: str,
    desired_qty: float | None,
    desired_unit: str | None,
) -> tuple[float, str]:
    """Compute quantity compatibility score (0-100) with unit conversion where possible."""
    if desired_qty is None:
        return (
            70.0,
            f"No target quantity specified; listing offers {listing_qty:g} {listing_unit}.",
        )

    eff_listing_qty = listing_qty
    eff_desired_qty = desired_qty
    comparable_unit = listing_unit

    if desired_unit and normalize_text(desired_unit) != normalize_text(listing_unit):
        listing_kg = convert_to_kg_if_weight(listing_qty, listing_unit)
        desired_kg = convert_to_kg_if_weight(desired_qty, desired_unit)
        if listing_kg is not None and desired_kg is not None:
            eff_listing_qty = listing_kg
            eff_desired_qty = desired_kg
            comparable_unit = "kg"
        else:
            return (
                50.0,
                f"Unit mismatch ({listing_unit} vs {desired_unit}); manual quantity check recommended.",
            )

    ratio = eff_listing_qty / eff_desired_qty if eff_desired_qty > 0 else 1.0

    if 1.0 <= ratio <= 2.0:
        return (
            100.0,
            f"Quantity aligns closely ({eff_listing_qty:g} {comparable_unit} available for {eff_desired_qty:g} {comparable_unit} needed).",
        )
    if 2.0 < ratio <= 5.0:
        return (
            85.0,
            f"Listing easily covers demand ({eff_listing_qty:g} {comparable_unit} available).",
        )
    if ratio > 5.0:
        return (
            70.0,
            f"Bulk supply exceeds single order ({eff_listing_qty:g} vs {eff_desired_qty:g} {comparable_unit}; partial order possible).",
        )
    if 0.75 <= ratio < 1.0:
        return (
            78.0,
            f"Covers {ratio * 100:.0f}% of desired quantity ({eff_listing_qty:g} {comparable_unit}).",
        )
    if 0.40 <= ratio < 0.75:
        return (
            50.0,
            f"Partial supply covering {ratio * 100:.0f}% of desired quantity.",
        )
    return (
        25.0,
        f"Small batch relative to demand ({ratio * 100:.0f}% of desired quantity).",
    )


def _score_freshness(
    harvest_date_val: date | str,
    expiry_date_val: date | str | None,
    freshness_window_days: int | None,
    min_freshness_days: int | None,
    reference_date: date | None = None,
) -> tuple[float, str]:
    """Compute freshness/urgency score (0-100) prioritizing soon-to-expire rescue crops."""
    today = reference_date or market_today()
    harvest_dt = parse_iso_date(harvest_date_val)

    if expiry_date_val is not None:
        expiry_dt = parse_iso_date(expiry_date_val)
    elif freshness_window_days is not None:
        expiry_dt = harvest_dt + timedelta(days=freshness_window_days)
    else:
        return 50.0, "Freshness window not provided; assigned neutral score."

    days_remaining = (expiry_dt - today).days

    if days_remaining < 0:
        return 0.0, f"Listing expired {abs(days_remaining)} day(s) ago."

    if min_freshness_days is not None and days_remaining < min_freshness_days:
        return (
            15.0,
            f"Only {days_remaining} day(s) left, below requested minimum of {min_freshness_days} day(s).",
        )

    if days_remaining <= 2:
        return (
            100.0,
            f"Urgent rescue window ({days_remaining} day(s) remaining before expiry).",
        )
    if days_remaining <= 5:
        return (
            88.0,
            f"High rescue priority ({days_remaining} days remaining before expiry).",
        )
    if days_remaining <= 10:
        return (
            72.0,
            f"Good freshness window ({days_remaining} days remaining).",
        )
    if days_remaining <= 21:
        return (
            58.0,
            f"Moderate shelf life ({days_remaining} days remaining).",
        )
    return (
        45.0,
        f"Long shelf life ({days_remaining} days remaining; lower rescue urgency).",
    )


def _score_price(
    price_per_unit: float,
    unit: str,
    max_price_per_unit: float | None,
    desired_unit: str | None = None,
) -> tuple[float, str]:
    """Compute price compatibility score (0-100) against buyer ceiling."""
    if max_price_per_unit is None:
        if price_per_unit == 0:
            return 100.0, "Free surplus produce listing."
        return (
            75.0,
            f"Listed at {price_per_unit:.2f}/{unit}; no buyer price ceiling set.",
        )

    if desired_unit and normalize_text(desired_unit) != normalize_text(unit):
        source = convert_to_kg_if_weight(1, unit)
        target = convert_to_kg_if_weight(1, desired_unit)
        if not source or not target:
            return 50.0, f"Cannot compare prices per {unit} and {desired_unit} without a conversion."
        price_per_unit *= target / source
        unit = desired_unit

    if max_price_per_unit == 0:
        if price_per_unit == 0:
            return 100.0, "Free listing matches zero-cost requirement."
        return 10.0, f"Listing costs {price_per_unit:.2f}/{unit}, above zero-cost ceiling."

    ratio = price_per_unit / max_price_per_unit
    if ratio <= 0.80:
        return (
            100.0,
            f"Great value ({price_per_unit:.2f}/{unit} is well within {max_price_per_unit:.2f} ceiling).",
        )
    if ratio <= 1.0:
        return (
            85.0,
            f"Within budget ({price_per_unit:.2f}/{unit} vs {max_price_per_unit:.2f} ceiling).",
        )
    if ratio <= 1.15:
        return (
            55.0,
            f"Slightly above budget ({price_per_unit:.2f}/{unit} vs {max_price_per_unit:.2f} ceiling).",
        )
    if ratio <= 1.35:
        return (
            30.0,
            f"Exceeds budget ({price_per_unit:.2f}/{unit} vs {max_price_per_unit:.2f} ceiling).",
        )
    return (
        10.0,
        f"Significantly above budget ({price_per_unit:.2f}/{unit} vs {max_price_per_unit:.2f} ceiling).",
    )


def _crop_matches_preferences(crop_name: str, preferred_crops: list[str]) -> bool | None:
    """Check whether crop_name matches any buyer preferred crop keyword."""
    if not preferred_crops:
        return None
    norm_crop = normalize_text(crop_name)
    for pref in preferred_crops:
        norm_pref = normalize_text(pref)
        if norm_pref and (norm_pref in norm_crop or norm_crop in norm_pref):
            return True
    return False


def evaluate_pair(
    listing: dict[str, Any],
    buyer: BuyerPreferences,
    reference_date: date | None = None,
) -> tuple[float, ScoreBreakdown, str, bool | None]:
    """Score a single (listing, buyer) pair and produce an explanation."""
    loc_score, loc_reason = _score_location(
        listing_location=listing.get("location"),
        listing_lat=listing.get("latitude"),
        listing_lon=listing.get("longitude"),
        buyer_location=buyer.location,
        buyer_lat=buyer.latitude,
        buyer_lon=buyer.longitude,
    )
    qty_score, qty_reason = _score_quantity(
        listing_qty=float(listing["quantity"]),
        listing_unit=str(listing["unit"]),
        desired_qty=buyer.desired_quantity,
        desired_unit=buyer.desired_unit,
    )
    fresh_score, fresh_reason = _score_freshness(
        harvest_date_val=listing["harvest_date"],
        expiry_date_val=listing.get("expiry_date"),
        freshness_window_days=listing.get("freshness_window_days"),
        min_freshness_days=buyer.min_freshness_days,
        reference_date=reference_date,
    )
    price_score, price_reason = _score_price(
        price_per_unit=float(listing["price_per_unit"]),
        unit=str(listing["unit"]),
        max_price_per_unit=buyer.max_price_per_unit,
        desired_unit=buyer.desired_unit,
    )

    loc_contrib = round(loc_score * LOCATION_WEIGHT, 2)
    qty_contrib = round(qty_score * QUANTITY_WEIGHT, 2)
    fresh_contrib = round(fresh_score * FRESHNESS_WEIGHT, 2)
    price_contrib = round(price_score * PRICE_WEIGHT, 2)

    total_score = round(loc_contrib + qty_contrib + fresh_contrib + price_contrib, 2)

    breakdown = ScoreBreakdown(
        location=FactorBreakdown(
            score=round(loc_score, 2),
            weight=LOCATION_WEIGHT,
            weighted_contribution=loc_contrib,
            reason=loc_reason,
        ),
        quantity=FactorBreakdown(
            score=round(qty_score, 2),
            weight=QUANTITY_WEIGHT,
            weighted_contribution=qty_contrib,
            reason=qty_reason,
        ),
        freshness=FactorBreakdown(
            score=round(fresh_score, 2),
            weight=FRESHNESS_WEIGHT,
            weighted_contribution=fresh_contrib,
            reason=fresh_reason,
        ),
        price=FactorBreakdown(
            score=round(price_score, 2),
            weight=PRICE_WEIGHT,
            weighted_contribution=price_contrib,
            reason=price_reason,
        ),
    )

    crop_match = _crop_matches_preferences(
        str(listing.get("crop_name", "")),
        buyer.preferred_crops,
    )

    explanation_parts = [loc_reason, qty_reason, fresh_reason, price_reason]
    if crop_match is True:
        explanation_parts.append(f"Matches preferred crop '{listing.get('crop_name')}'.")
    elif crop_match is False:
        explanation_parts.append(
            f"Note: '{listing.get('crop_name')}' is outside buyer's listed crop preferences."
        )

    explanation = f"Score {total_score:.1f}/100: " + " ".join(explanation_parts)
    return total_score, breakdown, explanation, crop_match


def rank_listings_for_buyer(
    listings: list[dict[str, Any]],
    buyer: BuyerPreferences,
    crop_filter: str | None = None,
    include_expired: bool = False,
    limit: int = 10,
    reference_date: date | None = None,
) -> MatchingResponse:
    """Rank available crop listings for a given buyer profile/preferences."""
    today = reference_date or market_today()
    norm_crop_filter = normalize_text(crop_filter)
    recommendations: list[MatchRecommendation] = []
    evaluated = 0

    for listing in listings:
        if norm_crop_filter and norm_crop_filter not in normalize_text(listing.get("crop_name")):
            continue

        expiry_val = listing.get("expiry_date")
        if not include_expired and expiry_val is not None:
            if parse_iso_date(expiry_val) < today:
                continue

        evaluated += 1
        total_score, breakdown, explanation, crop_match = evaluate_pair(
            listing=listing,
            buyer=buyer,
            reference_date=today,
        )

        recommendations.append(
            MatchRecommendation(
                target_type="listing",
                target_id=UUID(str(listing["id"])),
                title=f"{listing['crop_name']} ({listing['quantity']} {listing['unit']})",
                crop_name=listing.get("crop_name"),
                location=listing.get("location"),
                price_per_unit=float(listing["price_per_unit"]),
                quantity=float(listing["quantity"]),
                unit=listing.get("unit"),
                crop_preference_match=crop_match,
                total_score=total_score,
                breakdown=breakdown,
                explanation=explanation,
            )
        )

    # Sort primarily by total_score descending, breaking ties by crop preference match
    recommendations.sort(
        key=lambda item: (
            item.total_score,
            1 if item.crop_preference_match is True else 0,
        ),
        reverse=True,
    )

    return MatchingResponse(
        mode="listings_for_buyer",
        total_candidates_evaluated=evaluated,
        recommendations=recommendations[:limit],
    )


def rank_buyers_for_listing(
    listing: dict[str, Any],
    buyer_profiles: list[dict[str, Any]],
    limit: int = 10,
    reference_date: date | None = None,
) -> MatchingResponse:
    """Rank buyer profiles for a specific farmer crop listing."""
    today = reference_date or market_today()
    recommendations: list[MatchRecommendation] = []
    evaluated = 0

    if listing.get("expiry_date") and parse_iso_date(listing["expiry_date"]) < today:
        buyer_profiles = []

    for profile in buyer_profiles:
        # Never match a farmer to their own profile
        if str(profile.get("id")) == str(listing.get("farmer_id")):
            continue

        evaluated += 1
        buyer_prefs = BuyerPreferences(
            buyer_id=UUID(str(profile["id"])),
            buyer_name=profile.get("organization_name") or profile.get("full_name"),
            buyer_type=profile.get("buyer_type"),
            location=profile.get("location"),
            latitude=profile.get("latitude"),
            longitude=profile.get("longitude"),
            preferred_crops=profile.get("preferred_crops") or [],
            desired_quantity=profile.get("typical_order_quantity"),
            desired_unit=profile.get("preferred_unit"),
            max_price_per_unit=profile.get("max_price_per_unit"),
        )

        total_score, breakdown, explanation, crop_match = evaluate_pair(
            listing=listing,
            buyer=buyer_prefs,
            reference_date=today,
        )

        display_name = (
            profile.get("organization_name")
            or profile.get("full_name")
            or "Registered Buyer"
        )
        recommendations.append(
            MatchRecommendation(
                target_type="buyer",
                target_id=UUID(str(profile["id"])),
                title=display_name,
                crop_name=listing.get("crop_name"),
                location=profile.get("location"),
                price_per_unit=float(listing["price_per_unit"]),
                quantity=profile.get("typical_order_quantity"),
                unit=profile.get("preferred_unit"),
                buyer_type=buyer_prefs.buyer_type,
                crop_preference_match=crop_match,
                total_score=total_score,
                breakdown=breakdown,
                explanation=explanation,
            )
        )

    recommendations.sort(
        key=lambda item: (
            item.total_score,
            1 if item.crop_preference_match is True else 0,
        ),
        reverse=True,
    )

    return MatchingResponse(
        mode="buyers_for_listing",
        total_candidates_evaluated=evaluated,
        recommendations=recommendations[:limit],
    )
