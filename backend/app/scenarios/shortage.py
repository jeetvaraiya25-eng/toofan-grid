"""Synthetic shortage instance. It is not written into the database and it is not a benchmark result."""

from app.optimization.types import ServiceArc, SolveInput, VillageDemand, WarehouseSupply

LABEL = (
    "Synthetic shortage scenario. Names and numbers are fictional. "
    "This instance is solved when called. It does not overwrite the seeded event and it is not a benchmark result."
)


def shortage_problem() -> SolveInput:
    """Demand exceeds what one trip per vehicle can move, and one village has no path.

    Critical Shore is reachable from both depots. High Ridge has a short path from Depot B
    and a longer path from Depot A, so a closure of the short path can still be re-routed.
    Cutoff Reach has verified demand and no arc.
    """
    return SolveInput(
        villages=(
            VillageDemand("v-critical", "Synthetic Critical Shore", 12, "critical"),
            VillageDemand("v-high", "Synthetic High Ridge", 8, "high"),
            VillageDemand("v-low", "Synthetic Low Marsh", 6, "low"),
            VillageDemand("v-cutoff", "Synthetic Cutoff Reach", 5, "medium"),
        ),
        warehouses=(
            WarehouseSupply("w-a", "Synthetic Depot A", 10, 1, 6),
            WarehouseSupply("w-b", "Synthetic Depot B", 4, 1, 4),
        ),
        arcs=(
            ServiceArc("w-a", "v-critical", 10, 6.0, ("edge-a-critical",)),
            ServiceArc("w-b", "v-critical", 40, 22.0, ("edge-b-critical",)),
            ServiceArc("w-a", "v-high", 30, 16.0, ("edge-a-high-long",)),
            ServiceArc("w-b", "v-high", 8, 4.0, ("edge-b-high-short",)),
            ServiceArc("w-a", "v-low", 15, 9.0, ("edge-a-low",)),
        ),
        fairness_k=10,
    )
