-- 061: badges + avatar ownership (client changes 14 Dec
-- §3/§4; built 2026-12-15, Wave 2 of the 7-day program).
--
-- One badge system, three earn paths (mystery/weekly box,
-- seasonal rollover, level milestones) and avatar ownership
-- (default / seasonal / box / good-shot), sharing this
-- migration and one grant service (BadgeService).
--
-- Numbering: 059 is RESERVED for level tiers (cutoffs await
-- Sir) and 060 is affiliate tracking, so this is 061 with
-- 059 deliberately left as a gap beside 009.
--
--   user_badges    permanent once earned (badges are
--                  identity, unlike temporary skins; expiring
--                  badges feel like theft).
--                  UNIQUE(user_id, badge_id): a level/box
--                  badge is once-ever; a seasonal badge id
--                  carries its season (season-gold-2026-12),
--                  so it is once per season per tier band
--                  and collectible across seasons.
--                  season_id is the season stamp, NULL for
--                  non-seasonal badges.
--                  featured_position 1..3 is the profile
--                  shelf (equip up to 3); the partial unique
--                  index means one badge per shelf slot.
--   user_avatars   ownership rows for NON-default avatars
--                  only. The original twelve are
--                  grandfathered default-free in the
--                  catalogue (shared/avatars) and need no
--                  row - introducing ownership takes nobody's
--                  face away. UNIQUE(user_id, avatar_id)
--                  makes every earn path once-ever (the
--                  good-shot claim included). season_id
--                  stamps seasonal grants.
--
-- Catalogue ids are validated in code against
-- shared/badges/badgeCatalogue.js and
-- shared/avatars/avatarCatalogue.js (catalogue in code, no
-- admin CRUD v1); the CHECKs here only pin the id shape and
-- the source vocabulary, so a future season's ids need no
-- migration.
--
-- Cosmetic only: nothing in the game reads these tables.
-- No INSERTs (chain invariant): level-milestone backfill for
-- existing players is BadgeService.backfillLevelBadges(),
-- run once after deploy, idempotent by the UNIQUE above.
--
-- Idempotent: IF NOT EXISTS throughout.

CREATE TABLE IF NOT EXISTS user_badges (
    user_id UUID NOT NULL
        CONSTRAINT user_badges_user_fk
        REFERENCES users (id),

    badge_id TEXT NOT NULL
        CONSTRAINT user_badges_badge_id_check
        CHECK (badge_id ~ '^[a-z0-9-]{1,48}$'),

    source TEXT NOT NULL
        CONSTRAINT user_badges_source_check
        CHECK (source IN (
            'LEVEL', 'SEASON', 'MYSTERY_BOX',
            'WEEKLY_BOX', 'BACKFILL'
        )),

    -- Season stamp ("2026-12") for seasonal badges, else NULL.
    season_id TEXT
        CONSTRAINT user_badges_season_check
        CHECK (season_id IS NULL
            OR season_id ~ '^\d{4}-(0[1-9]|1[0-2])$'),

    -- Profile shelf slot 1..3, NULL = owned but not featured.
    featured_position SMALLINT
        CONSTRAINT user_badges_featured_check
        CHECK (featured_position IS NULL
            OR featured_position BETWEEN 1 AND 3),

    earned_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT user_badges_once
        UNIQUE (user_id, badge_id)
);

-- One badge per shelf slot per player.
CREATE UNIQUE INDEX IF NOT EXISTS user_badges_featured_idx
    ON user_badges (user_id, featured_position)
    WHERE featured_position IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_user_badges_user
    ON user_badges (user_id, earned_at DESC);

CREATE TABLE IF NOT EXISTS user_avatars (
    user_id UUID NOT NULL
        CONSTRAINT user_avatars_user_fk
        REFERENCES users (id),

    avatar_id TEXT NOT NULL
        CONSTRAINT user_avatars_avatar_id_check
        CHECK (avatar_id ~ '^[a-z0-9-]{1,24}$'),

    source TEXT NOT NULL
        CONSTRAINT user_avatars_source_check
        CHECK (source IN (
            'SEASON', 'MYSTERY_BOX', 'WEEKLY_BOX', 'GOOD_SHOT'
        )),

    -- Season stamp ("2026-12") for seasonal avatars, else NULL.
    season_id TEXT
        CONSTRAINT user_avatars_season_check
        CHECK (season_id IS NULL
            OR season_id ~ '^\d{4}-(0[1-9]|1[0-2])$'),

    earned_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT user_avatars_once
        UNIQUE (user_id, avatar_id)
);

CREATE INDEX IF NOT EXISTS idx_user_avatars_user
    ON user_avatars (user_id, earned_at DESC);

COMMENT ON TABLE user_badges IS
    'Permanent cosmetic badges (level/season/box). UNIQUE(user_id, badge_id); seasonal ids carry the season. featured_position 1..3 is the profile shelf.';
COMMENT ON TABLE user_avatars IS
    'Ownership of non-default avatars (seasonal/box/good-shot). The original twelve are catalogue default-free and need no row.';

-- The weekly-mission box shares the mystery-box roller
-- (plan §3); a skin it grants carries its own honest source,
-- the same pattern 057/058 used for their new sources.
ALTER TABLE temporary_skins
    DROP CONSTRAINT IF EXISTS temporary_skins_source_check;

ALTER TABLE temporary_skins
    ADD CONSTRAINT temporary_skins_source_check
    CHECK (source IN (
        'DAILY_REWARD', 'MATCH_WIN', 'WIN_STREAK', 'TOURNAMENT',
        'SEASON', 'MISSION', 'BEST_SHOT', 'SKIN_RENTAL',
        'MYSTERY_BOX', 'DEPOSIT_WINDOW', 'SPEND_RARITY',
        'WEEKLY_BOX'
    ));
