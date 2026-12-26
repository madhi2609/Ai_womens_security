import hashlib
import logging
import os
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from cryptography.fernet import Fernet, InvalidToken
from fastapi import (
    APIRouter,
    Depends,
    File,
    HTTPException,
    Query,
    Request,
    UploadFile,
    status,
)
from fastapi.responses import StreamingResponse
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.api.routes.auth import get_current_user
from app.core.config import settings
from app.core.security import create_access_token, verify_password
from app.database.session import get_db
from app.models import IncidentEvidence, IncidentEvidenceAudit, IncidentReport, OfficerAccess, OfficerEvidenceAudit, SOSAlert, SOSEvidence, User
from app.schemas import (
    OfficerEvidenceDeleteResponse,
    OfficerEvidenceListResponse,
    OfficerEvidenceRecord,
    OfficerLoginRequest,
    OfficerPortalResponse,
    SOSEvidenceResponse,
    TokenResponse,
    UserResponse,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/officer", tags=["officer"])
MAX_EVIDENCE_BYTES = 50 * 1024 * 1024
UPLOAD_CHUNK_BYTES = 1024 * 1024


def _database_unavailable(operation: str, error: SQLAlchemyError) -> HTTPException:
    logger.error("%s failed; exception_type=%s.", operation, type(error).__name__)
    return HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail=f"{operation} is temporarily unavailable.",
    )


def get_current_officer(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> User:
    try:
        access = db.scalar(
            select(OfficerAccess).where(
                OfficerAccess.user_id == user.id,
                OfficerAccess.is_active.is_(True),
            )
        )
    except SQLAlchemyError as exc:
        raise _database_unavailable("Officer authorization", exc) from exc
    if access is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Officer access has not been granted to this account.",
        )
    return user


def _evidence_cipher() -> Fernet:
    key = settings.evidence_encryption_key
    if not key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Evidence encryption is not configured on the server.",
        )
    try:
        return Fernet(key.encode("ascii"))
    except (ValueError, TypeError, UnicodeEncodeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Evidence encryption is not configured correctly.",
        ) from exc


@router.get("/incidents")
def list_incident_reports(officer: User = Depends(get_current_officer), db: Session = Depends(get_db)):
    try:
        reports = db.scalars(select(IncidentReport).order_by(IncidentReport.created_at.desc()).limit(200)).all()
        report_ids = [report.id for report in reports]
        evidence_rows = db.scalars(
            select(IncidentEvidence)
            .where(IncidentEvidence.incident_id.in_(report_ids))
            .order_by(IncidentEvidence.uploaded_at.desc())
        ).all() if report_ids else []
    except SQLAlchemyError as exc:
        raise _database_unavailable("Incident reports", exc) from exc
    evidence_by_incident = {}
    for item in evidence_rows:
        evidence_by_incident.setdefault(item.incident_id, []).append({
            "id": item.id, "status": item.status, "media_type": item.media_type,
            "filename": item.original_filename, "size_bytes": item.size_bytes,
            "uploader_user_id": item.uploader_user_id,
            "sha256": item.sha256, "captured_at": item.captured_at,
            "uploaded_at": item.uploaded_at, "deleted_at": item.deleted_at,
        })
    return {"items": [{
        "id": report.id, "incident_type": report.incident_type,
        "description": report.description, "occurred_at": report.occurred_at,
        "created_at": report.created_at, "status": report.status,
        "evidence": evidence_by_incident.get(report.id, []),
    } for report in reports]}


@router.get("/incidents/evidence")
def list_incident_evidence(officer: User = Depends(get_current_officer), db: Session = Depends(get_db)):
    rows = db.execute(select(IncidentEvidence, IncidentReport).join(IncidentReport, IncidentEvidence.incident_id == IncidentReport.id).order_by(IncidentEvidence.uploaded_at.desc()).limit(200)).all()
    return {"items": [{"id": item.id, "incident_id": item.incident_id, "status": "stored", "media_type": item.media_type, "filename": item.original_filename, "size_bytes": item.size_bytes, "captured_at": item.captured_at, "uploaded_at": item.uploaded_at, "incident_type": report.incident_type, "description": report.description} for item, report in rows]}


