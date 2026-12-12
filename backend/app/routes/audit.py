"""Audit history."""

from datetime import datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.auth import require_operator
from app.database.session import get_db
from app.schemas.allocation import AuditPage
from app.services import changes

router = APIRouter(prefix="/api/v1", dependencies=[Depends(require_operator)])


@router.get("/audit-events", response_model=AuditPage)
def list_audits(
    db: Session = Depends(get_db),
    event_type: Annotated[str | None, Query()] = None,
    allocation_run_id: Annotated[UUID | None, Query()] = None,
    occurred_from: Annotated[datetime | None, Query()] = None,
    occurred_to: Annotated[datetime | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> AuditPage:
    return changes.list_audits(db, event_type, allocation_run_id, occurred_from, occurred_to, limit, offset)
