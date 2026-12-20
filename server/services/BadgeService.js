// ============================================================
// BADGES + AVATAR OWNERSHIP (2026-12-15, client changes §3/§4)
// ============================================================
//
// The one grant path for badges and earnable avatars. Three
// badge earn paths (box, seasonal rollover, level milestone)
// and three avatar earn paths (box, seasonal, good shot) all
// land here, so idempotency is enforced in exactly one place:
// UNIQUE(user_id, badge_id) / UNIQUE(user_id, avatar_id) in
// migration 061, with ON CONFLICT DO NOTHING on every grant.
// A retried settlement, rollover or claim therefore grants
// nothing twice; a duplicate BOX roll converts to Coins
// instead (never a dead prize).
//
// ---- COSMETIC ONLY, NEVER USDT ----
// The only money this file touches is CoinsService.earn()
// for duplicate box prizes. No wallet, no ledger, no stake,
// fee, matching or win-target input reads these tables.
//
// ---- FAILURE ISOLATION ----
// Callers inside a money transaction (settlement level
// grants) use the *Guarded variants: SAVEPOINT first, and a
// badge fault rolls back only to the savepoint - it can
// never roll back a payout. Callers after COMMIT (good-shot
// claim, weekly box) are best-effort try/catch. The daily
// box runs inside the daily claim transaction itself, where
// atomicity with the claim row is the point.
//
// ---- DEFAULT AVATARS NEED NO ROW ----
// The original twelve are catalogue default-free
// (shared/avatars/avatarCatalogue.js). Ownership checks pass
// for them without a query result; grantAvatar refuses to
// write a row for one, so user_avatars only ever holds
// earned avatars.

import {
    BADGE_SOURCES, AVATAR_SOURCES, BOX_DUPLICATE_COINS,
    FEATURED_BADGE_LIMIT, GOOD_SHOT_AVATAR,
    levelBadgesForLevel, rollMysteryBox, seasonalAvatarsFor
} from "../config/badges.js";
import {
    resolveBadge, seasonalBadgeId
} from "../../shared/badges/badgeCatalogue.js";
import {
    AVATAR_CATALOGUE, AVATAR_CATALOGUE_IDS, avatarEntry,
    isDefaultAvatar
} from "../../shared/avatars/avatarCatalogue.js";
import CoinsService from "./CoinsService.js";
import TemporarySkinService from "./TemporarySkinService.js";
import { rateShot } from "./BestShotService.js";

export const BADGE_ERROR = Object.freeze({
    UNAUTHENTICATED: "UNAUTHENTICATED",
    UNKNOWN_BADGE: "UNKNOWN_BADGE",
    UNKNOWN_AVATAR: "UNKNOWN_AVATAR",
    AVATAR_NOT_OWNED: "AVATAR_NOT_OWNED",
    BADGE_NOT_OWNED: "BADGE_NOT_OWNED",
    INVALID_SOURCE: "INVALID_SOURCE",
    INVALID_FEATURED: "INVALID_FEATURED",
    UNAVAILABLE: "UNAVAILABLE"
});

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SEASON_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

const fail = (error, extra = {}) => ({ ok: false, error, ...extra });

const isUser = (userId) =>
    typeof userId === "string" && UUID_PATTERN.test(userId);

/** True when the error is "relation does not exist" (pre-061). */
const missingTable = (error) => error && error.code === "42P01";

export default class BadgeService {

    // --------------------------------------------------------
    // Grants
    // --------------------------------------------------------

    /**
     * Grants one badge. Idempotent: re-granting an owned
     * badge returns { ok: true, granted: false }.
     *
     * @param {{query: Function}} db - pool or tx client
     * @param {string} userId
     * @param {string} badgeId - catalogue id (seasonal ids
     *   carry their season: season-gold-2026-12)
     * @param {string} source - one of BADGE_SOURCES
     * @param {{seasonId?: string|null}} [options]
     */
    static async grantBadge(db, userId, badgeId, source,
        { seasonId = null } = {}) {

        if (!isUser(userId)) {
            return fail(BADGE_ERROR.UNAUTHENTICATED);
        }

        const resolved = resolveBadge(badgeId);

        if (!resolved) {
            return fail(BADGE_ERROR.UNKNOWN_BADGE);
        }

        if (!BADGE_SOURCES.includes(source)) {
            return fail(BADGE_ERROR.INVALID_SOURCE);
        }

        const stamp = seasonId || resolved.seasonId || null;

        if (stamp !== null && !SEASON_PATTERN.test(stamp)) {
            return fail(BADGE_ERROR.UNKNOWN_BADGE);
        }

        const result = await db.query(
            `
            INSERT INTO user_badges
                (user_id, badge_id, source, season_id)
            VALUES ($1, $2, $3, $4)
            ON CONFLICT (user_id, badge_id) DO NOTHING
            RETURNING badge_id
            `,
            [userId, badgeId, source, stamp]
        );

        return {
            ok: true,
            badgeId,
            granted: result.rows.length > 0,
            seasonId: stamp
        };

    }

