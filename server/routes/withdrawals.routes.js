import express from "express";

import authenticate from "../middleware/authenticate.js";
import {
    reserveWithdrawal,
    WITHDRAWAL_ERROR
} from "../payments/WithdrawalService.js";
import {
    cancelWithdrawalForOwner
} from "../wallet/WithdrawalCancellationAdapter.js";
import { describeWithdrawalPosture } from "../config/payments.js";

import {
    requireRealMoneyEligibility
} from "../compliance/EligibilityService.js";

import { MONEY_ACTION } from "../compliance/ComplianceModel.js";
import {
    describeMoneyFees,
    payoutRailEnabled,
    sandboxComplianceBypass
} from "../config/moneyRails.js";
import {
    evaluatePayoutPolicy,
    PAYOUT_POLICY_DECISION
} from "../providers/nowpayments-payout/policy.js";
import { executeWithdrawal }
    from "../payments/PayoutExecutionService.js";

const router = express.Router();

// ============================================================
// CREATION GATE - CP179
// ============================================================
//
// CP178 finding WD-1: this route was mounted and live while no
// subsystem existed that could ever complete a reservation. A
// player could ask to withdraw, be told it worked, and wait
// forever. The funds were recoverable - they could cancel - but
// nothing here said so.
//
// This refuses CREATION while that remains true. The fact itself
// lives in config/payments.js; this is only the transport.
//
// ---- AFTER authenticate, NEVER BEFORE ----
// WithdrawalRouteTest Q1 pins authenticate as the FIRST
// middleware and Q12 proves Q1 would catch anything inserted
// ahead of it. That order is the contract: an unauthenticated
// caller must be refused as unauthenticated, and must not learn
// the state of this gate instead.
//
// ---- 503, NOT 404 ----
// config/payments.js:32-36 chose 404 for the unconfigured
// webhook, reasoning that an endpoint which cannot work should
// not advertise itself to a scanner. That reasoning does not
// transfer. This caller is authenticated, is the owner of the
// funds, and is asking a question about their own money. The
// honest answer is that the service exists and cannot serve them
// yet, and a 404 here would be the route lying to the one person
// entitled to know.
//
// ---- IT CANCELS NOTHING ----
// No refund, no release, no write of any kind. The request is
// refused before it begins, so there is nothing to undo, and a
// gate that moved money would be a money path wearing a guard's
// name. Existing reservations are untouched and the cancellation
// route below is deliberately NOT gated.
function requireSendCapability(req, res, next) {

    const posture = describeWithdrawalPosture();

    if (posture.creationAllowed) {
        return next();
    }

    return res.status(503).json({
        success: false,
        error: WITHDRAWAL_ERROR.WITHDRAWALS_UNAVAILABLE
    });

}

// ============================================================
// WITHDRAWALS - AUTHENTICATED, RESERVATION ONLY
// ============================================================
//
// The only way a user asks to withdraw. It reserves funds and
// records the request; it sends nothing.
//
// ---- IT MOVES NO MONEY OUT ----
// No provider, no destination, no payout. A reservation shifts
// available_balance into locked_balance on one wallet row and the
// sum is unchanged. Nothing here can make money leave the
// platform, because nothing in this repository can yet.
//
// ---- THE OWNER IS THE TOKEN, NEVER THE BODY ----
// reserveWithdrawal is called with req.userId, set by
// authenticate.js:21 from a verified bearer token, as a SEPARATE
// first argument. The body is passed second and reaches only the
// amount, currency and idempotency-key validators.
//
// There is no branch here that reads req.body.userId, .walletId,
// .email or .username, and no destination, address, provider or
// external identity is accepted - the withdrawals table has no
// column for any of them, and Phase 011 deliberately did not add
// one while no rail exists to validate it against.
//
// ---- MOUNTED AT STAGE 6B ----
// Phase 011 Stage 4 created this router and deliberately left it
// unwired, the same way PaymentCreditProcessor sat unwired
// between Phase 010 Stages 5 and 6. Stage 6B is the review that
// mounting deserved, and it had two preconditions, both now met:
//
//   1. Stage 6A taught LedgerReconciliation about RESERVED
//      withdrawals. Mounting before that would have made every
//      reserving user's wallet report a false LOCKED_MISMATCH.
//
//   2. Stage 6B gives the funds a way back. Until the
//      cancellation route below existed, reserveWithdrawal could
//      lock a user's money with nothing - not even the user -
//      able to unlock it, because releaseWithdrawal had no
//      caller anywhere in the repository.

/**
 * Status codes, mirroring tournament.routes.js and
 * paymentIntents.routes.js:
 *
 *   201 reserved for the first time
 *   200 already reserved under this key - idempotent success,
 *       NOT an error, so a client retrying a timed-out request is
 *       not told it did something wrong
 *   400 the amount, currency or key is unusable
 *   402 the wallet cannot cover it
 *   409 too many reservations are already open
 *   404 no wallet for this user
 *   500 anything else, with the detail kept server-side
 */

