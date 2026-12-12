"""Explicit initial schema. This revision does not import ORM models.

Databases already stamped 0001_initial keep their existing tables. This body runs
only on a database that has not applied the revision.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy import text

revision = "0001_initial"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "disaster_events",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("name", sa.String(200)),
        sa.Column("status", sa.String(32)),
        sa.Column("data_origin", sa.String(32)),
        sa.Column("summary", sa.String(None)),
        sa.Column("started_at", sa.DateTime(timezone=True)),
        sa.Column("ended_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True)),
        sa.Column("updated_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint("status IN ('setup', 'active', 'closed')", name="ck_disaster_event_status"),
        sa.CheckConstraint("data_origin IN ('demonstration', 'operational')", name="ck_disaster_event_origin"),
    )
    op.create_table(
        "allocation_runs",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("disaster_event_id", sa.Uuid(as_uuid=True), sa.ForeignKey("disaster_events.id", ondelete="RESTRICT")),
        sa.Column("parent_run_id", sa.Uuid(as_uuid=True), sa.ForeignKey("allocation_runs.id", ondelete="RESTRICT"), nullable=True),
        sa.Column("kind", sa.String(16)),
        sa.Column("trigger", sa.String(32)),
        sa.Column("mode", sa.String(16)),
        sa.Column("solver_status", sa.String(16)),
        sa.Column("approval_status", sa.String(16)),
        sa.Column("approval_means_delivery", sa.Boolean()),
        sa.Column("commodity", sa.String(32)),
        sa.Column("input_snapshot_version", sa.Integer()),
        sa.Column("input_snapshot", sa.JSON()),
        sa.Column("parameters", sa.JSON()),
        sa.Column("total_verified_demand_kits", sa.Integer()),
        sa.Column("total_available_inventory_kits", sa.Integer()),
        sa.Column("total_allocated_kits", sa.Integer()),
        sa.Column("unmet_demand_kits", sa.Integer()),
        sa.Column("total_demand_coverage_ratio", sa.Float(), nullable=True),
        sa.Column("village_coverage", sa.JSON()),
        sa.Column("critical_village_coverage_ratio", sa.Float(), nullable=True),
        sa.Column("worst_served_village_coverage_ratio", sa.Float(), nullable=True),
        sa.Column("fairness_shortfalls", sa.JSON()),
        sa.Column("warehouse_allocations", sa.JSON()),
        sa.Column("estimated_travel_time_min", sa.Integer()),
        sa.Column("unreachable_villages", sa.JSON()),
        sa.Column("constraint_violations", sa.JSON()),
        sa.Column("solver_runtime_ms", sa.Integer()),
        sa.Column("objective_value", sa.Integer(), nullable=True),
        sa.Column("explanation", sa.String(None)),
        sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("rejected_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("actor_label", sa.String(80), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint("commodity = 'relief_kit'", name="ck_allocation_commodity"),
        sa.CheckConstraint("total_allocated_kits >= 0", name="ck_allocation_allocated"),
        sa.CheckConstraint("NOT approval_means_delivery", name="ck_allocation_not_delivery"),
        sa.CheckConstraint("mode IN ('operational', 'simulation')", name="ck_allocation_mode"),
        sa.CheckConstraint("kind IN ('original', 'revision')", name="ck_allocation_kind"),
        sa.CheckConstraint("unmet_demand_kits >= 0", name="ck_allocation_unmet"),
        sa.CheckConstraint("solver_status IN ('optimal', 'feasible', 'infeasible', 'timeout', 'error')", name="ck_allocation_solver"),
        sa.CheckConstraint("total_verified_demand_kits >= 0", name="ck_allocation_demand"),
        sa.CheckConstraint("estimated_travel_time_min >= 0", name="ck_allocation_travel"),
        sa.CheckConstraint("total_available_inventory_kits >= 0", name="ck_allocation_inventory"),
        sa.CheckConstraint("trigger IN ('manual', 'road_simulation', 'inventory_simulation', 'operational_change')", name="ck_allocation_trigger"),
        sa.CheckConstraint("approval_status IN ('proposed', 'approved', 'rejected')", name="ck_allocation_approval"),
        sa.CheckConstraint("solver_runtime_ms >= 0", name="ck_allocation_runtime"),
    )
    op.create_table(
        "incoming_messages",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("disaster_event_id", sa.Uuid(as_uuid=True), sa.ForeignKey("disaster_events.id", ondelete="RESTRICT")),
        sa.Column("source", sa.String(32)),
        sa.Column("data_origin", sa.String(32)),
        sa.Column("idempotency_key", sa.String(200)),
        sa.Column("received_at", sa.DateTime(timezone=True)),
        sa.Column("raw_text", sa.String(None)),
        sa.Column("language_hint", sa.String(32)),
        sa.Column("provider_message_ref", sa.String(200), nullable=True),
        sa.Column("ingestion_status", sa.String(32)),
        sa.Column("created_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint("source IN ('simulator', 'twilio', 'exotel')", name="ck_message_source"),
        sa.CheckConstraint("language_hint IN ('odia', 'hindi', 'english', 'mixed', 'unknown')", name="ck_message_language"),
        sa.CheckConstraint("data_origin IN ('simulator', 'provider')", name="ck_message_origin"),
        sa.CheckConstraint("ingestion_status IN ('accepted')", name="ck_message_ingestion"),
    )
    op.create_table(
        "road_nodes",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("disaster_event_id", sa.Uuid(as_uuid=True), sa.ForeignKey("disaster_events.id", ondelete="RESTRICT")),
        sa.Column("kind", sa.String(32)),
        sa.Column("name", sa.String(200)),
        sa.Column("latitude", sa.Float()),
        sa.Column("longitude", sa.Float()),
        sa.Column("village_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("warehouse_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.CheckConstraint("longitude >= -180 AND longitude <= 180", name="ck_road_node_longitude"),
        sa.CheckConstraint("kind IN ('village', 'warehouse', 'junction')", name="ck_road_node_kind"),
        sa.CheckConstraint("latitude >= -90 AND latitude <= 90", name="ck_road_node_latitude"),
    )
    op.create_table(
        "audit_events",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("disaster_event_id", sa.Uuid(as_uuid=True), sa.ForeignKey("disaster_events.id", ondelete="RESTRICT")),
        sa.Column("event_type", sa.String(64)),
        sa.Column("allocation_run_id", sa.Uuid(as_uuid=True), sa.ForeignKey("allocation_runs.id", ondelete="RESTRICT"), nullable=True),
        sa.Column("entity_type", sa.String(64)),
        sa.Column("entity_id", sa.Uuid(as_uuid=True)),
        sa.Column("summary", sa.String(None)),
        sa.Column("actor_label", sa.String(80)),
        sa.Column("payload", sa.JSON()),
        sa.Column("created_at", sa.DateTime(timezone=True)),
    )
    op.create_table(
        "road_edges",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("disaster_event_id", sa.Uuid(as_uuid=True), sa.ForeignKey("disaster_events.id", ondelete="RESTRICT")),
        sa.Column("from_node_id", sa.Uuid(as_uuid=True), sa.ForeignKey("road_nodes.id", ondelete="RESTRICT")),
        sa.Column("to_node_id", sa.Uuid(as_uuid=True), sa.ForeignKey("road_nodes.id", ondelete="RESTRICT")),
        sa.Column("distance_km", sa.Float()),
        sa.Column("travel_time_min", sa.Integer()),
        sa.Column("status", sa.String(16)),
        sa.Column("bidirectional", sa.Boolean()),
        sa.CheckConstraint("status IN ('open', 'closed')", name="ck_road_edge_status"),
        sa.CheckConstraint("distance_km > 0", name="ck_road_edge_distance"),
        sa.CheckConstraint("travel_time_min >= 1", name="ck_road_edge_time"),
    )
    op.create_table(
        "villages",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("disaster_event_id", sa.Uuid(as_uuid=True), sa.ForeignKey("disaster_events.id", ondelete="RESTRICT")),
        sa.Column("name", sa.String(200)),
        sa.Column("district", sa.String(120)),
        sa.Column("block", sa.String(120), nullable=True),
        sa.Column("latitude", sa.Float()),
        sa.Column("longitude", sa.Float()),
        sa.Column("population", sa.Integer(), nullable=True),
        sa.Column("road_node_id", sa.Uuid(as_uuid=True), sa.ForeignKey("road_nodes.id", ondelete="RESTRICT")),
        sa.Column("contact_status", sa.String(32)),
        sa.Column("last_message_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True)),
        sa.Column("updated_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint("longitude >= -180 AND longitude <= 180", name="ck_village_longitude"),
        sa.CheckConstraint("contact_status IN ('verification_required', 'report_received', 'verified')", name="ck_village_contact_status"),
        sa.CheckConstraint("population IS NULL OR population >= 0", name="ck_village_population"),
        sa.CheckConstraint("latitude >= -90 AND latitude <= 90", name="ck_village_latitude"),
    )
    op.create_table(
        "warehouses",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("disaster_event_id", sa.Uuid(as_uuid=True), sa.ForeignKey("disaster_events.id", ondelete="RESTRICT")),
        sa.Column("name", sa.String(200)),
        sa.Column("latitude", sa.Float()),
        sa.Column("longitude", sa.Float()),
        sa.Column("road_node_id", sa.Uuid(as_uuid=True), sa.ForeignKey("road_nodes.id", ondelete="RESTRICT")),
        sa.Column("inventory_kits", sa.Integer()),
        sa.Column("vehicle_count", sa.Integer()),
        sa.Column("vehicle_capacity_kits", sa.Integer()),
        sa.Column("updated_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint("inventory_kits >= 0", name="ck_warehouse_inventory"),
        sa.CheckConstraint("longitude >= -180 AND longitude <= 180", name="ck_warehouse_longitude"),
        sa.CheckConstraint("vehicle_capacity_kits >= 0", name="ck_warehouse_capacity"),
        sa.CheckConstraint("latitude >= -90 AND latitude <= 90", name="ck_warehouse_latitude"),
        sa.CheckConstraint("vehicle_count >= 0", name="ck_warehouse_vehicles"),
    )
    op.create_table(
        "allocation_items",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("allocation_run_id", sa.Uuid(as_uuid=True), sa.ForeignKey("allocation_runs.id", ondelete="RESTRICT")),
        sa.Column("warehouse_id", sa.Uuid(as_uuid=True), sa.ForeignKey("warehouses.id", ondelete="RESTRICT")),
        sa.Column("village_id", sa.Uuid(as_uuid=True), sa.ForeignKey("villages.id", ondelete="RESTRICT")),
        sa.Column("kits", sa.Integer()),
        sa.Column("trips", sa.Integer()),
        sa.Column("travel_time_min", sa.Integer()),
        sa.Column("distance_km", sa.Float()),
        sa.CheckConstraint("trips >= 0", name="ck_item_trips"),
        sa.CheckConstraint("kits >= 0", name="ck_item_kits"),
        sa.CheckConstraint("distance_km > 0", name="ck_item_distance"),
        sa.CheckConstraint("travel_time_min >= 0", name="ck_item_time"),
    )
    op.create_table(
        "incidents",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("disaster_event_id", sa.Uuid(as_uuid=True), sa.ForeignKey("disaster_events.id", ondelete="RESTRICT")),
        sa.Column("village_id", sa.Uuid(as_uuid=True), sa.ForeignKey("villages.id", ondelete="RESTRICT")),
        sa.Column("status", sa.String(16)),
        sa.Column("verified_kit_quantity", sa.Integer()),
        sa.Column("created_at", sa.DateTime(timezone=True)),
        sa.Column("updated_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint("verified_kit_quantity >= 0", name="ck_incident_kits"),
        sa.CheckConstraint("status IN ('open', 'closed')", name="ck_incident_status"),
    )
    op.create_table(
        "road_disruptions",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("disaster_event_id", sa.Uuid(as_uuid=True), sa.ForeignKey("disaster_events.id", ondelete="RESTRICT")),
        sa.Column("kind", sa.String(32)),
        sa.Column("mode", sa.String(16)),
        sa.Column("status", sa.String(16)),
        sa.Column("road_edge_id", sa.Uuid(as_uuid=True), sa.ForeignKey("road_edges.id", ondelete="RESTRICT"), nullable=True),
        sa.Column("warehouse_id", sa.Uuid(as_uuid=True), sa.ForeignKey("warehouses.id", ondelete="RESTRICT"), nullable=True),
        sa.Column("resulting_inventory_kits", sa.Integer(), nullable=True),
        sa.Column("note", sa.String(None), nullable=True),
        sa.Column("actor_label", sa.String(80)),
        sa.Column("created_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint("mode IN ('operational', 'simulation')", name="ck_disruption_mode"),
        sa.CheckConstraint("status IN ('hypothetical', 'applied', 'superseded')", name="ck_disruption_status"),
        sa.CheckConstraint("resulting_inventory_kits IS NULL OR resulting_inventory_kits >= 0", name="ck_disruption_inventory"),
        sa.CheckConstraint("kind IN ('road_closure', 'road_reopen', 'inventory_reduction')", name="ck_disruption_kind"),
    )
    op.create_table(
        "extracted_reports",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("incoming_message_id", sa.Uuid(as_uuid=True), sa.ForeignKey("incoming_messages.id", ondelete="RESTRICT")),
        sa.Column("disaster_event_id", sa.Uuid(as_uuid=True), sa.ForeignKey("disaster_events.id", ondelete="RESTRICT")),
        sa.Column("village_id", sa.Uuid(as_uuid=True), sa.ForeignKey("villages.id", ondelete="RESTRICT"), nullable=True),
        sa.Column("incident_id", sa.Uuid(as_uuid=True), sa.ForeignKey("incidents.id", ondelete="RESTRICT"), nullable=True),
        sa.Column("status", sa.String(32)),
        sa.Column("confidence", sa.String(16)),
        sa.Column("safety_status", sa.String(16)),
        sa.Column("urgency", sa.String(16)),
        sa.Column("reported_kit_quantity", sa.Integer()),
        sa.Column("verified_kit_quantity", sa.Integer(), nullable=True),
        sa.Column("needs", sa.JSON()),
        sa.Column("evidence_summary", sa.String(None)),
        sa.Column("extraction_error", sa.String(None), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("reviewer_label", sa.String(80), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True)),
        sa.Column("updated_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint("status IN ('pending', 'extracted', 'extraction_failed', 'needs_review', 'verified', 'rejected')", name="ck_report_status"),
        sa.CheckConstraint("safety_status IN ('safe', 'unsafe', 'unknown')", name="ck_report_safety"),
        sa.CheckConstraint("urgency IN ('low', 'medium', 'high', 'critical', 'unknown')", name="ck_report_urgency"),
        sa.CheckConstraint("reported_kit_quantity >= 0", name="ck_report_reported_kits"),
        sa.CheckConstraint("confidence IN ('low', 'medium', 'high', 'unknown')", name="ck_report_confidence"),
        sa.CheckConstraint("verified_kit_quantity IS NULL OR verified_kit_quantity >= 0", name="ck_report_verified_kits"),
    )
    op.create_table(
        "demand_records",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("disaster_event_id", sa.Uuid(as_uuid=True), sa.ForeignKey("disaster_events.id", ondelete="RESTRICT")),
        sa.Column("village_id", sa.Uuid(as_uuid=True), sa.ForeignKey("villages.id", ondelete="RESTRICT")),
        sa.Column("incident_id", sa.Uuid(as_uuid=True), sa.ForeignKey("incidents.id", ondelete="RESTRICT")),
        sa.Column("extracted_report_id", sa.Uuid(as_uuid=True), sa.ForeignKey("extracted_reports.id", ondelete="RESTRICT")),
        sa.Column("commodity", sa.String(32)),
        sa.Column("reported_quantity", sa.Integer()),
        sa.Column("verified_quantity", sa.Integer()),
        sa.Column("urgency", sa.String(16)),
        sa.Column("verification_status", sa.String(16)),
        sa.Column("created_at", sa.DateTime(timezone=True)),
        sa.Column("updated_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint("reported_quantity >= 0", name="ck_demand_reported"),
        sa.CheckConstraint("verified_quantity >= 0", name="ck_demand_verified_qty"),
        sa.CheckConstraint("urgency IN ('low', 'medium', 'high', 'critical', 'unknown')", name="ck_demand_urgency"),
        sa.CheckConstraint("commodity = 'relief_kit'", name="ck_demand_commodity"),
        sa.CheckConstraint("verification_status = 'verified'", name="ck_demand_verified"),
    )
    op.create_table(
        "duplicate_candidates",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("disaster_event_id", sa.Uuid(as_uuid=True), sa.ForeignKey("disaster_events.id", ondelete="RESTRICT")),
        sa.Column("report_a_id", sa.Uuid(as_uuid=True), sa.ForeignKey("extracted_reports.id", ondelete="RESTRICT")),
        sa.Column("report_b_id", sa.Uuid(as_uuid=True), sa.ForeignKey("extracted_reports.id", ondelete="RESTRICT")),
        sa.Column("status", sa.String(32)),
        sa.Column("score", sa.Float()),
        sa.Column("reason", sa.String(None)),
        sa.Column("created_at", sa.DateTime(timezone=True)),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("reviewer_label", sa.String(80), nullable=True),
        sa.CheckConstraint("report_a_id <> report_b_id", name="ck_duplicate_distinct_reports"),
        sa.CheckConstraint("status IN ('suggested', 'confirmed_same', 'rejected_distinct')", name="ck_duplicate_status"),
        sa.CheckConstraint("score >= 0 AND score <= 1", name="ck_duplicate_score"),
    )
    op.create_index("uq_disaster_event_one_active", "disaster_events", ["status"], unique=True, sqlite_where=text("status = 'active'"), postgresql_where=text("status = 'active'"))
    op.create_index("ix_allocation_event_created", "allocation_runs", ["disaster_event_id", "created_at"], unique=False)
    op.create_index("ix_messages_event", "incoming_messages", ["disaster_event_id"], unique=False)
    op.create_index("uq_message_idempotency", "incoming_messages", ["source", "idempotency_key"], unique=True)
    op.create_index("uq_road_node_village", "road_nodes", ["village_id"], unique=True, sqlite_where=text("village_id IS NOT NULL"), postgresql_where=text("village_id IS NOT NULL"))
    op.create_index("uq_road_node_warehouse", "road_nodes", ["warehouse_id"], unique=True, sqlite_where=text("warehouse_id IS NOT NULL"), postgresql_where=text("warehouse_id IS NOT NULL"))
    op.create_index("ix_audit_allocation_run", "audit_events", ["allocation_run_id"], unique=False)
    op.create_index("ix_audit_event_created", "audit_events", ["disaster_event_id", "created_at"], unique=False)
    op.create_index("ix_audit_event_type", "audit_events", ["event_type"], unique=False)
    op.create_index("ix_road_edges_event", "road_edges", ["disaster_event_id"], unique=False)
    op.create_index("ix_villages_event_contact", "villages", ["disaster_event_id", "contact_status"], unique=False)
    op.create_index("uq_report_message", "extracted_reports", ["incoming_message_id"], unique=True)
    op.create_index("ix_reports_event_status", "extracted_reports", ["disaster_event_id", "status"], unique=False)
    op.create_index("uq_demand_report", "demand_records", ["extracted_report_id"], unique=True)
    op.create_index("ix_demand_village", "demand_records", ["village_id"], unique=False)
    op.create_index("uq_duplicate_pair", "duplicate_candidates", ["report_a_id", "report_b_id"], unique=True)


def downgrade() -> None:
    op.drop_index("uq_duplicate_pair", table_name="duplicate_candidates")
    op.drop_table("duplicate_candidates")
    op.drop_index("uq_demand_report", table_name="demand_records")
    op.drop_index("ix_demand_village", table_name="demand_records")
    op.drop_table("demand_records")
    op.drop_index("uq_report_message", table_name="extracted_reports")
    op.drop_index("ix_reports_event_status", table_name="extracted_reports")
    op.drop_table("extracted_reports")
    op.drop_table("road_disruptions")
    op.drop_table("incidents")
    op.drop_table("allocation_items")
    op.drop_table("warehouses")
    op.drop_index("ix_villages_event_contact", table_name="villages")
    op.drop_table("villages")
    op.drop_index("ix_road_edges_event", table_name="road_edges")
    op.drop_table("road_edges")
    op.drop_index("ix_audit_allocation_run", table_name="audit_events")
    op.drop_index("ix_audit_event_created", table_name="audit_events")
    op.drop_index("ix_audit_event_type", table_name="audit_events")
    op.drop_table("audit_events")
    op.drop_index("uq_road_node_village", table_name="road_nodes")
    op.drop_index("uq_road_node_warehouse", table_name="road_nodes")
    op.drop_table("road_nodes")
    op.drop_index("ix_messages_event", table_name="incoming_messages")
    op.drop_index("uq_message_idempotency", table_name="incoming_messages")
    op.drop_table("incoming_messages")
    op.drop_index("ix_allocation_event_created", table_name="allocation_runs")
    op.drop_table("allocation_runs")
    op.drop_index("uq_disaster_event_one_active", table_name="disaster_events")
    op.drop_table("disaster_events")

