import express from "express";

import pool from "../config/database.js";
import { authenticate } from "../middleware/authenticate.js";
import { lifetimeSummary } from "../services/ResponsiblePlayService.js";
import {
    isAutoMatchEnabled,
    setAutoMatchEnabled
} from "../services/SkillPointService.js";
import RankingService, {
    MAX_PAGE_SIZE
} from "../services/RankingService.js";
import { isReservedAiHostUsername }
    from "../../shared/chat/aiHost.js";
import BadgeService, {
    BADGE_ERROR
} from "../services/BadgeService.js";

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
// accept. PATCH /me names the fields it will read (username,
// avatar, featuredBadges) and ignores the rest of the body
// entirely, so a future field added to users is not silently
// writable by an old client.
//
// Avatar + featured badges are ownership-checked server-side
// (plan §3/§4, 2026-12-15): the original twelve avatars are
// default-free, an earnable avatar the player does not own
// is a 403 with the how-to-earn reason, and only owned
// badges may be featured. Cosmetics are earned in play,
// never set from a request body beyond choosing among what
// is already owned.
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

        // The player's own auto-match toggle (plan §8). A
        // preference the player set themselves - not a skill
        // figure. Read failures leave it off the response and
        // the profile still loads; the toggle defaults to ON.
        let autoMatchEnabled;

        try {
            autoMatchEnabled =
                await isAutoMatchEnabled(pool, req.userId);
        } catch (error) {
            console.error("[profile] auto-match read failed:",
                error.message);
        }

        // Badges + avatar ownership for the shelf and picker
        // (plan §3/§4). Beside the profile, like play above:
        // a failed read leaves it off and the profile still
        // loads (the picker then shows defaults only).
        let cosmetics = null;

        try {
            cosmetics = await BadgeService.profileCosmetics(
                pool, req.userId);
        } catch (error) {
            console.error("[profile] cosmetics read failed:",
                error.message);
        }

        return res.json({
            success: true,
            profile,
            ...(autoMatchEnabled !== undefined
                ? { autoMatchEnabled }
                : {}),
            ...(play ? { play } : {}),
            ...(cosmetics ? { cosmetics } : {})
        });

    } catch (error) {

        console.error("[profile] me failed:", error.message);

        return res.status(500).json({
            success: false, error: "PROFILE_UNAVAILABLE"
        });

    }

});

// ------------------------------------------------------------
// GET /api/profile/history?limit&offset
// ------------------------------------------------------------
//
// The caller's OWN history only. There is deliberately no
// :userId variant - one player's match record is not another
// player's business, and the opponent name in each row (masked
// first3+### unless an accepted friend, Step 213) is the only
// cross-player detail exposed.
//
// Pagination (Step 213): limit/offset are clamped in the
// service; the answer keeps `history` as the same array old
// callers read, now beside total/hasMore/offset/limit so the
// dedicated Match history screen can page honestly.

router.get("/history", authenticate, async (req, res) => {

    try {

        const page = await RankingService.getMatchHistory(
            pool, req.userId, {
                limit: req.query.limit,
                offset: req.query.offset
            }
        );

        return res.json({ success: true, ...page });

    } catch (error) {

        console.error("[profile] history failed:", error.message);

        return res.status(500).json({
            success: false, error: "HISTORY_UNAVAILABLE"
        });

    }

});

// ------------------------------------------------------------
// GET /api/profile/your-game
// ------------------------------------------------------------
//
// The caller's OWN aggregates for the "Your game" screen
// (Step 213): stored record, streaks, winnings, highest stake,
// recent form from real finished matches, plus (group 2) the
// last-30-days shot aggregates with prior-window deltas,
// worth-practising and today's matches/minutes/net from
// recorded shots and the ledger (YourGameStatsService). Own
// only - there is no :userId variant, and the subject is the
// token's, never a query or body value. Nulls where there is
// no data yet (the service decides; nothing is estimated
// here).
//
// Declared BEFORE /:userId or Express would match "your-game"
// as a user id.

