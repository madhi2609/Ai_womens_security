import json
import http.client
import logging
import re
import socket
import time
from collections.abc import Mapping
from urllib.error import HTTPError, URLError
from urllib.request import HTTPSHandler, Request, build_opener

from app.core.config import settings

logger = logging.getLogger(__name__)

_CHAT_COMPLETIONS_URLS = {
    "groq": "https://api.groq.com/openai/v1/chat/completions",
    "gemini": "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
}
_LANGUAGE_NAMES = {"en": "English", "hi": "Hindi", "kn": "Kannada"}


class ChatProviderError(Exception):
    def __init__(self, message: str, status_code: int = 502, category: str = "provider"):
        super().__init__(message)
        self.status_code = status_code
        self.category = category


class _SeparateTimeoutHTTPSHandler(HTTPSHandler):
    """Apply the connect timeout during connect and read timeout after headers."""

    def __init__(self, read_timeout: float):
        super().__init__()
        self.read_timeout = read_timeout

    def https_open(self, request):
        read_timeout = self.read_timeout

        class ReadTimeoutConnection(http.client.HTTPSConnection):
            def getresponse(self):
                response = super().getresponse()
                response_socket = self.sock
                if response_socket is None and response.fp is not None:
                    response_socket = getattr(getattr(response.fp, "raw", None), "_sock", None)
                if response_socket is not None:
                    response_socket.settimeout(read_timeout)
                return response

        return self.do_open(
            ReadTimeoutConnection,
            request,
            context=self._context,
        )


def _open_request(request: Request):
    handler = _SeparateTimeoutHTTPSHandler(settings.ai_read_timeout_seconds)
    opener = build_opener(handler)
    return opener.open(request, timeout=settings.ai_connect_timeout_seconds)


def _error_fields(value) -> tuple[str, str]:
    """Extract code/message from irregular JSON without assuming a shape."""
    if isinstance(value, Mapping):
        code = ""
        message = ""
        for key, item in value.items():
            normalized = str(key).lower()
            if normalized in {"code", "type", "status", "error_code", "reason"} and isinstance(item, (str, int, float)):
                code = code or str(item)
            elif normalized in {"message", "detail", "error_description", "description"} and isinstance(item, str):
                message = message or item
        for item in value.values():
            if isinstance(item, (Mapping, list)):
                nested_code, nested_message = _error_fields(item)
                code = code or nested_code
                message = message or nested_message
        return code.lower(), message
    if isinstance(value, list):
        for item in value:
            code, message = _error_fields(item)
            if code or message:
                return code, message
    return "", ""


def _safe_upstream_message(value: str, sensitive_values: list[str] | None = None) -> str:
    for sensitive in sorted((item for item in (sensitive_values or []) if item), key=len, reverse=True):
        value = value.replace(sensitive, "[redacted user content]")
    value = re.sub(r"(?i)bearer\s+\S+", "Bearer [redacted]", value)
    value = re.sub(r"(?i)(?:api[_ -]?key|authorization)\s*[:=]\s*\S+", "[redacted credential]", value)
    value = re.sub(r"(?i)(?:AIza|gsk_)[A-Za-z0-9_-]{12,}", "[redacted]", value)
    value = re.sub(r"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b", "[redacted email]", value, flags=re.I)
    value = re.sub(r"(?<!\w)\+?[0-9][0-9 ()-]{8,}[0-9](?!\w)", "[redacted phone]", value)
    value = re.sub(r"[\r\n\t]+", " ", value)
    value = re.sub(r"\s{2,}", " ", value).strip()
    return value[:240]


