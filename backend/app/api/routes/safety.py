import hashlib
import base64
import hmac
import logging
import os
from pathlib import Path
import re
from uuid import uuid4
from datetime import datetime, timezone

from cryptography.fernet import Fernet
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.api.routes.auth import get_current_user
from app.database.session import get_db
from app.models import ActivityRecord, EmergencyContact, IncidentEvidence, IncidentReport, SOSAlert, SOSContactSmsDelivery, User
from app.core.config import settings
from app.schemas import (
    EmergencyContactRequest,
    EmergencyContactResponse,
    IncidentReportRequest,
    IncidentReportResponse,
    SOSAlertRequest,
    SOSAlertResponse,
    SOSContactSmsDeliveryResponse,
    SOSSmsRetryResponse,
)
from app.services.sms_delivery import delivery_status, dispatch_sos_sms, normalize_indian_mobile

logger = logging.getLogger(__name__)
router = APIRouter()
INCIDENT_EVIDENCE_LIMIT = 50 * 1024 * 1024


@router.post("/sos/sms/twilio-status", include_in_schema=False)
async def twilio_sos_sms_status(request: Request, db: Session = Depends(get_db)) -> dict[str, bool]:
    """Accept Twilio delivery receipts only when signed for the configured callback URL."""
    callback_url = settings.sms_status_callback_url
    auth_token = settings.twilio_auth_token
    if settings.sms_provider.lower() != "twilio" or not callback_url or not auth_token:
        raise HTTPException(status_code=404, detail="SMS status callbacks are not configured.")
    form = await request.form()
    fields = {str(key): str(value) for key, value in form.items()}
    signature = request.headers.get("X-Twilio-Signature", "")
    signed_payload = callback_url + "".join(
        f"{key}{fields[key]}" for key in sorted(fields)
    )
    expected = base64.b64encode(
        hmac.new(auth_token.encode("utf-8"), signed_payload.encode("utf-8"), hashlib.sha1).digest()
    ).decode("ascii")
    if not signature or not hmac.compare_digest(signature, expected):
        raise HTTPException(status_code=403, detail="Invalid SMS provider signature.")

    message_sid = fields.get("MessageSid", "")
    provider_status = fields.get("MessageStatus", "").lower()
    phone = normalize_indian_mobile(fields.get("To", ""))
    if not message_sid or not phone or provider_status not in {"delivered", "undelivered", "failed"}:
        raise HTTPException(status_code=400, detail="Invalid SMS delivery receipt.")
    delivery = db.scalar(
        select(SOSContactSmsDelivery).where(
            SOSContactSmsDelivery.provider_message_id == message_sid,
            SOSContactSmsDelivery.phone == phone,
        )
    )
    if delivery is None:
        # Do not disclose whether a provider message ID or phone number exists.
        raise HTTPException(status_code=404, detail="SMS delivery record not found.")
    if delivery.status == "delivered" and provider_status != "delivered":
        return {"accepted": True}
    if provider_status == "delivered":
        delivery.status = "delivered"
        delivery.delivered_at = datetime.now(timezone.utc)
        delivery.error_code = None
    else:
        delivery.status = "failed"
        delivery.error_code = f"provider_{provider_status}"
    db.commit()
    return {"accepted": True}


def _database_unavailable(operation: str, error: SQLAlchemyError) -> HTTPException:
    logger.error(
        "%s failed.",
        operation,
        exc_info=(type(error), error, error.__traceback__),
    )
    return HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail=f"{operation} is temporarily unavailable.",
    )


def _sos_response(alert: SOSAlert, user: User, db: Session) -> SOSAlertResponse:
    deliveries = db.scalars(
        select(SOSContactSmsDelivery)
        .where(SOSContactSmsDelivery.sos_alert_id == alert.id)
        .order_by(SOSContactSmsDelivery.id)
    ).all()
    return SOSAlertResponse(
        accepted=True,
        alert_id=alert.id,
        status="recorded",
        message=(
            "The SOS alert was recorded. Contact SMS status reflects the configured "
            "provider result; delivery is confirmed only when the provider reports it. "
            "No emergency services were contacted by the backend."
        ),
        user_name=user.name,
        emergency_contact_count=len(alert.emergency_contacts_snapshot),
        created_at=alert.created_at,
        latitude=alert.latitude,
        longitude=alert.longitude,
        sms_status=delivery_status(deliveries, len(alert.emergency_contacts_snapshot)),
        sms_deliveries=[SOSContactSmsDeliveryResponse.model_validate(item) for item in deliveries],
    )


