// ============================================================
// OFFLINE PRACTICE DRILLS - skeleton (WS5, 2026-12-12)
// ============================================================
//
// Plan §9: break drill, long-pot drill, safety drill -
// 2-minute modes, scored, feeding the hidden point.
//
// ---- WHAT A DRILL IS ----
// A timed solo mode with no opponent and no stake: the
// player gets a rack (or a set-up) and 120 seconds. The
// client reports what happened - pots, attempts, safeties -
// and the server scores it. The score is Coins-adjacent
// only: a good drill earns a small Coins grant (never USDT,
// plan §13), and the result is recorded as a hidden-point
// FEED record for the skill workstream.
//
// ---- THE HIDDEN-POINT FEED ----
// The skill workstream (§8/§10) owns the hidden point; this
// module does not compute it and must not invent it. What it
// produces is the feed record that workstream consumes:
//
//   { userId, kind: "drill", drill, score, subScores:
//     { pot, control, safety, break }, attempts, pots,
//     safeties, durationMs, at }
//
// Sub-scores are 0-100 each, from the drill's own numbers:
// pot = pots per attempt, control = position after the pot
// (reported by the client as balls left in good position -
// v1: pots that kept the turn), safety = successful safeties
// per attempt, break = balls potted on the break. A drill
// that does not exercise a sub-skill reports it as null, not
// 0 - the skill side must not read "no data" as "no skill".
//
// The feed is kept in memory (capped) and exposed through
// feedRecords() for inspection. It is ALSO delivered live:
// the onFeedRecord consumer passed at construction (wired in
// server.js to SkillPointService.recordDrillResult) receives
// each record as it is completed, so the skill workstream
// applies drill evidence without polling.
//
// ---- STORE (Wave 15, 2026-12-15) ----
// Active drills, scored completions (the feed/history) and
// the anti-farming limits are in Postgres (migration 074:
// drill_active, drill_completions) whenever the service is
// constructed with a `db` pool - which server.js does. The
// audit (P2) found the old in-memory Maps reset the 250
// Coins/day cap and the 60s cooldown on every restart,
// wiped the feed and lost any drill in progress; that is
// the bug this fixes. The limits are DERIVED from
// drill_completions (lastCompletedAt = max(completed_at),
// coinsToday = sum(reward_coins) over the UTC day), never
// stored separately, so they cannot drift from the history
// they limit.
//
// Without `db` (bare unit-test constructions, the ClubService
// P0-2 pattern) the service keeps the old in-memory
// behaviour and its synchronous returns. With `db`, start /
// feedRecords / feedRecordsFor return Promises of exactly
// the same shapes (complete was already async) - the routes
// await either way, so no response changes.
//
// Pre-074 (pool wired, migration not yet run): queries meet
// 42P01 and throw, so the routes answer 503 UNAVAILABLE.
// That is the fail-closed shape ClubService uses pre-071 -
// silently falling back to memory would re-open the
// restart-reset farming hole. Deploy order is therefore:
// migrate before or with the code, or accept 503s on
// /api/drills until 074 runs.

import { COIN_REASONS } from "./CoinsService.js";

/** A drill lasts 2 minutes. */
export const DRILL_DURATION_MS = 120_000;

/** Most feed records kept in memory. */
export const DRILL_FEED_MAX = 500;

export const DRILL_KINDS = Object.freeze([
    "break", "long-pot", "safety"
]);

export const DRILL_DESCRIPTIONS = Object.freeze({
    "break": "Break the rack. Score by balls potted on the break.",
    "long-pot": "Long pots only. Score by pots made from distance.",
    "safety": "Play safe. Score by safeties that leave no pot."
});

/** Coins for a passing drill. Small, and never USDT. */
export const DRILL_PASS_REWARD_COINS = 50;

/** Score out of 100 that passes a drill. */
export const DRILL_PASS_SCORE = 60;

// ---- ANTI-FARMING LIMITS (audit fix batch 2, 2026-12-15) ----
// Counts are self-reported by the client, so a pass must be
// bounded on every axis a farmer controls: when it is reported
// (expiry), how big the counts may be (sanity caps), how often
// (per-user cooldown) and how much it can pay in a day (daily
// Coins cap). Without these, start+complete in a loop minted
// 50 Coins per iteration and fed fabricated sub-scores into
// the hidden-point feed at the same rate.

