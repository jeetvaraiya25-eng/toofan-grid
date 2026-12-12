"""Logical entities from the architecture document.

Road-node back-pointers to a village or warehouse are indexed UUIDs without a
second foreign key. Village and warehouse rows hold the foreign key to the
node. A circular foreign key does not create cleanly on SQLite. The seed and
tests keep the two ids paired.

disaster_event_id on road nodes and edges is an internal scope column. It is
not part of the public road-network payload.
"""

from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import BigInteger
from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    Uuid,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.base import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class DisasterEvent(Base):
    __tablename__ = "disaster_events"
    __table_args__ = (
        CheckConstraint("status IN ('setup', 'active', 'closed')", name="ck_disaster_event_status"),
        CheckConstraint(
            "data_origin IN ('demonstration', 'operational')",
            name="ck_disaster_event_origin",
        ),
        Index(
            "uq_disaster_event_one_active",
            "status",
            unique=True,
            sqlite_where=text("status = 'active'"),
            postgresql_where=text("status = 'active'"),
        ),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    status: Mapped[str] = mapped_column(String(32))
    data_origin: Mapped[str] = mapped_column(String(32))
    summary: Mapped[str] = mapped_column(Text)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    villages: Mapped[list["Village"]] = relationship(back_populates="disaster_event")
    warehouses: Mapped[list["Warehouse"]] = relationship(back_populates="disaster_event")


class RoadNode(Base):
    __tablename__ = "road_nodes"
    __table_args__ = (
        CheckConstraint("kind IN ('village', 'warehouse', 'junction')", name="ck_road_node_kind"),
        CheckConstraint("latitude >= -90 AND latitude <= 90", name="ck_road_node_latitude"),
        CheckConstraint("longitude >= -180 AND longitude <= 180", name="ck_road_node_longitude"),
        Index("uq_road_node_village", "village_id", unique=True, sqlite_where=text("village_id IS NOT NULL"), postgresql_where=text("village_id IS NOT NULL")),
        Index("uq_road_node_warehouse", "warehouse_id", unique=True, sqlite_where=text("warehouse_id IS NOT NULL"), postgresql_where=text("warehouse_id IS NOT NULL")),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    disaster_event_id: Mapped[UUID] = mapped_column(ForeignKey("disaster_events.id", ondelete="RESTRICT"))
    kind: Mapped[str] = mapped_column(String(32))
    name: Mapped[str] = mapped_column(String(200))
    latitude: Mapped[float] = mapped_column(Float)
    longitude: Mapped[float] = mapped_column(Float)
    village_id: Mapped[UUID | None] = mapped_column(Uuid(as_uuid=True), nullable=True)
    warehouse_id: Mapped[UUID | None] = mapped_column(Uuid(as_uuid=True), nullable=True)


class Village(Base):
    __tablename__ = "villages"
    __table_args__ = (
        CheckConstraint(
            "contact_status IN ('verification_required', 'report_received', 'verified')",
            name="ck_village_contact_status",
        ),
        CheckConstraint("latitude >= -90 AND latitude <= 90", name="ck_village_latitude"),
        CheckConstraint("longitude >= -180 AND longitude <= 180", name="ck_village_longitude"),
        CheckConstraint("population IS NULL OR population >= 0", name="ck_village_population"),
        Index("ix_villages_event_contact", "disaster_event_id", "contact_status"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    disaster_event_id: Mapped[UUID] = mapped_column(ForeignKey("disaster_events.id", ondelete="RESTRICT"))
    name: Mapped[str] = mapped_column(String(200))
    district: Mapped[str] = mapped_column(String(120))
    block: Mapped[str | None] = mapped_column(String(120), nullable=True)
    latitude: Mapped[float] = mapped_column(Float)
    longitude: Mapped[float] = mapped_column(Float)
    population: Mapped[int | None] = mapped_column(Integer, nullable=True)
    road_node_id: Mapped[UUID] = mapped_column(ForeignKey("road_nodes.id", ondelete="RESTRICT"))
    contact_status: Mapped[str] = mapped_column(String(32))
    last_message_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    disaster_event: Mapped[DisasterEvent] = relationship(back_populates="villages")


class Warehouse(Base):
    __tablename__ = "warehouses"
    __table_args__ = (
        CheckConstraint("inventory_kits >= 0", name="ck_warehouse_inventory"),
        CheckConstraint("vehicle_count >= 0", name="ck_warehouse_vehicles"),
        CheckConstraint("vehicle_capacity_kits >= 0", name="ck_warehouse_capacity"),
        CheckConstraint("latitude >= -90 AND latitude <= 90", name="ck_warehouse_latitude"),
        CheckConstraint("longitude >= -180 AND longitude <= 180", name="ck_warehouse_longitude"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    disaster_event_id: Mapped[UUID] = mapped_column(ForeignKey("disaster_events.id", ondelete="RESTRICT"))
    name: Mapped[str] = mapped_column(String(200))
    latitude: Mapped[float] = mapped_column(Float)
    longitude: Mapped[float] = mapped_column(Float)
    road_node_id: Mapped[UUID] = mapped_column(ForeignKey("road_nodes.id", ondelete="RESTRICT"))
    inventory_kits: Mapped[int] = mapped_column(Integer)
    vehicle_count: Mapped[int] = mapped_column(Integer)
    vehicle_capacity_kits: Mapped[int] = mapped_column(Integer)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    disaster_event: Mapped[DisasterEvent] = relationship(back_populates="warehouses")


class RoadEdge(Base):
    __tablename__ = "road_edges"
    __table_args__ = (
        CheckConstraint("distance_km > 0", name="ck_road_edge_distance"),
        CheckConstraint("travel_time_min >= 1", name="ck_road_edge_time"),
        CheckConstraint("status IN ('open', 'closed')", name="ck_road_edge_status"),
        Index("ix_road_edges_event", "disaster_event_id"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    disaster_event_id: Mapped[UUID] = mapped_column(ForeignKey("disaster_events.id", ondelete="RESTRICT"))
    from_node_id: Mapped[UUID] = mapped_column(ForeignKey("road_nodes.id", ondelete="RESTRICT"))
    to_node_id: Mapped[UUID] = mapped_column(ForeignKey("road_nodes.id", ondelete="RESTRICT"))
    distance_km: Mapped[float] = mapped_column(Float)
    travel_time_min: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(16))
    bidirectional: Mapped[bool] = mapped_column(Boolean)


class IncomingMessage(Base):
    __tablename__ = "incoming_messages"
    __table_args__ = (
        CheckConstraint("source IN ('simulator', 'twilio', 'exotel', 'android_sms')", name="ck_message_source"),
        CheckConstraint("data_origin IN ('simulator', 'provider')", name="ck_message_origin"),
        CheckConstraint("ingestion_status IN ('accepted')", name="ck_message_ingestion"),
        CheckConstraint(
            "language_hint IN ('odia', 'hindi', 'english', 'mixed', 'unknown')",
            name="ck_message_language",
        ),
        Index("uq_message_idempotency", "source", "idempotency_key", unique=True),
        Index("ix_messages_event", "disaster_event_id"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    disaster_event_id: Mapped[UUID] = mapped_column(ForeignKey("disaster_events.id", ondelete="RESTRICT"))
    source: Mapped[str] = mapped_column(String(32))
    data_origin: Mapped[str] = mapped_column(String(32))
    idempotency_key: Mapped[str] = mapped_column(String(200))
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    raw_text: Mapped[str] = mapped_column(Text)
    language_hint: Mapped[str] = mapped_column(String(32))
    provider_message_ref: Mapped[str | None] = mapped_column(String(200), nullable=True)
    ingestion_status: Mapped[str] = mapped_column(String(32))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Incident(Base):
    __tablename__ = "incidents"
    __table_args__ = (
        CheckConstraint("status IN ('open', 'closed')", name="ck_incident_status"),
        CheckConstraint("verified_kit_quantity >= 0", name="ck_incident_kits"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    disaster_event_id: Mapped[UUID] = mapped_column(ForeignKey("disaster_events.id", ondelete="RESTRICT"))
    village_id: Mapped[UUID] = mapped_column(ForeignKey("villages.id", ondelete="RESTRICT"))
    status: Mapped[str] = mapped_column(String(16))
    verified_kit_quantity: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class ExtractedReport(Base):
    __tablename__ = "extracted_reports"
    __table_args__ = (
        CheckConstraint(
            "status IN ('pending', 'extracted', 'extraction_failed', 'needs_review', 'verified', 'rejected')",
            name="ck_report_status",
        ),
        CheckConstraint("confidence IN ('low', 'medium', 'high', 'unknown')", name="ck_report_confidence"),
        CheckConstraint("safety_status IN ('safe', 'unsafe', 'unknown')", name="ck_report_safety"),
        CheckConstraint(
            "urgency IN ('low', 'medium', 'high', 'critical', 'unknown')",
            name="ck_report_urgency",
        ),
        CheckConstraint("reported_kit_quantity >= 0", name="ck_report_reported_kits"),
        CheckConstraint(
            "verified_kit_quantity IS NULL OR verified_kit_quantity >= 0",
            name="ck_report_verified_kits",
        ),
        Index("uq_report_message", "incoming_message_id", unique=True),
        Index("ix_reports_event_status", "disaster_event_id", "status"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    incoming_message_id: Mapped[UUID] = mapped_column(ForeignKey("incoming_messages.id", ondelete="RESTRICT"))
    disaster_event_id: Mapped[UUID] = mapped_column(ForeignKey("disaster_events.id", ondelete="RESTRICT"))
    village_id: Mapped[UUID | None] = mapped_column(ForeignKey("villages.id", ondelete="RESTRICT"), nullable=True)
    incident_id: Mapped[UUID | None] = mapped_column(ForeignKey("incidents.id", ondelete="RESTRICT"), nullable=True)
    status: Mapped[str] = mapped_column(String(32))
    confidence: Mapped[str] = mapped_column(String(16))
    safety_status: Mapped[str] = mapped_column(String(16))
    urgency: Mapped[str] = mapped_column(String(16))
    reported_kit_quantity: Mapped[int] = mapped_column(Integer)
    verified_kit_quantity: Mapped[int | None] = mapped_column(Integer, nullable=True)
    needs: Mapped[list] = mapped_column(JSON, default=list)
    evidence_summary: Mapped[str] = mapped_column(Text, default="")
    extraction_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reviewer_label: Mapped[str | None] = mapped_column(String(80), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class DuplicateCandidate(Base):
    __tablename__ = "duplicate_candidates"
    __table_args__ = (
        CheckConstraint(
            "status IN ('suggested', 'confirmed_same', 'rejected_distinct')",
            name="ck_duplicate_status",
        ),
        CheckConstraint("score >= 0 AND score <= 1", name="ck_duplicate_score"),
        CheckConstraint("report_a_id <> report_b_id", name="ck_duplicate_distinct_reports"),
        Index("uq_duplicate_pair", "report_a_id", "report_b_id", unique=True),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    disaster_event_id: Mapped[UUID] = mapped_column(ForeignKey("disaster_events.id", ondelete="RESTRICT"))
    report_a_id: Mapped[UUID] = mapped_column(ForeignKey("extracted_reports.id", ondelete="RESTRICT"))
    report_b_id: Mapped[UUID] = mapped_column(ForeignKey("extracted_reports.id", ondelete="RESTRICT"))
    status: Mapped[str] = mapped_column(String(32))
    score: Mapped[float] = mapped_column(Float)
    reason: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reviewer_label: Mapped[str | None] = mapped_column(String(80), nullable=True)


class DemandRecord(Base):
    __tablename__ = "demand_records"
    __table_args__ = (
        CheckConstraint("commodity = 'relief_kit'", name="ck_demand_commodity"),
        CheckConstraint("verification_status = 'verified'", name="ck_demand_verified"),
        CheckConstraint("reported_quantity >= 0", name="ck_demand_reported"),
        CheckConstraint("verified_quantity >= 0", name="ck_demand_verified_qty"),
        CheckConstraint(
            "urgency IN ('low', 'medium', 'high', 'critical', 'unknown')",
            name="ck_demand_urgency",
        ),
        Index("uq_demand_report", "extracted_report_id", unique=True),
        Index("ix_demand_village", "village_id"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    disaster_event_id: Mapped[UUID] = mapped_column(ForeignKey("disaster_events.id", ondelete="RESTRICT"))
    village_id: Mapped[UUID] = mapped_column(ForeignKey("villages.id", ondelete="RESTRICT"))
    incident_id: Mapped[UUID] = mapped_column(ForeignKey("incidents.id", ondelete="RESTRICT"))
    extracted_report_id: Mapped[UUID] = mapped_column(ForeignKey("extracted_reports.id", ondelete="RESTRICT"))
    commodity: Mapped[str] = mapped_column(String(32))
    reported_quantity: Mapped[int] = mapped_column(Integer)
    verified_quantity: Mapped[int] = mapped_column(Integer)
    urgency: Mapped[str] = mapped_column(String(16))
    verification_status: Mapped[str] = mapped_column(String(16))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class AllocationRun(Base):
    __tablename__ = "allocation_runs"
    __table_args__ = (
        CheckConstraint("NOT approval_means_delivery", name="ck_allocation_not_delivery"),
        CheckConstraint("kind IN ('original', 'revision')", name="ck_allocation_kind"),
        CheckConstraint(
            "trigger IN ('manual', 'road_simulation', 'inventory_simulation', 'operational_change')",
            name="ck_allocation_trigger",
        ),
        CheckConstraint("mode IN ('operational', 'simulation')", name="ck_allocation_mode"),
        CheckConstraint(
            "solver_status IN ('optimal', 'feasible', 'infeasible', 'timeout', 'error')",
            name="ck_allocation_solver",
        ),
        CheckConstraint(
            "approval_status IN ('proposed', 'approved', 'rejected')",
            name="ck_allocation_approval",
        ),
        CheckConstraint("commodity = 'relief_kit'", name="ck_allocation_commodity"),
        CheckConstraint("total_verified_demand_kits >= 0", name="ck_allocation_demand"),
        CheckConstraint("total_available_inventory_kits >= 0", name="ck_allocation_inventory"),
        CheckConstraint("total_allocated_kits >= 0", name="ck_allocation_allocated"),
        CheckConstraint("unmet_demand_kits >= 0", name="ck_allocation_unmet"),
        CheckConstraint("estimated_travel_time_min >= 0", name="ck_allocation_travel"),
        CheckConstraint("solver_runtime_ms >= 0", name="ck_allocation_runtime"),
        Index("ix_allocation_event_created", "disaster_event_id", "created_at"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    disaster_event_id: Mapped[UUID] = mapped_column(ForeignKey("disaster_events.id", ondelete="RESTRICT"))
    parent_run_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("allocation_runs.id", ondelete="RESTRICT"), nullable=True
    )
    kind: Mapped[str] = mapped_column(String(16))
    trigger: Mapped[str] = mapped_column(String(32))
    mode: Mapped[str] = mapped_column(String(16))
    solver_status: Mapped[str] = mapped_column(String(16))
    approval_status: Mapped[str] = mapped_column(String(16))
    approval_means_delivery: Mapped[bool] = mapped_column(Boolean, default=False)
    commodity: Mapped[str] = mapped_column(String(32))
    input_snapshot_version: Mapped[int] = mapped_column(Integer)
    input_snapshot: Mapped[dict] = mapped_column(JSON)
    parameters: Mapped[dict] = mapped_column(JSON)
    total_verified_demand_kits: Mapped[int] = mapped_column(Integer)
    total_available_inventory_kits: Mapped[int] = mapped_column(Integer)
    total_allocated_kits: Mapped[int] = mapped_column(Integer)
    unmet_demand_kits: Mapped[int] = mapped_column(Integer)
    total_demand_coverage_ratio: Mapped[float | None] = mapped_column(Float, nullable=True)
    village_coverage: Mapped[list] = mapped_column(JSON)
    critical_village_coverage_ratio: Mapped[float | None] = mapped_column(Float, nullable=True)
    worst_served_village_coverage_ratio: Mapped[float | None] = mapped_column(Float, nullable=True)
    fairness_shortfalls: Mapped[list] = mapped_column(JSON)
    warehouse_allocations: Mapped[list] = mapped_column(JSON)
    estimated_travel_time_min: Mapped[int] = mapped_column(Integer)
    unreachable_villages: Mapped[list] = mapped_column(JSON)
    constraint_violations: Mapped[list] = mapped_column(JSON)
    solver_runtime_ms: Mapped[int] = mapped_column(Integer)
    objective_value: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    explanation: Mapped[str] = mapped_column(Text)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    rejected_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    actor_label: Mapped[str | None] = mapped_column(String(80), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    items: Mapped[list["AllocationItem"]] = relationship(back_populates="allocation_run")


class AllocationItem(Base):
    __tablename__ = "allocation_items"
    __table_args__ = (
        CheckConstraint("kits >= 0", name="ck_item_kits"),
        CheckConstraint("trips >= 0", name="ck_item_trips"),
        CheckConstraint("travel_time_min >= 0", name="ck_item_time"),
        CheckConstraint("distance_km > 0", name="ck_item_distance"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    allocation_run_id: Mapped[UUID] = mapped_column(ForeignKey("allocation_runs.id", ondelete="RESTRICT"))
    warehouse_id: Mapped[UUID] = mapped_column(ForeignKey("warehouses.id", ondelete="RESTRICT"))
    village_id: Mapped[UUID] = mapped_column(ForeignKey("villages.id", ondelete="RESTRICT"))
    kits: Mapped[int] = mapped_column(Integer)
    trips: Mapped[int] = mapped_column(Integer)
    travel_time_min: Mapped[int] = mapped_column(Integer)
    distance_km: Mapped[float] = mapped_column(Float)

    allocation_run: Mapped[AllocationRun] = relationship(back_populates="items")


class RoadDisruption(Base):
    __tablename__ = "road_disruptions"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('road_closure', 'road_reopen', 'inventory_reduction')",
            name="ck_disruption_kind",
        ),
        CheckConstraint("mode IN ('operational', 'simulation')", name="ck_disruption_mode"),
        CheckConstraint(
            "status IN ('hypothetical', 'applied', 'superseded')",
            name="ck_disruption_status",
        ),
        CheckConstraint(
            "resulting_inventory_kits IS NULL OR resulting_inventory_kits >= 0",
            name="ck_disruption_inventory",
        ),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    disaster_event_id: Mapped[UUID] = mapped_column(ForeignKey("disaster_events.id", ondelete="RESTRICT"))
    kind: Mapped[str] = mapped_column(String(32))
    mode: Mapped[str] = mapped_column(String(16))
    status: Mapped[str] = mapped_column(String(16))
    road_edge_id: Mapped[UUID | None] = mapped_column(ForeignKey("road_edges.id", ondelete="RESTRICT"), nullable=True)
    warehouse_id: Mapped[UUID | None] = mapped_column(ForeignKey("warehouses.id", ondelete="RESTRICT"), nullable=True)
    resulting_inventory_kits: Mapped[int | None] = mapped_column(Integer, nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    actor_label: Mapped[str] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AuditEvent(Base):
    __tablename__ = "audit_events"
    __table_args__ = (
        Index("ix_audit_event_created", "disaster_event_id", "created_at"),
        Index("ix_audit_event_type", "event_type"),
        Index("ix_audit_allocation_run", "allocation_run_id"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    disaster_event_id: Mapped[UUID] = mapped_column(ForeignKey("disaster_events.id", ondelete="RESTRICT"))
    event_type: Mapped[str] = mapped_column(String(64))
    allocation_run_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("allocation_runs.id", ondelete="RESTRICT"), nullable=True
    )
    entity_type: Mapped[str] = mapped_column(String(64))
    entity_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True))
    summary: Mapped[str] = mapped_column(Text)
    actor_label: Mapped[str] = mapped_column(String(80))
    payload: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
