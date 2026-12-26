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
//   POST /api/clubs/:id/chat/:messageId/report { reason? }
//                                  - members only (Step 187)
//   GET  /api/clubs/challenges       open challenges for my club
//   POST /api/clubs/:id/challenge    { toClubId, format }
//   POST /api/clubs/challenges/:id/accept
//   POST /api/clubs/challenges/:id/result  { winnerClubId }
//
// Signed-in players only, acting on the token's player only.
// Club chat reuses the Global Chat rules (ChatService): text
// only, max 200 chars, rate-limited, no links, no wallet
// addresses. Reporting a club message (Step 187) reuses the
// Global report rule whole - one per reporter, own/system
// refused, auto-hide at 3 distinct reporters - behind the
// membership gate, so a non-member cannot probe message
// ids. Club challenges carry NO entry fee in v1 - a
// paid club challenge needs the escrow rules from plan §3.

import express from "express";
import authenticate from "../middleware/authenticate.js";
import {
    NOTIFICATION_KINDS,
    clubChallengeDedupeKey
} from "../services/NotificationService.js";
import { announceNotification }
    from "../net/notificationNotifier.js";
import {
    announceClubMessage,
    announceClubMessageHidden
} from "../net/clubChatNotifier.js";

/**
 * Notify every member of the challenged club (Wave 13).
 * Any member may accept a club challenge, so every member
 * is a legitimate recipient; the thrower is never one of
 * them (one club per player), and is excluded regardless.
 * Best-effort after the throw committed, deduped per club
 * challenge: a notification failure never un-throws it.
 * There is no club-invite event in the code (joining is
 * self-serve), so only the challenge is notified.
 */
async function notifyClubChallenge(
    clubs, notifications, challenge, throwerId) {

    if (!notifications ||
        typeof notifications.create !== "function" ||
        !challenge) {
        return;
    }

    try {

        const [toResult, fromResult] = await Promise.all([
            clubs.getClub(challenge.toClubId),
            clubs.getClub(challenge.fromClubId)
        ]);
        const toClub = toResult && toResult.club;
        const fromClub = fromResult && fromResult.club;

        if (!toClub || !Array.isArray(toClub.members)) {
            return;
        }

        for (const member of toClub.members) {

            const userId = member && member.userId;

            if (!userId || userId === throwerId) {
                continue;
            }

            const result = await notifications.create({
                userId,
                kind: NOTIFICATION_KINDS.CLUB_CHALLENGE,
                actorId: throwerId,
                clubName: fromClub ? fromClub.name : null,
                targetId: challenge.id,
                dedupeKey: clubChallengeDedupeKey(challenge.id)
            });

            if (result && result.ok && result.created &&
                result.notification) {
                announceNotification(userId,
                    result.notification);
            }

        }

    } catch (error) {

        console.error(
            "[clubs] challenge notification failed - " +
            "challenge stands: " +
            (error && error.message));

    }

}

/**
 * @param {object} options
 * @param {object} options.clubs - ClubService.
 * @param {object} [options.notifications] -
 *        NotificationService (Wave 13). Optional - without
 *        it the routes work exactly as before.
 */
