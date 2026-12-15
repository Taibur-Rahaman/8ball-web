// ============================================================
// CLUB ROUTES (WS5, 2026-12-12)
// ============================================================
//
//   POST /api/clubs                    create a club
//   GET  /api/clubs/mine              my club, or null
//   GET  /api/clubs/leaderboard       clubs by wins
//   GET  /api/clubs/:id               one club
//   POST /api/clubs/:id/join         join
//   POST /api/clubs/:id/leave        leave (not the owner)
//   GET  /api/clubs/:id/chat         club chat history
//   POST /api/clubs/:id/chat         { text } - members only
//   GET  /api/clubs/challenges       open challenges for my club
//   POST /api/clubs/:id/challenge    { toClubId, format }
//   POST /api/clubs/challenges/:id/accept
//   POST /api/clubs/challenges/:id/result  { winnerClubId }
//
// Signed-in players only, acting on the token's player only.
// Club chat reuses the Global Chat rules (ChatService): text
// only, max 200 chars, rate-limited, no links, no wallet
// addresses. Club challenges carry NO entry fee in v1 - a
// paid club challenge needs the escrow rules from plan §3.

import express from "express";
import authenticate from "../middleware/authenticate.js";

/**
 * @param {object} options
 * @param {object} options.clubs - ClubService.
 */
export function createClubsRouter({ clubs } = {}) {

    if (!clubs) {
        throw new Error("createClubsRouter needs a ClubService.");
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

            console.error("[clubs] request failed: " +
                (error && error.message));

            return res.status(503)
                .json({ success: false, error: "UNAVAILABLE" });

        }

    };

    router.post("/", guarded((req) =>
        clubs.createClub({
            ownerId: req.userId,
            name: req.body && req.body.name
        })));

    // clubOf / leaderboard are async when ClubService is
    // Postgres-backed (migration 071); await either way.
    router.get("/mine", guarded(async (req) => ({
        ok: true,
        club: await clubs.clubOf(req.userId)
    })));

    router.get("/leaderboard", guarded(async () => ({
        ok: true,
        leaderboard: await clubs.leaderboard()
    })));

    // Registered before /:id so "challenges" is never read
    // as a club id (the /mine, /leaderboard pattern above).
    // Open club-vs-club challenges for the requester's club
    // only; ?limit= is clamped by the service. Private
    // friend challenges live in ChallengeService and are
    // never listed here.
    router.get("/challenges", guarded((req) =>
        clubs.listOpenChallenges(req.userId, {
            limit: req.query && req.query.limit
        })));

    router.get("/:id", guarded((req) =>
        clubs.getClub(req.params.id)));

    router.post("/:id/join", guarded((req) =>
        clubs.joinClub(req.params.id, req.userId)));

    router.post("/:id/leave", guarded((req) =>
        clubs.leaveClub(req.params.id, req.userId)));

    router.get("/:id/chat", guarded((req) =>
        clubs.listChat(req.params.id, req.userId)));

    router.post("/:id/chat", guarded((req) => {

        if (!req.body || typeof req.body.text !== "string") {
            return { ok: false, error: "INVALID_MESSAGE" };
        }

        return clubs.postChat(req.params.id, req.userId, req.body.text);

    }));

    router.post("/:id/challenge", guarded((req) => {

        if (!req.body || typeof req.body.toClubId !== "string" ||
            typeof req.body.format !== "string") {
            return { ok: false, error: "INVALID_CHALLENGE" };
        }

        return clubs.throwChallenge({
            fromClubId: req.params.id,
            toClubId: req.body.toClubId,
            byUserId: req.userId,
            format: req.body.format
        });

    }));

    router.post("/challenges/:id/accept", guarded((req) =>
        clubs.acceptChallenge(req.params.id, req.userId)));

    router.post("/challenges/:id/result", guarded((req) => {

        if (!req.body || typeof req.body.winnerClubId !== "string") {
            return { ok: false, error: "INVALID_WINNER" };
        }

        return clubs.recordChallengeResult(
            req.params.id, req.body.winnerClubId);

    }));

    return router;

}

export default createClubsRouter;
