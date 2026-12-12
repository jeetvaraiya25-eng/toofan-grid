"""Serialize writers for the one active disaster event.

PostgreSQL locks the event row. SQLite takes a reserved lock for the transaction
through the engine begin hook. This is one lock per event, not a row lock on
every village. A second API process has its own SQLite file lock or its own
PostgreSQL sessions. The PostgreSQL row lock is what coordinates those sessions.
"""

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database.models import DisasterEvent
from app.errors import ApiError


def lock_active_event(db: Session) -> DisasterEvent:
    stmt = select(DisasterEvent).where(DisasterEvent.status == "active").limit(1)
    stmt = stmt.with_for_update()
    event = db.scalar(stmt)
    if event is None:
        raise ApiError(409, "no_active_event", "No disaster event is active.")
    return event
