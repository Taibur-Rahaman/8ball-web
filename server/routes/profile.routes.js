import express from "express";

import pool from "../config/database.js";
import { authenticate } from "../middleware/authenticate.js";
import { lifetimeSummary } from "../services/ResponsiblePlayService.js";
import RankingService, {
    MAX_PAGE_SIZE
} from "../services/RankingService.js";

// ============================================================
// PROFILE / LEADERBOARD ROUTES
// ============================================================
//
// Read-mostly. Every route is behind authenticate, so req.userId
// is a verified token subject and never a value from the body,
// the query string or a path parameter.
//
// ---- WHAT CANNOT BE WRITTEN ----
// There is no endpoint that accepts rating, xp, level, wins,
// losses, streak, winnings or balance. Not "rejects" - does not
// accept. PATCH /me names the two fields it will read and
// ignores the rest of the body entirely, so a future field added
// to users is not silently writable by an old client.
//
// Statistics change in exactly one place: RankingService
// .applyMatchResult(), inside MatchSettlementService's
// transaction. No HTTP path reaches it.
//
// ---- WHAT IS NEVER RETURNED ----
// Shaping is RankingService.toPublicProfile()'s job and it is a
// whitelist: password_hash, email and every token column are
// absent because they are not named, not because they are
// deleted afterwards.

const router = express.Router();

/** Usernames a player may choose. */
const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,20}$/;

/**
 * Avatars are an identifier, not an image. No upload, no URL, no
 * external storage - a short token the client maps to a local
 * preset. Anything else would let a profile field become a way
 * to point other players' browsers at an arbitrary host.
 */
const AVATAR_PATTERN = /^[a-z0-9-]{1,24}$/;

/** UUID v4-ish. Cheap rejection before a query is issued. */
const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// ------------------------------------------------------------
// GET /api/profile/me
// ------------------------------------------------------------

router.get("/me", authenticate, async (req, res) => {

    try {

        const profile = await RankingService.getProfile(
            pool, req.userId
        );

        if (!profile) {
            return res.status(404).json({
                success: false, error: "PROFILE_NOT_FOUND"
            });
        }

        // The player's own result in money (2026-12-07): every
        // payout and refund less every entry, from their own
        // ledger. Beside the profile, not in it, and only here:
        // another player's card (/:userId) never carries it. A
        // failed read leaves it off and the profile still loads.
        let play = null;

        try {
            play = await lifetimeSummary(req.userId);
        } catch (error) {
            console.error("[profile] play summary failed:",
                error.message);
        }

        return res.json({
            success: true,
            profile,
            ...(play ? { play } : {})
        });

    } catch (error) {

        console.error("[profile] me failed:", error.message);

        return res.status(500).json({
            success: false, error: "PROFILE_UNAVAILABLE"
        });

    }

});

// ------------------------------------------------------------
// GET /api/profile/history
// ------------------------------------------------------------
//
// The caller's OWN history only. There is deliberately no
// :userId variant - one player's match record is not another
// player's business, and the opponent name in each row is the
// only cross-player detail exposed.

router.get("/history", authenticate, async (req, res) => {

    try {

        const history = await RankingService.getMatchHistory(
            pool, req.userId, { limit: req.query.limit }
        );

        return res.json({ success: true, history });

    } catch (error) {

        console.error("[profile] history failed:", error.message);

        return res.status(500).json({
            success: false, error: "HISTORY_UNAVAILABLE"
        });

    }

});

// ------------------------------------------------------------
// GET /api/profile/leaderboard
// ------------------------------------------------------------
//
// Declared BEFORE /:userId or Express would match
// "leaderboard" as a user id.

router.get("/leaderboard", authenticate, async (req, res) => {

    try {

        const board = await RankingService.getLeaderboard(pool, {
            page: req.query.page,
            pageSize: req.query.pageSize
        });

        // The caller's own place, counted on the server with the
        // page query's order, so the screen can pin "you" even
        // when you are on another page. Always the token's
        // subject: there is no way to ask for someone else's.
        const me = await RankingService.getLeaderboardPosition(
            pool, req.userId);

        return res.json({ success: true, ...board, me });

    } catch (error) {

        console.error(
            "[profile] leaderboard failed:", error.message);

        return res.status(500).json({
            success: false, error: "LEADERBOARD_UNAVAILABLE"
        });

    }

});

// ------------------------------------------------------------
// PATCH /api/profile/me
// ------------------------------------------------------------
//
// The ONLY mutating route, and it can reach exactly two columns.

router.patch("/me", authenticate, async (req, res) => {

    const body = req.body || {};

    const updates = [];
    const values = [req.userId];

    // ---- username ----
    if (body.username !== undefined) {

        if (typeof body.username !== "string" ||
            !USERNAME_PATTERN.test(body.username)) {

            return res.status(400).json({
                success: false,
                error: "INVALID_USERNAME",
                message:
                    "3-20 characters, letters, numbers and " +
                    "underscore only."
            });

        }

        values.push(body.username);
        updates.push(`username = $${values.length}`);

    }

    // ---- avatar ----
    if (body.avatar !== undefined) {

        if (body.avatar !== null &&
            (typeof body.avatar !== "string" ||
                !AVATAR_PATTERN.test(body.avatar))) {

            return res.status(400).json({
                success: false, error: "INVALID_AVATAR"
            });

        }

        values.push(body.avatar);
        updates.push(`avatar = $${values.length}`);

    }

    if (updates.length === 0) {

        return res.status(400).json({
            success: false,
            error: "NO_UPDATABLE_FIELDS",
            message: "Only username and avatar may be changed."
        });

    }

    try {

        // Scoped to req.userId from the verified token. A body
        // carrying someone else's id changes nothing, because no
        // id from the body appears in this statement.
        await pool.query(
            `
            UPDATE users
            SET ${updates.join(", ")}, updated_at = NOW()
            WHERE id = $1
            `,
            values
        );

        const profile = await RankingService.getProfile(
            pool, req.userId
        );

        return res.json({ success: true, profile });

    } catch (error) {

        // 23505 is unique_violation - the username is taken.
        if (error.code === "23505") {

            return res.status(409).json({
                success: false, error: "USERNAME_TAKEN"
            });

        }

        console.error("[profile] patch failed:", error.message);

        return res.status(500).json({
            success: false, error: "PROFILE_UPDATE_FAILED"
        });

    }

});

// ------------------------------------------------------------
// GET /api/profile/:userId
// ------------------------------------------------------------
//
// Another player's public card, for the leaderboard and the
// opponent panel. Last, so the literal routes above win.

router.get("/:userId", authenticate, async (req, res) => {

    const { userId } = req.params;

    if (!UUID_PATTERN.test(userId || "")) {

        return res.status(400).json({
            success: false, error: "INVALID_USER_ID"
        });

    }

    try {

        const profile = await RankingService.getProfile(
            pool, userId
        );

        if (!profile) {
            return res.status(404).json({
                success: false, error: "PROFILE_NOT_FOUND"
            });
        }

        return res.json({ success: true, profile });

    } catch (error) {

        console.error("[profile] lookup failed:", error.message);

        return res.status(500).json({
            success: false, error: "PROFILE_UNAVAILABLE"
        });

    }

});

export { MAX_PAGE_SIZE };

export default router;
