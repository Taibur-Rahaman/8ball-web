import { authedRequest } from "./authedRequest.js";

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

// Step503: shared 401 refresh-retry (authedRequest).
function request(path, options = {}) {
    return authedRequest(path, options);
}

const NotificationClient = {

    /** Newest first, with the unread count for the badge. */
    list() {
        return request("/notifications");
    },

    /** Mark one notification read. */
    markRead(id) {
        return request(
            `/notifications/${encodeURIComponent(id)}/read`,
            { method: "POST" });
    },

    /** Mark all of the player's notifications read. */
    markAllRead() {
        return request("/notifications/read-all",
            { method: "POST" });
    }

};

export default NotificationClient;
