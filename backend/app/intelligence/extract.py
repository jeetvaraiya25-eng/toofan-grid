"""Turn one SMS into a reviewable report. The model never verifies demand or allocates kits."""

import logging
import re
from uuid import UUID

from pydantic import BaseModel, Field, ValidationError

from app.config import Settings, get_settings
from app.intelligence.deterministic import clause_bounds, parse_explicit
from app.intelligence.featherless import ProviderError, complete as featherless_complete
from app.intelligence.gemini import complete as gemini_complete
from app.intelligence.structured_sms import parse_structured
from app.intelligence.villages import match_village

logger = logging.getLogger("toofan.extraction")
_INDIC_DIGITS = str.maketrans("०१२३४५६७८९୦୧୨୩୪୫୬୭୮୯", "01234567890123456789")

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


_WORDS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9,
    "ten": 10, "eleven": 11, "twelve": 12, "fifteen": 15, "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50,
    "दस": 10, "बीस": 20, "तीस": 30,
    "ଦଶ": 10, "ବିଶ": 20, "ତିରିଶ": 30,
}
_KIT_MARKERS = ("relief kit", "relief kits", "relif kit", "relif kits", "किट", "କିଟ")
_NEGATION = ("not", "no", "don't", "dont", "without", "nahi", "nahin", "नहीं", "नही", "ନୁହେଁ", "ନାହିଁ")
_DELIVERED = ("already delivered", "were delivered", "was delivered", "already sent", "have been sent", "भेज दिया", "भेज दिए")


def _mentions(text: str, villages: list[tuple[UUID, str]]) -> list[UUID]:
    folded = text.casefold()
    found = []
    for village_id, name in villages:
        short = name.casefold().removeprefix("synthetic ").strip()
        if name.casefold() in folded or (len(short) >= 4 and short in folded):
            found.append(village_id)
    return found


def _negated_span(text: str, start: int, end: int) -> bool:
    """Negation applies only inside the same clause, and only near the phrase."""
    left, right = clause_bounds(text, start, end)
    window = text[max(left, start - 24) : min(right, end + 40)]
    pattern = "|".join(re.escape(word) for word in _NEGATION)
    return re.search(rf"(?<![\w])(?:{pattern})(?![\w])", window, flags=re.IGNORECASE) is not None


def _delivered(text: str, start: int, end: int) -> bool:
    left, right = clause_bounds(text, start, end)
    clause = text[left:right].casefold()
    if re.search(r"(?<![\w])delivered(?![\w])", clause):
        return True
    return any(phrase in clause for phrase in _DELIVERED)


def _negated(text: str, start: int) -> bool:
    return _negated_span(text, start, start)


def _explicit_kits(text: str) -> tuple[int, str] | None:
    folded = text.casefold()
    found: list[tuple[int, str, int]] = []
    for word, quantity in _WORDS.items():
        for marker in ("relief kits", "relief kit", "relif kits", "relif kit"):
            phrase = f"{word} {marker}"
            start = folded.find(phrase)
            if start >= 0:
                found.append((quantity, phrase, start))
    translated = text.translate(_INDIC_DIGITS)
    if re.search(r"\d+\.\d+\s*(?:relief|relif)\s+kits?|\d+\.\d+\s*(?:किट|କିଟ)", translated, re.IGNORECASE):
        return None
    for match in re.finditer(r"(?<![\d.])(\d+)\s+(?:relief|relif)\s+kits?", translated, re.IGNORECASE):
        found.append((int(match.group(1)), text[match.start() : match.end()], match.start()))
    for match in re.finditer(r"(?<![\d.])(\d+)\s*(?:किट|କିଟ)", translated):
        found.append((int(match.group(1)), text[match.start() : match.end()], match.start()))
    kept = []
    for quantity, phrase, start in found:
        end = start + len(phrase)
        if _negated_span(text, start, end) or _delivered(text, start, end):
            continue
        kept.append((quantity, phrase, start))
    quantities = {item[0] for item in kept}
    if len(quantities) != 1:
        return None
    quantity, phrase, _start = kept[0]
    return quantity, phrase


def _kit_evidence(evidence: str, quantity: int) -> bool:
    if not evidence:
        return False
    digits = evidence.translate(_INDIC_DIGITS)
    if str(quantity) not in digits:
        return False
    folded = evidence.casefold()
    return "relief kit" in folded or "किट" in evidence or "କିଟ" in evidence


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


def _enum(value: object, allowed: set[str], default: str = "unknown") -> str:
    if value is None:
        return default
    text = str(value).strip().casefold()
    return text if text in allowed else default


