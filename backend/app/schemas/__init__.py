import re
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


EMAIL_PATTERN = re.compile(
    r"^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@"
    r"[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?"
    r"(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+$",
    re.IGNORECASE,
)


def is_valid_email(value: str) -> bool:
    email = value.strip()
    parts = email.split("@")
    if len(email) > 254 or len(parts) != 2:
        return False
    local_part = parts[0]
    return (
        0 < len(local_part) <= 64
        and not local_part.startswith(".")
        and not local_part.endswith(".")
        and ".." not in local_part
        and EMAIL_PATTERN.fullmatch(email) is not None
    )


def normalize_indian_mobile(value: str) -> str | None:
    phone = value.strip()
    match = re.fullmatch(r"(?:\+91)?([6-9]\d{9})", phone)
    if match is None:
        return None
    return f"+91{match.group(1)}"


class RegisterRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    email: str | None = Field(default=None, max_length=254)
    phone: str | None = Field(default=None, max_length=32)
    password: str = Field(min_length=8, max_length=128)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Name cannot be blank.")
        return value

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        value = value.strip().lower()
        if not is_valid_email(value):
            raise ValueError("Please enter a valid email address.")
        return value

    @field_validator("password")
    @classmethod
    def validate_password_strength(cls, value: str) -> str:
        requirements = []
        if len(value) < 8:
            requirements.append("at least 8 characters")
        if not re.search(r"[A-Z]", value):
            requirements.append("one uppercase letter")
        if not re.search(r"[a-z]", value):
            requirements.append("one lowercase letter")
        if not re.search(r"[0-9]", value):
            requirements.append("one number")
        if not re.search(r"[^A-Za-z0-9\s]", value):
            requirements.append("one special character")
        if requirements:
            raise ValueError(
                f"Password must contain {', '.join(requirements)}."
            )
        return value

    @field_validator("phone")
    @classmethod
    def normalize_phone(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        normalized_phone = normalize_indian_mobile(value)
        if normalized_phone is None:
            raise ValueError("Enter a valid 10-digit Indian mobile number.")
        return normalized_phone

    @model_validator(mode="after")
    def require_contact(self):
        if self.email is None and self.phone is None:
            raise ValueError("Enter an email address or phone number.")
        return self


class ChatMessageRequest(BaseModel):
    message: str = Field(min_length=1, max_length=1000)
    language: Literal["en", "hi", "kn"] = "en"
    client_message_id: str | None = Field(default=None, min_length=1, max_length=80)

    @field_validator("message")
    @classmethod
    def clean_chat_message(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Message cannot be blank.")
        return value


class ChatMessageResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    role: Literal["user", "assistant"]
    content: str
    client_message_id: str | None = None
    status: Literal["pending", "completed", "failed"] = "completed"
    created_at: datetime


class ChatConversationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    # Keep returning legacy Tamil records so existing chat history remains readable.
    language: Literal["en", "ta", "hi", "kn"]
    created_at: datetime
    updated_at: datetime


class ChatConversationDetail(ChatConversationResponse):
    messages: list[ChatMessageResponse]


class ChatConversationPage(BaseModel):
    items: list[ChatConversationResponse]
    total: int
    limit: int
    offset: int


class ChatConversationRenameRequest(BaseModel):
    title: str = Field(min_length=1, max_length=120)

    @field_validator("title")
    @classmethod
    def clean_title(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Conversation title cannot be blank.")
        return value


class LoginRequest(BaseModel):
    identifier: str = Field(min_length=1, max_length=254)
    password: str = Field(min_length=1, max_length=128)

    @field_validator("identifier")
    @classmethod
    def normalize_and_validate_identifier(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Enter your email address or phone number.")
        if "@" in value or re.search(r"[a-z]", value, re.IGNORECASE):
            if not is_valid_email(value):
                raise ValueError("Please enter a valid email address.")
            return value.lower()

        normalized_phone = normalize_indian_mobile(value)
        if normalized_phone is None:
            raise ValueError("Enter a valid 10-digit Indian mobile number.")
        return normalized_phone


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)

    @field_validator("new_password")
    @classmethod
    def validate_new_password_strength(cls, value: str) -> str:
        return RegisterRequest.validate_password_strength(value)


class PasswordResetRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254)

    @field_validator("email")
    @classmethod
    def normalize_email_address(cls, value: str) -> str:
        value = value.strip().lower()
        if not is_valid_email(value):
            raise ValueError("Enter a valid email address.")
        return value


class PasswordResetConfirmRequest(BaseModel):
    token: str = Field(min_length=32, max_length=200)
    new_password: str = Field(min_length=8, max_length=128)

    @field_validator("token")
    @classmethod
    def trim_reset_token(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Reset token cannot be blank.")
        return value

    @field_validator("new_password")
    @classmethod
    def validate_reset_password_strength(cls, value: str) -> str:
        return RegisterRequest.validate_password_strength(value)


class PasswordResetRequestResponse(BaseModel):
    message: str
    email_delivery_configured: bool


class UserResponse(BaseModel):
    id: int
    name: str
    email: str | None
    phone: str | None


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserResponse


class SOSAlertRequest(BaseModel):
    client_request_id: str = Field(min_length=8, max_length=80)
    activation_method: Literal["button", "voice", "shake", "unknown"] = "unknown"
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    accuracy_meters: float | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def require_coordinate_pair(self):
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Latitude and longitude must be provided together.")
        return self


class SOSContactSmsDeliveryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    contact_name: str
    phone: str
    status: Literal[
        "pending", "sending", "accepted", "delivered", "failed",
        "invalid_number", "not_configured", "blocked_development", "simulated"
    ]
    attempts: int
    error_code: str | None
    accepted_at: datetime | None
    delivered_at: datetime | None


class SOSAlertResponse(BaseModel):
    accepted: bool
    alert_id: int
    status: Literal["recorded"]
    message: str
    user_name: str
    emergency_contact_count: int
    created_at: datetime
    latitude: float | None
    longitude: float | None
    sms_status: Literal[
        "accepted", "delivered", "partially_accepted", "failed", "sending", "no_contacts",
        "not_configured", "blocked_development", "simulated", "device_managed"
    ]
    sms_deliveries: list[SOSContactSmsDeliveryResponse]


class SOSSmsRetryResponse(BaseModel):
    alert_id: int
    sms_status: Literal[
        "accepted", "delivered", "partially_accepted", "failed", "sending", "no_contacts",
        "not_configured", "blocked_development", "simulated", "device_managed"
    ]
    sms_deliveries: list[SOSContactSmsDeliveryResponse]


class IncidentReportRequest(BaseModel):
    client_request_id: str | None = Field(default=None, min_length=8, max_length=80)
    incident_type: str = Field(min_length=1, max_length=80)
    description: str = Field(min_length=5, max_length=5000)
    occurred_at: datetime
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)

    @field_validator("incident_type", "description")
    @classmethod
    def trim_required_text(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("This field cannot be blank.")
        return value

    @model_validator(mode="after")
    def require_coordinate_pair(self):
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Latitude and longitude must be provided together.")
        return self


class IncidentReportResponse(BaseModel):
    id: int
    incident_type: str
    occurred_at: datetime
    status: Literal["recorded"]
    message: str


class EmergencyContactRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    phone: str = Field(min_length=10, max_length=16)

    @field_validator("name")
    @classmethod
    def trim_contact_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Contact name cannot be blank.")
        return value

    @field_validator("phone")
    @classmethod
    def normalize_contact_phone(cls, value: str) -> str:
        phone = normalize_indian_mobile(value)
        if phone is None:
            raise ValueError("Enter a valid 10-digit Indian mobile number.")
        return phone


class EmergencyContactResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    phone: str
    priority: int


class OfficerPortalResponse(BaseModel):
    authorized: Literal[True]
    message: str


class OfficerLoginRequest(BaseModel):
    identifier: str = Field(min_length=1, max_length=254)
    password: str = Field(min_length=1, max_length=128)

    @field_validator("identifier")
    @classmethod
    def normalize_identifier(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Enter your officer login ID or email address.")
        return value.lower() if "@" in value else value


class SOSEvidenceResponse(BaseModel):
    id: int
    sos_alert_id: int
    status: Literal["stored"]
    size_bytes: int
    uploaded_at: datetime


class OfficerEvidenceRecord(BaseModel):
    id: int
    sos_alert_id: int
    status: Literal["stored", "deleting", "deleted"]
    occurred_at: datetime
    uploaded_at: datetime
    size_bytes: int
    uploader_user_id: int
    latitude: float | None
    longitude: float | None
    deleted_at: datetime | None


class OfficerEvidenceListResponse(BaseModel):
    total: int
    stored_count: int
    deleted_count: int
    items: list[OfficerEvidenceRecord]


class OfficerEvidenceDeleteResponse(BaseModel):
    id: int
    status: Literal["deleted"]
    deleted_at: datetime
