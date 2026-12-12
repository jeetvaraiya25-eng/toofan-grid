"""Integer objective weights. One higher-priority kit beats every lower-priority term."""

from app.optimization.types import COEFFICIENT_LIMIT, Coefficients, SolveInput

# Stay under a signed 63-bit CP-SAT domain. The coefficient cap alone does not
# bound p1 multiplied by every critical kit.
OBJECTIVE_LIMIT = 2**62


def fairness_target(k: int, demand: int) -> int:
    if k <= 0 or demand <= 0:
        return 0
    return (k * demand + 19) // 20


def coefficients(problem: SolveInput) -> Coefficients | None:
    """Return the documented scale factors, or None when P1 would exceed 10^12."""
    weights = problem.weights
    reachable = {arc.village_id for arc in problem.arcs}
    w_max = 0
    f_max = 0
    for village in problem.villages:
        if village.urgency != "critical":
            w_max += weights[village.urgency] * village.demand
        if village.village_id in reachable:
            f_max += fairness_target(problem.fairness_k, village.demand)
    max_t = max((arc.travel_time_min for arc in problem.arcs), default=1)
    vehicles = sum(warehouse.vehicles for warehouse in problem.warehouses)
    t_max = max(1, max_t * vehicles)
    p3 = t_max + 1
    p2 = p3 * (f_max + 1)
    p1 = p2 * (w_max + 1)
    if p1 > COEFFICIENT_LIMIT:
        return None
    coeffs = Coefficients(w_max=w_max, f_max=f_max, t_max=t_max, p1=p1, p2=p2, p3=p3)
    if expression_upper_bound(problem, coeffs) > OBJECTIVE_LIMIT:
        return None
    return coeffs


def expression_upper_bound(problem: SolveInput, coeffs: Coefficients) -> int:
    """Largest value the weighted objective can take on this input."""
    critical = sum(village.demand for village in problem.villages if village.urgency == "critical")
    return coeffs.p1 * critical + coeffs.p2 * coeffs.w_max + coeffs.p3 * coeffs.f_max + coeffs.t_max


def scaled_objective(
    problem: SolveInput,
    coeffs: Coefficients,
    unmet: dict[str, int],
    shortfall: dict[str, int],
    travel: int,
) -> int:
    critical = 0
    weighted = 0
    for village in problem.villages:
        gap = unmet[village.village_id]
        if village.urgency == "critical":
            critical += gap
        else:
            weighted += problem.weights[village.urgency] * gap
    fairness = sum(shortfall.values())
    return coeffs.p1 * critical + coeffs.p2 * weighted + coeffs.p3 * fairness + travel


def priority_holds(coeffs: Coefficients) -> bool:
    """One critical kit, one weighted kit, and one fairness kit each beat the terms below them."""
    lower_than_critical = coeffs.p2 * coeffs.w_max + coeffs.p3 * coeffs.f_max + coeffs.t_max
    lower_than_weighted = coeffs.p3 * coeffs.f_max + coeffs.t_max
    return (
        coeffs.p1 > lower_than_critical
        and coeffs.p2 > lower_than_weighted
        and coeffs.p3 > coeffs.t_max
    )
