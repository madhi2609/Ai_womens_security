import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

import jwt
from cryptography.fernet import Fernet
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.routes.auth import get_current_user
from app.api.routes.officer import get_current_officer, router as officer_router
from app.api.routes.safety import router as safety_router
from app.core.config import settings
from app.core.security import create_access_token, hash_password
from app.database.session import Base, get_db
from app.models import OfficerAccess, OfficerEvidenceAudit, SOSEvidence, SOSAlert, User


class OfficerEvidenceApiTests(unittest.TestCase):
    def setUp(self):
        self.previous_key = settings.evidence_encryption_key
        self.previous_storage = settings.evidence_storage_dir
        self.previous_jwt_secret = settings.jwt_secret_key
        settings.evidence_encryption_key = Fernet.generate_key().decode("ascii")
        settings.evidence_storage_dir = Path(tempfile.mkdtemp(prefix="safesteps-evidence-"))
        settings.jwt_secret_key = "test-only-signing-secret-long-enough-for-tests"

        engine = create_engine(
            "sqlite+pysqlite:///:memory:",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(engine)
        self.session_factory = sessionmaker(bind=engine, autoflush=False, autocommit=False)

        self.user = User(
            name="Ordinary user",
            email="user@example.test",
            phone=None,
            password_hash=hash_password("OrdinaryPassword@123"),
        )
        self.officer = User(
            name="Indian Rescue Commander",
            email="indianrescuecommander@gmail.com",
            phone=None,
            password_hash=hash_password("OfficerPassword@123"),
        )
        with self.session_factory() as db:
            db.add_all([self.user, self.officer])
            db.flush()
            db.add(OfficerAccess(user_id=self.officer.id, is_active=True))
            self.alert = SOSAlert(
                user_id=self.user.id,
                client_request_id="test-sos-request-0001",
                latitude=12.9716,
                longitude=77.5946,
                accuracy_meters=5,
                emergency_contacts_snapshot=[],
                status="recorded",
                created_at=datetime.now(timezone.utc),
            )
            db.add(self.alert)
            db.commit()
            self.user_id = self.user.id
            self.officer_id = self.officer.id
            self.alert_id = self.alert.id

        app = FastAPI()

        def override_get_db():
            db = self.session_factory()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_get_db
        app.include_router(officer_router)
        app.include_router(safety_router)
        self.client = TestClient(app)
        self.user_token = create_access_token(self.user_id)
        self.officer_token = create_access_token(self.officer_id)

    def tearDown(self):
        self.client.close()
        settings.evidence_encryption_key = self.previous_key
        settings.evidence_storage_dir = self.previous_storage
        settings.jwt_secret_key = self.previous_jwt_secret

    def test_ordinary_account_is_denied_officer_login_and_endpoints(self):
        login = self.client.post(
            "/officer/login",
            json={"identifier": "user@example.test", "password": "OrdinaryPassword@123"},
        )
        self.assertEqual(login.status_code, 403)
        self.assertEqual(
            self.client.get(
                "/officer/evidence",
                headers={"Authorization": f"Bearer {self.user_token}"},
            ).status_code,
            403,
        )

    def test_interrupted_upload_retry_does_not_create_duplicate_evidence(self):
        payload = b"\x00\x00\x00\x18ftypisom" + b"retry-video-payload"
        headers = {"Authorization": f"Bearer {self.user_token}"}
        first_upload = self.client.post(
            f"/officer/sos/{self.alert_id}/evidence",
            headers=headers,
            files={"file": ("sos-evidence.mp4", payload, "video/mp4")},
        )
        self.assertEqual(first_upload.status_code, 201, first_upload.text)

        retried_upload = self.client.post(
            f"/officer/sos/{self.alert_id}/evidence",
            headers=headers,
            files={"file": ("sos-evidence.mp4", payload, "video/mp4")},
        )
        self.assertEqual(retried_upload.status_code, 201, retried_upload.text)
        self.assertEqual(retried_upload.json()["id"], first_upload.json()["id"])

        listing = self.client.get(
            "/officer/evidence",
            headers={"Authorization": f"Bearer {self.officer_token}"},
        )
        self.assertEqual(listing.status_code, 200, listing.text)
        self.assertEqual(listing.json()["total"], 1)
        self.assertEqual(listing.json()["stored_count"], 1)
        self.assertEqual(listing.json()["items"][0]["sos_alert_id"], self.alert_id)

        with self.session_factory() as db:
            records = db.scalars(
                select(SOSEvidence).where(SOSEvidence.sos_alert_id == self.alert_id)
            ).all()
            self.assertEqual(len(records), 1)

    def test_officer_can_login_list_stream_and_delete_encrypted_evidence(self):
        login = self.client.post(
            "/officer/login",
            json={
                "identifier": "Indian Rescue Commander",
                "password": "OfficerPassword@123",
            },
        )
        self.assertEqual(login.status_code, 200)
        token = login.json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}
        self.assertEqual(self.client.get("/officer/portal", headers=headers).status_code, 200)
        invalid_login = self.client.post(
            "/officer/login",
            json={"identifier": "Indian Rescue Commander", "password": "incorrect-password"},
        )
        self.assertEqual(invalid_login.status_code, 401)

        payload = b"\x00\x00\x00\x18ftypisom" + b"test-video-payload"
        uploaded = self.client.post(
            f"/officer/sos/{self.alert_id}/evidence",
            headers={"Authorization": f"Bearer {self.user_token}"},
            files={"file": ("sos-evidence.mp4", payload, "video/mp4")},
        )
        self.assertEqual(uploaded.status_code, 201, uploaded.text)
        evidence_id = uploaded.json()["id"]
        ordinary_headers = {"Authorization": f"Bearer {self.user_token}"}
        self.assertEqual(
            self.client.get(
                f"/officer/evidence/{evidence_id}/content",
                headers=ordinary_headers,
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.delete(
                f"/officer/evidence/{evidence_id}",
                headers=ordinary_headers,
            ).status_code,
            403,
        )
        record = self.client.get("/officer/evidence", headers=headers).json()
        self.assertEqual(record["stored_count"], 1)
        self.assertEqual(record["items"][0]["sos_alert_id"], self.alert_id)

        with self.session_factory() as db:
            evidence = db.get(SOSEvidence, evidence_id)
            stored_path = settings.evidence_storage_dir / f"{evidence.storage_key}.enc"
            self.assertNotEqual(stored_path.read_bytes(), payload)

        content = self.client.get(
            f"/officer/evidence/{evidence_id}/content", headers=headers
        )
        self.assertEqual(content.status_code, 200)
        self.assertEqual(content.content, payload)

        deleted = self.client.delete(
            f"/officer/evidence/{evidence_id}", headers=headers
        )
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(deleted.json()["status"], "deleted")
        self.assertEqual(
            self.client.get(
                f"/officer/evidence/{evidence_id}/content", headers=headers
            ).status_code,
            404,
        )
        with self.session_factory() as db:
            actions = db.scalars(
                select(OfficerEvidenceAudit.action).order_by(OfficerEvidenceAudit.id)
            ).all()
            self.assertEqual(actions, ["viewed", "deleted"])

    def test_sos_is_recorded_without_location_when_permission_or_gps_is_unavailable(self):
        self.client.app.dependency_overrides[get_current_user] = lambda: self.user
        response = self.client.post(
            "/sos/alerts",
            json={"client_request_id": "sos-without-gps-0001"},
        )
        self.assertEqual(response.status_code, 201, response.text)
        self.assertTrue(response.json()["accepted"])
        self.assertIn("No emergency services were contacted by the backend", response.json()["message"])

        with self.session_factory() as db:
            alert = db.scalar(
                select(SOSAlert).where(
                    SOSAlert.client_request_id == "sos-without-gps-0001"
                )
            )
            self.assertIsNotNone(alert)
            self.assertEqual(alert.user_id, self.user_id)
            self.assertIsNone(alert.latitude)
            self.assertIsNone(alert.longitude)
            self.assertIsNotNone(alert.created_at)

        uploaded = self.client.post(
            f"/officer/sos/{alert.id}/evidence",
            headers={"Authorization": f"******"},
            files={
                "file": (
                    "sos-without-gps.mp4",
                    b"\x00\x00\x00\x18ftypisomtest-video",
                    "video/mp4",
                )
            },
        )
        self.assertEqual(uploaded.status_code, 201, uploaded.text)
        self.client.app.dependency_overrides.pop(get_current_user, None)
        self.client.app.dependency_overrides[get_current_officer] = lambda: self.officer
        evidence = self.client.get(
            "/officer/evidence",
            headers={"Authorization": f"******"},
        )
        self.assertEqual(evidence.status_code, 200, evidence.text)
        record = next(
            item
            for item in evidence.json()["items"]
            if item["sos_alert_id"] == alert.id
        )
        self.assertIsNone(record["latitude"])
        self.assertIsNone(record["longitude"])

    def test_sos_rejects_incomplete_location_coordinate_pair(self):
        self.client.app.dependency_overrides[get_current_user] = lambda: self.user
        response = self.client.post(
            "/sos/alerts",
            json={
                "client_request_id": "sos-incomplete-gps-0001",
                "latitude": 12.9716,
            },
        )
        self.assertEqual(response.status_code, 422)

    def test_unauthorized_upload_and_invalid_video_are_rejected(self):
        unauthorized = self.client.post(
            f"/officer/sos/{self.alert_id}/evidence",
            headers={"Authorization": f"Bearer {self.officer_token}"},
            files={"file": ("evidence.mp4", b"\x00\x00\x00\x18ftypisom", "video/mp4")},
        )
        self.assertEqual(unauthorized.status_code, 404)

        invalid = self.client.post(
            f"/officer/sos/{self.alert_id}/evidence",
            headers={"Authorization": f"Bearer {self.user_token}"},
            files={"file": ("evidence.mp4", b"not a video file", "video/mp4")},
        )
        self.assertEqual(invalid.status_code, 415)

    def test_expired_officer_token_is_rejected(self):
        expired = jwt.encode(
            {
                "sub": str(self.officer_id),
                "iat": datetime.now(timezone.utc) - timedelta(hours=2),
                "exp": datetime.now(timezone.utc) - timedelta(hours=1),
            },
            settings.jwt_secret_key,
            algorithm="HS256",
        )
        response = self.client.get(
            "/officer/evidence",
            headers={"Authorization": f"Bearer {expired}"},
        )
        self.assertEqual(response.status_code, 401)


if __name__ == "__main__":
    unittest.main()