router.get("/your-game", authenticate, async (req, res) => {

    try {

        const yourGame = await RankingService.getYourGame(
            pool, req.userId
        );

        if (!yourGame) {
            return res.status(404).json({
                success: false, error: "PROFILE_NOT_FOUND"
            });
        }

        return res.json({ success: true, yourGame });

    } catch (error) {

        console.error(
            "[profile] your-game failed:", error.message);

        return res.status(500).json({
            success: false, error: "YOUR_GAME_UNAVAILABLE"
        });

    }

});

// ------------------------------------------------------------
// GET /api/profile/leaderboard
// ------------------------------------------------------------
//
// Declared BEFORE /:userId or Express would match
// "leaderboard" as a user id.

// GET /api/profile/weekly/:username - PlayerCard week
// (Step421C1). Declared BEFORE /:userId.
router.get("/weekly/:username", authenticate,
    async (req, res) => {
        try {
            const weekly = await RankingService
                .getPlayerWeekly(pool, req.params.username);
            if (!weekly) {
                return res.status(404).json({
                    success: false,
                    error: "PROFILE_NOT_FOUND" });
            }
            return res.json({ success: true, weekly });
        } catch (error) {
            console.error("[profile] weekly failed:",
                error.message);
            return res.status(500).json({
                success: false,
                error: "WEEKLY_UNAVAILABLE" });
        }
    });

