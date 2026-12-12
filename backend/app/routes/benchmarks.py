"""Benchmark reads. The handlers do not compute a fresh score."""

from fastapi import APIRouter, Depends

from app.auth import require_operator
from app.services import benchmarks

router = APIRouter(prefix="/api/v1/benchmarks", dependencies=[Depends(require_operator)])


@router.get("")
def benchmark_index():
    return benchmarks.index()


@router.get("/results")
def benchmark_results():
    return benchmarks.results()


@router.get("/comparisons")
def benchmark_comparisons():
    return benchmarks.comparisons()


@router.get("/scenarios/{scenario_id}")
def benchmark_scenario(scenario_id: str):
    return benchmarks.scenario(scenario_id)
