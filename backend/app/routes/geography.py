"""Villages, reports, demand, the verification queue, and the road graph."""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.auth import require_operator
from app.database.session import get_db
from app.schemas.responses import (
    ExtractedReportPage,
    RoadNetwork,
    VerificationQueue,
    VillageDemand,
    VillageDetail,
    VillagePage,
)
from app.services import reads
from app.services.contacts import verification_priority

router = APIRouter(prefix="/api/v1", dependencies=[Depends(require_operator)])

ContactStatus = Literal["verification_required", "report_received", "verified"]


@router.get("/villages", response_model=VillagePage)
def list_villages(
    db: Session = Depends(get_db),
    contact_status: ContactStatus | None = None,
    district: str | None = None,
    q: str | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> VillagePage:
    return reads.list_villages(db, limit, offset, contact_status, district, q)


@router.get("/villages/{village_id}", response_model=VillageDetail)
def get_village(village_id: UUID, db: Session = Depends(get_db)) -> VillageDetail:
    return reads.get_village(db, village_id)


@router.get("/villages/{village_id}/reports", response_model=ExtractedReportPage)
def village_reports(
    village_id: UUID,
    db: Session = Depends(get_db),
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> ExtractedReportPage:
    return reads.village_reports(db, village_id, limit, offset)


@router.get("/villages/{village_id}/demand", response_model=VillageDemand)
def village_demand(village_id: UUID, db: Session = Depends(get_db)) -> VillageDemand:
    return reads.village_demand(db, village_id)


@router.get("/verification-queue", response_model=VerificationQueue)
def verification_queue(
    db: Session = Depends(get_db),
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> VerificationQueue:
    return reads.verification_queue(db, limit, offset)


@router.get("/verification-priorities")
def verification_priorities(db: Session = Depends(get_db)) -> dict:
    return {"demand_implied": False, "data": verification_priority(db)}


@router.get("/road-network", response_model=RoadNetwork)
def road_network(db: Session = Depends(get_db)) -> RoadNetwork:
    return reads.road_network(db)
