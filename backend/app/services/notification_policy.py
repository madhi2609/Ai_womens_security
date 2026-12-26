from fastapi import HTTPException, status

from app.core.config import settings


def require_external_alerts_enabled() -> None:
    """Fail closed before any police/rescue/external emergency dispatch."""
    if not settings.may_send_external_alerts:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="External emergency alerts are disabled for this deployment.",
        )
