"""One ingestion path for the simulator and provider webhooks."""

from datetime import datetime, timezone
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database.locking import lock_active_event
from app.database.models import AuditEvent, ExtractedReport, IncomingMessage, Village
from app.errors import ApiError
from app.intelligence.duplicates import suggest_for_report
from app.intelligence.extract import extract_message
from app.services.contacts import refresh_village


def _audit(db: Session, event_id: UUID, event_type: str, entity_id: UUID, summary: str, actor: str, payload: dict) -> None:
    db.add(
        AuditEvent(
            id=uuid4(),
            disaster_event_id=event_id,
            event_type=event_type,
            entity_type="incoming_message",
            entity_id=entity_id,
            summary=summary,
            actor_label=actor,
            payload=payload,
            created_at=datetime.now(timezone.utc),
        )
    )


def _same_simulator_body(message: IncomingMessage, event_id: UUID, text: str, language: str, received_at: datetime | None) -> bool:
    if message.disaster_event_id != event_id or message.raw_text != text or message.language_hint != language:
        return False
    if received_at is None:
        return True
    stored = message.received_at
    if stored.tzinfo is None:
        stored = stored.replace(tzinfo=timezone.utc)
    return stored.replace(microsecond=0) == received_at.astimezone(timezone.utc).replace(microsecond=0)


def _keep_away_from_model(text: str) -> bool:
    """OTPs and bare codes are not disaster requests and are not sent to a model."""
    folded = text.casefold()
    relief = ("relief", "kit", "village", "help", "flood", "बाढ़", "ବନ୍ୟା", "trapped", "unsafe")
    if any(word in folded or word in text for word in relief):
        return False
    if "otp" in folded or "one-time password" in folded or "one time password" in folded:
        return True
    compact = "".join(character for character in text if character.isalnum())
    return compact.isdigit() and 4 <= len(compact) <= 8


