// ============================================================
// SUPPORT ROUTES - report a problem (Step 213, 2026-12-20)
// ============================================================
//
//   POST /api/support/report-problem   { category, message, matchId? }
//   GET  /api/support/my-reports
//   POST /api/support/delete-account-request  { confirm: true, reason? }
//   POST /api/support/self-exclusion-request  { confirm: true, days }
//
// Step 409 (launch lane 5): the two request routes file a
// staff-visible problem report (category "account", prefixed
// message) and confirm RECEIPT ONLY. Neither deletes an
// account nor excludes anyone by itself - deletionPerformed /
// exclusionApplied are false in the answer, and the screens
// say staff must action the request. No fake deletion, no
// fake break.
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
import { isSelfExclusionDays } from "../config/legal.js";import AdminOpsService from "../services/AdminOpsService.js";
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

    // Public launch announcements (Step414): active + in-window
    // only, admin-written. No user data.
    router.get("/announcements", async (req, res) => {
        try {
            const announcements = await AdminOpsService
                .listAnnouncements(db, { activeOnly: true });
            res.json({ success: true, announcements:
                announcements.map(({ id, title, body, severity, endsAt }) =>
                    ({ id, title, body, severity, endsAt })) });
        } catch {
            res.status(500).json({ success: false, error: "ANNOUNCEMENTS_FAILED" });
        }
    });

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


    // Shared receipt-only request filing (Step 409). The
    // prefix is what staff triage on; the player's optional
    // words ride after it, inside the 1000-char report bound.
    async function fileRequest(req, res, prefix, extra) {
        res.set("Cache-Control", "no-store");
        const body = req.body && typeof req.body === "object"
            ? req.body : {};
        if (body.confirm !== true) {
            return res.status(400).json({
                success: false, error: "CONFIRMATION_REQUIRED",
                message: "Confirm the request to send it."
            });
        }
        const words = typeof body.reason === "string"
            ? body.reason.trim().slice(0, 800) : "";
        const message = prefix + (words ? `\n${words}` : "");
        try {
            const result = await SupportService.reportProblem(
                db, req.userId, { category: "account", message });
            if (!result.ok) {
                return res.status(STATUS[result.error] || 400).json({
                    success: false, error: result.error,
                    ...(result.message
                        ? { message: result.message } : {})
                });
            }
            return res.status(201).json({
                success: true, request: result.report, ...extra
            });
        } catch (error) {
            console.error(
                "[support] request failed: " +
                (error && error.message));
            return res.status(500).json({
                success: false, error: "REPORT_UNAVAILABLE",
                message: "Your request could not be sent just " +
                    "now. Please try again in a moment."
            });
        }
    }

    router.post("/delete-account-request", (req, res) =>
        fileRequest(req, res,
            "[DELETE ACCOUNT REQUEST] Please delete my " +
            "account and its data.",
            { deletionPerformed: false }));

    router.post("/self-exclusion-request", (req, res) => {
        const days = req.body && req.body.days;
        if (!isSelfExclusionDays(days)) {
            return res.status(400).json({
                success: false, error: "INVALID_DURATION",
                message: "Choose how long the break should be."
            });
        }
        return fileRequest(req, res,
            `[SELF-EXCLUSION REQUEST] Please exclude me ` +
            `from paid play for ${days} day(s).`,
            { exclusionApplied: false, days });
    });

    return router;

}

export default createSupportRouter;
