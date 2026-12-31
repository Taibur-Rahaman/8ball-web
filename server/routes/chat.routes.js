import express from "express";
import authenticate from "../middleware/authenticate.js";
import { requirePlatformAdmin, isPlatformAdmin } from "../auth/PlatformAdminAuthority.js";
import pool from "../config/database.js";
import { HostChatbotService } from "../services/HostChatbotService.js";
const hostChatbot = new HostChatbotService();
import { announceChatMessage, announceMessageHidden, announceSlowMode } from "../net/chatNotifier.js";
import {
    compareReportedMessages,
    normalizeReportReviewLimit,
    normalizeReportReviewOffset,
    normalizeReportReviewScope,
    normalizeReportReviewClubId
} from "../services/ChatService.js";

// ============================================================
// /api/chat (2026-12-12, Phase 1 - Global Chat; moderation
// 2026-12-13, plan P5)
// ============================================================
//
//   GET  /api/chat/global          last 50 messages + slowMode
//   POST /api/chat/global          { text } - post one message
//   POST /api/chat/global/winning-card { matchId, hideAmount }
//                                  - §6 winning card, winner-only
//   POST /api/chat/global/:messageId/report { reason? }
//   GET  /api/chat/blocks          my block list (usernames)
//   POST /api/chat/blocks          { username } - block a player
//   DELETE /api/chat/blocks/:username - unblock a player
//   POST /api/chat/admin/slow-mode { enabled } - admin toggle
//   POST /api/chat/admin/mute      { userId, minutes } - admin
//   POST /api/chat/admin/unmute    { userId } - admin
//   GET  /api/chat/admin/reports?limit=&offset=&scope=&clubId=
//                                - admin, read-only
//                                  reported-messages review
//                                  queue, Global + club
//                                  merged (Step 201;
//                                  paging/scope Step 207;
//                                  per-club filter Step 209;
//                                  &includeClubs=1 adds the
//                                  club picker list Step 211)
//
// Every route is behind authenticate and acts for req.userId,
// the verified token's subject. No player route reads a user
// id from the body - block / unblock take a username (unique
// case-insensitively), and a report takes the message id from
// the public shape. The two admin routes are the exception:
// an admin names the target by id, as the slow-mode guard
// already names an admin by authority, not by body. Nothing
// here touches money; a chat row is a name and 200 characters
// of text.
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
// can never appear on the sender's own screen. A report that
// hides a message announces the hide the same way, so a
// client that already rendered it removes it.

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
    LEVEL_GATE: 403,
    NEW_ACCOUNT_LIMIT: 429,
    DUPLICATE: 409,
    ALREADY_REPORTED: 409,
    RATE_LIMITED: 429,
    MUTED: 429,
    PLAYER_NOT_FOUND: 404,
    MESSAGE_NOT_FOUND: 404,
    CANNOT_REPORT_OWN: 400,
    CANNOT_REPORT: 400,
    CANNOT_BLOCK_SELF: 400,
    INVALID_REASON: 400,
    INVALID_MUTE: 400,
    INVALID_MATCH: 400,
    MATCH_NOT_FOUND: 404,
    NOT_WINNER: 403,
    ALREADY_POSTED: 409,
    UNAVAILABLE: 503
});