router.get("/leaderboard", authenticate, async (req, res) => {

    try {

        // sort is whitelisted in the service ("rating" ladder or
        // "winnings" Top winners, plan §1); viewerId is the
        // token's subject and decides whose names stay full -
        // strangers are starred server-side.
        const board = await RankingService.getLeaderboard(pool, {
            page: req.query.page,
            pageSize: req.query.pageSize,
            sort: req.query.sort,
            viewerId: req.userId
        });

        // The caller's own place, counted on the server with the
        // page query's order, so the screen can pin "you" even
        // when you are on another page. Always the token's
        // subject: there is no way to ask for someone else's.
        const me = await RankingService.getLeaderboardPosition(
            pool, req.userId, { sort: req.query.sort });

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
// The ONLY mutating route. It can reach two users columns
// (username, avatar) plus the featured-badge shelf, and
// every value is validated here: username by pattern, avatar
// by pattern AND catalogue ownership, featured badges by
// ownership. Nothing else in the body is read.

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

        // Step457B: rename cannot mint an AI-Host lookalike.
        if (isReservedAiHostUsername(body.username)) {

            return res.status(400).json({
                success: false,
                error: "USERNAME_RESERVED",
                message: "That username is reserved."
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

    const wantsFeatured = body.featuredBadges !== undefined;

    if (updates.length === 0 && !wantsFeatured) {

        return res.status(400).json({
            success: false,
            error: "NO_UPDATABLE_FIELDS",
            message: "Only username, avatar and " +
                "featuredBadges may be changed."
        });

    }

    try {

        // Avatar ownership (plan §4): a catalogue id the
        // player has not earned is refused with the
        // how-to-earn reason; an id outside the catalogue is
        // refused outright. Checked before any write, so a
        // refused avatar changes nothing else either.
        if (typeof body.avatar === "string") {

            const ownership = await BadgeService
                .checkAvatarOwnership(pool, req.userId, body.avatar);

            if (!ownership.ok) {

                return res.status(
                    ownership.error ===
                        BADGE_ERROR.AVATAR_NOT_OWNED ? 403 : 400
                ).json({
                    success: false,
                    error: ownership.error,
                    message: ownership.reason ||
                        "That avatar is not available.",
                    ...(ownership.howToEarn
                        ? { howToEarn: ownership.howToEarn }
                        : {})
                });

            }

        }

        // Featured shelf (plan §3): owned badges only, up to
        // the shelf limit. When the same request also writes
        // username/avatar, both writes share ONE transaction:
        // a taken username must not leave a changed shelf
        // behind, and a refused shelf must not leave a
        // changed name.
        let featuredBadges;

        const writeUsers = (handle) => handle.query(
            `
            UPDATE users
            SET ${updates.join(", ")}, updated_at = NOW()
            WHERE id = $1
            `,
            values
        );

        const featuredRefusal = (featured) => res.status(
            featured.error === BADGE_ERROR.BADGE_NOT_OWNED
                ? 403 : 400
        ).json({
            success: false,
            error: featured.error,
            message: featured.reason ||
                "Those badges cannot be featured."
        });

        if (wantsFeatured && updates.length > 0) {

            const client = await pool.connect();

            try {

                await client.query("BEGIN");

                // Scoped to req.userId from the verified
                // token; no id from the body appears here.
                await writeUsers(client);

                const featured = await BadgeService
                    .setFeaturedBadges(
                        client, req.userId, body.featuredBadges,
                        { inTransaction: true });

                if (!featured.ok) {
                    await client.query("ROLLBACK");
                    return featuredRefusal(featured);
                }

                await client.query("COMMIT");
                featuredBadges = featured.featuredBadges;

            } catch (error) {

                try {
                    await client.query("ROLLBACK");
                } catch {
                    // Connection gone; transaction went with it.
                }

                throw error;

            } finally {

                client.release();

            }

        } else if (wantsFeatured) {

            const featured = await BadgeService.setFeaturedBadges(
                pool, req.userId, body.featuredBadges);

            if (!featured.ok) {
                return featuredRefusal(featured);
            }

            featuredBadges = featured.featuredBadges;

        } else if (updates.length > 0) {

            await writeUsers(pool);

        }

        const profile = await RankingService.getProfile(
            pool, req.userId
        );

        return res.json({
            success: true,
            profile,
            ...(featuredBadges !== undefined
                ? { featuredBadges }
                : {})
        });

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
// PATCH /api/profile/auto-match
// ------------------------------------------------------------
//
// The auto-match toggle (plan §8): ON = random auto-matching,
// OFF = challenges / friends / chosen matches only. The ONLY
// skill-point field a client may ever read or write, and it is
// a preference, not a number - the hidden point, sub-scores
// and confidence have no route at all. Body carries exactly
// one field, a strict boolean; anything else is a 400.
//
// Declared BEFORE /:userId or Express would match
// "auto-match" as a user id.

router.patch("/auto-match", authenticate, async (req, res) => {

    const enabled = (req.body || {}).enabled;

    if (typeof enabled !== "boolean") {

        return res.status(400).json({
            success: false,
            error: "INVALID_AUTO_MATCH",
            message: "Body must carry { enabled: true | false }."
        });

    }

    try {

        const result = await setAutoMatchEnabled(
            pool, req.userId, enabled
        );

        if (!result.ok && result.reason === "NOT_FOUND") {

            return res.status(404).json({
                success: false, error: "PROFILE_NOT_FOUND"
            });

        }

        if (!result.ok && result.reason === "NOT_SUPPORTED") {

            return res.status(503).json({
                success: false,
                error: "AUTO_MATCH_UNAVAILABLE",
                message: "Auto-matching is not set up on this " +
                    "server yet."
            });

        }

        return res.json({
            success: true,
            autoMatchEnabled: result.autoMatchEnabled
        });

    } catch (error) {

        console.error("[profile] auto-match failed:", error.message);

        return res.status(500).json({
            success: false, error: "AUTO_MATCH_UPDATE_FAILED"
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

        // The public shelf: featured badge ids in shelf
        // order (plan §3). A failed read leaves it off.
        let featuredBadges;

        try {
            featuredBadges = await BadgeService
                .featuredBadgesFor(pool, userId);
        } catch (error) {
            console.error("[profile] featured read failed:",
                error.message);
        }

        return res.json({
            success: true,
            profile,
            ...(featuredBadges !== undefined
                ? { featuredBadges }
                : {})
        });

    } catch (error) {

        console.error("[profile] lookup failed:", error.message);

        return res.status(500).json({
            success: false, error: "PROFILE_UNAVAILABLE"
        });

    }

});

export { MAX_PAGE_SIZE };

export default router;
