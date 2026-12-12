"""Allocation parameters, runs, revisions, comparisons, and approval."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.auth import require_operator
from app.database.session import get_db
from app.schemas.allocation import (
    AllocationComparison,
    AllocationParameterInfo,
    AllocationRunPage,
    AllocationRunResponse,
    ApprovalRequest,
    CreateAllocationRequest,
    RevisionRequest,
)
from app.services import insight, planning

router = APIRouter(prefix="/api/v1", dependencies=[Depends(require_operator)])


@router.get("/allocation-parameters", response_model=AllocationParameterInfo)
def allocation_parameters() -> AllocationParameterInfo:
    return planning.parameter_info()


@router.get("/allocation-runs", response_model=AllocationRunPage)
def list_runs(
    db: Session = Depends(get_db),
    approval_status: Annotated[str | None, Query()] = None,
    kind: Annotated[str | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> AllocationRunPage:
    return planning.list_runs(db, approval_status, kind, limit, offset)


@router.post("/allocation-runs", response_model=AllocationRunResponse, status_code=201)
def create_run(body: CreateAllocationRequest, db: Session = Depends(get_db)) -> AllocationRunResponse:
    return planning.create_original(
        db,
        body.disaster_event_id,
        body.fairness_target_ratio,
        planning.weight_map(body.urgency_weights),
        body.actor_label,
    )


@router.get("/allocation-runs/{run_id}", response_model=AllocationRunResponse)
def get_run(run_id: UUID, db: Session = Depends(get_db)) -> AllocationRunResponse:
    return planning.get_run(db, run_id)


@router.post("/allocation-runs/{run_id}/revisions", response_model=AllocationRunResponse, status_code=201)
def revise_run(run_id: UUID, body: RevisionRequest, db: Session = Depends(get_db)) -> AllocationRunResponse:
    return planning.create_revision(
        db,
        run_id,
        body.disruption_ids,
        body.fairness_target_ratio,
        None if body.urgency_weights is None else body.urgency_weights.model_dump(),
        body.actor_label,
    )


@router.post("/allocation-runs/{run_id}/approval", response_model=AllocationRunResponse)
def decide_run(run_id: UUID, body: ApprovalRequest, db: Session = Depends(get_db)) -> AllocationRunResponse:
    return planning.decide_run(db, run_id, body.decision, body.actor_label)


@router.get("/allocation-runs/{run_id}/explanation")
def allocation_explanation(run_id: UUID, db: Session = Depends(get_db)) -> dict:
    return insight.explain_run(db, run_id)


@router.get("/allocation-runs/{run_id}/bottlenecks")
def allocation_bottlenecks(run_id: UUID, db: Session = Depends(get_db)) -> dict:
    return insight.bottlenecks(db, run_id)


@router.post("/allocation-runs/{run_id}/counterfactuals")
def allocation_counterfactuals(run_id: UUID, db: Session = Depends(get_db)) -> dict:
    return insight.counterfactuals(db, run_id)


@router.get("/allocation-runs/{run_id}/certificate")
def allocation_certificate(run_id: UUID, db: Session = Depends(get_db)) -> dict:
    return insight.certificate(db, run_id)


@router.get("/allocation-comparisons", response_model=AllocationComparison)
def compare_runs(
    baseline_run_id: Annotated[UUID, Query()],
    revised_run_id: Annotated[UUID, Query()],
    db: Session = Depends(get_db),
) -> AllocationComparison:
    return planning.compare_runs(db, baseline_run_id, revised_run_id)
