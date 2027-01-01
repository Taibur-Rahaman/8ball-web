// ============================================================
// SEASON ROLLOVER JOB (2026-12-13, Step 3)
// ============================================================
//
// The scheduled job that closes a finished month: every player
// who played that season is paid their finishing tier's Coins
// once, granted their tier cue skin, and reset to the base
// visible rating (1000) for the new season.
//
// ---- NOT A ROUTE ----
// There is no admin role to guard a rollover endpoint with, and
// a player-triggered reset would be a hole (seasons.routes.js
// says the same). This module is invoked by a scheduler
// (SeasonRolloverScheduler.js) or by the CLI
// (scripts/run-season-rollover.mjs). It imports no express and
// registers no route.
//
// ---- WHAT IT PAYS, AND WHERE THE RECORD LIVES ----
//   Coins: CoinsLedger.grant(userId, reward.coins,
//     "SEASON_REWARD", seasonId) -> CoinsService.earn(..., "SEASON",
//     seasonId). The amount is whatever
//     SeasonService.rewardForTier() says for the player's
//     finishing tier; nothing here invents an amount.
//   Skin: CueSkinService.grantSeasonSkin — a 7-day temporary skin
//     with source 'SEASON' (see that method for why it is not a
//     cue_skin_grants row). Best-effort: a skin failure never
//     blocks the Coins or the rating reset.
//   Badge + avatars (plan §3/§4, 2026-12-15): the finishing
//     tier band's season-stamped badge and the season's
//     tier-gated avatars (server/config/badges.js), granted
//     through BadgeService on BOTH the paid and the
//     already-paid path - idempotent by UNIQUE, so a season
//     rolled over before migration 061 still grants its
//     badge on a re-run, and no re-run grants twice.
//     Best-effort behind a SAVEPOINT in the transactional
//     path: a badge fault never blocks Coins or the reset.
//   Frame (migration 073, Wave 14): the finishing tier's
//     frame id is persisted in user_season_frames, granted
//     idempotently on BOTH the paid and already-paid paths
//     (grantSeasonFrameGuarded, best-effort behind a
//     SAVEPOINT, never blocks Coins or the reset) - so a
//     season paid before 073 backfills its frame on the
//     next re-run. On that path the finishing tier is
//     recovered from the paid SEASON Coins amount
//     (tierForSeasonCoins): the visible rating has already
//     reset to Bronze by then, and the frame must be the
//     tier actually finished in, not Bronze.
//
// ---- IDEMPOTENCY: A SECOND RUN NEVER DOUBLE-PAYS ----
// No new table is in scope, so the durable record of a paid
// season is the coin_transactions row itself: one SEASON earn
// per (user, seasonId), with reference_id = seasonId. Before
// paying a player the job looks for that row; if it is there
// the player is counted ALREADY_PAID and paid nothing. Their
// rating is NOT reset again (Step497 audit): the scheduler
// ticks daily and on every boot, so re-resetting on the
// ALREADY_PAID path wiped the new season's rating progress
// every day. The production path pays and resets in one
// transaction, so a paid row already implies the reset
// committed with it; a rating above base on a re-run is new
// season progress, not a missed reset. The check is the
// record — it survives restarts, because Postgres holds it,
// and the job keeps no in-memory state at all.
//
// Two runs at the same instant are serialised by a Postgres
// advisory lock (one per season) when the caller hands in a
// pool: the whole run is one transaction on one client, so the
// check-then-pay for a player cannot interleave with another
// run's. A caller that hands in a bare { query } handle (the
// unit-test shape) gets the same sequential behaviour for
// re-runs, but NOT the cross-process serialisation — two
// concurrent runs on a bare handle could both pass the check
// before either pays. The CLI and the scheduler always pass
// the pool.
//
// ---- THE HIDDEN POINT IS NEVER TOUCHED ----
// The job updates exactly one column: users.rating. It never
// selects, reads or writes player_skill_points, and the test
// asserts that no query it issues mentions it. A reset that
// moved the hidden point would silently re-rank every player
// once a month and break auto-matching.
//
// ---- WHO IS PAID ----
// Players whose users row was created before the season ended
// (created_at < season end). Someone who joined after the
// season cannot be paid for a season they did not play — and
// a second run must not pay them either, which is why the
// cutoff is the season's end, not "now".