    /**
     * Grants one earnable avatar. Idempotent, like badges.
     * Default-free avatars are never written (see header):
     * they return granted:false with reason DEFAULT_FREE.
     */
    static async grantAvatar(db, userId, avatarId, source,
        { seasonId = null } = {}) {

        if (!isUser(userId)) {
            return fail(BADGE_ERROR.UNAUTHENTICATED);
        }

        const entry = avatarEntry(avatarId);

        if (!entry) {
            return fail(BADGE_ERROR.UNKNOWN_AVATAR);
        }

        if (!AVATAR_SOURCES.includes(source)) {
            return fail(BADGE_ERROR.INVALID_SOURCE);
        }

        if (entry.tier === "default") {
            return {
                ok: true, avatarId, granted: false,
                reason: "DEFAULT_FREE"
            };
        }

        if (seasonId !== null && !SEASON_PATTERN.test(seasonId)) {
            return fail(BADGE_ERROR.UNKNOWN_AVATAR);
        }

        const result = await db.query(
            `
            INSERT INTO user_avatars
                (user_id, avatar_id, source, season_id)
            VALUES ($1, $2, $3, $4)
            ON CONFLICT (user_id, avatar_id) DO NOTHING
            RETURNING avatar_id
            `,
            [userId, avatarId, source, seasonId]
        );

        return {
            ok: true,
            avatarId,
            granted: result.rows.length > 0,
            seasonId
        };

    }

    // --------------------------------------------------------
    // Box (mystery 7-day streak + weekly mission, one roller)
    // --------------------------------------------------------

    /**
     * Applies one already-rolled box prize. Duplicate
     * badge/avatar -> Coins (BOX_DUPLICATE_COINS), credited
     * with source MYSTERY_BOX whatever box it was; the
     * reference carries the box source for audit.
     *
     * Runs on the caller's handle: inside the daily claim
     * transaction for the streak box, standalone for the
     * weekly box. Throws only on a database fault the caller
     * must decide about; a refused sub-grant returns ok:false.
     *
     * @returns the prize, annotated: duplicate/coins for a
     *   converted duplicate, expiresAt for a skin,
     *   coinsBalance when Coins moved.
     */
    static async applyBoxPrize(db, userId, prize, {
        source = "MYSTERY_BOX",
        referenceId = null,
        now = Date.now()
    } = {}) {

        if (!isUser(userId)) {
            return fail(BADGE_ERROR.UNAUTHENTICATED);
        }

        if (!prize || typeof prize.kind !== "string") {
            return fail(BADGE_ERROR.UNAVAILABLE);
        }

        const boxSource = source === "WEEKLY_BOX"
            ? "WEEKLY_BOX" : "MYSTERY_BOX";
        const reference = referenceId || boxSource;

        if (prize.kind === "COINS") {

            const earned = await CoinsService.earn(
                db, userId, prize.coins, "MYSTERY_BOX", reference);

            return earned.ok
                ? { ok: true, ...prize, coinsBalance: earned.coins }
                : fail(BADGE_ERROR.UNAVAILABLE);

        }

        if (prize.kind === "SKIN") {

            const skin = await TemporarySkinService.grant(
                db, userId, prize.skinId, prize.days,
                boxSource, { now });

            return skin.ok
                ? { ok: true, ...prize, expiresAt: skin.expiresAt }
                : fail(BADGE_ERROR.UNAVAILABLE);

        }

        if (prize.kind === "BADGE" || prize.kind === "AVATAR") {

            const granted = prize.kind === "BADGE"
                ? await BadgeService.grantBadge(
                    db, userId, prize.badgeId, boxSource)
                : await BadgeService.grantAvatar(
                    db, userId, prize.avatarId, boxSource);

            if (!granted.ok) {
                return fail(BADGE_ERROR.UNAVAILABLE);
            }

            if (granted.granted) {
                return { ok: true, ...prize, duplicate: false };
            }

            // Already owned: convert to Coins, never a dead prize.
            const coins = BOX_DUPLICATE_COINS[prize.kind];
            const earned = await CoinsService.earn(
                db, userId, coins, "MYSTERY_BOX", reference);

            return earned.ok
                ? {
                    ok: true, ...prize, duplicate: true,
                    coins, coinsBalance: earned.coins
                }
                : fail(BADGE_ERROR.UNAVAILABLE);

        }

        return fail(BADGE_ERROR.UNAVAILABLE);

    }

