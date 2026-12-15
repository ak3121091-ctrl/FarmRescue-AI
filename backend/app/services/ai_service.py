"""AI service powered by Google Gemini with reliable non-crashing fallbacks."""

from __future__ import annotations

import asyncio
from datetime import date
from functools import lru_cache
import logging
from typing import Any, Literal
from uuid import UUID

from google import genai
from pydantic import BaseModel, Field, field_validator

from app.core.config import Settings, get_settings
from app.utils.dates import market_today
from app.utils.helpers import normalize_text, parse_iso_date

logger = logging.getLogger(__name__)


class GenerateDescriptionRequest(BaseModel):
    """Input payload for POST /api/ai/generate-description."""

    crop_name: str = Field(..., min_length=1, max_length=120)
    quantity: float = Field(..., gt=0)
    unit: str = Field(..., min_length=1, max_length=30)
    price_per_unit: float = Field(..., ge=0)
    location: str = Field(..., min_length=1, max_length=200)
    harvest_date: date
    expiry_date: date | None = None
    freshness_window_days: int | None = Field(default=None, ge=0, le=365)
    quality_notes: str | None = Field(default=None, max_length=500)
    tone: Literal["professional", "urgent", "friendly"] = "professional"

    @field_validator("crop_name", "unit", "location")
    @classmethod
    def trim_required(cls, value: str) -> str:
        """Trim surrounding whitespace and reject blank strings."""
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field must not be blank.")
        return cleaned


class GenerateDescriptionResponse(BaseModel):
    """Output payload for POST /api/ai/generate-description."""

    description: str
    used_ai: bool
    provider: str
    model: str | None = None
    note: str | None = None


class ChatMessage(BaseModel):
    """Single message turn for conversational context."""

    role: Literal["user", "assistant"]
    content: str = Field(..., min_length=1, max_length=2000)


class AIChatRequest(BaseModel):
    """Input payload for POST /api/ai/chat."""

    message: str = Field(..., min_length=1, max_length=2000)
    listing_id: UUID | None = None
    include_live_listings: bool = True
    conversation_history: list[ChatMessage] = Field(default_factory=list, max_length=10)

    @field_validator("message")
    @classmethod
    def trim_message(cls, value: str) -> str:
        """Ensure user message is non-blank."""
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Message must not be blank.")
        return cleaned


class AIChatResponse(BaseModel):
    """Output payload for POST /api/ai/chat."""

    reply: str
    used_ai: bool
    provider: str
    model: str | None = None
    referenced_listing_ids: list[UUID] = Field(default_factory=list)
    note: str | None = None


def _compute_freshness_summary(
    harvest_date: date,
    expiry_date: date | None,
    freshness_window_days: int | None,
) -> str:
    """Create a concise human-readable freshness phrase."""
    if expiry_date is not None:
        days_from_harvest = max(0, (expiry_date - harvest_date).days)
        days_left = (expiry_date - market_today()).days
        if days_left >= 0:
            return (
                f"harvested on {harvest_date.isoformat()} with a {days_from_harvest}-day "
                f"freshness window (best used by {expiry_date.isoformat()}, {days_left} day(s) remaining)"
            )
        return f"harvested on {harvest_date.isoformat()} (expiry listed as {expiry_date.isoformat()})"
    if freshness_window_days is not None:
        return (
            f"harvested on {harvest_date.isoformat()} with an estimated "
            f"{freshness_window_days}-day freshness window"
        )
    return f"harvested on {harvest_date.isoformat()}"


def _build_fallback_description(req: GenerateDescriptionRequest) -> str:
    """Build a structured, buyer-ready crop description without external AI."""
    freshness_phrase = _compute_freshness_summary(
        req.harvest_date,
        req.expiry_date,
        req.freshness_window_days,
    )
    price_phrase = (
        "offered free for immediate surplus rescue"
        if req.price_per_unit == 0
        else f"priced at {req.price_per_unit:.2f} per {req.unit}"
    )

    if req.tone == "urgent":
        lead = (
            f"Urgent surplus rescue available: {req.quantity:g} {req.unit} of fresh "
            f"{req.crop_name} located in {req.location}, {price_phrase}."
        )
        cta = "Ideal for restaurants, wholesalers, and processors able to arrange quick pickup."
    elif req.tone == "friendly":
        lead = (
            f"Fresh farm-direct {req.crop_name} ready for pickup in {req.location}! "
            f"We have {req.quantity:g} {req.unit} available, {price_phrase}."
        )
        cta = "Send an order request today to rescue this harvest and reduce food waste."
    else:
        lead = (
            f"Surplus lot of {req.quantity:g} {req.unit} of {req.crop_name} available in "
            f"{req.location}, {price_phrase}."
        )
        cta = "Suitable for commercial kitchens, retailers, wholesalers, and food processors."

    details = f"This batch was {freshness_phrase}."
    if req.quality_notes:
        details += f" Quality notes: {req.quality_notes.strip()}"

    return f"{lead} {details} {cta}"


