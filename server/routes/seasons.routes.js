// ============================================================
// SEASON ROUTES (WS5, 2026-12-12)
// ============================================================
//
//   GET  /api/seasons       current season, ends-at, rewards
//   GET  /api/seasons/me   my visible rating, my tier, the
//                          reward that tier earns at season end,
//                          and my owned season frames (073)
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
    listOwnedSeasonFrames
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
 * @param {() => number} [options.now]
 */
export function createSeasonsRouter({
    db = pool,
    getProfile = RankingService.getProfile,
    getOwnedFrames = listOwnedSeasonFrames,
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
            ownedFrames: await getOwnedFrames(db, req.userId)
        };

    }));

    return router;

}

export default createSeasonsRouter;
