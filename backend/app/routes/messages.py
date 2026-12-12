"""Simulator, provider webhooks, reports, reviews, and duplicate decisions."""

import json
import logging
import time
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request
from fastapi.responses import JSONResponse, Response
from starlette.concurrency import run_in_threadpool
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import require_operator
from app.config import Settings, get_settings
from app.database.models import DuplicateCandidate, ExtractedReport, IncomingMessage
from app.database.session import get_db, get_sessionmaker
from app.errors import ApiError
from app.messaging.android_sms import WebhookRejected, parse_webhook, signature_matches as android_signature_matches
from app.messaging.android_sms import timestamp_is_fresh
from app.messaging.ingest import accept_message
from app.messaging.twilio_sig import signature_matches
from app.schemas.messages import (
    DuplicateCandidateResponse,
    DuplicateDecisionRequest,
    DuplicatePage,
    IncomingMessageResponse,
    MessagePage,
    ReviewRequest,
    ReviewResponse,
    SimulationRequest,
    SimulationResponse,
)
from app.schemas.responses import DemandRecordResponse, ExtractedReportPage, ExtractedReportResponse, PageMeta
from app.services.planning import require_active
from app.services.reads import _report_response
from app.services.reviews import decide_duplicate, review_report

logger = logging.getLogger("toofan.messaging")
operator = APIRouter(prefix="/api/v1", dependencies=[Depends(require_operator)])
webhooks = APIRouter(prefix="/api/v1")
android_webhook = APIRouter()


def _message_response(db: Session, message: IncomingMessage) -> IncomingMessageResponse:
    report = db.scalar(select(ExtractedReport).where(ExtractedReport.incoming_message_id == message.id))
    if report is None:
        raise ApiError(404, "not_found", "Extracted report was not found.")
    return IncomingMessageResponse(
        id=message.id,
        disaster_event_id=message.disaster_event_id,
        source=message.source,
        data_origin=message.data_origin,
        received_at=message.received_at,
        raw_text=message.raw_text,
        language_hint=message.language_hint,
        provider_message_ref=message.provider_message_ref,
        ingestion_status="accepted",
        extracted_report_id=report.id,
        created_at=message.created_at,
    )


def _page(limit: int, offset: int, total: int) -> PageMeta:
    return PageMeta(limit=limit, offset=offset, total=total)