router.post("/withdrawals", authenticate, requireSendCapability,
    async (req, res) => {

    try {

        // ---- CP222: THE COMPLIANCE BOUNDARY ----
        //
        // Before anything else this handler does, and before any
        // row is written. The user id comes from the authenticated
        // session; nothing about compliance is read from the
        // request.
        //
        // 503, like the capability gate beside it: no approved
        // compliance policy exists, so the platform cannot decide
        // that ANY account is eligible. That is a fact about the
        // product, not about this caller.
        //
        // `reasons` carries client-safe codes only - no screening
        // result, no provider, no reviewer, no PII.
        // Step 406: triple-gated sandbox bypass (fake USDT,
        // sandbox mode only). Live mode can never take it.
        const sandboxBypass =
            sandboxComplianceBypass(process.env, "payout");
        const eligibility = sandboxBypass
            ? { allowed: true, reasons: [] }
            : await requireRealMoneyEligibility(
                req.userId, MONEY_ACTION.WITHDRAWAL_CREATE);

        if (!eligibility.allowed) {

            return res.status(503).json({
                success: false,
                error: "COMPLIANCE_NOT_AVAILABLE",
                reasons: eligibility.reasons
            });

        }

        // Step 406: when the payout rail is enabled, min/max
        // policy is enforced BEFORE reserving, so a player is
        // never locked into a withdrawal the rail would
        // refuse. While OFF, behaviour is unchanged (manual
        // review rail, no policy figures invented).
        let policyDecision = null;
        if (payoutRailEnabled(process.env)) {
            const evaluation = evaluatePayoutPolicy(
                req.body?.amount, process.env);
            policyDecision = evaluation.decision;
            if (evaluation.decision ===
                PAYOUT_POLICY_DECISION.REJECTED) {
                return res.status(400).json({
                    success: false,
                    error: evaluation.reason,
                    minUnits: evaluation.minUnits,
                    maxUnits: evaluation.maxUnits,
                    fees: describeMoneyFees(
                        process.env).payout
                });
            }
        }

        // req.userId FIRST and separately. The body never gets a
        // vote on whose funds these are.
        const outcome = await reserveWithdrawal(
            req.userId, req.body);

        if (!outcome.success) {

            const status =
                outcome.reason ===
                    WITHDRAWAL_ERROR.INSUFFICIENT_FUNDS
                    ? 402
                    : outcome.reason ===
                        WITHDRAWAL_ERROR.TOO_MANY_ACTIVE_WITHDRAWALS
                        ? 409
                        : outcome.reason ===
                            WITHDRAWAL_ERROR.WALLET_NOT_FOUND
                            ? 404
                            : outcome.reason ===
                                WITHDRAWAL_ERROR
                                    .PARTNER_ACCOUNT_NOT_WITHDRAWABLE
                                ? 403
                                : 400;

            return res.status(status).json({
                success: false,
                error: outcome.reason
            });

        }

        // Step 406: instant lane. At/below the threshold
        // with the rail enabled, execution is attempted
        // immediately (no approver). Above it, the
        // withdrawal stays RESERVED for the admin
        // approve-payout endpoint. A duplicate reserve never
        // re-executes. Execution failure never un-reserves:
        // the response names the resulting status honestly.
        let payout = null;
        if (!outcome.duplicate &&
            payoutRailEnabled(process.env) &&
            policyDecision ===
                PAYOUT_POLICY_DECISION.INSTANT) {
            try {
                const executed = await executeWithdrawal({
                    withdrawalId: outcome.withdrawal.id
                });
                payout = {
                    status: executed.status ??
                        outcome.withdrawal.status,
                    outcome: executed.outcome ?? null,
                    awaitingVerification:
                        executed.awaitingVerification ===
                            true
                };
                outcome.withdrawal.status = payout.status;
            } catch (error) {
                console.error(
                    "[payments] instant payout failed:",
                    error.message);
                payout = {
                    status: outcome.withdrawal.status,
                    outcome: "UNKNOWN",
                    awaitingVerification: false
                };
            }
        }

        const body = {
            success: true,
            duplicate: outcome.duplicate === true,
            withdrawalId: outcome.withdrawal.id,
            amount: String(outcome.withdrawal.amount),
            currency: outcome.withdrawal.currency,
            status: outcome.withdrawal.status,
            reservedAt: outcome.withdrawal.reserved_at,
            // Honest figures only: policy decision + fee
            // descriptor (no invented percentage).
            ...(policyDecision
                ? { payoutDecision: policyDecision }
                : {}),
            ...(payout ? { payout } : {}),
            fees: describeMoneyFees(process.env).payout,
            ...(sandboxBypass
                ? { sandboxComplianceBypass: true }
                : {})
        };

        // A repeat under the same key is success, not conflict.
        // The reservation it names already exists and holds the
        // same funds; answering 409 would invite a client to keep
        // retrying something that already worked.
        return res
            .status(outcome.duplicate ? 200 : 201)
            .json(body);

    } catch (error) {

        // The PostgreSQL detail stays server-side: a client that
        // could read it would learn the schema. The log carries
        // the failure and nothing about the request - no amount,
        // no key, no user id.
        console.error(
            "[payments] withdrawal reservation failed:",
            error.message);

        return res.status(500).json({
            success: false, error: "WITHDRAWAL_FAILED"
        });

    }

});