/** Network/clock slack after endsAt before a drill is expired. */
export const DRILL_COMPLETE_GRACE_MS = 10_000;

/** Minimum gap between one player's drill completions. */
export const DRILL_COOLDOWN_MS = 60_000;

/** Most Coins drills may pay one player per UTC day. */
export const DRILL_DAILY_COIN_CAP = 250;

/**
 * Most attempts reportable in a 2-minute drill (one per 2s,
 * sustained). Anything above is not a drill that happened.
 */
export const DRILL_MAX_ATTEMPTS = 60;

/**
 * Fewest attempts a passing score may rest on, so 1/1 cannot
 * pass. A shorter drill still scores and feeds; it just
 * cannot pass or pay.
 */
export const DRILL_MIN_ATTEMPTS_FOR_PASS = 4;

function clamp100(v) {
    if (!Number.isFinite(v)) {
        return null;
    }
    return Math.max(0, Math.min(100, Math.round(v)));
}

function scoreBreak({ pots = 0, attempts = 0 } = {}) {
    if (attempts <= 0) {
        return { score: 0, subScores: { pot: null, control: null, safety: null, break: 0 } };
    }
    const breakScore = clamp100((pots / Math.max(1, attempts)) * 100);
    return { score: breakScore, subScores: { pot: null, control: null, safety: null, break: breakScore } };
}

function scoreLongPot({ pots = 0, attempts = 0, keptTurn = 0 } = {}) {
    if (attempts <= 0) {
        return { score: 0, subScores: { pot: 0, control: null, safety: null, break: null } };
    }
    const pot = clamp100((pots / attempts) * 100);
    const control = pots > 0 ? clamp100((keptTurn / pots) * 100) : null;
    const score = control === null ? pot : Math.round((pot + control) / 2);
    return { score, subScores: { pot, control, safety: null, break: null } };
}

function scoreSafety({ safeties = 0, attempts = 0, successful = 0 } = {}) {
    if (attempts <= 0) {
        return { score: 0, subScores: { pot: null, control: null, safety: 0, break: null } };
    }
    const safety = clamp100((successful / attempts) * 100);
    return { score: safety, subScores: { pot: null, control: null, safety, break: null } };
}

const SCORERS = {
    "break": scoreBreak,
    "long-pot": scoreLongPot,
    "safety": scoreSafety
};

const COUNT_FIELDS = [
    "attempts", "pots", "keptTurn", "safeties", "successful"
];

/**
 * Validates and normalises the client's self-reported counts.
 * Returns the normalised counts, or null when the report is
 * impossible/absurd (the caller refuses it outright: no score,
 * no Coins, no feed record).
 *
 * Rules: every supplied count is a non-negative integer;
 * attempts is capped at DRILL_MAX_ATTEMPTS; no sub-count may
 * exceed the count it is a subset of (keptTurn <= pots,
 * successful <= attempts). pots is CLAMPED to attempts rather
 * than refused: on the break drill pots is balls potted and
 * one break can pot several, so pots > attempts is honest
 * there - it just earns nothing beyond one pot per attempt,
 * which is also what the scorer's 100 cap already implied.
 * On long-pot the same clamp means an inflated pot count can
 * never score above the attempts actually claimed.
 */
function normaliseResults(results) {

    const raw = results && typeof results === "object"
        ? results
        : {};
    const counts = {};

    for (const field of COUNT_FIELDS) {
        const value = raw[field] === undefined ? 0 : raw[field];
        if (!Number.isInteger(value) || value < 0) {
            return null;
        }
        counts[field] = value;
    }

    if (counts.attempts > DRILL_MAX_ATTEMPTS ||
        counts.keptTurn > counts.pots ||
        counts.keptTurn > counts.attempts ||
        counts.successful > counts.attempts ||
        counts.safeties > DRILL_MAX_ATTEMPTS) {
        return null;
    }

    counts.pots = Math.min(counts.pots, counts.attempts);
    counts.keptTurn = Math.min(counts.keptTurn, counts.pots);

    return counts;

}

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isUuid = (value) =>
    typeof value === "string" && UUID_SHAPE.test(value);

