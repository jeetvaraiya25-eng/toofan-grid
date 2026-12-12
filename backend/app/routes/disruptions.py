"""Operational and hypothetical disruptions."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.auth import require_operator
from app.database.session import get_db
from app.schemas.allocation import (
    DisruptionPage,
    DisruptionResponse,
    InventorySimulationRequest,
    RoadDisruptionRequest,
)
from app.services import changes

router = APIRouter(prefix="/api/v1/disruptions", dependencies=[Depends(require_operator)])


@router.post("/road-closures", response_model=DisruptionResponse, status_code=201)
def close_road(body: RoadDisruptionRequest, db: Session = Depends(get_db)) -> DisruptionResponse:
    return changes.close_road(db, body.mode, body.road_edge_id, body.actor_label, body.note)


@router.post("/road-reopens", response_model=DisruptionResponse, status_code=201)
def reopen_road(body: RoadDisruptionRequest, db: Session = Depends(get_db)) -> DisruptionResponse:
    return changes.reopen_road(db, body.mode, body.road_edge_id, body.actor_label, body.note)


@router.post("/inventory-simulations", response_model=DisruptionResponse, status_code=201)
def simulate_inventory(body: InventorySimulationRequest, db: Session = Depends(get_db)) -> DisruptionResponse:
    return changes.simulate_inventory(
        db, body.warehouse_id, body.resulting_inventory_kits, body.actor_label, body.note
    )


@router.get("", response_model=DisruptionPage)
def list_disruptions(
    db: Session = Depends(get_db),
    kind: Annotated[str | None, Query()] = None,
    mode: Annotated[str | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> DisruptionPage:
    return changes.list_disruptions(db, kind, mode, limit, offset)
