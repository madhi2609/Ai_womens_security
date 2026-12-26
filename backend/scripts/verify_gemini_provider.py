"""Make a small real Gemini API request without printing credentials."""

import sys
import socket
from pathlib import Path
from urllib.error import URLError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.config import settings
from app.services.chat_provider import ChatProviderError, generate_ai_reply


def main() -> int:
    if settings.ai_provider.strip().lower() != "gemini":
        print("AI_PROVIDER must be gemini before running this check.")
        return 2
    if not settings.ai_api_key or not settings.ai_api_key.strip():
        print("AI_API_KEY is empty; add your Gemini key to backend/.env first.")
        return 2
    try:
        answer = generate_ai_reply(
            [{"role": "user", "content": "Reply with exactly: SafeSteps Gemini connection verified."}],
            "en",
        )
    except ChatProviderError as error:
        print(f"Gemini request failed (HTTP {error.status_code}): {error}")
        return 1
    except (TimeoutError, socket.timeout):
        print("Gemini did not respond before the configured read timeout. Please try again later.")
        return 1
    except URLError as error:
        if isinstance(error.reason, (TimeoutError, socket.timeout)):
            print("Could not connect to Gemini before the configured connection timeout. Please try again later.")
        else:
            print("Could not reach Gemini. Check the backend network connection and try again.")
        return 1
    print(f"Gemini request succeeded using configured model {settings.ai_model}.")
    print(answer)
    return 0


if __name__ == "__main__":
    sys.exit(main())
