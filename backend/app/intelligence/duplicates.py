"""Suggest duplicate reports. Suggestions are not merges.

The score is the documented quantity formula for two reports that already name the
same village and arrived within six hours. It is not a multilingual embedding.
"""

import unicodedata
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database.models import (
    DemandRecord,
    DuplicateCandidate,
    ExtractedReport,
    Incident,
    IncomingMessage,
)


WINDOW = timedelta(hours=6)
_INDIC_DIGITS = str.maketrans("०१२३४५६७८९୦୧୨୩୪୫୬୭୮୯", "01234567890123456789")


def _token_list(text: str) -> list[str]:
    """Keep Indic vowel signs attached to the word they modify."""
    normalized = text.casefold().translate(_INDIC_DIGITS)
    tokens = []
    current: list[str] = []
    for character in normalized:
        if character.isalnum() or unicodedata.category(character).startswith("M"):
            current.append(character)
        elif current:
            tokens.append("".join(current))
            current = []
    if current:
        tokens.append("".join(current))
    return tokens


def _tokens(text: str) -> set[str]:
    return set(_token_list(text))


def token_overlap(left: str, right: str) -> float:
    """Character-token Jaccard. This is not a multilingual embedding."""
    first, second = _tokens(left), _tokens(right)
    if not first and not second:
        return 1.0
    if not first or not second:
        return 0.0
    return len(first & second) / len(first | second)


_STOP = {
    "a", "an", "the", "for", "of", "on", "and", "to", "in", "at", "needs", "need", "needed",
    "relief", "kit", "kits", "village", "synthetic", "please", "thanks", "thank", "kindly",
    "send", "request", "same", "again", "after", "near", "by", "with", "from", "this", "that",
    "one", "another", "is", "are", "was", "were", "still", "because", "required", "asked",
    "has", "have", "had", "rose", "rising", "entered", "water",
    "ke", "ki", "ka", "ko", "se", "mein", "par", "aur", "hai", "hain", "chahiye", "chahe",
    "paas", "pas", "re", "darkar", "darkaar", "pain",
    "के", "की", "का", "को", "से", "में", "पर", "और", "है", "हैं", "चाहिए", "पास",
    "ରେ", "ପାଇଁ", "ଦରକାର", "ଓ",
}
_CONTRADICTION = {
    "doctor", "injured", "medical", "rescue", "trapped", "food", "medicine",
    "घायल", "डॉक्टर", "फंसे", "ଡାକ୍ତର",
}
_PREFIX = ("household", "house", "home", "ghar", "family", "parivar", "lane", "ward")
_DIRECTIONS = {"north", "south", "east", "west"}
_FACILITY = {"school", "clinic", "temple", "river", "market", "shelter"} | _DIRECTIONS
_CANON = {
    "vidyalaya": "school", "vidyalay": "school", "विद्यालय": "school", "ବିଦ୍ୟାଳୟ": "school",
    "skool": "school", "schol": "school",
    "hospital": "clinic", "aspatal": "clinic", "aspataal": "clinic", "अस्पताल": "clinic", "ଡାକ୍ତରଖାନା": "clinic",
    "clinc": "clinic", "klinic": "clinic",
    "mandir": "temple", "mandira": "temple", "मंदिर": "temple", "ମନ୍ଦିର": "temple",
    "templ": "temple", "mrkt": "market",
    "bazaar": "market", "bazar": "market", "बाजार": "market", "ବଜାର": "market",
    "sharan": "shelter", "आश्रय": "shelter",
    "gali": "lane", "गली": "lane",
    "nadi": "river", "नदी": "river", "ନଦୀ": "river",
    "uttar": "north", "dakshin": "south", "purab": "east", "paschim": "west",
    "किट": "kit", "କିଟ": "kit",
}


def _canon(token: str) -> str:
    return _CANON.get(token, token)


def _prepared(text: str) -> list[str]:
    return [_canon(token) for token in _token_list(text)]


def _identity_markers(tokens: list[str]) -> set[str]:
    found = set()
    for index, token in enumerate(tokens):
        if token in _PREFIX and index + 1 < len(tokens):
            nxt = tokens[index + 1]
            if nxt in _FACILITY:
                continue
            # A one-letter household or lane label is an identity, even though "a" is otherwise a stopword.
            if nxt in _STOP and len(nxt) != 1:
                continue
            found.add(f"{token}:{nxt}")
    return found


def _content_tokens(tokens: list[str]) -> set[str]:
    kept = set()
    for token in tokens:
        if token in _STOP or token.isdigit():
            continue
        kept.add(token)
    return kept


def _trigrams(tokens: set[str]) -> set[str]:
    text = " ".join(sorted(tokens))
    if len(text) < 3:
        return {text} if text else set()
    return {text[index : index + 3] for index in range(len(text) - 2)}


def _jaccard(left: set[str], right: set[str]) -> float:
    if not left and not right:
        return 1.0
    if not left or not right:
        return 0.0
    return len(left & right) / len(left | right)


