"""Operator message, review, and duplicate payloads."""

from typing import Literal

from pydantic import Field

from app.schemas.common import APIModel, ApiUuid, UtcDateTime
from app.schemas.responses import DemandRecordResponse, ExtractedReportResponse, PageMeta


class SimulationRequest(APIModel):
    disaster_event_id: ApiUuid
    raw_text: str = Field(min_length=1, max_length=1000)
    language_hint: Literal["odia", "hindi", "english", "mixed", "unknown"] = "unknown"
    received_at: UtcDateTime | None = None


class IncomingMessageResponse(APIModel):
    id: ApiUuid
    disaster_event_id: ApiUuid
    source: str
    data_origin: str
    received_at: UtcDateTime
    raw_text: str
    language_hint: str
    provider_message_ref: str | None
    ingestion_status: Literal["accepted"] = "accepted"
    extracted_report_id: ApiUuid
    created_at: UtcDateTime


class MessagePage(APIModel):
    data: list[IncomingMessageResponse]
    page: PageMeta


class SimulationResponse(APIModel):
    idempotent_replay: bool
    data_origin: Literal["simulator"] = "simulator"
    message: IncomingMessageResponse
    extracted_report: ExtractedReportResponse


class OtherNeedInput(APIModel):
    category: Literal["rescue", "medical", "other"]
    quantity: int = Field(ge=0)
    urgency: Literal["low", "medium", "high", "critical", "unknown"]


class ReviewRequest(APIModel):
    decision: Literal["verify", "reject", "correct"]
    village_id: ApiUuid | None = None
    safety_status: Literal["safe", "unsafe", "unknown"] | None = None
    urgency: Literal["low", "medium", "high", "critical", "unknown"] | None = None
    verified_kit_quantity: int | None = Field(default=None, ge=0, le=10000)
    other_needs: list[OtherNeedInput] = Field(default_factory=list)
    reviewer_label: str = Field(min_length=1, max_length=80)


class ReviewResponse(APIModel):
    extracted_report: ExtractedReportResponse
    demand_record: DemandRecordResponse | None


class DuplicateCandidateResponse(APIModel):
    id: ApiUuid
    disaster_event_id: ApiUuid
    report_a_id: ApiUuid
    report_b_id: ApiUuid
    status: str
    score: float
    reason: str
    created_at: UtcDateTime
    decided_at: UtcDateTime | None
    reviewer_label: str | None


class DuplicatePage(APIModel):
    data: list[DuplicateCandidateResponse]
    page: PageMeta


class DuplicateDecisionRequest(APIModel):
    decision: Literal["confirm_same", "reject_distinct"]
    reviewer_label: str = Field(min_length=1, max_length=80)
