import { API_BASE } from "./apiConfig.js";
import AuthClient from "./AuthClient.js";

// ============================================================
// FRIENDS CLIENT (2026-12-07)
// ============================================================
//
// GET /api/friends, search, and the three writes: ask, accept,
// remove (which also declines and cancels). Every call acts as the
// signed-in player - the server takes who you are from the token,
// and nothing here sends a user id for yourself.
//
// Same {ok, ...} result and never-throw contract as ProfileClient
// and WalletClient, so a caller that handles one handles this.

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
                Authorization: `Bearer ${token}`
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

const id = (userId) => encodeURIComponent(String(userId || ""));

const FriendsClient = {

    /** { friends, incoming, outgoing, online } */
    getFriends() {
        return request("/friends");
    },

    /** Players whose name starts with `query`, with their relation. */
    search(query) {
        return request(
            `/friends/search?q=${encodeURIComponent(String(query || ""))}`);
    },

    /** Ask a player by username; accepts if they asked you first. */
    request(username) {
        return request("/friends/requests", {
            method: "POST",
            body: { username }
        });
    },

    accept(userId) {
        return request(`/friends/${id(userId)}/accept`, { method: "POST" });
    },

    /** Gift 50 Coins to this friend (once a day, transfer). */
    gift(userId) {
        return request(`/friends/${id(userId)}/gift`, { method: "POST" });
    },

    /** Unfriend, decline or cancel: the pair's row goes. */
    remove(userId) {
        return request(`/friends/${id(userId)}/remove`, { method: "POST" });
    },

    /** { enabled }: whether Facebook sign-in is switched on. */
    facebookStatus() {
        return request("/auth/facebook/status");
    },

    /**
     * Where to send the browser to connect Facebook to this account.
     * A plain navigation: the server reads the session cookie.
     */
    facebookConnectUrl() {
        return `${API_BASE}/auth/facebook/start?link=1`;
    }

};

export default FriendsClient;
