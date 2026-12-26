import hashlib
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.routes.auth import _reset_limits, router as auth_router
from app.core.config import settings
from app.core.security import create_access_token, hash_password, verify_password
from app.database.session import Base, get_db
from app.models import PasswordResetToken, User


class AuthPasswordApiTests(unittest.TestCase):
    def setUp(self):
        self.settings_before = {
            name: getattr(settings, name)
            for name in (
                "jwt_secret_key", "smtp_host", "smtp_port", "smtp_username",
                "smtp_password", "smtp_from_email", "smtp_starttls",
                "password_reset_token_ttl_minutes",
            )
        }
        settings.jwt_secret_key = "test-only-signing-secret-long-enough-for-tests"
        settings.smtp_host = "smtp.example.test"
        settings.smtp_port = 587
        settings.smtp_username = "mailer"
        settings.smtp_password = "not-a-real-secret"
        settings.smtp_from_email = "noreply@example.test"
        settings.smtp_starttls = True
        settings.password_reset_token_ttl_minutes = 10
        _reset_limits.clear()
        self.engine = create_engine(
            "sqlite+pysqlite:///:memory:",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(self.engine)
        self.factory = sessionmaker(bind=self.engine, autoflush=False, autocommit=False)
        with self.factory() as db:
            self.user = User(name="Password user", email="password@example.test", password_hash=hash_password("OldPassword@123"))
            self.other = User(name="Other user", email="other-password@example.test", password_hash=hash_password("OtherPassword@123"))
            self.yahoo_user = User(name="Yahoo user", email="person@yahoo.com", password_hash=hash_password("YahooPassword@123"))
            self.outlook_user = User(name="Outlook user", email="person@outlook.com", password_hash=hash_password("OutlookPassword@123"))
            self.gmail_user = User(name="Gmail user", email="person@gmail.com", password_hash=hash_password("GmailPassword@123"))
            db.add_all([self.user, self.other, self.yahoo_user, self.outlook_user, self.gmail_user])
            db.commit()
            self.user_id, self.other_id = self.user.id, self.other.id

        app = FastAPI()

        def override_db():
            db = self.factory()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_db
        app.include_router(auth_router, prefix="/auth")
        self.client = TestClient(app)
        self.headers = {"Authorization": f"Bearer {create_access_token(self.user_id)}"}

    def tearDown(self):
        self.client.close()
        self.engine.dispose()
        for name, value in self.settings_before.items():
            setattr(settings, name, value)

    def test_change_password_requires_current_password_and_updates_only_authenticated_user(self):
        wrong = self.client.post("/auth/change-password", headers=self.headers, json={
            "current_password": "WrongPassword@123", "new_password": "NewPassword@456!",
        })
        self.assertEqual(wrong.status_code, 400)
        invalid = self.client.post("/auth/change-password", headers=self.headers, json={
            "current_password": "OldPassword@123", "new_password": "weak",
        })
        self.assertEqual(invalid.status_code, 422)
        changed = self.client.post("/auth/change-password", headers=self.headers, json={
            "current_password": "OldPassword@123", "new_password": "NewPassword@456!",
        })
        self.assertEqual(changed.status_code, 200, changed.text)
        with self.factory() as db:
            user = db.get(User, self.user_id)
            other = db.get(User, self.other_id)
            self.assertNotEqual(user.password_hash, "NewPassword@456!")
            self.assertTrue(verify_password("NewPassword@456!", user.password_hash))
            self.assertTrue(verify_password("OtherPassword@123", other.password_hash))
        self.assertEqual(self.client.post("/auth/change-password", json={
            "current_password": "OtherPassword@123", "new_password": "NewPassword@456!",
        }).status_code, 401)

    def request_token(self, email="password@example.test"):
        with patch("app.api.routes.auth.send_password_reset_email") as send_email:
            response = self.client.post("/auth/password-reset/request", json={"email": email})
        return response, send_email

    def test_reset_request_is_generic_and_token_is_not_returned_or_stored_in_plaintext(self):
        response, send_email = self.request_token()
        self.assertEqual(response.status_code, 202)
        self.assertTrue(response.json()["email_delivery_configured"])
        raw_token = send_email.call_args.args[1]
        self.assertNotIn(raw_token, response.text)
        with self.factory() as db:
            stored = db.scalar(select(PasswordResetToken).where(PasswordResetToken.user_id == self.user_id))
            self.assertEqual(stored.token_hash, hashlib.sha256(raw_token.encode()).hexdigest())
            self.assertEqual(stored.expires_at - stored.created_at, timedelta(minutes=10))

        unknown, unknown_mail = self.request_token("nobody@example.test")
        self.assertEqual(unknown.status_code, response.status_code)
        self.assertEqual(unknown.json(), response.json())
        unknown_mail.assert_not_called()

    def test_reset_email_is_addressed_to_each_matching_registered_provider_email(self):
        for email in ("person@gmail.com", "person@yahoo.com", "person@outlook.com"):
            with self.subTest(provider=email.rsplit("@", 1)[-1]):
                response, send_email = self.request_token(email)
                self.assertEqual(response.status_code, 202)
                send_email.assert_called_once()
                self.assertEqual(send_email.call_args.args[0], email)
                self.assertNotIn("noreply@example.test", send_email.call_args.args)

    def test_reset_token_success_expiry_and_single_use(self):
        response, send_email = self.request_token()
        token = send_email.call_args.args[1]
        reset = self.client.post("/auth/password-reset/confirm", json={
            "token": token, "new_password": "ResetPassword@789!",
        })
        self.assertEqual(reset.status_code, 200, reset.text)
        reused = self.client.post("/auth/password-reset/confirm", json={
            "token": token, "new_password": "AnotherPassword@789!",
        })
        self.assertEqual(reused.status_code, 400)
        login = self.client.post("/auth/login", json={
            "identifier": "password@example.test", "password": "ResetPassword@789!",
        })
        self.assertEqual(login.status_code, 200)

        _, expired_mail = self.request_token()
        expired_token = expired_mail.call_args.args[1]
        with self.factory() as db:
            record = db.scalar(select(PasswordResetToken).where(
                PasswordResetToken.token_hash == hashlib.sha256(expired_token.encode()).hexdigest()
            ))
            record.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
            db.commit()
        expired = self.client.post("/auth/password-reset/confirm", json={
            "token": expired_token, "new_password": "ExpiredPassword@789!",
        })
        self.assertEqual(expired.status_code, 400)
        invalid = self.client.post("/auth/password-reset/confirm", json={
            "token": "x" * 43, "new_password": "InvalidPassword@789!",
        })
        self.assertEqual(invalid.status_code, 400)

    def test_reset_requires_configuration_and_rate_limits_requests(self):
        settings.smtp_host = None
        not_configured, send_email = self.request_token()
        self.assertFalse(not_configured.json()["email_delivery_configured"])
        self.assertIn("SMTP", not_configured.json()["message"])
        send_email.assert_not_called()

        settings.smtp_host = "smtp.example.test"
        _reset_limits.clear()
        for _ in range(5):
            self.assertEqual(self.client.post("/auth/password-reset/request", json={"email": "rate@example.test"}).status_code, 202)
        limited = self.client.post("/auth/password-reset/request", json={"email": "rate@example.test"})
        self.assertEqual(limited.status_code, 429)

    def test_reset_password_policy_and_email_validation(self):
        weak = self.client.post("/auth/password-reset/confirm", json={
            "token": "a" * 43, "new_password": "password",
        })
        self.assertEqual(weak.status_code, 422)
        invalid_email = self.client.post("/auth/password-reset/request", json={"email": "not-an-email"})
        self.assertEqual(invalid_email.status_code, 422)


if __name__ == "__main__":
    unittest.main()
