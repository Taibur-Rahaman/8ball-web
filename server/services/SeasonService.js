// ============================================================
// SEASONS + BATTLE PASS - skeleton (WS5, 2026-12-12)
// ============================================================
//
// Plan §9: monthly season, tier rewards (cues, Coins, frames),
// season reset of the VISIBLE rank only - the hidden skill
// point stays.
//
// ---- THE RULE THAT MATTERS ----
// rollover() takes a player's visible rating back to the base
// (1000) and returns the hidden point UNCHANGED. The hidden
// point is the skill workstream's number; this module never
// reads it, never writes it, never derives anything from it.
// A reset that moved the hidden point would silently re-rank
// every player once a month and break auto-matching (§8).
//
// ---- TIERS ----
// Bands on the visible rating at season end. The reward is
// decided by the band the player FINISHED in, not the band
// they start the next season in (everyone starts Bronze).
//
// Rewards are Coins + a cue skin id from server/config/
// cueSkins.js (real ids only) + a profile-frame id. Since
// migration 073 (Wave 14) the frame is persisted in
// user_season_frames by the rollover (grantSeasonFrameGuarded
// below) and read back own-user only
// (listOwnedSeasonFrames); SeasonsView names the owned
// frames and equips one (Step445A: the choice persists in
// users.preferences.frame, honoured only while the grant
// row exists). A frame is cosmetic only - never a stat.

export const SEASON_BASE_RATING = 1000;

/** "2026-12" for a December 2026 season. UTC month. */
export function seasonIdFor(date = new Date()) {
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) {
        return null;
    }
    const month = String(d.getUTCMonth() + 1).padStart(2, "0");
    return `${d.getUTCFullYear()}-${month}`;
}

/** First day of the NEXT season (UTC), i.e. this season's end. */
export function seasonEndsAt(date = new Date()) {
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) {
        return null;
    }
    return new Date(
        Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString();
}

/** Visible-rating band at season end. */
export function tierForRating(rating) {
    if (!Number.isFinite(rating)) {
        return "BRONZE";
    }
    if (rating >= 1700) {
        return "DIAMOND";
    }
    if (rating >= 1400) {
        return "GOLD";
    }
    if (rating >= 1200) {
        return "SILVER";
    }
    return "BRONZE";
}

/**
 * What a tier earns at season end. Coins only - never USDT
 * (plan §13). cueSkin ids are real ids from
 * server/config/cueSkins.js. frame ids are cosmetic profile
 * frames; the frame UI does not exist yet, so the id is
 * recorded, not rendered.
 */
export const SEASON_REWARDS = Object.freeze({
    BRONZE: Object.freeze({
        coins: 500, cueSkin: null, frame: "frame-bronze"
    }),
    SILVER: Object.freeze({
        coins: 1000, cueSkin: "midnight", frame: "frame-silver"
    }),
    GOLD: Object.freeze({
        coins: 2500, cueSkin: "royal-gold", frame: "frame-gold"
    }),
    DIAMOND: Object.freeze({
        coins: 5000, cueSkin: "neon", frame: "frame-diamond"
    })
});

export function rewardForTier(tier) {
    return SEASON_REWARDS[tier] || SEASON_REWARDS.BRONZE;
}

/**
 * Season rollover, pure. One player in, one record out:
 *
 *   { userId, seasonId, previousRating, tier, reward,
 *     rating: 1000, hiddenPoint: <unchanged> }
 *
 * `player.hiddenPoint` is carried through untouched - the
 * function does not know what a hidden point is, only that
 * the value it was given must come back identical. A caller
 * that passes no hidden point gets `undefined` back, never a
 * number invented here.
 *
 * Grants are NOT paid here: the caller (a scheduled job, once
 * it exists) pays reward.coins through the Postgres Coins
 * ledger (CoinsService, via a CoinsLedger) and the
 * cue skin through CueSkinService. This function decides, it
 * does not move anything - so a dry run and the real run
 * cannot drift apart.
 */
export function rolloverPlayer(player, date = new Date()) {

    if (!player || typeof player.userId !== "string") {
        return null;
    }

    const previousRating = Number.isFinite(player.rating)
        ? player.rating
        : SEASON_BASE_RATING;

    const tier = tierForRating(previousRating);

    return {
        userId: player.userId,
        seasonId: seasonIdFor(date),
        previousRating,
        tier,
        reward: rewardForTier(tier),
        rating: SEASON_BASE_RATING,
        hiddenPoint: player.hiddenPoint
    };

}

