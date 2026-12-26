import logging
import smtplib
import ssl
from email.message import EmailMessage

from app.core.config import settings

logger = logging.getLogger(__name__)


def send_password_reset_email(recipient: str, reset_token: str) -> bool:
    """Send a reset code without logging the address, token, or mail contents."""
    if not settings.password_reset_email_configured:
        logger.warning("Password reset email delivery is not fully configured.")
        return False

    message = EmailMessage()
    message["Subject"] = "SafeSteps password reset"
    message["From"] = settings.smtp_from_email
    message["To"] = recipient
    message.set_content(
        "A password reset was requested for your SafeSteps account.\n\n"
        f"Reset code: {reset_token}\n\n"
        f"This code expires in {settings.password_reset_token_ttl_minutes} minutes and can be used once. "
        "In SafeSteps, choose Forgot password, then enter this code and your new password. "
        "If you did not request this, you can ignore this email."
    )

    try:
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as client:
            client.ehlo()
            client.starttls(context=ssl.create_default_context())
            client.ehlo()
            client.login(settings.smtp_username, settings.smtp_password)
            client.send_message(message)
        return True
    except smtplib.SMTPAuthenticationError:
        logger.error("Password reset email delivery failed: SMTP authentication rejected.")
    except (
        smtplib.SMTPConnectError,
        smtplib.SMTPServerDisconnected,
        TimeoutError,
        OSError,
        ssl.SSLError,
    ):
        logger.error("Password reset email delivery failed: SMTP connection unavailable.")
    except (
        smtplib.SMTPRecipientsRefused,
        smtplib.SMTPSenderRefused,
        smtplib.SMTPDataError,
    ):
        logger.error("Password reset email delivery failed: SMTP rejected the message.")
    except smtplib.SMTPException:
        logger.error("Password reset email delivery failed: SMTP protocol error.")
    except Exception as exc:
        # Exception text can contain addresses, message data, or provider details.
        logger.error(
            "Password reset email delivery failed: unexpected error_type=%s",
            type(exc).__name__,
        )
    return False
