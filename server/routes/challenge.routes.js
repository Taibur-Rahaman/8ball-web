// ============================================================
// CHALLENGE ROUTES
// ============================================================
//
// Player-facing challenge board: list, detail, create, join,
// cancel, start, enter, no-show, rematch. Every route is
// authenticated and req.userId comes from the verified token,
// never from a body or a path parameter.
//
// Built by createChallengeRouter({ service, chatService,
// notifications }): the service defaults to the Postgres one,
// and the chat service is the SAME instance server.js gives
// the chat router, so a posted challenge can get its Global
// Chat card from the same service that judges chat messages.
// `notifications` is the SAME NotificationService instance
// server.js gives the notifications router: when present, a
// join notifies the creator and a start notifies every seated
// player (ChallengeService's constructor note). A test passes
// a memory-store service instead; without a notifications
// service the routes still work, they just notify nobody.
//
// ---- THE CHAT CARD (Worker D, 2026-12-12) ----
// After a successful create, a join that fills the challenge
// (auto-start), or a rematch, the route asks ChatService to
// post a kind='challenge' card and announces it to the room
// (chatNotifier). The card is server speech about a
// server-verified challenge: it bypasses the player-speech
// rate limit / mute / new-account gate by design (see
// ChatService's header note), and a failure to post it can
// never fail the challenge itself - the challenge is banked
// and the card is best-effort. A join that does NOT fill
// posts no card: joining is not posting.
//
// ---- WHAT IS DELIBERATELY NOT HERE ----
//
//   POST /:id/settle, POST /:id/force-start, POST /:id/expire
//
// Money settlement is a service call, not a browser action:
// there is no admin role in this codebase, and inventing one
// would be a fake authorization system guarding real payouts
// (the same reason tournament start/finalize/cancel are not
// routed). Expiry runs from the service's expireSweep, which
// the board read calls before listing, so an expired challenge
// never offers a Join button it cannot honour.
//
// ---- THE MONEY BOUNDARY (launch P0, Lane 8 F1) ----
// A paid challenge escrows USDT exactly like a paid match, so
// create / join / rematch with a non-zero entry fee call the
// same requireRealMoneyEligibility boundary as matchmaking and
// tournaments, and answer 503 COMPLIANCE_NOT_AVAILABLE while no
// compliance policy is configured. A 0-fee practice/friendly
// challenge never calls it and stays open. The fee judged at
// join/rematch is the stored challenge's, never a body field;
// entry_fee is BIGINT, so it is compared through Number() - a
// pg string "0" must read as free, and anything unparseable
// reads as paid (fail closed).
//
// ---- RESULT REPORTING (P0-1) ----
// There is NO result route. The winner comes from the server
// match engine (MatchSettlementService -> ChallengeService.
// recordMatchResult), never a client claim: the old
// participant-reported POST /:id/result let a loser name
// themselves winner and take the pot, so it was removed.
// Enter / no-show stay routed: both are server-decided from
// entered status + deadline, the caller only triggers them.

import express from "express";

import { authenticate } from "../middleware/authenticate.js";
import ChallengeService from "../services/ChallengeService.js";
import { announceChatMessage } from "../net/chatNotifier.js";
import {
    requireRealMoneyEligibility
} from "../compliance/EligibilityService.js";
import { MONEY_ACTION } from "../compliance/ComplianceModel.js";

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const STATUS_FOR_REASON = Object.freeze({
    NOT_FOUND: 404,
    BAD_CATEGORY: 400,
    BAD_SIZE: 400,
    BAD_FEE: 400,
    TIER_LOCK: 403,
    TOO_MANY_OPEN: 409,
    NOT_OPEN: 409,
    FULL: 409,
    ALREADY_JOINED: 409,
    INSUFFICIENT_FUNDS: 402,
    SAME_DEVICE: 403,
    NOT_CREATOR: 403,
    NOT_PARTICIPANT: 403,
    NOT_STARTED: 409,
    NOT_READY: 409,
    ALREADY_STARTED: 409,
    NOT_ENOUGH_PLAYERS: 409,
    NOT_COMPLETED: 409,
    START_FAILED: 502,
    NO_SHOW_NOT_DUE: 409,
    PARTNER_ACCOUNT: 403,
    // Private friend challenge (Wave 6).
    NOT_INVITED: 403,
    NOT_FRIENDS: 403,
    BAD_INVITEE: 400,
    PRIVATE_CATEGORY: 400,
    PRIVATE_PENDING: 409,
    NOT_INVITEE: 403,
    LEVEL_WINDOW: 403,
    TIER_BLOCKED: 403
});

