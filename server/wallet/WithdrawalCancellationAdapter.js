import pool from "../config/database.js";

import {
    transitionWithdrawal,
    SETTLEMENT_ERROR
} from "./WithdrawalSettlementService.js";

import {
    WITHDRAWAL_STATE,
    TRANSITION_ACTOR,
    TRANSITION_ERROR
} from "../payments/WithdrawalStateMachine.js";

import { WALLET_WITHDRAWAL_ERROR } from "../services/WalletService.js";

// ============================================================
// OWNER CANCELLATION - THE CANONICAL PATH, IN THE OLD WORDS
// ============================================================
//
// CP180.5b, finding F-2. The live route still calls the legacy
// releaseWithdrawal; this is the canonical path wearing the same
// vocabulary, so CP180.5c can switch the caller and change
// nothing a client can observe.
//
// ---- IT IS A TRANSLATOR, NOT A SECOND IMPLEMENTATION ----
// There is no balance arithmetic here, no SQL, no transaction and
// no lock. It calls transitionWithdrawal and renames the answer.
// The money still moves exactly once, in exactly one place:
//
//     withdrawals FOR UPDATE   (WithdrawalSettlementService)
//       -> state + owner validation
//         -> WalletService.releaseLockedWithdrawal
//           -> one transaction
//
// ---- THE ONE THAT WOULD HAVE FAILED SILENTLY ----
// transitionWithdrawal reports a repeated cancellation as
//
//     { success: true, moved: false, reason: ALREADY_IN_STATE }
//
// because at the state-machine layer "already there" is not an
// error. The route branches on `if (!outcome.success)`, so that
// object would sail through and answer 200 with the ORIGINAL
// released_at - a response claiming a cancellation that did not
// happen, on the endpoint that returns a player's money.
//
// So success here requires BOTH halves: success === true AND
// moved === true. Everything else is a refusal. WithdrawalCancel
// CC12 already asserts that no refusal may carry a 2xx; this is
// the code that makes it true of the canonical path.
//
// ---- WHY UNKNOWN OUTCOMES THROW ----
// A reason this map does not recognise is a state-machine answer
// nobody has considered at this boundary. Guessing a 4xx for it
// would invent a contract; returning success would be worse. It
// is rethrown instead, so the route's existing catch answers 500
// with the detail kept server-side - loud, and never a 2xx.

/**
 * The vocabulary the cancellation route already speaks.
 *
 * Deliberately the same strings WITHDRAWAL_ERROR uses in
 * WithdrawalService: the route's status table (403/404/409) is
 * keyed on them, and CP180.5c must be able to swap the call
 * without touching that table. Restated rather than imported so
 * this module does not reach into the payment layer - the same
 * reasoning that keeps WalletService free of that import.
 */
export const CANCEL_ERROR = Object.freeze({
    INVALID_WITHDRAWAL_ID: "INVALID_WITHDRAWAL_ID",
    WITHDRAWAL_NOT_FOUND: "WITHDRAWAL_NOT_FOUND",
    NOT_WITHDRAWAL_OWNER: "NOT_WITHDRAWAL_OWNER",
    WITHDRAWAL_NOT_RESERVED: "WITHDRAWAL_NOT_RESERVED",
    WALLET_NOT_FOUND: "WALLET_NOT_FOUND",
    INSUFFICIENT_LOCKED_FUNDS: "INSUFFICIENT_LOCKED_FUNDS"
});

/**
 * Shape of a UUID, checked before it reaches PostgreSQL.
 *
 * ---- CP180.5c.1: THE ONE THING THE REDIRECT DROPPED ----
 * The legacy releaseWithdrawal checked this at WithdrawalService
 * :594-597 and returned INVALID_WITHDRAWAL_ID, which the route's
 * status ladder answers 400. transitionWithdrawal checks only
 * that the id is a non-empty string, so after CP180.5c a
 * malformed id reached `WHERE id = $1`, PostgreSQL raised 22P02,
 * and the route's catch turned that into a 500.
 *
 * The comment beside the original says exactly why it exists:
 * "An id of the wrong shape makes PostgreSQL raise 22P02 rather
 * than return no rows, and a raised error is not the same answer
 * as 'no such withdrawal' - it would surface as a 500 where the
 * honest answer is a refusal."
 *
 * ---- WHY VALIDATE RATHER THAN CLASSIFY 22P02 ----
 * Mapping the database error afterwards would mean deciding that
 * every 22P02 from this path is the caller's id. It is not
 * provable: ownerId is also a uuid parameter, and a future query
 * could add a third. Refusing the malformed id BEFORE any
 * statement runs removes the ambiguity rather than reasoning
 * about it - and no malformed id ever reaches the database.
 *
 * Restated rather than imported: UUID_SHAPE is not exported from
 * WithdrawalService, and this is a shape constant, not
 * arithmetic. The same reasoning that keeps CANCEL_ERROR's
 * strings written out here.
 */
