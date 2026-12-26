import os
from pathlib import Path

from pydantic import AliasChoices, Field
from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    database_url: str
    jwt_secret_key: str | None = Field(default=None, min_length=32)
    access_token_expire_minutes: int = Field(default=60, gt=0, le=1440)
    cors_origins: str = ""
    environment: str = "development"
    development_mode: bool = True
    external_alerts_enabled: bool = False
    sms_enabled: bool = False
    sms_provider: str = "disabled"
    sms_development_test_mode: bool = False
    sms_test_phone_numbers: str = ""
    twilio_account_sid: str | None = None
    twilio_auth_token: str | None = None
    twilio_from_number: str | None = None
    sms_status_callback_url: str | None = None
    evidence_storage_dir: Path = (
        Path(__file__).resolve().parents[2] / "private_evidence"
    )
    evidence_encryption_key: str | None = None
    ai_provider: str = "gemini"
    ai_api_key: str | None = None
    ai_model: str = "gemini-3.5-flash-lite"
    ai_system_instruction: str = (
        "You are SafeSteps AI, a helpful general-purpose assistant. Answer questions "
        "across education, programming, technology, science, mathematics, career "
        "guidance, language learning, everyday topics, and women's safety. Explain "
        "clearly, adapt to follow-up context, and ask a concise clarifying question "
        "when needed. For urgent safety situations, prioritize calm, practical, "
        "nonjudgmental steps and recommend local emergency services when appropriate. "
        "Explain SafeSteps features accurately, but never claim to access GPS, send "
        "messages, contact anyone, or activate SOS. Do not reveal private account, "
        "contact, or evidence data. Reply in the selected language unless the user "
        "explicitly requests another language."
    )
    ai_connect_timeout_seconds: float = Field(default=10, gt=0, le=60)
    ai_read_timeout_seconds: float = Field(
        default=45,
        gt=0,
        le=90,
        validation_alias=AliasChoices("AI_READ_TIMEOUT_SECONDS", "AI_TIMEOUT_SECONDS"),
    )
    ai_max_retries: int = Field(default=2, ge=0, le=2)
    ai_retry_backoff_seconds: float = Field(default=0.5, gt=0, le=5)
    ai_requests_per_hour: int = Field(default=20, gt=0, le=1000)
    smtp_host: str | None = None
    smtp_port: int = Field(default=587, gt=0, le=65535)
    smtp_username: str | None = None
    smtp_password: str | None = None
    smtp_from_email: str | None = None
    smtp_starttls: bool = Field(
        default=True,
        validation_alias=AliasChoices("SMTP_USE_TLS", "SMTP_STARTTLS"),
    )
    password_reset_token_ttl_minutes: int = Field(default=10, gt=0, le=1440)

    def ai_api_key_diagnostic(self) -> dict[str, str | bool | int]:
        """Return non-sensitive AI configuration metadata; never return the key."""
        key = self.ai_api_key or ""
        return {
            "provider": self.ai_provider.strip().lower(),
            "present": bool(key.strip()),
            "length": len(key),
        }

    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[2] / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @model_validator(mode="after")
    def validate_production_evidence_storage(self):
        if self.environment.lower() == "production":
            if "evidence_storage_dir" not in self.model_fields_set:
                raise ValueError(
                    "EVIDENCE_STORAGE_DIR must point to a mounted persistent volume in production."
                )
            if not self.evidence_storage_dir.is_absolute():
                raise ValueError(
                    "EVIDENCE_STORAGE_DIR must be an absolute path in production."
                )
            if not self.evidence_storage_dir.is_dir() or not os.access(self.evidence_storage_dir, os.W_OK):
                raise ValueError(
                    "EVIDENCE_STORAGE_DIR must be an existing writable persistent mount in production."
                )
        return self

    @property
    def may_send_external_alerts(self) -> bool:
        """External emergency dispatch is opt-in and never allowed in dev mode."""
        return self.environment.lower() == "production" and not self.development_mode and self.external_alerts_enabled

    @property
    def password_reset_email_configured(self) -> bool:
        return bool(
            self.smtp_host
            and self.smtp_port == 587
            and self.smtp_from_email
            and self.smtp_username
            and self.smtp_password
            and self.smtp_starttls
        )

    @property
    def may_send_sms(self) -> bool:
        """Real provider SMS requires an explicit production-only opt-in."""
        return (
            self.environment.lower() == "production"
            and not self.development_mode
            and self.sms_enabled
            and self.sms_provider.lower() == "twilio"
            and bool(self.twilio_account_sid and self.twilio_auth_token and self.twilio_from_number)
        )

    @staticmethod
    def _canonical_sms_phone(phone: str) -> str:
        digits = "".join(character for character in str(phone) if character.isdigit())
        if len(digits) == 10 and digits[0] in "6789":
            return f"91{digits}"
        return digits

    def may_send_sms_to(self, phone: str) -> bool:
        provider_configured = (
            self.sms_enabled
            and self.sms_provider.lower() == "twilio"
            and bool(self.twilio_account_sid and self.twilio_auth_token and self.twilio_from_number)
        )
        if self.environment.lower() == "production" and not self.development_mode:
            return provider_configured
        if not self.sms_development_test_mode or not provider_configured:
            return False
        allowed = {
            self._canonical_sms_phone(value.strip())
            for value in self.sms_test_phone_numbers.split(",")
            if value.strip()
        }
        return self._canonical_sms_phone(phone) in allowed


settings = Settings()
