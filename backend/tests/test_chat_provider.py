import io
import json
import socket
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError
from urllib.request import Request

from app.core.config import settings
from app.services.chat_provider import ChatProviderError, _open_request, _upstream_error_message, generate_ai_reply


class FakeResponse:
    def __init__(self, payload):
        self.payload = json.dumps(payload).encode("utf-8")

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def read(self):
        return self.payload


class ChatProviderTests(unittest.TestCase):
    def setUp(self):
        self.old = (
            settings.ai_provider,
            settings.ai_api_key,
            settings.ai_model,
            settings.ai_connect_timeout_seconds,
            settings.ai_read_timeout_seconds,
            settings.ai_max_retries,
            settings.ai_retry_backoff_seconds,
            settings.ai_system_instruction,
        )
        settings.ai_provider = "groq"
        settings.ai_api_key = "mock-secret"
        settings.ai_model = "openai/gpt-oss-20b"
        settings.ai_connect_timeout_seconds = 7
        settings.ai_read_timeout_seconds = 17
        settings.ai_max_retries = 0
        settings.ai_retry_backoff_seconds = 0.5
        settings.ai_system_instruction = "Safety assistant test instructions."

    def tearDown(self):
        (
            settings.ai_provider,
            settings.ai_api_key,
            settings.ai_model,
            settings.ai_connect_timeout_seconds,
            settings.ai_read_timeout_seconds,
            settings.ai_max_retries,
            settings.ai_retry_backoff_seconds,
            settings.ai_system_instruction,
        ) = self.old

    def test_ai_configuration_diagnostic_returns_only_safe_metadata(self):
        diagnostic = settings.ai_api_key_diagnostic()
        self.assertEqual(
            diagnostic,
            {
                "provider": "groq",
                "present": True,
                "length": len("mock-secret"),
            },
        )
        self.assertNotIn("ai_api_key", diagnostic)
        self.assertNotIn("mock-secret", str(diagnostic))
        self.assertNotIn("value", diagnostic)

    @patch("app.services.chat_provider.build_opener")
    def test_connect_and_read_timeouts_are_configured_separately(self, mock_build_opener):
        settings.ai_connect_timeout_seconds = 7
        settings.ai_read_timeout_seconds = 19
        mock_build_opener.return_value.open.return_value = FakeResponse({})
        _open_request(Request("https://example.invalid/chat/completions"))
        handler = mock_build_opener.call_args.args[0]
        self.assertEqual(handler.read_timeout, 19)
        self.assertEqual(mock_build_opener.return_value.open.call_args.kwargs["timeout"], 7)

    @patch("app.services.chat_provider._open_request")
    def test_responses_api_request_includes_model_context_language_and_private_key(self, mock_urlopen):
        mock_urlopen.return_value = FakeResponse({
            "choices": [{"message": {"role": "assistant", "content": "A generated safety answer."}}]
        })
        history = [
            {"role": "user", "content": "I feel unsafe."},
            {"role": "assistant", "content": "Move toward a public place."},
            {"role": "user", "content": "What should I do next?"},
        ]

        answer = generate_ai_reply(history, "hi")

        self.assertEqual(answer, "A generated safety answer.")
        request = mock_urlopen.call_args.args[0]
        body = json.loads(request.data.decode("utf-8"))
        self.assertEqual(request.full_url, "https://api.groq.com/openai/v1/chat/completions")
        self.assertEqual(request.get_header("Authorization"), "Bearer mock-secret")
        self.assertEqual(settings.ai_connect_timeout_seconds, 7)
        self.assertEqual(settings.ai_read_timeout_seconds, 17)
        self.assertEqual(body["model"], "openai/gpt-oss-20b")
        self.assertEqual(body["max_tokens"], 700)
        self.assertIn("Hindi", body["messages"][0]["content"])
        self.assertEqual(body["messages"][1:], history)

    @patch("app.services.chat_provider._open_request")
    def test_missing_key_returns_configuration_error_without_network_request(self, mock_urlopen):
        settings.ai_api_key = ""
        with self.assertRaisesRegex(ChatProviderError, "AI_API_KEY") as error:
            generate_ai_reply([{"role": "user", "content": "Hi"}], "en")
        self.assertEqual(error.exception.status_code, 503)
        mock_urlopen.assert_not_called()

    @patch("app.services.chat_provider._open_request")
    def test_unsupported_provider_returns_configuration_error(self, mock_urlopen):
        settings.ai_provider = "openai"
        with self.assertRaisesRegex(ChatProviderError, "unsupported"):
            generate_ai_reply([{"role": "user", "content": "Hi"}], "en")
        mock_urlopen.assert_not_called()

    @patch("app.services.chat_provider._open_request")
    def test_invalid_credentials_have_actionable_message(self, mock_urlopen):
        body = io.BytesIO(b'{"error":{"type":"invalid_api_key"}}')
        mock_urlopen.side_effect = HTTPError("https://api.groq.com/openai/v1/chat/completions", 401, "Unauthorized", {}, body)
        with self.assertRaisesRegex(ChatProviderError, "Groq authentication failed") as error:
            generate_ai_reply([{"role": "user", "content": "Hi"}], "en")
        self.assertEqual(error.exception.status_code, 503)

    @patch("app.services.chat_provider._open_request")
    def test_cloudflare_edge_block_is_not_misreported_as_bad_credentials(self, mock_urlopen):
        body = io.BytesIO(b'{"error_code":1010,"error_name":"browser_signature_banned"}')
        mock_urlopen.side_effect = HTTPError("https://api.groq.com/openai/v1/chat/completions", 403, "Forbidden", {}, body)
        with self.assertRaisesRegex(ChatProviderError, "not an API-key authentication result") as error:
            generate_ai_reply([{"role": "user", "content": "Hi"}], "en")
        self.assertEqual(error.exception.status_code, 503)

    @patch("app.services.chat_provider._open_request")
    def test_gemini_uses_official_openai_compatible_endpoint_and_keeps_context(self, mock_urlopen):
        settings.ai_provider = "gemini"
        settings.ai_model = "gemini-3.5-flash-lite"
        mock_urlopen.return_value = FakeResponse({
            "choices": [{"message": {"role": "assistant", "content": "Vanakkam"}}]
        })
        answer = generate_ai_reply([
            {"role": "user", "content": "வணக்கம்"},
            {"role": "assistant", "content": "வணக்கம்!"},
            {"role": "user", "content": "நீங்கள் எப்படி இருக்கிறீர்கள்?"},
        ], "hi")
        request = mock_urlopen.call_args.args[0]
        body = json.loads(request.data.decode("utf-8"))
        self.assertEqual(answer, "Vanakkam")
        self.assertEqual(request.full_url, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions")
        self.assertEqual(request.get_header("Authorization"), "Bearer mock-secret")
        self.assertEqual(body["model"], "gemini-3.5-flash-lite")
        self.assertIn("Hindi", body["messages"][0]["content"])
        self.assertEqual(body["messages"][1:][0]["content"], "வணக்கம்")

    @patch("app.services.chat_provider._open_request")
    def test_gemini_auth_quota_and_model_errors_are_actionable(self, mock_urlopen):
        settings.ai_provider = "gemini"
        settings.ai_max_retries = 2
        scenarios = [
            (401, b'{"error":{"message":"API key not valid"}}', "Gemini authentication failed"),
            (429, b'{"error":{"status":"RESOURCE_EXHAUSTED","message":"Quota exceeded"}}', "Gemini usage quota"),
            (404, b'{"error":{"message":"model not found"}}', "Gemini model was not found"),
        ]
        for status_code, body, expected in scenarios:
            mock_urlopen.side_effect = HTTPError("https://generativelanguage.googleapis.com/", status_code, "upstream", {}, io.BytesIO(body))
            with self.subTest(status=status_code), self.assertRaisesRegex(ChatProviderError, expected):
                generate_ai_reply([{"role": "user", "content": "Hi"}], "en")
            mock_urlopen.assert_called_once()
            mock_urlopen.reset_mock()

    @patch("app.services.chat_provider.time.sleep")
    @patch("app.services.chat_provider._open_request")
    def test_temporary_503_and_429_retry_with_exponential_backoff(self, mock_request, mock_sleep):
        settings.ai_provider = "gemini"
        settings.ai_max_retries = 2
        first = HTTPError("https://generativelanguage.googleapis.com/", 503, "unavailable", {}, io.BytesIO(b'{"error":{"message":"temporarily unavailable"}}'))
        second = HTTPError("https://generativelanguage.googleapis.com/", 429, "rate limit", {}, io.BytesIO(b'{"error":{"message":"rate limit exceeded"}}'))
        mock_request.side_effect = [
            first,
            second,
            FakeResponse({"choices": [{"message": {"content": "recovered"}}]}),
        ]
        self.assertEqual(generate_ai_reply([{"role": "user", "content": "Hi"}], "en"), "recovered")
        self.assertEqual(mock_request.call_count, 3)
        self.assertEqual([call.args[0] for call in mock_sleep.call_args_list], [0.5, 1.0])

    @patch("app.services.chat_provider.time.sleep")
    @patch("app.services.chat_provider._open_request")
    def test_timeout_retry_limit_is_two_and_no_extra_attempt_follows(self, mock_request, mock_sleep):
        settings.ai_max_retries = 2
        mock_request.side_effect = [TimeoutError(), URLError(socket.timeout("read timed out")), TimeoutError()]
        with self.assertRaisesRegex(ChatProviderError, "after 3 attempts"):
            generate_ai_reply([{"role": "user", "content": "Hi"}], "en")
        self.assertEqual(mock_request.call_count, 3)
        self.assertEqual([call.args[0] for call in mock_sleep.call_args_list], [0.5, 1.0])

    def test_upstream_errors_accept_objects_lists_plain_text_and_invalid_json(self):
        cases = [
            (b'{"error":{"message":"bad request","code":"INVALID_ARGUMENT"}}', "bad request"),
            (b'[{"error":{"detail":{"message":"nested failure"}}}]', "nested failure"),
            (b'upstream says unavailable', "upstream says unavailable"),
            (b'{not valid json', "{not valid json"),
            (b'', "No upstream error detail provided."),
            (b'{"unrelated":true}', "No upstream error detail provided."),
        ]
        for body, expected_diagnostic in cases:
            error = HTTPError(
                "https://generativelanguage.googleapis.com/",
                400,
                "Bad Request",
                {},
                io.BytesIO(body),
            )
            with self.subTest(body=body), self.assertLogs("app.services.chat_provider", level="WARNING") as captured:
                mapped = _upstream_error_message(error, "gemini", model="gemini-3.5-flash-lite", duration_ms=12)
            self.assertEqual(mapped.status_code, 502)
            self.assertIn(expected_diagnostic, " ".join(captured.output))

    def test_upstream_diagnostics_redact_bearer_secrets(self):
        secret = "AIza1234567890abcdefghijklmnopqrstuvwxyz"
        error = HTTPError(
            "https://generativelanguage.googleapis.com/",
            500,
            "Internal Server Error",
            {},
            io.BytesIO(("Bearer " + secret).encode()),
        )
        with self.assertLogs("app.services.chat_provider", level="WARNING") as captured:
            _upstream_error_message(error, "gemini", model="gemini-3.5-flash-lite", duration_ms=1)
        self.assertNotIn(secret, " ".join(captured.output))
        self.assertIn("[redacted]", " ".join(captured.output))

    @patch("app.services.chat_provider._open_request")
    def test_quota_and_rate_limit_errors_are_distinguished(self, mock_urlopen):
        quota = io.BytesIO(b'{"error":{"code":"insufficient_quota"}}')
        mock_urlopen.side_effect = HTTPError("https://api.groq.com/openai/v1/chat/completions", 429, "Quota", {}, quota)
        with self.assertRaisesRegex(ChatProviderError, "usage quota") as error:
            generate_ai_reply([{"role": "user", "content": "Hi"}], "en")
        self.assertEqual(error.exception.status_code, 503)

        rate_limit = io.BytesIO(b'{"error":{"code":"rate_limit_exceeded"}}')
        mock_urlopen.side_effect = HTTPError("https://api.groq.com/openai/v1/chat/completions", 429, "Rate limited", {}, rate_limit)
        with self.assertRaisesRegex(ChatProviderError, "rate limiting") as error:
            generate_ai_reply([{"role": "user", "content": "Hi"}], "en")
        self.assertEqual(error.exception.status_code, 429)

        free_tier = io.BytesIO(
            b'{"error":{"message":"Daily free tier limit reached"}}'
        )
        mock_urlopen.side_effect = HTTPError(
            "https://api.groq.com/openai/v1/chat/completions",
            429,
            "Free tier limit",
            {},
            free_tier,
        )
        with self.assertRaisesRegex(ChatProviderError, "usage quota") as error:
            generate_ai_reply([{"role": "user", "content": "Hi"}], "en")
        self.assertEqual(error.exception.status_code, 503)

    @patch("app.services.chat_provider._open_request", side_effect=TimeoutError())
    def test_response_timeout_has_useful_message_and_makes_one_request(self, mock_urlopen):
        with self.assertRaisesRegex(ChatProviderError, "timed out") as error:
            generate_ai_reply([{"role": "user", "content": "Hi"}], "en")
        self.assertEqual(error.exception.status_code, 504)
        mock_urlopen.assert_called_once()

    @patch("app.services.chat_provider._open_request", side_effect=URLError(socket.timeout("connect timed out")))
    def test_connection_timeout_is_reported_separately(self, mock_urlopen):
        with self.assertRaisesRegex(ChatProviderError, "Could not connect to Groq") as error:
            generate_ai_reply([{"role": "user", "content": "Hi"}], "en")
        self.assertEqual(error.exception.status_code, 504)
        mock_urlopen.assert_called_once()

    @patch("app.services.chat_provider._open_request", side_effect=URLError("offline"))
    def test_network_failure_has_useful_message(self, _mock_urlopen):
        with self.assertRaisesRegex(ChatProviderError, "Could not reach the Groq API") as error:
            generate_ai_reply([{"role": "user", "content": "Hi"}], "en")
        self.assertEqual(error.exception.status_code, 502)


if __name__ == "__main__":
    unittest.main()
