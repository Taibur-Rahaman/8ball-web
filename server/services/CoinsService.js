// ============================================================
// COINS SERVICE — the free currency (2026-12-12, plan §13)
// ============================================================
//
// Coins are NOT money. They live in coin_balances /
// coin_transactions (migration 052 — renumbered from 049,
// 2026-12-12; 049 is challenges), never in wallets or
// wallet_transactions, and no code in this file imports or calls
// WalletService, the withdrawals service or any payment rail.
//
// ---- THE THREE HARD RULES, ENFORCED HERE ----
//   1. Coins are earned ONLY by playing / daily login / missions
//      / season-end tier rewards (COIN_EARN_SOURCES). earn()
//      refuses any other source.
//   2. Coins can NEVER be withdrawn. withdraw() refuses, always.
//   3. Coins can NEVER be converted to USDT. convertToUsdt()
//      refuses, always. There is no exchange rate anywhere.
// Daily rewards NEVER give USDT: DailyRewardsService only ever
// calls earn() here, and this file has no USDT path at all.
//
// ---- ATOMICITY ----
// earn() is one upsert; spend() is one UPDATE ... WHERE balance
// >= amount RETURNING, so a double-tap / two tabs can never spend
// the same Coins twice. Both write a coin_transactions row in the
// same statement batch the caller runs in one transaction when a
// client is supplied; standalone calls use one query each and the
// balance UPDATE is itself atomic.

import {
    COIN_EARN_SOURCES, COIN_USES, COIN_PLAY_REWARDS
} from "../config/rewards.js";

export const COINS_ERROR = Object.freeze({
    NOT_WITHDRAWABLE: "COINS_NOT_WITHDRAWABLE",
    NOT_CONVERTIBLE: "COINS_NOT_CONVERTIBLE",
    INVALID_AMOUNT: "INVALID_AMOUNT",
    INVALID_SOURCE: "INVALID_SOURCE",
    INVALID_USE: "INVALID_USE",
    INSUFFICIENT_COINS: "INSUFFICIENT_COINS",
    UNAUTHENTICATED: "UNAUTHENTICATED"
});

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const fail = (error, extra = {}) => ({ ok: false, error, ...extra });

const isUser = (userId) =>
    typeof userId === "string" && UUID_PATTERN.test(userId);

const isAmount = (amount) =>
    Number.isSafeInteger(amount) && amount > 0;

export default class CoinsService {

    /** Current Coins balance; 0 for a player who has never earned. */
    static async balance(db, userId) {

        if (!isUser(userId)) {
            return fail(COINS_ERROR.UNAUTHENTICATED);
        }

        const result = await db.query(
            "SELECT balance FROM coin_balances WHERE user_id = $1",
            [userId]
        );

        return {
            ok: true,
            coins: result.rows.length
                ? Number(result.rows[0].balance)
                : 0
        };

    }

    /**
     * Credits Coins. Source must be one of COIN_EARN_SOURCES —
     * there is no deposit, no purchase and no admin-credit path.
     *
     * @param {{query: Function}} db
     * @param {string} userId
     * @param {number} amount - positive integer Coins
     * @param {string} source - one of COIN_EARN_SOURCES
     * @param {string|null} [referenceId]
     */
    static async earn(db, userId, amount, source, referenceId = null) {

        if (!isUser(userId)) {
            return fail(COINS_ERROR.UNAUTHENTICATED);
        }

        if (!isAmount(amount)) {
            return fail(COINS_ERROR.INVALID_AMOUNT);
        }

        if (!COIN_EARN_SOURCES.includes(source)) {
            return fail(COINS_ERROR.INVALID_SOURCE);
        }

        const updated = await db.query(
            `
            INSERT INTO coin_balances (user_id, balance)
            VALUES ($1, $2)
            ON CONFLICT (user_id) DO UPDATE
            SET balance = coin_balances.balance + $2,
                updated_at = now()
            RETURNING balance
            `,
            [userId, amount]
        );

        const after = Number(updated.rows[0].balance);

        await db.query(
            `
            INSERT INTO coin_transactions
                (user_id, type, amount, balance_after, source,
                 reference_id, description)
            VALUES ($1, 'EARN', $2, $3, $4, $5, $6)
            `,
            [userId, amount, after, source, referenceId,
                `Earned ${amount} Coins (${source})`]
        );

        return { ok: true, coins: after, earned: amount };

    }