@router.get("/incidents/evidence/{evidence_id}/content")
def stream_incident_evidence(evidence_id: int, officer: User = Depends(get_current_officer), db: Session = Depends(get_db)):
    evidence = db.get(IncidentEvidence, evidence_id)
    if evidence is None or evidence.status != "stored":
        raise HTTPException(status_code=404, detail="Incident evidence not found.")
    storage_dir = Path(settings.evidence_storage_dir).resolve()
    path = (storage_dir / f"incident-{evidence.storage_key}.enc").resolve()
    if path.parent != storage_dir or not path.is_file():
        raise HTTPException(status_code=404, detail="The incident evidence file is unavailable.")
    try:
        db.add(IncidentEvidenceAudit(officer_user_id=officer.id, evidence_id=evidence.id, action="viewed"))
        db.commit()
        content = _evidence_cipher().decrypt(path.read_bytes())
    except SQLAlchemyError as exc:
        db.rollback()
        raise _database_unavailable("Incident evidence access audit", exc) from exc
    except (InvalidToken, OSError) as exc:
        raise HTTPException(status_code=503, detail="Incident evidence could not be verified.") from exc
    return StreamingResponse(iter([content]), media_type=evidence.media_type, headers={"Cache-Control": "private, no-store", "Content-Length": str(len(content))})


@router.delete("/incidents/evidence/{evidence_id}")
def delete_incident_evidence(evidence_id: int, officer: User = Depends(get_current_officer), db: Session = Depends(get_db)):
    evidence = db.get(IncidentEvidence, evidence_id)
    if evidence is None:
        raise HTTPException(status_code=404, detail="Incident evidence not found.")
    if evidence.status == "deleted":
        return {"id": evidence.id, "status": "deleted", "deleted_at": evidence.deleted_at}
    storage_dir = Path(settings.evidence_storage_dir).resolve()
    final_path = (storage_dir / f"incident-{evidence.storage_key}.enc").resolve()
    deleting_path = (storage_dir / f".incident-{evidence.storage_key}.deleting").resolve()
    if final_path.parent != storage_dir or deleting_path.parent != storage_dir:
        raise HTTPException(status_code=500, detail="Evidence storage path is invalid.")
    try:
        db.add(IncidentEvidenceAudit(officer_user_id=officer.id, evidence_id=evidence.id, action="delete_requested"))
        if evidence.status == "stored":
            if not final_path.is_file():
                raise HTTPException(status_code=503, detail="Stored evidence file is missing; deletion cannot be confirmed.")
            os.replace(final_path, deleting_path)
            evidence.status = "deleting"
            db.commit()
        # A retry can finish a delete interrupted after the metadata commit.
        if deleting_path.exists():
            deleting_path.unlink()
        evidence.status = "deleted"
        evidence.deleted_at = datetime.now(timezone.utc)
        db.add(IncidentEvidenceAudit(officer_user_id=officer.id, evidence_id=evidence.id, action="deleted", occurred_at=evidence.deleted_at))
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    except SQLAlchemyError as exc:
        db.rollback()
        if deleting_path.exists() and not final_path.exists():
            os.replace(deleting_path, final_path)
        raise _database_unavailable("Incident evidence deletion", exc) from exc
    except OSError as exc:
        logger.error("Incident evidence deletion failed exception_type=%s", type(exc).__name__)
        raise HTTPException(status_code=503, detail="Incident evidence could not be deleted. Retry the authorized deletion.") from exc
    return {"id": evidence.id, "status": evidence.status, "deleted_at": evidence.deleted_at}


