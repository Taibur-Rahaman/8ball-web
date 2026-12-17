import { API_BASE } from "./apiConfig.js";
import { authedRequest } from "./authedRequest.js";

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

// The 401 refresh-retry lives in authedRequest.js: the access
// token lives 15 minutes, and a friends list or search opened
// after it aged out used to come back empty while signed in.
const request = (path, options) => authedRequest(path, options);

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
