// ============================================================
// PAYOUT EXECUTION - Step 406 (launch lane 2)
// ============================================================
//
// The submit path that did not exist: carries one RESERVED
// withdrawal (funds already locked available -> locked by
// reserveWithdrawal, escrow-safe: only available balance can
// be reserved, match escrows are never touched) to the
// NOWPayments payout provider and records the outcome.
//
//   RESERVED --claim--> SUBMITTING --submit--> SUBMITTED
//                                          \-> FAILED (release)
//                                          \-> REVIEW_REQUIRED
//                                              (UNKNOWN: locked)
//
// ---- RULES ----
// * OFF by default: with the payout flag unset this returns
//   PAYOUT_DISABLED and touches nothing.
// * Instant lane: amount <= threshold needs no approver.
//   Above it, an admin approver who is NOT the requester is
//   required (policy.js authorizePayout, self-approval ban).
//   Without approval the withdrawal stays RESERVED - funds
//   locked, nothing sent, admin approve endpoint executes.
// * Min/max are re-checked here even though the reserve
//   route checks them: policy may have changed between
//   reserve and submit, and this is the last gate before a
//   socket.
// * The SUBMITTING claim commits BEFORE the provider call
//   (migration 012): a crash mid-send is distinguishable
//   from a crash before it, and recovery asks status()
//   instead of ever resubmitting.
// * Ambiguity is UNKNOWN -> REVIEW_REQUIRED, funds stay
//   locked, NEVER PAID and never auto-released. Acceptance
//   is SUBMITTED, never PAID: settlement to PAID happens
//   only in the recovery worker on FINISHED + tx hash, or
//   by an operator with evidence.
// * Idempotent by state: executing a withdrawal that is not
//   RESERVED never resubmits; it reports the current state.
// * 2FA: when NOWPAYMENTS_PAYOUT_2FA_REQUIRED=true the
//   accepted batch still needs an operator-supplied verify
//   code (admin endpoint). The code is never stored/logged.
//
// Bonus-balance interface (step411 lane): this service only
// ever sees a withdrawal row reserved from available_balance.
// Withdrawable-vs-bonus segregation belongs to the reserve
// path; nothing here may debit a bonus account.

import pool from "../config/database.js";
import {
    describeMoneyFees,
    effectivePayoutNetworks,
    payout2faRequired,
    payoutRailEnabled
} from "../config/moneyRails.js";
import { SUPPORTED_PAYOUT_NETWORKS }
    from "./PayoutProviderContract.js";
import { resolveProvider } from "./payoutProvider.js";
import {
    authorizePayout,
    evaluatePayoutPolicy,
    PAYOUT_POLICY_DECISION
} from "../providers/nowpayments-payout/policy.js";
import { WITHDRAWAL_STATE }
    from "./WithdrawalStateMachine.js";

export const PAYOUT_EXECUTION_ERROR = Object.freeze({
    DISABLED: "PAYOUT_DISABLED",
    NOT_FOUND: "WITHDRAWAL_NOT_FOUND",
    DESTINATION_REQUIRED: "DESTINATION_REQUIRED",
    NETWORK_UNSUPPORTED: "PAYOUT_NETWORK_UNSUPPORTED",
    PROVIDER_NOT_READY: "PAYOUT_PROVIDER_NOT_READY",
    BATCH_NOT_FOUND: "PAYOUT_BATCH_NOT_FOUND"
});

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function loadWithdrawal(db, withdrawalId) {
    const result = await db.query(
        `SELECT w.id, w.user_id, w.amount, w.currency, w.status,
                w.destination_id, w.provider,
                w.provider_reference, w.provider_batch_id,
                d.network AS destination_network
           FROM withdrawals w
           LEFT JOIN withdrawal_destinations d
             ON d.id = w.destination_id
          WHERE w.id = $1`,
        [withdrawalId]);
    return result.rows[0] ?? null;
}

/**
 * Execute one reserved withdrawal through the payout rail.
 * approver facts must be server-side (verified admin token),
 * never request-body values.
 */
