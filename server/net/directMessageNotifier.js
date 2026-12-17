import { userRoom } from "./notificationNotifier.js";

// ============================================================
// DIRECT MESSAGE NOTIFIER - live delivery to one player
// ============================================================
//
// Same seam as chatNotifier / notificationNotifier: the REST
// route has no `io` of its own, so server.js pushes it in
// once at startup. A DM is announced to the RECIPIENT's own
// room (user:<id>, joined from the verified handshake in
// server.js) and nobody else's - every tab that player has
// open hears it, no other socket can.
//
// Unbound, announceDirectMessage is a no-op returning false:
// a missed announcement never fails a send, because the row
// is the source of truth and the client refetches the thread
// and conversation list on entry.
//
// Payload: { username, message } where username is the
// SENDER's name (the conversation the recipient opens) and
// message is the public shape (id, from, mine:false, body,
// createdAt, readAt). No user id ever leaves here.

let io = null;

/** Called once by server.js. */
export function bind(server) {
    io = server || null;
    return Boolean(io);
}

/** Test seam: forget the bound server. */
export function reset() {
    io = null;
}

export function isBound() {
    return Boolean(io);
}

export function announceDirectMessage(recipientId, payload) {
    if (!io || !recipientId || !payload || !payload.message) {
        return false;
    }
    io.to(userRoom(recipientId)).emit("dm:message", {
        username: payload.username || null,
        message: payload.message
    });
    return true;
}
