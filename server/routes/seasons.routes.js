// ============================================================
// SEASON ROUTES (WS5, 2026-12-12)
// ============================================================
//
//   GET  /api/seasons       current season, ends-at, rewards
//   GET  /api/seasons/me   my visible rating, my tier, the
//                          reward that tier earns at season end,
//                          my owned season frames (073) and the
//                          one I have equipped (Step445A)
//   POST /api/seasons/me/frame  equip an owned frame, or
//                          clear it with { frameId: null }
//
// Signed-in players only. Read-only: the rollover itself is
// a scheduled job, not a route - there is no admin role to
// guard it with, and a player-triggered reset would be a
// hole. The visible rating comes from RankingService's
// public profile; the hidden point is never selected, never
// returned, never mentioned.

import express from "express";
import pool from "../config/database.js";
import authenticate from "../middleware/authenticate.js";
import RankingService from "../services/RankingService.js";
import {
    currentSeason, tierForRating, rewardForTier,
    listOwnedSeasonFrames, equippedSeasonFrame,
    equipSeasonFrame
} from "../services/SeasonService.js";

/**
 * @param {object} [options]
 * @param {object} [options.db]
 * @param {Function} [options.getProfile] - (db, userId) =>
 *   public profile incl. rating. Defaults to
 *   RankingService.getProfile.
 * @param {Function} [options.getOwnedFrames] - (db, userId) =>
 *   the player's owned season frames. Defaults to
 *   listOwnedSeasonFrames. Always called with the
 *   authenticated req.userId - never a request-supplied id,
 *   so no player can read another's frames here.
 * @param {Function} [options.getEquippedFrame] - (db, userId)
 *   => equipped frame id or null. Defaults to
 *   equippedSeasonFrame; authenticated id only, as above.
 * @param {Function} [options.equipFrame] - (db, userId,
 *   frameId|null) => { ok, equipped } / { ok:false, error }.
 *   Defaults to equipSeasonFrame, which refuses any frame
 *   without a grant row for this player.
 * @param {() => number} [options.now]
 */
export function createSeasonsRouter({
    db = pool,
    getProfile = RankingService.getProfile,
    getOwnedFrames = listOwnedSeasonFrames,
    getEquippedFrame = equippedSeasonFrame,
    equipFrame = equipSeasonFrame,
    now = () => Date.now()
} = {}) {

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

            console.error("[seasons] request failed: " +
                (error && error.message));

            return res.status(503)
                .json({ success: false, error: "UNAVAILABLE" });

        }

    };

    router.get("/", guarded(() => {
        const season = currentSeason(new Date(now()));
        return season
            ? { ok: true, ...season }
            : { ok: false, error: "UNAVAILABLE" };
    }));

    router.get("/me", guarded(async (req) => {

        const profile = await getProfile(db, req.userId);

        if (!profile) {
            return { ok: false, error: "PLAYER_NOT_FOUND" };
        }

        const season = currentSeason(new Date(now()));
        const rating = Number.isInteger(profile.rating)
            ? profile.rating
            : 1000;
        const tier = tierForRating(rating);

        return {
            ok: true,
            seasonId: season ? season.seasonId : null,
            endsAt: season ? season.endsAt : null,
            rating,
            tier,
            reward: rewardForTier(tier),
            ownedFrames: await getOwnedFrames(db, req.userId),
            equippedFrame: await getEquippedFrame(db, req.userId)
        };

    }));

    // Step445A: equip / clear my profile frame. The frame id
    // is the only request input; who is equipping always
    // comes from the token, and the service writes the choice
    // only while a grant row proves ownership.
    router.post("/me/frame", guarded(async (req) => {

        const frameId = req.body ? req.body.frameId : undefined;

        if (frameId !== null && typeof frameId !== "string") {
            return { ok: false, error: "UNKNOWN_FRAME" };
        }

        return equipFrame(db, req.userId, frameId);

    }));

    return router;

}

export default createSeasonsRouter;
