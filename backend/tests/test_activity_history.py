import unittest
from datetime import datetime, timezone

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.routes.activity import router as activity_router
from app.core.config import settings
from app.core.security import create_access_token, hash_password
from app.database.session import Base, get_db
from app.models import ActivityRecord, IncidentReport, SOSAlert, User


class ActivityHistoryTests(unittest.TestCase):
    def setUp(self):
        settings.jwt_secret_key = "test-only-signing-secret-long-enough-for-tests"
        self.engine = create_engine("sqlite+pysqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        Base.metadata.create_all(self.engine)
        self.factory = sessionmaker(bind=self.engine, autoflush=False, autocommit=False)
        with self.factory() as db:
            first = User(name="First", email="first@example.test", password_hash=hash_password("FirstPassword@123"))
            second = User(name="Second", email="second@example.test", password_hash=hash_password("SecondPassword@123"))
            db.add_all([first, second]); db.commit()
            self.user_id, self.other_id = first.id, second.id
            db.add_all([
                SOSAlert(user_id=first.id, client_request_id="request-first-0001", latitude=12.9, longitude=77.5, emergency_contacts_snapshot=[], status="recorded"),
                SOSAlert(user_id=second.id, client_request_id="request-second-01", latitude=None, longitude=None, emergency_contacts_snapshot=[], status="recorded"),
                ActivityRecord(user_id=first.id, activity_type="emergency_contact", description="Emergency contact added", status="added"),
            ]); db.commit()
        app = FastAPI()
        def override_db():
            db = self.factory()
            try: yield db
            finally: db.close()
        app.dependency_overrides[get_db] = override_db
        app.include_router(activity_router)
        self.client = TestClient(app)
        self.headers = {"Authorization": f"Bearer {create_access_token(self.user_id)}"}
        self.other_headers = {"Authorization": f"Bearer {create_access_token(self.other_id)}"}

    def tearDown(self):
        self.client.close(); self.engine.dispose()

    def test_authentication_ownership_filters_and_pagination(self):
        self.assertEqual(self.client.get("/api/activity-history").status_code, 401)
        own = self.client.get("/api/activity-history", headers=self.headers)
        foreign = self.client.get("/api/activity-history", headers=self.other_headers)
        self.assertEqual(own.status_code, 200, own.text)
        self.assertEqual(own.json()["total"], 2)
        self.assertEqual(foreign.json()["total"], 1)
        self.assertTrue(all("12.9" not in str(item) for item in foreign.json()["items"]))
        page = self.client.get("/api/activity-history?limit=1&offset=1", headers=self.headers).json()
        self.assertEqual(len(page["items"]), 1)
        filtered = self.client.get("/api/activity-history?activity_type=sos", headers=self.headers).json()
        self.assertEqual(filtered["total"], 1)
        date_filtered = self.client.get("/api/activity-history?date_from=2026-01-01T00:00:00Z", headers=self.headers).json()
        self.assertLessEqual(date_filtered["total"], 2)

    def test_foreground_usage_is_owned_and_closes_cleanly(self):
        started = self.client.post("/api/activity-history/usage", headers=self.headers, json={"action": "foreground", "foreground_seconds": 0})
        self.assertEqual(started.status_code, 200, started.text)
        session_id = started.json()["session_id"]
        denied = self.client.post("/api/activity-history/usage", headers=self.other_headers, json={"session_id": session_id, "action": "background", "foreground_seconds": 1})
        self.assertEqual(denied.status_code, 404)
        ended = self.client.post("/api/activity-history/usage", headers=self.headers, json={"session_id": session_id, "action": "logout", "foreground_seconds": 1})
        self.assertEqual(ended.status_code, 200, ended.text)
        history = self.client.get("/api/activity-history?activity_type=app_usage", headers=self.headers).json()
        self.assertEqual(history["total"], 1)
        self.assertEqual(history["items"][0]["status"], "ended")


if __name__ == "__main__":
    unittest.main()
