"""Read models built from stored rows. Counts are not filled in when the database is empty."""

from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database.models import (
    AllocationRun,
    AuditEvent,
    DemandRecord,
    DisasterEvent,
    DuplicateCandidate,
    ExtractedReport,
    Incident,
    IncomingMessage,
    RoadEdge,
    RoadNode,
    Village,
    Warehouse,
)
from app.errors import ApiError
from app.intelligence import gemini as gemini_client
from app.services.contacts import classify_gap, verified_kits
from app.schemas.responses import (
    AuditEventResponse,
    AuditPage,
    ContactStatusCounts,
    DashboardResources,
    DashboardSummary,
    DemandRecordResponse,
    DisasterEventEnvelope,
    DisasterEventResponse,
    ExtractedReportPage,
    ExtractedReportResponse,
    Integration,
    IntegrationList,
    NeedResponse,
    OtherNeedSummary,
    PageMeta,
    PublicAllocationRef,
    PublicDisaster,
    PublicOverview,
    RoadEdgeResponse,
    RoadNetwork,
    RoadNodeResponse,
    VerificationQueue,
    VerifiedDemand,
    VerifiedDemandVillage,
    VillageDemand,
    VillageDetail,
    VillagePage,
    VillageStatistics,
    VillageSummary,
    WarehousePage,
    WarehouseResponse,
)
from app.services.graph import reachable_node_ids

NON_KIT = ("rescue", "medical", "other")
URGENCY_RANK = {"unknown": 0, "low": 1, "medium": 2, "high": 3, "critical": 4}


def active_event(db: Session) -> DisasterEvent | None:
    return db.scalar(select(DisasterEvent).where(DisasterEvent.status == "active"))


def _page(limit: int, offset: int, total: int) -> PageMeta:
    return PageMeta(limit=limit, offset=offset, total=total)


def _event_response(event: DisasterEvent) -> DisasterEventResponse:
    return DisasterEventResponse.model_validate(event, from_attributes=True)


def _reports_for(db: Session, event_id: UUID) -> list[ExtractedReport]:
    return list(
        db.scalars(
            select(ExtractedReport).where(ExtractedReport.disaster_event_id == event_id)
        ).all()
    )


def _incidents_for(db: Session, event_id: UUID) -> list[Incident]:
    return list(db.scalars(select(Incident).where(Incident.disaster_event_id == event_id)).all())


def _demand_for(db: Session, event_id: UUID) -> list[DemandRecord]:
    return list(db.scalars(select(DemandRecord).where(DemandRecord.disaster_event_id == event_id)).all())


def _reachable_villages(db: Session, event_id: UUID) -> set[UUID]:
    nodes = list(db.scalars(select(RoadNode).where(RoadNode.disaster_event_id == event_id)).all())
    edges = list(db.scalars(select(RoadEdge).where(RoadEdge.disaster_event_id == event_id)).all())
    warehouses = list(db.scalars(select(Warehouse).where(Warehouse.disaster_event_id == event_id)).all())
    reached = reachable_node_ids(edges, {warehouse.road_node_id for warehouse in warehouses})
    return _ids(reached, nodes)


def _ids(reached: set[UUID], nodes: list[RoadNode]) -> set[UUID]:
    village_ids: set[UUID] = set()
    for node in nodes:
        if node.kind == "village" and node.id in reached and node.village_id is not None:
            village_ids.add(node.village_id)
    return village_ids


def _reported_kits(reports: list[ExtractedReport], village_id: UUID) -> int:
    return sum(
        report.reported_kit_quantity
        for report in reports
        if report.village_id == village_id and report.status != "rejected"
    )


def _verified_kits(incidents: list[Incident], village_id: UUID) -> int:
    return sum(incident.verified_kit_quantity for incident in incidents if incident.village_id == village_id)


def _open_categories(reports: list[ExtractedReport], village_id: UUID) -> list[str]:
    found: list[str] = []
    for report in reports:
        if report.village_id != village_id or report.status == "rejected":
            continue
        for need in report.needs or []:
            category = need.get("category")
            if category in NON_KIT and category not in found:
                found.append(category)
    return found


