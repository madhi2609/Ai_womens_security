"""SOS SMS dispatch with fail-closed development and persisted per-contact state."""

import base64
import json
import logging
import re
from datetime import datetime, timezone
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models import SOSAlert, SOSContactSmsDelivery


logger = logging.getLogger(__name__)
_INDIAN_MOBILE = re.compile(r"^(?:\+91)?([6-9]\d{9})$")


def normalize_indian_mobile(value: str) -> str | None:
    cleaned = re.sub(r"[\s()-]", "", str(value or ""))
    match = _INDIAN_MOBILE.fullmatch(cleaned)
    return f"+91{match.group(1)}" if match else None


def build_sos_message(alert: SOSAlert) -> str:
    timestamp = alert.created_at
    if timestamp.tzinfo is None:
        timestamp = timestamp.replace(tzinfo=timezone.utc)
    lines = [
        "SafeSteps SOS: I need help.",
        f"Alert ID: {alert.id}",
        f"Time (UTC): {timestamp.astimezone(timezone.utc).isoformat(timespec='seconds')}",
        "Status: Emergency assistance requested.",
    ]
    if alert.latitude is not None and alert.longitude is not None:
        lines.append(
            f"Location: https://maps.google.com/?q={alert.latitude},{alert.longitude}"
        )
    else:
        lines.append("Location: unavailable")
    return "\n".join(lines)


def send_sms(phone: str, body: str, idempotency_key: str) -> tuple[str, str | None]:
    """Return (status, provider message ID); never sends from development mode."""
    if settings.sms_provider.lower() == "mock" and settings.development_mode:
        logger.info("SOS SMS simulated idempotency_key=%s", idempotency_key)
        return "simulated", None
    if not settings.may_send_sms_to(phone):
        raise RuntimeError("sms_not_configured")

    account_sid = settings.twilio_account_sid
    auth_token = settings.twilio_auth_token
    from_number = settings.twilio_from_number
    url = f"https://api.twilio.com/2010-04-01/Accounts/{account_sid}/Messages.json"
    credentials = base64.b64encode(f"{account_sid}:{auth_token}".encode()).decode("ascii")
    form_fields = {"To": phone, "From": from_number, "Body": body}
    if settings.sms_status_callback_url:
        form_fields["StatusCallback"] = settings.sms_status_callback_url
    request = Request(
        url,
        data=urlencode(form_fields).encode("utf-8"),
        headers={
            "Authorization": f"Basic {credentials}",
            "Content-Type": "application/x-www-form-urlencoded",
            "Idempotency-Key": idempotency_key,
        },
        method="POST",
    )
    try:
        with urlopen(request, timeout=12) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except HTTPError as exc:
        # Do not expose provider response content, which may contain phone numbers.
        raise RuntimeError(f"provider_http_{exc.code}") from None
    except (TimeoutError, URLError) as exc:
        if isinstance(exc, URLError) and isinstance(exc.reason, TimeoutError):
            raise RuntimeError("provider_timeout") from None
        raise RuntimeError("provider_unreachable") from None
    provider_status = payload.get("status")
    if not payload.get("sid") or provider_status not in {"accepted", "queued", "sending", "sent", "delivered"}:
        raise RuntimeError("provider_rejected")
    return ("delivered" if provider_status == "delivered" else "accepted", payload["sid"])


def delivery_status(deliveries: list[SOSContactSmsDelivery], contact_count: int) -> str:
    if contact_count == 0:
        return "no_contacts"
    statuses = [delivery.status for delivery in deliveries]
    if any(value in {"pending", "sending"} for value in statuses):
        return "sending"
    if statuses and all(value == "simulated" for value in statuses):
        return "simulated"
    if statuses and all(value == "blocked_development" for value in statuses):
        return "blocked_development"
    if statuses and all(value == "not_configured" for value in statuses):
        return "not_configured"
    if statuses and all(value == "delivered" for value in statuses):
        return "delivered"
    accepted = sum(value in {"accepted", "delivered", "simulated"} for value in statuses)
    failed = len(statuses) - accepted
    if accepted and failed:
        return "partially_accepted"
    if accepted:
        return "accepted"
    return "failed"


def dispatch_sos_sms(db: Session, alert: SOSAlert, *, retry_failed: bool = False) -> None:
    deliveries = db.scalars(
        select(SOSContactSmsDelivery)
        .where(SOSContactSmsDelivery.sos_alert_id == alert.id)
        .order_by(SOSContactSmsDelivery.id)
        .with_for_update(skip_locked=True)
    ).all()
    if not deliveries:
        return

    is_development = settings.environment.lower() != "production" or settings.development_mode
    if settings.sms_provider.lower() == "mock" and settings.development_mode:
        dispatchable = [item for item in deliveries if item.status == "pending" or (retry_failed and item.status == "failed")]
    else:
        dispatchable = [item for item in deliveries if item.status == "pending" or (retry_failed and item.status == "failed")]

    body = build_sos_message(alert)
    for item in dispatchable:
        normalized = normalize_indian_mobile(item.phone)
        if normalized is None:
            item.status = "invalid_number"
            item.error_code = "invalid_indian_mobile"
            db.commit()
            continue

        if settings.sms_provider.lower() != "mock" and not settings.may_send_sms_to(normalized):
            item.status = "blocked_development" if is_development else "not_configured"
            item.error_code = "development_test_allowlist" if is_development else "sms_not_configured"
            db.commit()
            continue

        item.phone = normalized
        item.status = "sending"
        item.error_code = None
        item.attempts += 1
        item.last_attempt_at = datetime.now(timezone.utc)
        db.commit()

        try:
            result, provider_id = send_sms(
                normalized,
                body,
                f"sos-{alert.id}-contact-{item.id}",
            )
            item.status = result
            item.provider_message_id = provider_id
            item.accepted_at = datetime.now(timezone.utc)
            item.error_code = None
        except RuntimeError as exc:
            code = str(exc)
            if code == "sms_not_configured":
                item.status = "not_configured"
                item.error_code = code
            else:
                item.status = "failed"
                item.error_code = code[:80]
                logger.warning(
                    "SOS SMS failed alert_id=%s delivery_id=%s error_code=%s",
                    alert.id,
                    item.id,
                    item.error_code,
                )
        except Exception as exc:  # Provider adapters must fail closed per recipient.
            item.status = "failed"
            item.error_code = "provider_error"
            logger.warning(
                "SOS SMS failed alert_id=%s delivery_id=%s exception_type=%s",
                alert.id,
                item.id,
                type(exc).__name__,
            )
        db.commit()