import { CoinsLedger } from "../services/CoinsService.js";
import CueSkinService from "../services/CueSkinService.js";
import {
    SEASON_BASE_RATING, seasonIdFor, rolloverPlayers,
    grantSeasonFrameGuarded, tierForSeasonCoins
} from "../services/SeasonService.js";
import BadgeService from "../services/BadgeService.js";
import NotificationService, {
    PostgresNotificationStore,
    NOTIFICATION_KINDS,
    seasonRewardDedupeKey
} from "../services/NotificationService.js";
import { announceNotification }
    from "../net/notificationNotifier.js";

export const SEASON_ROLLOVER_ERROR = Object.freeze({
    INVALID_SEASON: "INVALID_SEASON",
    SEASON_NOT_FINISHED: "SEASON_NOT_FINISHED",
    UNAVAILABLE: "UNAVAILABLE"
});

const SEASON_ID_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** First instant of the month AFTER seasonId (UTC): the season's end. */
export function seasonEndsAtFor(seasonId) {

    if (typeof seasonId !== "string" || !SEASON_ID_PATTERN.test(seasonId)) {
        return null;
    }

    const year = Number(seasonId.slice(0, 4));
    const month = Number(seasonId.slice(5, 7)); // 1-12

    return new Date(Date.UTC(year, month, 1)).toISOString();

}

/** A date inside the season (the 15th, UTC), for rolloverPlayers(). */
function midSeasonDate(seasonId) {

    const year = Number(seasonId.slice(0, 4));
    const month = Number(seasonId.slice(5, 7)); // 1-12

    return new Date(Date.UTC(year, month - 1, 15));

}

/** The most recently finished season relative to `now`. */
export function previousSeasonId(now = Date.now()) {

    const d = new Date(now);

    return seasonIdFor(
        new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)));

}

/**
 * Rolls one finished season over.
 *
 * @param {{query: Function, connect?: Function}} db - the pg pool
 *   (transactional path, with the advisory lock) or a bare
 *   { query } handle (sequential re-runs only — see the header).
 * @param {object} [options]
 * @param {string} [options.seasonId] - "YYYY-MM". Defaults to the
 *   most recently finished season. A season that has not ended
 *   yet is refused, never rolled over early.
 * @param {number} [options.now] - ms epoch, for tests.
 * @param {CoinsLedger} [options.coins] - defaults to a ledger
 *   over the same handle the job runs on.
 * @param {Function} [options.grantSeasonSkin] - (handle, userId,
 *   skinId, { now }) => result. Defaults to
 *   CueSkinService.grantSeasonSkin. Injected in tests to simulate
 *   a skin-store failure.
 * @param {object} [options.notifications] - NotificationService
 *   for the SEASON_REWARD notification (Wave 13). Defaults to
 *   a Postgres-backed service on the rollover client when the
 *   caller hands in a pool (the scheduler/CLI path); a bare
 *   { query } handle gets none unless one is injected, so
 *   unit-test doubles see no new queries. Pass null to disable.
 *
 * @returns {Promise<object>} { ok, seasonId, players, paid,
 *   alreadyPaid, failed, skinsGranted, skinsFailed, totalCoins,
 *   results: [{ userId, seasonId, previousRating, tier, reward,
 *   rating, hiddenPoint, status, coinsPaid, skinGranted, ... }] }
 *   `status` is PAID / ALREADY_PAID / FAILED. `reward.frame` is
 *   the tier's cosmetic frame id, persisted in
 *   user_season_frames (migration 073); `frameGranted` names
 *   the frame this run newly granted, or null. `hiddenPoint`
 *   is carried through untouched by
 *   rolloverPlayers, never read from the database here.
 */
