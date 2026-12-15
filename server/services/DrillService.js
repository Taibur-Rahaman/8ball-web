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
     * @param {() => number} [options.now]
     */
    constructor({ coins = null, onFeedRecord = null, now = () => Date.now() } = {}) {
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
         * The anti-farming ledger (cooldown + daily cap). In
         * memory like `active`/`feed`: a restart resets the
         * cooldown and the day's tally, which bounds farming
         * to one extra capped day per restart - acceptable for
         * a 50-Coin free-currency grant, and noted in the
         * audit-fix summary rather than hidden.
         */
        this.limits = new Map();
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

    /** Feed records for the skill workstream. Read-only copy. */
    feedRecords() {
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
        return this.feed
            .filter((r) => r.userId === userId)
            .map((r) => ({ ...r, subScores: { ...r.subScores } }));
    }

}
