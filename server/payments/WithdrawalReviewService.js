import pool from "../config/database.js";
import {
    transitionWithdrawal,
    SETTLEMENT_ERROR
} from "../wallet/WithdrawalSettlementService.js";
import {
    WITHDRAWAL_STATE,
    TRANSITION_ACTOR
} from "./WithdrawalStateMachine.js";

/**
 * Operator-side withdrawal review.
 *
 * ---- WHAT THIS IS ----
 * The human half of the payout lifecycle. A withdrawal sits in
 * RESERVED (funds locked) until something carries it to a terminal
 * state. With no automated payout provider, an operator does:
 *
 *   take   RESERVED -> SUBMITTING -> REVIEW_REQUIRED
 *          "I am handling this one." Funds stay locked.
 *   paid   REVIEW_REQUIRED -> PAID   (needs provider + tx id)
 *          Locked funds leave the wallet; the ledger row carries
 *          the tx id as its external identity (unique).
 *   failed REVIEW_REQUIRED -> FAILED (needs a reason)
 *          Locked funds return to available.
 *
 * paid / failed from RESERVED take the withdrawal first, so a
 * single operator action works.
 *
 * ---- WHAT THIS IS NOT ----
 * It moves no money itself. Every balance change happens inside
 * transitionWithdrawal, under the withdrawal row lock, through
 * WalletService.settlePaidWithdrawal / releaseLockedWithdrawal.
 * The amount and owner come from the locked row, never from the
 * operator.
 */

export const REVIEW_ERROR = Object.freeze({
    INVALID_WITHDRAWAL_ID: "INVALID_WITHDRAWAL_ID",
    DESTINATION_REQUIRED: "DESTINATION_REQUIRED",
    OPERATOR_REQUIRED: "OPERATOR_REQUIRED",
    TX_ID_REQUIRED: "PROVIDER_TX_ID_REQUIRED",
    REASON_REQUIRED: "FAILURE_REASON_REQUIRED",
    NOT_REVIEWABLE: "WITHDRAWAL_NOT_REVIEWABLE"
});

/** Rails an operator may name as the sender. */
export const REVIEW_PROVIDERS = Object.freeze(["NOWPAYMENTS", "MANUAL"]);

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const text = (v, max) => {
    if (typeof v !== "string") return null;
    const t = v.trim();
    return t === "" || t.length > max ? null : t;
};

async function currentStatus(db, withdrawalId) {
    const { rows } = await db.query(
        `SELECT status FROM withdrawals WHERE id = $1`, [withdrawalId]);
    return rows[0]?.status ?? null;
}

async function hasDestination(db, withdrawalId) {
    const { rows } = await db.query(
        `SELECT destination_id FROM withdrawals WHERE id = $1`, [withdrawalId]);
    return Boolean(rows[0]?.destination_id);
}

async function stampReview(db, withdrawalId, operatorId, note) {
    await db.query(
        `UPDATE withdrawals
            SET reviewed_by = $2, reviewed_at = NOW(),
                review_note = COALESCE($3, review_note),
                failure_reason = CASE WHEN status = 'FAILED'
                                      THEN COALESCE($3, failure_reason)
                                      ELSE failure_reason END,
                updated_at = NOW()
          WHERE id = $1`,
        [withdrawalId, operatorId, note]);
}

/** RESERVED -> SUBMITTING -> REVIEW_REQUIRED. Idempotent. */
export async function takeWithdrawal({ withdrawalId, operatorId, db = pool, transition = transitionWithdrawal }) {
    if (!UUID_SHAPE.test(String(withdrawalId))) {
        return { success: false, reason: REVIEW_ERROR.INVALID_WITHDRAWAL_ID };
    }
    if (!UUID_SHAPE.test(String(operatorId))) {
        return { success: false, reason: REVIEW_ERROR.OPERATOR_REQUIRED };
    }
    const status = await currentStatus(db, withdrawalId);
    if (status === null) {
        return { success: false, reason: SETTLEMENT_ERROR.WITHDRAWAL_NOT_FOUND };
    }
    if (status === WITHDRAWAL_STATE.REVIEW_REQUIRED) {
        return { success: true, moved: false, status };
    }
    if (status === WITHDRAWAL_STATE.RESERVED) {
        const a = await transition({
            withdrawalId, to: WITHDRAWAL_STATE.SUBMITTING,
            actor: TRANSITION_ACTOR.WORKER, db });
        if (!a.success) return a;
    } else if (status !== WITHDRAWAL_STATE.SUBMITTING &&
               status !== WITHDRAWAL_STATE.SUBMITTED) {
        return { success: false, reason: REVIEW_ERROR.NOT_REVIEWABLE, status };
    }
    const b = await transition({
        withdrawalId, to: WITHDRAWAL_STATE.REVIEW_REQUIRED,
        actor: TRANSITION_ACTOR.WORKER, db });
    if (!b.success) return b;
    await stampReview(db, withdrawalId, operatorId, null);
    return { success: true, moved: true, status: WITHDRAWAL_STATE.REVIEW_REQUIRED, withdrawal: b.withdrawal };
}

/** REVIEW_REQUIRED -> PAID with the sender's evidence. */
export async function markWithdrawalPaid({
    withdrawalId, operatorId, provider = "MANUAL", providerTxId, note = null,
    db = pool, transition = transitionWithdrawal
}) {
    const txId = text(providerTxId, 255);
    if (txId === null) {
        return { success: false, reason: REVIEW_ERROR.TX_ID_REQUIRED };
    }
    const rail = REVIEW_PROVIDERS.includes(String(provider).toUpperCase())
        ? String(provider).toUpperCase() : "MANUAL";
    // A request with no registered destination has nowhere to be
    // sent; it can only be rejected (funds return to the player).
    if (UUID_SHAPE.test(String(withdrawalId)) &&
        !(await hasDestination(db, withdrawalId))) {
        return { success: false, reason: REVIEW_ERROR.DESTINATION_REQUIRED };
    }
    const taken = await takeWithdrawal({ withdrawalId, operatorId, db, transition });
    if (!taken.success) return taken;
    const paid = await transition({
        withdrawalId, to: WITHDRAWAL_STATE.PAID,
        actor: TRANSITION_ACTOR.OPERATOR,
        evidence: { provider: rail, providerTxId: txId, operatorId }, db });
    if (!paid.success) return paid;
    await stampReview(db, withdrawalId, operatorId, text(note, 500));
    return { success: true, moved: paid.moved !== false, status: WITHDRAWAL_STATE.PAID, withdrawal: paid.withdrawal };
}

/** REVIEW_REQUIRED -> FAILED; locked funds return to the player. */
export async function markWithdrawalFailed({
    withdrawalId, operatorId, reason, db = pool, transition = transitionWithdrawal
}) {
    const why = text(reason, 500);
    if (why === null) {
        return { success: false, reason: REVIEW_ERROR.REASON_REQUIRED };
    }
    const taken = await takeWithdrawal({ withdrawalId, operatorId, db, transition });
    if (!taken.success) return taken;
    const failed = await transition({
        withdrawalId, to: WITHDRAWAL_STATE.FAILED,
        actor: TRANSITION_ACTOR.OPERATOR,
        evidence: { operatorId }, db });
    if (!failed.success) return failed;
    await stampReview(db, withdrawalId, operatorId, why);
    return { success: true, moved: failed.moved !== false, status: WITHDRAWAL_STATE.FAILED, withdrawal: failed.withdrawal };
}

export default takeWithdrawal;
