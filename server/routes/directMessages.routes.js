import express from "express";
import authenticate from "../middleware/authenticate.js";
import { announceDirectMessage }
    from "../net/directMessageNotifier.js";

// ============================================================
// /api/dm (2026-12-17, migration 078) - friend private DMs
// ============================================================
//
//   GET  /api/dm/conversations
//        my conversations with accepted friends, newest
//        first, + total unreadCount
//   GET  /api/dm/conversations/:username/messages
//        one thread, oldest first (does not mark read)
//   POST /api/dm/conversations/:username/messages { text }
//        send; announced live to the recipient's user room
//   POST /api/dm/conversations/:username/read
//        mark everything they sent me read
//   POST /api/dm/messages/:messageId/report { reason? }
//        recipient-only report (see DirectMessageService)
//
// Every route is behind authenticate and acts for req.userId,
// the verified token's subject. The other player is named by
// USERNAME, never an id - no user id crosses the wire in
// either direction (the friends list already shows names;
// ids it carries are for accept/remove/gift, not for DM).
// Non-friend is 403 NOT_FRIENDS, unknown name 404, blocked
// either way 403 CANNOT_MESSAGE (direction never revealed),
// muted 429 MUTED. Nothing here touches money.

const STATUS = Object.freeze({
    UNAUTHENTICATED: 401,
    INVALID_MESSAGE: 400,
    EMPTY_MESSAGE: 400,
    MESSAGE_TOO_LONG: 400,
    LINKS_NOT_ALLOWED: 400,
    WALLET_ADDRESS_NOT_ALLOWED: 400,
    PAYMENT_OFFER_NOT_ALLOWED: 400,
    PROFANITY: 400,
    CANNOT_MESSAGE_SELF: 400,
    CANNOT_REPORT_OWN: 400,
    INVALID_REASON: 400,
    NOT_FRIENDS: 403,
    CANNOT_MESSAGE: 403,
    PLAYER_NOT_FOUND: 404,
    MESSAGE_NOT_FOUND: 404,
    ALREADY_REPORTED: 409,
    RATE_LIMITED: 429,
    MUTED: 429,
    UNAVAILABLE: 503
});

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createDirectMessagesRouter(
    { directMessageService } = {}) {
    if (!directMessageService) {
        throw new Error(
            "createDirectMessagesRouter needs a directMessageService.");
    }

    const router = express.Router();

    router.use(authenticate);

    const guarded = (handler) => async (req, res) => {
        try {
            return await handler(req, res);
        } catch (error) {
            console.error(
                "[dm] request failed: " + (error && error.message));
            return res.status(503).json({
                success: false,
                error: "UNAVAILABLE"
            });
        }
    };

    function refusal(res, result) {
        const body = { success: false, error: result.error };
        if (typeof result.retryAfterMs === "number") {
            body.retryAfterMs = result.retryAfterMs;
        }
        return res.status(STATUS[result.error] || 400).json(body);
    }

    router.get("/conversations", guarded(async (req, res) => {
        const result = await directMessageService
            .listConversations(req.userId);
        res.set("Cache-Control", "no-store");
        return res.json({
            success: true,
            conversations: result.conversations,
            unreadCount: result.unreadCount
        });
    }));

    router.get(
        "/conversations/:username/messages",
        guarded(async (req, res) => {
            const result = await directMessageService.listThread({
                userId: req.userId,
                username: req.params.username
            });
            if (!result.ok) return refusal(res, result);
            res.set("Cache-Control", "no-store");
            return res.json({
                success: true,
                username: result.username,
                messages: result.messages
            });
        }));

    router.post(
        "/conversations/:username/messages",
        guarded(async (req, res) => {
            const result = await directMessageService.sendMessage({
                userId: req.userId,
                username: req.params.username,
                text: req.body && req.body.text
            });
            if (!result.ok) return refusal(res, result);
            // Live to the recipient's tabs only. The row is
            // already stored; a missed emit is healed by the
            // refetch on entry. recipientId never leaves here.
            announceDirectMessage(result.recipientId, {
                username: result.senderUsername,
                message: { ...result.message, mine: false }
            });
            res.set("Cache-Control", "no-store");
            return res.json({
                success: true,
                message: result.message
            });
        }));

    router.post(
        "/conversations/:username/read",
        guarded(async (req, res) => {
            const result = await directMessageService.markRead({
                userId: req.userId,
                username: req.params.username
            });
            if (!result.ok) return refusal(res, result);
            res.set("Cache-Control", "no-store");
            return res.json({ success: true, marked: result.marked });
        }));

    router.post(
        "/messages/:messageId/report",
        guarded(async (req, res) => {
            if (!UUID_PATTERN.test(req.params.messageId)) {
                return res.status(404).json({
                    success: false,
                    error: "MESSAGE_NOT_FOUND"
                });
            }
            const result = await directMessageService.reportMessage({
                reporterId: req.userId,
                messageId: req.params.messageId,
                reason: req.body && req.body.reason
            });
            if (!result.ok) return refusal(res, result);
            res.set("Cache-Control", "no-store");
            return res.json({
                success: true,
                reportCount: result.reportCount
            });
        }));

    return router;
}

export default createDirectMessagesRouter;
