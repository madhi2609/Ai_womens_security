import tempfile
import base64
import hashlib
import hmac
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.routes.auth import get_current_user
from app.api.routes.safety import router as safety_router
from app.core.config import settings
from app.core.security import create_access_token, hash_password
from app.database.session import Base, get_db
from app.models import EmergencyContact, SOSAlert, SOSContactSmsDelivery, User
from app.services.sms_delivery import normalize_indian_mobile


class SOSSmsApiTests(unittest.TestCase):
    def setUp(self):
        self.settings_before = {
            key: getattr(settings, key)
            for key in (
                "jwt_secret_key", "environment", "development_mode", "sms_enabled",
                "sms_provider", "twilio_account_sid", "twilio_auth_token", "twilio_from_number",
                "sms_status_callback_url", "sms_development_test_mode", "sms_test_phone_numbers",
            )
        }
        settings.jwt_secret_key = "test-only-signing-secret-long-enough-for-tests"
        settings.environment = "production"
        settings.development_mode = False
        settings.sms_enabled = True
        settings.sms_provider = "twilio"
        settings.twilio_account_sid = "AC-test"
        settings.twilio_auth_token = "test-token"
        settings.twilio_from_number = "+15555550100"
        settings.sms_status_callback_url = "https://api.example.test/sos/sms/twilio-status"
        settings.sms_development_test_mode = False
        settings.sms_test_phone_numbers = ""

        self.engine = create_engine(
            "sqlite+pysqlite:///:memory:",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(self.engine)
        self.session_factory = sessionmaker(bind=self.engine, autoflush=False, autocommit=False)
        with self.session_factory() as db:
            self.user = User(
                name="Test account",
                email="sos-user@example.test",
                phone=None,
                password_hash=hash_password("TestPassword@123"),
            )
            self.other_user = User(
                name="Other account",
                email="sos-other@example.test",
                phone=None,
                password_hash=hash_password("OtherPassword@123"),
            )
            db.add_all([self.user, self.other_user])
            db.commit()
            self.user_id = self.user.id
            self.other_user_id = self.other_user.id

        app = FastAPI()

        def override_get_db():
            db = self.session_factory()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_get_db
        app.include_router(safety_router)
        self.client = TestClient(app)
        self.headers = {"Authorization": f"Bearer {create_access_token(self.user_id)}"}
        self.other_headers = {"Authorization": f"Bearer {create_access_token(self.other_user_id)}"}

    def tearDown(self):
        self.client.close()
        self.engine.dispose()
        for key, value in self.settings_before.items():
            setattr(settings, key, value)

    def add_contact(self, phone="+919876543210", name="Trusted contact", user_id=None, priority=1):
        with self.session_factory() as db:
            contact = EmergencyContact(
                user_id=user_id or self.user_id,
                name=name,
                phone=phone,
                priority=priority,
            )
            db.add(contact)
            db.commit()
            return contact.id

    def post_alert(self, client_request_id="sms-test-request-0001"):
        return self.client.post(
            "/sos/alerts",
            headers=self.headers,
            json={
                "client_request_id": client_request_id,
                "latitude": 12.9716,
                "longitude": 77.5946,
            },
        )

    def test_indian_mobile_validation_accepts_ten_digits_and_optional_country_prefix(self):
        self.assertEqual(normalize_indian_mobile("9876543210"), "+919876543210")
        self.assertEqual(normalize_indian_mobile("+919876543210"), "+919876543210")
        self.assertIsNone(normalize_indian_mobile("+911234567890"))

    def test_sos_recording_dispatches_configured_provider_sms(self):
        self.add_contact()
        with patch("app.services.sms_delivery.send_sms", return_value=("accepted", "SM-sos-test")) as send_sms:
            response = self.post_alert("device-sms-record-0001")
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["sms_status"], "accepted")
        self.assertEqual(response.json()["sms_deliveries"][0]["status"], "accepted")
        send_sms.assert_called_once()

    def test_resolve_endpoint_is_owner_scoped_and_persists_status(self):
        created = self.post_alert("sim-sos-resolve-0001")
        alert_id = created.json()["alert_id"]
        self.assertEqual(
            self.client.post(f"/sos/alerts/{alert_id}/resolve", headers=self.other_headers).status_code,
            404,
        )
        resolved = self.client.post(f"/sos/alerts/{alert_id}/resolve", headers=self.headers)
        self.assertEqual(resolved.status_code, 200)
        self.assertEqual(resolved.json()["status"], "resolved")
        with self.session_factory() as db:
            alert = db.scalar(select(SOSAlert).where(SOSAlert.id == alert_id))
            self.assertEqual(alert.status, "resolved")

    def test_alert_is_persisted_before_provider_send_and_body_has_location(self):
        self.add_contact()

        def provider(phone, body, idempotency_key):
            with self.session_factory() as db:
                alert = db.scalar(select(SOSAlert).where(SOSAlert.client_request_id == "sms-test-request-0001"))
                self.assertIsNotNone(alert)
                self.assertIn(f"Alert ID: {alert.id}", body)
                self.assertIn("Time (UTC):", body)
                self.assertIn("https://maps.google.com/?q=12.9716,77.5946", body)
                self.assertTrue(idempotency_key.startswith(f"sos-{alert.id}-contact-"))
            self.assertEqual(phone, "+919876543210")
            return "accepted", "SM-mocked-provider-id"

        with patch("app.services.sms_delivery.send_sms", side_effect=provider) as send:
            response = self.post_alert()

        self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(response.json()["sms_status"], "accepted")
        self.assertEqual(response.json()["sms_deliveries"][0]["status"], "accepted")
        send.assert_called_once()

    def test_missing_contacts_are_recorded_without_provider_calls(self):
        with patch("app.services.sms_delivery.send_sms") as send:
            response = self.post_alert()
        self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(response.json()["sms_status"], "no_contacts")
        self.assertEqual(response.json()["sms_deliveries"], [])
        send.assert_not_called()

    def test_invalid_legacy_phone_is_reported_without_provider_call(self):
        self.add_contact(phone="123")
        with patch("app.services.sms_delivery.send_sms") as send:
            response = self.post_alert()
        self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(response.json()["sms_deliveries"][0]["status"], "invalid_number")
        send.assert_not_called()

    def test_development_mode_blocks_real_provider_calls(self):
        self.add_contact()
        settings.environment = "development"
        settings.development_mode = True
        with patch("app.services.sms_delivery.send_sms") as send:
            response = self.post_alert()
        self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(response.json()["sms_status"], "blocked_development")
        send.assert_not_called()

    def test_development_test_mode_sends_only_to_backend_allowlisted_number(self):
        self.add_contact()
        settings.environment = "development"
        settings.development_mode = True
        settings.sms_development_test_mode = True
        settings.sms_test_phone_numbers = "+91 98765 43210"
        with patch("app.services.sms_delivery.send_sms", return_value=("accepted", "SM-test-sim")) as send:
            response = self.post_alert()
        self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(response.json()["sms_status"], "accepted")
        send.assert_called_once()
        self.assertEqual(send.call_args.args[0], "+919876543210")

    def test_provider_failure_and_timeout_are_persisted_per_contact(self):
        for priority, error in enumerate(
            (RuntimeError("provider_http_500"), RuntimeError("provider_timeout")),
            start=1,
        ):
            with self.subTest(error=str(error)):
                self.add_contact(
                    phone=f"+9198765432{10 + len(str(error))}", priority=priority
                )
                with patch("app.services.sms_delivery.send_sms", side_effect=error):
                    response = self.post_alert(f"sms-failure-{len(str(error))}-0001")
                self.assertEqual(response.status_code, 201, response.text)
                delivery = response.json()["sms_deliveries"][0]
                self.assertEqual(delivery["status"], "failed")
                self.assertEqual(delivery["error_code"], str(error))
                self.assertEqual(delivery["attempts"], 1)

    def test_each_contact_has_independent_result(self):
        self.add_contact(name="First")
        with self.session_factory() as db:
            db.add(EmergencyContact(user_id=self.user_id, name="Second", phone="+919999999999", priority=2))
            db.commit()
        with patch(
            "app.services.sms_delivery.send_sms",
            side_effect=[("accepted", "SM-one"), RuntimeError("provider_rejected")],
        ):
            response = self.post_alert()
        self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(response.json()["sms_status"], "partially_accepted")
        self.assertEqual([row["status"] for row in response.json()["sms_deliveries"]], ["accepted", "failed"])

    def test_retry_reuses_alert_and_duplicate_create_does_not_resend(self):
        self.add_contact()
        with patch(
            "app.services.sms_delivery.send_sms",
            side_effect=[RuntimeError("provider_timeout"), ("accepted", "SM-retried")],
        ) as send:
            first = self.post_alert()
            alert_id = first.json()["alert_id"]
            retried = self.client.post(f"/sos/alerts/{alert_id}/sms/retry", headers=self.headers)
            duplicate = self.post_alert()

        self.assertEqual(first.status_code, 201, first.text)
        self.assertEqual(retried.status_code, 200, retried.text)
        self.assertEqual(duplicate.status_code, 200, duplicate.text)
        self.assertEqual(duplicate.json()["alert_id"], alert_id)
        self.assertEqual(retried.json()["sms_deliveries"][0]["attempts"], 2)
        self.assertEqual(retried.json()["sms_deliveries"][0]["status"], "accepted")
        self.assertEqual(send.call_count, 2)
        with self.session_factory() as db:
            self.assertEqual(db.scalar(select(func.count(SOSAlert.id))), 1)
            self.assertEqual(db.scalar(select(func.count(SOSContactSmsDelivery.id))), 1)

    def test_authentication_and_alert_ownership_are_enforced(self):
        self.add_contact()
        with patch("app.services.sms_delivery.send_sms", return_value=("accepted", "SM-auth")):
            response = self.post_alert()
        alert_id = response.json()["alert_id"]
        self.assertEqual(self.client.get(f"/sos/alerts/{alert_id}/sms").status_code, 401)
        self.assertEqual(
            self.client.get(f"/sos/alerts/{alert_id}/sms", headers=self.other_headers).status_code,
            404,
        )
        self.assertEqual(
            self.client.post(f"/sos/alerts/{alert_id}/sms/retry", headers=self.other_headers).status_code,
            404,
        )

    def test_emergency_contacts_are_isolated_and_foreign_ids_cannot_be_changed(self):
        create = self.client.post(
            "/emergency-contacts",
            headers=self.headers,
            json={"name": "User A contact", "phone": "+919876543210"},
        )
        self.assertEqual(create.status_code, 201, create.text)
        contact_id = create.json()["id"]

        self.assertEqual(
            [row["name"] for row in self.client.get("/emergency-contacts", headers=self.headers).json()],
            ["User A contact"],
        )
        self.assertEqual(self.client.get("/emergency-contacts", headers=self.other_headers).json(), [])
        self.assertEqual(
            self.client.put(
                f"/emergency-contacts/{contact_id}",
                headers=self.other_headers,
                json={"name": "Stolen", "phone": "+919999999999"},
            ).status_code,
            404,
        )
        self.assertEqual(
            self.client.delete(f"/emergency-contacts/{contact_id}", headers=self.other_headers).status_code,
            404,
        )

    def test_sos_uses_only_authenticated_users_contacts(self):
        self.add_contact(phone="+919876543210", name="User A contact")
        self.add_contact(phone="+919999999999", name="User B contact", user_id=self.other_user_id)

        with patch("app.services.sms_delivery.send_sms", return_value=("accepted", "SM-user-scope")) as send:
            response = self.post_alert("sos-user-contact-scope-0001")

        self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(response.json()["emergency_contact_count"], 1)
        self.assertEqual([item["phone"] for item in response.json()["sms_deliveries"]], ["+919876543210"])
        self.assertEqual(send.call_args.args[0], "+919876543210")

    def test_signed_provider_delivery_receipt_updates_status(self):
        self.add_contact()
        with patch("app.services.sms_delivery.send_sms", return_value=("accepted", "SM-receipt")):
            response = self.post_alert()
        self.assertEqual(response.status_code, 201, response.text)
        fields = {
            "MessageSid": "SM-receipt",
            "MessageStatus": "delivered",
            "To": "+919876543210",
        }
        signed = settings.sms_status_callback_url + "".join(
            f"{key}{fields[key]}" for key in sorted(fields)
        )
        signature = base64.b64encode(
            hmac.new(settings.twilio_auth_token.encode(), signed.encode(), hashlib.sha1).digest()
        ).decode()
        receipt = self.client.post(
            "/sos/sms/twilio-status",
            data=fields,
            headers={"X-Twilio-Signature": signature},
        )
        self.assertEqual(receipt.status_code, 200, receipt.text)
        status_response = self.client.get(
            f"/sos/alerts/{response.json()['alert_id']}/sms", headers=self.headers
        )
        self.assertEqual(status_response.json()["sms_status"], "delivered")
        self.assertEqual(status_response.json()["sms_deliveries"][0]["status"], "delivered")

    def test_invalid_provider_receipt_signature_is_rejected(self):
        response = self.client.post(
            "/sos/sms/twilio-status",
            data={"MessageSid": "SM-invalid", "MessageStatus": "delivered", "To": "+919876543210"},
            headers={"X-Twilio-Signature": "invalid"},
        )
        self.assertEqual(response.status_code, 403)


if __name__ == "__main__":
    unittest.main()