@router.post("/login")
def officer_login(
    payload: OfficerLoginRequest,
    db: Session = Depends(get_db),
) -> TokenResponse:
    try:
        if "@" in payload.identifier:
            candidates = db.scalars(
                select(User).where(func.lower(User.email) == payload.identifier)
            ).all()
        else:
            candidates = db.scalars(
                select(User).where(func.lower(User.name) == payload.identifier.lower())
            ).all()

        user = next(
            (
                candidate
                for candidate in candidates
                if verify_password(payload.password, candidate.password_hash)
            ),
            None,
        )
    except SQLAlchemyError as exc:
        raise _database_unavailable("Officer sign-in", exc) from exc
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Officer login ID/email or password is incorrect.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        access = db.scalar(
            select(OfficerAccess).where(
                OfficerAccess.user_id == user.id,
                OfficerAccess.is_active.is_(True),
            )
        )
    except SQLAlchemyError as exc:
        raise _database_unavailable("Officer authorization", exc) from exc
    if access is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied. This account is not an authorized officer.",
        )

    return TokenResponse(
        access_token=create_access_token(user.id),
        user=UserResponse(id=user.id, name=user.name, email=user.email, phone=user.phone),
    )


@router.get("/portal", response_model=OfficerPortalResponse)
def officer_portal_access(
    user: User = Depends(get_current_officer),
) -> OfficerPortalResponse:
    return OfficerPortalResponse(
        authorized=True,
        message=f"Officer access verified for {user.name}.",
    )


