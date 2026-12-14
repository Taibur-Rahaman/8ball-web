-- 063: user preferences (client changes 14 Dec §2 + §9;
-- built 2026-12-15, Wave 3 of the 7-day program).
--
-- One JSONB column on users: the account copy of the Settings
-- screen choices, so a player who signs in on a second phone
-- keeps them. Read order per field is account -> device
-- localStorage -> default (shared/preferences/preferences.js).
--
--   {
--     "orientation": "portrait" | "landscape" | null,
--     "sound":       boolean | null,
--     "haptics":     boolean | null,
--     "allowWatch":  boolean | null
--   }
--
-- null (or a missing key) means "never chosen" and falls
-- through to the device copy, then the default: portrait on
-- touch/phone, landscape on desktop, sound/haptics on,
-- friends may watch (§9 opt-out, default ON).
--
-- Numbering: 059 level tiers and 062 influencer are parallel
-- Wave 3 items; this is 063 as reserved in the program. The
-- migration-pin suites are re-baselined by the coordinator at
-- merge, in the same batch as 059/062.
--
-- Validation lives in code (validatePreferencePatch in
-- shared/preferences, enforced by PreferencesService): the
-- CHECKs here only pin the column to a JSON object of sane
-- size, so a future preference key needs no migration.
-- No INSERTs (chain invariant). Idempotent.

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS preferences JSONB
        NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE users
    DROP CONSTRAINT IF EXISTS users_preferences_object_check;

ALTER TABLE users
    ADD CONSTRAINT users_preferences_object_check
    CHECK (jsonb_typeof(preferences) = 'object'
        AND pg_column_size(preferences) <= 4096);

COMMENT ON COLUMN users.preferences IS
    'Settings choices (orientation/sound/haptics/allowWatch), null per field = never chosen. Account copy; device localStorage and defaults sit behind it. Validated by PreferencesService.';
