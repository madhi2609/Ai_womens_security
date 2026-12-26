import logging
import smtplib
import unittest
from unittest.mock import MagicMock, patch

from app.core.config import settings
from app.services.password_reset_email import send_password_reset_email


class PasswordResetEmailTests(unittest.TestCase):
    def setUp(self):
        self.saved = {
            name: getattr(settings, name)
            for name in (
                "smtp_host",
                "smtp_port",
                "smtp_username",
                "smtp_password",
                "smtp_from_email",
                "smtp_starttls",
                "password_reset_token_ttl_minutes",
            )
        }
        settings.smtp_host = "smtp.gmail.com"
        settings.smtp_port = 587
        settings.smtp_username = "smtp-account@gmail.com"
        settings.smtp_password = "test-app-password-do-not-log"
        settings.smtp_from_email = "noreply@example.test"
        settings.smtp_starttls = True
        settings.password_reset_token_ttl_minutes = 10

    def tearDown(self):
        for name, value in self.saved.items():
            setattr(settings, name, value)

    def test_sends_reset_code_over_authenticated_starttls(self):
        client = MagicMock()
        smtp = MagicMock()
        smtp.__enter__.return_value = client
        with patch("app.services.password_reset_email.smtplib.SMTP", return_value=smtp) as smtp_factory:
            sent = send_password_reset_email("person@yahoo.com", "test-reset-code")

        self.assertTrue(sent)
        smtp_factory.assert_called_once_with("smtp.gmail.com", 587, timeout=10)
        client.starttls.assert_called_once()
        client.login.assert_called_once_with("smtp-account@gmail.com", "test-app-password-do-not-log")
        message = client.send_message.call_args.args[0]
        self.assertEqual(message["From"], "noreply@example.test")
        self.assertEqual(message["To"], "person@yahoo.com")
        self.assertNotEqual(message["To"], message["From"])
        self.assertIn("test-reset-code", message.get_content())
        self.assertIn("10 minutes", message.get_content())

    def test_missing_credentials_fail_closed_without_opening_smtp(self):
        settings.smtp_password = None
        with patch("app.services.password_reset_email.smtplib.SMTP") as smtp_factory:
            self.assertFalse(send_password_reset_email("person@example.test", "private-code"))
        smtp_factory.assert_not_called()

    def test_authentication_connection_and_delivery_errors_are_handled_without_secret_logs(self):
        token = "private-reset-token"
        password = settings.smtp_password
        cases = (
            ("authentication", smtplib.SMTPAuthenticationError(535, b"private credentials")),
            ("connection", OSError("private connection detail")),
            ("delivery", smtplib.SMTPRecipientsRefused({"person@example.test": (550, b"private delivery detail")})),
        )
        for stage, failure in cases:
            with self.subTest(stage=stage):
                smtp = MagicMock()
                smtp.__enter__.return_value = smtp
                if stage == "authentication":
                    smtp.login.side_effect = failure
                elif stage == "delivery":
                    smtp.send_message.side_effect = failure
                smtp_patch = patch(
                    "app.services.password_reset_email.smtplib.SMTP",
                    side_effect=failure if stage == "connection" else None,
                    return_value=smtp,
                )
                with smtp_patch, self.assertLogs(
                    "app.services.password_reset_email", level=logging.ERROR
                ) as captured:
                    self.assertFalse(send_password_reset_email("person@example.test", token))
                combined_logs = " ".join(captured.output)
                self.assertNotIn(token, combined_logs)
                self.assertNotIn(password, combined_logs)
                self.assertNotIn("private", combined_logs)


if __name__ == "__main__":
    unittest.main()
