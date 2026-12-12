// ============================================================
// LEAGUE AND STREAK ROUTES
// ============================================================
//
//   GET  /api/league            this week's table, me, last week
//   GET  /api/league/streak     my streak, without counting today
//   POST /api/league/streak     count today (once a day; no body)
//
// Signed-in players only. Nothing is taken from the request except
// who is asking (the verified token): the day, the week, the points
// and the rewards are all the server's. Looks only - no route here
// reads or moves money.

import express from "express";
import pool from "../config/database.js";
import authenticate from "../middleware/authenticate.js";
import LeagueService from "../services/LeagueService.js";
import StreakService from "../services/StreakService.js";

/**
 * @param {object} [options]
 * @param {{ query: Function }} [options.db]
 * @param {() => number} [options.now]
 */
export function createLeagueRouter({ db = pool, now = () => Date.now() } = {}) {

    const router = express.Router();

    router.use(authenticate);

    const guarded = (handler) => async (req, res) => {

        res.set("Cache-Control", "no-store");

        try {

            const result = await handler(req);

            if (result && result.ok) {
                const { ok, ...rest } = result;
                return res.json({ success: ok, ...rest });
            }

            return res.status(result && result.error === "UNAUTHENTICATED" ? 401 : 400)
                .json({ success: false, error: (result && result.error) || "REQUEST_FAILED" });

        } catch (error) {

            console.error("[league] request failed: " + (error && error.message));

            return res.status(503).json({ success: false, error: "UNAVAILABLE" });

        }

    };

    router.get("/", guarded((req) =>
        LeagueService.overview(db, req.userId, { now: now() })));

    router.get("/streak", guarded((req) =>
        StreakService.get(db, req.userId, { now: now() })));

    router.post("/streak", guarded((req) =>
        StreakService.checkIn(db, req.userId, { now: now() })));

    return router;

}

export default createLeagueRouter;
