"""Utility functions for geo-distance, location tokens, units, and date parsing."""

from __future__ import annotations

from datetime import date
import math
import re

# Approximate conversion factors to kilograms for common agricultural weight units
_WEIGHT_TO_KG: dict[str, float] = {
    "kg": 1.0,
    "kilogram": 1.0,
    "kilograms": 1.0,
    "kgs": 1.0,
    "g": 0.001,
    "gram": 0.001,
    "grams": 0.001,
    "lb": 0.45359237,
    "lbs": 0.45359237,
    "pound": 0.45359237,
    "pounds": 0.45359237,
    "ton": 1000.0,
    "tons": 1000.0,
    "tonne": 1000.0,
    "tonnes": 1000.0,
    "metric_ton": 1000.0,
    "quintal": 100.0,
    "quintals": 100.0,
}


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Calculate great-circle distance in kilometers between two WGS84 coordinates."""
    earth_radius_km = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    delta_phi = math.radians(lat2 - lat1)
    delta_lambda = math.radians(lon2 - lon1)

    a = (
        math.sin(delta_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(delta_lambda / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))
    return earth_radius_km * c


def normalize_text(value: str | None) -> str:
    """Lowercase, strip, and collapse repeated whitespace."""
    if not value:
        return ""
    return re.sub(r"\s+", " ", value.strip().lower())


def tokenize_location(location: str | None) -> list[str]:
    """Split a location string into normalized non-empty tokens (city, state, etc.)."""
    if not location:
        return []
    parts = re.split(r"[,/|;-]+", location.lower())
    tokens: list[str] = []
    for part in parts:
        cleaned = re.sub(r"\s+", " ", part.strip())
        if cleaned and cleaned not in tokens:
            tokens.append(cleaned)
    return tokens


def convert_to_kg_if_weight(quantity: float, unit: str | None) -> float | None:
    """Convert quantity to kilograms when unit is a known weight unit, else None."""
    if not unit:
        return None
    normalized_unit = normalize_text(unit).replace(" ", "_")
    factor = _WEIGHT_TO_KG.get(normalized_unit)
    if factor is None:
        return None
    return quantity * factor


def parse_iso_date(value: date | str) -> date:
    """Parse a date or ISO-8601 date/datetime string into a date object."""
    if isinstance(value, date):
        return value
    # Handle strings such as '2026-12-14' or '2026-12-14T00:00:00+00:00'
    return date.fromisoformat(str(value)[:10])
