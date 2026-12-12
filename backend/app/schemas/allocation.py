"""Allocation, disruption, and audit payloads from the shared contract."""

from typing import Literal

from pydantic import Field

from app.schemas.common import APIModel, ApiUuid, UtcDateTime
from app.schemas.responses import PageMeta


class UrgencyWeights(APIModel):
    low: int = Field(ge=1, le=20)
    medium: int = Field(ge=1, le=20)
    high: int = Field(ge=1, le=20)
    critical: int = Field(ge=1, le=20)
    unknown: int = Field(ge=1, le=20)


class FairnessBounds(APIModel):
    minimum: float = 0
    maximum: float = 1
    default: float = 0.5
    step: float = 0.05


class UrgencyWeightBounds(APIModel):
    minimum: int = 1
    maximum: int = 20
    order: str


class AllocationParameterInfo(APIModel):
    fairness_target_ratio: FairnessBounds
    urgency_weights: UrgencyWeights
    urgency_weight_bounds: UrgencyWeightBounds
    solver_time_limit_seconds: int = 5
    commodity: str = "relief_kit"
    fleet_model: str = "one_direct_trip_per_vehicle"
    max_villages: int = 30
    max_warehouses: int = 6


class InventoryPatch(APIModel):
    inventory_kits: int = Field(ge=0)
    actor_label: str = Field(min_length=1, max_length=80)


class FleetPatch(APIModel):
    vehicle_count: int = Field(ge=0)
    vehicle_capacity_kits: int = Field(ge=0)
    actor_label: str = Field(min_length=1, max_length=80)


class CreateAllocationRequest(APIModel):
    disaster_event_id: ApiUuid
    fairness_target_ratio: float = Field(default=0.5, ge=0, le=1)
    urgency_weights: UrgencyWeights | None = None
    actor_label: str = Field(min_length=1, max_length=80)


class ApprovalRequest(APIModel):
    decision: Literal["approve", "reject"]
    actor_label: str = Field(min_length=1, max_length=80)


class RevisionRequest(APIModel):
    disruption_ids: list[ApiUuid] = Field(min_length=1)
    fairness_target_ratio: float | None = Field(default=None, ge=0, le=1)
    urgency_weights: UrgencyWeights | None = None
    actor_label: str = Field(min_length=1, max_length=80)


class RoadDisruptionRequest(APIModel):
    mode: Literal["operational", "simulation"]
    road_edge_id: ApiUuid
    actor_label: str = Field(min_length=1, max_length=80)
    note: str | None = None


class InventorySimulationRequest(APIModel):
    warehouse_id: ApiUuid
    resulting_inventory_kits: int = Field(ge=0)
    actor_label: str = Field(min_length=1, max_length=80)
    note: str | None = None


class SnapshotVillage(APIModel):
    village_id: ApiUuid
    village_name: str
    road_node_id: ApiUuid
    verified_kits: int
    urgency: str


class SnapshotWarehouse(APIModel):
    warehouse_id: ApiUuid
    warehouse_name: str
    road_node_id: ApiUuid
    inventory_kits: int
    vehicle_count: int
    vehicle_capacity_kits: int


class SnapshotEdge(APIModel):
    edge_id: ApiUuid
    from_node_id: ApiUuid
    to_node_id: ApiUuid
    status: str
    travel_time_min: int
    distance_km: float
    bidirectional: bool


class ParametersUsed(APIModel):
    fairness_target_ratio: float
    urgency_weights: UrgencyWeights
    solver_time_limit_seconds: int = 5


class InputSnapshot(APIModel):
    version: int
    data_origin: str
    villages: list[SnapshotVillage]
    warehouses: list[SnapshotWarehouse]
    edges: list[SnapshotEdge]
    disruption_ids: list[ApiUuid]
    parameters: ParametersUsed


class VillageCoverage(APIModel):
    village_id: ApiUuid
    village_name: str
    verified_demand_kits: int
    allocated_kits: int
    unmet_kits: int
    coverage_ratio: float | None
    urgency: str
    reachable: bool
    fairness_target_kits: int
    fairness_shortfall_kits: int