def _upstream_error_message(
    error: HTTPError,
    provider: str,
    *,
    model: str = "unknown",
    duration_ms: int = 0,
    sensitive_values: list[str] | None = None,
) -> ChatProviderError:
    status_code = getattr(error, "code", None)
    try:
        body = error.read()
        text_body = body.decode("utf-8", errors="replace").strip() if body else ""
        try:
            payload = json.loads(text_body) if text_body else None
            parsed_json = bool(text_body)
        except (json.JSONDecodeError, TypeError, ValueError):
            payload = None
            parsed_json = False
        code, upstream_message = _error_fields(payload)
        if not upstream_message and text_body and not parsed_json:
            upstream_message = text_body
    except Exception:
        # A broken/unreadable error body must not replace the original HTTP status.
        code, upstream_message = "", ""

    try:
        normalized_status = int(status_code) if status_code is not None else 0
    except (TypeError, ValueError):
        normalized_status = 0
    upstream_message_lower = upstream_message.lower()
    safe_message = _safe_upstream_message(upstream_message, sensitive_values) or "No upstream error detail provided."

    provider_name = "Gemini" if provider == "gemini" else "Groq"
    if provider == "groq" and isinstance(payload, Mapping) and (
        payload.get("cloudflare_error")
        or payload.get("error_code") == 1010
        or payload.get("error_name") == "browser_signature_banned"
    ):
        return ChatProviderError(
            "Groq's edge network blocked this backend request (Cloudflare Error 1010). This is not an API-key authentication result; contact the network/site owner or run the backend from an allowed network.",
            503,
            "edge_block",
        )
    if normalized_status in (401, 403) or "api key not valid" in upstream_message_lower or "invalid api key" in upstream_message_lower:
        category = "authentication"
        public_message = f"{provider_name} authentication failed. Check that AI_API_KEY in backend/.env is a valid {provider_name} API key and has the required API access."
        public_status = 503
    elif normalized_status == 402 or (
        normalized_status == 429
        and any(
            marker in f"{code} {upstream_message_lower}"
            for marker in (
                "quota",
                "resource_exhausted",
                "resource exhausted",
                "billing",
                "insufficient_quota",
                "free tier",
                "tokens per day",
                "per day",
                "daily limit",
                "usage limit",
            )
        )
    ):
        category = "quota"
        public_message = f"{provider_name} usage quota is exhausted or unavailable. Check the account's plan and usage limits."
        public_status = 503
    elif normalized_status == 429:
        category = "rate_limit"
        public_message = f"{provider_name} is rate limiting requests. Please wait a moment and try again."
        public_status = 429
    elif any(marker in f"{code} {upstream_message_lower}" for marker in (
        "model_not_found", "model not found", "unknown model", "unsupported model",
    )) or (normalized_status in (400, 404) and "model" in upstream_message_lower):
        category = "model"
        public_message = f"The configured {provider_name} model was not found or is unavailable to this account. Check AI_MODEL and model access."
        public_status = 503
    else:
        category = "upstream"
        public_message = f"{provider_name} returned HTTP {normalized_status or 'an error'}. Please try again shortly."
        public_status = 502
    logger.warning(
        "AI upstream error provider=%s model=%s http_status=%s category=%s duration_ms=%s upstream_message=%s",
        provider, model, normalized_status or "unknown", category, duration_ms, safe_message,
    )
    return ChatProviderError(public_message, public_status, category)


def _response_text(payload) -> str:
    if not isinstance(payload, Mapping):
        return ""
    choices = payload.get("choices")
    if not isinstance(choices, list) or not choices or not isinstance(choices[0], Mapping):
        return ""
    message = choices[0].get("message")
    if not isinstance(message, Mapping):
        return ""
    content = message.get("content")
    if isinstance(content, str):
        return content.strip()
    if isinstance(content, list):
        return "\n".join(
            item["text"].strip()
            for item in content
            if isinstance(item, Mapping)
            and item.get("type") == "text"
            and isinstance(item.get("text"), str)
            and item["text"].strip()
        )
    return ""


