CREATE TABLE IF NOT EXISTS sos_evidence (
    id SERIAL PRIMARY KEY,
    sos_alert_id INTEGER NOT NULL UNIQUE REFERENCES sos_alerts(id),
    uploader_user_id INTEGER NOT NULL REFERENCES users(id),
    storage_key VARCHAR(36) NOT NULL UNIQUE,
    media_type VARCHAR(40) NOT NULL,
    size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 52428800),
    sha256 VARCHAR(64) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'stored'
        CHECK (status IN ('stored', 'deleted')),
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS ix_sos_evidence_sos_alert_id
    ON sos_evidence (sos_alert_id);
CREATE INDEX IF NOT EXISTS ix_sos_evidence_uploader_user_id
    ON sos_evidence (uploader_user_id);

CREATE TABLE IF NOT EXISTS officer_evidence_audit (
    id SERIAL PRIMARY KEY,
    officer_user_id INTEGER NOT NULL REFERENCES users(id),
    evidence_id INTEGER NOT NULL REFERENCES sos_evidence(id),
    action VARCHAR(20) NOT NULL
        CHECK (action IN ('viewed', 'downloaded', 'deleted')),
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS ix_officer_evidence_audit_officer_user_id
    ON officer_evidence_audit (officer_user_id);
CREATE INDEX IF NOT EXISTS ix_officer_evidence_audit_evidence_id
    ON officer_evidence_audit (evidence_id);