def should_suggest(quantity_left: int, quantity_right: int, text_left: str, text_right: str) -> tuple[bool, float, float]:
    """Same village and a six-hour window are required earlier. Equal quantities are not enough."""
    score = quantity_score(quantity_left, quantity_right)
    overlap = token_overlap(text_left, text_right)
    left_tokens = _prepared(text_left)
    right_tokens = _prepared(text_right)
    left_identity = _identity_markers(left_tokens)
    right_identity = _identity_markers(right_tokens)
    if left_identity and right_identity and left_identity != right_identity:
        return False, score, overlap
    left_places = set(left_tokens) & _FACILITY
    right_places = set(right_tokens) & _FACILITY
    if (left_places & _DIRECTIONS) and (right_places & _DIRECTIONS) and (left_places & _DIRECTIONS) != (right_places & _DIRECTIONS):
        return False, score, overlap
    left_sites = left_places - _DIRECTIONS
    right_sites = right_places - _DIRECTIONS
    if left_sites and right_sites and left_sites != right_sites:
        return False, score, overlap
    left_conflict = set(left_tokens) & _CONTRADICTION
    right_conflict = set(right_tokens) & _CONTRADICTION
    if left_conflict and right_conflict and left_conflict != right_conflict:
        return False, score, overlap
    if bool(left_conflict) != bool(right_conflict):
        return False, score, overlap
    left_content = _content_tokens(left_tokens)
    right_content = _content_tokens(right_tokens)
    shared = left_content & right_content
    same_identity = bool(left_identity) and left_identity == right_identity
    same_place = bool(left_places) and left_places == right_places and not (bool(left_conflict) ^ bool(right_conflict))
    left_specific = left_content - set(_PREFIX)
    right_specific = right_content - set(_PREFIX)
    if not same_identity and not same_place and (left_specific - right_specific) and (right_specific - left_specific):
        return False, score, overlap
    if not shared and not same_identity and not same_place:
        return False, score, overlap
    token_j = _jaccard(left_content, right_content)
    char_j = _jaccard(_trigrams(left_content), _trigrams(right_content))
    suggest = same_identity or same_place or token_j >= 0.5 or (char_j >= 0.45 and token_j >= 0.34)
    return suggest, score, overlap


def quantity_score(left: int, right: int) -> float:
    denominator = max(left, right, 1)
    ratio = min(Decimal(1), Decimal(abs(left - right)) / Decimal(denominator))
    raw = Decimal("0.5") + Decimal("0.5") * (Decimal(1) - ratio)
    return float(raw.quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP))


def _received(db: Session, report: ExtractedReport) -> datetime | None:
    message = db.get(IncomingMessage, report.incoming_message_id)
    return None if message is None else message.received_at


def suggest_for_report(db: Session, report: ExtractedReport) -> None:
    if report.village_id is None or report.status == "rejected":
        return
    received = _received(db, report)
    if received is None:
        return
    others = list(
        db.scalars(
            select(ExtractedReport).where(
                ExtractedReport.disaster_event_id == report.disaster_event_id,
                ExtractedReport.village_id == report.village_id,
                ExtractedReport.id != report.id,
                ExtractedReport.status != "rejected",
            )
        ).all()
    )
    for other in others:
        other_received = _received(db, other)
        if other_received is None:
            continue
        if received.tzinfo is None:
            received = received.replace(tzinfo=timezone.utc)
        if other_received.tzinfo is None:
            other_received = other_received.replace(tzinfo=timezone.utc)
        if abs(received - other_received) > WINDOW:
            continue
        message = db.get(IncomingMessage, report.incoming_message_id)
        other_message = db.get(IncomingMessage, other.incoming_message_id)
        left_text = "" if message is None else message.raw_text
        right_text = "" if other_message is None else other_message.raw_text
        suggest, score, overlap = should_suggest(
            report.reported_kit_quantity,
            other.reported_kit_quantity,
            left_text,
            right_text,
        )
        if not suggest:
            continue
        first, second = sorted((report.id, other.id), key=lambda item: str(item))
        existing = db.scalar(
            select(DuplicateCandidate).where(
                DuplicateCandidate.report_a_id == first,
                DuplicateCandidate.report_b_id == second,
            )
        )
        if existing is not None:
            continue
        db.add(
            DuplicateCandidate(
                id=uuid4(),
                disaster_event_id=report.disaster_event_id,
                report_a_id=first,
                report_b_id=second,
                status="suggested",
                score=score,
                reason=(
                    "Same village and messages within 6 hours. "
                    f"Reported kit quantities are {report.reported_kit_quantity} and {other.reported_kit_quantity}. "
                    f"Normalised token overlap is {overlap:.2f}. "
                    "Equal quantities are not enough. Token overlap is lexical, not a multilingual embedding. "
                    "A conflicting household, lane, or place marker blocks the suggestion."
                ),
                created_at=datetime.now(timezone.utc),
                decided_at=None,
                reviewer_label=None,
            )
        )


def _component(report_id: UUID, pairs: list[tuple[UUID, UUID]]) -> set[UUID]:
    seen = {report_id}
    stack = [report_id]
    while stack:
        current = stack.pop()
        for left, right in pairs:
            other = right if left == current else left if right == current else None
            if other is not None and other not in seen:
                seen.add(other)
                stack.append(other)
    return seen


