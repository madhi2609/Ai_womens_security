CREATE TABLE IF NOT EXISTS activity_records (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    activity_type VARCHAR(40) NOT NULL,
    description VARCHAR(240) NOT NULL,
    related_record_id INTEGER,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    status VARCHAR(40),
    metadata JSON NOT NULL DEFAULT '{}'::json
);
CREATE INDEX IF NOT EXISTS ix_activity_records_user_id ON activity_records(user_id);
CREATE INDEX IF NOT EXISTS ix_activity_records_activity_type ON activity_records(activity_type);
CREATE INDEX IF NOT EXISTS ix_activity_records_occurred_at ON activity_records(occurred_at);

CREATE TABLE IF NOT EXISTS usage_sessions (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_foreground_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ended_at TIMESTAMPTZ,
    foreground_seconds INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_usage_sessions_user_id ON usage_sessions(user_id);
CREATE INDEX IF NOT EXISTS ix_usage_sessions_started_at ON usage_sessions(started_at);