def accept_message(
    db: Session,
    *,
    source: str,
    data_origin: str,
    idempotency_key: str,
    text: str,
    language_hint: str,
    received_at: datetime | None,
    event_id: UUID | None,
    provider_message_ref: str | None,
    actor: str,
    provider=None,
) -> tuple[IncomingMessage, ExtractedReport, bool]:
    event = lock_active_event(db)
    if source == "simulator" and event_id != event.id:
        raise ApiError(409, "no_active_event", "The request does not target the active disaster event.")
    if not text or len(text) > 1000:
        raise ApiError(422, "validation_error", "raw_text must be from 1 to 1000 characters.")
    existing = db.scalar(
        select(IncomingMessage).where(
            IncomingMessage.source == source,
            IncomingMessage.idempotency_key == idempotency_key,
        )
    )
    if existing is not None:
        if existing.raw_text != text or (
            source == "simulator" and not _same_simulator_body(existing, event.id, text, language_hint, received_at)
        ):
            raise ApiError(409, "idempotency_conflict", "This idempotency key was already used for a different message.")
        report = db.scalar(select(ExtractedReport).where(ExtractedReport.incoming_message_id == existing.id))
        if report is None:
            raise ApiError(404, "not_found", "The stored message has no report.")
        _audit(
            db,
            event.id,
            "message_replayed",
            existing.id,
            "Repeated delivery returned the stored message. No second report was created.",
            actor,
            {"source": source, "data_origin": data_origin},
        )
        db.commit()
        return existing, report, True
    captured_event_id = event.id
    village_pairs = [
        (village.id, village.name)
        for village in db.scalars(select(Village).where(Village.disaster_event_id == event.id)).all()
    ]
    db.rollback()
    if _keep_away_from_model(text):
        extracted = {
            "status": "extraction_failed",
            "confidence": "unknown",
            "safety_status": "unknown",
            "urgency": "unknown",
            "reported_kit_quantity": 0,
            "village_id": None,
            "needs": [],
            "evidence_summary": "Not sent to a language model. The text matched an unrelated personal-message pattern.",
            "extraction_error": "The message was stored without sending its text to an external model.",
            "extractor": "none",
        }
    else:
        extracted = extract_message(text, village_pairs, provider=provider)
    event = lock_active_event(db)
    if event.id != captured_event_id:
        raise ApiError(409, "no_active_event", "The active disaster event changed before the message could be stored.")
    existing = db.scalar(
        select(IncomingMessage).where(
            IncomingMessage.source == source,
            IncomingMessage.idempotency_key == idempotency_key,
        )
    )
    if existing is not None:
        if existing.raw_text != text or (
            source == "simulator" and not _same_simulator_body(existing, event.id, text, language_hint, received_at)
        ):
            raise ApiError(409, "idempotency_conflict", "This idempotency key was already used for a different message.")
        report = db.scalar(select(ExtractedReport).where(ExtractedReport.incoming_message_id == existing.id))
        if report is None:
            raise ApiError(404, "not_found", "The stored message has no report.")
        _audit(
            db,
            event.id,
            "message_replayed",
            existing.id,
            "Repeated delivery returned the stored message. No second report was created.",
            actor,
            {"source": source, "data_origin": data_origin},
        )
        db.commit()
        return existing, report, True
    now = datetime.now(timezone.utc)
    stamp = received_at.astimezone(timezone.utc) if received_at is not None else now
    message = IncomingMessage(
        id=uuid4(),
        disaster_event_id=event.id,
        source=source,
        data_origin=data_origin,
        idempotency_key=idempotency_key,
        received_at=stamp,
        raw_text=text,
        language_hint=language_hint,
        provider_message_ref=provider_message_ref,
        ingestion_status="accepted",
        created_at=now,
    )
    report = ExtractedReport(
        id=uuid4(),
        incoming_message_id=message.id,
        disaster_event_id=event.id,
        village_id=extracted["village_id"],
        incident_id=None,
        status=extracted["status"],
        confidence=extracted["confidence"],
        safety_status=extracted["safety_status"],
        urgency=extracted["urgency"],
        reported_kit_quantity=extracted["reported_kit_quantity"],
        verified_kit_quantity=None,
        needs=extracted["needs"],
        evidence_summary=extracted["evidence_summary"],
        extraction_error=extracted["extraction_error"],
        reviewed_at=None,
        reviewer_label=None,
        created_at=now,
        updated_at=now,
    )
    db.add(message)
    db.flush()
    db.add(report)
    db.flush()
    refresh_village(db, report.village_id)
    suggest_for_report(db, report)
    _audit(
        db,
        event.id,
        "message_accepted",
        message.id,
        f"Accepted a {source} message. Raw text is not stored in this audit event.",
        actor,
        {"source": source, "data_origin": data_origin, "message_id": str(message.id)},
    )
    extraction_type = "extraction_completed" if report.status == "needs_review" else "extraction_failed"
    db.add(
        AuditEvent(
            id=uuid4(),
            disaster_event_id=event.id,
            event_type=extraction_type,
            entity_type="extracted_report",
            entity_id=report.id,
            summary="Extraction finished. The report still needs a person before it can change relief demand.",
            actor_label=actor,
            payload={
                "extractor": extracted["extractor"],
                "status": report.status,
                "reported_kit_quantity": report.reported_kit_quantity,
            },
            created_at=datetime.now(timezone.utc),
        )
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = db.scalar(
            select(IncomingMessage).where(
                IncomingMessage.source == source,
                IncomingMessage.idempotency_key == idempotency_key,
            )
        )
        if existing is None:
            raise
        if existing.raw_text != text or (
            source == "simulator" and not _same_simulator_body(existing, event.id, text, language_hint, received_at)
        ):
            raise ApiError(409, "idempotency_conflict", "This idempotency key was already used for a different message.") from None
        report = db.scalar(select(ExtractedReport).where(ExtractedReport.incoming_message_id == existing.id))
        if report is None:
            raise ApiError(404, "not_found", "The stored message has no report.")
        return existing, report, True
    return message, report, False