def _summary(village: Village, reports, incidents, reached: set[UUID]) -> VillageSummary:
    return VillageSummary(
        id=village.id,
        name=village.name,
        district=village.district,
        block=village.block,
        latitude=village.latitude,
        longitude=village.longitude,
        contact_status=village.contact_status,
        reported_kit_demand=_reported_kits(reports, village.id),
        verified_kit_demand=_verified_kits(incidents, village.id),
        open_need_categories=_open_categories(reports, village.id),
        last_message_at=village.last_message_at,
        reachable=village.id in reached,
    )


def _latest_run(db: Session, event_id: UUID) -> AllocationRun | None:
    """Public overview shows an approved operational plan, never a simulation."""
    return db.scalar(
        select(AllocationRun)
        .where(
            AllocationRun.disaster_event_id == event_id,
            AllocationRun.mode == "operational",
            AllocationRun.approval_status == "approved",
        )
        .order_by(AllocationRun.approved_at.desc(), AllocationRun.id.desc())
    )


def public_overview(db: Session) -> PublicOverview:
    event = active_event(db)
    if event is None:
        return PublicOverview(
            data_origin="none",
            disaster_event=None,
            village_count=0,
            verification_required_count=0,
            verified_kit_demand=0,
            latest_allocation=None,
        )
    incidents = _incidents_for(db, event.id)
    village_count = db.scalar(
        select(func.count()).select_from(Village).where(Village.disaster_event_id == event.id)
    )
    verification_required = db.scalar(
        select(func.count())
        .select_from(Village)
        .where(
            Village.disaster_event_id == event.id,
            Village.contact_status == "verification_required",
        )
    )
    run = _latest_run(db, event.id)
    latest = None
    if run is not None:
        latest = PublicAllocationRef(
            id=run.id,
            solver_status=run.solver_status,
            approval_status=run.approval_status,
            mode=run.mode,
            created_at=run.created_at,
        )
    return PublicOverview(
        data_origin=event.data_origin,
        disaster_event=PublicDisaster(
            id=event.id,
            name=event.name,
            status=event.status,
            data_origin=event.data_origin,
        ),
        village_count=int(village_count or 0),
        verification_required_count=int(verification_required or 0),
        verified_kit_demand=sum(incident.verified_kit_quantity for incident in incidents),
        latest_allocation=latest,
    )


