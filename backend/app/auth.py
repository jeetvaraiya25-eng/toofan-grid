"""Operator bearer check. The comparison does not branch on token length."""

import hashlib
import hmac
from typing import Annotated

from fastapi import Depends, Header

from app.config import Settings, get_settings
from app.errors import ApiError


def tokens_match(provided: str, expected: str) -> bool:
    if not expected:
        return False
    provided_digest = hashlib.sha256(provided.encode("utf-8")).digest()
    expected_digest = hashlib.sha256(expected.encode("utf-8")).digest()
    return hmac.compare_digest(provided_digest, expected_digest)


def require_operator(
    authorization: Annotated[str | None, Header()] = None,
    settings: Settings = Depends(get_settings),
) -> None:
    provided = ""
    if authorization:
        scheme, _, token = authorization.partition(" ")
        if scheme.lower() == "bearer":
            provided = token.strip()
    if not tokens_match(provided, settings.operator_api_token):
        raise ApiError(401, "unauthorized", "Operator token is missing or invalid.")
