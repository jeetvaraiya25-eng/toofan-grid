"""Liveness, readiness, public overview, and integration status."""

from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from app.auth import require_operator
from app.config import Settings, get_settings
from app.database.session import database_ready, get_db
from app.schemas.responses import HealthResponse, IntegrationList, PublicOverview, ReadyChecks, ReadyResponse
from app.services import reads

router = APIRouter()


@router.get("/health", response_model=HealthResponse)
def health() -> HealthResponse:
    return HealthResponse(status="ok")


@router.get("/ready", response_model=ReadyResponse, responses={503: {"model": ReadyResponse}})
def ready(response: Response) -> ReadyResponse:
    if database_ready():
        return ReadyResponse(status="ready", checks=ReadyChecks(database="ok"))
    response.status_code = 503
    return ReadyResponse(status="not_ready", checks=ReadyChecks(database="unavailable"))


@router.get("/api/v1/public/overview", response_model=PublicOverview)
def public_overview(db: Session = Depends(get_db)) -> PublicOverview:
    return reads.public_overview(db)


@router.get("/api/v1/integrations", response_model=IntegrationList, dependencies=[Depends(require_operator)])
def integrations(db: Session = Depends(get_db), settings: Settings = Depends(get_settings)) -> IntegrationList:
    return reads.integrations(db, settings)
