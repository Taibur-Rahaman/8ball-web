import { API_BASE } from "./apiConfig.js";
import AuthClient from "./AuthClient.js";

// ============================================================
// NOTIFICATION CLIENT (2026-12-13, plan P5)
// ============================================================
//
// GET /api/notifications and the two mark-read POSTs. Every
// call acts as the signed-in player - the server takes who you
// are from the token, and nothing here sends a user id.
//
// Live notifications arrive on the socket
// (notification:new), not through this client: the client only
// fetches the list on entry and marks read. Same {ok, ...}
// result and never-throw contract as ChatClient, so a caller
// that handles one handles this.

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
                reason: (payload && payload.error) || "REQUEST_FAILED"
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

const NotificationClient = {

    /** Newest first, with the unread count for the badge. */
    list() {
        return request("/api/notifications");
    },

    /** Mark one notification read. */
    markRead(id) {
        return request(
            `/api/notifications/${encodeURIComponent(id)}/read`,
            { method: "POST" });
    },

    /** Mark all of the player's notifications read. */
    markAllRead() {
        return request("/api/notifications/read-all",
            { method: "POST" });
    }

};

export default NotificationClient;