class FairnessShortfall(APIModel):
    village_id: ApiUuid
    village_name: str
    target_kits: int
    allocated_kits: int
    shortfall_kits: int


class WarehouseAllocation(APIModel):
    warehouse_id: ApiUuid
    warehouse_name: str
    kits_shipped: int
    inventory_kits: int
    vehicles_used: int
    vehicles_available: int


class VehicleTrip(APIModel):
    warehouse_id: ApiUuid
    village_id: ApiUuid
    trips: int
    kits: int
    travel_time_min: int
    distance_km: float


class UnreachableVillage(APIModel):
    village_id: ApiUuid
    village_name: str
    verified_demand_kits: int
    reason: str = "no_open_path"


class ConstraintViolation(APIModel):
    code: str
    message: str


class AllocationRunResponse(APIModel):
    id: ApiUuid
    disaster_event_id: ApiUuid
    parent_run_id: ApiUuid | None
    kind: str
    trigger: str
    mode: str
    solver_status: str
    approval_status: str
    approval_means_delivery: bool
    commodity: str
    input_snapshot_version: int
    input_snapshot: InputSnapshot
    parameters: ParametersUsed
    total_verified_demand_kits: int
    total_available_inventory_kits: int
    total_allocated_kits: int
    unmet_demand_kits: int
    total_demand_coverage_ratio: float | None
    village_coverage: list[VillageCoverage]
    critical_village_coverage_ratio: float | None
    worst_served_village_coverage_ratio: float | None
    fairness_shortfalls: list[FairnessShortfall]
    warehouse_allocations: list[WarehouseAllocation]
    vehicle_trips: list[VehicleTrip]
    estimated_travel_time_min: int
    unreachable_villages: list[UnreachableVillage]
    constraint_violations: list[ConstraintViolation]
    solver_runtime_ms: int
    objective_value: int | None
    objective_value_exact: str | None
    explanation: str
    live_inputs_changed: bool
    approved_at: UtcDateTime | None
    rejected_at: UtcDateTime | None
    actor_label: str | None
    created_at: UtcDateTime


class AllocationRunPage(APIModel):
    data: list[AllocationRunResponse]
    page: PageMeta


class DisruptionResponse(APIModel):
    id: ApiUuid
    disaster_event_id: ApiUuid
    kind: str
    mode: str
    status: str
    road_edge_id: ApiUuid | None
    warehouse_id: ApiUuid | None
    resulting_inventory_kits: int | None
    note: str | None
    actor_label: str
    created_at: UtcDateTime


class DisruptionPage(APIModel):
    data: list[DisruptionResponse]
    page: PageMeta


class ComparisonSide(APIModel):
    solver_status: str
    approval_status: str
    total_allocated_kits: int
    unmet_demand_kits: int
    critical_village_coverage_ratio: float | None
    worst_served_village_coverage_ratio: float | None
    estimated_travel_time_min: int
    fairness_shortfall_kits_total: int


class ComparisonDeltas(APIModel):
    total_allocated_kits: int
    unmet_demand_kits: int
    estimated_travel_time_min: int


class RouteDelta(APIModel):
    village_id: ApiUuid
    village_name: str
    warehouse_id: ApiUuid
    baseline_travel_time_min: int | None
    revised_travel_time_min: int | None
    baseline_kits: int
    revised_kits: int


class VillageDelta(APIModel):
    village_id: ApiUuid
    village_name: str
    baseline_allocated_kits: int
    revised_allocated_kits: int
    baseline_reachable: bool
    revised_reachable: bool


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


class AllocationComparison(APIModel):
    baseline_run_id: ApiUuid
    revised_run_id: ApiUuid
    approval_means_delivery: bool = False
    same_demand_snapshot: bool
    baseline: ComparisonSide
    revised: ComparisonSide
    deltas: ComparisonDeltas
    village_deltas: list[VillageDelta]
    route_deltas: list[RouteDelta]
