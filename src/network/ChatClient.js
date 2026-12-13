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
        return request("/api/chat/global");
    },

    /** Post one message. The server decides; see ChatService. */
    send(text) {
        return request("/api/chat/global", {
            method: "POST",
            body: { text }
        });
    },

    /** Admin only: slow mode on/off. */
    setSlowMode(enabled) {
        return request("/api/chat/admin/slow-mode", {
            method: "POST",
            body: { enabled: Boolean(enabled) }
        });
    },

    /** Report one message. One report per reporter per
     *  message; a message auto-hides after 3 distinct
     *  reporters. `reason` is optional, max 200 characters. */
    reportMessage(messageId, reason) {
        return request(
            `/api/chat/global/${encodeURIComponent(messageId)}/report`,
            {
                method: "POST",
                body: reason ? { reason } : {}
            });
    },

    /** Block a player by username (the name the chat shows).
     *  No user id ever crosses the wire for a block. */
    blockUser(username) {
        return request("/api/chat/blocks", {
            method: "POST",
            body: { username }
        });
    },

    /** Unblock a player by username. */
    unblockUser(username) {
        return request(
            `/api/chat/blocks/${encodeURIComponent(username)}`,
            { method: "DELETE" });
    },

    /** My block list: usernames only, newest first. */
    listBlocks() {
        return request("/api/chat/blocks");
    }

};

export default ChatClient;