export function createClubsRouter({
    clubs, notifications = null,
    isOnline = null, isPlaying = null
} = {}) {

    // Real presence (Step421C1): the same live socket map
    // the friends router reads, injected by server.js.
    // Members get online/playing booleans + the design's
    // presence word; without the injection no presence is
    // claimed at all.
    const decorate = (club) => {
        if (!club || !Array.isArray(club.members) ||
                typeof isOnline !== "function") {
            return club;
        }
        let onlineCount = 0;
        for (const m of club.members) {
            m.online = Boolean(isOnline(m.userId));
            m.playing = typeof isPlaying === "function"
                ? Boolean(isPlaying(m.userId)) : false;
            m.presence = m.playing ? "in a match"
                : m.online ? "available" : "offline";
            if (m.online) onlineCount += 1;
        }
        club.onlineCount = onlineCount;
        return club;
    };
    const withClub = async (result) => {
        if (result && result.club) decorate(result.club);
        return result;
    };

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

            // Club refusals are 400, as they have always
            // been here, except the report codes that carry
            // Global Chat's statuses (Step 187):
            // MESSAGE_NOT_FOUND is 404 and ALREADY_REPORTED
            // is 409 there, so they are here too - one
            // report rule, one set of answers.
            const status =
                result && result.error === "UNAUTHENTICATED" ? 401
                : result && result.error === "MESSAGE_NOT_FOUND" ? 404
                : result && result.error === "ALREADY_REPORTED" ? 409
                : 400;

            return res.status(status)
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
        club: decorate(await clubs.clubOf(req.userId))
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

    // Wave 24-B club hub. Registered before /:id so the
    // literal segments are never read as club ids.
    router.get("/search", guarded((req) =>
        clubs.searchClubs(req.query && req.query.q)));
    router.get("/league", guarded(() => clubs.weeklyLeague()));
    router.post("/league/claim", guarded((req) =>
        clubs.claimLeaguePrize(req.userId)));
    router.post("/gift-requests/:id/donate", guarded((req) =>
        clubs.donateGift(req.params.id, req.userId)));

    router.get("/:id", guarded(async (req) =>
        withClub(await clubs.getClub(req.params.id))));

    router.post("/:id/join", guarded(async (req) =>
        withClub(await clubs.joinClub(
            req.params.id, req.userId))));

    router.post("/:id/leave", guarded(async (req) =>
        withClub(await clubs.leaveClub(
            req.params.id, req.userId))));

    router.post("/:id/members/:userId/role", guarded((req) => {
        if (!req.body || typeof req.body.role !== "string") {
            return { ok: false, error: "INVALID_ROLE" };
        }
        return clubs.setMemberRole(req.params.id, req.userId,
            req.params.userId, req.body.role);
    }));

    router.post("/:id/members/:userId/kick", guarded((req) =>
        clubs.kickMember(req.params.id, req.userId,
            req.params.userId)));

    router.get("/:id/gift-requests", guarded((req) =>
        clubs.listGiftRequests(req.params.id, req.userId)));

    router.post("/:id/gift-requests", guarded((req) =>
        clubs.requestGift(req.params.id, req.userId)));

    router.get("/:id/chat", guarded((req) =>
        clubs.listChat(req.params.id, req.userId)));

    // Post one club-chat message. An accepted message is
    // announced live to the club's socket room (Step 195 -
    // the Global Chat pattern, scoped to members): the
    // notifier re-verifies membership per socket at emit
    // time and skips a viewer who blocked the author, so
    // only still-members who have not blocked the author
    // hear it. The author id is the token's subject, passed
    // internally for the block check only - the payload is
    // the public message shape, no user id. A missed
    // announce never fails the post: history on next entry
    // is the delivery path it always was.
    router.post("/:id/chat", guarded(async (req) => {

        if (!req.body || typeof req.body.text !== "string") {
            return { ok: false, error: "INVALID_MESSAGE" };
        }

        const result = await clubs.postChat(
            req.params.id, req.userId, req.body.text);

        if (result && result.ok && result.message) {
            announceClubMessage(req.params.id, result.message,
                { authorUserId: req.userId });
        }

        return result;

    }));

    // Report one club-chat message (Step 187). The reporter
    // is the token's subject; the message is named by its
    // public id. Membership is checked inside the service
    // before the message is looked up. A report that hides
    // the message announces the hide live to the club's
    // socket room (Step 191 - the Global Chat pattern,
    // scoped to members), so connected members remove it
    // at once instead of on their next history fetch.
    // newlyHidden is the announce trigger only: stripped
    // here, never part of the answer.
    router.post("/:id/chat/:messageId/report",
        guarded(async (req) => {
            const result = await clubs.reportChatMessage(
                req.params.id,
                req.userId,
                req.params.messageId,
                req.body && req.body.reason);
            if (result && result.ok && result.newlyHidden) {
                announceClubMessageHidden(
                    req.params.id, req.params.messageId);
            }
            if (result && typeof result === "object") {
                const { newlyHidden, ...rest } = result;
                return rest;
            }
            return result;
        }));

    router.post("/:id/challenge", guarded(async (req) => {

        if (!req.body || typeof req.body.toClubId !== "string" ||
            typeof req.body.format !== "string") {
            return { ok: false, error: "INVALID_CHALLENGE" };
        }

        const result = await clubs.throwChallenge({
            fromClubId: req.params.id,
            toClubId: req.body.toClubId,
            byUserId: req.userId,
            format: req.body.format
        });

        if (result && result.ok) {
            await notifyClubChallenge(
                clubs, notifications, result.challenge,
                req.userId);
        }

        return result;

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
