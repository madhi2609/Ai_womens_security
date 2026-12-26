import logging
import hashlib
import secrets
import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone

import jwt
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.security import (
    create_access_token,
    get_jwt_secret,
    hash_password,
    verify_password,
)
from app.core.config import settings
from app.database.session import get_db
from app.models import ActivityRecord, PasswordResetToken, User
from app.schemas import (
    ChangePasswordRequest,
    LoginRequest,
    PasswordResetConfirmRequest,
    PasswordResetRequest,
    PasswordResetRequestResponse,
    RegisterRequest,
    TokenResponse,
    UserResponse,
)
from app.services.password_reset_email import send_password_reset_email

logger = logging.getLogger(__name__)
router = APIRouter()
bearer_scheme = HTTPBearer(auto_error=False)
_reset_limit_lock = threading.Lock()
_reset_limits: dict[str, deque[float]] = defaultdict(deque)
_RESET_REQUEST_LIMIT = 5
_RESET_WINDOW_SECONDS = 3600


def _token_response(user: User) -> TokenResponse:
    return TokenResponse(
        access_token=create_access_token(user.id),
        user=UserResponse(id=user.id, name=user.name, email=user.email, phone=user.phone),
    )


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
def register(payload: RegisterRequest, db: Session = Depends(get_db)) -> TokenResponse:
    get_jwt_secret()
    conditions = []
    if payload.email:
        conditions.append(User.email == payload.email)
    if payload.phone:
        mobile_digits = payload.phone[3:]
        legacy_phone_formats = (
            payload.phone,
            f"+{mobile_digits}",
            mobile_digits,
        )
        conditions.append(User.phone.in_(legacy_phone_formats))

    try:
        existing = db.scalar(select(User).where(or_(*conditions)))
        if existing:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An account with that email address or phone number already exists.",
            )
        user = User(
            name=payload.name,
            email=payload.email,
            phone=payload.phone,
            password_hash=hash_password(payload.password),
        )
        db.add(user)
        db.flush()
        db.add(ActivityRecord(user_id=user.id, activity_type="app_usage", description="Account created and signed in", status="register"))
        response = _token_response(user)
        db.commit()
        return response
    except HTTPException:
        db.rollback()
        raise
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with that email address or phone number already exists.",
        ) from exc
    except SQLAlchemyError as exc:
        db.rollback()
        logger.exception("User registration failed.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Account registration is temporarily unavailable.",
        ) from exc


@router.post("/login", response_model=TokenResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)) -> TokenResponse:
    if "@" in payload.identifier:
        normalized_identifier = payload.identifier
        conditions = (User.email == normalized_identifier,)
    else:
        mobile_digits = payload.identifier[3:]
        legacy_phone_formats = (
            payload.identifier,
            f"+{mobile_digits}",
            mobile_digits,
        )
        conditions = (User.phone.in_(legacy_phone_formats),)
    try:
        matching_users = db.scalars(select(User).where(or_(*conditions))).all()
        user = next(
            (
                candidate
                for candidate in matching_users
                if verify_password(payload.password, candidate.password_hash)
            ),
            None,
        )
        if user is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Email/phone number or password is incorrect.",
                headers={"WWW-Authenticate": "Bearer"},
            )
        db.add(ActivityRecord(user_id=user.id, activity_type="app_usage", description="Signed in", status="login"))
        db.commit()
        return _token_response(user)
    except HTTPException:
        raise
    except SQLAlchemyError as exc:
        logger.exception("User login failed.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Sign-in is temporarily unavailable.",
        ) from exc


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    unauthorized = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="A valid access token is required.",
        headers={"WWW-Authenticate": "Bearer"},
    )
    if credentials is None:
        raise unauthorized
    secret = get_jwt_secret()
    try:
        payload = jwt.decode(credentials.credentials, secret, algorithms=["HS256"])
        user_id = int(payload["sub"])
    except (jwt.InvalidTokenError, KeyError, TypeError, ValueError):
        raise unauthorized from None
    try:
        user = db.get(User, user_id)
    except SQLAlchemyError as exc:
        logger.exception("Profile retrieval failed.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Profile service is temporarily unavailable.",
        ) from exc
    if user is None:
        raise unauthorized
    return user


