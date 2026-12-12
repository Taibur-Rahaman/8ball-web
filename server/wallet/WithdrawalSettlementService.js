import pool from "../config/database.js";

import WalletService from "../services/WalletService.js";

import {
    WITHDRAWAL_STATE,
    TRANSITION_ACTOR,
    checkTransition
} from "../payments/WithdrawalStateMachine.js";

// ============================================================
// WITHDRAWAL SETTLEMENT - STATE AND ACCOUNTING, TOGETHER
// ============================================================
//
// CP180.2. The one place a withdrawal changes state AND a wallet
// balance changes with it, in a single transaction.
//
// ---- WHY IT IS HERE AND NOT IN server/payments/ ----
// PaymentSecurityScannerTest H9 asserts that WithdrawalService
// imports no wallet or escrow service, and ReconciliationWiring
// H4c that exactly ONE payment-layer module reaches a
// ledger-writing service - the reviewed deposit processor. Both
// are deliberate: the payment layer describes external rails, and
// money movement lives elsewhere.
//
// server/wallet/ is where it does live. EscrowService sits here
// and writes the ledger; LedgerReconciliation sits here and reads
// it. This file joins them, and the payment layer stays what it
// was.
//
// ---- IT WRITES NO LEDGER ROW ITSELF ----
// No statement below inserts into the ledger table. Every balance
// change goes through WalletService, which keeps the reviewed
// ledger-writer inventory at seven. This file owns the DECISION;
// WalletService owns the MOVEMENT.
//
// The table is deliberately not named in that sentence:
// PaymentSecurityScannerTest's writer scan reads template
// literals only and would not be fooled, but a simpler future
// scanner reading raw source would be, and a comment that trips a
// security check is a defect this repository has already had.
//
// ---- NOTHING HERE CAN SEND MONEY ----
// No rail is contacted, no provider is resolved and no transfer
// is made. `provider` and `providerTxId` arrive as EVIDENCE that
// a payout already happened somewhere else, and while
// WITHDRAWAL_SEND_IMPLEMENTED is false nothing in this repository
// can make one happen - resolveProvider() returns the refusal.
// This file is what would record the outcome when something
// eventually can.
//
// ---- THE LOCK ORDER ----
// withdrawals -> wallets, which is the project's global order
// (matches | tournaments | deposit_intents | withdrawals ->
// escrows -> wallets). The withdrawal row is taken FOR UPDATE
// first and is what serialises every concurrent attempt: two
// callers racing to mark the same withdrawal PAID both block on
// that row, and the second reads the status the first committed.

/** Stable codes. Safe to log; never returned raw to a client. */
export const SETTLEMENT_ERROR = Object.freeze({
    WITHDRAWAL_NOT_FOUND: "WITHDRAWAL_NOT_FOUND",
    ILLEGAL_TRANSITION: "ILLEGAL_WITHDRAWAL_TRANSITION",
    ALREADY_IN_STATE: "WITHDRAWAL_ALREADY_IN_STATE",
    NOT_WITHDRAWAL_OWNER: "NOT_WITHDRAWAL_OWNER"
});

/**
 * Which accounting each terminal state performs.
 *
 * A Map, not an object, for the CP167 reason: `TABLE[key] ||
 * FALLBACK` returns a function for "constructor" and friends
 * because Object.freeze does not detach Object.prototype, and a
 * lookup deciding whether to move money must not inherit
 * anything.
 *
 * The three states absent from this map - SUBMITTING, SUBMITTED
 * and REVIEW_REQUIRED - move no balance at all. That is not an
 * omission: funds stay locked across all three, and
 * REVIEW_REQUIRED stays locked precisely BECAUSE the outcome is
 * unknown. Returning them to a user whose payout may already have
 * landed pays twice (migration 012:43-48).
 */
const ACCOUNTING = new Map([
    [WITHDRAWAL_STATE.PAID, "SETTLE"],
    [WITHDRAWAL_STATE.FAILED, "RELEASE"],
    [WITHDRAWAL_STATE.CANCELLED, "RELEASE"]
]);

