# Backend deployment

## AI chat provider

The existing authenticated `/chat/conversations/{id}/messages` endpoint uses
Google Gemini's OpenAI-compatible Chat Completions API (Groq remains supported). Configure the backend only; never put the API key in
the Expo app, `frontend/.env`, or a client response. Copy
`backend/.env.example` to `backend/.env` if you do not already have a backend
environment file. If one exists, update only these AI settings so other
credentials are preserved:

```env
AI_PROVIDER=gemini
AI_API_KEY=your-private-Gemini-API-key
AI_MODEL=gemini-3.5-flash-lite
AI_CONNECT_TIMEOUT_SECONDS=10
AI_READ_TIMEOUT_SECONDS=45
AI_MAX_RETRIES=2
AI_RETRY_BACKOFF_SECONDS=0.5
AI_REQUESTS_PER_HOUR=20
```

Keep `AI_API_KEY` in the server's secret manager for deployments and out of
source control. `AI_MODEL` must be enabled for the configured provider and
account. Connection and read timeouts are separate. At most two retries with
exponential backoff apply only to timeouts and transient 429/503 responses;
authentication and invalid model errors are not retried. Groq uses these same
timeout and retry settings. The
assistant uses built-in safety
instructions unless `AI_SYSTEM_INSTRUCTION` is supplied in the backend
environment. The API returns distinct
messages for missing/invalid credentials, quota or billing problems, rate
limits, and network errors, and does not turn provider failures into fake AI
answers. A successful reply and its user message are stored in that user's
existing conversation history; only the last 20 stored messages are sent as
context.

After configuring the Gemini key, restart the backend and sign in to the app. Send
a message in English, Tamil, or Kannada and then send a follow-up to verify
language selection and conversation context. Automated tests mock the API and do
not make live requests. A successful health check does not validate the Gemini
key; run `python scripts/verify_gemini_provider.py` from the backend directory
to make a minimal live request without printing the key.

Evidence files are encrypted with the configured `EVIDENCE_ENCRYPTION_KEY` and stored as files under `EVIDENCE_STORAGE_DIR`; PostgreSQL contains metadata and the storage key. The development default (`backend/private_evidence`) is local disk and is **not** guaranteed to survive a container replacement, host loss, or redeploy.

In production, set `ENVIRONMENT=production` and set `EVIDENCE_STORAGE_DIR` to an absolute path backed by a persistent volume mounted into every API instance. The application refuses to start in production when the path is omitted or relative. For example, mount a managed persistent disk at `/var/lib/womens-security/evidence` and set `EVIDENCE_STORAGE_DIR=/var/lib/womens-security/evidence`. Back up that volume and PostgreSQL together. Keep the encryption key stable and back it up separately; losing it makes existing encrypted evidence unreadable.

The application can validate that the path is configured and writable when an upload occurs, but it cannot determine whether a cloud/container platform will retain a mounted volume through redeployment. Operators must verify the volume's persistence and backup policy. Object storage is not configured by this project.

Apply `migrations/003_incident_evidence.sql` to existing PostgreSQL databases before deploying the new API. New development databases created through `Base.metadata.create_all()` receive the model tables automatically.

## Emergency notification safety

`DEVELOPMENT_MODE=true` is the default. `EXTERNAL_ALERTS_ENABLED=false` is also the default. External dispatch is permitted only when `ENVIRONMENT=production`, `DEVELOPMENT_MODE=false`, and `EXTERNAL_ALERTS_ENABLED=true`; any future police, rescue-team, or external emergency integration must call `require_external_alerts_enabled()` immediately before dispatch. The current backend has no such dispatch integration: `/sos/alerts` only records an authenticated alert and returns that no emergency service was contacted by the backend. Incident submission is not a dispatch operation.

SOS SMS is sent by the backend through Twilio only after the SOS alert and its saved-contact snapshot have been committed. SMS is disabled by default. Development mode blocks real provider sends even if the frontend is modified, unless `SMS_DEVELOPMENT_TEST_MODE=true` and the destination exactly matches a number in the backend-only `SMS_TEST_PHONE_NUMBERS` allowlist. Configure that option only for a SIM/device you control. Setting `SMS_PROVIDER=mock` in development only simulates a send and never contacts a phone. Automated tests replace the provider call with a mock.