    /**
     * Spends Coins on one of the allowlisted uses in COIN_USES.
     * The price is the server's, from config — the request names
     * a use and nothing else, never an amount.
     */
    static async spend(db, userId, use, referenceId = null) {

        const price = COIN_USES[use];

        if (!price) {
            return fail(COINS_ERROR.INVALID_USE);
        }

        return CoinsService.spendAmount(db, userId, price.coins, use, referenceId);

    }

    /**
     * Spends an exact Coins amount for an allowlisted use (e.g.
     * a multi-day skin rental: per-day price x days). The amount
     * is always computed by the server, never taken from a request.
     */
    static async spendAmount(db, userId, amount, use, referenceId = null) {

        if (!isUser(userId)) {
            return fail(COINS_ERROR.UNAUTHENTICATED);
        }

        if (!isAmount(amount)) {
            return fail(COINS_ERROR.INVALID_AMOUNT);
        }

        if (!COIN_USES[use]) {
            return fail(COINS_ERROR.INVALID_USE);
        }

        const updated = await db.query(
            `
            UPDATE coin_balances
            SET balance = balance - $2, updated_at = now()
            WHERE user_id = $1 AND balance >= $2
            RETURNING balance
            `,
            [userId, amount]
        );

        if (updated.rows.length === 0) {
            return fail(COINS_ERROR.INSUFFICIENT_COINS, {
                shortfallCoins: amount
            });
        }

        const after = Number(updated.rows[0].balance);

        await db.query(
            `
            INSERT INTO coin_transactions
                (user_id, type, amount, balance_after, source,
                 reference_id, description)
            VALUES ($1, 'SPEND', $2, $3, $4, $5, $6)
            `,
            [userId, -amount, after, use, referenceId, COIN_USES[use].label]
        );

        return { ok: true, coins: after, spent: amount, use };

    }

    /**
     * Coins for finishing a match. THE integration point for
     * "earned by playing": MatchSettlementService (or any match
     * finisher) calls this after settlement, with the result —
     * never from a client request, so a player cannot mint Coins
     * by claiming they played. A failure here must never break a
     * payout: callers should catch and log, not rethrow.
     */
    static async earnForMatch(db, userId, { won = false, winStreak = 0, matchId = null } = {}) {

        let amount = COIN_PLAY_REWARDS.PER_MATCH_PLAYED;

        if (won) {
            amount += COIN_PLAY_REWARDS.PER_MATCH_WON;
        }

        if (Number.isInteger(winStreak) && winStreak >= 3) {
            amount += COIN_PLAY_REWARDS.PER_WIN_STREAK_STEP;
        }

        return CoinsService.earn(db, userId, amount, "PLAY", matchId);

    }

    /** Coins can NEVER be withdrawn. This exists to refuse, loudly. */
    static withdraw() {
        return fail(COINS_ERROR.NOT_WITHDRAWABLE, {
            reason: "Coins are a free play currency and can never be withdrawn."
        });
    }

    /** Coins can NEVER be converted to USDT. This exists to refuse, loudly. */
    static convertToUsdt() {
        return fail(COINS_ERROR.NOT_CONVERTIBLE, {
            reason: "Coins are a free play currency and can never be converted to USDT."
        });
    }

    /** Recent Coins history, newest first. Read-only. */
    static async history(db, userId, limit = 20) {

        if (!isUser(userId)) {
            return fail(COINS_ERROR.UNAUTHENTICATED);
        }

        const result = await db.query(
            `
            SELECT type, amount, balance_after, source,
                   reference_id, description, created_at
            FROM coin_transactions
            WHERE user_id = $1
            ORDER BY created_at DESC, id DESC
            LIMIT $2
            `,
            [userId, limit]
        );

        return { ok: true, entries: result.rows };

    }

}