@operator.post("/messages/simulations")
def simulate(
    body: SimulationRequest,
    db: Session = Depends(get_db),
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> SimulationResponse:
    if not idempotency_key:
        raise ApiError(422, "validation_error", "Idempotency-Key is required.", [{"field": "Idempotency-Key", "issue": "required"}])
    try:
        UUID(idempotency_key)
    except ValueError as exc:
        raise ApiError(422, "validation_error", "Idempotency-Key must be a UUID.", [{"field": "Idempotency-Key", "issue": "must be a UUID"}]) from exc
    message, report, replay = accept_message(
        db,
        source="simulator",
        data_origin="simulator",
        idempotency_key=idempotency_key,
        text=body.raw_text,
        language_hint=body.language_hint,
        received_at=body.received_at,
        event_id=body.disaster_event_id,
        provider_message_ref=None,
        actor="simulator",
    )
    payload = SimulationResponse(
        idempotent_replay=replay,
        data_origin="simulator",
        message=_message_response(db, message),
        extracted_report=_report_response(report),
    )
    return JSONResponse(status_code=200 if replay else 201, content=payload.model_dump(mode="json"))


@operator.get("/messages", response_model=MessagePage)
def list_messages(
    db: Session = Depends(get_db),
    source: Annotated[str | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> MessagePage:
    try:
        event = require_active(db)
    except ApiError as exc:
        if exc.status_code == 409:
            return MessagePage(data=[], page=_page(limit, offset, 0))
        raise
    stmt = select(IncomingMessage).where(IncomingMessage.disaster_event_id == event.id)
    if source:
        stmt = stmt.where(IncomingMessage.source == source)
    rows = list(db.scalars(stmt.order_by(IncomingMessage.received_at.desc())).all())
    page = rows[offset : offset + limit]
    return MessagePage(data=[_message_response(db, row) for row in page], page=_page(limit, offset, len(rows)))


@operator.get("/messages/{message_id}", response_model=IncomingMessageResponse)
def get_message(message_id: UUID, db: Session = Depends(get_db)) -> IncomingMessageResponse:
    event = require_active(db)
    message = db.get(IncomingMessage, message_id)
    if message is None or message.disaster_event_id != event.id:
        raise ApiError(404, "not_found", "Message was not found.")
    return _message_response(db, message)


@operator.get("/extracted-reports", response_model=ExtractedReportPage)
def list_reports(
    db: Session = Depends(get_db),
    status: Annotated[str | None, Query()] = None,
    village_id: Annotated[UUID | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> ExtractedReportPage:
    try:
        event = require_active(db)
    except ApiError as exc:
        if exc.status_code == 409:
            return ExtractedReportPage(data=[], page=_page(limit, offset, 0))
        raise
    stmt = select(ExtractedReport).where(ExtractedReport.disaster_event_id == event.id)
    if status:
        stmt = stmt.where(ExtractedReport.status == status)
    if village_id:
        stmt = stmt.where(ExtractedReport.village_id == village_id)
    rows = list(db.scalars(stmt.order_by(ExtractedReport.created_at.desc())).all())
    page = rows[offset : offset + limit]
    return ExtractedReportPage(
        data=[_report_response(row) for row in page],
        page=_page(limit, offset, len(rows)),
    )


@operator.get("/extracted-reports/{report_id}", response_model=ExtractedReportResponse)
def get_report(report_id: UUID, db: Session = Depends(get_db)) -> ExtractedReportResponse:
    event = require_active(db)
    report = db.get(ExtractedReport, report_id)
    if report is None or report.disaster_event_id != event.id:
        raise ApiError(404, "not_found", "Extracted report was not found.")
    return _report_response(report)


@operator.post("/extracted-reports/{report_id}/reviews", response_model=ReviewResponse)
def review(report_id: UUID, body: ReviewRequest, db: Session = Depends(get_db)) -> ReviewResponse:
    report, record = review_report(db, report_id, body)
    demand = None if record is None else DemandRecordResponse.model_validate(record, from_attributes=True)
    return ReviewResponse(extracted_report=_report_response(report), demand_record=demand)


@operator.get("/duplicate-candidates", response_model=DuplicatePage)
def list_duplicates(
    db: Session = Depends(get_db),
    status: Annotated[str | None, Query()] = "suggested",
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> DuplicatePage:
    try:
        event = require_active(db)
    except ApiError as exc:
        if exc.status_code == 409:
            return DuplicatePage(data=[], page=_page(limit, offset, 0))
        raise
    stmt = select(DuplicateCandidate).where(DuplicateCandidate.disaster_event_id == event.id)
    if status:
        stmt = stmt.where(DuplicateCandidate.status == status)
    rows = list(db.scalars(stmt.order_by(DuplicateCandidate.created_at.desc())).all())
    page = rows[offset : offset + limit]
    return DuplicatePage(
        data=[DuplicateCandidateResponse.model_validate(row, from_attributes=True) for row in page],
        page=_page(limit, offset, len(rows)),
    )


@operator.post("/duplicate-candidates/{candidate_id}/decisions", response_model=DuplicateCandidateResponse)
def decide(candidate_id: UUID, body: DuplicateDecisionRequest, db: Session = Depends(get_db)):
    candidate = decide_duplicate(db, candidate_id, body)
    return DuplicateCandidateResponse.model_validate(candidate, from_attributes=True)


@webhooks.post("/webhooks/twilio/sms")
async def twilio_sms(request: Request, settings: Settings = Depends(get_settings)):
    if not settings.twilio_account_sid.strip() or not settings.twilio_auth_token.strip():
        raise ApiError(501, "provider_not_configured", "Twilio is not configured. Use the SMS simulator.")
    form = await request.form()
    params = {key: str(value) for key, value in form.items()}
    message_sid = params.get("MessageSid", "").strip()
    body = params.get("Body", "")
    if not message_sid or body == "":
        raise ApiError(422, "validation_error", "MessageSid and Body are required.")
    if len(body) > 1000:
        raise ApiError(422, "validation_error", "Body must be at most 1000 characters.")
    if not signature_matches(settings.twilio_auth_token, str(request.url), params, request.headers.get("X-Twilio-Signature")):
        raise ApiError(401, "unauthorized", "Twilio signature is missing or invalid.")
    def _store_twilio():
        session = get_sessionmaker()()
        try:
            return accept_message(
                session,
                source="twilio",
                data_origin="provider",
                idempotency_key=message_sid,
                text=body,
                language_hint="unknown",
                received_at=None,
                event_id=None,
                provider_message_ref=message_sid,
                actor="twilio",
            )
        finally:
            session.close()

    try:
        await run_in_threadpool(_store_twilio)
    except ApiError as exc:
        if exc.status_code == 409:
            raise ApiError(503, "integration_unavailable", "The message could not be stored.") from exc
        raise
    return Response(status_code=200, content=b"")


@webhooks.post("/webhooks/exotel/sms")
def exotel_sms() -> None:
    raise ApiError(501, "provider_not_configured", "Exotel availability is not verified. Use the SMS simulator.")


@android_webhook.post("/api/v1/webhooks/android-sms/sms")
async def android_sms(request: Request, settings: Settings = Depends(get_settings)):
    """Accept one signed sms:received event. The response has no message text and no phone number.

    Signature checks stay on the event loop. Storage and model calls run in a
    worker thread so a slow provider does not block health checks.
    """
    secret = settings.sms_gateway_signing_key.strip()
    if not secret:
        raise ApiError(501, "provider_not_configured", "SMS Gateway for Android is not configured.")
    raw = await request.body()
    timestamp = request.headers.get("X-Timestamp", "")
    signature = request.headers.get("X-Signature")
    if not android_signature_matches(secret, raw, timestamp, signature) or not timestamp_is_fresh(
        timestamp, time.time(), settings.sms_gateway_max_skew_seconds
    ):
        logger.info("android_sms_webhook result=rejected")
        raise ApiError(401, "unauthorized", "The webhook signature is missing or invalid.")
    try:
        body = json.loads(raw.decode("utf-8"))
        parsed = parse_webhook(body, settings.sms_gateway_device_id.strip())
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        logger.info("android_sms_webhook result=invalid_json")
        raise ApiError(422, "validation_error", "The webhook body is not valid JSON.") from exc
    except WebhookRejected as exc:
        logger.info("android_sms_webhook result=%s", exc.code)
        raise ApiError(exc.status_code, exc.code, exc.message) from exc
    if parsed["action"] == "ignore":
        logger.info("android_sms_webhook result=ignored")
        return {"status": "ignored"}
    def _store_android():
        session = get_sessionmaker()()
        try:
            return accept_message(
                session,
                source="android_sms",
                data_origin="provider",
                idempotency_key=parsed["idempotency_key"],
                text=parsed["text"],
                language_hint="unknown",
                received_at=parsed["received_at"],
                event_id=None,
                provider_message_ref=parsed["provider_message_ref"],
                actor="android_sms",
            )
        finally:
            session.close()

    try:
        _message, _report, replay = await run_in_threadpool(_store_android)
    except ApiError as exc:
        if exc.status_code == 409 and exc.detail["error"]["code"] == "no_active_event":
            logger.info("android_sms_webhook result=no_active_event")
            raise ApiError(503, "integration_unavailable", "The message could not be stored.") from exc
        raise
    logger.info("android_sms_webhook result=%s", "replayed" if replay else "accepted")
    return {"status": "replayed" if replay else "accepted", "message_id": str(_message.id)}