const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Internal refusal codes that all mean the same thing to a
 * cancelling owner: the withdrawal was not RESERVED when the lock
 * was taken.
 *
 * A Map for the CP167 reason - `TABLE[key] || FALLBACK` answers
 * for "constructor" because Object.freeze does not detach
 * Object.prototype, and a lookup deciding an HTTP status must
 * inherit nothing.
 */
const NOT_RESERVED = new Map([
    [SETTLEMENT_ERROR.ALREADY_IN_STATE, true],
    [SETTLEMENT_ERROR.ILLEGAL_TRANSITION, true],
    [TRANSITION_ERROR.ILLEGAL_TRANSITION, true],
    [TRANSITION_ERROR.TERMINAL_STATE, true],
    [TRANSITION_ERROR.UNKNOWN_STATE, true]
]);

/** Refusals that keep their own name. */
const DIRECT = new Map([
    [SETTLEMENT_ERROR.WITHDRAWAL_NOT_FOUND,
        CANCEL_ERROR.WITHDRAWAL_NOT_FOUND],
    [SETTLEMENT_ERROR.NOT_WITHDRAWAL_OWNER,
        CANCEL_ERROR.NOT_WITHDRAWAL_OWNER]
]);

/** Coded throws from the wallet primitive. */
const FROM_WALLET = new Map([
    [WALLET_WITHDRAWAL_ERROR.WALLET_NOT_FOUND,
        CANCEL_ERROR.WALLET_NOT_FOUND],
    [WALLET_WITHDRAWAL_ERROR.INSUFFICIENT_LOCKED_FUNDS,
        CANCEL_ERROR.INSUFFICIENT_LOCKED_FUNDS]
]);

/**
 * Cancels one withdrawal on behalf of its owner.
 *
 * ---- WHAT THE CALLER SUPPLIES ----
 * An id and the AUTHENTICATED owner, nothing else. There is no
 * parameter for an amount, a wallet or a balance: the settlement
 * service reads those from the locked row, and ownership is
 * compared against that row rather than trusted.
 *
 * @param {object} options
 * @param {string} options.withdrawalId - from the URL path
 * @param {string} options.ownerId - from the verified token,
 *   NEVER from a request body
 * @param {object} [options.db]
 * @returns {Promise<{success: boolean, reason?: string,
 *                    withdrawal?: object}>}
 * @throws the original error for anything unrecognised, so the
 *   caller's existing handler answers 500 rather than this module
 *   inventing a status
 */
export async function cancelWithdrawalForOwner({
    withdrawalId,
    ownerId,
    db = pool
} = {}) {

    // CP180.5c.1. Before anything is asked of the database, so a
    // malformed id is a refusal rather than a raised error - the
    // contract the legacy path kept and the redirect dropped.
    if (typeof withdrawalId !== "string" ||
        !UUID_SHAPE.test(withdrawalId)) {

        return {
            success: false,
            reason: CANCEL_ERROR.INVALID_WITHDRAWAL_ID
        };

    }

    let result;

    try {

        result = await transitionWithdrawal({
            withdrawalId,
            to: WITHDRAWAL_STATE.CANCELLED,
            actor: TRANSITION_ACTOR.OWNER,
            ownerId,
            db
        });

    } catch (error) {

        const mapped = error && error.code
            ? FROM_WALLET.get(error.code)
            : undefined;

        if (mapped) {
            return { success: false, reason: mapped };
        }

        // Not one of ours. The message stays server-side; the
        // route's catch turns this into a 500 with a fixed code.
        throw error;

    }

    // ---- SUCCESS NEEDS BOTH HALVES ----
    if (result.success === true && result.moved === true) {

        return { success: true, withdrawal: result.withdrawal };

    }

    const reason = result.reason;

    if (DIRECT.has(reason)) {
        return { success: false, reason: DIRECT.get(reason) };
    }

    if (NOT_RESERVED.has(reason)) {

        return {
            success: false,
            reason: CANCEL_ERROR.WITHDRAWAL_NOT_RESERVED
        };

    }

    // A refusal this boundary has never been taught. Never a
    // success, and never a guessed status.
    const unmapped = new Error(
        `Unmapped cancellation outcome: ${reason}`);

    unmapped.code = "UNMAPPED_CANCELLATION_OUTCOME";

    throw unmapped;

}

export default cancelWithdrawalForOwner;
