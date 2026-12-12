"""Twilio webhook signature. The auth token is never logged or stored in a message."""

import base64
import hashlib
import hmac


def expected_signature(auth_token: str, url: str, params: dict[str, str]) -> str:
    signed = url + "".join(key + params[key] for key in sorted(params))
    digest = hmac.new(auth_token.encode("utf-8"), signed.encode("utf-8"), hashlib.sha1).digest()
    return base64.b64encode(digest).decode("ascii")


def signature_matches(auth_token: str, url: str, params: dict[str, str], provided: str | None) -> bool:
    if not auth_token or not provided:
        return False
    expected = expected_signature(auth_token, url, params)
    if len(expected) != len(provided):
        return False
    return hmac.compare_digest(expected, provided)
