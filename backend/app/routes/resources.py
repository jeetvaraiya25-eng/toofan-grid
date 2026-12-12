"""Warehouses and verified kit demand."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.auth import require_operator
from app.database.session import get_db
from app.schemas.allocation import FleetPatch, InventoryPatch
from app.schemas.responses import VerifiedDemand, WarehousePage, WarehouseResponse
from app.services import changes, reads

router = APIRouter(prefix="/api/v1", dependencies=[Depends(require_operator)])


@router.get("/warehouses", response_model=WarehousePage)
def list_warehouses(
    db: Session = Depends(get_db),
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> WarehousePage:
    return reads.list_warehouses(db, limit, offset)


@router.get("/warehouses/{warehouse_id}", response_model=WarehouseResponse)
def get_warehouse(warehouse_id: UUID, db: Session = Depends(get_db)) -> WarehouseResponse:
    return reads.get_warehouse(db, warehouse_id)


@router.patch("/warehouses/{warehouse_id}/inventory", response_model=WarehouseResponse)
def patch_inventory(
    warehouse_id: UUID, body: InventoryPatch, db: Session = Depends(get_db)
) -> WarehouseResponse:
    return changes.set_inventory(db, warehouse_id, body.inventory_kits, body.actor_label)


@router.patch("/warehouses/{warehouse_id}/fleet", response_model=WarehouseResponse)
def patch_fleet(warehouse_id: UUID, body: FleetPatch, db: Session = Depends(get_db)) -> WarehouseResponse:
    return changes.set_fleet(
        db, warehouse_id, body.vehicle_count, body.vehicle_capacity_kits, body.actor_label
    )


@router.get("/demand/verified", response_model=VerifiedDemand)
def verified_demand(db: Session = Depends(get_db)) -> VerifiedDemand:
    return reads.verified_demand(db)
