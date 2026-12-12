"""Typed solver inputs and outputs. These structures do not touch FastAPI or a database."""

from dataclasses import dataclass, field


DEFAULT_WEIGHTS = {
    "low": 1,
    "medium": 2,
    "high": 4,
    "critical": 8,
    "unknown": 1,
}
URGENCIES = ("low", "medium", "high", "critical", "unknown")
COEFFICIENT_LIMIT = 10**12
MAX_VILLAGES = 30
MAX_WAREHOUSES = 6
MAX_DEMAND = 10000
MAX_TRAVEL_MIN = 10000
SOLVER_TIME_LIMIT_SECONDS = 5


class InputRejected(ValueError):
    """The snapshot breaks a documented limit or is not a valid model input."""

    def __init__(self, message: str, details: list[dict] | None = None):
        super().__init__(message)
        self.details = details or []


@dataclass(frozen=True)
class VillageDemand:
    village_id: str
    name: str
    demand: int
    urgency: str


@dataclass(frozen=True)
class WarehouseSupply:
    warehouse_id: str
    name: str
    inventory: int
    vehicles: int
    capacity: int


@dataclass(frozen=True)
class ServiceArc:
    warehouse_id: str
    village_id: str
    travel_time_min: int
    distance_km: float
    edge_ids: tuple[str, ...] = ()


@dataclass(frozen=True)
class SolveInput:
    villages: tuple[VillageDemand, ...]
    warehouses: tuple[WarehouseSupply, ...]
    arcs: tuple[ServiceArc, ...]
    fairness_k: int = 10
    weights: dict[str, int] = field(default_factory=lambda: dict(DEFAULT_WEIGHTS))
    time_limit_seconds: float = SOLVER_TIME_LIMIT_SECONDS


@dataclass(frozen=True)
class Shipment:
    warehouse_id: str
    village_id: str
    kits: int
    trips: int
    travel_time_min: int
    distance_km: float
    edge_ids: tuple[str, ...] = ()


@dataclass(frozen=True)
class Coefficients:
    w_max: int
    f_max: int
    t_max: int
    p1: int
    p2: int
    p3: int


@dataclass(frozen=True)
class SolveResult:
    status: str
    shipments: tuple[Shipment, ...]
    unmet: dict[str, int]
    shortfall: dict[str, int]
    objective_value: int | None
    runtime_ms: int
    violations: tuple[tuple[str, str], ...] = ()
    coefficients: Coefficients | None = None
    proven_optimal: bool = False