@router.post(
    "/sos/{alert_id}/evidence",
    response_model=SOSEvidenceResponse,
    status_code=status.HTTP_201_CREATED,
)
def upload_sos_evidence(
    alert_id: int,
    request: Request,
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> SOSEvidenceResponse:
    endpoint_path = f"/officer/sos/{alert_id}/evidence"
    logger.info("SOS evidence upload stage=received endpoint=%s", endpoint_path)
    if settings.environment.lower() == "production" and request.url.scheme != "https":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Evidence uploads require HTTPS.",
        )

    try:
        alert = db.get(SOSAlert, alert_id)
    except SQLAlchemyError as exc:
        db.rollback()
        logger.error(
            "SOS evidence upload stage=event_lookup_failed endpoint=%s exception_type=%s",
            endpoint_path,
            type(exc).__name__,
        )
        raise _database_unavailable("SOS evidence event lookup", exc) from exc
    if alert is None or alert.user_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="SOS alert not found.")

    try:
        existing = db.scalar(
            select(SOSEvidence).where(SOSEvidence.sos_alert_id == alert.id)
        )
    except SQLAlchemyError as exc:
        db.rollback()
        logger.error(
            "SOS evidence upload stage=deduplication_lookup_failed endpoint=%s exception_type=%s",
            endpoint_path,
            type(exc).__name__,
        )
        raise _database_unavailable("SOS evidence retry lookup", exc) from exc
    if existing is not None:
        if existing.status == "stored":
            existing_path = (
                Path(settings.evidence_storage_dir).resolve()
                / f"{existing.storage_key}.enc"
            )
            if not existing_path.is_file():
                logger.error(
                    "SOS evidence upload stage=existing_file_missing endpoint=%s http_status=503",
                    endpoint_path,
                )
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Evidence metadata exists, but its encrypted file is unavailable.",
                )
            logger.info(
                "SOS evidence upload stage=already_stored endpoint=%s http_status=201 evidence_id=%s",
                endpoint_path,
                existing.id,
            )
            file.file.close()
            return SOSEvidenceResponse(
                id=existing.id,
                sos_alert_id=existing.sos_alert_id,
                status="stored",
                size_bytes=existing.size_bytes,
                uploaded_at=existing.uploaded_at,
            )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Evidence for this SOS event has already been deleted.",
        )

    if file.content_type != "video/mp4":
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Only MP4 video evidence is accepted.",
        )

    storage_dir = Path(settings.evidence_storage_dir).resolve()
    temporary_path: Path | None = None
    final_path: Path | None = None
    storage_key = str(uuid4())
    total_bytes = 0
    digest = hashlib.sha256()
    cipher = _evidence_cipher()
    try:
        if file.size is not None and file.size > MAX_EVIDENCE_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail="Evidence video exceeds the 50 MB upload limit.",
            )
        storage_dir.mkdir(parents=True, exist_ok=True)
        if os.name != "nt":
            os.chmod(storage_dir, 0o700)

        temporary_path = storage_dir / f".{storage_key}.upload"
        final_path = storage_dir / f"{storage_key}.enc"
        if temporary_path.parent != storage_dir or final_path.parent != storage_dir:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Evidence storage path is invalid.",
            )

        plaintext = bytearray()
        header = file.file.read(12)
        if len(header) < 12 or header[4:8] != b"ftyp":
            raise HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                detail="The uploaded file is not a valid MP4 container.",
            )
        total_bytes += len(header)
        digest.update(header)
        plaintext.extend(header)
        while chunk := file.file.read(UPLOAD_CHUNK_BYTES):
            total_bytes += len(chunk)
            if total_bytes > MAX_EVIDENCE_BYTES:
                raise HTTPException(
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    detail="Evidence video exceeds the 50 MB upload limit.",
                )
            digest.update(chunk)
            plaintext.extend(chunk)

        if total_bytes == 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="The uploaded evidence file is empty.",
            )
        encrypted = cipher.encrypt(bytes(plaintext))
        del plaintext
        with temporary_path.open("xb") as output:
            output.write(encrypted)
        del encrypted
        os.replace(temporary_path, final_path)
        logger.info(
            "SOS evidence upload stage=file_stored endpoint=%s size_bytes=%s",
            endpoint_path,
            total_bytes,
        )
        evidence = SOSEvidence(
            sos_alert_id=alert.id,
            uploader_user_id=user.id,
            storage_key=storage_key,
            media_type="video/mp4",
            size_bytes=total_bytes,
            sha256=digest.hexdigest(),
            status="stored",
            uploaded_at=datetime.now(timezone.utc),
        )
        db.add(evidence)
        db.flush()
        stored_response = SOSEvidenceResponse(
            id=evidence.id,
            sos_alert_id=evidence.sos_alert_id,
            status="stored",
            size_bytes=evidence.size_bytes,
            uploaded_at=evidence.uploaded_at,
        )
        db.commit()
        logger.info(
            "SOS evidence upload stage=persisted endpoint=%s http_status=201 evidence_id=%s size_bytes=%s",
            endpoint_path,
            stored_response.id,
            stored_response.size_bytes,
        )
        return stored_response
    except HTTPException as exc:
        logger.warning(
            "SOS evidence upload stage=rejected endpoint=%s http_status=%s",
            endpoint_path,
            exc.status_code,
        )
        db.rollback()
        if temporary_path and temporary_path.exists():
            temporary_path.unlink()
        if final_path and final_path.exists():
            final_path.unlink()
        raise
    except IntegrityError:
        db.rollback()
        if temporary_path and temporary_path.exists():
            temporary_path.unlink()
        if final_path and final_path.exists():
            final_path.unlink()
        existing = db.scalar(
            select(SOSEvidence).where(SOSEvidence.sos_alert_id == alert.id)
        )
        if existing and existing.status == "stored":
            logger.info(
                "SOS evidence upload stage=duplicate_retry endpoint=%s http_status=201 evidence_id=%s",
                endpoint_path,
                existing.id,
            )
            return SOSEvidenceResponse(
                id=existing.id,
                sos_alert_id=existing.sos_alert_id,
                status="stored",
                size_bytes=existing.size_bytes,
                uploaded_at=existing.uploaded_at,
            )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Evidence for this SOS event could not be saved more than once.",
        ) from None
    except OSError as exc:
        db.rollback()
        if temporary_path and temporary_path.exists():
            temporary_path.unlink()
        if final_path and final_path.exists():
            final_path.unlink()
        logger.error(
            "SOS evidence upload stage=storage_failed endpoint=%s http_status=503 exception_type=%s",
            endpoint_path,
            type(exc).__name__,
        )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Evidence storage is temporarily unavailable.",
        ) from exc
    except SQLAlchemyError as exc:
        db.rollback()
        if temporary_path and temporary_path.exists():
            temporary_path.unlink()
        if final_path and final_path.exists():
            final_path.unlink()
        logger.error(
            "SOS evidence upload stage=database_persistence_failed endpoint=%s http_status=503 exception_type=%s",
            endpoint_path,
            type(exc).__name__,
        )
        raise _database_unavailable("Evidence metadata storage", exc) from exc
    finally:
        file.file.close()


