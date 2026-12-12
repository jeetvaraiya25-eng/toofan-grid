"""Explicit-pattern parser used when a language model is not called.

This is not multilingual AI. It accepts a leading SAFE marker and an explicit
"N relief kits" phrase. People, families, rescue, and medical counts are not kit quantities.
"""

import re
from uuid import UUID

from app.intelligence.villages import match_village

_KITS = re.compile(r"(\d+)\s+relief\s+kits?\b", re.IGNORECASE)
_SAFE = re.compile(r"^\s*safe\b", re.IGNORECASE)


def parse_explicit(text: str, villages: list[tuple[UUID, str]]) -> dict | None:
    safe = _SAFE.search(text)
    kits = _KITS.search(text)
    if safe is None and kits is None:
        return None
    village_id = match_village(None, text, villages)
    needs = []
    reported = 0
    if kits is not None:
        quantity = int(kits.group(1))
        evidence = kits.group(0)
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