    /**
     * Rolls and opens one box standalone (the weekly-mission
     * box). The daily streak box rolls inside its claim
     * transaction instead and calls applyBoxPrize directly.
     */
    static async openBox(db, userId, {
        source = "WEEKLY_BOX",
        random = Math.random,
        referenceId = null,
        now = Date.now()
    } = {}) {

        // One uniform roll: the position within the prize
        // slice is itself uniform, so it picks within the
        // kind without a second draw.
        const prize = rollMysteryBox(random());

        return BadgeService.applyBoxPrize(db, userId, prize, {
            source, referenceId, now
        });

    }

    // --------------------------------------------------------
    // Level milestones (settlement tx, SAVEPOINT-guarded)
    // --------------------------------------------------------

    /**
     * Grants every milestone badge at or below each player's
     * level. Granting all reached milestones (not only the
     * one crossed this match) makes the hook self-healing:
     * a player who crossed a milestone before 061, or whose
     * grant faulted once, is caught up on their next settled
     * match. Idempotent by UNIQUE.
     *
     * MUST be called inside the settlement transaction with
     * its client; guarded by a SAVEPOINT so a badge fault
     * rolls back only the badges, never the payout. Never
     * throws.
     *
     * @param {object} client - tx client
     * @param {Array<{userId: string, level: number}>} players
     * @returns {Promise<{ok: boolean, granted: string[]}>}
     *   granted as "userId:badgeId" for logging/tests.
     */
    static async grantLevelMilestonesGuarded(client, players) {

        const granted = [];

        try {

            await client.query("SAVEPOINT badge_level_grants");

            for (const player of players || []) {

                if (!player || !isUser(player.userId)) {
                    continue;
                }

                for (const badgeId of
                    levelBadgesForLevel(player.level)) {

                    const result = await BadgeService.grantBadge(
                        client, player.userId, badgeId, "LEVEL");

                    if (result.ok && result.granted) {
                        granted.push(`${player.userId}:${badgeId}`);
                    }

                }

            }

            await client.query("RELEASE SAVEPOINT badge_level_grants");

            return { ok: true, granted };

        } catch (error) {

            try {
                await client.query(
                    "ROLLBACK TO SAVEPOINT badge_level_grants");
                await client.query(
                    "RELEASE SAVEPOINT badge_level_grants");
            } catch {
                // The transaction itself is gone; settlement's
                // own catch owns what happens next.
            }

            console.error(
                "[badges] level milestone grant failed, " +
                "settlement continues: " +
                (error && error.message));

            return { ok: false, granted: [] };

        }

    }

    /**
     * One-off backfill: every existing player gets the
     * milestone badges for the level they already hold
     * (source BACKFILL). Idempotent - a second run grants
     * nothing. Run once after migration 061 deploys
     * (scripts/backfill-level-badges.mjs); the settlement
     * hook above also catches players up individually, so
     * this is for the shelf to be right before their next
     * match, not a correctness requirement.
     *
     * Level is derived from exp exactly as RankingService
     * derives it - the stored users.level column is written
     * by the same derivation, and reading it keeps this a
     * single set-based statement per milestone.
     */
    static async backfillLevelBadges(db) {

        let granted = 0;

        for (const badgeId of levelBadgesForLevel(100)) {

            const milestone = resolveBadge(badgeId).milestone;

            const result = await db.query(
                `
                INSERT INTO user_badges
                    (user_id, badge_id, source)
                SELECT id, $1, 'BACKFILL'
                FROM users
                WHERE level >= $2
                ON CONFLICT (user_id, badge_id) DO NOTHING
                `,
                [badgeId, milestone]
            );

            granted += result.rowCount || 0;

        }

        return { ok: true, granted };

    }