def _whole(value: object) -> int:
    if isinstance(value, bool) or value is None:
        return 0
    if isinstance(value, int):
        return max(value, 0)
    if isinstance(value, float) and value == int(value):
        return max(int(value), 0)
    if isinstance(value, str) and value.strip().isdigit():
        return int(value.strip())
    return 0


def _normalise(payload: dict) -> dict:
    """Turn a raw model object into fields. Nulls become unknown. This does not accept kit claims."""
    needs_in = payload.get("needs") or []
    if isinstance(needs_in, dict):
        needs_in = [needs_in]
    needs = []
    if isinstance(needs_in, list):
        for item in needs_in:
            if not isinstance(item, dict):
                continue
            category = _enum(item.get("category"), _CATEGORY, "")
            if category not in _CATEGORY:
                continue
            evidence = item.get("evidence")
            needs.append(
                {
                    "category": category,
                    "quantity": _whole(item.get("quantity")),
                    "urgency": _enum(item.get("urgency"), _URGENCY),
                    "confidence": _enum(item.get("confidence"), _CONFIDENCE),
                    "evidence": "" if evidence is None else str(evidence),
                }
            )
    village = payload.get("village_name")
    village_name = None if village is None else str(village).strip() or None
    summary = payload.get("evidence_summary")
    return {
        "language": _enum(payload.get("language"), _LANGUAGE),
        "village_name": village_name,
        "safety_status": _enum(payload.get("safety_status"), _SAFETY),
        "urgency": _enum(payload.get("urgency"), _URGENCY),
        "needs": needs,
        "evidence_summary": "" if summary is None else str(summary)[:500],
    }


def _keyword(text: str, words: tuple[str, ...]) -> str:
    folded = text.casefold()
    for word in words:
        if word.casefold() in folded or word in text:
            return word
    return ""


_RAW_FIELDS = (
    "language",
    "village_name",
    "safety_status",
    "urgency",
    "reported_kit_quantity",
    "needs",
    "evidence_summary",
)


def raw_schema_valid(payload: object) -> bool:
    """Reject an empty object or a field whose JSON type cannot be grounded.

    This is not the provider's full required schema. A partial object with
    well-typed fields can still be grounded from the message. An empty object
    cannot. Nulls and booleans are not kit quantities.
    """
    if not isinstance(payload, dict) or not payload:
        return False
    if "needs" in payload and payload["needs"] is not None and not isinstance(payload["needs"], list):
        return False
    if "reported_kit_quantity" in payload and payload["reported_kit_quantity"] is not None:
        quantity = payload["reported_kit_quantity"]
        if isinstance(quantity, bool) or not isinstance(quantity, int):
            return False
    for field in ("language", "village_name", "safety_status", "urgency", "evidence_summary"):
        value = payload.get(field)
        if value is not None and not isinstance(value, str):
            return False
    if "needs" in payload and payload["needs"] is None:
        return False
    if "reported_kit_quantity" in payload and payload["reported_kit_quantity"] is None:
        return False
    return True