function sendOutcome(res, outcome) {
    if (!outcome.ok) {
        return res.status(STATUS_FOR_REASON[outcome.reason] || 400)
            .json({ success: false, error: outcome.reason, ...outcome });
    }
    return res.json({ success: true, ...outcome, ok: undefined });
}

function clientIp(req) {
    const forwarded = req.headers["x-forwarded-for"];
    if (typeof forwarded === "string" && forwarded.length > 0) {
        return forwarded.split(",")[0].trim();
    }
    return req.ip || null;
}

// Post the Global Chat card for a challenge event, then tell
// the room. Best-effort by design: a card that cannot be
// posted (or announced, when no socket is bound) must never
// fail a challenge the server already accepted.
async function announceChallengeCard(chatService, challenge, event) {
    if (!chatService ||
        typeof chatService.postChallengeMessage !== "function" ||
        !challenge) {
        return;
    }
    // Wave 6: a private challenge gets no Global Chat card -
    // it would announce a seat only the invitee may take.
    // ChatService refuses one too (second lock).
    if (challenge.isPrivate || challenge.invitedUserId) {
        return;
    }
    try {
        const result = await chatService.postChallengeMessage({
            userId: challenge.creatorId,
            challenge,
            event
        });
        if (result.ok) {
            announceChatMessage(result.message);
        }
    } catch (error) {
        console.error("[challenges] chat card failed:", error);
    }
}