    // --------------------------------------------------------
    // Seasonal grants (rollover job)
    // --------------------------------------------------------

    /**
     * The finishing tier band's badge + the season's
     * tier-gated avatars for one player. Idempotent, so the
     * rollover job may call it on both the PAID and the
     * ALREADY_PAID path (a season rolled over before 061
     * still grants its badge on a re-run). Guarded variant:
     * SAVEPOINT when the caller is in a transaction, plain
     * try/catch otherwise. Never throws.
     */
    static async grantSeasonalGuarded(db, {
        userId, seasonId, tier, inTransaction = false
    } = {}) {

        const empty = { ok: false, badgeId: null, avatarIds: [] };

        if (!isUser(userId) ||
            typeof seasonId !== "string" ||
            !SEASON_PATTERN.test(seasonId)) {
            return empty;
        }

        try {

            if (inTransaction) {
                await db.query("SAVEPOINT badge_seasonal_grants");
            }

            // One seasonal badge per season: a rollover re-run
            // recomputes the tier from the RESET rating
            // (everyone is Bronze after rollover), so without
            // this check a Gold finisher would collect a
            // Bronze badge on the second run. If any badge
            // already carries this season stamp, the badge
            // half is done; avatars below still catch up.
            const existing = await db.query(
                `
                SELECT 1 FROM user_badges
                WHERE user_id = $1 AND season_id = $2
                LIMIT 1
                `,
                [userId, seasonId]);

            const badgeId = existing.rows.length > 0
                ? null
                : seasonalBadgeId(tier, seasonId);
            let grantedBadge = null;

            if (badgeId) {

                const result = await BadgeService.grantBadge(
                    db, userId, badgeId, "SEASON", { seasonId });

                if (result.ok && result.granted) {
                    grantedBadge = badgeId;
                }

            }

            const avatarIds = [];

            for (const avatarId of
                seasonalAvatarsFor(seasonId, tier)) {

                const result = await BadgeService.grantAvatar(
                    db, userId, avatarId, "SEASON", { seasonId });

                if (result.ok && result.granted) {
                    avatarIds.push(avatarId);
                }

            }

            if (inTransaction) {
                await db.query(
                    "RELEASE SAVEPOINT badge_seasonal_grants");
            }

            return { ok: true, badgeId: grantedBadge, avatarIds };

        } catch (error) {

            if (inTransaction) {
                try {
                    await db.query(
                        "ROLLBACK TO SAVEPOINT badge_seasonal_grants");
                    await db.query(
                        "RELEASE SAVEPOINT badge_seasonal_grants");
                } catch {
                    // See grantLevelMilestonesGuarded.
                }
            }

            console.error(
                "[badges] seasonal grant failed for " +
                `${userId} season=${seasonId}: ` +
                (error && error.message));

            return empty;

        }

    }

    // --------------------------------------------------------
    // Good-shot avatar claim (after COMMIT, best-effort)
    // --------------------------------------------------------

    /**
     * One genuinely great shot in any settled match - win or
     * lose, any stake - grants the shot avatar once, ever.
     * `shots` are the player's rated shots from the
     * settlement feed (BestShotService.rateShot inputs).
     * Never throws; a fault is logged and the claim simply
     * does not happen this match (the next great shot
     * retries it, UNIQUE keeps it once-ever).
     */
    static async claimGoodShotAvatar(db, userId, shots) {

        if (!isUser(userId) || !Array.isArray(shots) ||
            shots.length === 0) {
            return { ok: false, granted: false, bestScore: 0 };
        }

        let bestScore = 0;

        for (const shot of shots) {
            bestScore = Math.max(bestScore, rateShot(shot || {}));
        }

        if (bestScore < GOOD_SHOT_AVATAR.minScore) {
            return { ok: false, granted: false, bestScore };
        }

        try {

            const result = await BadgeService.grantAvatar(
                db, userId, GOOD_SHOT_AVATAR.avatarId, "GOOD_SHOT");

            return {
                ok: result.ok,
                granted: Boolean(result.ok && result.granted),
                avatarId: GOOD_SHOT_AVATAR.avatarId,
                bestScore
            };

        } catch (error) {

            console.error(
                "[badges] good-shot avatar claim failed for " +
                `${userId}: ` + (error && error.message));

            return { ok: false, granted: false, bestScore };

        }

    }

    // --------------------------------------------------------
    // Ownership + featured shelf + profile payload
    // --------------------------------------------------------

