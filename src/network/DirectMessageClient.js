import { authedRequest } from "./authedRequest.js";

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

// Step503: shared 401 refresh-retry (authedRequest).
function request(path, options = {}) {
    return authedRequest(path, options);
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