To enable real SMS, configure these backend environment variables on the server: `ENVIRONMENT=production`, `DEVELOPMENT_MODE=false`, `SMS_ENABLED=true`, `SMS_PROVIDER=twilio`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_FROM_NUMBER`. Store the credentials in the deployment secret manager, never in frontend `.env` or an Expo public variable. Twilio must be configured and permitted to message the destination numbers. An `accepted` result means Twilio accepted the request; it is not a carrier delivery receipt. For delivery confirmations, set `SMS_STATUS_CALLBACK_URL` to the exact public HTTPS URL of `/sos/sms/twilio-status` and configure that same callback URL in Twilio. Signed callbacks update each contact to `delivered` or `failed`. Without a callback, the UI reports accepted, not delivered. Per-contact attempt status is stored in `sos_contact_sms_deliveries`.

Apply additive migration `migrations/006_chat_message_retry_status.sql` to an existing PostgreSQL database before deploying this version. It adds retry/status metadata to existing chat messages and an idempotency index; it does not delete or rewrite conversation history. Apply any older unapplied migrations first, including `migrations/004_sos_sms_delivery.sql` when upgrading from a schema that predates it. SOS creation is idempotent by `(user_id, client_request_id)`; repeating the request returns the same alert and does not dispatch SMS again. The authenticated `/sos/alerts/{alert_id}/sms/retry` endpoint retries only rows marked failed and never creates another SOS alert. Provider timeouts are recorded as failed; a manually requested retry reuses the same persisted delivery row. Providers that do not honor idempotency keys may still duplicate an SMS if they accepted a message but the response timed out.

### Gemini chatbot provider

The chatbot defaults to Google's OpenAI-compatible Gemini endpoint and the configured `gemini-3.5-flash-lite` model. In `backend/.env`, set `AI_PROVIDER=gemini`, put the Gemini API key in `AI_API_KEY`, and set `AI_MODEL` to a model enabled for that account. Run a real, minimal provider check from the backend directory with `.venv\\Scripts\\python.exe scripts\\verify_gemini_provider.py`. The command reads the key from backend settings and never prints it. It prints a clear provider error if the key, model, quota, or network prevents a successful request.

The previous Android direct-SIM module reported success when Android's `SmsManager` accepted a request, which did not confirm carrier delivery and sent before the backend alert existed. SOS notifications now use the backend result; the native module remains in the Android project but is not called by the SOS screen.

## Database and evidence backup

Before applying a migration to an existing database, create a PostgreSQL custom-format backup with `pg_dump --format=custom --no-owner --no-privileges`, then verify it with `pg_restore --list` and confirm that the archive lists expected existing tables. Keep the archive outside source control and restrict access because it contains personal data. For this project run, the verified archive is `backups/womens_security_pre_003_incident_evidence_20261021T050326Z.dump`; it is excluded by `.gitignore`. Migration 003 was applied in a transaction after that verification and its new tables/column were checked afterward.

Migration 004 was applied to the configured PostgreSQL database on 2026-10-21 after `scripts/apply_sos_sms_migration.py` created and verified `backups/womens_security_pre_004_sos_sms_20261021T060739Z.dump` (39,013 bytes). The script confirms the existing `users`, `sos_alerts`, and `emergency_contacts` tables are present in the archive before applying the additive migration, then checks the new delivery table and required columns.

Evidence consists of encrypted files plus PostgreSQL metadata. Back up `EVIDENCE_STORAGE_DIR` and PostgreSQL together, retain `EVIDENCE_ENCRYPTION_KEY` in a separate secure secret backup, and test restoring all three to a staging environment before relying on a recovery procedure. Do not remove evidence files during logout, app close, or service restart. Deletion is an authenticated, authorized officer action with an audit record. The repository can validate a configured directory but cannot prove a host's mounted volume survives restarts or redeploys; no deployment-level persistence has been verified here. No paid cloud storage is configured.
