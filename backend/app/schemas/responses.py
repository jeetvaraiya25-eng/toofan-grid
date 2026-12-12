"""Response models for the implemented read endpoints."""

from pydantic import Field

from app.schemas.common import APIModel, ApiUuid, UtcDateTime


class PageMeta(APIModel):
    limit: int
    offset: int
    total: int


class HealthResponse(APIModel):
    status: str = "ok"


class ReadyChecks(APIModel):
    database: str


class ReadyResponse(APIModel):
    status: str
    checks: ReadyChecks


class PublicDisaster(APIModel):
    id: ApiUuid
    name: str
    status: str
    data_origin: str


class PublicAllocationRef(APIModel):
    id: ApiUuid
    solver_status: str
    approval_status: str
    mode: str
    created_at: UtcDateTime


class PublicOverview(APIModel):
    data_origin: str
    disaster_event: PublicDisaster | None
    village_count: int
    verification_required_count: int
    verified_kit_demand: int
    latest_allocation: PublicAllocationRef | None


class Integration(APIModel):
    name: str
    state: str
    detail: str


class IntegrationList(APIModel):
    data: list[Integration]


class DisasterEventResponse(APIModel):
    id: ApiUuid
    name: str
    status: str
    data_origin: str
    summary: str
    started_at: UtcDateTime
    ended_at: UtcDateTime | None
    created_at: UtcDateTime
    updated_at: UtcDateTime


class DisasterEventEnvelope(APIModel):
    data: DisasterEventResponse | None


class DashboardSummary(APIModel):
    generated_at: UtcDateTime
    disaster_event: DisasterEventResponse | None
    messages_received: int
    reports_needs_review: int
    reports_extraction_failed: int
    duplicate_candidates_open: int
    verification_required_count: int
    verified_kit_demand: int
    available_kits: int
    available_vehicles: int
    latest_allocation_run_id: ApiUuid | None


class ContactStatusCounts(APIModel):
    verification_required: int
    report_received: int
    verified: int


class VillageStatistics(APIModel):
    village_count: int
    by_contact_status: ContactStatusCounts
    verified_need_village_count: int
    verified_no_need_village_count: int


class DashboardResources(APIModel):
    warehouse_count: int
    inventory_kits: int
    vehicle_count: int
    vehicle_capacity_kits_total: int


class AuditEventResponse(APIModel):
    id: ApiUuid
    disaster_event_id: ApiUuid
    event_type: str
    allocation_run_id: ApiUuid | None
    entity_type: str
    entity_id: ApiUuid
    summary: str
    actor_label: str
    payload: dict
    created_at: UtcDateTime


class AuditPage(APIModel):
    data: list[AuditEventResponse]
    page: PageMeta


class VillageSummary(APIModel):
    id: ApiUuid
    name: str
    district: str
    block: str | None
    latitude: float
    longitude: float
    contact_status: str
    reported_kit_demand: int
    verified_kit_demand: int
    open_need_categories: list[str]
    last_message_at: UtcDateTime | None
    reachable: bool


class VillagePage(APIModel):
    data: list[VillageSummary]
    page: PageMeta


class VillageDetail(VillageSummary):
    population: int | None
    road_node_id: ApiUuid
    active_incident_count: int


class NeedResponse(APIModel):
    category: str
    quantity: int
    urgency: str
    confidence: str
    evidence: str
    becomes_kit_demand: bool


class ExtractedReportResponse(APIModel):
    id: ApiUuid
    incoming_message_id: ApiUuid
    disaster_event_id: ApiUuid
    village_id: ApiUuid | None
    incident_id: ApiUuid | None
    status: str
    confidence: str
    safety_status: str
    urgency: str
    reported_kit_quantity: int
    verified_kit_quantity: int | None
    needs: list[NeedResponse]
    evidence_summary: str
    extraction_error: str | None
    reviewed_at: UtcDateTime | None
    reviewer_label: str | None
    created_at: UtcDateTime
    updated_at: UtcDateTime


class ExtractedReportPage(APIModel):
    data: list[ExtractedReportResponse]
    page: PageMeta


class OtherNeedSummary(APIModel):
    category: str
    reported_quantity: int
    verified_quantity: int


class DemandRecordResponse(APIModel):
    id: ApiUuid
    disaster_event_id: ApiUuid
    village_id: ApiUuid
    incident_id: ApiUuid
    extracted_report_id: ApiUuid
    commodity: str
    reported_quantity: int
    verified_quantity: int
    urgency: str
    verification_status: str
    created_at: UtcDateTime
    updated_at: UtcDateTime


class VillageDemand(APIModel):
    village_id: ApiUuid
    reported_kit_quantity: int
    verified_kit_quantity: int
    other_needs: list[OtherNeedSummary]
    demand_records: list[DemandRecordResponse]


class VerificationQueue(APIModel):
    demand_implied: bool = False
    data: list[VillageSummary]
    page: PageMeta


class RoadNodeResponse(APIModel):
    id: ApiUuid
    kind: str
    name: str
    latitude: float
    longitude: float
    village_id: ApiUuid | None
    warehouse_id: ApiUuid | None


class RoadEdgeResponse(APIModel):
    id: ApiUuid
    from_node_id: ApiUuid
    to_node_id: ApiUuid
    distance_km: float
    travel_time_min: int
    status: str
    bidirectional: bool


class RoadNetwork(APIModel):
    nodes: list[RoadNodeResponse]
    edges: list[RoadEdgeResponse]


class WarehouseResponse(APIModel):
    id: ApiUuid
    disaster_event_id: ApiUuid
    name: str
    latitude: float
    longitude: float
    road_node_id: ApiUuid
    inventory_kits: int
    vehicle_count: int
    vehicle_capacity_kits: int
    updated_at: UtcDateTime


class WarehousePage(APIModel):
    data: list[WarehouseResponse]
    page: PageMeta


class VerifiedDemandVillage(APIModel):
    village_id: ApiUuid
    village_name: str
    verified_kits: int
    urgency: str
    reachable: bool


class VerifiedDemand(APIModel):
    commodity: str = "relief_kit"
    total_verified_kits: int
    by_village: list[VerifiedDemandVillage] = Field(default_factory=list)