/**
 * Moves one withdrawal to a new state, with the accounting that
 * state implies.
 *
 * ---- EVERY AUTHORITATIVE VALUE COMES FROM THE LOCKED ROW ----
 * user_id, amount and the current status are read from the
 * withdrawal under FOR UPDATE and are never taken from the
 * caller. A caller supplies only: which withdrawal, which target
 * state, who is acting, and - for PAID - the rail's evidence.
 * There is no parameter through which an amount or a wallet owner
 * could be nominated.
 *
 * ---- IDEMPOTENCY ----
 * Two layers, deliberately different in kind.
 *
 *   1. The status guard. The row is held FOR UPDATE, so the
 *      second of two concurrent attempts reads the state the
 *      first committed. A withdrawal already in the target state
 *      returns ALREADY_IN_STATE and moves nothing; one in a
 *      terminal state is refused by the state machine.
 *
 *   2. The unique index. Even if the guard were wrong, migration
 *      007's idx_wallet_transactions_external_identity is UNIQUE
 *      on (provider, external_id), so a second PAID row for one
 *      payout raises 23505 and unwinds the whole transaction.
 *
 * The second exists because the first is an argument and the
 * index is a fact.
 *
 * @param {object} options
 * @param {string} options.withdrawalId
 * @param {string} options.to - target WITHDRAWAL_STATE
 * @param {string} [options.actor=WORKER]
 * @param {string} [options.ownerId] - required when actor is
 *   OWNER; compared against the LOCKED row, never trusted as an
 *   identity on its own
 * @param {object} [options.evidence] - { provider, providerTxId,
 *   operatorId }
 * @param {object} [options.db]
 * @returns {Promise<{success: boolean, reason?: string,
 *                    withdrawal?: object, moved?: boolean}>}
 */
export async function transitionWithdrawal({
    withdrawalId,
    to,
    actor = TRANSITION_ACTOR.WORKER,
    ownerId = null,
    evidence = {},
    db = pool
} = {}) {

    if (typeof withdrawalId !== "string" || withdrawalId === "") {

        return {
            success: false,
            reason: SETTLEMENT_ERROR.WITHDRAWAL_NOT_FOUND
        };

    }

    const client = await db.connect();

    try {

        await client.query("BEGIN");

        // ---- THE SERIALISATION POINT ----
        //
        // Everything below happens under this lock, including the
        // wallet lock taken by WalletService. Two callers racing
        // on the same withdrawal queue here, and the loser reads
        // the winner's committed status rather than the stale one
        // it started from.
        const locked = await client.query(
            `
            SELECT id, user_id, amount, status, currency
            FROM withdrawals
            WHERE id = $1
            FOR UPDATE
            `,
            [withdrawalId]
        );

        if (locked.rows.length === 0) {

            await client.query("ROLLBACK");

            return {
                success: false,
                reason: SETTLEMENT_ERROR.WITHDRAWAL_NOT_FOUND
            };

        }

        const withdrawal = locked.rows[0];

        // Ownership is resolved from THE ROW. An owner-initiated
        // cancellation names itself and must match; a caller
        // naming someone else's withdrawal is refused before any
        // balance is read.
        if (actor === TRANSITION_ACTOR.OWNER &&
            withdrawal.user_id !== ownerId) {

            await client.query("ROLLBACK");

            return {
                success: false,
                reason: SETTLEMENT_ERROR.NOT_WITHDRAWAL_OWNER
            };

        }

        // Already there. Reported rather than repeated, and
        // BEFORE the state machine, which would otherwise refuse
        // a terminal-to-itself move with a less useful reason.
        if (withdrawal.status === to) {

            await client.query("ROLLBACK");

            return {
                success: true,
                moved: false,
                reason: SETTLEMENT_ERROR.ALREADY_IN_STATE,
                withdrawal
            };

        }

        // CP180.1 decides legality. This file does not restate the
        // transition table, does not special-case any move, and
        // cannot widen it - including the evidence and actor
        // requirements for PAID and for resolving a review.
        const verdict = checkTransition({
            from: withdrawal.status,
            to,
            actor,
            evidence
        });

        if (!verdict.allowed) {

            await client.query("ROLLBACK");

            return { success: false, reason: verdict.reason };

        }

        // ---- THE TERMINAL WRITE, GUARDED ON STATUS ----
        //
        // `AND status = $3` is redundant under the row lock and is
        // written anyway, for the reason every other terminal
        // write in this repository carries one: it makes the
        // statement self-describing, so an edit that moved it out
        // from under the lock would fail loudly rather than
        // silently double-settle.
        const stamp = stampFor(to);

        // ---- CP219: THE EVIDENCE IS WRITTEN, NOT JUST CHECKED ----
        //
        // `evidence.provider` and `evidence.providerTxId` were
        // validated by the state machine above - -> PAID has always
        // required them - and then DISCARDED. The row reached PAID
        // with provider and provider_tx_id NULL.
        //
        // Three things were wrong with that, and all three are
        // fixed by writing the two columns here:
        //
        //   1. Migration 012's unique index on (provider,
        //      provider_tx_id) protected nothing, because the
        //      columns it indexes were never populated. One rail
        //      transaction could have settled two withdrawals.
        //   2. Reconciliation cannot detect "PAID without provider
        //      evidence" against a column that is always NULL.
        //   3. An operator reconciling against a rail statement had
        //      no transaction id to reconcile WITH.
        //
        // ---- IN THE SAME STATEMENT AS THE STATUS ----
        //
        // Not a second UPDATE. The evidence and the state it
        // evidences are one fact, and a crash between two
        // statements would leave a PAID row with no transaction -
        // which migration 020's CHECK now refuses outright, so a
        // split write would fail loudly rather than silently.
        //
        // Parameterised, unlike the timestamp columns: these are
        // VALUES from the rail, and the only reason stampFor
        // returns a fragment is that a column NAME cannot be a
        // parameter.
        //
        // COALESCE so a later transition cannot blank evidence an
        // earlier one recorded. Nothing legal overwrites it - PAID
        // is terminal - but the statement says so.
        const paying = to === WITHDRAWAL_STATE.PAID;

        const moved = await client.query(
            `
            UPDATE withdrawals
            SET status = $2,
                ${stamp.columns}
                provider = COALESCE($4, provider),
                provider_tx_id = COALESCE($5, provider_tx_id),
                updated_at = NOW()
            WHERE id = $1
            AND status = $3
            RETURNING *
            `,
            [
                withdrawalId,
                to,
                withdrawal.status,

                // Only a transition that CARRIES evidence writes
                // it. Every other move passes null and COALESCE
                // leaves the columns exactly as they were.
                paying && evidence ? evidence.provider ?? null : null,
                paying && evidence
                    ? evidence.providerTxId ?? null
                    : null
            ]
        );

        if (moved.rowCount !== 1) {

            // The lock should make this impossible. It throws
            // rather than returning a refusal because it is an
            // invariant violation, not a business outcome, and a
            // state nobody understands must not quietly commit.
            throw new Error(
                `Withdrawal ${withdrawalId} changed status while ` +
                "locked; refusing to settle."
            );

        }

        // ---- THE ACCOUNTING ----
        //
        // Amount and owner from the LOCKED row. The map decides
        // which movement, and the three non-terminal states are
        // absent from it, so they fall through having moved
        // nothing - which is REVIEW_REQUIRED's entire point.
        const movement = ACCOUNTING.get(to) || null;

        const amount = Number(withdrawal.amount);

        if (movement === "SETTLE") {

            await WalletService.settlePaidWithdrawal(
                withdrawal.user_id,
                amount,
                {
                    client,
                    withdrawalId: withdrawal.id,
                    provider: evidence.provider,
                    providerTxId: evidence.providerTxId
                }
            );

        } else if (movement === "RELEASE") {

            await WalletService.releaseLockedWithdrawal(
                withdrawal.user_id,
                amount,
                { client }
            );

        }

        await client.query("COMMIT");

        return {
            success: true,
            moved: true,
            reason: null,
            withdrawal: moved.rows[0]
        };

    } catch (error) {

        await client.query("ROLLBACK").catch(() => {});

        throw error;

    } finally {

        client.release();

    }

}