@router.get("/evidence", response_model=OfficerEvidenceListResponse)
def list_evidence(
    evidence_id: int | None = Query(default=None, ge=1),
    status_filter: str = Query(default="stored", alias="status", pattern="^(stored|deleted|all)$"),
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    limit: int = Query(default=100, ge=1, le=200),
    officer: User = Depends(get_current_officer),
    db: Session = Depends(get_db),
) -> OfficerEvidenceListResponse:
    conditions = []
    if evidence_id is not None:
        conditions.append(SOSEvidence.id == evidence_id)
    if status_filter != "all":
        conditions.append(SOSEvidence.status == status_filter)
    if date_from is not None:
        conditions.append(SOSAlert.created_at >= date_from)
    if date_to is not None:
        conditions.append(SOSAlert.created_at <= date_to)

    base_query = (
        select(SOSEvidence, SOSAlert, User)
        .join(SOSAlert, SOSEvidence.sos_alert_id == SOSAlert.id)
        .join(User, SOSEvidence.uploader_user_id == User.id)
    )
    try:
        total = db.scalar(
            select(func.count(SOSEvidence.id))
            .join(SOSAlert, SOSEvidence.sos_alert_id == SOSAlert.id)
            .where(*conditions)
        ) or 0
        stored_count = db.scalar(
            select(func.count(SOSEvidence.id)).where(SOSEvidence.status == "stored")
        ) or 0
        deleted_count = db.scalar(
            select(func.count(SOSEvidence.id)).where(SOSEvidence.status == "deleted")
        ) or 0
        rows = db.execute(
            base_query.where(*conditions)
            .order_by(SOSAlert.created_at.desc())
            .limit(limit)
        ).all()
    except SQLAlchemyError as exc:
        raise _database_unavailable("Evidence search", exc) from exc

    logger.info(
        "Officer evidence listing stage=listed endpoint=/officer/evidence result_count=%s status_filter=%s",
        len(rows),
        status_filter,
    )
    return OfficerEvidenceListResponse(
        total=total,
        stored_count=stored_count,
        deleted_count=deleted_count,
        items=[
            OfficerEvidenceRecord(
                id=evidence.id,
                sos_alert_id=alert.id,
                status=evidence.status,
                occurred_at=alert.created_at,
                uploaded_at=evidence.uploaded_at,
                size_bytes=evidence.size_bytes,
                uploader_user_id=evidence.uploader_user_id,
                latitude=alert.latitude,
                longitude=alert.longitude,
                deleted_at=evidence.deleted_at,
            )
            for evidence, alert, _uploader in rows
        ],
    )