    /**
     * May this player wear this avatar? Default-free ids pass
     * without a row; earnable ids need a user_avatars row.
     * Unknown ids are refused as UNKNOWN_AVATAR (the route
     * answers 400), known-but-unowned as AVATAR_NOT_OWNED
     * with the how-to-earn reason (the route answers 403).
     * Pre-061 (table missing) defaults still pass and
     * earnable ids refuse - fail closed, never open.
     */
    static async checkAvatarOwnership(db, userId, avatarId) {

        // Explicit initials choice: stored as "initials",
        // distinct from null (never picked). Always allowed.
        if (avatarId === "initials") {
            return { ok: true, avatarId, tier: "default" };
        }

        const entry = avatarEntry(avatarId);

        if (!entry) {
            return fail(BADGE_ERROR.UNKNOWN_AVATAR, {
                reason: "That avatar does not exist."
            });
        }

        if (entry.tier === "default") {
            return { ok: true, avatarId, tier: entry.tier };
        }

        if (!isUser(userId)) {
            return fail(BADGE_ERROR.UNAUTHENTICATED);
        }

        try {

            const result = await db.query(
                `
                SELECT 1 FROM user_avatars
                WHERE user_id = $1 AND avatar_id = $2
                `,
                [userId, avatarId]
            );

            if (result.rows.length > 0) {
                return { ok: true, avatarId, tier: entry.tier };
            }

        } catch (error) {

            if (!missingTable(error)) {
                throw error;
            }

        }

        return fail(BADGE_ERROR.AVATAR_NOT_OWNED, {
            reason: entry.howToEarn,
            howToEarn: entry.howToEarn,
            tier: entry.tier
        });

    }

    /**
     * Sets the featured shelf: up to FEATURED_BADGE_LIMIT
     * owned badge ids, in shelf order. Validates ownership
     * of every id first; an unowned id refuses the whole
     * update (BADGE_NOT_OWNED) and nothing changes. Runs in
     * one transaction when the handle can connect, so the
     * shelf is never half-written.
     */
    static async setFeaturedBadges(db, userId, badgeIds,
        { inTransaction = false } = {}) {

        if (!isUser(userId)) {
            return fail(BADGE_ERROR.UNAUTHENTICATED);
        }

        if (!Array.isArray(badgeIds) ||
            badgeIds.length > FEATURED_BADGE_LIMIT ||
            badgeIds.some((id) => typeof id !== "string") ||
            new Set(badgeIds).size !== badgeIds.length) {

            return fail(BADGE_ERROR.INVALID_FEATURED, {
                reason: `Choose up to ${FEATURED_BADGE_LIMIT} ` +
                    "different badges to feature."
            });

        }

        const run = async (handle) => {

            if (badgeIds.length > 0) {

                const owned = await handle.query(
                    `
                    SELECT badge_id FROM user_badges
                    WHERE user_id = $1
                      AND badge_id = ANY($2::text[])
                    `,
                    [userId, badgeIds]
                );

                if (owned.rows.length !== badgeIds.length) {
                    return fail(BADGE_ERROR.BADGE_NOT_OWNED, {
                        reason: "You can only feature badges " +
                            "you have earned."
                    });
                }

            }

            await handle.query(
                `
                UPDATE user_badges
                SET featured_position = NULL
                WHERE user_id = $1
                  AND featured_position IS NOT NULL
                `,
                [userId]
            );

            for (let i = 0; i < badgeIds.length; i += 1) {

                await handle.query(
                    `
                    UPDATE user_badges
                    SET featured_position = $3
                    WHERE user_id = $1 AND badge_id = $2
                    `,
                    [userId, badgeIds[i], i + 1]
                );

            }

            return { ok: true, featuredBadges: [...badgeIds] };

        };

        if (!inTransaction && db &&
            typeof db.connect === "function") {

            const client = await db.connect();

            try {

                await client.query("BEGIN");

                const result = await run(client);

                await client.query(
                    result.ok ? "COMMIT" : "ROLLBACK");

                return result;

            } catch (error) {

                try {
                    await client.query("ROLLBACK");
                } catch {
                    // Connection gone; transaction went with it.
                }

                throw error;

            } finally {

                client.release();

            }

        }

        return run(db);

    }

