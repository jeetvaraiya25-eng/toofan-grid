"""Village contact status from real messages. Silence is an information gap, not demand."""

from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database.models import DisasterEvent, ExtractedReport, IncomingMessage, Incident, Village


def _aware(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


def classify_gap(village: Village, verified_kits: int, now: datetime | None = None) -> str:
    """Label used by tests and docs. It is not a stored contact-status enum value."""
    now = now or datetime.now(timezone.utc)
    if village.last_message_at is not None:
        last = _aware(village.last_message_at)
        age_hours = (now - last).total_seconds() / 3600
        if age_hours > get_settings().contact_freshness_hours:
            return "stale_contact"
    if village.contact_status == "verified" and verified_kits > 0:
        return "known_need"
    if village.contact_status == "verified":
        return "known_no_need"
    if village.last_message_at is None:
        return "no_contact"
    if village.contact_status == "report_received":
        return "report_received"
    return "no_contact"


def refresh_village(db: Session, village_id: UUID | None) -> None:
    if village_id is None:
        return
    village = db.get(Village, village_id)
    if village is None:
        return
    reports = list(
        db.scalars(select(ExtractedReport).where(ExtractedReport.village_id == village.id)).all()
    )
    messages = []
    for report in reports:
        message = db.get(IncomingMessage, report.incoming_message_id)
        if message is not None:
            messages.append(message)
    if messages:
        village.last_message_at = max(_aware(message.received_at) for message in messages)
    verified = [report for report in reports if report.status == "verified"]
    if verified:
        village.contact_status = "verified"
    elif any(report.status not in {"rejected"} for report in reports):
        village.contact_status = "report_received"
    else:
        village.contact_status = "verification_required"
    village.updated_at = datetime.now(timezone.utc)


def verification_priority(db: Session, now: datetime | None = None) -> list[dict]:
    """Contact-review priority. Silence raises the score and does not create relief demand."""
    now = now or datetime.now(timezone.utc)
    event = db.scalar(select(DisasterEvent).where(DisasterEvent.status == "active"))
    if event is None:
        return []
    rows = []
    for village in db.scalars(select(Village).where(Village.disaster_event_id == event.id)).all():
        reports = list(db.scalars(select(ExtractedReport).where(ExtractedReport.village_id == village.id)).all())
        kits = verified_kits(db, village.id)
        gap = classify_gap(village, kits, now=now)
        score = 0
        reasons = []
        if gap == "no_contact":
            score += 40
            reasons.append("never_contacted")
        elif gap == "stale_contact":
            score += 30
            reasons.append("stale_contact")
        if any(report.status == "extraction_failed" for report in reports):
            score += 20
            reasons.append("extraction_failure")
        if any(report.status in {"needs_review", "pending", "extracted"} for report in reports):
            score += 15
            reasons.append("pending_review")
        if score >= 40:
            band = "high"
        elif score >= 15:
            band = "medium"
        else:
            band = "low"
        rows.append(
            {
                "village_id": str(village.id),
                "village_name": village.name,
                "priority_score": score,
                "priority_band": band,
                "reasons": reasons,
                "gap": gap,
                "demand_implied": False,
            }
        )
    rows.sort(key=lambda item: (-item["priority_score"], item["village_name"]))
    return rows


def verified_kits(db: Session, village_id: UUID) -> int:
    incidents = db.scalars(select(Incident).where(Incident.village_id == village_id)).all()
    return sum(incident.verified_kit_quantity for incident in incidents)