def _format_listings_for_prompt(listings: list[dict[str, Any]]) -> str:
    """Format active crop listings safely for AI context without sensitive fields."""
    if not listings:
        return "No live crop listings were loaded."

    lines: list[str] = []
    for item in listings[:15]:
        lines.append(
            f"- ID {item.get('id')}: {item.get('crop_name')} | "
            f"{item.get('quantity')} {item.get('unit')} @ {item.get('price_per_unit')}/{item.get('unit')} | "
            f"Location: {item.get('location')} | Harvest: {item.get('harvest_date')} | "
            f"Expiry: {item.get('expiry_date')} | Status: {item.get('status')}"
        )
    return "\n".join(lines)


def _query_tokens(text: str) -> set[str]:
    """Extract normalized alphanumeric word tokens (>=3 chars) and singular stems."""
    cleaned = "".join(ch if ch.isalnum() else " " for ch in normalize_text(text))
    tokens: set[str] = set()
    for word in cleaned.split():
        if len(word) < 3:
            continue
        tokens.add(word)
        if word.endswith("es") and len(word) > 4:
            tokens.add(word[:-2])
        if word.endswith("s") and len(word) > 3:
            tokens.add(word[:-1])
    return tokens


def _build_fallback_chat_reply(
    req: AIChatRequest,
    listings: list[dict[str, Any]],
) -> tuple[str, list[UUID]]:
    """Provide a helpful, query-specific rule-based response when Gemini is unavailable."""
    query = normalize_text(req.message)
    q_tokens = _query_tokens(req.message)
    referenced_ids: list[UUID] = []

    # 1. Token-aware matching against live crop names and locations
    matching_listings: list[dict[str, Any]] = []
    for item in listings:
        crop = normalize_text(str(item.get("crop_name", "")))
        loc = normalize_text(str(item.get("location", "")))
        item_tokens = _query_tokens(f"{crop} {loc}")
        if (
            (crop and crop in query)
            or (loc and loc in query)
            or bool(q_tokens & item_tokens)
        ):
            matching_listings.append(item)

    if matching_listings:
        summaries: list[str] = []
        for item in matching_listings[:5]:
            if item.get("id"):
                referenced_ids.append(UUID(str(item["id"])))
            expiry_str = item.get("expiry_date")
            urgency = ""
            if expiry_str:
                days_left = (parse_iso_date(expiry_str) - market_today()).days
                urgency = f", {days_left} day(s) until expiry" if days_left >= 0 else ", expired"
            summaries.append(
                f"• {item.get('crop_name')}: {item.get('quantity')} {item.get('unit')} "
                f"at {item.get('price_per_unit')}/{item.get('unit')} in {item.get('location')} "
                f"(status: {item.get('status')}{urgency})"
            )
        reply = (
            "Here are matching surplus crop listings currently on FarmRescue AI:\n"
            + "\n".join(summaries)
            + "\nYou can inspect details or place a rescue order from your Buyer Dashboard."
        )
        return reply, referenced_ids

    # 2. Matching engine / scoring queries
    if any(word in query for word in ("match", "score", "algorithm", "recommend", "weight", "rank")):
        reply = (
            "FarmRescue AI uses a transparent rule-based matching engine with four weighted "
            "factors: Location compatibility (35%), Quantity compatibility (30%), "
            "Freshness/urgency (20%), and Price compatibility (15%). Each recommendation "
            "returns its total score out of 100 along with a factor-by-factor explanation."
        )
        return reply, referenced_ids

    # 3. Order workflow / fulfillment / cancellation queries
    if any(word in query for word in ("order", "buy", "purchase", "request", "status", "pickup", "cancel", "confirm")):
        reply = (
            "To buy surplus produce, submit a purchase request via POST /api/orders with the "
            "listing_id, buyer_id, and desired quantity. Orders start as 'pending' and can "
            "progress through 'confirmed', 'ready_for_pickup', and 'completed' (farmers), or "
            "be cancelled by the buyer/farmer via PATCH /api/orders/{order_id}/status."
        )
        return reply, referenced_ids

    # 4. Farmer / listing creation queries
    if any(word in query for word in ("sell", "farmer", "publish", "post", "create", "list", "draft", "description")):
        reply = (
            "Farmers can publish surplus harvest lots from the Farmer Dashboard (POST /api/listings) "
            "with crop name, quantity, unit, price per unit, pickup location, harvest date, and "
            "expiry/freshness window. You can also generate buyer-ready copy via POST /api/ai/generate-description."
        )
        return reply, referenced_ids

    # 5. Inventory browsing queries when no specific crop/location matched
    if listings and any(
        word in query for word in ("listing", "crop", "available", "surplus", "what", "show", "price", "inventory", "produce", "stock")
    ):
        summaries = []
        for item in listings[:5]:
            if item.get("id"):
                referenced_ids.append(UUID(str(item["id"])))
            summaries.append(
                f"• {item.get('crop_name')}: {item.get('quantity')} {item.get('unit')} "
                f"at {item.get('price_per_unit')}/{item.get('unit')} in {item.get('location')}"
            )
        reply = "Currently available surplus listings:\n" + "\n".join(summaries)
        return reply, referenced_ids

    # 6. Greetings
    if q_tokens & {"hello", "hey", "greetings", "morning", "afternoon", "evening"} or query in {"hi", "hello", "hey"}:
        count_note = (
            f" There are currently {len(listings)} active surplus listing(s) loaded."
            if listings
            else ""
        )
        reply = (
            f"Hello!{count_note} Ask me about specific crops or cities, how matching scores "
            "work (35% location, 30% quantity, 20% freshness, 15% price), or order workflows."
        )
        return reply, referenced_ids

    # 7. Contextual fallback for other questions (avoids repeating a static welcome banner)
    if listings:
        crop_names = ", ".join(
            dict.fromkeys(str(item.get("crop_name")) for item in listings[:5] if item.get("crop_name"))
        )
        reply = (
            f"I couldn't reach the live Gemini model for \"{req.message.strip()}\", and no "
            f"specific crop filter matched. Available surplus crops right now include: {crop_names}. "
            "Try asking about one of these crops, a pickup city, matching weights, or order status."
        )
    else:
        reply = (
            f"I couldn't process \"{req.message.strip()}\" with the live Gemini model right now, "
            "and no active crop listings were found. You can ask about FarmRescue AI matching "
            "(35% location, 30% quantity, 20% freshness, 15% price), listing creation, or order tracking."
        )
    return reply, referenced_ids