export async function executeWithdrawal({
    withdrawalId,
    approverId = null,
    approverIsAdmin = false,
    env = process.env,
    db = pool,
    provider = null,
    transition = null
} = {}) {

    if (!UUID_SHAPE.test(String(withdrawalId))) {
        return {
            success: false,
            reason: PAYOUT_EXECUTION_ERROR.NOT_FOUND
        };
    }

    const row = await loadWithdrawal(db, withdrawalId);
    if (!row) {
        return {
            success: false,
            reason: PAYOUT_EXECUTION_ERROR.NOT_FOUND
        };
    }

    const fees = describeMoneyFees(env).payout;
    const amountUnits = Number(row.amount);
    const evaluation = evaluatePayoutPolicy(amountUnits, env);

    if (!payoutRailEnabled(env) && !provider) {
        return {
            success: false,
            reason: PAYOUT_EXECUTION_ERROR.DISABLED,
            status: row.status,
            decision: evaluation.decision,
            fees
        };
    }

    // Idempotent by state: only RESERVED may submit.
    if (row.status !== WITHDRAWAL_STATE.RESERVED) {
        return {
            success: true,
            moved: false,
            status: row.status,
            decision: evaluation.decision,
            providerReference: row.provider_reference ?? null,
            fees
        };
    }

    const authorization = authorizePayout({
        amountUnits,
        requesterId: row.user_id,
        approverId,
        approverIsAdmin: approverIsAdmin === true,
        env
    });
    if (!authorization.authorized) {
        // Funds stay locked in RESERVED. Above-threshold
        // waits for the admin approve endpoint; a policy
        // rejection waits for an operator. Nothing is sent
        // and nothing is released on a policy answer.
        return {
            success: false,
            reason: authorization.reason,
            status: row.status,
            decision: authorization.decision,
            fees
        };
    }

    if (!row.destination_id || !row.destination_network) {
        return {
            success: false,
            reason: PAYOUT_EXECUTION_ERROR.DESTINATION_REQUIRED,
            status: row.status,
            decision: authorization.decision,
            fees
        };
    }

    const networks = effectivePayoutNetworks(
        env, SUPPORTED_PAYOUT_NETWORKS);
    const network =
        String(row.destination_network).trim().toUpperCase();
    if (!networks.includes(network)) {
        return {
            success: false,
            reason: PAYOUT_EXECUTION_ERROR.NETWORK_UNSUPPORTED,
            status: row.status,
            decision: authorization.decision,
            fees
        };
    }

    const rail = provider ?? resolveProvider(env, { db });
    if (!rail || rail.implemented !== true) {
        return {
            success: false,
            reason: PAYOUT_EXECUTION_ERROR.PROVIDER_NOT_READY,
            status: row.status,
            decision: authorization.decision,
            fees
        };
    }

    const move = transition ??
        (await import(
            "../wallet/WithdrawalSettlementService.js"
        )).transitionWithdrawal;

    // Claim first, commit, then call the provider.
    const claimed = await move({
        withdrawalId,
        to: WITHDRAWAL_STATE.SUBMITTING,
        db
    });
    if (!claimed.success || claimed.moved === false) {
        const current = await loadWithdrawal(db, withdrawalId);
        return {
            success: claimed.success === true,
            moved: false,
            reason: claimed.reason ?? null,
            status: current?.status ?? row.status,
            decision: authorization.decision,
            fees
        };
    }

    await db.query(
        `UPDATE withdrawals
            SET provider = COALESCE(provider, 'NOWPAYMENTS'),
                attempt_count = attempt_count + 1,
                last_attempt_at = NOW(),
                updated_at = NOW()
          WHERE id = $1`,
        [withdrawalId]).catch(() => {});

    let submission;
    try {
        submission = await rail.submit({
            operationId: row.id,
            userId: row.user_id,
            amount: amountUnits,
            currency: "USDT",
            destinationId: row.destination_id,
            network,
            asset: "USDT"
        }, {
            approverId,
            approverIsAdmin: approverIsAdmin === true
        });
    } catch (error) {
        // Every deterministic gate was pre-checked above, so
        // a throw here is not proof nothing was sent.
        // UNKNOWN discipline: review, funds locked.
        console.error(
            "[payouts] submit threw; REVIEW_REQUIRED:",
            error.code ?? error.message);
        const reviewed = await move({
            withdrawalId,
            to: WITHDRAWAL_STATE.REVIEW_REQUIRED,
            db
        });
        return {
            success: false,
            reason: "PAYOUT_SUBMIT_UNKNOWN",
            status: reviewed.withdrawal?.status ??
                WITHDRAWAL_STATE.REVIEW_REQUIRED,
            decision: authorization.decision,
            fees
        };
    }

    if (submission.outcome === "SUBMITTED") {
        // Stamp the provider identity BEFORE the state move
        // so a crash between them still leaves a reference
        // reconciliation can ask status() about.
        await db.query(
            `UPDATE withdrawals
                SET provider = COALESCE(provider, $2),
                    provider_reference =
                        COALESCE(provider_reference, $3),
                    provider_batch_id =
                        COALESCE(provider_batch_id, $4),
                    updated_at = NOW()
              WHERE id = $1`,
            [
                withdrawalId,
                submission.provider ?? "NOWPAYMENTS",
                submission.providerReference,
                submission.providerBatchId ?? null
            ]).catch(() => {});
        const submitted = await move({
            withdrawalId,
            to: WITHDRAWAL_STATE.SUBMITTED,
            db
        });
        return {
            success: submitted.success === true,
            moved: submitted.moved !== false,
            status: submitted.withdrawal?.status ??
                WITHDRAWAL_STATE.SUBMITTED,
            outcome: "SUBMITTED",
            decision: authorization.decision,
            providerReference: submission.providerReference,
            providerBatchId:
                submission.providerBatchId ?? null,
            awaitingVerification: payout2faRequired(env),
            fees
        };
    }

    if (submission.outcome === "FAILED") {
        // Deterministic provider refusal: nothing was sent,
        // locked funds return to available via settlement.
        const failed = await move({
            withdrawalId,
            to: WITHDRAWAL_STATE.FAILED,
            db
        });
        return {
            success: failed.success === true,
            moved: failed.moved !== false,
            status: failed.withdrawal?.status ??
                WITHDRAWAL_STATE.FAILED,
            outcome: "FAILED",
            decision: authorization.decision,
            fees
        };
    }

    // UNKNOWN or anything unrecognised: never PAID, never
    // released. A human (or status() via recovery, once a
    // reference exists) resolves it.
    const reviewed = await move({
        withdrawalId,
        to: WITHDRAWAL_STATE.REVIEW_REQUIRED,
        db
    });
    return {
        success: false,
        reason: "PAYOUT_SUBMIT_UNKNOWN",
        status: reviewed.withdrawal?.status ??
            WITHDRAWAL_STATE.REVIEW_REQUIRED,
        outcome: "UNKNOWN",
        decision: authorization.decision,
        fees
    };

}