def integrations(db: Session, settings) -> IntegrationList:
    database_state = "available" if _database_probe(db) else "unavailable"
    solver_state, solver_detail = _solver_state()
    twilio_detail = (
        "Credentials are present. The webhook checks Twilio signatures. "
        "No inbound SMS from a phone has been verified in this process."
    )
    twilio_state = "unavailable"
    if not settings.twilio_account_sid or not settings.twilio_auth_token:
        twilio_state = "not_configured"
        twilio_detail = "No Twilio credentials are configured. The webhook refuses unauthenticated traffic. Availability for Indian mobiles has not been verified."
    if settings.gemini_api_key and settings.gemini_model and gemini_client.QUOTA_EXHAUSTED:
        gemini_state = "unavailable"
        gemini_detail = (
            f"Gemini model {settings.gemini_model} is configured. "
            "current_health: unavailable. This process stopped after a quota response."
        )
    elif settings.gemini_api_key and settings.gemini_model and gemini_client.LIVE_CONFIRMED:
        gemini_state = "available"
        gemini_detail = (
            f"Gemini model {settings.gemini_model} completed a live extraction in this process. "
            "current_health: available. Model output still requires human verification and does not allocate kits."
        )
    elif settings.gemini_api_key and settings.gemini_model:
        gemini_state = "unavailable"
        gemini_detail = (
            f"Gemini model {settings.gemini_model} is configured. "
            "current_health: unknown. A live extraction has not succeeded in this process."
        )
    elif settings.gemini_api_key:
        gemini_state = "not_configured"
        gemini_detail = "A Gemini key is set, but GEMINI_MODEL is empty. No model is called."
    else:
        gemini_state = "not_configured"
        gemini_detail = "No Gemini API key is configured."
    if settings.featherless_api_key and settings.featherless_model:
        featherless_state = "unavailable"
        featherless_detail = "A key and model name are set. A live extraction has not been confirmed just because the key exists."
    elif settings.featherless_api_key:
        featherless_state = "not_configured"
        featherless_detail = "A Featherless key is set, but FEATHERLESS_MODEL is empty. No model is called."
    else:
        featherless_state = "not_configured"
        featherless_detail = "No Featherless API key is configured. Explicit SAFE and relief-kit phrases use the deterministic parser. Other messages are stored as extraction failures."
    exotel_detail = "Exotel availability is not verified. Every request returns provider_not_configured."
    if not settings.sms_gateway_signing_key.strip():
        android_state = "not_configured"
        android_detail = (
            "configuration: not_configured. historical_carrier_test: 2026-12-12 one sanitised message "
            "in benchmark/results/carrier-sms-2026-12-12.json. current_health: unknown. "
            "That record does not mean a gateway is online."
        )
    else:
        stored = db.scalar(select(func.count()).select_from(IncomingMessage).where(IncomingMessage.source == "android_sms")) or 0
        android_state = "unavailable"
        android_detail = (
            "configuration: configured. "
            f"signed_webhooks_stored: {int(stored)}. "
            "historical_carrier_test: 2026-12-12 one sanitised message. "
            "current_health: unknown. A stored webhook is not a live connection. "
            "The gateway phone needs internet to forward. The sender needs cellular connectivity."
        )
    return IntegrationList(
        data=[
            Integration(
                name="sms_simulator",
                state="available",
                detail="The labelled SMS simulator is implemented. It is not a cellular carrier. Citizen SMS needs cellular connectivity and does not need mobile internet.",
            ),
            Integration(name="android_sms", state=android_state, detail=android_detail),
            Integration(name="twilio", state=twilio_state, detail=twilio_detail),
            Integration(name="exotel", state="not_configured", detail=exotel_detail),
            Integration(name="gemini", state=gemini_state, detail=gemini_detail),
            Integration(name="featherless", state=featherless_state, detail=featherless_detail),
            Integration(
                name="database",
                state=database_state,
                detail="Primary store." if database_state == "available" else "The database is unavailable.",
            ),
            Integration(name="solver", state=solver_state, detail=solver_detail),
        ]
    )


def _database_probe(db: Session) -> bool:
    try:
        db.execute(select(1))
        return True
    except Exception:
        return False


def _solver_state() -> tuple[str, str]:
    try:
        import ortools  # noqa: F401
    except ImportError:
        return "not_configured", "OR-Tools is not installed. Allocation cannot be solved."
    return "available", "OR-Tools CP-SAT solves allocation runs in this process. It does not dispatch vehicles."


def dashboard_summary(db: Session) -> DashboardSummary:
    event = active_event(db)
    now = datetime.now(timezone.utc)
    if event is None:
        return DashboardSummary(
            generated_at=now,
            disaster_event=None,
            messages_received=0,
            reports_needs_review=0,
            reports_extraction_failed=0,
            duplicate_candidates_open=0,
            verification_required_count=0,
            verified_kit_demand=0,
            available_kits=0,
            available_vehicles=0,
            latest_allocation_run_id=None,
        )
    incidents = _incidents_for(db, event.id)
    run = _latest_run(db, event.id)
    return DashboardSummary(
        generated_at=now,
        disaster_event=_event_response(event),
        messages_received=_count(db, IncomingMessage, event.id),
        reports_needs_review=_count_status(db, event.id),
        reports_extraction_failed=_count_extraction_failed(db, event.id),
        duplicate_candidates_open=_count_duplicates(db, event.id),
        verification_required_count=_count_contact(db, event.id, "verification_required"),
        verified_kit_demand=sum(incident.verified_kit_quantity for incident in incidents),
        available_kits=int(
            db.scalar(select(func.coalesce(func.sum(Warehouse.inventory_kits), 0)).where(Warehouse.disaster_event_id == event.id))
            or 0
        ),
        available_vehicles=int(
            db.scalar(select(func.coalesce(func.sum(Warehouse.vehicle_count), 0)).where(Warehouse.disaster_event_id == event.id))
            or 0
        ),
        latest_allocation_run_id=run.id if run else None,
    )


