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
    }

    /** The drills on offer, with their descriptions. */
    list() {
        return DRILL_KINDS.map((kind) => ({
            kind,
            description: DRILL_DESCRIPTIONS[kind],
            durationMs: DRILL_DURATION_MS,
            passScore: DRILL_PASS_SCORE,
            passRewardCoins: DRILL_PASS_REWARD_COINS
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

        for (const drill of this.active.values()) {
            if (drill.userId === userId) {
                return { ok: false, error: "DRILL_ALREADY_ACTIVE" };
            }
        }

        const startedAt = this.now();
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
        const durationMs = Math.max(0, finishedAt - drill.startedAt);
        const scorer = SCORERS[drill.kind];
        const { score, subScores } = scorer(results || {});
        const passed = score >= DRILL_PASS_SCORE;

        let rewardCoins = 0;
        let balance = null;

        if (passed && this.coins) {
            const granted = await this.coins.grant(
                userId, DRILL_PASS_REWARD_COINS, COIN_REASONS.DRILL,
                `drill:${drill.kind}`);
            if (granted.ok) {
                rewardCoins = DRILL_PASS_REWARD_COINS;
                balance = granted.balance;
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
            attempts: Number.isInteger(results.attempts)
                ? results.attempts
                : 0,
            pots: Number.isInteger(results.pots) ? results.pots : 0,
            safeties: Number.isInteger(results.safeties)
                ? results.safeties
                : 0,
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
            balance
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
