import express from "express";
import authenticate from "../middleware/authenticate.js";
import { requirePlatformAdmin, isPlatformAdmin } from "../auth/PlatformAdminAuthority.js";
import pool from "../config/database.js";
import { announceChatMessage, announceSlowMode } from "../net/chatNotifier.js";

// ============================================================
// /api/chat (2026-12-12, Phase 1 - Global Chat)
// ============================================================
//
//   GET  /api/chat/global          last 50 messages + slowMode
//   POST /api/chat/global          { text } - post one message
//   POST /api/chat/admin/slow-mode { enabled } - admin toggle
//
// Every route is behind authenticate and acts for req.userId,
// the verified token's subject. No route reads a user id from
// the body. Nothing here touches money; a chat row is a name
// and 200 characters of text.
//
// The limits live in ChatService, not here: the route is a
// thin shell that authenticates, calls the service, and
// announces an accepted message to the room. The socket path
// (server/socket/chatSocket.js) calls the same service, so a
// message sent either way is judged by exactly the same rules.
//
// A successful POST is announced, not echoed back as the
// source of truth: the client renders what the room hears,
// including its own message, so a message the server refused
// can never appear on the sender's own screen.

const STATUS = Object.freeze({
    UNAUTHENTICATED: 401,
    INVALID_MESSAGE: 400,
    EMPTY_MESSAGE: 400,
    MESSAGE_TOO_LONG: 400,
    LINKS_NOT_ALLOWED: 400,
    WALLET_ADDRESS_NOT_ALLOWED: 400,
    PAYMENT_OFFER_NOT_ALLOWED: 400,
    PROFANITY: 400,
    INVALID_KIND: 400,
    NEW_ACCOUNT: 403,
    NEW_ACCOUNT_LIMIT: 429,
    DUPLICATE: 409,
    RATE_LIMITED: 429,
    MUTED: 429,
    PLAYER_NOT_FOUND: 404,
    UNAVAILABLE: 503
});

export function createChatRouter({ chatService, db = pool } = {}) {
    if (!chatService) {
        throw new Error("createChatRouter needs a chatService.");
    }

    const router = express.Router();

    router.use(authenticate);

    const guarded = (handler) => async (req, res) => {
        try {
            return await handler(req, res);
        } catch (error) {
            console.error(
                "[chat] request failed: " + (error && error.message));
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

    router.get("/global", guarded(async (req, res) => {
        const { messages, slowMode } = await chatService.listRecent();
        res.set("Cache-Control", "no-store");
        return res.json({ success: true, messages, slowMode });
    }));

    router.post("/global", guarded(async (req, res) => {
        const result = await chatService.postMessage({
            userId: req.userId,
            text: req.body && req.body.text,
            kind: req.body && req.body.kind
        });
        if (!result.ok) {
            return refusal(res, result);
        }
        // Announced to the room (including the sender). The
        // database row is the source of truth; a client that
        // missed the emit refetches on entry.
        announceChatMessage(result.message);
        res.set("Cache-Control", "no-store");
        return res.json({ success: true, message: result.message });
    }));

    // Slow mode: 1 message / 10 sec instead of 1 / 3 sec.
    // Admin only (PLATFORM_ADMIN in user_authorities, same
    // guard as /api/admin). The toggle takes effect in the
    // service immediately; the announcement is a courtesy so
    // open clients can show the new limit.
    router.post(
        "/admin/slow-mode",
        requirePlatformAdmin({
            check: (userId) => isPlatformAdmin(userId, { db })
        }),
        guarded(async (req, res) => {
            const enabled = Boolean(req.body && req.body.enabled);
            const slowMode = chatService.setSlowMode(enabled);
            announceSlowMode(slowMode);
            res.set("Cache-Control", "no-store");
            return res.json({ success: true, slowMode });
        })
    );

    return router;
}

export default createChatRouter;