def _count(db: Session, model, event_id: UUID) -> int:
    return int(db.scalar(select(func.count()).select_from(model).where(model.disaster_event_id == event_id)) or 0)


def _count_status(db: Session, event_id: UUID) -> int:
    return int(
        db.scalar(
            select(func.count())
            .select_from(ExtractedReport)
            .where(ExtractedReport.disaster_event_id == event_id, ExtractedReport.status == "needs_review")
        )
        or 0
    )


def _count_extraction_failed(db: Session, event_id: UUID) -> int:
    return int(
        db.scalar(
            select(func.count())
            .select_from(ExtractedReport)
            .where(ExtractedReport.disaster_event_id == event_id, ExtractedReport.status == "extraction_failed")
        )
        or 0
    )


def _count_duplicates(db: Session, event_id: UUID) -> int:
    return int(
        db.scalar(
            select(func.count())
            .select_from(DuplicateCandidate)
            .where(DuplicateCandidate.disaster_event_id == event_id, DuplicateCandidate.status == "suggested")
        )
        or 0
    )


def _count_contact(db: Session, event_id: UUID, status: str) -> int:
    return int(
        db.scalar(
            select(func.count())
            .select_from(Village)
            .where(Village.disaster_event_id == event_id, Village.contact_status == status)
        )
        or 0
    )


def active_disaster(db: Session) -> DisasterEventEnvelope:
    event = active_event(db)
    return DisasterEventEnvelope(data=_event_response(event) if event else None)


def village_statistics(db: Session) -> VillageStatistics:
    event = active_event(db)
    if event is None:
        return VillageStatistics(
            village_count=0,
            by_contact_status=ContactStatusCounts(
                verification_required=0, report_received=0, verified=0
            ),
            verified_need_village_count=0,
            verified_no_need_village_count=0,
        )
    villages = list(db.scalars(select(Village).where(Village.disaster_event_id == event.id)).all())
    incidents = _incidents_for(db, event.id)
    counts = {"verification_required": 0, "report_received": 0, "verified": 0}
    need = 0
    no_need = 0
    for village in villages:
        counts[village.contact_status] = counts.get(village.contact_status, 0) + 1
        kits = _verified_kits(incidents, village.id)
        if village.contact_status == "verified" and kits > 0:
            need += 1
        elif village.contact_status == "verified" and kits == 0:
            no_need += 1
    return VillageStatistics(
        village_count=len(villages),
        by_contact_status=ContactStatusCounts(**counts),
        verified_need_village_count=need,
        verified_no_need_village_count=no_need,
    )


def dashboard_resources(db: Session) -> DashboardResources:
    event = active_event(db)
    if event is None:
        return DashboardResources(
            warehouse_count=0,
            inventory_kits=0,
            vehicle_count=0,
            vehicle_capacity_kits_total=0,
        )
    warehouses = list(db.scalars(select(Warehouse).where(Warehouse.disaster_event_id == event.id)).all())
    return DashboardResources(
        warehouse_count=len(warehouses),
        inventory_kits=sum(item.inventory_kits for item in warehouses),
        vehicle_count=sum(item.vehicle_count for item in warehouses),
        vehicle_capacity_kits_total=sum(item.vehicle_count * item.vehicle_capacity_kits for item in warehouses),
    )


def dashboard_activity(db: Session, limit: int, offset: int) -> AuditPage:
    event = active_event(db)
    if event is None:
        return AuditPage(data=[], page=_page(limit, offset, 0))
    total = _count(db, AuditEvent, event.id)
    rows = list(
        db.scalars(
            select(AuditEvent)
            .where(AuditEvent.disaster_event_id == event.id)
            .order_by(AuditEvent.created_at.desc())
            .limit(limit)
            .offset(offset)
        ).all()
    )
    return AuditPage(
        data=[AuditEventResponse.model_validate(row, from_attributes=True) for row in rows],
        page=_page(limit, offset, total),
    )


def _village_query(db: Session, event_id: UUID, contact_status: str | None, district: str | None, q: str | None):
    stmt = select(Village).where(Village.disaster_event_id == event_id)
    if contact_status:
        stmt = stmt.where(Village.contact_status == contact_status)
    if district:
        stmt = stmt.where(Village.district == district)
    if q:
        stmt = stmt.where(Village.name.ilike(f"%{q}%"))
    return stmt