    /**
     * The profile payload pieces: owned badges (catalogue
     * resolved, featured first), the featured ids in shelf
     * order, and the full avatar catalogue with owned/locked
     * state + how-to-earn + season stamp for the picker.
     * Pre-061 the tables are missing and this answers the
     * honest empty shelf with defaults owned - the profile
     * still loads.
     */
    static async profileCosmetics(db, userId) {

        const empty = {
            badges: [],
            featuredBadges: [],
            avatars: AVATAR_CATALOGUE_IDS.map((id) => ({
                ...AVATAR_CATALOGUE[id],
                owned: isDefaultAvatar(id),
                seasonId: null
            }))
        };

        if (!isUser(userId)) {
            return empty;
        }

        try {

            const [badgeRows, avatarRows] = await Promise.all([
                db.query(
                    `
                    SELECT badge_id, source, season_id,
                           featured_position, earned_at
                    FROM user_badges
                    WHERE user_id = $1
                    ORDER BY featured_position ASC NULLS LAST,
                             earned_at DESC
                    `,
                    [userId]),
                db.query(
                    `
                    SELECT avatar_id, source, season_id, earned_at
                    FROM user_avatars
                    WHERE user_id = $1
                    `,
                    [userId])
            ]);

            const badges = badgeRows.rows
                .map((row) => {

                    const resolved = resolveBadge(row.badge_id);

                    if (!resolved) {
                        return null;
                    }

                    return {
                        id: row.badge_id,
                        name: resolved.name,
                        rarity: resolved.rarity,
                        earnType: resolved.earnType,
                        howToEarn: resolved.howToEarn,
                        source: row.source,
                        seasonId: row.season_id || null,
                        featuredPosition:
                            row.featured_position === null
                                ? null
                                : Number(row.featured_position),
                        earnedAt: row.earned_at
                    };

                })
                .filter(Boolean);

            const featuredBadges = badges
                .filter((b) => b.featuredPosition !== null)
                .sort((a, b) =>
                    a.featuredPosition - b.featuredPosition)
                .map((b) => b.id);

            const ownedAvatars = new Map(
                avatarRows.rows.map((row) => [row.avatar_id, row]));

            const avatars = AVATAR_CATALOGUE_IDS.map((id) => {

                const entry = AVATAR_CATALOGUE[id];
                const owned = ownedAvatars.get(id);

                return {
                    ...entry,
                    owned: entry.tier === "default" ||
                        Boolean(owned),
                    seasonId: owned
                        ? (owned.season_id || null)
                        : null
                };

            });

            return { badges, featuredBadges, avatars };

        } catch (error) {

            if (missingTable(error)) {
                return empty;
            }

            throw error;

        }

    }

    /** Another player's featured shelf ids, shelf order. */
    static async featuredBadgesFor(db, userId) {

        if (!isUser(userId)) {
            return [];
        }

        try {

            const result = await db.query(
                `
                SELECT badge_id FROM user_badges
                WHERE user_id = $1
                  AND featured_position IS NOT NULL
                ORDER BY featured_position ASC
                `,
                [userId]
            );

            return result.rows.map((row) => row.badge_id);

        } catch (error) {

            if (missingTable(error)) {
                return [];
            }

            throw error;

        }

    }

    /**
     * Slot-1 featured badge for several users at once, as a
     * Map userId -> badgeId (Wave 7: the seats of a starting
     * match, so the lobby Watch strip can chip each masked
     * seat). One query for both seats, the equippedFor shape
     * CueSkinService already uses for cue skins. Users with
     * an empty shelf are simply absent from the map; a
     * pre-061 database (no user_badges) reads as nobody
     * featuring anything, never as a failed match start.
     * Cosmetic only, like every read in this file.
     */
    static async featuredBadgeForUsers(db, userIds) {

        const ids = Array.isArray(userIds)
            ? [...new Set(userIds.filter(isUser))]
            : [];
        const featured = new Map();

        if (!db || typeof db.query !== "function" ||
            ids.length === 0) {
            return featured;
        }

        try {

            const result = await db.query(
                `
                SELECT user_id, badge_id FROM user_badges
                WHERE user_id = ANY($1::uuid[])
                  AND featured_position = 1
                `,
                [ids]
            );

            for (const row of result.rows) {
                if (typeof row.badge_id === "string" &&
                    row.badge_id) {
                    featured.set(row.user_id, row.badge_id);
                }
            }

            return featured;

        } catch (error) {

            if (missingTable(error)) {
                return featured;
            }

            throw error;

        }

    }

}