@lru_cache(maxsize=2)
def _get_gemini_client(api_key: str) -> genai.Client:
    """Reuse genai.Client instances per API key for HTTP connection pooling."""
    return genai.Client(api_key=api_key)


_gemini_semaphore: asyncio.Semaphore | None = None
_gemini_semaphore_limit: int = 0


def _get_gemini_semaphore(max_concurrency: int) -> asyncio.Semaphore:
    """Bound concurrent outbound Gemini API calls to avoid thread/quota exhaustion."""
    global _gemini_semaphore, _gemini_semaphore_limit
    limit = max(1, max_concurrency)
    if _gemini_semaphore is None or _gemini_semaphore_limit != limit:
        _gemini_semaphore = asyncio.Semaphore(limit)
        _gemini_semaphore_limit = limit
    return _gemini_semaphore


async def _call_gemini(
    prompt: str,
    system_instruction: str,
    settings: Settings,
) -> tuple[str, str]:
    """Invoke Gemini Interactions API via google-genai SDK with concurrency cap & timeout."""
    api_key = settings.effective_gemini_key
    if not api_key:
        raise ValueError("Gemini API key is not configured.")

    candidate_models = [settings.gemini_model]
    if settings.gemini_model != "gemini-3.5-flash-lite":
        candidate_models.append("gemini-3.5-flash-lite")

    def _run() -> tuple[str, str]:
        client = _get_gemini_client(api_key)
        last_exc: Exception | None = None
        for model_name in candidate_models:
            try:
                interaction = client.interactions.create(
                    model=model_name,
                    input=prompt,
                    system_instruction=system_instruction,
                    store=False,
                    timeout=15.0,
                )
                text = (getattr(interaction, "output_text", None) or "").strip()
                if not text:
                    raise RuntimeError("Gemini returned an empty response.")
                return text, model_name
            except Exception as exc:
                last_exc = exc
                logger.warning(
                    "Gemini call with model '%s' failed (%s); trying next option if available.",
                    model_name,
                    type(exc).__name__,
                )
        assert last_exc is not None
        raise last_exc

    sem = _get_gemini_semaphore(settings.gemini_max_concurrency)
    async with sem:
        return await asyncio.wait_for(asyncio.to_thread(_run), timeout=35.0)