export async function runSeasonRollover(db, {
    seasonId = previousSeasonId(),
    now = Date.now(),
    coins = null,
    grantSeasonSkin = (handle, userId, skinId, opts) =>
        CueSkinService.grantSeasonSkin(handle, userId, skinId, opts),
    notifications = undefined
} = {}) {

    if (!db || typeof db.query !== "function") {
        return { ok: false, error: SEASON_ROLLOVER_ERROR.UNAVAILABLE };
    }

    if (typeof seasonId !== "string" || !SEASON_ID_PATTERN.test(seasonId)) {
        return { ok: false, error: SEASON_ROLLOVER_ERROR.INVALID_SEASON };
    }

    const endsAt = seasonEndsAtFor(seasonId);

    if (!endsAt || Date.parse(endsAt) > now) {
        return { ok: false, error: SEASON_ROLLOVER_ERROR.SEASON_NOT_FINISHED };
    }

    // One transaction on one client when the caller is a pool, so
    // the advisory lock serialises concurrent runs of this season
    // and the whole rollover commits or rolls back together.
    if (typeof db.connect === "function") {

        const client = await db.connect();

        try {

            await client.query("BEGIN");

            await client.query(
                "SELECT pg_advisory_xact_lock(hashtext($1))",
                [`season-rollover:${seasonId}`]);

            const announcements = [];

            const result = await rolloverOn(client, {
                seasonId, endsAt, now, coins, grantSeasonSkin,
                inTransaction: true,
                notifications: notifications === undefined
                    ? new NotificationService({
                        store: new PostgresNotificationStore(client)
                    })
                    : notifications,
                announcements
            });

            await client.query("COMMIT");

            // Announced only after the commit: a live nudge
            // for a row that rolled back would badge a
            // notification that does not exist.
            for (const { userId, notification } of announcements) {
                announceNotification(userId, notification);
            }

            return result;

        } catch (error) {

            try {
                await client.query("ROLLBACK");
            } catch {
                // the connection is gone; the transaction went with it
            }

            throw error;

        } finally {

            client.release();

        }

    }

    const announcements = [];

    const result = await rolloverOn(db, {
        seasonId, endsAt, now, coins, grantSeasonSkin,
        notifications: notifications || null,
        announcements
    });

    for (const { userId, notification } of announcements) {
        announceNotification(userId, notification);
    }

    return result;

}

