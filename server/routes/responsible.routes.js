import express from "express";
import authenticate from "../middleware/authenticate.js";
import {
    describeLimits,
    setLimit,
    sessionSummary,
    LIMIT_ERROR,
    MAX_SESSION_MINUTES
} from "../services/ResponsiblePlayService.js";

// ============================================================
// RESPONSIBLE PLAY - the player's own limit and session numbers
// ============================================================
//
//   GET  /api/responsible/limits     the limit, any change waiting,
//                                    and how much of the window is used
//   PUT  /api/responsible/limits     { period, amountUnits } or
//                                    { remove: true }
//   GET  /api/responsible/session?minutes=N
//                                    entries, payouts and the net
//                                    result over the last N minutes
//
// Every route is authenticated and acts on req.userId alone - the
// body names a period and an amount, never a player. Nothing here
// moves money: the limit is enforced where deposits are created
// (DepositIntentService.createIntent), and the session numbers are
// a read of the player's own ledger.

export function createResponsibleRouter(deps = {}) {

    const service = {
        describeLimits,
        setLimit,
        sessionSummary,
        ...deps
    };

    const router = express.Router();

    router.use(authenticate);

    router.get("/limits", async (req, res) => {

        try {
            const described = await service.describeLimits(req.userId);
            res.set("Cache-Control", "no-store");
            return res.json({ success: true, ...described });
        } catch (error) {
            console.error("[responsible] limit read failed:", error.message);
            return res.status(500).json({
                success: false, error: "LIMIT_READ_FAILED"
            });
        }

    });

    router.put("/limits", async (req, res) => {

        try {
            const outcome = await service.setLimit(req.userId, req.body);
            if (!outcome.success) {
                return res.status(
                    outcome.reason === LIMIT_ERROR.NOT_FOUND ? 404 : 400
                ).json({ success: false, error: outcome.reason });
            }
            res.set("Cache-Control", "no-store");
            return res.json(outcome);
        } catch (error) {
            console.error("[responsible] limit change failed:", error.message);
            return res.status(500).json({
                success: false, error: "LIMIT_CHANGE_FAILED"
            });
        }

    });

    router.get("/session", async (req, res) => {

        const minutes = Number(req.query.minutes);

        if (!Number.isInteger(minutes) || minutes < 1 ||
            minutes > MAX_SESSION_MINUTES) {
            return res.status(400).json({
                success: false, error: "INVALID_MINUTES"
            });
        }

        try {
            const summary = await service.sessionSummary(req.userId, minutes);
            res.set("Cache-Control", "no-store");
            return res.json({ success: true, ...summary });
        } catch (error) {
            console.error("[responsible] session read failed:", error.message);
            return res.status(500).json({
                success: false, error: "SESSION_READ_FAILED"
            });
        }

    });

    return router;

}

export default createResponsibleRouter;
