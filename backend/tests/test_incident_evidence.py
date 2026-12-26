import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

from cryptography.fernet import Fernet
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.routes.auth import get_current_user
from app.api.routes.officer import router as officer_router
from app.api.routes.safety import router as safety_router
from app.core.config import settings
from app.core.config import Settings
from app.core.security import create_access_token, hash_password
from app.database.session import Base, get_db
from app.models import IncidentEvidence, IncidentEvidenceAudit, IncidentReport, OfficerAccess, User


class IncidentEvidenceApiTests(unittest.TestCase):
    def setUp(self):
        self.previous_key = settings.evidence_encryption_key
        self.previous_storage = settings.evidence_storage_dir
        self.previous_secret = settings.jwt_secret_key
        self.previous_environment = settings.environment
        settings.evidence_encryption_key = Fernet.generate_key().decode("ascii")
        settings.evidence_storage_dir = Path(tempfile.mkdtemp(prefix="incident-evidence-test-"))
        settings.jwt_secret_key = "test-only-signing-secret-long-enough-for-tests"
        settings.environment = "test"

        engine = create_engine(
            "sqlite+pysqlite:///:memory:",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(engine)
        self.sessions = sessionmaker(bind=engine, autoflush=False, autocommit=False)
        self.user = User(name="Reporter", email="reporter@example.test", password_hash=hash_password("ReporterPassword@123"))
        self.officer = User(name="Officer", email="officer@example.test", password_hash=hash_password("OfficerPassword@123"))
        with self.sessions() as db:
            db.add_all([self.user, self.officer])
            db.flush()
            db.add(OfficerAccess(user_id=self.officer.id, is_active=True))
            db.commit()
            self.user_id = self.user.id
            self.officer_id = self.officer.id
        self.user_token = create_access_token(self.user_id)
        self.officer_token = create_access_token(self.officer_id)
        self.client = self._make_client()

    def _make_client(self):
        app = FastAPI()

        def override_db():
            db = self.sessions()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_db
        app.include_router(safety_router)
        app.include_router(officer_router)
        return TestClient(app)

    def tearDown(self):
        self.client.close()
        settings.evidence_encryption_key = self.previous_key
        settings.evidence_storage_dir = self.previous_storage
        settings.jwt_secret_key = self.previous_secret
        settings.environment = self.previous_environment

    def test_multiple_uploads_retry_portal_restart_and_authorized_delete(self):
        user_headers = {"Authorization": f"Bearer {self.user_token}"}
        officer_headers = {"Authorization": f"Bearer {self.officer_token}"}
        request_id = "incident-request-001"
        payload = {
            "client_request_id": request_id,
            "incident_type": "Harassment",
            "description": "Incident details supplied by the reporter.",
            "occurred_at": datetime.now(timezone.utc).isoformat(),
        }
        created = self.client.post("/incidents", json=payload, headers=user_headers)
        self.assertEqual(created.status_code, 201, created.text)
        retried_create = self.client.post("/incidents", json=payload, headers=user_headers)
        self.assertEqual(retried_create.status_code, 200, retried_create.text)
        incident_id = created.json()["id"]
        self.assertEqual(retried_create.json()["id"], incident_id)

        attachments = [
            ("photo-a.jpg", b"\xff\xd8\xffimage-one", "image/jpeg"),
            ("photo-b.png", b"\x89PNG\r\n\x1a\nimage-two", "image/png"),
            ("clip.mp4", b"\x00\x00\x00\x18ftypisomvideo", "video/mp4"),
        ]
        uploaded = []
        captured_at = datetime.now(timezone.utc).isoformat()
        configured_key = settings.evidence_encryption_key
        settings.evidence_encryption_key = "invalid-key"
        failed_attempt = self.client.post(
            f"/incidents/{incident_id}/evidence",
            headers=user_headers,
            data={"captured_at": captured_at},
            files={"file": attachments[0]},
        )
        self.assertEqual(failed_attempt.status_code, 503)
        settings.evidence_encryption_key = configured_key
        for filename, content, mime in attachments:
            response = self.client.post(
                f"/incidents/{incident_id}/evidence",
                headers=user_headers,
                data={"captured_at": captured_at},
                files={"file": (filename, content, mime)},
            )
            self.assertEqual(response.status_code, 201, response.text)
            uploaded.append(response.json())

        retried_upload = self.client.post(
            f"/incidents/{incident_id}/evidence",
            headers=user_headers,
            data={"captured_at": captured_at},
            files={"file": attachments[0]},
        )
        self.assertEqual(retried_upload.status_code, 201, retried_upload.text)
        self.assertEqual(retried_upload.json()["id"], uploaded[0]["id"])
        with self.sessions() as db:
            self.assertEqual(len(db.scalars(select(IncidentEvidence)).all()), 3)

        listing = self.client.get("/officer/incidents", headers=officer_headers)
        self.assertEqual(listing.status_code, 200, listing.text)
        incident = next(item for item in listing.json()["items"] if item["id"] == incident_id)
        self.assertEqual({item["id"] for item in incident["evidence"]}, {item["id"] for item in uploaded})

        image = self.client.get(
            f"/officer/incidents/evidence/{uploaded[0]['id']}/content",
            headers=officer_headers,
        )
        self.assertEqual(image.status_code, 200, image.text)
        self.assertEqual(image.content, attachments[0][1])
        self.assertEqual(
            self.client.get("/officer/incidents", headers=user_headers).status_code,
            403,
        )
        self.assertEqual(
            self.client.delete(
                f"/officer/incidents/evidence/{uploaded[0]['id']}",
                headers=user_headers,
            ).status_code,
            403,
        )

        # Recreate the API client against the same database and storage directory.
        self.client.close()
        self.client = self._make_client()
        persisted = self.client.get("/officer/incidents", headers=officer_headers)
        self.assertEqual(persisted.status_code, 200, persisted.text)
        persisted_image = self.client.get(
            f"/officer/incidents/evidence/{uploaded[0]['id']}/content",
            headers=officer_headers,
        )
        self.assertEqual(persisted_image.content, attachments[0][1])

        deleted = self.client.delete(
            f"/officer/incidents/evidence/{uploaded[0]['id']}",
            headers=officer_headers,
        )
        self.assertEqual(deleted.status_code, 200, deleted.text)
        self.assertEqual(deleted.json()["status"], "deleted")
        self.assertEqual(
            self.client.get(
                f"/officer/incidents/evidence/{uploaded[0]['id']}/content",
                headers=officer_headers,
            ).status_code,
            404,
        )
        with self.sessions() as db:
            deleted_item = db.get(IncidentEvidence, uploaded[0]["id"])
            self.assertFalse((settings.evidence_storage_dir / f"incident-{deleted_item.storage_key}.enc").exists())
            actions = db.scalars(
                select(IncidentEvidenceAudit.action)
                .where(IncidentEvidenceAudit.evidence_id == uploaded[0]["id"])
                .order_by(IncidentEvidenceAudit.id)
            ).all()
            self.assertEqual(actions, ["viewed", "viewed", "delete_requested", "deleted"])

    def test_production_requires_explicit_absolute_evidence_volume(self):
        with self.assertRaises(ValueError):
            Settings(database_url="sqlite://", environment="production")
        with self.assertRaises(ValueError):
            Settings(database_url="sqlite://", environment="production", evidence_storage_dir=Path("relative/path"))
        valid = Settings(
            database_url="sqlite://", environment="production",
            evidence_storage_dir=settings.evidence_storage_dir,
        )
        self.assertTrue(valid.evidence_storage_dir.is_absolute())

    def test_reporter_cannot_upload_to_another_users_incident(self):
        other = User(name="Other", email="other@example.test", password_hash=hash_password("OtherPassword@123"))
        with self.sessions() as db:
            db.add(other)
            db.flush()
            incident = IncidentReport(
                user_id=other.id,
                incident_type="Theft",
                description="A sufficiently detailed incident description.",
                occurred_at=datetime.now(timezone.utc),
                status="recorded",
            )
            db.add(incident)
            db.commit()
            incident_id = incident.id
        response = self.client.post(
            f"/incidents/{incident_id}/evidence",
            headers={"Authorization": f"Bearer {self.user_token}"},
            data={"captured_at": datetime.now(timezone.utc).isoformat()},
            files={"file": ("photo.jpg", b"\xff\xd8\xffimage", "image/jpeg")},
        )
        self.assertEqual(response.status_code, 404)
