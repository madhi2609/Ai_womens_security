import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

from app.core.config import Settings
from app.services.notification_policy import require_external_alerts_enabled


class ExternalAlertPolicyTests(unittest.TestCase):
    def _settings(self, **values):
        return Settings(
            database_url="postgresql://localhost/db",
            evidence_storage_dir=Path(__file__).resolve().parents[1] / "private_evidence",
            **values,
        )

    def test_development_mode_blocks_external_alerts_even_when_enabled(self):
        with patch("app.services.notification_policy.settings") as configured:
            configured.may_send_external_alerts = False
            with self.assertRaises(HTTPException) as raised:
                require_external_alerts_enabled()
        self.assertEqual(raised.exception.status_code, 503)

    def test_external_alerts_require_production_and_explicit_opt_in(self):
        cases = [
            self._settings(environment="development", development_mode=True, external_alerts_enabled=True),
            self._settings(environment="production", development_mode=True, external_alerts_enabled=True),
            self._settings(environment="production", development_mode=False, external_alerts_enabled=False),
        ]
        self.assertEqual([case.may_send_external_alerts for case in cases], [False, False, False])
        production_opt_in = self._settings(environment="production", development_mode=False, external_alerts_enabled=True)
        self.assertTrue(production_opt_in.may_send_external_alerts)

    def test_guard_returns_only_when_policy_allows(self):
        with patch("app.services.notification_policy.settings") as configured:
            configured.may_send_external_alerts = True
            self.assertIsNone(require_external_alerts_enabled())


if __name__ == "__main__":
    unittest.main()