def recompute_incident(db: Session, report_ids: set[UUID], village_id: UUID, event_id: UUID) -> Incident:
    reports = [db.get(ExtractedReport, report_id) for report_id in report_ids]
    reports = [report for report in reports if report is not None]
    verified = [report.verified_kit_quantity or 0 for report in reports if report.status == "verified"]
    maximum = max(verified) if verified else 0
    incident_ids = {report.incident_id for report in reports if report.incident_id is not None}
    incidents = [db.get(Incident, incident_id) for incident_id in incident_ids]
    incidents = [incident for incident in incidents if incident is not None]
    now = datetime.now(timezone.utc)
    if incidents:
        survivor = sorted(incidents, key=lambda item: item.created_at)[0]
    else:
        survivor = Incident(
            id=uuid4(),
            disaster_event_id=event_id,
            village_id=village_id,
            status="open",
            verified_kit_quantity=0,
            created_at=now,
            updated_at=now,
        )
        db.add(survivor)
    survivor.verified_kit_quantity = maximum
    survivor.status = "open"
    survivor.updated_at = now
    for incident in incidents:
        if incident.id == survivor.id:
            continue
        incident.verified_kit_quantity = 0
        incident.status = "closed"
        incident.updated_at = now
    for report in reports:
        report.incident_id = survivor.id
        record = db.scalar(select(DemandRecord).where(DemandRecord.extracted_report_id == report.id))
        if record is not None:
            record.incident_id = survivor.id
            record.updated_at = now
    return survivor


class DuplicateConflict(Exception):
    """Confirming this pair would join reports a person already kept distinct."""


def _load_reports(db: Session, report_ids: set[UUID]) -> list[ExtractedReport]:
    reports = []
    for report_id in report_ids:
        report = db.get(ExtractedReport, report_id)
        if report is not None:
            reports.append(report)
    return reports


def _full_membership(db: Session, seed: set[UUID]) -> set[UUID]:
    """Include every report that already shares an incident with the confirmed group."""
    members = set(seed)
    changed = True
    while changed:
        changed = False
        for report in _load_reports(db, members):
            if report.incident_id is None:
                continue
            for sibling_id in db.scalars(
                select(ExtractedReport.id).where(ExtractedReport.incident_id == report.incident_id)
            ).all():
                if sibling_id not in members:
                    members.add(sibling_id)
                    changed = True
    return members


def confirm_candidate(db: Session, candidate: DuplicateCandidate) -> None:
    left = db.get(ExtractedReport, candidate.report_a_id)
    right = db.get(ExtractedReport, candidate.report_b_id)
    if left is None or right is None:
        raise DuplicateConflict("This suggestion is stale. One of the reports no longer exists.")
    if left.status != "verified" or right.status != "verified":
        raise DuplicateConflict("Both reports must still be verified before they can be merged.")
    if left.village_id is None or left.village_id != right.village_id:
        raise DuplicateConflict("These reports are not in the same village. Distinct demand was left unchanged.")
    confirmed = list(
        db.scalars(
            select(DuplicateCandidate).where(
                DuplicateCandidate.disaster_event_id == candidate.disaster_event_id,
                DuplicateCandidate.status == "confirmed_same",
            )
        ).all()
    )
    pairs = [(row.report_a_id, row.report_b_id) for row in confirmed]
    pairs.append((candidate.report_a_id, candidate.report_b_id))
    members = _full_membership(db, _component(candidate.report_a_id, pairs))
    reports = _load_reports(db, members)
    if len(reports) != len(members):
        raise DuplicateConflict("This suggestion is stale. A report in the incident group is missing.")
    villages = {report.village_id for report in reports}
    if len(villages) != 1 or None in villages:
        raise DuplicateConflict("This group spans more than one village. It was not merged.")
    if any(report.status != "verified" for report in reports):
        raise DuplicateConflict("Every report in the incident group must still be verified.")
    rejected = list(
        db.scalars(
            select(DuplicateCandidate).where(
                DuplicateCandidate.disaster_event_id == candidate.disaster_event_id,
                DuplicateCandidate.status == "rejected_distinct",
            )
        ).all()
    )
    for row in rejected:
        if row.report_a_id in members and row.report_b_id in members:
            raise DuplicateConflict(
                "These reports cannot be merged. A person already marked a pair in this group as distinct."
            )
    recompute_incident(db, members, left.village_id, candidate.disaster_event_id)


def already_one_incident(db: Session, candidate: DuplicateCandidate) -> bool:
    left = db.get(ExtractedReport, candidate.report_a_id)
    right = db.get(ExtractedReport, candidate.report_b_id)
    if left is None or right is None:
        return False
    if left.incident_id is not None and left.incident_id == right.incident_id:
        return True
    confirmed = list(
        db.scalars(
            select(DuplicateCandidate).where(
                DuplicateCandidate.disaster_event_id == candidate.disaster_event_id,
                DuplicateCandidate.status == "confirmed_same",
            )
        ).all()
    )
    pairs = [(row.report_a_id, row.report_b_id) for row in confirmed]
    return right.id in _component(left.id, pairs) and bool(pairs)