/** The public active-drill shape from a drill_active row. */
function publicActiveRow(row) {

    return {
        drillId: row.drill_id,
        userId: row.user_id,
        kind: row.kind,
        startedAt: new Date(row.started_at).getTime(),
        endsAt: new Date(row.ends_at).getTime()
    };

}

/**
 * The feed record from a drill_completions row - exactly the
 * shape the in-memory path builds, picked field by field:
 * no reward, no balance, no hidden point.
 */
function feedRecordRow(row) {

    return {
        userId: row.user_id,
        kind: "drill",
        drill: row.kind,
        score: row.score,
        passed: row.passed,
        subScores: { ...row.sub_scores },
        attempts: row.attempts,
        pots: row.pots,
        safeties: row.safeties,
        durationMs: row.duration_ms,
        at: new Date(row.completed_at).toISOString()
    };

}

export default class DrillService {

    /**
     * @param {object} options
     * @param {object} [options.coins] - CoinsLedger (the
     *   Postgres Coins ledger). A passing drill pays Coins
     *   through it; without one, drills are scored but pay
     *   nothing.
     * @param {Function} [options.onFeedRecord] - the
     *   hidden-point feed CONSUMER (cross-workstream issue 7):
     *   called with each feed record as it is completed, so
     *   the skill workstream can apply it (SkillPointService.
     *   recordDrillResult, wired at construction in
     *   server.js). Fire-and-forget on purpose: the consumer
     *   runs after the drill is scored and paid, its return
     *   is never awaited, and a throwing consumer is logged
     *   and swallowed - a statistics write must never fail a
     *   drill completion or undo its Coins.
     * @param {object} [options.db] - pg pool (or client) for
     *   the drill_active / drill_completions tables
     *   (migration 074). server.js supplies pgPool, so active
     *   drills, the feed and the anti-farming limits survive
     *   restarts. Omitted only by bare unit tests, which keep
     *   the in-memory store and sync returns. With `db` the
     *   userId must be a users UUID (the FK); the in-memory
     *   path keeps accepting any non-empty string.
     * @param {() => number} [options.now]
     */
    constructor({ coins = null, onFeedRecord = null, db, now = () => Date.now() } = {}) {

        if (db !== undefined &&
            (!db || typeof db.query !== "function")) {
            throw new Error(
                "DrillService db must be a pool with query().");
        }

        this.db = db || null;
        this.coins = coins;
        this.onFeedRecord = typeof onFeedRecord === "function"
            ? onFeedRecord
            : null;
        this.now = now;
        /** drillId -> { drillId, userId, kind, startedAt, endsAt } */
        this.active = new Map();
        /** Feed records for the skill workstream, oldest first. */
        this.feed = [];
        /**
         * userId -> { lastCompletedAt, dayKey, coinsToday }.
         * The anti-farming ledger (cooldown + daily cap) for
         * the in-memory path only. With `db` the same limits
         * are derived from drill_completions, so a restart
         * resets neither the cooldown nor the day's tally
         * (Wave 15; the Maps below are then unused).
         */
        this.limits = new Map();
    }

    // ========================================================
    // POSTGRES STORE (migration 074)
    // ========================================================
    //
    // Same rules, same error codes, same result shapes as the
    // in-memory path below; the database additionally enforces
    // one active drill per player (UNIQUE user_id), so the
    // check-then-insert race answers the same error the
    // sequential check would have. Limits are derived from
    // drill_completions on every read - there is no limits
    // table to drift.

    /**
     * The derived anti-farming state for one player at
     * `atMs`: lastCompletedAt (ms, 0 if none) and coinsToday
     * (reward_coins summed over the UTC day containing atMs).
     */
    async _dbLimits(userId, atMs) {

        const dayStart = new Date(atMs).toISOString().slice(0, 10);

        const { rows } = await this.db.query(
            `SELECT max(completed_at) AS last_completed_at,
                    COALESCE(sum(reward_coins) FILTER (
                        WHERE completed_at >= $2::date
                          AND completed_at < $2::date + 1), 0)::int
                        AS coins_today
               FROM drill_completions
              WHERE user_id = $1`,
            [userId, dayStart]);

        return {
            lastCompletedAt: rows[0].last_completed_at
                ? new Date(rows[0].last_completed_at).getTime()
                : 0,
            coinsToday: rows[0].coins_today
        };

    }