export function createChatRouter(
    { chatService, clubService = null, db = pool,
        getOnlineCount = null, aiHost = null } = {}) {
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
        if (typeof result.minLevel === "number") {
            body.minLevel = result.minLevel;
        }
        return res.status(STATUS[result.error] || 400).json(body);
    }

    router.get("/global", guarded(async (req, res) => {
        // Step456B AI Host welcome for REST-only readers,
        // same once-per-cooldown clock the socket join
        // uses; posted before history is read so it is in
        // the page, announced for the live room. Best
        // effort: a host failure never fails history.
        if (aiHost) {
            try {
                const welcome = await aiHost.maybeWelcome();
                if (welcome) {
                    announceChatMessage(welcome, {});
                }
            } catch { /* host is best-effort */ }
        }
        const { messages, slowMode, canPost, minLevel, level } =
            await chatService.listRecent({ viewerId: req.userId });
        res.set("Cache-Control", "no-store");
        // Step353 batch4: real live-socket count for the
        // chat header ("38 here now"); null when unwired,
        // never a guessed number.
        const onlineCount = typeof getOnlineCount === "function"
            ? getOnlineCount() : null;
        return res.json({
            success: true, messages, slowMode, canPost,
            minLevel, level,
            onlineCount: Number.isInteger(onlineCount) &&
                    onlineCount >= 0 ? onlineCount : null
        });
    }));

    // Step491 disclosed AI Host chatbot: fixed replies,
    // rate-limited (429), never echoes user text.
    router.post("/host/ask", guarded(async (req, res) => {
        const out = hostChatbot.ask(req.userId, req.body && req.body.text);
        if (!out) return res.status(429).json({ success: false, error: "RATE_LIMITED" });
        return res.json({ success: true, data: out });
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
        // Announced to the room (including the sender), except
        // a viewer who blocked this author. The database row is
        // the source of truth; a client that missed the emit
        // refetches on entry.
        announceChatMessage(result.message, {
            authorUserId: req.userId
        });
        // Step456B AI Host reply, same rule as the socket
        // path: accepted message only, addressed/help
        // intent only, rate-limited in the service. The
        // reply rides the room announce; a REST-only sender
        // sees it on the next history fetch.
        if (aiHost && result.message.kind === "message") {
            try {
                const reply = await aiHost.maybeReply({
                    userId: req.userId,
                    text: result.message.body
                });
                if (reply) {
                    announceChatMessage(reply, {});
                }
            } catch { /* host is best-effort */ }
        }
        res.set("Cache-Control", "no-store");
        return res.json({ success: true, message: result.message });
    }));

    // §6 winning card: the winner posts their settled match to
    // Global Chat, 1 per match. The body names only the match
    // and the hide-amount choice - winner, masked opponent and
    // amount are re-derived server-side in ChatService.
    router.post("/global/winning-card", guarded(async (req, res) => {
        const result = await chatService.postWinningCardMessage({
            userId: req.userId,
            matchId: req.body && req.body.matchId,
            hideAmount: Boolean(req.body && req.body.hideAmount)
        });
        if (!result.ok) {
            return refusal(res, result);
        }
        announceChatMessage(result.message, {});
        res.set("Cache-Control", "no-store");
        return res.json({ success: true, message: result.message });
    }));

    // Report one message. The reporter is the token's subject;
    // the message is named by its public id. A report that
    // hides the message announces the hide, so clients that
    // already rendered it remove it live.
    router.post("/global/:messageId/report", guarded(async (req, res) => {
        const result = await chatService.reportMessage({
            reporterId: req.userId,
            messageId: req.params.messageId,
            reason: req.body && req.body.reason
        });
        if (!result.ok) {
            return refusal(res, result);
        }
        if (result.newlyHidden) {
            announceMessageHidden(req.params.messageId);
        }
        res.set("Cache-Control", "no-store");
        return res.json({
            success: true,
            reportCount: result.reportCount,
            hidden: result.hidden
        });
    }));

    // Block list: usernames only, newest first. No user id in
    // the response, and none in the request either - block and
    // unblock take the username the player sees in the chat.
    router.get("/blocks", guarded(async (req, res) => {
        const { blocks } = await chatService.listBlocks(req.userId);
        res.set("Cache-Control", "no-store");
        return res.json({ success: true, blocks });
    }));

    router.post("/blocks", guarded(async (req, res) => {
        const result = await chatService.blockUser({
            blockerId: req.userId,
            username: req.body && req.body.username
        });
        if (!result.ok) {
            return refusal(res, result);
        }
        res.set("Cache-Control", "no-store");
        return res.json({
            success: true,
            blocked: true,
            alreadyBlocked: result.alreadyBlocked,
            username: result.username
        });
    }));

    router.delete("/blocks/:username", guarded(async (req, res) => {
        const result = await chatService.unblockUser({
            blockerId: req.userId,
            username: req.params.username
        });
        if (!result.ok) {
            return refusal(res, result);
        }
        res.set("Cache-Control", "no-store");
        return res.json({
            success: true,
            blocked: false,
            username: result.username
        });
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

    // Admin mute: PLATFORM_ADMIN only, same guard as slow
    // mode. The target is named by id (an admin names a
    // player; a player route never does). The mute lands in
    // chat_mutes, so postMessage enforces it on the REST and
    // the socket path alike - there is no second code path to
    // drift. Minutes are 1..1440; unmute expires the row in
    // place and keeps the count.
    router.post(
        "/admin/mute",
        requirePlatformAdmin({
            check: (userId) => isPlatformAdmin(userId, { db })
        }),
        guarded(async (req, res) => {
            const result = await chatService.adminMute({
                userId: req.body && req.body.userId,
                minutes: req.body && req.body.minutes
            });
            if (!result.ok) {
                return refusal(res, result);
            }
            res.set("Cache-Control", "no-store");
            return res.json({
                success: true,
                mutedUntil: result.mutedUntil,
                muteCount: result.muteCount
            });
        })
    );

    router.post(
        "/admin/unmute",
        requirePlatformAdmin({
            check: (userId) => isPlatformAdmin(userId, { db })
        }),
        guarded(async (req, res) => {
            const result = await chatService.adminUnmute({
                userId: req.body && req.body.userId
            });
            if (!result.ok) {
                return refusal(res, result);
            }
            res.set("Cache-Control", "no-store");
            return res.json({
                success: true,
                muted: result.muted,
                muteCount: result.muteCount
            });
        })
    );

    // Reported-messages review queue (Step 201): the staff
    // read surface Global reports (chat_reports +
    // hidden_at, migration 055) and club reports (Step 187,
    // ephemeral in-memory) never had. PLATFORM_ADMIN only,
    // the same guard as admin mute. Read-only - there is no
    // unhide/delete/dismiss action here, deliberately.
    // Pagination + scope (Step 207): limit (default 50,
    // max 100), offset (default 0, max 10000) and scope
    // (all|global|club) all clamp/normalise like the
    // neighbouring list reads - a garbled value reads as
    // its default, never a 400, never unbounded. Paging is
    // over the MERGED sorted queue, not per source: each
    // in-scope half is fetched at offset+limit+1 (a page
    // could come entirely from one scope, and the +1 row
    // proves hasMore without an expensive total count),
    // then merged, ordered most-reports-first then
    // most-recent (compareReportedMessages), and sliced
    // [offset, offset+limit). A scope filter fetches only
    // that half. Rows are the hand-built allowlist shape:
    // no reporter or author id, no email/balance/hidden
    // point. Without a clubService (bare test wiring) the
    // club half is empty - fail-closed, never invented
    // rows. Club reports remain ephemeral (lost on
    // restart). Response keeps { success, reports, limit }
    // and adds { offset, scope, hasMore }.
    // Per-club filter (Step 209): an optional clubId
    // (a club UUID) restricts the queue to that club's
    // rows only - it implies scope=club whatever scope
    // says, Global is not fetched, and the filter is
    // applied inside ClubService before its bounded
    // slice, so paging/hasMore stay exact under it. The
    // response then also echoes { clubId } (scope echoes
    // "club"). A garbled clubId (not a UUID, oversized,
    // repeated) answers an empty club queue with
    // clubId: null and runs no fetch - never a 400/500,
    // and never silently widened to the whole queue the
    // way a garbled scope reads as "all". No clubId (or
    // empty) is exactly the Step 207 response, with no
    // clubId key at all.
    router.get(
        "/admin/reports",
        requirePlatformAdmin({
            check: (userId) => isPlatformAdmin(userId, { db })
        }),
        guarded(async (req, res) => {
            const query = req.query || {};
            const limit = normalizeReportReviewLimit(
                query.limit);
            const offset = normalizeReportReviewOffset(
                query.offset);
            const requestedScope =
                normalizeReportReviewScope(query.scope);
            const clubFilter =
                normalizeReportReviewClubId(query.clubId);
            const filtered = clubFilter.clubId !== null ||
                clubFilter.invalid;
            // A clubId filter (valid or garbled) is a
            // club-scope read; scope cannot widen it.
            const scope = filtered
                ? "club" : requestedScope;
            const fetchLimit = offset + limit + 1;
            const global = scope === "club"
                ? { reports: [] }
                : await chatService.listReportedMessages(
                    { fetchLimit });
            const club = !clubFilter.invalid &&
                    scope !== "global" && clubService &&
                    typeof clubService
                        .listReportedChatMessages ===
                        "function"
                ? await clubService
                    .listReportedChatMessages({
                        fetchLimit,
                        clubId: clubFilter.clubId
                    })
                : { reports: [] };
            const merged = [
                ...(global.reports || []),
                ...(club.reports || [])
            ].sort(compareReportedMessages);
            const reports = merged.slice(
                offset, offset + limit);
            const hasMore = merged.length > offset + limit;
            res.set("Cache-Control", "no-store");
            const body = {
                success: true, reports, limit,
                offset, scope, hasMore
            };
            if (filtered) {
                body.clubId = clubFilter.clubId;
            }
            // Club picker list (Step 211): additive and
            // opt-in - only an explicit includeClubs=1
            // (or true) adds { clubs }, so every existing
            // response is byte-for-byte the Step 209 one.
            // Same admin guard; rows are the allowlisted
            // { clubId, label, reportCount,
            // reportedMessageCount } shape - no reporter/
            // author id, no message body. Without a
            // clubService the list is empty, fail-closed.
            const includeClubs =
                query.includeClubs === "1" ||
                query.includeClubs === "true";
            if (includeClubs) {
                body.clubs = clubService &&
                        typeof clubService
                            .listReportedChatClubs ===
                            "function"
                    ? (await clubService
                        .listReportedChatClubs()).clubs || []
                    : [];
            }
            return res.json(body);
        })
    );

    return router;
}

export default createChatRouter;
