"""Structured citizen SMS. This parser is not a language model and does not call a provider.

Accepted form, with the kind first and fields separated by vertical bars:

HELP | VILLAGE=Synthetic Ratnapur | KITS=20
SAFE | VILLAGE=Synthetic Belpadia
MEDICAL | VILLAGE=Synthetic Kharodpur | PEOPLE=3
RESCUE | VILLAGE=Synthetic Danpur | PEOPLE=12

Kinds: HELP, SAFE, MEDICAL, RESCUE.
Hindi kinds: मदद, सुरक्षित, चिकित्सा, बचाव.
Odia kinds: ସହାୟତା, ସୁରକ୍ଷିତ, ଚିକିତ୍ସା, ଉଦ୍ଧାର.
Fields: VILLAGE, KITS, PEOPLE, FAMILIES.
People and family counts are stored as needs. They are never relief-kit quantities.
A line that is not in this form returns None. A malformed structured line is an extraction failure.
"""

from uuid import UUID

from app.intelligence.villages import match_village

_KINDS = {
    "help": "relief_kit",
    "safe": "safe",
    "medical": "medical",
    "rescue": "rescue",
    "मदद": "relief_kit",
    "सुरक्षित": "safe",
    "चिकित्सा": "medical",
    "बचाव": "rescue",
    "ସହାୟତା": "relief_kit",
    "ସୁରକ୍ଷିତ": "safe",
    "ଚିକିତ୍ସା": "medical",
    "ଉଦ୍ଧାର": "rescue",
}
_FIELDS = {
    "village": "village",
    "gaon": "village",
    "गांव": "village",
    "ଗାଁ": "village",
    "kits": "kits",
    "kit": "kits",
    "किट": "kits",
    "କିଟ": "kits",
    "people": "people",
    "लोग": "people",
    "ଲୋକ": "people",
    "families": "families",
    "परिवार": "families",
    "ପରିବାର": "families",
}


def _failed(message: str) -> dict:
    return {
        "status": "extraction_failed",
        "confidence": "unknown",
        "safety_status": "unknown",
        "urgency": "unknown",
        "reported_kit_quantity": 0,
        "village_id": None,
        "needs": [],
        "evidence_summary": "Structured SMS parser, not a language model.",
        "extraction_error": message,
        "extractor": "structured_sms",
        "language": "unknown",
    }


def parse_structured(text: str, villages: list[tuple[UUID, str]]) -> dict | None:
    stripped = " ".join(text.strip().split())
    if "|" not in stripped:
        return None
    kind_text, _, rest = stripped.partition("|")
    kind = _KINDS.get(kind_text.strip().casefold())
    if kind is None:
        return None
    fields: dict[str, str] = {}
    for part in rest.split("|"):
        if not part.strip():
            return _failed("A structured field is empty. No fields were inferred.")
        key_text, separator, value = part.partition("=")
        if separator != "=" or not value.strip():
            return _failed("A structured field must be KEY=VALUE. No fields were inferred.")
        key = _FIELDS.get(key_text.strip().casefold())
        if key is None or key in fields:
            return _failed("A structured field is unknown or repeated. No fields were inferred.")
        fields[key] = value.strip()
    kits = people = families = 0
    for name in ("kits", "people", "families"):
        if name not in fields:
            continue
        if not fields[name].isdigit():
            return _failed(f"The structured {name} value is not a whole number. No fields were inferred.")
        if name == "kits":
            kits = int(fields[name])
        elif name == "people":
            people = int(fields[name])
        else:
            families = int(fields[name])
    if kind == "relief_kit" and "kits" not in fields:
        return _failed("HELP requires KITS. People and families are not kit quantities.")
    if kind == "safe" and kits:
        return _failed("SAFE cannot carry a kit quantity. No fields were inferred.")
    village_id = None
    if "village" in fields:
        village_id = match_village(fields["village"], text, villages)
        if village_id is None:
            return _failed("The structured village does not match one known village. No fields were inferred.")
    needs = []
    if kits:
        needs.append(
            {
                "category": "relief_kit",
                "quantity": kits,
                "urgency": "unknown",
                "confidence": "low",
                "evidence": f"KITS={kits}",
                "becomes_kit_demand": True,
            }
        )
    if people:
        person_category = "medical" if kind == "medical" else "rescue" if kind == "rescue" else "other"
        needs.append(
            {
                "category": person_category,
                "quantity": people,
                "urgency": "unknown",
                "confidence": "low",
                "evidence": f"PEOPLE={people}",
                "becomes_kit_demand": False,
            }
        )
    if families:
        needs.append(
            {
                "category": "other",
                "quantity": families,
                "urgency": "unknown",
                "confidence": "low",
                "evidence": f"FAMILIES={families}",
                "becomes_kit_demand": False,
            }
        )
    if kind == "medical" and not any(item["category"] == "medical" for item in needs):
        needs.append(
            {
                "category": "medical",
                "quantity": 0,
                "urgency": "unknown",
                "confidence": "low",
                "evidence": "MEDICAL",
                "becomes_kit_demand": False,
            }
        )
    if kind == "rescue" and not any(item["category"] == "rescue" for item in needs):
        needs.append(
            {
                "category": "rescue",
                "quantity": 0,
                "urgency": "unknown",
                "confidence": "low",
                "evidence": "RESCUE",
                "becomes_kit_demand": False,
            }
        )
    return {
        "status": "needs_review",
        "confidence": "low",
        "safety_status": "safe" if kind == "safe" else "unknown",
        "urgency": "unknown",
        "reported_kit_quantity": kits if kind == "relief_kit" else 0,
        "village_id": village_id,
        "needs": needs,
        "evidence_summary": "Structured SMS parser, not a language model. A person must verify this report before it can affect relief demand.",
        "extraction_error": None,
        "extractor": "structured_sms",
        "language": "unknown",
    }