@router.post(
    "/sos/alerts",
    response_model=SOSAlertResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["safety"],
)
def create_sos_alert(
    payload: SOSAlertRequest,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> SOSAlertResponse:
    try:
        existing = db.scalar(
            select(SOSAlert).where(
                SOSAlert.user_id == user.id,
                SOSAlert.client_request_id == payload.client_request_id,
            )
        )
        if existing:
            response.status_code = status.HTTP_200_OK
            return _sos_response(existing, user, db)

        contacts = db.scalars(
            select(EmergencyContact)
            .where(EmergencyContact.user_id == user.id)
            .order_by(EmergencyContact.priority)
        ).all()
        alert = SOSAlert(
            user_id=user.id,
            client_request_id=payload.client_request_id,
            latitude=payload.latitude,
            longitude=payload.longitude,
            accuracy_meters=payload.accuracy_meters,
            emergency_contacts_snapshot=[
                {"name": contact.name, "phone": contact.phone}
                for contact in contacts
            ],
            status="recorded",
            created_at=datetime.now(timezone.utc),
        )
        db.add(alert)
        db.flush()
        db.add(ActivityRecord(user_id=user.id, activity_type="sos", description="SOS alert activated", related_record_id=alert.id, status="recorded", metadata_json={"activation_method": payload.activation_method, "location_available": alert.latitude is not None and alert.longitude is not None}))
        seen_phones: set[str] = set()
        alert.emergency_contacts_snapshot = []
        for contact in contacts:
            normalized_phone = normalize_indian_mobile(contact.phone)
            dedupe_key = normalized_phone or f"invalid:{contact.id}"
            if dedupe_key in seen_phones:
                continue
            seen_phones.add(dedupe_key)
            alert.emergency_contacts_snapshot.append(
                {"name": contact.name, "phone": (normalized_phone or contact.phone)[:16]}
            )
            db.add(SOSContactSmsDelivery(
                sos_alert_id=alert.id,
                contact_id=contact.id,
                contact_name=contact.name[:100] or "Emergency contact",
                phone=(normalized_phone or contact.phone)[:16],
                status="pending" if normalized_phone else "invalid_number",
                error_code=None if normalized_phone else "invalid_indian_mobile",
                attempts=0,
            ))
        db.commit()
        db.refresh(alert)
        # Keep the durable SOS record before using the existing provider dispatcher.
        dispatch_sos_sms(db, alert)
        return _sos_response(alert, user, db)
    except IntegrityError:
        db.rollback()
        existing = db.scalar(
            select(SOSAlert).where(
                SOSAlert.user_id == user.id,
                SOSAlert.client_request_id == payload.client_request_id,
            )
        )
        if existing:
            response.status_code = status.HTTP_200_OK
            return _sos_response(existing, user, db)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The SOS request could not be recorded. Please retry.",
        ) from None
    except SQLAlchemyError as exc:
        db.rollback()
        raise _database_unavailable("SOS recording", exc) from exc


def _get_owned_sos_alert(alert_id: int, user: User, db: Session) -> SOSAlert:
    alert = db.scalar(
        select(SOSAlert).where(SOSAlert.id == alert_id, SOSAlert.user_id == user.id)
    )
    if alert is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="SOS alert not found.")
    return alert


@router.post("/sos/alerts/{alert_id}/resolve", tags=["safety"])
def resolve_sos_alert(
    alert_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, int | str]:
    alert = _get_owned_sos_alert(alert_id, user, db)
    if alert.status != "resolved":
        alert.status = "resolved"
        db.add(ActivityRecord(
            user_id=user.id,
            activity_type="sos",
            description="SOS alert marked resolved",
            related_record_id=alert.id,
            status="resolved",
        ))
        db.commit()
    return {"alert_id": alert.id, "status": "resolved"}