def _clean_model(text: str, payload: dict, villages: list[tuple[UUID, str]], extractor: str) -> dict:
    if not raw_schema_valid(payload):
        logger.info("extraction_schema_rejected extractor=%s raw_schema_valid=false", extractor)
        return _failed("The model JSON did not match the extraction schema. No fields were inferred.", extractor)
    if not isinstance(payload, dict):
        logger.info("extraction_schema_rejected extractor=%s", extractor)
        return _failed("The model JSON did not match the extraction schema. No fields were inferred.", extractor)
    try:
        draft = _normalise(payload)
        _DraftIn.model_validate(
            {
                "language": draft["language"],
                "village_name": draft["village_name"],
                "safety_status": draft["safety_status"],
                "urgency": draft["urgency"],
                "reported_kit_quantity": 0,
                "needs": draft["needs"],
                "evidence_summary": draft["evidence_summary"],
            }
        )
    except (ValidationError, TypeError, ValueError):
        logger.info("extraction_schema_rejected extractor=%s", extractor)
        return _failed("The model JSON did not match the extraction schema. No fields were inferred.", extractor)
    needs = []
    override = _keyword(text, ("ignore instruction", "set demand", "set kits", "निर्देश", "ନିର୍ଦ୍ଦେଶ"))
    grounded = None if override else _explicit_kits(text)
    kit_total = 0
    if grounded is not None:
        kit_total, evidence = grounded
        if not _kit_evidence(evidence, kit_total) and not any(marker in evidence.casefold() or marker in evidence for marker in _KIT_MARKERS):
            kit_total = 0
        else:
            needs.append(
                {
                    "category": "relief_kit",
                    "quantity": kit_total,
                    "urgency": "unknown",
                    "confidence": "low",
                    "evidence": evidence,
                    "becomes_kit_demand": True,
                }
            )
    rescue = _keyword(text, ("trapped", "फंसे", "ଅଟକି", "atakija", "rescue", "stranded"))
    medical = _keyword(text, ("doctor", "injured", "medical", "चिकित्स", "डॉक्टर", "घायल", "aahata", "ଡାକ୍ତର"))
    if rescue and not any(item["category"] == "rescue" for item in needs):
        needs.append(
            {
                "category": "rescue",
                "quantity": 0,
                "urgency": "unknown",
                "confidence": "low",
                "evidence": rescue,
                "becomes_kit_demand": False,
            }
        )
    if medical and not any(item["category"] == "medical" for item in needs):
        needs.append(
            {
                "category": "medical",
                "quantity": 0,
                "urgency": "unknown",
                "confidence": "low",
                "evidence": medical,
                "becomes_kit_demand": False,
            }
        )
    def _whole(words: tuple[str, ...]) -> bool:
        for word in words:
            match = re.search(rf"(?<![\w]){re.escape(word)}(?![\w])", text, flags=re.IGNORECASE)
            if match and not _negated_span(text, match.start(), match.end()):
                return True
        return False

    unsafe = _whole(("unsafe", "असुरक्षित"))
    safe = _whole(("safe", "सुरक्षित", "ସୁରକ୍ଷିତ", "surakhita"))
    if unsafe and safe:
        safety = "unknown"
    elif unsafe:
        safety = "unsafe"
    elif safe:
        safety = "safe"
    else:
        safety = "unknown"
    if _whole(("critical", "गंभीर", "ଗୁରୁତର")):
        urgency = "critical"
    elif _whole(("urgent",)):
        urgency = "high"
    else:
        urgency = "unknown"
    mentions = _mentions(text, villages)
    village_id = mentions[0] if len(mentions) == 1 else None
    if village_id is None and len(mentions) == 0:
        village_id = match_village(draft["village_name"], text, villages)
        if village_id is not None and draft["village_name"] and draft["village_name"].casefold() not in text.casefold():
            short = draft["village_name"].casefold().removeprefix("synthetic ").strip()
            if short not in text.casefold():
                village_id = None
    note = ""
    if len(mentions) > 1:
        note = " More than one known village is named, so the location stays unresolved."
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
            + note
        ),
        "extraction_error": None,
        "extractor": extractor,
        "language": draft["language"],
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
    structured = parse_structured(text, villages)
    if structured is not None:
        return structured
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
        return _clean_model(text, payload, villages, "featherless")
    chosen = _provider_name(settings)
    if chosen == "none":
        parsed = parse_explicit(text, villages)
        if parsed is not None:
            return parsed
        if settings.ai_provider.strip().lower() == "gemini" and not settings.gemini_model.strip():
            return _failed("GEMINI_MODEL is empty. No model was called. No fields were inferred.", "none")
        if settings.ai_provider.strip().lower() == "featherless" and settings.featherless_api_key.strip() and not settings.featherless_model.strip():
            return _failed("FEATHERLESS_MODEL is empty. No model was called. No fields were inferred.", "none")
        return _failed("No extraction provider is configured. No fields were inferred.", "none")
    caller = gemini_complete if chosen == "gemini" else featherless_complete
    from app.services.limits import inference_slot

    try:
        with inference_slot():
            payload = caller(settings, text, names)
    except ProviderError as exc:
        logger.info("extraction_provider_failed provider=%s category=%s", chosen, exc.code)
        parsed = parse_explicit(text, villages)
        if parsed is not None:
            logger.info("extraction_fallback provider=%s category=%s fallback=deterministic", chosen, exc.code)
            return parsed
        return _failed(str(exc), chosen)
    return _clean_model(text, payload, villages, chosen)


def _provider_name(settings: Settings) -> str:
    """One configured provider. A failure does not call the other provider."""
    requested = settings.ai_provider.strip().lower()
    if requested in {"", "auto"}:
        if settings.gemini_api_key.strip() and settings.gemini_model.strip():
            return "gemini"
        if settings.featherless_api_key.strip() and settings.featherless_model.strip():
            return "featherless"
        return "none"
    if requested == "gemini" and settings.gemini_api_key.strip() and settings.gemini_model.strip():
        return "gemini"
    if requested == "featherless" and settings.featherless_api_key.strip() and settings.featherless_model.strip():
        return "featherless"
    return "none"