async function rolloverOn(handle, {
    seasonId, endsAt, now, coins, grantSeasonSkin,
    inTransaction = false, notifications = null,
    announcements = []
}) {

    const ledger = coins || new CoinsLedger(handle);

    // Players who were here before the season ended. Ordered, so
    // two runs over the same season walk the same list.
    const playersResult = await handle.query(
        `
        SELECT id, rating FROM users
        WHERE created_at < $1::timestamptz
        ORDER BY id
        `,
        [endsAt]);

    const planned = rolloverPlayers(
        playersResult.rows.map((row) => ({
            userId: row.id,
            rating: Number(row.rating)
        })),
        midSeasonDate(seasonId));

    const results = [];
    let paid = 0, alreadyPaid = 0, failed = 0;
    let skinsGranted = 0, skinsFailed = 0, totalCoins = 0;
    let badgesGranted = 0, avatarsGranted = 0, framesGranted = 0;

    // The finishing tier's frame for one finisher (see
    // header). Never throws; returns the newly granted
    // frame id, or null when already owned / refused.
    const grantFrame = async (plan, tier) => {

        const granted = await grantSeasonFrameGuarded(
            handle, {
                userId: plan.userId,
                seasonId,
                tier,
                inTransaction
            });

        if (granted.granted) {
            framesGranted += 1;
        }

        return granted.frameId;

    };

    // Badge + seasonal avatars for one finisher (see header).
    // Never throws; returns what was newly granted.
    const grantCosmetics = async (plan, tier = plan.tier) => {

        const granted = await BadgeService.grantSeasonalGuarded(
            handle, {
                userId: plan.userId,
                seasonId,
                tier,
                inTransaction
            });

        if (granted.badgeId) {
            badgesGranted += 1;
        }
        avatarsGranted += granted.avatarIds.length;

        return granted;

    };

    // SEASON_REWARD notification (Wave 13): one per finisher
    // per season, deduped, failure-isolated behind a
    // savepoint on the transactional path so a notification
    // fault never blocks Coins or the reset. Runs on BOTH
    // the paid and already-paid paths - a crash between
    // paying and notifying, or a season paid before this
    // feature existed, still notifies exactly once on the
    // re-run. No amount is carried: the notification says
    // the reward landed, never what it was.
    const notifyReward = async (plan, tier = plan.tier) => {

        if (!notifications ||
            typeof notifications.create !== "function") {
            return;
        }

        const input = {
            userId: plan.userId,
            kind: NOTIFICATION_KINDS.SEASON_REWARD,
            targetId: seasonId,
            seasonId,
            tier,
            dedupeKey: seasonRewardDedupeKey(seasonId)
        };

        let result;

        // On the transactional path the insert runs behind a
        // savepoint (createNotificationGuarded's contract,
        // applied to whichever service was injected): a
        // notification fault rolls back only itself.
        let savepoint = false;

        if (inTransaction) {
            try {
                await handle.query(
                    "SAVEPOINT notification_insert");
                savepoint = true;
            } catch {
                savepoint = false;
            }
        }

        try {

            result = await notifications.create(input);

            if (savepoint) {
                await handle.query(
                    "RELEASE SAVEPOINT notification_insert")
                    .catch(() => {});
            }

        } catch (error) {

            if (savepoint) {
                await handle.query(
                    "ROLLBACK TO SAVEPOINT notification_insert")
                    .catch(() => {});
                await handle.query(
                    "RELEASE SAVEPOINT notification_insert")
                    .catch(() => {});
            }

            console.error(
                "[season-rollover] reward notification " +
                "failed - reward stands: " +
                (error && error.message));

            return;

        }

        if (result && result.ok && result.created &&
            result.notification) {
            announcements.push({
                userId: plan.userId,
                notification: result.notification
            });
        }

    };

    for (const plan of planned) {

        // The durable record of a paid season: one SEASON earn
        // with this season as its reference. If it is there, the
        // reward was already paid — never pay it again.
        const already = await handle.query(
            `
            SELECT amount FROM coin_transactions
            WHERE user_id = $1 AND source = 'SEASON'
              AND reference_id = $2
            LIMIT 1
            `,
            [plan.userId, seasonId]);

        if (already.rows.length > 0) {

            // Paid already: never pay again, and never reset
            // the rating again (see header - daily/boot ticks
            // would wipe the new season). The finishing tier
            // comes from the amount actually paid: plan.tier
            // is recomputed from the CURRENT rating, which by
            // re-run time is the new season's, so badge,
            // avatars, frame and notification must all use
            // the recovered tier, not plan.tier.
            const finishingTier =
                tierForSeasonCoins(already.rows[0].amount) ||
                plan.tier;

            // Coins were paid by an earlier run; the badge /
            // avatars may not have been (a season rolled over
            // before migration 061). Idempotent either way.
            const cosmetics = await grantCosmetics(
                plan, finishingTier);

            // The frame may not have been granted either
            // (a season paid before migration 073).
            const frameGranted = await grantFrame(
                plan, finishingTier);

            await notifyReward(plan, finishingTier);

            alreadyPaid += 1;

            results.push({
                ...plan,
                status: "ALREADY_PAID",
                coinsPaid: 0,
                skinGranted: false,
                badgeGranted: cosmetics.badgeId,
                avatarsGranted: cosmetics.avatarIds,
                frameGranted
            });

            continue;

        }

        const granted = await ledger.grant(
            plan.userId, plan.reward.coins, "SEASON_REWARD", seasonId);

        if (!granted.ok) {

            // Coins did not land: the rating is NOT reset, so a
            // later re-run can still pay this player in full.
            failed += 1;

            results.push({
                ...plan,
                status: "FAILED",
                error: granted.error,
                coinsPaid: 0,
                skinGranted: false
            });

            continue;

        }

        // The skin is best-effort: a failure is recorded, never
        // thrown, and never blocks the Coins (already paid) or
        // the rating reset below.
        let skinGranted = false;
        let skinError = null;

        if (plan.reward.cueSkin) {

            try {

                const skin = await grantSeasonSkin(
                    handle, plan.userId, plan.reward.cueSkin, { now });

                skinGranted = Boolean(skin && skin.ok);

                if (!skinGranted) {
                    skinError = (skin && skin.error) || "SKIN_GRANT_FAILED";
                }

            } catch (error) {

                skinError = (error && error.message) || "SKIN_GRANT_FAILED";

            }

        }

        if (skinGranted) {
            skinsGranted += 1;
        } else if (plan.reward.cueSkin) {
            skinsFailed += 1;
        }

        // The tier band's badge + tier-gated seasonal
        // avatars, best-effort like the skin above.
        const cosmetics = await grantCosmetics(plan);

        // The finishing tier's frame, persisted (073),
        // best-effort like the badge above.
        const frameGranted = await grantFrame(plan, plan.tier);

        // The visible rating resets. The hidden point is never
        // mentioned in any statement here — it is not selected,
        // not updated, not read.
        await handle.query(
            `
            UPDATE users
            SET rating = $2, updated_at = NOW()
            WHERE id = $1
            `,
            [plan.userId, SEASON_BASE_RATING]);

        await notifyReward(plan);

        paid += 1;
        totalCoins += plan.reward.coins;

        results.push({
            ...plan,
            status: "PAID",
            coinsPaid: plan.reward.coins,
            skinGranted,
            badgeGranted: cosmetics.badgeId,
            avatarsGranted: cosmetics.avatarIds,
            frameGranted,
            ...(skinError ? { skinError } : {})
        });

    }

    return {
        ok: true,
        seasonId,
        players: planned.length,
        paid,
        alreadyPaid,
        failed,
        skinsGranted,
        skinsFailed,
        badgesGranted,
        avatarsGranted,
        framesGranted,
        totalCoins,
        results
    };

}

