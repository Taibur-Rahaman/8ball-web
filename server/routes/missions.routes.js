// ============================================================
// MISSION ROUTES (WS5, 2026-12-12)
// ============================================================
//
//   GET  /api/missions         my missions, with progress
//   POST /api/missions/claim  { missionId } -> Coins
//
// Signed-in players only, acting on the token's player only.
// Claiming pays Coins through the Postgres Coins ledger -
// never USDT, never a wallet. Progress itself is recorded
// server-side at match teardown / settlement, never from a
// client claim.

import express from "express";
import authenticate from "../middleware/authenticate.js";

/**
 * @param {object} options
 * @param {object} options.missions - MissionService.
 */
export function createMissionsRouter({ missions } = {}) {

    if (!missions) {
        throw new Error("createMissionsRouter needs a MissionService.");
    }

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

            return res.status(
                result && result.error === "UNAUTHENTICATED" ? 401 : 400)
                .json({ success: false,
                    error: (result && result.error) || "REQUEST_FAILED" });

        } catch (error) {

            console.error("[missions] request failed: " +
                (error && error.message));

            return res.status(503)
                .json({ success: false, error: "UNAVAILABLE" });

        }

    };

    router.get("/", guarded((req) => ({
        ok: true,
        missions: missions.list(req.userId)
    })));

    router.post("/claim", guarded((req) => {

        const missionId = req.body && req.body.missionId;

        if (typeof missionId !== "string" || missionId === "") {
            return { ok: false, error: "INVALID_MISSION" };
        }

        return missions.claim(req.userId, missionId);

    }));

    return router;

}

export default createMissionsRouter;
