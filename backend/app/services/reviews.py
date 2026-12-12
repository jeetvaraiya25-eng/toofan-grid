"""Human verification. Nothing here reaches the solver until this decision is stored."""

from datetime import datetime, timezone
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database.models import AuditEvent, DemandRecord, DuplicateCandidate, ExtractedReport, Incident, Village
from app.errors import ApiError
from app.intelligence.duplicates import DuplicateConflict, confirm_candidate, recompute_incident, suggest_for_report
from app.schemas.messages import DuplicateDecisionRequest, ReviewRequest
from app.database.locking import lock_active_event
from app.services.contacts import refresh_village


def _audit(db: Session, event_id: UUID, event_type: str, entity_type: str, entity_id: UUID, summary: str, actor: str, payload: dict) -> None:
    db.add(
        AuditEvent(
            id=uuid4(),
            disaster_event_id=event_id,
            event_type=event_type,
            entity_type=entity_type,
            entity_id=entity_id,
            summary=summary,
            actor_label=actor,
            payload=payload,
            created_at=datetime.now(timezone.utc),
        )
    )


def review_report(db: Session, report_id: UUID, body: ReviewRequest) -> tuple[ExtractedReport, DemandRecord | None]:
    report_id = UUID(str(report_id))
    event = lock_active_event(db)
    report = db.scalar(
        select(ExtractedReport)
        .where(ExtractedReport.id == report_id, ExtractedReport.disaster_event_id == event.id)
        .with_for_update()
    )
    if report is None or report.disaster_event_id != event.id:
        raise ApiError(404, "not_found", "Extracted report was not found.")
    if report.status in {"verified", "rejected"}:
        raise ApiError(409, "conflict", "This report already has a review decision.")
    now = datetime.now(timezone.utc)
    if body.decision == "reject":
        report.status = "rejected"
        report.reviewed_at = now
        report.reviewer_label = body.reviewer_label
        report.updated_at = now
        refresh_village(db, report.village_id)
        _audit(
            db,
            event.id,
            "report_rejected",
            "extracted_report",
            report.id,
            "Official rejected the extracted report. It does not create relief demand.",
            body.reviewer_label,
            {"status": "rejected"},
        )
        db.commit()
        return report, None
    if body.village_id is None or body.safety_status is None or body.urgency is None or body.verified_kit_quantity is None:
        raise ApiError(
            422,
            "validation_error",
            "Verify requires a village, safety status, urgency, and kit quantity.",
            [{"field": "decision", "issue": "verify fields are incomplete"}],
        )
    village = db.get(Village, body.village_id)
    if village is None or village.disaster_event_id != event.id:
        raise ApiError(404, "not_found", "Village was not found.")
    previous_village = report.village_id
    report.village_id = village.id
    report.safety_status = body.safety_status
    report.urgency = body.urgency
    report.verified_kit_quantity = body.verified_kit_quantity
    report.status = "verified"
    report.reviewed_at = now
    report.reviewer_label = body.reviewer_label
    report.updated_at = now
    official_needs = [
        {
            "category": item.category,
            "quantity": item.quantity,
            "urgency": item.urgency,
            "confidence": "unknown",
            "evidence": "",
            "becomes_kit_demand": False,
        }
        for item in body.other_needs
    ]
    kept = [need for need in (report.needs or []) if need.get("category") == "relief_kit"]
    report.needs = kept + official_needs
    if report.incident_id is None:
        incident = Incident(
            id=uuid4(),
            disaster_event_id=event.id,
            village_id=village.id,
            status="open",
            verified_kit_quantity=body.verified_kit_quantity,
            created_at=now,
            updated_at=now,
        )
        db.add(incident)
        db.flush()
        report.incident_id = incident.id
    else:
        incident = db.get(Incident, report.incident_id)
        if incident is None:
            raise ApiError(404, "not_found", "Incident was not found.")
        incident.village_id = village.id
    record = db.scalar(select(DemandRecord).where(DemandRecord.extracted_report_id == report.id))
    if record is None:
        record = DemandRecord(
            id=uuid4(),
            disaster_event_id=event.id,
            village_id=village.id,
            incident_id=report.incident_id,
            extracted_report_id=report.id,
            commodity="relief_kit",
            reported_quantity=report.reported_kit_quantity,
            verified_quantity=body.verified_kit_quantity,
            urgency=body.urgency,
            verification_status="verified",
            created_at=now,
            updated_at=now,
        )
        db.add(record)
    else:
        record.village_id = village.id
        record.incident_id = report.incident_id
        record.verified_quantity = body.verified_kit_quantity
        record.urgency = body.urgency
        record.updated_at = now
    db.flush()
    recompute_incident(db, _incident_reports(db, report.incident_id), village.id, event.id)
    refresh_village(db, previous_village)
    refresh_village(db, village.id)
    suggest_for_report(db, report)
    corrected = report.reported_kit_quantity != body.verified_kit_quantity
    _audit(
        db,
        event.id,
        "report_verified",
        "extracted_report",
        report.id,
        "Official verified the report. Approval of an allocation is still separate from this demand.",
        body.reviewer_label,
        {
            "village_id": str(village.id),
            "verified_kit_quantity": body.verified_kit_quantity,
            "corrected": corrected,
        },
    )
    db.commit()
    return report, record


def _incident_reports(db: Session, incident_id: UUID) -> set[UUID]:
    rows = db.scalars(select(ExtractedReport.id).where(ExtractedReport.incident_id == incident_id)).all()
    return set(rows)


def decide_duplicate(db: Session, candidate_id: UUID, body: DuplicateDecisionRequest):
    candidate_id = UUID(str(candidate_id))
    event = lock_active_event(db)
    candidate = db.scalar(
        select(DuplicateCandidate)
        .where(DuplicateCandidate.id == candidate_id, DuplicateCandidate.disaster_event_id == event.id)
        .with_for_update()
    )
    if candidate is None or candidate.disaster_event_id != event.id:
        raise ApiError(404, "not_found", "Duplicate candidate was not found.")
    if candidate.status != "suggested":
        raise ApiError(409, "conflict", "This duplicate suggestion already has a decision.")
    now = datetime.now(timezone.utc)
    if body.decision == "confirm_same":
        try:
            confirm_candidate(db, candidate)
        except DuplicateConflict as exc:
            raise ApiError(409, "conflict", str(exc)) from exc
        candidate.status = "confirmed_same"
        event_type = "duplicate_confirmed"
        summary = "Official confirmed one incident. Verified kit demand uses the maximum, not the sum."
    else:
        candidate.status = "rejected_distinct"
        event_type = "duplicate_rejected"
        summary = "Official kept the reports distinct. Their verified quantities stay separate."
    candidate.decided_at = now
    candidate.reviewer_label = body.reviewer_label
    _audit(
        db,
        event.id,
        event_type,
        "duplicate_candidate",
        candidate.id,
        summary,
        body.reviewer_label,
        {"decision": body.decision, "report_a_id": str(candidate.report_a_id), "report_b_id": str(candidate.report_b_id)},
    )
    db.commit()
    return candidate
