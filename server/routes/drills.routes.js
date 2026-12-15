// ============================================================
// DRILL ROUTES (WS5, 2026-12-12)
// ============================================================
//
//   GET  /api/drills           the drills on offer
//   POST /api/drills/start    { kind } -> a 2-minute drill
//   POST /api/drills/:id/complete  { results } -> score
//   GET  /api/drills/feed     hidden-point feed records
//
// Signed-in players only, acting on the token's player only.
// A drill has no opponent and no stake: the score is the
// only thing at play, and a pass pays Coins, never USDT.
// /feed is the skill workstream's input (plan §8/§10) - it
// carries sub-scores only, never a hidden point itself,
// because this module does not compute one. Over HTTP it
// serves the caller's OWN records only (feedRecordsFor);
// the full feed stays in-process for the skill consumer,
// so one player can never read another's drill sub-scores.

import express from "express";
import authenticate from "../middleware/authenticate.js";

/**
 * @param {object} options
 * @param {object} options.drills - DrillService.
 */
export function createDrillsRouter({ drills } = {}) {

    if (!drills) {
        throw new Error("createDrillsRouter needs a DrillService.");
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
                result && result.error === "UNAUTHENTICATED" ? 401 :
                result && result.error === "DRILL_COOLDOWN" ? 429 : 400)
                .json({ success: false,
                    error: (result && result.error) || "REQUEST_FAILED",
                    // Cooldown refusals name the wait so the
                    // client can count down instead of guessing.
                    ...(result &&
                        Number.isInteger(result.retryAfterMs)
                        ? { retryAfterMs: result.retryAfterMs }
                        : {}) });

        } catch (error) {

            console.error("[drills] request failed: " +
                (error && error.message));

            return res.status(503)
                .json({ success: false, error: "UNAVAILABLE" });

        }

    };

    router.get("/", guarded(() => ({
        ok: true,
        drills: drills.list()
    })));

    router.get("/feed", guarded(async (req) => ({
        ok: true,
        // The caller's OWN records only - the full feed is the
        // skill workstream's in-process input, and serving it
        // here would expose every player's drill sub-scores to
        // any signed-in player (leak, fixed 2026-12-12).
        // Awaited: with the pool wired (migration 074)
        // feedRecordsFor returns a Promise, which would
        // otherwise serialise as {}.
        feed: await drills.feedRecordsFor(req.userId)
    })));

    router.post("/start", guarded((req) => {

        if (!req.body || typeof req.body.kind !== "string") {
            return { ok: false, error: "INVALID_DRILL" };
        }

        return drills.start(req.userId, req.body.kind);

    }));

    router.post("/:id/complete", guarded((req) =>
        drills.complete(
            req.params.id,
            req.userId,
            (req.body && req.body.results) || {}
        )));

    return router;

}

export default createDrillsRouter;
