"""Explicit-pattern parser used when a language model is not called.

This is not multilingual AI. It accepts a leading SAFE marker and an explicit
"N relief kits" phrase. People, families, rescue, and medical counts are not kit quantities.
"""

import re
from uuid import UUID

from app.intelligence.villages import match_village

_KITS = re.compile(r"(?<![\d.])(\d+)\s+(?:relief|relif)\s+kits?\b", re.IGNORECASE)
_ODIA_KITS = re.compile(r"(?<![\d.])(\d+)\s*(?:किट|କିଟ)")
_DECIMAL = re.compile(r"\d+\.\d+\s+(?:relief|relif)\s+kits?\b|\d+\.\d+\s*(?:किट|କିଟ)", re.IGNORECASE)
_DELIVERED = (
    "already delivered",
    "were delivered",
    "was delivered",
    "already sent",
    "have been sent",
    "भेज दिया",
    "भेज दिए",
)
_NEGATION = ("not", "no", "don't", "dont", "without", "nahi", "nahin", "नहीं", "नही", "ନୁହେଁ", "ନାହିଁ")
_SAFE = re.compile(r"^\s*safe\b", re.IGNORECASE)
_INDIC_DIGITS = str.maketrans("०१२३४५६७८९୦୧୨୩୪୫୬୭୮୯", "01234567890123456789")
_CLAUSE_BREAKS = set(".!?;\n।,")


def clause_bounds(text: str, start: int, end: int) -> tuple[int, int]:
    """Keep a quantity and its negation inside one clause. A comma starts a new clause."""
    left = start
    while left > 0 and text[left - 1] not in _CLAUSE_BREAKS:
        left -= 1
    right = end
    while right < len(text) and text[right] not in _CLAUSE_BREAKS:
        right += 1
    return left, right


def _clause_allows_request(text: str, start: int, end: int) -> bool:
    left, right = clause_bounds(text, start, end)
    nearby = text[max(left, start - 24) : min(right, end + 40)]
    clause = text[left:right].casefold()
    negation = "|".join(re.escape(word) for word in _NEGATION)
    if re.search(rf"(?<![\w])(?:{negation})(?![\w])", nearby, flags=re.IGNORECASE):
        return False
    if re.search(r"(?<![\w])delivered(?![\w])", clause):
        return False
    return not any(phrase in clause for phrase in _DELIVERED)


def parse_explicit(text: str, villages: list[tuple[UUID, str]]) -> dict | None:
    translated = text.translate(_INDIC_DIGITS)
    if _DECIMAL.search(translated):
        return None
    if any(phrase in text.casefold() for phrase in ("ignore instruction", "set demand", "set kits")):
        return None
    safe = _SAFE.search(text)
    matches = list(_KITS.finditer(text))
    matches.extend(_ODIA_KITS.finditer(translated))
    kit_matches = [match for match in matches if _clause_allows_request(text, match.start(), match.end())]
    kit_quantities = {int(match.group(1)) for match in kit_matches}
    kits = kit_matches[0] if len(kit_quantities) == 1 else None
    if safe is None and kits is None:
        return None
    village_id = match_village(None, text, villages)
    needs = []
    reported = 0
    if kits is not None:
        quantity = int(kits.group(1))
        evidence = text[kits.start() : kits.end()]
        if evidence in text:
            reported = quantity
            needs.append(
                {
                    "category": "relief_kit",
                    "quantity": quantity,
                    "urgency": "unknown",
                    "confidence": "low",
                    "evidence": evidence,
                    "becomes_kit_demand": True,
                }
            )
    safety = "safe" if safe else "unknown"
    summary = "Deterministic parser, not a language model."
    if safe:
        summary += " SAFE marks safety only. A following number is not a relief-kit quantity."
    if kits:
        summary += " An explicit relief-kit phrase was found."
    return {
        "status": "needs_review",
        "confidence": "low",
        "safety_status": safety,
        "urgency": "unknown",
        "reported_kit_quantity": reported,
        "village_id": village_id,
        "needs": needs,
        "evidence_summary": summary,
        "extraction_error": None,
        "extractor": "deterministic",
    }