def list_villages(db: Session, limit: int, offset: int, contact_status: str | None, district: str | None, q: str | None) -> VillagePage:
    event = active_event(db)
    if event is None:
        return VillagePage(data=[], page=_page(limit, offset, 0))
    stmt = _village_query(db, event.id, contact_status, district, q)
    total = len(list(db.scalars(stmt).all()))
    rows = list(db.scalars(stmt.order_by(Village.name).limit(limit).offset(offset)).all())
    reports = _reports_for(db, event.id)
    incidents = _incidents_for(db, event.id)
    reached = _reachable_villages(db, event.id)
    return VillagePage(
        data=[_summary(row, reports, incidents, reached) for row in rows],
        page=_page(limit, offset, total),
    )


def _require_event_village(db: Session, village_id: UUID) -> tuple[DisasterEvent, Village]:
    event = active_event(db)
    village = db.get(Village, village_id)
    if event is None or village is None or village.disaster_event_id != event.id:
        raise ApiError(404, "not_found", "Village was not found.")
    return event, village


def get_village(db: Session, village_id: UUID) -> VillageDetail:
    event, village = _require_event_village(db, village_id)
    reports = _reports_for(db, event.id)
    incidents = _incidents_for(db, event.id)
    reached = _reachable_villages(db, event.id)
    summary = _summary(village, reports, incidents, reached)
    active_incidents = sum(
        1 for incident in incidents if incident.village_id == village.id and incident.status == "open"
    )
    return VillageDetail(
        **summary.model_dump(),
        population=village.population,
        road_node_id=village.road_node_id,
        active_incident_count=active_incidents,
    )


def _report_response(report: ExtractedReport) -> ExtractedReportResponse:
    needs = [NeedResponse.model_validate(need) for need in (report.needs or [])]
    return ExtractedReportResponse(
        id=report.id,
        incoming_message_id=report.incoming_message_id,
        disaster_event_id=report.disaster_event_id,
        village_id=report.village_id,
        incident_id=report.incident_id,
        status=report.status,
        confidence=report.confidence,
        safety_status=report.safety_status,
        urgency=report.urgency,
        reported_kit_quantity=report.reported_kit_quantity,
        verified_kit_quantity=report.verified_kit_quantity,
        needs=needs,
        evidence_summary=report.evidence_summary,
        extraction_error=report.extraction_error,
        reviewed_at=report.reviewed_at,
        reviewer_label=report.reviewer_label,
        created_at=report.created_at,
        updated_at=report.updated_at,
    )


def village_reports(db: Session, village_id: UUID, limit: int, offset: int) -> ExtractedReportPage:
    event, village = _require_event_village(db, village_id)
    stmt = select(ExtractedReport).where(
        ExtractedReport.disaster_event_id == event.id,
        ExtractedReport.village_id == village.id,
    )
    total = len(list(db.scalars(stmt).all()))
    rows = list(db.scalars(stmt.order_by(ExtractedReport.created_at).limit(limit).offset(offset)).all())
    return ExtractedReportPage(data=[_report_response(row) for row in rows], page=_page(limit, offset, total))


def village_demand(db: Session, village_id: UUID) -> VillageDemand:
    event, village = _require_event_village(db, village_id)
    reports = [report for report in _reports_for(db, event.id) if report.village_id == village.id]
    incidents = [incident for incident in _incidents_for(db, event.id) if incident.village_id == village.id]
    records = [record for record in _demand_for(db, event.id) if record.village_id == village.id]
    totals = {category: {"reported_quantity": 0, "verified_quantity": 0} for category in NON_KIT}
    for report in reports:
        if report.status == "rejected":
            continue
        for need in report.needs or []:
            category = need.get("category")
            if category not in totals:
                continue
            quantity = int(need.get("quantity") or 0)
            totals[category]["reported_quantity"] += quantity
            if report.status == "verified":
                totals[category]["verified_quantity"] += quantity
    other = [
        OtherNeedSummary(category=category, **amounts)
        for category, amounts in totals.items()
        if amounts["reported_quantity"] or amounts["verified_quantity"]
    ]
    return VillageDemand(
        village_id=village.id,
        reported_kit_quantity=sum(
            report.reported_kit_quantity for report in reports if report.status != "rejected"
        ),
        verified_kit_quantity=sum(incident.verified_kit_quantity for incident in incidents),
        other_needs=other,
        demand_records=[DemandRecordResponse.model_validate(record, from_attributes=True) for record in records],
    )