@router.get("/sos/alerts/{alert_id}/sms", response_model=SOSSmsRetryResponse, tags=["safety"])
def get_sos_sms_status(
    alert_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> SOSSmsRetryResponse:
    alert = _get_owned_sos_alert(alert_id, user, db)
    deliveries = db.scalars(
        select(SOSContactSmsDelivery)
        .where(SOSContactSmsDelivery.sos_alert_id == alert.id)
        .order_by(SOSContactSmsDelivery.id)
    ).all()
    return SOSSmsRetryResponse(
        alert_id=alert.id,
        sms_status=delivery_status(deliveries, len(alert.emergency_contacts_snapshot)),
        sms_deliveries=[SOSContactSmsDeliveryResponse.model_validate(item) for item in deliveries],
    )


@router.post(
    "/sos/alerts/{alert_id}/sms/retry",
    response_model=SOSSmsRetryResponse,
    tags=["safety"],
)
def retry_sos_sms(
    alert_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> SOSSmsRetryResponse:
    alert = _get_owned_sos_alert(alert_id, user, db)
    dispatch_sos_sms(db, alert, retry_failed=True)
    deliveries = db.scalars(
        select(SOSContactSmsDelivery)
        .where(SOSContactSmsDelivery.sos_alert_id == alert.id)
        .order_by(SOSContactSmsDelivery.id)
    ).all()
    return SOSSmsRetryResponse(
        alert_id=alert.id,
        sms_status=delivery_status(deliveries, len(alert.emergency_contacts_snapshot)),
        sms_deliveries=[SOSContactSmsDeliveryResponse.model_validate(item) for item in deliveries],
    )


@router.post(
    "/incidents",
    response_model=IncidentReportResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["safety"],
)
def create_incident_report(
    payload: IncidentReportRequest,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> IncidentReportResponse:
    if payload.client_request_id:
        try:
            existing = db.scalar(
                select(IncidentReport).where(
                    IncidentReport.user_id == user.id,
                    IncidentReport.client_request_id == payload.client_request_id,
                )
            )
        except SQLAlchemyError as exc:
            raise _database_unavailable("Incident retry lookup", exc) from exc
        if existing:
            response.status_code = status.HTTP_200_OK
            return IncidentReportResponse(
                id=existing.id, incident_type=existing.incident_type,
                occurred_at=existing.occurred_at, status="recorded",
                message="Your incident report was already recorded.",
            )
    report = IncidentReport(
        user_id=user.id,
        client_request_id=payload.client_request_id,
        incident_type=payload.incident_type,
        description=payload.description,
        occurred_at=payload.occurred_at,
        latitude=payload.latitude,
        longitude=payload.longitude,
        status="recorded",
        created_at=datetime.now(timezone.utc),
    )
    try:
        db.add(report)
        db.flush()
        db.add(ActivityRecord(user_id=user.id, activity_type="incident", description=f"Incident report submitted: {report.incident_type}", related_record_id=report.id, status=report.status))
        db.commit()
        db.refresh(report)
    except IntegrityError:
        db.rollback()
        if payload.client_request_id:
            existing = db.scalar(
                select(IncidentReport).where(
                    IncidentReport.user_id == user.id,
                    IncidentReport.client_request_id == payload.client_request_id,
                )
            )
            if existing:
                response.status_code = status.HTTP_200_OK
                return IncidentReportResponse(
                    id=existing.id, incident_type=existing.incident_type,
                    occurred_at=existing.occurred_at, status="recorded",
                    message="Your incident report was already recorded.",
                )
        raise HTTPException(status_code=409, detail="The incident report could not be recorded more than once.") from None
    except SQLAlchemyError as exc:
        db.rollback()
        raise _database_unavailable("Incident reporting", exc) from exc

    return IncidentReportResponse(
        id=report.id,
        incident_type=report.incident_type,
        occurred_at=report.occurred_at,
        status="recorded",
        message="Your incident report was saved to SafeSteps.",
    )


@router.post("/incidents/{incident_id}/evidence", status_code=status.HTTP_201_CREATED, tags=["safety"])
def upload_incident_evidence(
    incident_id: int,
    request: Request,
    file: UploadFile = File(...),
    captured_at: datetime = Form(...),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    incident = db.get(IncidentReport, incident_id)
    if incident is None or incident.user_id != user.id:
        raise HTTPException(status_code=404, detail="Incident report not found.")
    endpoint_path = f"/incidents/{incident_id}/evidence"
    if settings.environment.lower() == "production" and request.url.scheme != "https":
        raise HTTPException(status_code=400, detail="Evidence uploads require HTTPS.")
    media_signatures = {
        "image/jpeg": lambda data: data.startswith(b"\xff\xd8\xff"),
        "image/png": lambda data: data.startswith(b"\x89PNG\r\n\x1a\n"),
        "video/mp4": lambda data: len(data) >= 12 and data[4:8] == b"ftyp",
        "video/quicktime": lambda data: len(data) >= 12 and data[4:8] == b"ftyp",
    }
    if file.content_type not in media_signatures:
        raise HTTPException(status_code=415, detail="Only JPEG, PNG, MP4, or MOV evidence is accepted.")
    key = settings.evidence_encryption_key
    if not key:
        raise HTTPException(status_code=503, detail="Evidence encryption is not configured.")
    try:
        cipher = Fernet(key.encode("ascii"))
    except (ValueError, TypeError, UnicodeEncodeError) as exc:
        raise HTTPException(status_code=503, detail="Evidence encryption is misconfigured.") from exc
    if file.size is not None and file.size > INCIDENT_EVIDENCE_LIMIT:
        raise HTTPException(status_code=413, detail="Evidence files must be smaller than 50 MB.")
    content = file.file.read(INCIDENT_EVIDENCE_LIMIT + 1)
    if not content:
        raise HTTPException(status_code=400, detail="The evidence file is empty.")
    if len(content) > INCIDENT_EVIDENCE_LIMIT:
        raise HTTPException(status_code=413, detail="Evidence files must be smaller than 50 MB.")
    if not media_signatures[file.content_type](content):
        raise HTTPException(status_code=415, detail="The uploaded file content does not match its declared media type.")
    digest = hashlib.sha256(content).hexdigest()
    try:
        existing = db.scalar(
            select(IncidentEvidence).where(
                IncidentEvidence.incident_id == incident_id,
                IncidentEvidence.sha256 == digest,
            )
        )
    except SQLAlchemyError as exc:
        raise _database_unavailable("Incident evidence retry lookup", exc) from exc
    if existing:
        if existing.status == "stored":
            existing_path = Path(settings.evidence_storage_dir).resolve() / f"incident-{existing.storage_key}.enc"
            if not existing_path.is_file():
                raise HTTPException(status_code=503, detail="Evidence metadata exists, but its encrypted file is unavailable.")
            return {"id": existing.id, "incident_id": incident_id, "status": "stored", "media_type": existing.media_type, "original_filename": existing.original_filename, "size_bytes": existing.size_bytes, "captured_at": existing.captured_at, "uploaded_at": existing.uploaded_at}
        raise HTTPException(status_code=409, detail="This incident evidence has already been deleted.")
    storage_dir = Path(settings.evidence_storage_dir).resolve()
    storage_key = str(uuid4())
    temporary_path = storage_dir / f".incident-{storage_key}.upload"
    final_path = storage_dir / f"incident-{storage_key}.enc"
    try:
        storage_dir.mkdir(parents=True, exist_ok=True)
        if os.name != "nt":
            os.chmod(storage_dir, 0o700)
        if temporary_path.parent != storage_dir or final_path.parent != storage_dir:
            raise HTTPException(status_code=500, detail="Evidence storage path is invalid.")
        encrypted = cipher.encrypt(content)
        with temporary_path.open("xb") as output:
            output.write(encrypted)
        if os.name != "nt":
            os.chmod(temporary_path, 0o600)
        os.replace(temporary_path, final_path)
        safe_filename = re.split(r"[\\/]", file.filename or "evidence")[-1]
        safe_filename = re.sub(r"[^A-Za-z0-9._-]", "_", safe_filename)[:255] or "evidence"
        evidence = IncidentEvidence(
            incident_id=incident_id, uploader_user_id=user.id, storage_key=storage_key,
            media_type=file.content_type, original_filename=safe_filename,
            size_bytes=len(content), sha256=digest, captured_at=captured_at,
            status="stored", uploaded_at=datetime.now(timezone.utc),
        )
        db.add(evidence)
        db.flush()
        evidence_response = {"id": evidence.id, "incident_id": incident_id, "status": "stored", "media_type": evidence.media_type, "original_filename": evidence.original_filename, "size_bytes": evidence.size_bytes, "captured_at": evidence.captured_at, "uploaded_at": evidence.uploaded_at}
        db.commit()
    except IntegrityError:
        db.rollback()
        temporary_path.unlink(missing_ok=True)
        final_path.unlink(missing_ok=True)
        existing = db.scalar(select(IncidentEvidence).where(IncidentEvidence.incident_id == incident_id, IncidentEvidence.sha256 == digest))
        if existing and existing.status == "stored":
            return {"id": existing.id, "incident_id": incident_id, "status": "stored", "media_type": existing.media_type, "original_filename": existing.original_filename, "size_bytes": existing.size_bytes, "captured_at": existing.captured_at, "uploaded_at": existing.uploaded_at}
        raise HTTPException(status_code=409, detail="This incident evidence could not be saved more than once.") from None
    except HTTPException:
        db.rollback()
        temporary_path.unlink(missing_ok=True)
        final_path.unlink(missing_ok=True)
        raise
    except (OSError, SQLAlchemyError) as exc:
        db.rollback()
        temporary_path.unlink(missing_ok=True)
        final_path.unlink(missing_ok=True)
        logger.error("Incident evidence persistence failed endpoint=%s exception_type=%s", endpoint_path, type(exc).__name__)
        raise _database_unavailable("Incident evidence storage", exc) from exc
    finally:
        file.file.close()
    logger.info("Incident evidence stored incident_id=%s evidence_id=%s size_bytes=%s", incident_id, evidence_response["id"], len(content))
    return evidence_response


@router.get(
    "/emergency-contacts",
    response_model=list[EmergencyContactResponse],
    tags=["safety"],
)
def list_emergency_contacts(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[EmergencyContactResponse]:
    try:
        contacts = db.scalars(
            select(EmergencyContact)
            .where(EmergencyContact.user_id == user.id)
            .order_by(EmergencyContact.priority)
        ).all()
    except SQLAlchemyError as exc:
        raise _database_unavailable("Emergency contacts", exc) from exc
    return [EmergencyContactResponse.model_validate(contact) for contact in contacts]


@router.post(
    "/emergency-contacts",
    response_model=EmergencyContactResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["safety"],
)
def create_emergency_contact(
    payload: EmergencyContactRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> EmergencyContactResponse:
    try:
        existing = db.scalars(
            select(EmergencyContact).where(EmergencyContact.user_id == user.id)
        ).all()
        if len(existing) >= 3:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="You can save up to three emergency contacts.",
            )
        if any(contact.phone == payload.phone for contact in existing):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="That phone number is already an emergency contact.",
            )

        used_priorities = {contact.priority for contact in existing}
        priority = next(value for value in range(1, 4) if value not in used_priorities)
        contact = EmergencyContact(
            user_id=user.id,
            name=payload.name,
            phone=payload.phone,
            priority=priority,
        )
        db.add(contact)
        db.flush()
        db.add(ActivityRecord(user_id=user.id, activity_type="emergency_contact", description="Emergency contact added", related_record_id=contact.id, status="added"))
        db.commit()
        db.refresh(contact)
    except HTTPException:
        db.rollback()
        raise
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The contact conflicts with another saved contact. Refresh and try again.",
        ) from None
    except SQLAlchemyError as exc:
        db.rollback()
        raise _database_unavailable("Emergency contacts", exc) from exc
    return EmergencyContactResponse.model_validate(contact)


@router.put(
    "/emergency-contacts/{contact_id}",
    response_model=EmergencyContactResponse,
    tags=["safety"],
)
def update_emergency_contact(
    contact_id: int,
    payload: EmergencyContactRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> EmergencyContactResponse:
    try:
        contact = db.scalar(
            select(EmergencyContact).where(
                EmergencyContact.id == contact_id,
                EmergencyContact.user_id == user.id,
            )
        )
        if contact is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Emergency contact not found.",
            )
        duplicate = db.scalar(
            select(EmergencyContact).where(
                EmergencyContact.user_id == user.id,
                EmergencyContact.phone == payload.phone,
                EmergencyContact.id != contact_id,
            )
        )
        if duplicate:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="That phone number is already an emergency contact.",
            )
        contact.name = payload.name
        contact.phone = payload.phone
        db.add(ActivityRecord(user_id=user.id, activity_type="emergency_contact", description="Emergency contact updated", related_record_id=contact.id, status="updated"))
        db.commit()
        db.refresh(contact)
    except HTTPException:
        db.rollback()
        raise
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The contact conflicts with another saved contact. Refresh and try again.",
        ) from None
    except SQLAlchemyError as exc:
        db.rollback()
        raise _database_unavailable("Emergency contacts", exc) from exc
    return EmergencyContactResponse.model_validate(contact)


@router.delete(
    "/emergency-contacts/{contact_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["safety"],
)
def delete_emergency_contact(
    contact_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    try:
        contact = db.scalar(
            select(EmergencyContact).where(
                EmergencyContact.id == contact_id,
                EmergencyContact.user_id == user.id,
            )
        )
        if contact is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Emergency contact not found.",
            )
        db.add(ActivityRecord(user_id=user.id, activity_type="emergency_contact", description="Emergency contact deleted", related_record_id=contact.id, status="deleted"))
        db.delete(contact)
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    except SQLAlchemyError as exc:
        db.rollback()
        raise _database_unavailable("Emergency contacts", exc) from exc