// ============================================================
// OWNER CANCELLATION - THE WAY BACK
// ============================================================
//
// The only way a user releases their own reservation. It calls
// releaseWithdrawal and does nothing else: no SQL, no balance
// arithmetic, no second implementation of a money movement that
// already exists and is verified.
//
// ---- WHY POST AND NOT DELETE ----
// This repository declares thirty-nine routes across nine files
// using GET, POST and PATCH. There is no router.delete anywhere
// in server/, and tournament.routes.js:23 names POST /:id/cancel
// as the cancellation shape. Choosing DELETE would have been
// inventing an API convention for one endpoint.
//
// It is also the more honest verb. Nothing is deleted: the
// withdrawal row survives as CANCELLED with released_at stamped,
// which is the audit trail for money that moved back.
//
// ---- WHY OWNER-ONLY, WITH NO ADMIN ROLE ----
// tournament.routes.js:15-33 refuses to expose its lifecycle
// operations precisely because "there is no admin role in this
// codebase, and inventing one - a hardcoded user id, an env var,
// a magic header - would be a fake authorization system guarding
// real payouts". That reasoning applies here unchanged, and
// owner cancellation sidesteps it entirely: the caller can only
// ever act on their own row, so no role is required.
//
// ---- A REPEATED CANCEL IS 409, DELIBERATELY ----
// MatchmakingService.cancelWaitingMatch treats a retried cancel
// as a successful no-op. This does not, because
// releaseWithdrawal already defines CANCELLED as
// WITHDRAWAL_NOT_RESERVED and Stage 5 verified that refusal. The
// two are not reconciled here: changing either would be a
// product decision about money, made silently inside a route.

router.post(
    "/withdrawals/:id/cancel",
    authenticate,
    async (req, res) => {

        try {

            // req.userId FIRST and separately, exactly as the
            // reservation above. The id comes from the PATH, not
            // the body, and the body is never read at all - so
            // there is no field a caller could add to cancel
            // someone else's withdrawal.
            //
            // The service compares this id against the locked
            // row's user_id and derives the wallet from THE ROW.
            // A caller passing a stranger's withdrawal id is
            // refused before any balance is read.
            // ---- CP180.5c: THE CANONICAL PATH ----
            //
            // Was releaseWithdrawal, the legacy implementation
            // that carried its own copy of the locked -> available
            // arithmetic. This now goes through the adapter, which
            // delegates to transitionWithdrawal and from there to
            // WalletService.releaseLockedWithdrawal - the single
            // authoritative implementation.
            //
            // The CONTRACT is unchanged, and that is the whole
            // point of the three checkpoints it took to get here:
            // the adapter returns the same reason strings the
            // status ladder below already keys on, so nothing
            // about the response moved.
            //
            // ---- THE ONE THAT WOULD HAVE FAILED SILENTLY ----
            // transitionWithdrawal reports a repeated cancellation
            // as { success: true, moved: false }. Passed straight
            // to the `if (!outcome.success)` below, that would
            // answer 200 with the ORIGINAL released_at - a
            // cancellation that never happened, reported as one.
            // The adapter requires BOTH halves before it calls
            // anything a success, which is why the call goes
            // through it rather than to transitionWithdrawal here.
            //
            // No db is passed, exactly as before: the adapter
            // defaults to the same pool releaseWithdrawal used.
            const outcome = await cancelWithdrawalForOwner({
                withdrawalId: req.params.id,
                ownerId: req.userId
            });

            if (!outcome.success) {

                const status =
                    outcome.reason ===
                        WITHDRAWAL_ERROR.NOT_WITHDRAWAL_OWNER
                        ? 403
                        : outcome.reason ===
                            WITHDRAWAL_ERROR.WITHDRAWAL_NOT_FOUND
                            ? 404
                            : outcome.reason ===
                                WITHDRAWAL_ERROR.WALLET_NOT_FOUND
                                ? 404
                                : outcome.reason ===
                                    WITHDRAWAL_ERROR.WITHDRAWAL_NOT_RESERVED
                                    ? 409
                                    : outcome.reason ===
                                        WITHDRAWAL_ERROR.INSUFFICIENT_LOCKED_FUNDS
                                        ? 409
                                        : 400;

                return res.status(status).json({
                    success: false,
                    error: outcome.reason
                });

            }

            return res.status(200).json({
                success: true,
                withdrawalId: outcome.withdrawal.id,
                amount: String(outcome.withdrawal.amount),
                currency: outcome.withdrawal.currency,
                status: outcome.withdrawal.status,
                reservedAt: outcome.withdrawal.reserved_at,
                releasedAt: outcome.withdrawal.released_at
            });

        } catch (error) {

            // Same discipline as the reservation handler: the
            // PostgreSQL detail stays server-side, and the log
            // carries the failure and nothing about the request -
            // no id, no amount, no user.
            console.error(
                "[payments] withdrawal cancellation failed:",
                error.message);

            return res.status(500).json({
                success: false, error: "WITHDRAWAL_CANCEL_FAILED"
            });

        }

    }
);


export default router;
