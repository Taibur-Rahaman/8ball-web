-- 081: admin ops for launch (Step414, 2026-12-25).
-- Support queue review columns, announcements, general admin
-- audit log. Idempotent.

ALTER TABLE problem_reports
    ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES users (id),
    ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS review_note TEXT
        CONSTRAINT problem_reports_review_note_check
        CHECK (review_note IS NULL OR char_length(review_note) <= 1000);

CREATE INDEX IF NOT EXISTS idx_problem_reports_status_recent
    ON problem_reports (status, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS announcements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL
        CONSTRAINT announcements_title_check
        CHECK (char_length(title) BETWEEN 1 AND 120),
    body TEXT NOT NULL
        CONSTRAINT announcements_body_check
        CHECK (char_length(body) BETWEEN 1 AND 1000),
    severity TEXT NOT NULL DEFAULT 'INFO'
        CONSTRAINT announcements_severity_check
        CHECK (severity IN ('INFO', 'WARNING', 'MAINTENANCE')),
    active BOOLEAN NOT NULL DEFAULT TRUE,
    starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ends_at TIMESTAMPTZ,
    created_by UUID REFERENCES users (id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT announcements_window_check
        CHECK (ends_at IS NULL OR ends_at > starts_at)
);

CREATE INDEX IF NOT EXISTS idx_announcements_active
    ON announcements (active, starts_at DESC);

CREATE TABLE IF NOT EXISTS admin_audit_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id UUID REFERENCES users (id),
    action TEXT NOT NULL
        CONSTRAINT admin_audit_action_check
        CHECK (char_length(action) BETWEEN 1 AND 80),
    target_type TEXT,
    target_id TEXT,
    detail JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_recent
    ON admin_audit_log (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_actor
    ON admin_audit_log (actor_id, created_at DESC);
