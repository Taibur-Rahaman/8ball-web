// ============================================================
// SUPPORT ROUTES - report a problem (Step 213, 2026-12-20)
// ============================================================
//
//   POST /api/support/report-problem   { category, message, matchId? }
//   GET  /api/support/my-reports
//
// Signed-in players only; the subject is always the verified
// token's, never a body or query value, so a report is filed
// as - and read back by - its author and nobody else.
//
// The create answer confirms receipt only ({ id, category,
// status, createdAt }): the message is not echoed and no user
// id is returned. Filing moves no money and reverses nothing;
// a payment-category report is a message to staff, not a
// refund path (see SupportService).

import express from "express";
import pool from "../config/database.js";
import authenticate from "../middleware/authenticate.js";
import SupportService from "../services/SupportService.js";

/** HTTP status for each refusal a player can cause. */
const STATUS = Object.freeze({
    INVALID_CATEGORY: 400,
    INVALID_MESSAGE: 400,
    INVALID_MATCH_ID: 400,
    RATE_LIMITED: 429
});

/**
 * @param {object} [options]
 * @param {{ query: Function }} [options.db]
 */
export function createSupportRouter({ db = pool } = {}) {

    const router = express.Router();

    router.use(authenticate);

    router.post("/report-problem", async (req, res) => {

        res.set("Cache-Control", "no-store");

        try {

            const result = await SupportService.reportProblem(
                db, req.userId, req.body);

            if (!result.ok) {
                return res.status(STATUS[result.error] || 400).json({
                    success: false,
                    error: result.error,
                    ...(result.message
                        ? { message: result.message }
                        : {})
                });
            }

            return res.status(201).json({
                success: true,
                report: result.report
            });

        } catch (error) {

            console.error(
                "[support] report failed: " +
                (error && error.message));

            return res.status(500).json({
                success: false,
                error: "REPORT_UNAVAILABLE",
                message: "Your report could not be sent just " +
                    "now. Please try again in a moment."
            });

        }

    });

    router.get("/my-reports", async (req, res) => {

        res.set("Cache-Control", "no-store");

        try {

            const reports = await SupportService.myReports(
                db, req.userId);

            return res.json({ success: true, reports });

        } catch (error) {

            console.error(
                "[support] my-reports failed: " +
                (error && error.message));

            return res.status(500).json({
                success: false,
                error: "REPORTS_UNAVAILABLE"
            });

        }

    });

    return router;

}

export default createSupportRouter;
