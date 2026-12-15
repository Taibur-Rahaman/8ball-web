-- 066: spectate broadcast-delay config key (Wave 5,
-- 2026-12-15).
--
-- The anti-ghosting watcher delay lives in platform_config
-- under 'spectate_broadcast_delay' (PlatformConfigService,
-- buffer in server/net/spectateBroadcast.js); the shipped
-- default is all-zero = OFF = watchers live, exactly as
-- before, until Sir decides a number and activates by one
-- audited admin PUT. This migration seeds NO row and NO
-- number: it only widens the 056 platform_settings key
-- CHECKs (as widened by 059 for 'level_tier_config' and by
-- 064 for 'venue_strictness') to also admit
-- 'spectate_broadcast_delay', so that audited write can
-- land. Rollback is config spectateBroadcastDelay all-zero
-- - no schema rollback.
--
-- Idempotent and safe pre-056, following 064's pattern:
-- every statement is guarded on the table existing.
-- Per-field validation (integer seconds 0-600, unknown
-- keys refused) lives in server/net/spectateBroadcast.js
-- and is re-validated on every read, a malformed stored
-- value resolving to OFF; the value CHECK below only
-- enforces the shape a second time (object, or JSON null).

DO $$
BEGIN
    IF to_regclass('public.platform_settings') IS NOT NULL THEN
        ALTER TABLE platform_settings
            DROP CONSTRAINT IF EXISTS platform_settings_key_check;
        ALTER TABLE platform_settings
            ADD CONSTRAINT platform_settings_key_check
            CHECK (key IN ('platform_fee_bps',
                           'ai_win_target_bands',
                           'level_tier_config',
                           'venue_strictness',
                           'spectate_broadcast_delay'));
        ALTER TABLE platform_settings
            DROP CONSTRAINT IF EXISTS
                platform_settings_spectate_broadcast_delay_check;
        ALTER TABLE platform_settings
            ADD CONSTRAINT
                platform_settings_spectate_broadcast_delay_check
            CHECK (
                key <> 'spectate_broadcast_delay'
                OR jsonb_typeof(value) IN ('object', 'null')
            );
    END IF;

    IF to_regclass('public.platform_settings_audit') IS NOT NULL THEN
        ALTER TABLE platform_settings_audit
            DROP CONSTRAINT IF EXISTS
                platform_settings_audit_key_check;
        ALTER TABLE platform_settings_audit
            ADD CONSTRAINT platform_settings_audit_key_check
            CHECK (key IN ('platform_fee_bps',
                           'ai_win_target_bands',
                           'level_tier_config',
                           'venue_strictness',
                           'spectate_broadcast_delay'));
    END IF;
    IF to_regclass('public.platform_settings') IS NOT NULL THEN
        EXECUTE 'COMMENT ON TABLE platform_settings IS '
            || quote_literal(
                'Admin-changeable platform config (fee bps, AI '
                || 'win-target bands, level-tier config, venue '
                || 'strictness, spectate broadcast delay). '
                || 'Defaults = decided behaviour; '
                || 'see PlatformConfigService.');
    END IF;
END $$;
