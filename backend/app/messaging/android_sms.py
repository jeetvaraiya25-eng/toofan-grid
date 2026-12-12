"""SMS Gateway for Android webhook checks.

The gateway signs the raw body. Phone numbers in the payload are discarded
and are not logged. A valid signature is not proof that a carrier delivered
the SMS. The sender still needs cellular connectivity.
"""

import hashlib
import hmac
from datetime import datetime


class WebhookRejected(Exception):
    def __init__(self, status_code: int, code: str, message: str):
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


def signature_matches(secret: str, raw_body: bytes, timestamp: str, signature: str | None) -> bool:
    if not secret or not timestamp or not signature:
        return False
    digest = hmac.new(secret.encode("utf-8"), raw_body + timestamp.encode("utf-8"), hashlib.sha256).hexdigest()
    presented = signature.strip().lower()
    if len(presented) != len(digest):
        return False
    return hmac.compare_digest(digest, presented)


def timestamp_is_fresh(timestamp: str, now_seconds: float, max_skew_seconds: int) -> bool:
    if not timestamp.isdigit() or not 1 <= len(timestamp) <= 12:
        return False
    return abs(int(timestamp) - int(now_seconds)) <= max_skew_seconds


def _text(value: object, limit: int) -> str:
    if not isinstance(value, str):
        return ""
    return value.strip()[:limit]


def parse_webhook(body: object, allowed_device_id: str) -> dict:
    """Return an ingest record, or an ignore marker. Reject a malformed sms:received."""
    if not isinstance(body, dict):
        raise WebhookRejected(422, "validation_error", "The webhook body must be a JSON object.")
    event = body.get("event")
    if event != "sms:received":
        return {"action": "ignore"}
    payload = body.get("payload")
    if not isinstance(payload, dict):
        raise WebhookRejected(422, "validation_error", "sms:received requires a payload object.")
    envelope = _text(body.get("id"), 200)
    device_id = _text(body.get("deviceId"), 200)
    message_id = _text(payload.get("messageId"), 200)
    text = payload.get("message")
    received_raw = payload.get("receivedAt")
    if not envelope or not device_id or not message_id:
        raise WebhookRejected(422, "validation_error", "deviceId, id, and messageId are required.")
    if not isinstance(text, str) or not text.strip() or len(text) > 1000:
        raise WebhookRejected(422, "validation_error", "message must be from 1 to 1000 characters.")
    if not isinstance(received_raw, str) or not received_raw.strip():
        raise WebhookRejected(422, "validation_error", "receivedAt is required.")
    try:
        received_at = datetime.fromisoformat(received_raw.strip())
    except ValueError as exc:
        raise WebhookRejected(422, "validation_error", "receivedAt is not a valid timestamp.") from exc
    if received_at.tzinfo is None:
        raise WebhookRejected(422, "validation_error", "receivedAt must include a timezone.")
    if allowed_device_id and device_id != allowed_device_id:
        raise WebhookRejected(401, "unauthorized", "The webhook device is not the configured gateway.")
    idempotency = f"{device_id}:{message_id}:{envelope}"
    if len(idempotency) > 200:
        idempotency = hashlib.sha256(idempotency.encode("utf-8")).hexdigest()
    return {
        "action": "ingest",
        "idempotency_key": idempotency,
        "text": text,
        "received_at": received_at,
        "provider_message_ref": envelope,
    }