    async _dbStart(userId, kind) {

        if (!isUuid(userId)) {
            return { ok: false, error: "INVALID_PLAYER" };
        }

        if (!DRILL_KINDS.includes(kind)) {
            return { ok: false, error: "UNKNOWN_DRILL" };
        }

        const startedAt = this.now();

        // One active drill per player. An expired row no
        // longer blocks (it can never be completed for score
        // or Coins): clean it and fall through, exactly as
        // the in-memory slot-freeing does.
        const { rows } = await this.db.query(
            `SELECT drill_id, user_id, kind, started_at, ends_at
               FROM drill_active WHERE user_id = $1`,
            [userId]);

        if (rows.length) {
            const existing = publicActiveRow(rows[0]);
            if (startedAt >
                existing.endsAt + DRILL_COMPLETE_GRACE_MS) {
                await this.db.query(
                    `DELETE FROM drill_active WHERE drill_id = $1`,
                    [existing.drillId]);
            } else {
                return { ok: false, error: "DRILL_ALREADY_ACTIVE" };
            }
        }

        // Per-user cooldown, derived from the last scored
        // completion - so it holds across a restart.
        const limit = await this._dbLimits(userId, startedAt);
        if (limit.lastCompletedAt &&
            startedAt - limit.lastCompletedAt < DRILL_COOLDOWN_MS) {
            return {
                ok: false,
                error: "DRILL_COOLDOWN",
                retryAfterMs: DRILL_COOLDOWN_MS -
                    (startedAt - limit.lastCompletedAt)
            };
        }

        const drill = {
            drillId: `drill-${startedAt}-${Math.floor(Math.random() * 1e6)}`,
            userId,
            kind,
            startedAt,
            endsAt: startedAt + DRILL_DURATION_MS
        };

        try {
            await this.db.query(
                `INSERT INTO drill_active
                     (drill_id, user_id, kind, started_at, ends_at)
                 VALUES ($1, $2, $3, $4, $5)`,
                [drill.drillId, userId, kind,
                    new Date(drill.startedAt),
                    new Date(drill.endsAt)]);
        } catch (error) {

            // Lost the one-active-per-player race.
            if (error && error.code === "23505") {
                return { ok: false, error: "DRILL_ALREADY_ACTIVE" };
            }

            // No users row for this id (a token cannot name
            // one in production; the honest refusal).
            if (error && error.code === "23503") {
                return { ok: false, error: "INVALID_PLAYER" };
            }

            throw error;

        }

        return { ok: true, drill: { ...drill } };

    }

