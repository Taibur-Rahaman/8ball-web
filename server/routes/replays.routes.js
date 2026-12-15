// ============================================================
// REPLAY + COACH ROUTES (WS5, 2026-12-12)
// ============================================================
//
//   GET  /api/replays/mine              own recorded matches
//   GET  /api/replays/:matchId          shot-by-shot replay
//   GET  /api/replays/:matchId/best-clip  own best-shot clip
//   GET  /api/replays/:matchId/slowmo  slow-mo of the last shot
//   GET  /api/replays/:matchId/clip/:shotNumber
//                                       rendered clip spec for
//                                       one shot (best-shot clip)
//   POST /api/replays/:matchId/share   mint a share token
//   GET  /api/replays/share/:token     the shared replay
//   GET  /api/coach/:matchId           2-3 missed shots with
//                                       the ghost-ball line
//
// Signed-in players only. A replay shows a finished match -
// names, shots, result - and never a stake, a balance or a
// payout. Only a player seated in the match may fetch its
// replay or its coach report: the match's own players are
// the audience for a post-mortem, not the lobby.

import express from "express";
import authenticate from "../middleware/authenticate.js";
import { coachForMatch } from "../services/ShotCoachService.js";

/**
 * @param {object} options
 * @param {object} options.replays - ReplayService.
 */
export function createReplaysRouter({ replays } = {}) {

    if (!replays) {
        throw new Error("createReplaysRouter needs a ReplayService.");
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

            console.error("[replays] request failed: " +
                (error && error.message));

            return res.status(503)
                .json({ success: false, error: "UNAVAILABLE" });

        }

    };

    /** Only a seated player may read a match's replay. */
    const seated = (req, replay) =>
        replay && replay.players.some((p) => p.userId === req.userId);


    // Own matches only, newest first. Registered before
    // /:matchId so "mine" is never read as a match id.
    router.get("/mine", guarded((req) => ({
        ok: true,
        replays: replays.listForUser(req.userId)
    })));

    router.get("/share/:token", guarded((req) => {

        const replay = replays.resolveShareToken(req.params.token);

        if (!replay) {
            return { ok: false, error: "REPLAY_NOT_FOUND" };
        }

        // A shared link is for anyone with the link - the
        // sharer chose to publish it - but it still shows
        // only what a replay shows: shots, never money.
        return { ok: true, replay };

    }));

    router.get("/:matchId", guarded((req) => {

        const replay = replays.getReplay(req.params.matchId);

        if (!replay) {
            return { ok: false, error: "REPLAY_NOT_FOUND" };
        }

        if (!seated(req, replay)) {
            return { ok: false, error: "NOT_A_PLAYER" };
        }

        return { ok: true, replay };

    }));

    router.get("/:matchId/slowmo", guarded((req) => {

        const replay = replays.getReplay(req.params.matchId);

        if (!replay) {
            return { ok: false, error: "REPLAY_NOT_FOUND" };
        }

        if (!seated(req, replay)) {
            return { ok: false, error: "NOT_A_PLAYER" };
        }

        return replays.slowMotionLastShot(req.params.matchId);

    }));


    router.get("/:matchId/best-clip", guarded((req) => {

        const replay = replays.getReplay(req.params.matchId);

        if (!replay) {
            return { ok: false, error: "REPLAY_NOT_FOUND" };
        }

        if (!seated(req, replay)) {
            return { ok: false, error: "NOT_A_PLAYER" };
        }

        return replays.bestClipFor(req.params.matchId, req.userId);

    }));

    router.get("/:matchId/clip/:shotNumber", guarded((req) => {

        const replay = replays.getReplay(req.params.matchId);

        if (!replay) {
            return { ok: false, error: "REPLAY_NOT_FOUND" };
        }

        if (!seated(req, replay)) {
            return { ok: false, error: "NOT_A_PLAYER" };
        }

        const shotNumber = Number(req.params.shotNumber);

        if (!Number.isInteger(shotNumber) || shotNumber < 1) {
            return { ok: false, error: "CLIP_NOT_FOUND" };
        }

        return replays.clipForShot(req.params.matchId, shotNumber);

    }));

    router.post("/:matchId/share", guarded((req) => {

        const replay = replays.getReplay(req.params.matchId);

        if (!replay) {
            return { ok: false, error: "REPLAY_NOT_FOUND" };
        }

        if (!seated(req, replay)) {
            return { ok: false, error: "NOT_A_PLAYER" };
        }

        return replays.shareReplay(req.params.matchId);

    }));

    return router;

}

/**
 * @param {object} options
 * @param {object} options.replays - ReplayService.
 */
export function createCoachRouter({ replays } = {}) {

    if (!replays) {
        throw new Error("createCoachRouter needs a ReplayService.");
    }

    const router = express.Router();

    router.use(authenticate);

    router.get("/:matchId", async (req, res) => {

        res.set("Cache-Control", "no-store");

        try {

            const replay = replays.getReplay(req.params.matchId);

            if (!replay) {
                return res.status(400).json({
                    success: false, error: "REPLAY_NOT_FOUND"
                });
            }

            if (!replay.players.some((p) => p.userId === req.userId)) {
                return res.status(400).json({
                    success: false, error: "NOT_A_PLAYER"
                });
            }

            const report = coachForMatch({
                shots: replay.shots,
                userId: req.userId
            });

            return res.json({ success: true, matchId: replay.matchId, ...report });

        } catch (error) {

            console.error("[coach] request failed: " +
                (error && error.message));

            return res.status(503)
                .json({ success: false, error: "UNAVAILABLE" });

        }

    });

    return router;

}

export default createReplaysRouter;
