"""Turn one SMS into a reviewable report. The model never verifies demand or allocates kits."""

from uuid import UUID

from pydantic import BaseModel, Field, ValidationError

from app.config import Settings, get_settings
from app.intelligence.deterministic import parse_explicit
from app.intelligence.featherless import ProviderError, complete
from app.intelligence.villages import match_village

_URGENCY = {"low", "medium", "high", "critical", "unknown"}
_CONFIDENCE = {"low", "medium", "high", "unknown"}
_SAFETY = {"safe", "unsafe", "unknown"}
_LANGUAGE = {"odia", "hindi", "english", "mixed", "unknown"}
_CATEGORY = {"relief_kit", "rescue", "medical", "other"}


class _NeedIn(BaseModel):
    category: str
    quantity: int = 0
    urgency: str = "unknown"
    confidence: str = "unknown"
    evidence: str = ""


class _DraftIn(BaseModel):
    language: str | None = None
    village_name: str | None = None
    safety_status: str = "unknown"
    urgency: str = "unknown"
    reported_kit_quantity: int = 0
    needs: list[_NeedIn] = Field(default_factory=list)
    evidence_summary: str = ""


def _failed(message: str, extractor: str) -> dict:
    return {
        "status": "extraction_failed",
        "confidence": "unknown",
        "safety_status": "unknown",
        "urgency": "unknown",
        "reported_kit_quantity": 0,
        "village_id": None,
        "needs": [],
        "evidence_summary": "",
        "extraction_error": message,
        "extractor": extractor,
    }


def _clean_model(text: str, payload: dict, villages: list[tuple[UUID, str]]) -> dict:
    try:
        draft = _DraftIn.model_validate(payload)
    except ValidationError:
        return _failed("Featherless JSON did not match the extraction schema. No fields were inferred.", "featherless")
    needs = []
    kit_total = 0
    for need in draft.needs:
        category = need.category if need.category in _CATEGORY else None
        if category is None or need.quantity < 0:
            continue
        evidence = need.evidence if need.evidence and need.evidence in text else ""
        confidence = need.confidence if need.confidence in _CONFIDENCE else "unknown"
        if category == "relief_kit":
            if not evidence or str(need.quantity) not in evidence:
                continue
            kit_total += need.quantity
        elif not evidence:
            confidence = "low"
        urgency = need.urgency if need.urgency in _URGENCY else "unknown"
        needs.append(
            {
                "category": category,
                "quantity": need.quantity if category == "relief_kit" or evidence else 0,
                "urgency": urgency,
                "confidence": "low" if not evidence else confidence,
                "evidence": evidence,
                "becomes_kit_demand": category == "relief_kit",
            }
        )
    safety = draft.safety_status if draft.safety_status in _SAFETY else "unknown"
    urgency = draft.urgency if draft.urgency in _URGENCY else "unknown"
    village_id = match_village(draft.village_name, text, villages)
    return {
        "status": "needs_review",
        "confidence": "unknown",
        "safety_status": safety,
        "urgency": urgency,
        "reported_kit_quantity": kit_total,
        "village_id": village_id,
        "needs": needs,
        "evidence_summary": (
            "Language model extraction. Confidence is an uncalibrated signal, not a proven probability. "
            "A person must verify this report before it can affect relief demand."
        ),
        "extraction_error": None,
        "extractor": "featherless",
        "language": draft.language if draft.language in _LANGUAGE else "unknown",
    }


def extract_message(
    text: str,
    villages: list[tuple[UUID, str]],
    settings: Settings | None = None,
    provider=None,
) -> dict:
    """Extract fields. provider is a test double. Production calls Featherless only when configured."""
    settings = settings or get_settings()
    names = [name for _village_id, name in villages]
    if provider is not None:
        try:
            payload = provider(text, names)
        except ProviderError as exc:
            parsed = parse_explicit(text, villages)
            if parsed is not None:
                return parsed
            return _failed(str(exc), "featherless")
        if not isinstance(payload, dict):
            return _failed("The extraction provider returned an invalid payload. No fields were inferred.", "featherless")
        return _clean_model(text, payload, villages)
    configured = bool(settings.featherless_api_key.strip() and settings.featherless_model.strip())
    if not configured:
        parsed = parse_explicit(text, villages)
        if parsed is not None:
            return parsed
        if settings.featherless_api_key.strip() and not settings.featherless_model.strip():
            return _failed("FEATHERLESS_MODEL is empty. No model was called. No fields were inferred.", "none")
        return _failed("Featherless is not configured. No fields were inferred.", "none")
    try:
        payload = complete(settings, text, names)
    except ProviderError as exc:
        parsed = parse_explicit(text, villages)
        if parsed is not None:
            return parsed
        return _failed(str(exc), "featherless")
    return _clean_model(text, payload, villages)