/** Rollover for a list of players. Skips invalid entries. */
export function rolloverPlayers(players, date = new Date()) {

    if (!Array.isArray(players)) {
        return [];
    }

    return players
        .map((p) => rolloverPlayer(p, date))
        .filter(Boolean);

}

/** Current season + its end + the reward table, for the client. */
export function currentSeason(date = new Date()) {

    const id = seasonIdFor(date);

    if (!id) {
        return null;
    }

    return {
        seasonId: id,
        endsAt: seasonEndsAt(date),
        rewards: SEASON_REWARDS
    };

}

// ============================================================
// SEASON FRAME PERSISTENCE (migration 073, Wave 14)
// ============================================================
//
// The only DB-touching part of this module; everything above
// stays pure. Both helpers take the caller's handle (pool or
// transaction client) and import nothing, so the pure parts
// keep no database dependency.

const SEASON_ID_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * The tier a paid season's Coins amount came from, or null.
 * The rollover's ALREADY_PAID path needs this: by re-run time
 * the visible rating has reset to Bronze, so the finishing
 * tier survives only in the SEASON coin_transactions amount.
 * Amounts are unique per tier in SEASON_REWARDS; an amount
 * matching no tier (reward table changed since payment)
 * returns null and the caller falls back to the planned tier.
 */
export function tierForSeasonCoins(amount) {
    const value = Number(amount);
    if (!Number.isSafeInteger(value) || value <= 0) {
        return null;
    }
    for (const [tier, reward] of Object.entries(SEASON_REWARDS)) {
        if (reward.coins === value) {
            return tier;
        }
    }
    return null;
}

/**
 * Grants the finishing tier's frame for one season.
 * Idempotent by UNIQUE(user_id, season_id) + ON CONFLICT DO
 * NOTHING: a re-run grants nothing and never overwrites the
 * original frame. Best-effort, BadgeService's guarded
 * pattern: behind a SAVEPOINT on the transactional path, and
 * it never throws - a frame fault must never block Coins or
 * the rating reset. The frame id is derived from the tier
 * here, never caller-supplied.
 *
 * @returns {Promise<{ok: boolean, frameId: string|null,
 *   granted: boolean}>} frameId/granted name the NEW row only;
 *   an already-owned frame returns granted:false.
 */
export async function grantSeasonFrameGuarded(db, {
    userId, seasonId, tier, inTransaction = false
} = {}) {

    const empty = { ok: false, frameId: null, granted: false };
    const frameId = SEASON_REWARDS[tier]
        ? SEASON_REWARDS[tier].frame
        : null;

    if (!db || typeof db.query !== "function" ||
        typeof userId !== "string" || !UUID_PATTERN.test(userId) ||
        typeof seasonId !== "string" ||
        !SEASON_ID_PATTERN.test(seasonId) || !frameId) {
        return empty;
    }

    try {

        if (inTransaction) {
            await db.query("SAVEPOINT season_frame_grant");
        }

        const result = await db.query(
            `
            INSERT INTO user_season_frames
                (user_id, season_id, frame_id)
            VALUES ($1, $2, $3)
            ON CONFLICT (user_id, season_id) DO NOTHING
            RETURNING frame_id
            `,
            [userId, seasonId, frameId]);

        if (inTransaction) {
            await db.query("RELEASE SAVEPOINT season_frame_grant");
        }

        const granted = result.rows.length > 0;
        return {
            ok: true,
            frameId: granted ? frameId : null,
            granted
        };

    } catch (error) {

        if (inTransaction) {
            try {
                await db.query(
                    "ROLLBACK TO SAVEPOINT season_frame_grant");
                await db.query(
                    "RELEASE SAVEPOINT season_frame_grant");
            } catch {
                // The connection is gone; the transaction
                // went with it (BadgeService's contract).
            }
        }

        console.error(
            "[seasons] frame grant failed - reward stands: " +
            (error && error.message));

        return empty;

    }

}

