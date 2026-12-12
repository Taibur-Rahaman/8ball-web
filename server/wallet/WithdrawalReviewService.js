import pool from "../config/database.js";

import {
    transitionWithdrawal,
    SETTLEMENT_ERROR
} from "./WithdrawalSettlementService.js";

import {
    WITHDRAWAL_STATE,
    TRANSITION_ACTOR
} from "../payments/WithdrawalStateMachine.js";

// ============================================================
// REVIEW RESOLUTION - THE ONLY WAY OUT OF REVIEW_REQUIRED
// ============================================================
//
// CP180.4.1, finding F-1. The state machine has always said that
// REVIEW_REQUIRED is resolved by an OPERATOR and by nobody else
// (WithdrawalStateMachine:176-177). Until now no production code
// could pass that actor, so the state was a dead end: a
// withdrawal that reached it could never be paid and never be
// failed, and the funds would stay locked with nothing able to
// move them. That is the CP179 defect one state further along.
//
// This file is the exit. It is deliberately two named operations
// and not a transition API.
//
// ---- WHY NOT A GENERIC TRANSITION FUNCTION ----
// An exported `resolveReview(withdrawalId, toState, ...)` would
// be one argument away from being a way to put a withdrawal into
// any state at all, and the argument would eventually come from
// somewhere that is not a person. Two functions with two fixed
// destinations cannot be pointed at a third.
//
// ---- IT OPENS NO TRANSACTION OF ITS OWN ----
// This is the part worth reading twice.
//
// transitionWithdrawal already owns a transaction: it connects,
// BEGINs, takes the withdrawal row FOR UPDATE, re-reads the
// status under that lock, derives user_id and amount FROM THE
// LOCKED ROW, performs the accounting through WalletService on
// the same client, and COMMITs - or ROLLBACKs the whole thing.
//
// So this service validates authority and delegates. It does NOT
// lock the row itself and then call transitionWithdrawal, because
// that would open a second connection contending for a row this
// process already holds, and it would split one atomic act into
// "transition, COMMIT, then move money" - the exact shape a
// crash turns into a state change with no accounting behind it.
//
// The requirement that resolution be transactional and derive
// everything from the locked row is therefore met one layer down,
// where it already was, rather than restated here where it would
// be a second implementation of the same guarantee.
//
// ---- WHAT AN OPERATOR SUPPLIES, AND WHAT THEY CANNOT ----
// Authority and evidence, and nothing else:
//
//     operatorId   who is deciding
//     provider     which rail confirmed it        (PAID only)
//     providerTxId that rail's own identifier     (PAID only)
//
// There is no parameter for an amount, a user id, a wallet, a
// balance, or a ledger figure. Those come from the withdrawal row
// under its lock. An operator resolving a review decides WHETHER
// the money moved; they do not get to say how much or whose.
//
// ---- THERE IS NO HTTP SURFACE, AND THAT IS DELIBERATE ----
// HTTP/OPERATOR AUTHENTICATION SURFACE INTENTIONALLY DEFERRED.
//
// This repository has no operator identity. tournament.routes.js
// :15-33 already refused to invent one, recording that "there is
// no admin role in this codebase, and inventing one - a hardcoded
// user id, an env var, a magic header - would be a fake
// authorization system guarding real payouts". That reasoning
// applies here with more force, not less: this is the one
// operation that can mark real money as sent.
//
// So no route mounts this, no socket handler reaches it, and
// `operatorId` is an audit string recorded by the caller, NOT a
// credential this service verifies. Whatever eventually calls it
// must authenticate the human first. A future checkpoint adds
// that; until it does, the absence of a caller is the access
// control, and WithdrawalReviewServiceTest asserts that absence.

/** Stable codes. Safe to log; never returned raw to a client. */
export const REVIEW_ERROR = Object.freeze({
    OPERATOR_REQUIRED: "REVIEW_OPERATOR_REQUIRED",
    PROVIDER_EVIDENCE_REQUIRED: "PROVIDER_EVIDENCE_REQUIRED",
    WITHDRAWAL_NOT_FOUND: "WITHDRAWAL_NOT_FOUND",
    NOT_IN_REVIEW: "WITHDRAWAL_NOT_IN_REVIEW"
});

const nonEmpty = (value) =>
    typeof value === "string" && value.trim() !== "";

/**
 * Turns a delegated refusal into this service's vocabulary.
 *
 * ILLEGAL_TRANSITION and TERMINAL_STATE both mean the same thing
 * to a caller here - the row was not in REVIEW_REQUIRED when the
 * lock was taken - and saying so plainly is more useful than
 * passing through a code about a state machine the operator did
 * not invoke.
 */