def generate_ai_reply(history: list[dict[str, str]], language: str) -> str:
    """Generate an answer using the configured OpenAI-compatible provider."""
    provider = settings.ai_provider.strip().lower()
    if provider not in _CHAT_COMPLETIONS_URLS:
        raise ChatProviderError(
            "The AI provider is unsupported. Set AI_PROVIDER to groq or gemini in backend/.env.",
            503,
        )
    if not settings.ai_api_key or not settings.ai_api_key.strip():
        raise ChatProviderError(
            f"The AI assistant is not configured. Set AI_API_KEY to a {provider.title()} API key in backend/.env.",
            503,
        )

    language_name = _LANGUAGE_NAMES.get(language, "English")
    instructions = (
        f"{settings.ai_system_instruction.strip()}\n\n"
        f"The selected reply language is {language_name}. Reply in that language "
        "unless the user explicitly requests another language."
    )
    messages = [{"role": "system", "content": instructions}]
    messages.extend(
        {"role": item["role"], "content": item["content"]}
        for item in history
        if item.get("role") in ("user", "assistant")
        and isinstance(item.get("content"), str)
        and item["content"].strip()
    )
    request_body = {
        "model": settings.ai_model,
        "messages": messages,
        "max_tokens": 700,
    }
    request = Request(
        _CHAT_COMPLETIONS_URLS[provider],
        data=json.dumps(request_body).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {settings.ai_api_key.strip()}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        method="POST",
    )

    user_content = [item.get("content", "") for item in history if item.get("role") == "user"]
    attempt_count = settings.ai_max_retries + 1
    for attempt in range(attempt_count):
        started = time.monotonic()
        try:
            with _open_request(request) as response:
                raw_response = response.read()
                duration_ms = int((time.monotonic() - started) * 1000)
                payload = json.loads(raw_response.decode("utf-8"))
                http_status = getattr(response, "status", 200)
            break
        except HTTPError as error:
            duration_ms = int((time.monotonic() - started) * 1000)
            mapped_error = _upstream_error_message(
                error,
                provider,
                model=settings.ai_model,
                duration_ms=duration_ms,
                sensitive_values=user_content,
            )
            may_retry = (
                error.code in (429, 503)
                and mapped_error.category in ("rate_limit", "upstream")
            )
            if may_retry and attempt < settings.ai_max_retries:
                delay = settings.ai_retry_backoff_seconds * (2 ** attempt)
                logger.warning(
                    "AI retry provider=%s model=%s http_status=%s category=%s attempt=%s max_retries=%s backoff_seconds=%s duration_ms=%s",
                    provider, settings.ai_model, error.code, mapped_error.category,
                    attempt + 1, settings.ai_max_retries, delay, duration_ms,
                )
                time.sleep(delay)
                continue
            raise mapped_error from None
        except (TimeoutError, socket.timeout):
            duration_ms = int((time.monotonic() - started) * 1000)
            if attempt < settings.ai_max_retries:
                delay = settings.ai_retry_backoff_seconds * (2 ** attempt)
                logger.warning(
                    "AI retry provider=%s model=%s http_status=none category=response_timeout attempt=%s max_retries=%s backoff_seconds=%s duration_ms=%s",
                    provider, settings.ai_model, attempt + 1,
                    settings.ai_max_retries, delay, duration_ms,
                )
                time.sleep(delay)
                continue
            logger.warning(
                "AI request failed provider=%s model=%s http_status=none category=response_timeout attempts=%s duration_ms=%s",
                provider, settings.ai_model, attempt_count, duration_ms,
            )
            raise ChatProviderError(
                f"{provider.title()} timed out waiting for a response after {attempt_count} attempts (read timeout {settings.ai_read_timeout_seconds:g} seconds). Please try again later.",
                504,
                "response_timeout",
            ) from None
        except URLError as error:
            duration_ms = int((time.monotonic() - started) * 1000)
            if isinstance(error.reason, (TimeoutError, socket.timeout)):
                if attempt < settings.ai_max_retries:
                    delay = settings.ai_retry_backoff_seconds * (2 ** attempt)
                    logger.warning(
                        "AI retry provider=%s model=%s http_status=none category=connection_timeout attempt=%s max_retries=%s backoff_seconds=%s duration_ms=%s",
                        provider, settings.ai_model, attempt + 1,
                        settings.ai_max_retries, delay, duration_ms,
                    )
                    time.sleep(delay)
                    continue
                logger.warning(
                    "AI request failed provider=%s model=%s http_status=none category=connection_timeout attempts=%s duration_ms=%s",
                    provider, settings.ai_model, attempt_count, duration_ms,
                )
                raise ChatProviderError(
                    f"Could not connect to {provider.title()} within {settings.ai_connect_timeout_seconds:g} seconds after {attempt_count} attempts.",
                    504,
                    "connection_timeout",
                ) from None
            logger.warning(
                "AI network failure provider=%s model=%s http_status=none category=network duration_ms=%s upstream_message=%s",
                provider,
                settings.ai_model,
                duration_ms,
                _safe_upstream_message(str(error.reason), user_content),
            )
            raise ChatProviderError(
                f"Could not reach the {provider.title()} API. Check the backend network connection and try again.",
                502,
                "network",
            ) from None
        except (UnicodeDecodeError, json.JSONDecodeError):
            duration_ms = int((time.monotonic() - started) * 1000)
            logger.warning(
                "AI invalid response provider=%s model=%s http_status=%s category=invalid_json duration_ms=%s",
                provider, settings.ai_model, locals().get("http_status", "unknown"), duration_ms,
            )
            raise ChatProviderError(
                f"{provider.title()} returned an invalid response. Please try again.", 502, "invalid_json"
            ) from None

    answer = _response_text(payload)
    if not answer:
        logger.warning(
            "AI empty response provider=%s model=%s http_status=%s category=empty_response duration_ms=%s",
            provider, settings.ai_model, http_status, duration_ms,
        )
        raise ChatProviderError(
            "The AI assistant did not return a usable answer. Please try again.", 502
        )
    logger.info(
        "AI request complete provider=%s model=%s http_status=%s category=success duration_ms=%s",
        provider, settings.ai_model, http_status, duration_ms,
    )
    return answer