/**
 * One player's owned season frames, newest season first:
 * [{ seasonId, frameId, grantedAt }]. Own-user read only -
 * the caller passes the authenticated user id, never a
 * request-supplied one. A pre-073 database (table missing)
 * reads as no frames yet rather than failing the season
 * screen; any other error throws to the route's guard.
 */
export async function listOwnedSeasonFrames(db, userId) {

    if (!db || typeof db.query !== "function" ||
        typeof userId !== "string" || !UUID_PATTERN.test(userId)) {
        return [];
    }

    try {

        const result = await db.query(
            `
            SELECT season_id, frame_id, granted_at
            FROM user_season_frames
            WHERE user_id = $1
            ORDER BY season_id DESC
            `,
            [userId]);

        return result.rows.map((row) => ({
            seasonId: row.season_id,
            frameId: row.frame_id,
            grantedAt: row.granted_at instanceof Date
                ? row.granted_at.toISOString()
                : row.granted_at
        }));

    } catch (error) {

        if (error && error.code === "42P01") {
            return [];
        }
        throw error;

    }

}

const FRAME_ID_PATTERN = /^[a-z0-9-]{1,48}$/;

/**
 * The frame this player has equipped (Step445A), or null.
 * The choice lives in users.preferences.frame (migration 063
 * JSONB - the boardDesign pattern, no new column) and is
 * honoured only while a user_season_frames row proves the
 * player earned that frame: a stored choice without the
 * grant reads as no frame, never as ownership. A pre-063/073
 * database reads as null rather than failing the screen.
 */
export async function equippedSeasonFrame(db, userId) {

    if (!db || typeof db.query !== "function" ||
        typeof userId !== "string" || !UUID_PATTERN.test(userId)) {
        return null;
    }

    try {

        const result = await db.query(
            `
            SELECT f.frame_id
            FROM users u
            JOIN user_season_frames f
              ON f.user_id = u.id
             AND f.frame_id = u.preferences ->> 'frame'
            WHERE u.id = $1
            LIMIT 1
            `,
            [userId]);

        return result.rows.length
            ? result.rows[0].frame_id : null;

    } catch (error) {

        if (error && (error.code === "42P01" ||
            error.code === "42703")) {
            return null;
        }
        throw error;

    }

}

/**
 * Equips an owned season frame, or clears it with null
 * (Step445A). One statement, BoardDesignService.equip's
 * pattern: the choice is written only if the grant row
 * exists at that moment, so no request can equip a frame
 * the player never earned. Cosmetic only - no money, rating
 * or match value reads it.
 *
 * @returns {Promise<{ok: boolean, equipped?: string|null,
 *   error?: string}>}
 */
export async function equipSeasonFrame(db, userId, frameId) {

    if (!db || typeof db.query !== "function" ||
        typeof userId !== "string" || !UUID_PATTERN.test(userId)) {
        return { ok: false, error: "UNAUTHENTICATED" };
    }

    if (frameId !== null &&
        (typeof frameId !== "string" ||
            !FRAME_ID_PATTERN.test(frameId))) {
        return { ok: false, error: "UNKNOWN_FRAME" };
    }

    try {

        const result = frameId === null
            ? await db.query(
                `
                UPDATE users
                SET preferences =
                        COALESCE(preferences, '{}'::jsonb) - 'frame',
                    updated_at = NOW()
                WHERE id = $1
                RETURNING id
                `,
                [userId])
            : await db.query(
                `
                UPDATE users
                SET preferences =
                        COALESCE(preferences, '{}'::jsonb) ||
                        jsonb_build_object('frame', $2::text),
                    updated_at = NOW()
                WHERE id = $1
                AND EXISTS (
                    SELECT 1 FROM user_season_frames
                    WHERE user_id = $1 AND frame_id = $2
                )
                RETURNING id
                `,
                [userId, frameId]);

        if (result.rows.length === 0) {
            return { ok: false, error: frameId === null
                ? "PLAYER_NOT_FOUND" : "FRAME_NOT_OWNED" };
        }

        return { ok: true, equipped: frameId };

    } catch (error) {

        // Pre-073 (no grant table) nobody owns a frame yet;
        // pre-063 (no preferences) the choice cannot persist.
        if (error && (error.code === "42P01" ||
            error.code === "42703")) {
            return { ok: false, error: "FRAME_NOT_OWNED" };
        }
        throw error;

    }

}