    async _dbComplete(drillId, userId, results = {}) {

        const { rows } = await this.db.query(
            `SELECT drill_id, user_id, kind, started_at, ends_at
               FROM drill_active WHERE drill_id = $1`,
            [typeof drillId === "string" ? drillId : ""]);

        if (!rows.length) {
            return { ok: false, error: "DRILL_NOT_FOUND" };
        }

        const drill = publicActiveRow(rows[0]);

        if (drill.userId !== userId) {
            return { ok: false, error: "NOT_YOUR_DRILL" };
        }

        // Consume-always, as in memory: the row goes even on
        // expiry/invalid below. Deleting by drill_id makes a
        // concurrent second complete find nothing.
        const consumed = await this.db.query(
            `DELETE FROM drill_active WHERE drill_id = $1`,
            [drillId]);

        if (!consumed.rowCount) {
            return { ok: false, error: "DRILL_NOT_FOUND" };
        }

        const finishedAt = this.now();

        if (finishedAt > drill.endsAt + DRILL_COMPLETE_GRACE_MS) {
            return { ok: false, error: "DRILL_EXPIRED" };
        }

        const counts = normaliseResults(results);
        if (!counts) {
            return { ok: false, error: "INVALID_RESULTS" };
        }

        const durationMs = Math.max(0, finishedAt - drill.startedAt);
        const scorer = SCORERS[drill.kind];
        const { score, subScores } = scorer(counts);
        const passed = score >= DRILL_PASS_SCORE &&
            counts.attempts >= DRILL_MIN_ATTEMPTS_FOR_PASS;

        // Daily Coins cap, derived from today's recorded
        // rewards - so it holds across a restart. A capped
        // pass still scores and feeds, it just pays 0.
        const limit = await this._dbLimits(userId, finishedAt);
        const dailyCapReached = passed &&
            limit.coinsToday + DRILL_PASS_REWARD_COINS >
                DRILL_DAILY_COIN_CAP;

        let rewardCoins = 0;
        let balance = null;

        // ---- RECORD, THEN GRANT (ordering, honest) ----
        // The completion row is written BEFORE the Coins
        // grant, with the reward it is about to pay. The
        // reverse order (grant, then record) would let a
        // crash between the two pay Coins that no completion
        // row counts - and a restart could then farm past
        // the cap and cooldown, the exact hole Wave 15
        // closes. Recording first bounds the crash window
        // the other way: a crash (or a refused grant) after
        // the insert leaves the cap/cooldown/feed counting a
        // reward that may not have landed - the player is
        // underpaid by at most one 50-Coin grant, never
        // overpaid, and the cap can never be reset. If the
        // grant refuses (granted.ok false, no crash), the
        // row is corrected to reward_coins 0 below so the
        // derivation stays exact in the non-crash path.
        const willPay = passed && this.coins && !dailyCapReached;
        const recordedReward = willPay ? DRILL_PASS_REWARD_COINS : 0;

        const inserted = await this.db.query(
            `INSERT INTO drill_completions
                 (user_id, kind, score, passed, sub_scores,
                  attempts, pots, safeties, duration_ms,
                  reward_coins, completed_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
             RETURNING id`,
            [userId, drill.kind, score, passed,
                JSON.stringify(subScores),
                counts.attempts, counts.pots, counts.safeties,
                durationMs, recordedReward,
                new Date(finishedAt)]);

        if (willPay) {
            const granted = await this.coins.grant(
                userId, DRILL_PASS_REWARD_COINS, COIN_REASONS.DRILL,
                `drill:${drill.kind}`);
            if (granted.ok) {
                rewardCoins = DRILL_PASS_REWARD_COINS;
                balance = granted.balance;
            } else {
                // No Coins moved: un-count the recorded reward
                // so the derived cap matches what was paid.
                await this.db.query(
                    `UPDATE drill_completions
                        SET reward_coins = 0 WHERE id = $1`,
                    [inserted.rows[0].id]);
            }
        }

        const record = {
            userId,
            kind: "drill",
            drill: drill.kind,
            score,
            passed,
            subScores,
            attempts: counts.attempts,
            pots: counts.pots,
            safeties: counts.safeties,
            durationMs,
            at: new Date(finishedAt).toISOString()
        };

        // The consumer, fire-and-forget exactly as in memory:
        // the drill is scored, recorded and paid above, and
        // nothing the consumer does may reach the return.
        if (this.onFeedRecord) {
            try {
                const maybe = this.onFeedRecord(record);
                if (maybe && typeof maybe.catch === "function") {
                    maybe.catch((error) => {
                        console.error(
                            "[drills] feed consumer failed for " +
                            `${record.userId}: ` +
                            (error && error.message));
                    });
                }
            } catch (error) {
                console.error(
                    "[drills] feed consumer failed for " +
                    `${record.userId}: ` + (error && error.message));
            }
        }

        return {
            ok: true,
            drill: drill.kind,
            score,
            passed,
            subScores,
            rewardCoins,
            balance,
            dailyCapReached,
            cooldownMs: DRILL_COOLDOWN_MS
        };

    }

    async _dbFeedRecords(userId) {

        // userId null = the whole feed (inspection), capped
        // to the most recent DRILL_FEED_MAX like the
        // in-memory ring; a userId scopes to that player.
        const { rows } = userId === null
            ? await this.db.query(
                `SELECT * FROM (
                     SELECT user_id, kind, score, passed,
                            sub_scores, attempts, pots, safeties,
                            duration_ms, completed_at
                       FROM drill_completions
                      ORDER BY completed_at DESC
                      LIMIT $1
                 ) recent
                  ORDER BY completed_at ASC`,
                [DRILL_FEED_MAX])
            : await this.db.query(
                `SELECT user_id, kind, score, passed, sub_scores,
                        attempts, pots, safeties, duration_ms,
                        completed_at
                   FROM drill_completions
                  WHERE user_id = $1
                  ORDER BY completed_at ASC`,
                [isUuid(userId) ? userId : null]);

        return rows.map(feedRecordRow);

    }