@router.get("/me", response_model=UserResponse)
def get_profile(user: User = Depends(get_current_user)) -> UserResponse:
    return UserResponse(id=user.id, name=user.name, email=user.email, phone=user.phone)


@router.post("/change-password")
def change_password(
    payload: ChangePasswordRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if not verify_password(payload.current_password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Current password is incorrect.")
    if verify_password(payload.new_password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Choose a new password different from your current password.")
    user.password_hash = hash_password(payload.new_password)
    db.commit()
    return {"message": "Password changed successfully."}


def _limit_reset_requests(key: str) -> None:
    now = time.monotonic()
    with _reset_limit_lock:
        attempts = _reset_limits[key]
        while attempts and now - attempts[0] >= _RESET_WINDOW_SECONDS:
            attempts.popleft()
        if len(attempts) >= _RESET_REQUEST_LIMIT:
            raise HTTPException(status_code=429, detail="Too many password reset attempts. Try again later.")
        attempts.append(now)


def _request_reset_message(email_delivery_configured: bool) -> PasswordResetRequestResponse:
    if email_delivery_configured:
        message = "If an account uses that email address, password reset instructions will be sent. If you do not receive them, contact support."
    else:
        message = "Password reset email is not configured. Ask the SafeSteps administrator to configure SMTP email delivery."
    return PasswordResetRequestResponse(message=message, email_delivery_configured=email_delivery_configured)


@router.post("/password-reset/request", response_model=PasswordResetRequestResponse, status_code=status.HTTP_202_ACCEPTED)
def request_password_reset(
    payload: PasswordResetRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    ip = request.client.host if request.client else "unknown"
    _limit_reset_requests(hashlib.sha256(f"ip:{ip}".encode()).hexdigest())
    _limit_reset_requests(hashlib.sha256(f"email:{payload.email}".encode()).hexdigest())
    configured = settings.password_reset_email_configured
    if not configured:
        return _request_reset_message(False)

    user = db.scalar(select(User).where(func.lower(User.email) == payload.email))
    if user is not None:
        now = datetime.now(timezone.utc)
        for previous in db.scalars(select(PasswordResetToken).where(
            PasswordResetToken.user_id == user.id,
            PasswordResetToken.used_at.is_(None),
        )).all():
            previous.used_at = now
        reset_token = secrets.token_urlsafe(32)
        db.add(PasswordResetToken(
            user_id=user.id,
            token_hash=hashlib.sha256(reset_token.encode("utf-8")).hexdigest(),
            created_at=now,
            expires_at=now + timedelta(minutes=settings.password_reset_token_ttl_minutes),
        ))
        db.commit()
        background_tasks.add_task(send_password_reset_email, user.email, reset_token)
    return _request_reset_message(True)


@router.post("/password-reset/confirm")
def confirm_password_reset(payload: PasswordResetConfirmRequest, db: Session = Depends(get_db)):
    token_hash = hashlib.sha256(payload.token.encode("utf-8")).hexdigest()
    reset = db.scalar(select(PasswordResetToken).where(
        PasswordResetToken.token_hash == token_hash,
    ).with_for_update())
    now = datetime.now(timezone.utc)
    expires_at = reset.expires_at if reset is not None else None
    if expires_at is not None and expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if reset is None or reset.used_at is not None or expires_at <= now:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Reset token is invalid or expired.")

    user = db.get(User, reset.user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Reset token is invalid or expired.")
    user.password_hash = hash_password(payload.new_password)
    reset.used_at = now
    db.commit()
    return {"message": "Password reset successfully. Sign in with your new password."}
