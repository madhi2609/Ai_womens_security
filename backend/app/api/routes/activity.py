from datetime import datetime, timezone
from typing import Literal

import logging

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.api.routes.auth import get_current_user
from app.database.session import get_db
from app.models import ActivityRecord, ChatConversation, IncidentEvidence, IncidentReport, SOSAlert, SOSContactSmsDelivery, UsageSession, User

router = APIRouter(prefix="/api/activity-history", tags=["activity history"])
logger = logging.getLogger(__name__)
ActivityType = Literal["sos", "notification", "app_usage", "incident", "emergency_contact", "chatbot"]


class UsagePing(BaseModel):
    session_id: int | None = Field(default=None, ge=1)
    foreground_seconds: int = Field(ge=0, le=300)
    action: Literal["foreground", "background", "logout"]


def _iso(value):
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat()


def _aware(value):
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value


def _items(db: Session, user_id: int):
    rows = []
    events = db.scalars(select(ActivityRecord).where(ActivityRecord.user_id == user_id)).all()
    event_metadata = {event.related_record_id: event.metadata_json or {} for event in events if event.activity_type == "sos"}
    for event in events:
        if event.activity_type in {"sos", "incident"}:
            continue  # Current source records below avoid duplicate feed entries.
        rows.append(dict(id=f"event-{event.id}", activity_type=event.activity_type,
                        description=event.description, related_record_id=event.related_record_id,
                        occurred_at=_iso(event.occurred_at), status=event.status,
                        metadata=event.metadata_json or {}))
    for alert in db.scalars(select(SOSAlert).where(SOSAlert.user_id == user_id)):
        deliveries = db.scalars(select(SOSContactSmsDelivery).where(SOSContactSmsDelivery.sos_alert_id == alert.id)).all()
        rows.append(dict(id=f"sos-{alert.id}", activity_type="sos", description="SOS alert activated",
                         related_record_id=alert.id, occurred_at=_iso(alert.created_at), status=alert.status,
                         metadata={**event_metadata.get(alert.id, {}), "location_available": alert.latitude is not None and alert.longitude is not None,
                                   "location_url": f"https://maps.google.com/?q={alert.latitude},{alert.longitude}" if alert.latitude is not None and alert.longitude is not None else None,
                                   "sms_delivered_count": sum(row.status == "delivered" for row in deliveries),
                                   "sms_count": len(deliveries)}))
        for delivery in deliveries:
            rows.append(dict(id=f"notification-sos-{delivery.id}", activity_type="notification",
                             description="SOS emergency SMS notification",
                             related_record_id=alert.id,
                             occurred_at=_iso(delivery.delivered_at or delivery.accepted_at or delivery.created_at),
                             status=delivery.status,
                             metadata={"title": "SOS emergency alert", "message_available": False,
                                       "accepted_at": _iso(delivery.accepted_at),
                                       "delivered_at": _iso(delivery.delivered_at)}))
    for report in db.scalars(select(IncidentReport).where(IncidentReport.user_id == user_id)):
        evidence_count = db.scalar(select(func.count(IncidentEvidence.id)).where(IncidentEvidence.incident_id == report.id, IncidentEvidence.deleted_at.is_(None))) or 0
        rows.append(dict(id=f"incident-{report.id}", activity_type="incident", description=f"Incident report: {report.incident_type}",
                         related_record_id=report.id, occurred_at=_iso(report.created_at), status=report.status,
                         metadata={"evidence_available": evidence_count > 0}))
    for session in db.scalars(select(UsageSession).where(UsageSession.user_id == user_id)):
        rows.append(dict(id=f"usage-{session.id}", activity_type="app_usage", description="App foreground session",
                         related_record_id=session.id, occurred_at=_iso(session.started_at), status="active" if session.ended_at is None else "ended",
                         metadata={"ended_at": _iso(session.ended_at), "foreground_seconds": session.foreground_seconds}))
    for conv in db.scalars(select(ChatConversation).where(ChatConversation.user_id == user_id)):
        rows.append(dict(id=f"chat-{conv.id}", activity_type="chatbot", description=conv.title,
                         related_record_id=conv.id, occurred_at=_iso(conv.updated_at), status="saved", metadata={}))
    return sorted(rows, key=lambda row: row["occurred_at"] or "", reverse=True)


@router.get("")
def get_activity_history(
    activity_type: ActivityType | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    limit: int = Query(30, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db), user: User = Depends(get_current_user),
):
    if date_from and date_to and date_from > date_to:
        raise HTTPException(status_code=422, detail="date_from must be before date_to.")
    if date_from and date_from.tzinfo is None:
        date_from = date_from.replace(tzinfo=timezone.utc)
    if date_to and date_to.tzinfo is None:
        date_to = date_to.replace(tzinfo=timezone.utc)
    try:
        records = [row for row in _items(db, user.id)
                   if (activity_type is None or row["activity_type"] == activity_type)
                   and (date_from is None or datetime.fromisoformat(row["occurred_at"]) >= date_from)
                   and (date_to is None or datetime.fromisoformat(row["occurred_at"]) <= date_to)]
    except SQLAlchemyError as exc:
        logger.exception("Activity history lookup failed.")
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Activity history is temporarily unavailable.") from exc
    return {"items": records[offset:offset + limit], "total": len(records), "limit": limit, "offset": offset}


@router.get("/summary")
def get_activity_summary(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    counts = {kind: 0 for kind in ("sos", "notification", "app_usage", "incident", "emergency_contact", "chatbot")}
    try:
        for row in _items(db, user.id):
            counts[row["activity_type"]] = counts.get(row["activity_type"], 0) + 1
    except SQLAlchemyError as exc:
        logger.exception("Activity summary lookup failed.")
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Activity summary is temporarily unavailable.") from exc
    return {"counts": counts, "total": sum(counts.values())}


@router.post("/usage", status_code=200)
def record_usage(payload: UsagePing, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    now = datetime.now(timezone.utc)
    session = db.get(UsageSession, payload.session_id) if payload.session_id else None
    if session is not None and session.user_id != user.id:
        raise HTTPException(status_code=404, detail="Usage session not found.")
    if payload.action == "foreground":
        if session is None or session.ended_at is not None:
            # A new client session closes abandoned sessions at the last confirmed
            # foreground heartbeat; time after a crash is never counted.
            for stale in db.scalars(select(UsageSession).where(
                UsageSession.user_id == user.id,
                UsageSession.ended_at.is_(None),
            )).all():
                if session is None or stale.id != session.id:
                    stale.ended_at = stale.last_foreground_at
            session = UsageSession(user_id=user.id, started_at=now, last_foreground_at=now)
            db.add(session)
            db.flush()
        else:
            elapsed = max(0, min(300, int((now - _aware(session.last_foreground_at)).total_seconds())))
            session.foreground_seconds += min(elapsed, payload.foreground_seconds)
            session.last_foreground_at = now
    elif session is not None:
        elapsed = max(0, min(300, int((now - _aware(session.last_foreground_at)).total_seconds())))
        session.foreground_seconds += min(elapsed, payload.foreground_seconds)
        session.last_foreground_at = now
        if payload.action in {"background", "logout"}:
            session.ended_at = now
    try:
        db.commit()
    except SQLAlchemyError as exc:
        db.rollback()
        logger.exception("Foreground usage update failed.")
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="App usage could not be recorded.") from exc
    return {"session_id": session.id if session else None, "accepted": True}