def verification_queue(db: Session, limit: int, offset: int) -> VerificationQueue:
    event = active_event(db)
    if event is None:
        return VerificationQueue(demand_implied=False, data=[], page=_page(limit, offset, 0))
    rows = list(db.scalars(select(Village).where(Village.disaster_event_id == event.id).order_by(Village.name)).all())
    waiting = []
    for village in rows:
        gap = classify_gap(village, verified_kits(db, village.id))
        if village.contact_status == "verification_required" or gap == "stale_contact":
            waiting.append(village)
    reports = _reports_for(db, event.id)
    incidents = _incidents_for(db, event.id)
    reached = _reachable_villages(db, event.id)
    page = waiting[offset : offset + limit]
    return VerificationQueue(
        demand_implied=False,
        data=[_summary(row, reports, incidents, reached) for row in page],
        page=_page(limit, offset, len(waiting)),
    )


def road_network(db: Session) -> RoadNetwork:
    event = active_event(db)
    if event is None:
        return RoadNetwork(nodes=[], edges=[])
    nodes = list(
        db.scalars(select(RoadNode).where(RoadNode.disaster_event_id == event.id).order_by(RoadNode.name)).all()
    )
    edges = list(
        db.scalars(select(RoadEdge).where(RoadEdge.disaster_event_id == event.id).order_by(RoadEdge.id)).all()
    )
    return RoadNetwork(
        nodes=[RoadNodeResponse.model_validate(node, from_attributes=True) for node in nodes],
        edges=[RoadEdgeResponse.model_validate(edge, from_attributes=True) for edge in edges],
    )


def list_warehouses(db: Session, limit: int, offset: int) -> WarehousePage:
    event = active_event(db)
    if event is None:
        return WarehousePage(data=[], page=_page(limit, offset, 0))
    stmt = select(Warehouse).where(Warehouse.disaster_event_id == event.id)
    total = len(list(db.scalars(stmt).all()))
    rows = list(db.scalars(stmt.order_by(Warehouse.name).limit(limit).offset(offset)).all())
    return WarehousePage(
        data=[WarehouseResponse.model_validate(row, from_attributes=True) for row in rows],
        page=_page(limit, offset, total),
    )


def get_warehouse(db: Session, warehouse_id: UUID) -> WarehouseResponse:
    event = active_event(db)
    warehouse = db.get(Warehouse, warehouse_id)
    if event is None or warehouse is None or warehouse.disaster_event_id != event.id:
        raise ApiError(404, "not_found", "Warehouse was not found.")
    return WarehouseResponse.model_validate(warehouse, from_attributes=True)


def verified_demand(db: Session) -> VerifiedDemand:
    event = active_event(db)
    if event is None:
        return VerifiedDemand(total_verified_kits=0, by_village=[])
    villages = list(db.scalars(select(Village).where(Village.disaster_event_id == event.id).order_by(Village.name)).all())
    incidents = _incidents_for(db, event.id)
    records = _demand_for(db, event.id)
    reached = _reachable_villages(db, event.id)
    by_village: list[VerifiedDemandVillage] = []
    for village in villages:
        kits = _verified_kits(incidents, village.id)
        if kits <= 0:
            continue
        urgencies = [record.urgency for record in records if record.village_id == village.id]
        urgency = max(urgencies, key=lambda item: URGENCY_RANK.get(item, 0)) if urgencies else "unknown"
        by_village.append(
            VerifiedDemandVillage(
                village_id=village.id,
                village_name=village.name,
                verified_kits=kits,
                urgency=urgency,
                reachable=village.id in reached,
            )
        )
    return VerifiedDemand(
        total_verified_kits=sum(item.verified_kits for item in by_village),
        by_village=by_village,
    )
