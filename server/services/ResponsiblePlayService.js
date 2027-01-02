import pool from "../config/database.js";

// ============================================================
// RESPONSIBLE PLAY - a player's own deposit limit, and the
// numbers behind the session check-in
// ============================================================
//
// ---- THE DEPOSIT LIMIT ----
//
// Optional and self-set: "at most N USDT a day / week / month".
// The SERVER enforces it - depositLimitCheck() runs inside
// DepositIntentService.createIntent, under the wallet lock that
// already serialises a player's deposit creations, and refuses an
// address that would take them past it. A client cannot loosen it
// by skipping a screen.
//
// Lowering it works at once. Anything that would let the player
// deposit MORE - a higher amount, a shorter period, removing it -
// waits RAISE_DELAY_MS (24 hours) as a pending change, so a bad
// session cannot raise its own limit on the spot. Re-stating the
// limit in force cancels a pending raise straight away.
//
// What counts against it: the amounts of the player's deposit
// addresses opened in the current window that are still open or
// were paid (deposit_intents ACTIVE and unexpired, or CONSUMED).
// Counting open addresses as well as paid ones is what stops "open
// three addresses at the limit each, then pay all three".
//
// Windows are calendar periods in UTC - DAY from 00:00, WEEK from
// Monday 00:00, MONTH from the 1st - so "resets at 00:00 UTC" is a
// sentence the screen can say truthfully.
//
// ---- THE SESSION SUMMARY ----
//
// sessionSummary() reads the player's own ledger for the last N
// minutes and adds up entries, refunds and payouts. Read-only. The
// check-in shows exactly these numbers; the client works out none
// of them.

export const LIMIT_PERIODS = Object.freeze(["DAY", "WEEK", "MONTH"]);

/** How long a raise, a longer-to-shorter change or a removal waits. */
export const RAISE_DELAY_MS = 24 * 60 * 60 * 1000;

/** One million USDT, in units: a sanity ceiling, not a product limit. */
export const MAX_LIMIT_UNITS = 1_000_000 * 1_000_000;

/** The longest look-back the session summary answers for. */
export const MAX_SESSION_MINUTES = 24 * 60;

export const LIMIT_ERROR = Object.freeze({
    INVALID_LIMIT: "INVALID_LIMIT",
    NOT_FOUND: "NOT_FOUND"
});

/** pg_advisory_xact_lock class for one player's limit changes ("DL"). */
export const LIMIT_LOCK_CLASS = 0x444c;

/** NOW, LATER, or UNCHANGED - what a setLimit() call did. */
export const LIMIT_APPLIED = Object.freeze({
    NOW: "NOW",
    LATER: "LATER",
    UNCHANGED: "UNCHANGED"
});

const RANK = Object.freeze({ DAY: 1, WEEK: 2, MONTH: 3 });

// Ledger types, for the session summary. Entries are written with
// either sign by different paths (MatchService, WalletService,
// TournamentService), so every amount is read through ABS() and the
// direction comes from the type alone. Challenges count since 2 Jan 2027:
// a player who lost 20 USDT in them used to read "net 0.00" here, on the
// result card and on the profile. CHALLENGE_STREAK isn't here on purpose:
// that line explains a bonus the CHALLENGE_WIN beside it already holds.
export const LEDGER_ENTRY_TYPES = Object.freeze(
    ["MATCH_ENTRY", "TOURNAMENT_ENTRY", "CHALLENGE_ENTRY"]);
export const LEDGER_REFUND_TYPES = Object.freeze(
    ["MATCH_REFUND", "TOURNAMENT_REFUND", "CHALLENGE_REFUND"]);
export const LEDGER_PAYOUT_TYPES = Object.freeze(
    ["MATCH_WIN", "TOURNAMENT_PRIZE", "CHALLENGE_WIN"]);

// ------------------------------------------------------------
// pure rules
// ------------------------------------------------------------

/**
 * The calendar window `period` is in at `now`, in UTC.
 *
 * @returns {{ startsAt: Date, resetsAt: Date }}
 */