function translate(reason) {

    if (reason === SETTLEMENT_ERROR.WITHDRAWAL_NOT_FOUND) {
        return REVIEW_ERROR.WITHDRAWAL_NOT_FOUND;
    }

    if (reason === SETTLEMENT_ERROR.ILLEGAL_TRANSITION ||
        reason === "WITHDRAWAL_ALREADY_TERMINAL" ||
        reason === SETTLEMENT_ERROR.ALREADY_IN_STATE) {

        return REVIEW_ERROR.NOT_IN_REVIEW;

    }

    return reason;

}

/**
 * An operator confirms the payout really happened.
 *
 * Accounting, performed one layer down and atomically:
 *   locked  -= amount
 *   available UNCHANGED - the reservation already moved it
 *   exactly one negative WITHDRAW ledger row, balance_before =
 *   the previous ledger head
 *
 * Duplicate protection is migration 007's UNIQUE index on
 * (provider, external_id): two operators confirming the same
 * payout produce one row, and the second attempt's balance move
 * is rolled back with the INSERT that raised 23505.
 *
 * ---- THIS SENDS NOTHING ----
 * It RECORDS that a transfer happened somewhere else. No rail is
 * contacted, no provider.submit() exists to call, and
 * WITHDRAWAL_SEND_IMPLEMENTED remains false. An operator using
 * this is asserting a fact they verified out of band.
 *
 * @param {object} options
 * @param {string} options.withdrawalId
 * @param {string} options.operatorId - who decided. An audit
 *   string; authenticating the human is the caller's job, and
 *   there is no caller yet.
 * @param {string} options.provider
 * @param {string} options.providerTxId
 * @param {object} [options.db]
 * @returns {Promise<{success: boolean, reason?: string,
 *                    withdrawal?: object}>}
 */
export async function resolveReviewToPaid({
    withdrawalId,
    operatorId,
    provider,
    providerTxId,
    db = pool
} = {}) {

    if (!nonEmpty(operatorId)) {
        return {
            success: false,
            reason: REVIEW_ERROR.OPERATOR_REQUIRED
        };
    }

    // Both halves. NULL is never equal to NULL in PostgreSQL, so a
    // row carrying (NULL, '0xabc') would escape the unique index
    // that makes a second confirmation impossible - the same
    // reasoning migration 007 states in SQL and WalletService
    // repeats before the INSERT.
    if (!nonEmpty(provider) || !nonEmpty(providerTxId)) {
        return {
            success: false,
            reason: REVIEW_ERROR.PROVIDER_EVIDENCE_REQUIRED
        };
    }

    const result = await transitionWithdrawal({
        withdrawalId,
        to: WITHDRAWAL_STATE.PAID,
        actor: TRANSITION_ACTOR.OPERATOR,
        evidence: {
            operatorId: operatorId.trim(),
            provider: provider.trim(),
            providerTxId: providerTxId.trim()
        },
        db
    });

    if (!result.success || result.moved !== true) {
        return {
            success: false,
            reason: translate(result.reason)
        };
    }

    return { success: true, withdrawal: result.withdrawal };

}

/**
 * An operator concludes nothing was sent, and returns the funds.
 *
 * Accounting, one layer down and atomically:
 *   locked    -= amount
 *   available += amount
 *   NO ledger row - a reservation coming back is not a movement
 *   in or out of the platform
 *
 * ---- WHY THIS NEEDS A HUMAN AND FAILED FROM SUBMITTED DOES NOT
 * A worker may move SUBMITTED -> FAILED because a rail told it
 * the transfer did not happen. Nobody can tell a worker that
 * about a REVIEW_REQUIRED row - the state exists precisely
 * because the outcome could not be determined. Releasing the
 * funds is therefore a DECISION that the money did not leave, and
 * if it is wrong the platform has paid twice. That is why the
 * state machine requires an operator and why there is no
 * automatic resolver anywhere in this repository.
 *
 * @param {object} options
 * @param {string} options.withdrawalId
 * @param {string} options.operatorId
 * @param {object} [options.db]
 */
export async function resolveReviewToFailed({
    withdrawalId,
    operatorId,
    db = pool
} = {}) {

    if (!nonEmpty(operatorId)) {
        return {
            success: false,
            reason: REVIEW_ERROR.OPERATOR_REQUIRED
        };
    }

    const result = await transitionWithdrawal({
        withdrawalId,
        to: WITHDRAWAL_STATE.FAILED,
        actor: TRANSITION_ACTOR.OPERATOR,
        evidence: { operatorId: operatorId.trim() },
        db
    });

    if (!result.success || result.moved !== true) {
        return {
            success: false,
            reason: translate(result.reason)
        };
    }

    return { success: true, withdrawal: result.withdrawal };

}

export default resolveReviewToPaid;