/**
 * Short name for the scheduler and the CLI. Same function, same
 * signature: runRollover(db, { seasonId }).
 */

/** Finished season ids oldest->newest within lookback (Step503). */
export function finishedSeasonIds(now = Date.now(), lookbackMonths = 12) {
    const ids = [];
    const d = new Date(now);
    for (let i = lookbackMonths; i >= 1; i -= 1) {
        ids.push(seasonIdFor(new Date(Date.UTC(
            d.getUTCFullYear(), d.getUTCMonth() - i, 1))));
    }
    return ids;
}

/**
 * Multi-month downtime catch-up: roll every finished season in
 * the lookback window oldest first. Each run is idempotent, so
 * already-paid seasons pay nothing and a missed older season's
 * reward is no longer lost when only the latest was targeted.
 */
export async function runSeasonRolloverCatchUp(db, {
    now = Date.now(), lookbackMonths = 12, seasonId: _latest, ...rest
} = {}) {
    const seasons = [];
    for (const seasonId of finishedSeasonIds(now, lookbackMonths)) {
        seasons.push(await runSeasonRollover(db,
            { seasonId, now, ...rest }));
    }
    const sum = (k) => seasons.reduce((a, r) => a + (r[k] || 0), 0);
    return {
        ok: seasons.every((r) => r.ok !== false),
        seasonId: previousSeasonId(now),
        seasons,
        players: sum("players"), paid: sum("paid"),
        alreadyPaid: sum("alreadyPaid"), failed: sum("failed"),
        totalCoins: sum("totalCoins")
    };
}

export const runRollover = runSeasonRollover;

export default runSeasonRollover;