    /** The drills on offer, with their descriptions. */
    list() {
        return DRILL_KINDS.map((kind) => ({
            kind,
            description: DRILL_DESCRIPTIONS[kind],
            durationMs: DRILL_DURATION_MS,
            passScore: DRILL_PASS_SCORE,
            passRewardCoins: DRILL_PASS_REWARD_COINS,
            cooldownMs: DRILL_COOLDOWN_MS,
            dailyCoinCap: DRILL_DAILY_COIN_CAP
        }));
    }

    /** Starts a 2-minute drill. One active drill per player. */
    start(userId, kind) {

        if (this.db) {
            return this._dbStart(userId, kind);
        }

        if (typeof userId !== "string" || userId === "") {
            return { ok: false, error: "INVALID_PLAYER" };
        }

        if (!DRILL_KINDS.includes(kind)) {
            return { ok: false, error: "UNKNOWN_DRILL" };
        }

        const startedAt = this.now();

        for (const drill of this.active.values()) {
            if (drill.userId === userId) {
                // An expired drill no longer blocks the player:
                // it can never be completed for score or Coins,
                // so holding the slot would lock them out until
                // they happened to complete the dead drill.
                if (startedAt >
                    drill.endsAt + DRILL_COMPLETE_GRACE_MS) {
                    this.active.delete(drill.drillId);
                    continue;
                }
                return { ok: false, error: "DRILL_ALREADY_ACTIVE" };
            }
        }

        // Per-user cooldown (anti-farming): completions, not
        // starts, set the clock, so abandoning a drill never
        // punishes the player - but a start/complete loop is
        // rate-limited to one scored drill per cooldown.
        const limit = this.limits.get(userId);
        if (limit &&
            startedAt - limit.lastCompletedAt < DRILL_COOLDOWN_MS) {
            return {
                ok: false,
                error: "DRILL_COOLDOWN",
                retryAfterMs: DRILL_COOLDOWN_MS -
                    (startedAt - limit.lastCompletedAt)
            };
        }
        const drill = {
            drillId: `drill-${startedAt}-${Math.floor(Math.random() * 1e6)}`,
            userId,
            kind,
            startedAt,
            endsAt: startedAt + DRILL_DURATION_MS
        };

        this.active.set(drill.drillId, drill);

        return { ok: true, drill: { ...drill } };

    }