export function periodWindow(period, now = new Date()) {

    const y = now.getUTCFullYear();
    const m = now.getUTCMonth();
    const d = now.getUTCDate();

    if (period === "DAY") {
        return {
            startsAt: new Date(Date.UTC(y, m, d)),
            resetsAt: new Date(Date.UTC(y, m, d + 1))
        };
    }

    if (period === "WEEK") {
        // getUTCDay(): Sunday 0 ... Saturday 6. Monday starts it.
        const sinceMonday = (now.getUTCDay() + 6) % 7;
        return {
            startsAt: new Date(Date.UTC(y, m, d - sinceMonday)),
            resetsAt: new Date(Date.UTC(y, m, d - sinceMonday + 7))
        };
    }

    if (period === "MONTH") {
        return {
            startsAt: new Date(Date.UTC(y, m, 1)),
            resetsAt: new Date(Date.UTC(y, m + 1, 1))
        };
    }

    throw new Error(`unknown limit period: ${period}`);

}

/**
 * What a request asks for, or why it cannot be read.
 *
 * @param {object} body - { period, amountUnits } or { remove: true }
 * @returns {{ valid: true, value: object } | { valid: false, reason }}
 */
export function validateLimitRequest(body) {

    if (!body || typeof body !== "object") {
        return { valid: false, reason: LIMIT_ERROR.INVALID_LIMIT };
    }

    if (body.remove === true) {
        return { valid: true, value: null };
    }

    const { period, amountUnits } = body;

    if (!LIMIT_PERIODS.includes(period) ||
        !Number.isSafeInteger(amountUnits) ||
        amountUnits <= 0 || amountUnits > MAX_LIMIT_UNITS) {
        return { valid: false, reason: LIMIT_ERROR.INVALID_LIMIT };
    }

    return { valid: true, value: { period, amountUnits } };

}

const dueAt = (row) => row && row.pending_effective_at
    ? new Date(row.pending_effective_at)
    : null;

/** The limit in force at `now`: a pending change once it is due. */
export function effectiveLimit(row, now = new Date()) {

    if (!row) {
        return null;
    }

    const due = dueAt(row);

    if (due && due <= now) {
        return row.pending_remove
            ? null
            : { period: row.pending_period,
                amountUnits: Number(row.pending_amount) };
    }

    return { period: row.period, amountUnits: Number(row.amount) };

}

/** The change still waiting at `now`, or null. */
export function pendingChange(row, now = new Date()) {

    const due = dueAt(row);

    if (!due || due <= now) {
        return null;
    }

    return row.pending_remove
        ? { remove: true, period: null, amountUnits: null,
            effectiveAt: due.toISOString() }
        : { remove: false, period: row.pending_period,
            amountUnits: Number(row.pending_amount),
            effectiveAt: due.toISOString() };

}

const sameLimit = (a, b) =>
    (a === null && b === null) ||
    (a !== null && b !== null &&
        a.period === b.period && a.amountUnits === b.amountUnits);

/**
 * True when `next` can never let more be deposited than `current`
 * in any window: no limit -> any limit, or a period at least as
 * long with an amount no higher (a cap on a week also caps every
 * day in it). Removing a limit never is.
 */
export function isTighter(current, next) {

    if (current === null) {
        return true;
    }

    if (next === null) {
        return false;
    }

    return RANK[next.period] >= RANK[current.period] &&
        next.amountUnits <= current.amountUnits;

}

// ------------------------------------------------------------
// database
// ------------------------------------------------------------

const SELECT_LIMIT_SQL = `
    SELECT user_id, period, amount, pending_period, pending_amount,
           pending_remove, pending_effective_at
    FROM deposit_limits
    WHERE user_id = $1
`;

/** Open-and-unexpired or paid deposit addresses opened since $2. */
const USED_SQL = `
    SELECT COALESCE(SUM(amount), 0)::bigint AS used
    FROM deposit_intents
    WHERE user_id = $1
    AND created_at >= $2
    AND (
        status = 'CONSUMED'
        OR (status = 'ACTIVE' AND expires_at > NOW())
    )
`;

async function usedSince(db, userId, startsAt) {
    const result = await db.query(USED_SQL, [userId, startsAt]);
    return Number(result.rows[0] ? result.rows[0].used : 0);
}

async function usage(db, userId, limit, now) {

    if (!limit) {
        return null;
    }

    const { startsAt, resetsAt } = periodWindow(limit.period, now);
    const usedUnits = await usedSince(db, userId, startsAt);

    return {
        period: limit.period,
        limitUnits: limit.amountUnits,
        usedUnits,
        remainingUnits: Math.max(0, limit.amountUnits - usedUnits),
        startsAt: startsAt.toISOString(),
        resetsAt: resetsAt.toISOString()
    };

}

