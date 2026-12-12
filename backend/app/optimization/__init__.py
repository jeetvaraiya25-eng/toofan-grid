"""CP-SAT relief allocation. Quantities come from the solver, not from a language model."""

from app.optimization.solve import solve
from app.optimization.types import SolveInput, SolveResult

__all__ = ["SolveInput", "SolveResult", "solve"]
