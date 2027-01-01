import express from "express";
import pool from "../config/database.js";
import authenticate from "../middleware/authenticate.js";
import { userWriteLimiter } from "../middleware/rateLimit.js";
import { requirePlatformAdmin, isPlatformAdmin } from "../auth/PlatformAdminAuthority.js";
import { requireAdminTwoFactor } from "../services/AdminTwoFactorService.js";
import {
    takeWithdrawal,
    markWithdrawalPaid,
    markWithdrawalFailed,
    REVIEW_ERROR,
    REVIEW_PROVIDERS
} from "../payments/WithdrawalReviewService.js";
import {
    executeWithdrawal,
    verifyWithdrawalPayout
} from "../payments/PayoutExecutionService.js";
import { moneyRailsReport }
    from "../payments/MoneyRailsReconciliation.js";

/**
 * /api/admin/withdrawals/:id/{take,paid,failed}
 *
 * The ONE place in the admin surface that moves money, kept in its
 * own file so admin.routes.js stays read-mostly and its test can
 * say so. Every action is an operator transition of the withdrawal
 * state machine; the balance movement happens inside
 * transitionWithdrawal under the row lock. The operator supplies
 * evidence (tx id / reason) only - never an amount, never a wallet.
 */
export function createAdminWithdrawalsRouter({ db = pool } = {}) {

    const router = express.Router();
    router.use(authenticate, requirePlatformAdmin({
        check: (userId) => isPlatformAdmin(userId, { db })
    }));
    // Step407: money-moving admin actions, capped per admin
    // account (30/min) against a stolen-token script.
    router.use(userWriteLimiter({ max: 30, windowMs: 60_000 }));
    router.use(requireAdminTwoFactor({db}));

    const statusFor = (reason) => ({
        [REVIEW_ERROR.INVALID_WITHDRAWAL_ID]: 400,
        [REVIEW_ERROR.TX_ID_REQUIRED]: 400,
        [REVIEW_ERROR.REASON_REQUIRED]: 400,
        [REVIEW_ERROR.NOT_REVIEWABLE]: 409,
        [REVIEW_ERROR.DESTINATION_REQUIRED]: 409,
        WITHDRAWAL_NOT_FOUND: 404,
        WITHDRAWAL_ALREADY_TERMINAL: 409,
        ILLEGAL_WITHDRAWAL_TRANSITION: 409
    })[reason] || 409;

    function respond(res, outcome, verb) {
        if (!outcome.success) {
            return res.status(statusFor(outcome.reason)).json({
                success: false, error: outcome.reason, status: outcome.status ?? null });
        }
        return res.json({ success: true, moved: outcome.moved !== false,
            status: outcome.status, action: verb });
    }

    function run(verb, handler) {
        return async (req, res) => {
            try {
                const outcome = await handler(req);
                if (outcome.success) {
                    console.log(`[admin] ${req.userId} ${verb} withdrawal ${req.params.id} -> ${outcome.status}`);
                }
                return respond(res, outcome, verb);
            } catch (error) {
                console.error(`[admin] withdrawal ${verb} failed:`, error);
                return res.status(500).json({ success: false, error: "WITHDRAWAL_REVIEW_FAILED" });
            }
        };
    }

    router.post("/:id/take", run("take", (req) =>
        takeWithdrawal({ withdrawalId: req.params.id, operatorId: req.userId, db })));

    router.post("/:id/paid", run("paid", (req) =>
        markWithdrawalPaid({
            withdrawalId: req.params.id, operatorId: req.userId,
            provider: req.body?.provider, providerTxId: req.body?.providerTxId,
            note: req.body?.note, db })));

    router.post("/:id/failed", run("failed", (req) =>
        markWithdrawalFailed({
            withdrawalId: req.params.id, operatorId: req.userId,
            reason: req.body?.reason, db })));

    router.get("/providers", (req, res) => res.json({ success: true, providers: REVIEW_PROVIDERS }));

    // ---- Step 406: NOWPayments payout execution ----
    // approve-payout executes a RESERVED withdrawal through
    // the rail with this admin as approver. The instant
    // policy + self-approval ban run inside
    // executeWithdrawal (approver id from the verified
    // token, never the body); while the payout flag is OFF
    // it answers PAYOUT_DISABLED and sends nothing.
    router.post("/:id/approve-payout", async (req, res) => {
        try {
            const outcome = await executeWithdrawal({
                withdrawalId: req.params.id,
                approverId: req.userId,
                approverIsAdmin: true,
                db
            });
            if (!outcome.success) {
                const status =
                    outcome.reason === "WITHDRAWAL_NOT_FOUND"
                        ? 404
                        : outcome.reason ===
                            "PAYOUT_SELF_APPROVAL_FORBIDDEN"
                            ? 403
                            : 409;
                return res.status(status).json({
                    success: false,
                    error: outcome.reason,
                    status: outcome.status ?? null,
                    decision: outcome.decision ?? null
                });
            }
            console.log(
                `[admin] ${req.userId} approve-payout ` +
                `withdrawal ${req.params.id} -> ` +
                `${outcome.status}`);
            return res.json({
                success: true,
                status: outcome.status,
                outcome: outcome.outcome ?? null,
                decision: outcome.decision ?? null,
                providerReference:
                    outcome.providerReference ?? null,
                awaitingVerification:
                    outcome.awaitingVerification === true
            });
        } catch (error) {
            console.error(
                "[admin] approve-payout failed:",
                error.message);
            return res.status(500).json({
                success: false,
                error: "PAYOUT_EXECUTION_FAILED"
            });
        }
    });

    // Operator 2FA verify for an accepted batch. The code
    // goes straight to the provider; never stored/logged.
    router.post("/:id/verify-payout", async (req, res) => {
        try {
            const outcome = await verifyWithdrawalPayout({
                withdrawalId: req.params.id,
                verificationCode: req.body?.verificationCode,
                db
            });
            return res
                .status(outcome.success ? 200 : 409)
                .json({
                    success: outcome.success,
                    verified: outcome.verified === true,
                    outcome: outcome.outcome ?? null,
                    status: outcome.status ?? null,
                    ...(outcome.success
                        ? {}
                        : { error: outcome.reason })
                });
        } catch (error) {
            console.error(
                "[admin] verify-payout failed:",
                error.code ?? error.message);
            return res.status(500).json({
                success: false,
                error: "PAYOUT_VERIFY_FAILED"
            });
        }
    });

    // Read-only money-rails reconciliation report.
    router.get("/money-report", async (req, res) => {
        try {
            const report = await moneyRailsReport({ db });
            return res.json({ success: true, report });
        } catch (error) {
            console.error(
                "[admin] money-report failed:",
                error.message);
            return res.status(500).json({
                success: false,
                error: "MONEY_REPORT_FAILED"
            });
        }
    });

    return router;
}

export default createAdminWithdrawalsRouter;