    /**
     * Completes a drill with the client's counts. `results`
     * is { attempts, pots, keptTurn, safeties, successful } -
     * only the fields the drill kind uses are read. Async:
     * a passing drill's grant is a Postgres write through
     * the Coins ledger. Returns
     * { ok, score, passed, subScores, rewardCoins, balance }
     * or { ok: false, error }.
     */
    async complete(drillId, userId, results = {}) {

        if (this.db) {
            return this._dbComplete(drillId, userId, results);
        }

        const drill = this.active.get(drillId);

        if (!drill) {
            return { ok: false, error: "DRILL_NOT_FOUND" };
        }

        if (drill.userId !== userId) {
            return { ok: false, error: "NOT_YOUR_DRILL" };
        }

        this.active.delete(drillId);

        const finishedAt = this.now();

        // Expiry (anti-farming): a drill reported after its
        // window (plus grace) earns no score, no Coins and -
        // just as important - no feed record, so stale or
        // stockpiled drills cannot poison the skill feed.
        // The drill is consumed either way.
        if (finishedAt > drill.endsAt + DRILL_COMPLETE_GRACE_MS) {
            return { ok: false, error: "DRILL_EXPIRED" };
        }

        // Sanity caps (anti-farming): impossible or absurd
        // self-reported counts are refused whole - no score,
        // no Coins, no feed record.
        const counts = normaliseResults(results);
        if (!counts) {
            return { ok: false, error: "INVALID_RESULTS" };
        }

        const durationMs = Math.max(0, finishedAt - drill.startedAt);
        const scorer = SCORERS[drill.kind];
        const { score, subScores } = scorer(counts);
        const passed = score >= DRILL_PASS_SCORE &&
            counts.attempts >= DRILL_MIN_ATTEMPTS_FOR_PASS;

        // Cooldown clock + daily Coins cap (anti-farming).
        // Every scored completion starts the cooldown, pass
        // or fail, so the feed rate is bounded too. The cap
        // is per UTC day; a capped pass still scores and
        // feeds, it just pays 0 and says so.
        const dayKey = new Date(finishedAt).toISOString().slice(0, 10);
        let limit = this.limits.get(userId);
        if (!limit || limit.dayKey !== dayKey) {
            limit = {
                lastCompletedAt: limit ? limit.lastCompletedAt : 0,
                dayKey,
                coinsToday: 0
            };
            this.limits.set(userId, limit);
        }
        limit.lastCompletedAt = finishedAt;

        let rewardCoins = 0;
        let balance = null;
        const dailyCapReached = passed &&
            limit.coinsToday + DRILL_PASS_REWARD_COINS >
                DRILL_DAILY_COIN_CAP;

        if (passed && this.coins && !dailyCapReached) {
            const granted = await this.coins.grant(
                userId, DRILL_PASS_REWARD_COINS, COIN_REASONS.DRILL,
                `drill:${drill.kind}`);
            if (granted.ok) {
                rewardCoins = DRILL_PASS_REWARD_COINS;
                balance = granted.balance;
                limit.coinsToday += rewardCoins;
            }
        }

        // ---- THE FEED RECORD ----
        // The skill workstream's input. `null` means "this
        // drill does not measure that sub-skill" - never 0.
        const record = {
            userId,
            kind: "drill",
            drill: drill.kind,
            score,
            passed,
            subScores,
            // Normalised counts only: the feed never carries a
            // raw self-reported number the scorer did not see.
            attempts: counts.attempts,
            pots: counts.pots,
            safeties: counts.safeties,
            durationMs,
            at: new Date(finishedAt).toISOString()
        };

        this.feed.push(record);

        while (this.feed.length > DRILL_FEED_MAX) {
            this.feed.shift();
        }

        // ---- THE CONSUMER ----
        // The skill workstream's input, delivered as the record
        // is made - not polled later. Fire-and-forget: the
        // drill's score and Coins are already decided above,
        // and nothing the consumer does (including throwing, or
        // returning a rejected promise) may reach the return
        // below.
        if (this.onFeedRecord) {
            try {
                const maybe = this.onFeedRecord(record);
                if (maybe && typeof maybe.catch === "function") {
                    maybe.catch((error) => {
                        console.error(
                            "[drills] feed consumer failed for " +
                            `${record.userId}: ` +
                            (error && error.message));
                    });
                }
            } catch (error) {
                console.error(
                    "[drills] feed consumer failed for " +
                    `${record.userId}: ` + (error && error.message));
            }
        }

        return {
            ok: true,
            drill: drill.kind,
            score,
            passed,
            subScores,
            rewardCoins,
            balance,
            dailyCapReached,
            cooldownMs: DRILL_COOLDOWN_MS
        };

    }

    /**
     * Feed records for the skill workstream. Read-only copy.
     * With `db` this returns a Promise of the same records
     * (most recent DRILL_FEED_MAX, oldest first).
     */
    feedRecords() {
        if (this.db) {
            return this._dbFeedRecords(null);
        }
        return this.feed.map((r) => ({ ...r, subScores: { ...r.subScores } }));
    }

    /**
     * The feed records for ONE player only. This is the only
     * shape the HTTP /feed route may serve: the full feed is
     * the skill workstream's in-process input (feedRecords()),
     * and serving it over HTTP would hand every signed-in
     * player every other player's drill sub-scores. A player
     * sees their own drill history and nothing else.
     */
    feedRecordsFor(userId) {
        if (this.db) {
            return this._dbFeedRecords(userId);
        }
        return this.feed
            .filter((r) => r.userId === userId)
            .map((r) => ({ ...r, subScores: { ...r.subScores } }));
    }

}
