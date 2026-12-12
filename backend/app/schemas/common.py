"""Shared response helpers."""

from datetime import datetime, timezone
from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, ConfigDict, PlainSerializer


def _zulu(value: datetime | None) -> str | None:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


UtcDateTime = Annotated[datetime, PlainSerializer(_zulu, return_type=str, when_used="json")]
ApiUuid = Annotated[UUID, PlainSerializer(lambda value: str(value), return_type=str, when_used="json")]


class APIModel(BaseModel):
    model_config = ConfigDict(extra="forbid")