async def generate_crop_description(
    req: GenerateDescriptionRequest,
    settings: Settings | None = None,
) -> GenerateDescriptionResponse:
    """Generate a clear crop listing description using Gemini or a safe fallback."""
    cfg = settings or get_settings()

    if not cfg.is_gemini_configured:
        return GenerateDescriptionResponse(
            description=_build_fallback_description(req),
            used_ai=False,
            provider="fallback_template",
            model=None,
            note="GEMINI_API_KEY is not configured; returned a structured fallback description.",
        )

    freshness_phrase = _compute_freshness_summary(
        req.harvest_date,
        req.expiry_date,
        req.freshness_window_days,
    )
    system_instruction = (
        "You are an agricultural marketplace copywriter for FarmRescue AI. "
        "Write clear, honest, buyer-ready descriptions for surplus crops in 2-4 sentences. "
        "Only state facts provided in the prompt; never invent organic certifications or claims."
    )
    prompt = (
        f"Write a {req.tone} surplus crop listing description for buyers "
        "(restaurants, retailers, wholesalers, food processors).\n"
        f"- Crop: {req.crop_name}\n"
        f"- Quantity: {req.quantity:g} {req.unit}\n"
        f"- Price: {req.price_per_unit:.2f} per {req.unit}\n"
        f"- Location: {req.location}\n"
        f"- Freshness: {freshness_phrase}\n"
        f"- Quality notes: {req.quality_notes or 'None provided'}"
    )

    try:
        text, used_model = await _call_gemini(
            prompt=prompt,
            system_instruction=system_instruction,
            settings=cfg,
        )
        return GenerateDescriptionResponse(
            description=text,
            used_ai=True,
            provider="gemini",
            model=used_model,
        )
    except Exception as exc:
        logger.warning("Gemini description generation failed (%s); using fallback.", type(exc).__name__)
        return GenerateDescriptionResponse(
            description=_build_fallback_description(req),
            used_ai=False,
            provider="fallback_template",
            model=None,
            note="Gemini request failed; returned a structured fallback description.",
        )


async def answer_platform_chat(
    req: AIChatRequest,
    listings_context: list[dict[str, Any]],
    settings: Settings | None = None,
) -> AIChatResponse:
    """Answer user questions about crop listings and FarmRescue AI."""
    cfg = settings or get_settings()
    referenced_ids = [
        UUID(str(item["id"]))
        for item in listings_context[:15]
        if item.get("id")
    ]

    if not cfg.is_gemini_configured:
        reply, fallback_refs = _build_fallback_chat_reply(req, listings_context)
        return AIChatResponse(
            reply=reply,
            used_ai=False,
            provider="fallback_rule_based",
            model=None,
            referenced_listing_ids=fallback_refs,
            note="GEMINI_API_KEY is not configured; returned a rule-based fallback response.",
        )

    system_instruction = (
        "You are the FarmRescue AI assistant. FarmRescue AI connects farmers with surplus "
        "crops to nearby buyers (restaurants, retailers, wholesalers, food processors). "
        "Matching uses a transparent rule-based score: Location 35%, Quantity 30%, "
        "Freshness/urgency 20%, Price 15%. Be concise, accurate, and grounded in the "
        "provided listing context; never fabricate listings, prices, or order statuses."
    )

    history_text = ""
    if req.conversation_history:
        history_lines = [
            f"{turn.role.capitalize()}: {turn.content}"
            for turn in req.conversation_history[-6:]
        ]
        history_text = "Recent conversation:\n" + "\n".join(history_lines) + "\n\n"

    prompt = (
        f"{history_text}"
        f"Live listing context:\n{_format_listings_for_prompt(listings_context)}\n\n"
        f"User question: {req.message}"
    )

    try:
        reply, used_model = await _call_gemini(
            prompt=prompt,
            system_instruction=system_instruction,
            settings=cfg,
        )
        return AIChatResponse(
            reply=reply,
            used_ai=True,
            provider="gemini",
            model=used_model,
            referenced_listing_ids=referenced_ids,
        )
    except Exception as exc:
        logger.warning("Gemini chat failed (%s); using fallback.", type(exc).__name__)
        reply, fallback_refs = _build_fallback_chat_reply(req, listings_context)
        return AIChatResponse(
            reply=reply,
            used_ai=False,
            provider="fallback_rule_based",
            model=None,
            referenced_listing_ids=fallback_refs,
            note="Gemini request failed; returned a rule-based fallback response.",
        )