// ============================================================
// COIN LEDGER ADAPTER (WS5 reconciliation, 2026-12-12)
// ============================================================
//
// WS5 built a second Coins ledger — an in-memory CoinService
// with its own balances. That file is retired: this is the
// one instance-shaped handle on the Postgres ledger above,
// for the services that were built against the old interface
// (missions, drills, seasons).
//
// Every method below delegates to a static CoinsService
// method. This class holds NO balances, NO ledger rows and
// NO cache — it only translates between the old
// grant/balance/spend vocabulary and earn/spendAmount/
// balance/history, plus the reason -> earn-source mapping.
// A restart forgets nothing: Postgres holds the balance.
//
// Reason mapping (WS5 reason -> COIN_EARN_SOURCES entry):
//   MISSION_DAILY / MISSION_WEEKLY -> MISSION
//   DAILY_LOGIN                    -> DAILY_LOGIN
//   DRILL                          -> PLAY (a drill is solo
//     play; the drill kind travels as the reference_id)
//   SEASON_REWARD                  -> SEASON (added 2026-12-13,
//     Worker D: the "SEASON" source now exists, so a season
//     grant is accepted. Nothing calls grant with
//     SEASON_REWARD today — the rollover job that will pay
//     SeasonService.rewardForTier() amounts through here does
//     not exist yet; SeasonService only decides rewards, it
//     never pays them.)

/** Reasons a Coins grant is allowed to carry (WS5 vocabulary). */
export const COIN_REASONS = Object.freeze({
    MISSION_DAILY: "MISSION_DAILY",
    MISSION_WEEKLY: "MISSION_WEEKLY",
    SEASON_REWARD: "SEASON_REWARD",
    DAILY_LOGIN: "DAILY_LOGIN",
    DRILL: "DRILL"
});

const REASON_TO_SOURCE = Object.freeze({
    MISSION_DAILY: "MISSION",
    MISSION_WEEKLY: "MISSION",
    SEASON_REWARD: "SEASON",
    DAILY_LOGIN: "DAILY_LOGIN",
    DRILL: "PLAY"
});

export class CoinsLedger {

    /**
     * @param {{query: Function}} db - the pg pool (or a
     *   client with the same query shape).
     */
    constructor(db) {

        if (!db || typeof db.query !== "function") {
            throw new Error("CoinsLedger needs a database handle.");
        }

        this.db = db;

    }

    /**
     * Credits Coins. Same result shape the retired ledger
     * returned ({ ok, balance } / { ok: false, error }),
     * now backed by coin_balances / coin_transactions.
     * `referenceId` is the mission id / drill reference
     * the grant is for, for the audit trail.
     */
    async grant(userId, amount, reason, referenceId = null) {

        if (!Number.isSafeInteger(amount) || amount <= 0) {
            return { ok: false, error: COINS_ERROR.INVALID_AMOUNT };
        }

        const source = REASON_TO_SOURCE[reason];

        if (!source) {
            return { ok: false, error: "INVALID_REASON" };
        }

        const earned = await CoinsService.earn(
            this.db, userId, amount, source, referenceId);

        if (!earned.ok) {
            return { ok: false, error: earned.error };
        }

        return { ok: true, balance: earned.coins };

    }

    /**
     * Spends an exact Coins amount on one allowlisted use.
     * Delegates to spendAmount: the amount is computed by
     * the server, never taken from a request.
     */
    async spend(userId, amount, use, referenceId = null) {

        const spent = await CoinsService.spendAmount(
            this.db, userId, amount, use, referenceId);

        if (!spent.ok) {
            return { ok: false, error: spent.error };
        }

        return { ok: true, balance: spent.coins };

    }

    /**
     * Current Coins balance, as a plain number like the
     * retired ledger returned: 0 for a player who has
     * never earned. An unreadable balance also reads as 0
     * — callers use this for display, never for an
     * authorisation decision; spend() itself is the
     * atomic guard.
     */
    async balance(userId) {

        const result = await CoinsService.balance(this.db, userId);

        return result.ok ? result.coins : 0;

    }

    /** Recent Coins history, newest first. Read-only. */
    async history(userId, limit = 20) {
        return CoinsService.history(this.db, userId, limit);
    }

}