/**
 * The timestamp column each state stamps.
 *
 * Migration 012 requires these by CHECK: a PAID row must carry
 * paid_at (withdrawals_paid_is_stamped), a FAILED row failed_at,
 * a REVIEW_REQUIRED row review_required_at. released_at is
 * permitted only for CANCELLED and FAILED
 * (withdrawals_release_matches_outcome), which is exactly the two
 * states that return the funds.
 *
 * Returned as a SQL fragment rather than a parameter because a
 * column name cannot be parameterised. It is derived from a
 * closed set of internal constants and never from a caller -
 * `to` has already been validated against the state machine by
 * the time this runs, so no request value reaches the string.
 */
function stampFor(to) {

    if (to === WITHDRAWAL_STATE.SUBMITTED) {
        return { columns: "submitted_at = NOW()," };
    }

    if (to === WITHDRAWAL_STATE.PAID) {
        return { columns: "paid_at = NOW()," };
    }

    if (to === WITHDRAWAL_STATE.FAILED) {
        return { columns: "failed_at = NOW(), released_at = NOW()," };
    }

    if (to === WITHDRAWAL_STATE.CANCELLED) {
        return { columns: "released_at = NOW()," };
    }

    if (to === WITHDRAWAL_STATE.REVIEW_REQUIRED) {
        return { columns: "review_required_at = NOW()," };
    }

    // SUBMITTING stamps last_attempt_at and increments the claim
    // counter. 012 section 4 refuses a submitting_at on purpose:
    // SUBMITTING is a claim, not an outcome, and a second column
    // would record the same instant under a different name and
    // disagree with it on a retry.
    if (to === WITHDRAWAL_STATE.SUBMITTING) {
        return {
            columns:
                "last_attempt_at = NOW(), " +
                "attempt_count = attempt_count + 1,"
        };
    }

    return { columns: "" };

}

export default transitionWithdrawal;
