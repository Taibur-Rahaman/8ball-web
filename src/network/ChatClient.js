import { API_BASE } from "./apiConfig.js";
import AuthClient from "./AuthClient.js";

// ============================================================
// CHAT CLIENT (2026-12-12, Phase 1 - Global Chat)
// ============================================================
//
// GET /api/chat/global and POST /api/chat/global. Every call
// acts as the signed-in player - the server takes who you are
// from the token, and nothing here sends a user id.
//
// Live messages arrive on the socket (chat:message), not
// through this client: the client only fetches history on
// entry and posts when there is no socket. Same {ok, ...}
// result and never-throw contract as FriendsClient, so a
// caller that handles one handles this.

const REQUEST_TIMEOUT_MS = 15000;

async function request(path, { method = "GET", body } = {}) {

    const token = AuthClient.accessToken;

    if (!token) {
        return { ok: false, reason: "UNAUTHENTICATED" };
    }

    const controller = typeof AbortController !== "undefined"
        ? new AbortController()
        : null;

    const timer = controller
        ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
        : null;

    try {

        const response = await fetch(`${API_BASE}${path}`, {
            method,
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${token}`
            },
            body: body ? JSON.stringify(body) : undefined,
            signal: controller ? controller.signal : undefined
        });

        const payload = await response.json().catch(() => null);

        if (!response.ok || !payload || !payload.success) {
            return {
                ok: false,
                status: response.status,
                reason: (payload && payload.error) || "REQUEST_FAILED",
                retryAfterMs: payload && payload.retryAfterMs
            };
        }

        return { ok: true, ...payload };

    } catch (error) {

        return {
            ok: false,
            reason: error && error.name === "AbortError"
                ? "TIMEOUT"
                : "NETWORK"
        };

    } finally {

        if (timer) {
            clearTimeout(timer);
        }

    }

}

const ChatClient = {

    /** Last 50 messages of the last 24 hours, oldest first. */
    getHistory() {
        return request("/chat/global");
    },

    /** Post one message. The server decides; see ChatService. */
    send(text) {
        return request("/chat/global", {
            method: "POST",
            body: { text }
        });
    },

    /** §6 winning card: post my settled win to Global Chat.
     *  Winner-only, 1 per match; the server re-derives the
     *  masked opponent and amount - only the match id and the
     *  hide-amount choice cross the wire. */
    /** Step501 restored disclosed AI Host chatbot (fixed replies). */
    askHost(text) {
        return request("/chat/host/ask", {
            method: "POST", body: { text }
        });
    },

    postWinningCard(matchId, hideAmount) {
        return request("/chat/global/winning-card", {
            method: "POST",
            body: { matchId, hideAmount: Boolean(hideAmount) }
        });
    },

    /** Admin only, read-only (Step 201/203): the reported-
     *  messages review queue, Global + club merged, most
     *  distinct reporters first. The server refuses
     *  non-admins with 403 NOT_PLATFORM_ADMIN - that refusal
     *  is also how the UI knows to keep the entry hidden.
     *  Step 207 paging/scope: listAdminReports(limit, offset,
     *  scope) or listAdminReports({ limit, offset, scope });
     *  the bare and limit-only calls (incl. the main3d
     *  limit=1 probe) keep their exact meaning. The server
     *  clamps/normalises every value.
     *  Step 209 per-club filter: a fourth clubId argument
     *  (or clubId in the object form) restricts the queue
     *  to that club only - it implies scope=club on the
     *  server. No clubId sends no clubId param at all, so
     *  existing calls keep their exact URL. */
    listAdminReports(limit = 50, offset = 0, scope = "all",
            clubId = null) {
        if (limit && typeof limit === "object") {
            ({ limit = 50, offset = 0, scope = "all",
                clubId = null } = limit);
        }
        const club = clubId === null ||
                clubId === undefined
            ? "" : String(clubId).trim();
        return request(
            `/chat/admin/reports?limit=${
                encodeURIComponent(limit)}` +
            `&offset=${encodeURIComponent(offset)}` +
            `&scope=${encodeURIComponent(scope)}` +
            (club === ""
                ? ""
                : `&clubId=${encodeURIComponent(club)}`));
    },

    /** Admin only (Step 211): clubs that currently have
     *  reported messages, for the review picker -
     *  { clubId, label, reportCount,
     *  reportedMessageCount }, most reports first. Rides
     *  the Step 201 endpoint with includeClubs=1; the
     *  reports page in that response is ignored here. */
    listAdminReportClubs() {
        return request(
            "/chat/admin/reports?limit=1&offset=0" +
            "&scope=club&includeClubs=1");
    },

    /** Admin only: slow mode on/off. */
    setSlowMode(enabled) {
        return request("/chat/admin/slow-mode", {
            method: "POST",
            body: { enabled: Boolean(enabled) }
        });
    },

    /** Report one message. One report per reporter per
     *  message; a message auto-hides after 3 distinct
     *  reporters. `reason` is optional, max 200 characters. */
    reportMessage(messageId, reason) {
        return request(
            `/chat/global/${encodeURIComponent(messageId)}/report`,
            {
                method: "POST",
                body: reason ? { reason } : {}
            });
    },

    /** Report one club-chat message (Step 187). Same rule
     *  as Global Chat - one report per reporter per
     *  message, auto-hide after 3 distinct reporters - but
     *  members only: the server checks membership before
     *  it looks the message up. `reason` is optional, max
     *  200 characters. */
    reportClubMessage(clubId, messageId, reason) {
        return request(
            `/clubs/${encodeURIComponent(clubId)}` +
            `/chat/${encodeURIComponent(messageId)}/report`,
            {
                method: "POST",
                body: reason ? { reason } : {}
            });
    },

    /** Block a player by username (the name the chat shows).
     *  No user id ever crosses the wire for a block. */
    blockUser(username) {
        return request("/chat/blocks", {
            method: "POST",
            body: { username }
        });
    },

    /** Unblock a player by username. */
    unblockUser(username) {
        return request(
            `/chat/blocks/${encodeURIComponent(username)}`,
            { method: "DELETE" });
    },

    /** My block list: usernames only, newest first. */
    listBlocks() {
        return request("/chat/blocks");
    }

};

export default ChatClient;
