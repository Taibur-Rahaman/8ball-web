-- 064: venue-strictness config key (client changes 14 Dec
-- section 5, Wave 3 merge 2026-12-15).
--
-- Venue strictness thresholds live in platform_config under
-- 'venue_strictness' (PlatformConfigService); the shipped
-- default is null = disabled = today's behaviour at every
-- venue until Sir/client confirm interpretation + numbers
-- and activate by one audited admin PUT. This migration
-- seeds NO row and NO number: it only widens the 056
-- platform_settings key CHECKs (as widened by 059 for
-- 'level_tier_config') to also admit 'venue_strictness',
-- so that audited write can land. Rollback is config
-- venueStrictness:null - no schema rollback.
--
-- Idempotent and safe pre-056, following 059's pattern:
-- every statement is guarded on the table existing.
-- Per-field validation (null rungs, ladder order) lives in
-- shared/venue/venueRules.js and is re-validated on every
-- read; the value CHECK below only enforces the shape a
-- second time (object, or JSON null for disabled).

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
                           'venue_strictness'));
        ALTER TABLE platform_settings
            DROP CONSTRAINT IF EXISTS
                platform_settings_venue_strictness_check;
        ALTER TABLE platform_settings
            ADD CONSTRAINT
                platform_settings_venue_strictness_check
            CHECK (
                key <> 'venue_strictness'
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
                           'venue_strictness'));
    END IF;
    IF to_regclass('public.platform_settings') IS NOT NULL THEN
        EXECUTE 'COMMENT ON TABLE platform_settings IS '
            || quote_literal(
                'Admin-changeable platform config (fee bps, AI '
                || 'win-target bands, level-tier config, venue '
                || 'strictness). Defaults = decided behaviour; '
                || 'see PlatformConfigService.');
    END IF;
END $$;
