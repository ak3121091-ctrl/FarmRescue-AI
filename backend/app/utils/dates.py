"""Shared India marketplace calendar independent of the server's timezone."""
from datetime import date, datetime, timedelta, timezone

INDIA = timezone(timedelta(hours=5, minutes=30))


def market_today() -> date:
    return datetime.now(INDIA).date()
