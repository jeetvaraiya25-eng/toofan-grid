"""Suggest duplicate reports. Suggestions are not merges.

The score is the documented quantity formula for two reports that already name the
same village and arrived within six hours. It is not a multilingual embedding.
"""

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


def _tokens(text: str) -> set[str]:
    normalized = text.casefold().translate(_INDIC_DIGITS)
    cleaned = "".join(character if character.isalnum() or character.isspace() else " " for character in normalized)
    return {token for token in cleaned.split() if token}


def token_overlap(left: str, right: str) -> float:
    """Character-token Jaccard. This is not a multilingual embedding."""
    first, second = _tokens(left), _tokens(right)
    if not first and not second:
        return 1.0
    if not first or not second:
        return 0.0
    return len(first & second) / len(first | second)


def should_suggest(quantity_left: int, quantity_right: int, text_left: str, text_right: str) -> tuple[bool, float, float]:
    """Same-village time filtering happens before this. Overlap or a close quantity can suggest."""
    score = quantity_score(quantity_left, quantity_right)
    overlap = token_overlap(text_left, text_right)
    return overlap >= 0.34 or score >= 0.75, score, overlap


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
                    "The score uses the quantity gap. Token overlap is lexical, not a multilingual embedding, "
                    "and it does not mean the reports are the same household."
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


def confirm_candidate(db: Session, candidate: DuplicateCandidate) -> None:
    left = db.get(ExtractedReport, candidate.report_a_id)
    right = db.get(ExtractedReport, candidate.report_b_id)
    if left is None or right is None or left.village_id is None:
        return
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
    members = _component(candidate.report_a_id, pairs)
    recompute_incident(db, members, left.village_id, candidate.disaster_event_id)
