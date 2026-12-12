"""Align required columns with the ORM.

Revision 0001 created columns without nullable=False, so a database built from
that explicit migration accepts nulls the models reject. Databases built earlier
with create_all() already have the constraints. This revision sets the same
nullability and uses Text for the long string columns. It does not delete rows.
"""

import sqlalchemy as sa
from alembic import op

revision = "0002_required_columns"
down_revision = "0001_initial"
branch_labels = None
depends_on = None

# (column, type, existing type). Text replacements pass a different existing type.
_COLUMNS = {
    "disaster_events": [
        ("name", sa.String(200), sa.String(200)),
        ("status", sa.String(32), sa.String(32)),
        ("data_origin", sa.String(32), sa.String(32)),
        ("summary", sa.Text(), sa.String()),
        ("started_at", sa.DateTime(timezone=True), sa.DateTime(timezone=True)),
        ("created_at", sa.DateTime(timezone=True), sa.DateTime(timezone=True)),
        ("updated_at", sa.DateTime(timezone=True), sa.DateTime(timezone=True)),
    ],
    "allocation_runs": [
        ("disaster_event_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("kind", sa.String(16), sa.String(16)),
        ("trigger", sa.String(32), sa.String(32)),
        ("mode", sa.String(16), sa.String(16)),
        ("solver_status", sa.String(16), sa.String(16)),
        ("approval_status", sa.String(16), sa.String(16)),
        ("approval_means_delivery", sa.Boolean(), sa.Boolean()),
        ("commodity", sa.String(32), sa.String(32)),
        ("input_snapshot_version", sa.Integer(), sa.Integer()),
        ("input_snapshot", sa.JSON(), sa.JSON()),
        ("parameters", sa.JSON(), sa.JSON()),
        ("total_verified_demand_kits", sa.Integer(), sa.Integer()),
        ("total_available_inventory_kits", sa.Integer(), sa.Integer()),
        ("total_allocated_kits", sa.Integer(), sa.Integer()),
        ("unmet_demand_kits", sa.Integer(), sa.Integer()),
        ("village_coverage", sa.JSON(), sa.JSON()),
        ("fairness_shortfalls", sa.JSON(), sa.JSON()),
        ("warehouse_allocations", sa.JSON(), sa.JSON()),
        ("estimated_travel_time_min", sa.Integer(), sa.Integer()),
        ("unreachable_villages", sa.JSON(), sa.JSON()),
        ("constraint_violations", sa.JSON(), sa.JSON()),
        ("solver_runtime_ms", sa.Integer(), sa.Integer()),
        ("explanation", sa.Text(), sa.String()),
        ("created_at", sa.DateTime(timezone=True), sa.DateTime(timezone=True)),
    ],
    "incoming_messages": [
        ("disaster_event_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("source", sa.String(32), sa.String(32)),
        ("data_origin", sa.String(32), sa.String(32)),
        ("idempotency_key", sa.String(200), sa.String(200)),
        ("received_at", sa.DateTime(timezone=True), sa.DateTime(timezone=True)),
        ("raw_text", sa.Text(), sa.String()),
        ("language_hint", sa.String(32), sa.String(32)),
        ("ingestion_status", sa.String(32), sa.String(32)),
        ("created_at", sa.DateTime(timezone=True), sa.DateTime(timezone=True)),
    ],
    "road_nodes": [
        ("disaster_event_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("kind", sa.String(32), sa.String(32)),
        ("name", sa.String(200), sa.String(200)),
        ("latitude", sa.Float(), sa.Float()),
        ("longitude", sa.Float(), sa.Float()),
    ],
    "road_edges": [
        ("disaster_event_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("from_node_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("to_node_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("distance_km", sa.Float(), sa.Float()),
        ("travel_time_min", sa.Integer(), sa.Integer()),
        ("status", sa.String(16), sa.String(16)),
        ("bidirectional", sa.Boolean(), sa.Boolean()),
    ],
    "villages": [
        ("disaster_event_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("road_node_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("name", sa.String(200), sa.String(200)),
        ("district", sa.String(120), sa.String(120)),
        ("latitude", sa.Float(), sa.Float()),
        ("longitude", sa.Float(), sa.Float()),
        ("contact_status", sa.String(32), sa.String(32)),
        ("created_at", sa.DateTime(timezone=True), sa.DateTime(timezone=True)),
        ("updated_at", sa.DateTime(timezone=True), sa.DateTime(timezone=True)),
    ],
    "warehouses": [
        ("disaster_event_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("road_node_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("name", sa.String(200), sa.String(200)),
        ("latitude", sa.Float(), sa.Float()),
        ("longitude", sa.Float(), sa.Float()),
        ("inventory_kits", sa.Integer(), sa.Integer()),
        ("vehicle_count", sa.Integer(), sa.Integer()),
        ("vehicle_capacity_kits", sa.Integer(), sa.Integer()),
        ("updated_at", sa.DateTime(timezone=True), sa.DateTime(timezone=True)),
    ],
    "audit_events": [
        ("disaster_event_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("event_type", sa.String(64), sa.String(64)),
        ("entity_type", sa.String(64), sa.String(64)),
        ("entity_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("summary", sa.Text(), sa.String()),
        ("actor_label", sa.String(80), sa.String(80)),
        ("payload", sa.JSON(), sa.JSON()),
        ("created_at", sa.DateTime(timezone=True), sa.DateTime(timezone=True)),
    ],
    "allocation_items": [
        ("allocation_run_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("warehouse_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("village_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("kits", sa.Integer(), sa.Integer()),
        ("trips", sa.Integer(), sa.Integer()),
        ("travel_time_min", sa.Integer(), sa.Integer()),
        ("distance_km", sa.Float(), sa.Float()),
    ],
    "incidents": [
        ("disaster_event_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("village_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("status", sa.String(16), sa.String(16)),
        ("verified_kit_quantity", sa.Integer(), sa.Integer()),
        ("created_at", sa.DateTime(timezone=True), sa.DateTime(timezone=True)),
        ("updated_at", sa.DateTime(timezone=True), sa.DateTime(timezone=True)),
    ],
    "road_disruptions": [
        ("disaster_event_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("kind", sa.String(32), sa.String(32)),
        ("mode", sa.String(16), sa.String(16)),
        ("status", sa.String(16), sa.String(16)),
        ("actor_label", sa.String(80), sa.String(80)),
        ("created_at", sa.DateTime(timezone=True), sa.DateTime(timezone=True)),
    ],
    "extracted_reports": [
        ("incoming_message_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("disaster_event_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("status", sa.String(32), sa.String(32)),
        ("confidence", sa.String(16), sa.String(16)),
        ("safety_status", sa.String(16), sa.String(16)),
        ("urgency", sa.String(16), sa.String(16)),
        ("reported_kit_quantity", sa.Integer(), sa.Integer()),
        ("needs", sa.JSON(), sa.JSON()),
        ("evidence_summary", sa.Text(), sa.String()),
        ("created_at", sa.DateTime(timezone=True), sa.DateTime(timezone=True)),
        ("updated_at", sa.DateTime(timezone=True), sa.DateTime(timezone=True)),
    ],
    "demand_records": [
        ("disaster_event_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("village_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("incident_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("extracted_report_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("commodity", sa.String(32), sa.String(32)),
        ("reported_quantity", sa.Integer(), sa.Integer()),
        ("verified_quantity", sa.Integer(), sa.Integer()),
        ("urgency", sa.String(16), sa.String(16)),
        ("verification_status", sa.String(16), sa.String(16)),
        ("created_at", sa.DateTime(timezone=True), sa.DateTime(timezone=True)),
        ("updated_at", sa.DateTime(timezone=True), sa.DateTime(timezone=True)),
    ],
    "duplicate_candidates": [
        ("disaster_event_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("report_a_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("report_b_id", sa.Uuid(as_uuid=True), sa.Uuid(as_uuid=True)),
        ("status", sa.String(32), sa.String(32)),
        ("score", sa.Float(), sa.Float()),
        ("reason", sa.Text(), sa.String()),
        ("created_at", sa.DateTime(timezone=True), sa.DateTime(timezone=True)),
    ],
}


def _tighten(nullable: bool, restore: bool = False) -> None:
    for table, columns in _COLUMNS.items():
        with op.batch_alter_table(table) as batch:
            for name, new_type, existing_type in columns:
                batch.alter_column(
                    name,
                    existing_type=new_type if restore else existing_type,
                    type_=existing_type if restore else new_type,
                    nullable=nullable,
                )


def _text_only() -> None:
    optional = {
        "extracted_reports": "extraction_error",
        "road_disruptions": "note",
    }
    for table, column in optional.items():
        with op.batch_alter_table(table) as batch:
            batch.alter_column(column, existing_type=sa.String(), type_=sa.Text(), existing_nullable=True)


def upgrade() -> None:
    _tighten(False)
    _text_only()


def downgrade() -> None:
    with op.batch_alter_table("extracted_reports") as batch:
        batch.alter_column("extraction_error", existing_type=sa.Text(), type_=sa.String(), existing_nullable=True)
    with op.batch_alter_table("road_disruptions") as batch:
        batch.alter_column("note", existing_type=sa.Text(), type_=sa.String(), existing_nullable=True)
    _tighten(True, restore=True)
