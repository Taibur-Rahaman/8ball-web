// ============================================================
// DAILY / WEEKLY MISSIONS - skeleton (WS5, 2026-12-12)
// ============================================================
//
// Plan §9: "pot 5 balls", "win 2 duels", "play a bracket" -
// small Coin rewards, never USDT (plan §13). Missions are the
// daily-retention loop: a broke player can still play every
// day with Coins and come back tomorrow.
//
// ---- HOW PROGRESS ARRIVES ----
// The server calls recordShots() when a match's shot record
// is kept (pots per player) and recordMatchEnd() when a match
// settles (winner, and whether it was a bracket match). Both
// are fire-and-forget: they never throw, never touch money,
// and a mission that miscounts costs the board Coins, not a
// player USDT - so a failure degrades to no progress, never
// to a wrong payout.
//
// ---- WINDOWS ----
// Daily missions reset on the UTC calendar day; weekly ones
// on the UTC Monday. Progress is kept per window, so a new
// day starts clean without a job having to sweep anything.
//
// ---- CLAIMING ----
// A completed mission is claimed once per window. The claim
// pays through the Postgres Coins ledger only - the mission
// never sees a wallet, and the reward constant is Coins, so
// there is no code path that could pay USDT by mistake.
//
// A WEEKLY claim also opens the weekly box (plan §3: the
// weekly-mission box and the 7-day-streak mystery box share
// one roller - Coins / skin / badge / avatar, duplicates to
// Coins, odds published in the rewards UI). The box opens
// AFTER the mission Coins land and is best-effort: a box
// fault is reported in the result, never un-claims the
// mission. It needs a database handle, taken from the Coins
// ledger the service was built with (CoinsLedger.db); a
// ledger without one simply opens no box.

import { COIN_REASONS } from "./CoinsService.js";
import BadgeService from "./BadgeService.js";

/** Daily missions. `target` is the count that completes it. */
export const DAILY_MISSIONS = Object.freeze([
    Object.freeze({
        id: "pot-5-balls", kind: "daily",
        title: "Pot 5 balls",
        description: "Pot any 5 balls in matches today.",
        target: 5, rewardCoins: 100
    }),
    Object.freeze({
        id: "win-2-duels", kind: "daily",
        title: "Win 2 duels",
        description: "Win 2 duel matches today.",
        target: 2, rewardCoins: 200
    })
]);

/** Weekly missions. */
export const WEEKLY_MISSIONS = Object.freeze([
    Object.freeze({
        id: "play-a-bracket", kind: "weekly",
        title: "Play a bracket",
        description: "Play a bracket match this week.",
        target: 1, rewardCoins: 300
    })
]);

export const ALL_MISSIONS = Object.freeze([
    ...DAILY_MISSIONS, ...WEEKLY_MISSIONS
]);

/** UTC day key: "2026-12-12". */
export function dayKey(date = new Date()) {
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) {
        return null;
    }
    return d.toISOString().slice(0, 10);
}