/**
 * Operator 2FA verify for an accepted batch. The code is
 * passed straight to the provider and never stored, logged
 * or returned. Settlement to PAID still requires the
 * recovery worker to observe FINISHED + tx hash.
 */
export async function verifyWithdrawalPayout({
    withdrawalId,
    verificationCode,
    env = process.env,
    db = pool,
    provider = null
} = {}) {

    if (!payoutRailEnabled(env) && !provider) {
        return {
            success: false,
            reason: PAYOUT_EXECUTION_ERROR.DISABLED
        };
    }
    if (!UUID_SHAPE.test(String(withdrawalId))) {
        return {
            success: false,
            reason: PAYOUT_EXECUTION_ERROR.NOT_FOUND
        };
    }
    const row = await loadWithdrawal(db, withdrawalId);
    if (!row) {
        return {
            success: false,
            reason: PAYOUT_EXECUTION_ERROR.NOT_FOUND
        };
    }
    if (!row.provider_batch_id) {
        return {
            success: false,
            reason: PAYOUT_EXECUTION_ERROR.BATCH_NOT_FOUND,
            status: row.status
        };
    }
    const rail = provider ?? resolveProvider(env, { db });
    if (!rail || typeof rail.verifyBatch !== "function") {
        return {
            success: false,
            reason: PAYOUT_EXECUTION_ERROR.PROVIDER_NOT_READY,
            status: row.status
        };
    }
    const result = await rail.verifyBatch(
        row.provider_batch_id, verificationCode);
    return {
        success: result.verified === true,
        verified: result.verified === true,
        outcome: result.outcome,
        status: row.status
    };

}

export { PAYOUT_POLICY_DECISION };
export default executeWithdrawal;
