BEGIN;

CREATE TABLE IF NOT EXISTS sos_contact_sms_deliveries (
    id SERIAL PRIMARY KEY,
    sos_alert_id INTEGER NOT NULL REFERENCES sos_alerts(id) ON DELETE CASCADE,
    contact_id INTEGER NULL REFERENCES emergency_contacts(id) ON DELETE SET NULL,
    contact_name VARCHAR(100) NOT NULL,
    phone VARCHAR(16) NOT NULL,
    status VARCHAR(24) NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    provider_message_id VARCHAR(100),
    error_code VARCHAR(80),
    last_attempt_at TIMESTAMPTZ,
    accepted_at TIMESTAMPTZ,
    delivered_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_sos_sms_delivery_alert_phone UNIQUE (sos_alert_id, phone)
);

CREATE INDEX IF NOT EXISTS ix_sos_sms_delivery_alert_id
    ON sos_contact_sms_deliveries (sos_alert_id);

COMMIT;