/** UTC Monday key for the week containing `date`. */
export function weekKey(date = new Date()) {
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) {
        return null;
    }
    const monday = new Date(Date.UTC(
        d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    const day = monday.getUTCDay(); // 0 = Sunday
    monday.setUTCDate(monday.getUTCDate() - ((day + 6) % 7));
    return monday.toISOString().slice(0, 10);
}

function windowKeyFor(mission, date) {
    return mission.kind === "weekly" ? weekKey(date) : dayKey(date);
}

export default class MissionService {

    /**
     * @param {object} options
     * @param {object} options.coins - CoinsLedger (the
     *   Postgres Coins ledger). Claims pay through it and
     *   through nothing else.
     * @param {() => number} [options.now]
     * @param {() => number} [options.random] - weekly box
     *   roller randomness (server-side only; tests pin it)
     */
    constructor({
        coins, now = () => Date.now(), random = Math.random
    } = {}) {

        if (!coins) {
            throw new Error("MissionService needs a Coins ledger.");
        }

        this.coins = coins;
        this.now = now;
        this.random = random;

        /**
         * userId -> missionId -> { window, progress, claimed }.
         * A record from another window is stale: progress starts
         * at 0 again rather than carrying over.
         */
        this.progress = new Map();

    }

    _record(userId, missionId) {

        let byMission = this.progress.get(userId);

        if (!byMission) {
            byMission = new Map();
            this.progress.set(userId, byMission);
        }

        let record = byMission.get(missionId);

        if (!record) {
            record = { window: null, progress: 0, claimed: false };
            byMission.set(missionId, record);
        }

        return record;

    }

    _bump(userId, missionId, amount) {

        try {

            if (typeof userId !== "string" || userId === "" ||
                !Number.isInteger(amount) || amount <= 0) {
                return;
            }

            const mission = ALL_MISSIONS.find((m) => m.id === missionId);

            if (!mission) {
                return;
            }

            const record = this._record(userId, missionId);
            const window = windowKeyFor(mission, new Date(this.now()));

            if (record.window !== window) {
                record.window = window;
                record.progress = 0;
                record.claimed = false;
            }

            record.progress = Math.min(
                mission.target, record.progress + amount);

        } catch {
            // Progress is a retention nicety, never a payment:
            // a failure here must not reach a match.
        }

    }

    /**
     * Pots from a finished match's shot record. `shots` are
     * ShotRecorder entries: { userId, potted: [numbers] }.
     * Fouls and scratches pot nothing, so they add nothing.
     */
    recordShots(shots) {

        try {

            if (!Array.isArray(shots)) {
                return;
            }

            for (const shot of shots) {

                if (!shot || typeof shot.userId !== "string" ||
                    shot.foul) {
                    continue;
                }

                const pots = Array.isArray(shot.potted)
                    ? shot.potted.length
                    : 0;

                if (pots > 0) {
                    this._bump(shot.userId, "pot-5-balls", pots);
                }

            }

        } catch {
            // See _bump: never throws into a teardown.
        }

    }

    /**
     * A settled match. `kind` is "duel" or "bracket" - a
     * bracket win also counts as a duel win (it was a duel
     * inside a bracket), and every seated player gets the
     * "play a bracket" progress, winner or not.
     */
    recordMatchEnd({ matchId, winnerId, playerUserIds, kind } = {}) {

        try {

            if (typeof matchId !== "string" || matchId === "" ||
                typeof winnerId !== "string" || winnerId === "" ||
                !Array.isArray(playerUserIds)) {
                return;
            }

            this._bump(winnerId, "win-2-duels", 1);

            if (kind === "bracket") {
                for (const userId of playerUserIds) {
                    this._bump(userId, "play-a-bracket", 1);
                }
            }

        } catch {
            // See _bump: never throws into a settlement.
        }

    }

    /** My missions for the current window, with progress. */
    list(userId) {

        const now = new Date(this.now());

        return ALL_MISSIONS.map((mission) => {

            const record = this._record(userId, mission.id);
            const window = windowKeyFor(mission, now);
            const fresh = record.window === window;

            return {
                id: mission.id,
                kind: mission.kind,
                title: mission.title,
                description: mission.description,
                target: mission.target,
                rewardCoins: mission.rewardCoins,
                progress: fresh ? record.progress : 0,
                completed: fresh && record.progress >= mission.target,
                claimed: fresh && record.claimed
            };

        });

    }

    /**
     * Claims a completed mission. Pays Coins only, once per
     * window. Async: the grant is a Postgres write through
     * the Coins ledger. Returns { ok, rewardCoins, balance }
     * or { ok: false, error }.
     */
    async claim(userId, missionId) {

        if (typeof userId !== "string" || userId === "") {
            return { ok: false, error: "INVALID_PLAYER" };
        }

        const mission = ALL_MISSIONS.find((m) => m.id === missionId);

        if (!mission) {
            return { ok: false, error: "UNKNOWN_MISSION" };
        }

        const record = this._record(userId, missionId);
        const window = windowKeyFor(mission, new Date(this.now()));

        if (record.window !== window || record.progress < mission.target) {
            return { ok: false, error: "NOT_COMPLETED" };
        }

        if (record.claimed) {
            return { ok: false, error: "ALREADY_CLAIMED" };
        }

        const reason = mission.kind === "weekly"
            ? COIN_REASONS.MISSION_WEEKLY
            : COIN_REASONS.MISSION_DAILY;

        record.claimed = true; // Step497 anti double-pay
        const granted = await this.coins.grant(
            userId, mission.rewardCoins, reason, mission.id);

        if (!granted.ok) { record.claimed=false;
            return { ok: false, error: "GRANT_FAILED" };
        }

        record.claimed = true;

        const result = {
            ok: true,
            rewardCoins: mission.rewardCoins,
            balance: granted.balance
        };

        // The weekly box (see the header). Best-effort after
        // the Coins: the claim stands whatever the box does.
        if (mission.kind === "weekly" && this.coins &&
            this.coins.db &&
            typeof this.coins.db.query === "function") {

            try {

                const box = await BadgeService.openBox(
                    this.coins.db, userId, {
                        source: "WEEKLY_BOX",
                        random: this.random,
                        referenceId: `weekly:${mission.id}:${window}`
                    });

                if (box.ok) {
                    const { ok, ...prize } = box;
                    result.box = prize;
                    if (box.coinsBalance !== undefined) {
                        result.balance = box.coinsBalance;
                    }
                } else {
                    result.boxError = box.error || "UNAVAILABLE";
                }

            } catch (error) {

                console.error(
                    "[missions] weekly box failed for " +
                    `${userId}: ` + (error && error.message));
                result.boxError = "UNAVAILABLE";

            }

        }

        return result;

    }

}
