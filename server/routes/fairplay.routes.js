// ============================================================
// FAIR PLAY ROUTES - a player reports a match
// ============================================================
//
//   POST /api/fairplay/matches/:matchId/report   { reason, note? }
//
// Signed-in players only, and only for a match they were seated
// in (FairPlayService.report checks the seats and derives who is
// reported). The answer never says who was reported or whether
// anything will happen - only that the report was received.
//
// Nothing here reads or moves money. Staff read reports through
// the admin router, which has its own authority check.

import express from "express";
import pool from "../config/database.js";
import authenticate from "../middleware/authenticate.js";
import FairPlayService, { createReportLimiter }
    from "../services/FairPlayService.js";

/** HTTP status for each refusal a player can cause. */
const STATUS = Object.freeze({
    UNAUTHENTICATED: 401,
    INVALID_MATCH: 400,
    INVALID_REASON: 400,
    INVALID_NOTE: 400,
    NOTE_TOO_LONG: 400,
    MATCH_NOT_FOUND: 404,
    NOT_PLAYED: 409,
    TOO_MANY: 429
});

/**
 * @param {object} [options]
 * @param {{ query: Function }} [options.db]
 * @param {() => number} [options.now]
 */
export function createFairPlayRouter({ db = pool, now = () => Date.now() } = {}) {

    const router = express.Router();

    router.use(authenticate);

    // One account cannot flood the review list (createReportLimiter).
    const allowed = createReportLimiter({ now });

    router.post("/matches/:matchId/report", async (req, res) => {

        res.set("Cache-Control", "no-store");

        try {

            if (!allowed(req.userId)) {
                return res.status(STATUS.TOO_MANY).json({
                    success: false,
                    error: "TOO_MANY"
                });
            }

            const result = await FairPlayService.report(
                db, req.userId, req.params.matchId, req.body);

            if (result.ok) {
                return res.json({
                    success: true,
                    reported: true,
                    already: result.already === true
                });
            }

            return res.status(STATUS[result.error] || 400).json({
                success: false,
                error: result.error
            });

        } catch (error) {

            console.error(
                "[fairplay] report failed: " + (error && error.message));

            return res.status(503).json({
                success: false,
                error: "UNAVAILABLE"
            });

        }

    });

    return router;

}

export default createFairPlayRouter;
