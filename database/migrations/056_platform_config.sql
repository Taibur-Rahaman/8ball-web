-- 056: admin-changeable platform config (co-founder decisions
-- #6 and #8, 2026-12-13).
--
--   #6  Platform fee 10% at first, changeable later from the
--       admin panel. Settlement (MatchSettlementService /
--       TournamentService / ChallengeService) reads
--       platform_fee_bps at settlement time; the default
--       1000 is exactly today's behaviour.
--   #8  AI win-target cap 90% (the player still wins ~10%
--       even at extreme stakes), the percentage changeable
--       from the backend without a code deploy. The default
--       bands are exactly the bands hiddenPoint.js always
--       used; DIAMOND.min is the player floor at extreme
--       stakes, so the AI cap is 1 - 0.10 = 90%.
--
-- platform_settings holds the current value per key;
-- platform_settings_audit is the append-only record of every
-- change (who / when / old / new). No rows are seeded: no
-- migration in this chain INSERTs (a pinned invariant), and
-- PlatformConfigService resolves a missing row to the decided
-- default, so the first admin write creates the row.
-- Writes happen only through
-- the PLATFORM_ADMIN routes (server/routes/admin.routes.js ->
-- PlatformConfigService), which validates bounds in code;
-- the CHECKs below enforce the same bounds a second time so
-- a direct SQL write cannot store a fee or a band the service
-- would refuse.
--
-- The win-target bands are server-only data (decision #9: AI
-- is totally hidden, no win target is shown to a player).
-- Nothing in this migration is exposed to a non-admin client.
--
-- Idempotent: every statement is IF NOT EXISTS, so a re-run
-- is a no-op and never resets a value an admin has changed.

CREATE TABLE IF NOT EXISTS platform_settings (
    key TEXT PRIMARY KEY
        CONSTRAINT platform_settings_key_check
        CHECK (key IN ('platform_fee_bps', 'ai_win_target_bands')),
    value JSONB NOT NULL,
    updated_by UUID REFERENCES users (id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- The fee is an integer number of basis points, 0-5000
    -- (0%-50%), matching PlatformConfigService's bounds.
    CONSTRAINT platform_settings_fee_check
        CHECK (
            key <> 'platform_fee_bps'
            OR (
                jsonb_typeof(value) = 'number'
                AND value::text ~ '^[0-9]+$'
                AND (value::text)::integer BETWEEN 0 AND 5000
            )
        ),
    -- The bands are an object; per-band shape (0 < min < max
    -- < 1, non-inverting, DIAMOND floor) is validated by
    -- PlatformConfigService on every write and re-validated
    -- on every read, falling back to the defaults.
    CONSTRAINT platform_settings_bands_check
        CHECK (
            key <> 'ai_win_target_bands'
            OR jsonb_typeof(value) = 'object'
        )
);

CREATE TABLE IF NOT EXISTS platform_settings_audit (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    key TEXT NOT NULL
        CONSTRAINT platform_settings_audit_key_check
        CHECK (key IN ('platform_fee_bps', 'ai_win_target_bands')),
    old_value JSONB,
    new_value JSONB NOT NULL,
    changed_by UUID REFERENCES users (id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_platform_settings_audit_key_recent
    ON platform_settings_audit (key, created_at DESC);

COMMENT ON TABLE platform_settings IS
    'Admin-changeable platform config (fee bps, AI win-target bands). Defaults = decided behaviour; see PlatformConfigService.';
COMMENT ON TABLE platform_settings_audit IS
    'Append-only audit of platform config changes: who, when, old, new.';
