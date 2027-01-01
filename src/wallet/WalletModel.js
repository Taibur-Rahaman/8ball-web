import { formatUsdt } from "../shared/money.js";
import { TransactionType } from "../../shared/constants/TransactionType.js";

// ============================================================
// WALLET VIEW-MODEL - NARROWS, NEVER COMPUTES
// ============================================================
//
// CP215. The server owns every balance. This module turns what
// the server said into something a screen can render, and its
// entire job is to REFUSE to do anything more than that.
//
// ---- IT NEVER COMPUTES AN AUTHORITATIVE BALANCE ----
//
// `available` and `locked` are copied from the server row and are
// never derived, adjusted or reconciled against transaction
// history. `total` IS computed - as exactly `available + locked`
// - and is marked `displayOnly` for that reason. If those two
// numbers ever disagree with the server's own view, the server is
// right and this is a display bug, not an accounting one.
//
// Summing the ledger client-side to "check" a balance would be
// the beginning of a second accounting system, and CP160 already
// established there is one.
//
// ---- INTEGER UNITS, ALWAYS ----
//
// Money is smallest-units integers end to end (1 USDT =
// 1,000,000 units). Nothing here divides, and `formatUsdt` does
// its own integer maths. A float in a balance is a rounding error
// waiting for a large number.
//
// ---- IT NARROWS THE LEDGER ----
//
// `GET /api/wallet/me/transactions` returns `SELECT *` from
// wallet_transactions, which includes `provider`, `external_id`,
// `balance_before` and `balance_after`. Those are settlement
// internals: the rail an operator reconciles against, and the
// hash-chain fields the ledger uses to prove itself. A player
// needs none of them, and putting them on a screen turns an
// internal contract into a public one that can no longer be
// changed freely.
//
// So the display row is an ALLOWLIST. A field added to the table
// later does not automatically reach a user's screen.

/** What a wallet surface may show for one ledger row. */
export const DISPLAY_TRANSACTION_FIELDS = Object.freeze([
    "id",
    "type",
    "direction",
    "amountUnits",
    "amountText",
    "occurredAt",
    "description"
]);

/**
 * Ledger fields deliberately NOT shown to players.
 *
 * Written down rather than merely omitted, so the reason survives
 * an edit that widens the allowlist in a hurry.
 */
export const WITHHELD_TRANSACTION_FIELDS = Object.freeze([
    // The rail and its transaction id. Operator reconciliation
    // data; also the thing an attacker would want to correlate.
    "provider",
    "external_id",
    // The ledger's own chain. Exposing it invites a client to
    // "verify" a balance, which is the second accounting system
    // this module exists to prevent.
    "balance_before",
    "balance_after",
    // Internal linkage to a match/withdrawal row.
    "reference_id",
    "user_id"
]);

/** Whether a row added to or removed from the balance. */
export const DIRECTION = Object.freeze({
    CREDIT: "CREDIT",
    DEBIT: "DEBIT"
});

/**
 * How each known type reads to a player.
 *
 * A Map, not an object literal: `Object.freeze({...})` leaves the
 * prototype attached, so `LABELS["constructor"]` would return a
 * function rather than undefined. CP167 established that hazard
 * in this codebase.
 */
const TYPE_LABEL = new Map([
    [TransactionType.DEPOSIT, "Deposit"],
    [TransactionType.DEMO_TOPUP, "Demo topup"],
    [TransactionType.WITHDRAW, "Withdrawal"],
    // Step421D1 (Batch D Wallet labels): design words,
    // and every ledger type the server actually writes -
    // CHALLENGE_REFUND/SHOP rows were silently dropped
    // from Activity because they had no label here.
    [TransactionType.MATCH_ENTRY, "Match entry"],
    [TransactionType.MATCH_WIN, "Match won"],
    [TransactionType.MATCH_REFUND, "Match entry returned"],
    [TransactionType.PURCHASE, "Shop purchase"],
    [TransactionType.BONUS, "Bonus"],
    ["CHALLENGE_ENTRY", "Challenge entry"],
    ["CHALLENGE_WIN", "Challenge won"],
    ["CHALLENGE_REFUND", "Challenge entry returned"],
    ["CHALLENGE_STREAK", "Challenge streak"],
    ["TOURNAMENT_ENTRY", "Tournament entry"],
    // Step497 audit: EscrowService/TournamentService write
    // these two; without labels the rows were dropped from
    // Activity entirely (prize/refund money invisible).
    ["TOURNAMENT_PRIZE", "Tournament prize"],
    ["TOURNAMENT_REFUND", "Tournament entry returned"],
    ["MATCH_LOSS", "Match lost"],
    ["MATCH_STAKE", "Match entry"],
    ["SHOP_PURCHASE", "Shop purchase"],
    ["SHOP_SPEND", "Shop purchase"],
    ["GRANT", "Bonus granted"],
    ["REVOKE", "Bonus removed"],
    ["ADMIN_ADJUSTMENT", "Adjustment"]
]);

/** Own, enumerable properties only. Never inherited. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;

/**
 * Reads a value the server sent as an integer.
 *
 * `pg` returns BIGINT as a STRING to avoid silent precision loss
 * past 2^53, so a balance can legitimately arrive as "500000".
 * Both forms are accepted; anything else is `null`, never 0 - a
 * missing balance and a zero balance are different facts and a
 * wallet must not confuse them.
 */