/**
 * Whether a deposit of `amountUnits` fits the player's limit.
 *
 * Called by DepositIntentService.createIntent INSIDE its
 * transaction, after it has taken the wallet row FOR UPDATE, with
 * that transaction's client - so the read of what has been opened
 * and the insert of the new address cannot interleave with another
 * creation for the same player.
 *
 * @returns {Promise<{allowed: true} | {allowed: false, limit: object}>}
 */
export async function depositLimitCheck(client, userId, amountUnits, {
    now = new Date()
} = {}) {

    const row = (await client.query(SELECT_LIMIT_SQL, [userId])).rows[0] ||
        null;
    const limit = effectiveLimit(row, now);

    if (!limit) {
        return { allowed: true };
    }

    const window = await usage(client, userId, limit, now);

    if (window.usedUnits + amountUnits <= limit.amountUnits) {
        return { allowed: true };
    }

    return { allowed: false, limit: window };

}

/**
 * The player's limit, any change waiting, and how much of the
 * current window is used.
 */
export async function describeLimits(userId, { db = pool, now = new Date() } = {}) {

    const row = (await db.query(SELECT_LIMIT_SQL, [userId])).rows[0] || null;
    const limit = effectiveLimit(row, now);

    return {
        limit,
        pending: pendingChange(row, now),
        usage: await usage(db, userId, limit, now),
        raiseDelayHours: RAISE_DELAY_MS / 3_600_000
    };

}

const UPSERT_NOW_SQL = `
    INSERT INTO deposit_limits (
        user_id, period, amount,
        pending_period, pending_amount, pending_remove,
        pending_effective_at, updated_at
    )
    VALUES ($1, $2, $3, NULL, NULL, false, NULL, NOW())
    ON CONFLICT (user_id) DO UPDATE SET
        period = EXCLUDED.period,
        amount = EXCLUDED.amount,
        pending_period = NULL,
        pending_amount = NULL,
        pending_remove = false,
        pending_effective_at = NULL,
        updated_at = NOW()
`;

const SCHEDULE_SQL = `
    UPDATE deposit_limits
    SET period = $2,
        amount = $3,
        pending_period = $4,
        pending_amount = $5,
        pending_remove = $6,
        pending_effective_at = $7,
        updated_at = NOW()
    WHERE user_id = $1
`;

const samePending = (pending, next) => pending !== null && (
    next === null
        ? pending.remove === true
        : pending.remove === false &&
          pending.period === next.period &&
          pending.amountUnits === next.amountUnits);

/**
 * Sets, lowers, raises or removes the player's limit.
 *
 * @param {string} userId - from the verified token, never a body.
 * @param {object} body - { period, amountUnits } or { remove: true }
 * @returns {Promise<object>} { success, applied, limit, pending, usage }
 *   or { success: false, reason }
 */
export async function setLimit(userId, body, {
    db = pool,
    now = new Date()
} = {}) {

    const request = validateLimitRequest(body);

    if (!request.valid) {
        return { success: false, reason: request.reason };
    }

    const next = request.value;
    const client = await db.connect();
    let applied;

    try {

        await client.query("BEGIN");

        // One change at a time for a player: a lock held to the end
        // of this transaction, keyed on the player, so two requests
        // cannot both read the same limit and write over each other.
        // Deposits do not wait on it - a deposit checked a moment
        // before a lowering commits is a deposit made before the
        // change, which is the order the two happened in.
        await client.query(
            "SELECT pg_advisory_xact_lock($1, hashtext($2))",
            [LIMIT_LOCK_CLASS, userId]);

        const user = await client.query(
            "SELECT id FROM users WHERE id = $1", [userId]);

        if (user.rows.length === 0) {
            await client.query("ROLLBACK");
            return { success: false, reason: LIMIT_ERROR.NOT_FOUND };
        }

        const row = (await client.query(SELECT_LIMIT_SQL, [userId]))
            .rows[0] || null;
        const current = effectiveLimit(row, now);
        const pending = pendingChange(row, now);

        if (sameLimit(current, next)) {

            if (pending && current) {
                // Re-stating the limit in force: the waiting
                // loosening is cancelled, at once.
                await client.query(UPSERT_NOW_SQL,
                    [userId, current.period, current.amountUnits]);
                applied = LIMIT_APPLIED.NOW;
            } else {
                applied = LIMIT_APPLIED.UNCHANGED;
            }

        } else if (isTighter(current, next)) {

            await client.query(UPSERT_NOW_SQL,
                [userId, next.period, next.amountUnits]);
            applied = LIMIT_APPLIED.NOW;

        } else {

            // Loosening: the limit in force stays in force. Asking
            // for the same change again does not push its time back.
            const effectiveAt = samePending(pending, next)
                ? new Date(pending.effectiveAt)
                : new Date(now.getTime() + RAISE_DELAY_MS);

            await client.query(SCHEDULE_SQL, [
                userId,
                current.period,
                current.amountUnits,
                next ? next.period : null,
                next ? next.amountUnits : null,
                next === null,
                effectiveAt
            ]);
            applied = LIMIT_APPLIED.LATER;

        }

        await client.query("COMMIT");

    } catch (error) {

        await client.query("ROLLBACK").catch(() => {});
        throw error;

    } finally {

        client.release();

    }

    return {
        success: true,
        applied,
        ...await describeLimits(userId, { db, now })
    };

}

