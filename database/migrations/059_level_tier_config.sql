-- 059: level-tier config key (co-founder decisions #3/#5,
-- 2026-12-13; design level-tiers-titanium-design.md §3/§6).
--
-- Player tiers Bronze..Titanium come from LEVEL, matching is
-- within +/-5 levels, and Bronze never matches Diamond or
-- Titanium. The cutoffs are Sir's to provide (#5): this
-- migration seeds NO row and NO number. It only widens the
-- 056 platform_settings key CHECKs to admit
-- 'level_tier_config'; PlatformConfigService resolves a
-- missing row to the shipped default (enabled:false, every
-- cutoff null, window 5), so behaviour is identical to today
-- until Sir's numbers arrive through one audited admin PUT.
-- Rollback is config enabled:false - no schema rollback.
--
-- Tier is derived from users.level, never stored: no
-- backfill, no new table. Titanium is a player tier only
-- here - no challenge fee band (challenges_tier_check is
-- untouched) unless Sir sets a Titanium fee floor.
--
-- Idempotent and safe pre-056: every statement is guarded on
-- the table existing, so a chain run that reaches 059 before
-- 056's tables exist (or a re-run) is a no-op. Per-field
-- validation (strictly increasing cutoffs, enable requires
-- all four) lives in shared/tiers/playerTier.js and is
-- re-validated on every read; the value CHECK below only
-- enforces the object shape a second time.

DO $$
BEGIN
    IF to_regclass('public.platform_settings') IS NOT NULL THEN
        ALTER TABLE platform_settings
            DROP CONSTRAINT IF EXISTS platform_settings_key_check;
        ALTER TABLE platform_settings
            ADD CONSTRAINT platform_settings_key_check
            CHECK (key IN ('platform_fee_bps',
                           'ai_win_target_bands',
                           'level_tier_config'));
        ALTER TABLE platform_settings
            DROP CONSTRAINT IF EXISTS
                platform_settings_level_tier_check;
        ALTER TABLE platform_settings
            ADD CONSTRAINT platform_settings_level_tier_check
            CHECK (
                key <> 'level_tier_config'
                OR jsonb_typeof(value) = 'object'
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
                           'level_tier_config'));
    END IF;
    IF to_regclass('public.platform_settings') IS NOT NULL THEN
        EXECUTE 'COMMENT ON TABLE platform_settings IS '
            || quote_literal(
                'Admin-changeable platform config (fee bps, AI '
                || 'win-target bands, level-tier config). Defaults '
                || '= decided behaviour; see PlatformConfigService.');
    END IF;
END $$;