export function createChallengeRouter(
    { service, chatService, notifications } = {}) {
    const challengeService = service ||
        new ChallengeService(undefined, { notifications });

    const router = express.Router();

    // ---- the board: open challenges, expiry swept first ----

    router.get("/", authenticate, async (req, res) => {
        try {
            const board = await challengeService.getBoard(req.userId);
            return res.json({ success: true, challenges: board.challenges });
        } catch (error) {
            console.error("[challenges] board failed:", error);
            return res.status(500)
                .json({ success: false, error: "BOARD_FAILED" });
        }
    });

    router.get("/mine", authenticate, async (req, res) => {
        try {
            const mine = await challengeService.getMine(req.userId);
            return res.json({ success: true,
                challenges: mine.challenges, stats: mine.stats });
        } catch (error) {
            console.error("[challenges] mine failed:", error);
            return res.status(500)
                .json({ success: false, error: "MINE_FAILED" });
        }
    });

    router.get("/:id", authenticate, async (req, res) => {
        if (!UUID_PATTERN.test(req.params.id)) {
            return res.status(404)
                .json({ success: false, error: "NOT_FOUND" });
        }
        try {
            const outcome = await challengeService.getChallenge(
                req.params.id, req.userId);
            return sendOutcome(res, outcome);
        } catch (error) {
            console.error("[challenges] detail failed:", error);
            return res.status(500)
                .json({ success: false, error: "DETAIL_FAILED" });
        }
    });

    router.post("/", authenticate, async (req, res) => {
        const { category, entryFeeUnits, size, invitedUserId, venueId } =
            req.body || {};
        try {
            if (Number(entryFeeUnits) !== 0) {
                const eligibility =
                    await requireRealMoneyEligibility(
                        req.userId, MONEY_ACTION.CHALLENGE_ENTRY);
                if (!eligibility.allowed) {
                    return res.status(503).json({
                        success: false,
                        error: "COMPLIANCE_NOT_AVAILABLE",
                        reasons: eligibility.reasons
                    });
                }
            }

            const outcome = await challengeService.create({
                creatorId: req.userId,
                category,
                entryFeeUnits,
                size: size === undefined ? null : size,
                // Private invite (Wave 6): an id the service
                // verifies (exists, accepted friend, guards);
                // absent/null = open board challenge.
                invitedUserId: invitedUserId === undefined
                    ? null : invitedUserId,
                // The table it's played at (a look). The service
                // knows the sixteen and refuses anything else.
                venueId: venueId === undefined ? null : venueId,
                ipAddress: clientIp(req),
                userAgent: req.get("user-agent") || null
            });
            if (outcome.ok) {
                await announceChallengeCard(chatService,
                    outcome.challenge, "created");
            }
            return sendOutcome(res, outcome);
        } catch (error) {
            console.error("[challenges] create failed:", error);
            return res.status(500)
                .json({ success: false, error: "CREATE_FAILED" });
        }
    });

    router.post("/:id/join", authenticate, async (req, res) => {
        try {
            // Gate only a join that could actually escrow: a
            // visible, open, paid challenge this caller may
            // join. Every other shape falls through to the
            // service's own verdict (NOT_INVITED, NOT_OPEN,
            // ALREADY_JOINED, NOT_FOUND), which moves no money.
            const existing = await challengeService.getChallenge(
                req.params.id, req.userId);
            if (existing.ok && existing.challenge.canJoin &&
                Number(existing.challenge.entryFeeUnits) !== 0) {
                const eligibility =
                    await requireRealMoneyEligibility(
                        req.userId, MONEY_ACTION.CHALLENGE_ENTRY);
                if (!eligibility.allowed) {
                    return res.status(503).json({
                        success: false,
                        error: "COMPLIANCE_NOT_AVAILABLE",
                        reasons: eligibility.reasons
                    });
                }
            }
            const outcome = await challengeService.join({
                challengeId: req.params.id,
                userId: req.userId,
                ipAddress: clientIp(req),
                userAgent: req.get("user-agent") || null
            });
            if (outcome.ok && outcome.started) {
                await announceChallengeCard(chatService,
                    outcome.challenge, "filled");
            }
            return sendOutcome(res, outcome);
        } catch (error) {
            console.error("[challenges] join failed:", error);
            return res.status(500)
                .json({ success: false, error: "JOIN_FAILED" });
        }
    });

    router.post("/:id/cancel", authenticate, async (req, res) => {
        try {
            const outcome = await challengeService.cancel({
                challengeId: req.params.id,
                userId: req.userId
            });
            return sendOutcome(res, outcome);
        } catch (error) {
            console.error("[challenges] cancel failed:", error);
            return res.status(500)
                .json({ success: false, error: "CANCEL_FAILED" });
        }
    });

    router.post("/:id/decline", authenticate, async (req, res) => {
        try {
            const outcome = await challengeService.decline({
                challengeId: req.params.id,
                userId: req.userId
            });
            return sendOutcome(res, outcome);
        } catch (error) {
            console.error("[challenges] decline failed:", error);
            return res.status(500)
                .json({ success: false, error: "DECLINE_FAILED" });
        }
    });

    router.post("/:id/start", authenticate, async (req, res) => {
        try {
            const outcome = await challengeService.start({
                challengeId: req.params.id,
                userId: req.userId
            });
            return sendOutcome(res, outcome);
        } catch (error) {
            console.error("[challenges] start failed:", error);
            return res.status(500)
                .json({ success: false, error: "START_FAILED" });
        }
    });

    router.post("/:id/enter", authenticate, async (req, res) => {
        try {
            const outcome = await challengeService.enterTable({
                challengeId: req.params.id,
                userId: req.userId
            });
            return sendOutcome(res, outcome);
        } catch (error) {
            console.error("[challenges] enter failed:", error);
            return res.status(500)
                .json({ success: false, error: "ENTER_FAILED" });
        }
    });

    router.post("/:id/no-show", authenticate, async (req, res) => {
        try {
            const outcome = await challengeService.resolveNoShow({
                challengeId: req.params.id,
                userId: req.userId
            });
            return sendOutcome(res, outcome);
        } catch (error) {
            console.error("[challenges] no-show failed:", error);
            return res.status(500)
                .json({ success: false, error: "NO_SHOW_FAILED" });
        }
    });

    router.post("/:id/rematch", authenticate, async (req, res) => {
        try {
            // As join: gate only a rematch that could escrow
            // (a completed paid challenge, caller seated in
            // it); other shapes keep the service verdict.
            const existing = await challengeService.getChallenge(
                req.params.id, req.userId);
            if (existing.ok &&
                existing.challenge.status === "COMPLETED" &&
                existing.challenge.viewerRole !== null &&
                Number(existing.challenge.entryFeeUnits) !== 0) {
                const eligibility =
                    await requireRealMoneyEligibility(
                        req.userId, MONEY_ACTION.CHALLENGE_ENTRY);
                if (!eligibility.allowed) {
                    return res.status(503).json({
                        success: false,
                        error: "COMPLIANCE_NOT_AVAILABLE",
                        reasons: eligibility.reasons
                    });
                }
            }
            const outcome = await challengeService.rematch({
                challengeId: req.params.id,
                userId: req.userId
            });
            if (outcome.ok) {
                await announceChallengeCard(chatService,
                    outcome.challenge, "created");
            }
            return sendOutcome(res, outcome);
        } catch (error) {
            console.error("[challenges] rematch failed:", error);
            return res.status(500)
                .json({ success: false, error: "REMATCH_FAILED" });
        }
    });

    return router;
}

export default createChallengeRouter;