const SESSION_SQL = `
    SELECT
        COALESCE(SUM(ABS(amount)) FILTER (
            WHERE type = ANY($3::text[])), 0)::bigint AS entries,
        COALESCE(SUM(ABS(amount)) FILTER (
            WHERE type = ANY($4::text[])), 0)::bigint AS refunds,
        COALESCE(SUM(ABS(amount)) FILTER (
            WHERE type = ANY($5::text[])), 0)::bigint AS payouts
    FROM wallet_transactions
    WHERE user_id = $1
    AND created_at >= NOW() - ($2::int * INTERVAL '1 minute')
`;

/**
 * The player's play money over the last `minutes`, from their own
 * ledger: entries paid (less any refunded), payouts received, and
 * the difference. Deposits and withdrawals are not play and are
 * not counted.
 *
 * @returns {Promise<{minutes, stakedUnits, paidOutUnits, netUnits}>}
 */
export async function sessionSummary(userId, minutes, { db = pool } = {}) {

    const span = Math.min(MAX_SESSION_MINUTES,
        Math.max(1, Math.ceil(Number(minutes) || 0)));

    const result = await db.query(SESSION_SQL, [
        userId,
        span,
        LEDGER_ENTRY_TYPES,
        LEDGER_REFUND_TYPES,
        LEDGER_PAYOUT_TYPES
    ]);

    const row = result.rows[0] || {};
    const entries = Number(row.entries || 0);
    const refunds = Number(row.refunds || 0);
    const payouts = Number(row.payouts || 0);

    return {
        minutes: span,
        stakedUnits: Math.max(0, entries - refunds),
        paidOutUnits: payouts,
        netUnits: payouts + refunds - entries
    };

}

const LIFETIME_SQL = `
    SELECT
        COALESCE(SUM(ABS(amount)) FILTER (
            WHERE type = ANY($2::text[])), 0)::bigint AS entries,
        COALESCE(SUM(ABS(amount)) FILTER (
            WHERE type = ANY($3::text[])), 0)::bigint AS refunds,
        COALESCE(SUM(ABS(amount)) FILTER (
            WHERE type = ANY($4::text[])), 0)::bigint AS payouts
    FROM wallet_transactions
    WHERE user_id = $1
`;

/**
 * The player's play money over the whole life of the account, for
 * the profile's NET RESULT (2026-12-07). The same arithmetic and the
 * same ledger types as sessionSummary, without the time window:
 * payouts and refunds in, entries out. Deposits and withdrawals are
 * not play and are not counted. It reads; it never writes.
 *
 * "TOTAL WON" on the profile used to show only the payouts, so a
 * player one win up showed 1.8 USDT won when they were 0.8 ahead,
 * and a player well down still showed a healthy figure.
 *
 * @returns {Promise<{stakedUnits, paidOutUnits, netUnits}>}
 */
export async function lifetimeSummary(userId, { db = pool } = {}) {

    const result = await db.query(LIFETIME_SQL, [
        userId,
        LEDGER_ENTRY_TYPES,
        LEDGER_REFUND_TYPES,
        LEDGER_PAYOUT_TYPES
    ]);

    const row = result.rows[0] || {};
    const entries = Number(row.entries || 0);
    const refunds = Number(row.refunds || 0);
    const payouts = Number(row.payouts || 0);

    return {
        stakedUnits: Math.max(0, entries - refunds),
        paidOutUnits: payouts,
        netUnits: payouts + refunds - entries
    };

}