@router.get("/evidence/{evidence_id}/content")
def stream_evidence(
    evidence_id: int,
    download: bool = False,
    officer: User = Depends(get_current_officer),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    evidence = db.get(SOSEvidence, evidence_id)
    if evidence is None or evidence.status != "stored":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Evidence not found.")
    storage_dir = Path(settings.evidence_storage_dir).resolve()
    path = (storage_dir / f"{evidence.storage_key}.enc").resolve()
    if path.parent != storage_dir or not path.is_file():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="The stored evidence file is unavailable.",
        )

    try:
        db.add(
            OfficerEvidenceAudit(
                officer_user_id=officer.id,
                evidence_id=evidence.id,
                action="downloaded" if download else "viewed",
                occurred_at=datetime.now(timezone.utc),
            )
        )
        db.commit()
    except SQLAlchemyError as exc:
        db.rollback()
        raise _database_unavailable("Evidence access audit", exc) from exc

    try:
        decrypted = _evidence_cipher().decrypt(path.read_bytes())
    except InvalidToken as exc:
        logger.error("Stored evidence failed its encryption integrity check.")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Stored evidence could not be verified.",
        ) from exc
    except OSError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Stored evidence is temporarily unavailable.",
        ) from exc

    def content_chunks():
        for offset in range(0, len(decrypted), UPLOAD_CHUNK_BYTES):
            yield decrypted[offset : offset + UPLOAD_CHUNK_BYTES]

    disposition = "attachment" if download else "inline"
    return StreamingResponse(
        content_chunks(),
        media_type="video/mp4",
        headers={
            "Cache-Control": "private, no-store",
            "Content-Disposition": f'{disposition}; filename="evidence-{evidence.id}.mp4"',
            "Content-Length": str(len(decrypted)),
        },
    )


@router.delete(
    "/evidence/{evidence_id}",
    response_model=OfficerEvidenceDeleteResponse,
)
def delete_evidence(
    evidence_id: int,
    officer: User = Depends(get_current_officer),
    db: Session = Depends(get_db),
) -> OfficerEvidenceDeleteResponse:
    evidence = db.get(SOSEvidence, evidence_id)
    if evidence is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Evidence not found.")

    storage_dir = Path(settings.evidence_storage_dir).resolve()
    final_path = (storage_dir / f"{evidence.storage_key}.enc").resolve()
    deleting_path = (storage_dir / f".{evidence.storage_key}.deleting").resolve()
    if final_path.parent != storage_dir or deleting_path.parent != storage_dir:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Evidence storage path is invalid.",
        )

    if evidence.status == "deleted":
        try:
            for path in (deleting_path, final_path):
                if path.exists():
                    path.unlink()
        except OSError as exc:
            logger.error("Deleted evidence cleanup failed: %s", type(exc).__name__)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Evidence is no longer accessible, but storage cleanup must be retried.",
            ) from exc
        deleted_at = evidence.deleted_at or datetime.now(timezone.utc)
        return OfficerEvidenceDeleteResponse(
            id=evidence.id, status="deleted", deleted_at=deleted_at
        )

    committed = False
    try:
        if not final_path.is_file():
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="The stored evidence file is missing; deletion cannot be confirmed.",
            )
        os.replace(final_path, deleting_path)
        evidence.status = "deleted"
        evidence.deleted_at = datetime.now(timezone.utc)
        db.add(
            OfficerEvidenceAudit(
                officer_user_id=officer.id,
                evidence_id=evidence.id,
                action="deleted",
                occurred_at=evidence.deleted_at,
            )
        )
        db.commit()
        committed = True
        if deleting_path.exists():
            deleting_path.unlink()
    except HTTPException:
        db.rollback()
        raise
    except SQLAlchemyError as exc:
        db.rollback()
        if deleting_path.exists() and not final_path.exists():
            os.replace(deleting_path, final_path)
        raise _database_unavailable("Evidence deletion", exc) from exc
    except OSError as exc:
        logger.error("Evidence deletion failed: %s", type(exc).__name__)
        if not committed and deleting_path.exists() and not final_path.exists():
            os.replace(deleting_path, final_path)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Evidence could not be deleted from private storage. Retry the deletion.",
        ) from exc

    return OfficerEvidenceDeleteResponse(
        id=evidence.id,
        status="deleted",
        deleted_at=evidence.deleted_at,
    )