export function readUnits(value) {

    if (typeof value === "number") {
        return Number.isSafeInteger(value) ? value : null;
    }

    if (typeof value === "string" && /^-?\d+$/.test(value.trim())) {
        const parsed = Number(value.trim());
        return Number.isSafeInteger(parsed) ? parsed : null;
    }

    return null;

}

/**
 * Builds the balance view-model from a server wallet row.
 *
 * @param {object} wallet the `wallet` field of GET /wallet/me
 * @returns {{ok: boolean, availableUnits?: number,
 *            lockedUnits?: number, totalUnits?: number,
 *            currency?: string, displayOnlyTotal: boolean}}
 */
export function toBalanceModel(wallet) {

    // Two shapes reach this function and both are legitimate:
    //
    //   available_balance / locked_balance   the raw wallets row,
    //                                        as GET /wallet/me
    //                                        returns it
    //   availableBalance / lockedBalance     WalletClient's
    //                                        already-narrowed form
    //
    // Accepting both keeps the model usable from a test that
    // feeds the server payload AND from the live client, without
    // a second adapter that could drift from this one. Own
    // properties only, either way.
    const available = readUnits(
        own(wallet, "available_balance") !== undefined
            ? own(wallet, "available_balance")
            : own(wallet, "availableBalance"));

    const locked = readUnits(
        own(wallet, "locked_balance") !== undefined
            ? own(wallet, "locked_balance")
            : own(wallet, "lockedBalance"));

    // Either missing means the payload is not a wallet. Rendering
    // a partial balance would be worse than rendering none.
    if (available === null || locked === null) {
        return { ok: false, displayOnlyTotal: true };
    }

    const currency = own(wallet, "currency");

    // USDT is the only denomination this product has. A row
    // claiming otherwise is a payload this screen will not render
    // rather than one it will quietly relabel.
    if (currency !== undefined && currency !== null &&
        currency !== "USDT") {
        return { ok: false, displayOnlyTotal: true };
    }

    // Step411: bonus is separate and never withdrawable.
    // Absent (pre-081 payload) reads as 0, never guessed.
    const bonus = readUnits(
        own(wallet, "bonus_balance") !== undefined
            ? own(wallet, "bonus_balance")
            : own(wallet, "bonusBalance")) ?? 0;
    const bonusLocked = readUnits(
        own(wallet, "bonus_locked_balance") !== undefined
            ? own(wallet, "bonus_locked_balance")
            : own(wallet, "bonusLockedBalance")) ?? 0;
    const total = available + locked + bonus + bonusLocked;

    if (!Number.isSafeInteger(total)) {
        return { ok: false, displayOnlyTotal: true };
    }

    return Object.freeze({
        ok: true,
        availableUnits: available,
        lockedUnits: locked,
        cashUnits: available,
        bonusUnits: bonus,
        bonusLockedUnits: bonusLocked,
        withdrawableUnits: available,

        // DISPLAY ONLY. See the header: the server never sent
        // this, and nothing may be decided from it.
        totalUnits: total,
        displayOnlyTotal: true,

        currency: "USDT",
        availableText: formatUsdt(available),
        bonusText: formatUsdt(bonus),
        withdrawableText: formatUsdt(available),
        lockedText: formatUsdt(locked),
        totalText: formatUsdt(total)
    });

}

/**
 * Narrows one ledger row to the display allowlist.
 *
 * @returns {object|null} null if the row is unusable
 */
export function toDisplayTransaction(row) {

    const id = own(row, "id");
    const type = own(row, "type");
    const amount = readUnits(own(row, "amount"));

    if (typeof id !== "string" || id === "") {
        return null;
    }

    if (typeof type !== "string" || !TYPE_LABEL.has(type)) {
        // An unknown type is not guessed at. A row this build
        // does not understand is one it will not describe.
        return null;
    }

    if (amount === null) {
        return null;
    }

    const occurredAt = own(row, "created_at");

    // Field by field, from the allowlist. No spread - a column
    // added to wallet_transactions later must not arrive here on
    // its own.
    const description = own(row, "description");
    return Object.freeze({
        id,
        type,
        label: (type === "SHOP_PURCHASE" ||
                type === "SHOP_SPEND" ||
                type === TransactionType.PURCHASE) &&
            typeof description === "string" &&
            description.trim()
            ? description.trim()
            : TYPE_LABEL.get(type),
        direction: amount < 0 ? DIRECTION.DEBIT : DIRECTION.CREDIT,
        amountUnits: amount,
        amountText: formatUsdt(amount, { sign: true, fixed2: true }),
        occurredAt: typeof occurredAt === "string" ||
            occurredAt instanceof Date
            ? String(occurredAt)
            : null,
        accountType: own(row, "account_type") === "BONUS" ? "BONUS" : "CASH",
        description: typeof own(row, "description") === "string"
            ? own(row, "description")
            : null
    });

}

/**
 * Narrows a whole history payload.
 *
 * Unusable rows are DROPPED, not repaired and not rendered as
 * blanks: a statement with a row nobody can explain is worse than
 * a statement missing one, and the count lets a caller say so.
 */
export function toHistoryModel(transactions) {

    if (!Array.isArray(transactions)) {
        return Object.freeze({ ok: false, rows: Object.freeze([]),
            droppedCount: 0 });
    }

    const rows = [];
    let dropped = 0;

    for (const raw of transactions) {

        const row = toDisplayTransaction(raw);

        if (row === null) {
            dropped += 1;
            continue;
        }

        rows.push(row);

    }

    return Object.freeze({
        ok: true,
        rows: Object.freeze(rows),
        droppedCount: dropped
    });

}

export default toBalanceModel;
