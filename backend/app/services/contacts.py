"""Village contact status from real messages. Silence is an information gap, not demand."""

from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database.models import ExtractedReport, IncomingMessage, Incident, Village


def _aware(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


def classify_gap(village: Village, verified_kits: int, now: datetime | None = None) -> str:
    """Label used by tests and docs. It is not a stored contact-status enum value."""
    now = now or datetime.now(timezone.utc)
    if village.contact_status == "verified" and verified_kits > 0:
        return "known_need"
    if village.contact_status == "verified":
        return "known_no_need"
    if village.contact_status == "report_received":
        return "report_received"
    if village.last_message_at is None:
        return "no_contact"
    last = _aware(village.last_message_at)
    age_hours = (now - last).total_seconds() / 3600
    if age_hours > get_settings().contact_freshness_hours:
        return "stale_contact"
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


def verified_kits(db: Session, village_id: UUID) -> int:
    incidents = db.scalars(select(Incident).where(Incident.village_id == village_id)).all()
    return sum(incident.verified_kit_quantity for incident in incidents)
