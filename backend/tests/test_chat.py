import unittest
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.routes.auth import get_current_user
from app.api.routes.chat import router as chat_router, _user_requests
from app.core.config import settings
from app.core.security import create_access_token, hash_password
from app.database.session import Base, get_db
from app.models import ChatConversation, User
from app.services.chat_provider import ChatProviderError


class ChatApiTests(unittest.TestCase):
    def setUp(self):
        self.settings_before = settings.ai_requests_per_hour
        self.provider_before = settings.ai_provider
        self.api_key_before = settings.ai_api_key
        settings.jwt_secret_key = "test-only-signing-secret-long-enough-for-tests"
        settings.ai_requests_per_hour = 20
        settings.ai_provider = "groq"
        settings.ai_api_key = "test-api-key"
        self.engine = create_engine("sqlite+pysqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        Base.metadata.create_all(self.engine)
        self.factory = sessionmaker(bind=self.engine, autoflush=False, autocommit=False)
        with self.factory() as db:
            self.user = User(name="Chat user", email="chat@example.test", password_hash=hash_password("ChatPassword@123"))
            self.other = User(name="Other", email="other-chat@example.test", password_hash=hash_password("OtherPassword@123"))
            db.add_all([self.user, self.other])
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
        app.include_router(chat_router)
        self.client = TestClient(app)
        self.headers = {"Authorization": f"Bearer {create_access_token(self.user_id)}"}
        self.other_headers = {"Authorization": f"Bearer {create_access_token(self.other_id)}"}
        _user_requests.clear()

    def tearDown(self):
        self.client.close()
        self.engine.dispose()
        settings.ai_requests_per_hour = self.settings_before
        settings.ai_provider = self.provider_before
        settings.ai_api_key = self.api_key_before

    def test_authentication_and_private_conversation_history(self):
        self.assertEqual(self.client.get("/chat/conversations").status_code, 401)
        own = self.client.post("/chat/conversations", headers=self.headers)
        foreign = self.client.post("/chat/conversations", headers=self.other_headers)
        self.assertEqual(own.status_code, 201, own.text)
        self.assertEqual(foreign.status_code, 201, foreign.text)
        self.assertEqual([item["id"] for item in self.client.get("/chat/conversations", headers=self.headers).json()["items"]], [own.json()["id"]])
        self.assertEqual(self.client.get(f"/chat/conversations/{foreign.json()['id']}", headers=self.headers).status_code, 404)
        self.assertEqual(self.client.delete(f"/chat/conversations/{foreign.json()['id']}", headers=self.headers).status_code, 404)
        self.assertEqual(self.client.get(f"/chat/conversations/{foreign.json()['id']}", headers=self.other_headers).status_code, 200)

    def test_ai_responses_use_previous_context_and_are_saved_in_history(self):
        conversation = self.client.post("/chat/conversations", headers=self.headers).json()
        with patch("app.api.routes.chat.generate_ai_reply", side_effect=["First answer", "Follow-up answer"]) as generate:
            first = self.client.post(f"/chat/conversations/{conversation['id']}/messages", headers=self.headers, json={"message": "I feel unsafe", "language": "en"})
            second = self.client.post(f"/chat/conversations/{conversation['id']}/messages", headers=self.headers, json={"message": "What next?", "language": "en"})
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual([m["role"] for m in first.json()], ["user", "assistant"])
        self.assertEqual(second.json()[1]["content"], "Follow-up answer")
        self.assertEqual(generate.call_args_list[0].args, ([{"role": "user", "content": "I feel unsafe"}], "en"))
        self.assertEqual(generate.call_args_list[1].args, ([
            {"role": "user", "content": "I feel unsafe"},
            {"role": "assistant", "content": "First answer"},
            {"role": "user", "content": "What next?"},
        ], "en"))
        history = self.client.get(f"/chat/conversations/{conversation['id']}", headers=self.headers).json()
        self.assertEqual(len(history["messages"]), 4)

    def test_ai_reply_is_saved_in_selected_language_conversation(self):
        conversation = self.client.post("/chat/conversations", headers=self.headers).json()
        with patch("app.api.routes.chat.generate_ai_reply", return_value="AI answer in Tamil"):
            response = self.client.post(f"/chat/conversations/{conversation['id']}/messages", headers=self.headers, json={"message": "Need advice", "language": "hi"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()[1]["content"], "AI answer in Tamil")
        history = self.client.get(f"/chat/conversations/{conversation['id']}", headers=self.headers).json()
        self.assertEqual(len(history["messages"]), 2)

    def test_delete_all_history_only_deletes_current_users_data(self):
        own = self.client.post("/chat/conversations", headers=self.headers).json()
        foreign = self.client.post("/chat/conversations", headers=self.other_headers).json()
        with patch("app.api.routes.chat.generate_ai_reply", return_value="Private answer"):
            saved = self.client.post(f"/chat/conversations/{own['id']}/messages", headers=self.headers, json={"message": "Private question", "language": "en"})
        self.assertEqual(saved.status_code, 200)
        self.assertEqual(self.client.delete("/chat/conversations", headers=self.headers).status_code, 204)
        self.assertEqual(self.client.get("/chat/conversations", headers=self.headers).json()["items"], [])
        self.assertEqual(self.client.get(f"/chat/conversations/{foreign['id']}", headers=self.other_headers).status_code, 200)

    def test_validation_rate_limit_and_delete_history(self):
        conversation = self.client.post("/chat/conversations", headers=self.headers).json()
        self.assertEqual(self.client.post(f"/chat/conversations/{conversation['id']}/messages", headers=self.headers, json={"message": "  ", "language": "en"}).status_code, 422)
        self.assertEqual(self.client.post(f"/chat/conversations/{conversation['id']}/messages", headers=self.headers, json={"message": "x" * 1001, "language": "en"}).status_code, 422)
        self.assertEqual(self.client.post(f"/chat/conversations/{conversation['id']}/messages", headers=self.headers, json={"message": "Hello", "language": "fr"}).status_code, 422)
        self.assertEqual(self.client.post(f"/chat/conversations/{conversation['id']}/messages", headers=self.headers, json={"message": "Hello", "language": "ta"}).status_code, 422)
        settings.ai_requests_per_hour = 1
        with patch("app.api.routes.chat.generate_ai_reply", return_value="Answer"):
            self.assertEqual(self.client.post(f"/chat/conversations/{conversation['id']}/messages", headers=self.headers, json={"message": "Hello", "language": "en"}).status_code, 200)
            self.assertEqual(self.client.post(f"/chat/conversations/{conversation['id']}/messages", headers=self.headers, json={"message": "Again", "language": "en"}).status_code, 429)
        deleted = self.client.delete(f"/chat/conversations/{conversation['id']}", headers=self.headers)
        self.assertEqual(deleted.status_code, 204)
        with self.factory() as db:
            self.assertEqual(db.scalar(select(func.count()).select_from(ChatConversation)), 0)

    def test_provider_failures_are_returned_and_not_saved_as_fake_answers(self):
        conversation = self.client.post("/chat/conversations", headers=self.headers).json()
        with patch(
            "app.api.routes.chat.generate_ai_reply",
            side_effect=ChatProviderError("provider unavailable", 502),
        ):
            response = self.client.post(
                f"/chat/conversations/{conversation['id']}/messages",
                headers=self.headers,
                json={"message": "Need advice", "language": "en", "client_message_id": "failed-request-1"},
            )
        self.assertEqual(response.status_code, 502)
        self.assertEqual(response.json()["detail"], "provider unavailable")
        history = self.client.get(
            f"/chat/conversations/{conversation['id']}", headers=self.headers
        ).json()
        self.assertEqual(len(history["messages"]), 1)
        self.assertEqual(history["messages"][0]["status"], "failed")


    def test_general_prompt_and_preset_are_sent_to_ai_and_saved(self):
        conversation = self.client.post("/chat/conversations", headers=self.headers).json()
        prompt = "Explain Python recursion with a small example"
        with patch("app.api.routes.chat.generate_ai_reply", return_value="A generated explanation") as generate:
            response = self.client.post(f"/chat/conversations/{conversation['id']}/messages", headers=self.headers, json={"message": prompt, "language": "en", "client_message_id": "preset-1"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(generate.call_args.args[0], [{"role": "user", "content": prompt}])
        self.assertEqual([message["content"] for message in response.json()], [prompt, "A generated explanation"])

    def test_retry_id_is_idempotent_and_failed_message_can_retry(self):
        conversation = self.client.post("/chat/conversations", headers=self.headers).json()
        url = f"/chat/conversations/{conversation['id']}/messages"
        payload = {"message": "தமிழில் விளக்கவும்", "language": "hi", "client_message_id": "retry-1"}
        with patch("app.api.routes.chat.generate_ai_reply", side_effect=[ChatProviderError("offline", 502), "விளக்கம்"]) as generate:
            failed = self.client.post(url, headers=self.headers, json=payload)
            retried = self.client.post(url, headers=self.headers, json=payload)
            duplicate = self.client.post(url, headers=self.headers, json=payload)
        self.assertEqual(failed.status_code, 502)
        self.assertEqual(retried.status_code, 200)
        self.assertEqual(duplicate.status_code, 200)
        self.assertEqual(generate.call_count, 2)
        history = self.client.get(f"/chat/conversations/{conversation['id']}", headers=self.headers).json()
        self.assertEqual([m["role"] for m in history["messages"]], ["user", "assistant"])
        self.assertEqual(history["messages"][0]["status"], "completed")

    def test_rename_pagination_and_owner_isolation(self):
        own = [self.client.post("/chat/conversations", headers=self.headers).json() for _ in range(3)]
        foreign = self.client.post("/chat/conversations", headers=self.other_headers).json()
        page = self.client.get("/chat/conversations?limit=2&offset=1", headers=self.headers).json()
        self.assertEqual((page["total"], page["limit"], page["offset"]), (3, 2, 1))
        response = self.client.patch(f"/chat/conversations/{own[0]['id']}", headers=self.headers, json={"title": "Programming help"})
        self.assertEqual(response.json()["title"], "Programming help")
        self.assertEqual(self.client.patch(f"/chat/conversations/{foreign['id']}", headers=self.headers, json={"title": "Intrusion"}).status_code, 404)

if __name__ == "__main__":
    unittest.main()
