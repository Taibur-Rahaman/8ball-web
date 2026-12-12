import express from "express";
import pool from "../config/database.js";
import authenticate from "../middleware/authenticate.js";
import { requirePlatformAdmin, isPlatformAdmin } from "../auth/PlatformAdminAuthority.js";
import {
    takeWithdrawal,
    markWithdrawalPaid,
    markWithdrawalFailed,
    REVIEW_ERROR,
    REVIEW_PROVIDERS
} from "../payments/WithdrawalReviewService.js";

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

    return router;
}

export default createAdminWithdrawalsRouter;
