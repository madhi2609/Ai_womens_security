-- Idempotency key for safely retrying incident creation from mobile clients.
ALTER TABLE incident_reports
    ADD COLUMN IF NOT EXISTS client_request_id VARCHAR(80);

CREATE UNIQUE INDEX IF NOT EXISTS uq_incident_reports_user_client_request_id
    ON incident_reports (user_id, client_request_id)
    WHERE client_request_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS incident_evidence (
    id SERIAL PRIMARY KEY,
    incident_id INTEGER NOT NULL REFERENCES incident_reports(id),
    uploader_user_id INTEGER NOT NULL REFERENCES users(id),
    storage_key VARCHAR(36) NOT NULL UNIQUE,
    media_type VARCHAR(40) NOT NULL,
    original_filename VARCHAR(255) NOT NULL,
    size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 52428800),
    sha256 VARCHAR(64) NOT NULL,
    captured_at TIMESTAMPTZ NOT NULL,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    status VARCHAR(20) NOT NULL DEFAULT 'stored'
        CHECK (status IN ('stored', 'deleting', 'deleted')),
    deleted_at TIMESTAMPTZ,
    CONSTRAINT uq_incident_evidence_incident_sha256 UNIQUE (incident_id, sha256)
);

CREATE INDEX IF NOT EXISTS ix_incident_evidence_incident_id
    ON incident_evidence (incident_id);
CREATE INDEX IF NOT EXISTS ix_incident_evidence_uploader_user_id
    ON incident_evidence (uploader_user_id);

CREATE TABLE IF NOT EXISTS incident_evidence_audit (
    id SERIAL PRIMARY KEY,
    officer_user_id INTEGER NOT NULL REFERENCES users(id),
    evidence_id INTEGER NOT NULL REFERENCES incident_evidence(id),
    action VARCHAR(20) NOT NULL
        CHECK (action IN ('viewed', 'delete_requested', 'deleted')),
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS ix_incident_evidence_audit_officer_user_id
    ON incident_evidence_audit (officer_user_id);
CREATE INDEX IF NOT EXISTS ix_incident_evidence_audit_evidence_id
    ON incident_evidence_audit (evidence_id);
