import { API_BASE } from "./apiConfig.js";
import AuthClient from "./AuthClient.js";

// ============================================================
// DIRECT MESSAGE CLIENT (2026-12-17, migration 078)
// ============================================================
//
// /api/dm: conversations, one thread, send, mark read,
// report. The other player is named by USERNAME - no user id
// crosses the wire in either direction. Live messages arrive
// on the socket (dm:message, recipient's room only); this
// client fetches on entry and sends. Same {ok, ...}
// never-throw contract as ChatClient.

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

const name = (username) =>
    encodeURIComponent(String(username || ""));

const DirectMessageClient = {

    /** { conversations, unreadCount } newest first. */
    listConversations() {
        return request("/dm/conversations");
    },

    /** { username, messages } oldest first. */
    getThread(username) {
        return request(
            `/dm/conversations/${name(username)}/messages`);
    },

    /** Send one DM. The server decides; see the service. */
    send(username, text) {
        return request(
            `/dm/conversations/${name(username)}/messages`,
            { method: "POST", body: { text } });
    },

    /** Mark everything this friend sent me read. */
    markRead(username) {
        return request(
            `/dm/conversations/${name(username)}/read`,
            { method: "POST" });
    },

    /** Report one DM I received. One report per message. */
    reportMessage(messageId, reason) {
        return request(
            `/dm/messages/${encodeURIComponent(messageId)}/report`,
            {
                method: "POST",
                body: reason ? { reason } : {}
            });
    }

};

export default DirectMessageClient;
