"""Operator dashboard reads for the active event."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.auth import require_operator
from app.database.session import get_db
from app.schemas.responses import (
    AuditPage,
    DashboardResources,
    DashboardSummary,
    DisasterEventEnvelope,
    VillageStatistics,
)
from app.services import reads

router = APIRouter(prefix="/api/v1", dependencies=[Depends(require_operator)])


@router.get("/dashboard/summary", response_model=DashboardSummary)
def summary(db: Session = Depends(get_db)) -> DashboardSummary:
    return reads.dashboard_summary(db)


@router.get("/disaster-events/active", response_model=DisasterEventEnvelope)
def active_event(db: Session = Depends(get_db)) -> DisasterEventEnvelope:
    return reads.active_disaster(db)


@router.get("/dashboard/village-statistics", response_model=VillageStatistics)
def village_statistics(db: Session = Depends(get_db)) -> VillageStatistics:
    return reads.village_statistics(db)


@router.get("/dashboard/resources", response_model=DashboardResources)
def resources(db: Session = Depends(get_db)) -> DashboardResources:
    return reads.dashboard_resources(db)


@router.get("/dashboard/activity", response_model=AuditPage)
def activity(
    db: Session = Depends(get_db),
    limit: Annotated[int, Query(ge=1, le=200)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> AuditPage:
    return reads.dashboard_activity(db, limit, offset)
