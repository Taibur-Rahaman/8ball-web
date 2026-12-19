// ============================================================
// CLUB CHAT NOTIFIER - live auto-hide announce (Step 191)
// ============================================================
//
// Same pattern as chatNotifier / notificationNotifier: the
// REST report route (POST /api/clubs/:id/chat/:messageId/
// report) has no `io` of its own, and importing server.js to
// get one would be circular. server.js pushes `io` in here
// once at startup; the route asks this module to announce.
//
// ---- WHO HEARS IT ----
// One room per club - clubChatRoom() - which a socket joins
// only through server/socket/clubChatSocket.js, where the
// membership gate runs server-side against the verified
// handshake identity. A non-member never enters the room and
// hears nothing: no message id, no club activity, no hint
// the message existed.
//
// Join-time membership is not the whole story: a member who
// leaves or is kicked after joining would still sit in the
// room until disconnect. So server.js also registers a
// membership check here, and the announce re-verifies every
// socket in the room at emit time, skipping anyone who is
// no longer a member. Hides are rare (three distinct
// reporters), so the per-socket check costs nothing that
// matters. Single-node assumption, like chatNotifier: with
// no adapter, fetchSockets() sees every socket in the room.
// Unlike a chat message, a hide FAILS CLOSED: if the
// per-socket check cannot run, nothing is emitted rather
// than risk telling a non-member - the history fetch on
// next entry excludes the message anyway, which was the
// pre-Step-191 delivery path.
//
// ---- SILENT WHEN UNBOUND ----
// Unbound, announceClubMessageHidden is a no-op that returns
// false. A test importing the routes gets no emits and no
// crash, and a missed announcement can never fail a report:
// the store is the source of truth and every client
// refetches history on entry.
//
// ---- WHAT LEAVES HERE ----
// { clubId, id } only. The club id is one the recipient
// already belongs to, the message id is already public to
// members (it is in the history shape). No user id, no
// reporter, no hidden point, no balance, nothing from the
// wallet - the same allowlist discipline as
// chat:messageHidden, scoped to the club.

let io = null;

// Optional membership check, set once by server.js:
// (clubId, userId) => Promise<boolean>. Without it the
// announce is a plain room broadcast (room entry was still
// membership-gated at join); with it, a socket whose player
// has left or been kicked since joining is skipped.
let membershipCheck = null;

/** The per-club room: members' sockets only, gated at join. */
export function clubChatRoom(clubId) {
    return `club-chat:${clubId}`;
}

/** Called once by server.js. */
export function bind(server) {
    io = server || null;
    return Boolean(io);
}

/** Called once by server.js: the membership predicate. */
export function setMembershipCheck(check) {
    membershipCheck = typeof check === "function" ? check : null;
}

/** Test seam: forget the bound server and the check. */
export function reset() {
    io = null;
    membershipCheck = null;
}

export function isBound() {
    return Boolean(io);
}

/**
 * A club message was auto-hidden by reports. Every socket
 * in the club's room whose player is still a member hears
 * it, so a client that already rendered the message removes
 * it live; a client that never saw it ignores the id.
 *
 * The per-socket fan-out is fire-and-forget: the return
 * stays a plain boolean (true when an emit was attempted),
 * so a missed announcement can never fail a report.
 *
 * @param {string} clubId
 * @param {string} messageId - the public message id
 * @returns {boolean} whether anything was emitted
 */
export function announceClubMessageHidden(clubId, messageId) {
    if (!io ||
        typeof clubId !== "string" || clubId === "" ||
        typeof messageId !== "string" || messageId === "") {
        return false;
    }
    const payload = { clubId, id: messageId };
    if (!membershipCheck) {
        io.to(clubChatRoom(clubId))
            .emit("clubChat:messageHidden", payload);
        return true;
    }
    // Per-socket emit, skipping anyone no longer a member.
    // Fail closed: a check that cannot run emits nothing -
    // telling a non-member is the one outcome to avoid, and
    // the next history fetch excludes the message anyway.
    (async () => {
        try {
            const sockets = await io.in(clubChatRoom(clubId))
                .fetchSockets();
            for (const socket of sockets) {
                const userId = socket.data && socket.data.userId;
                if (!userId ||
                    !await membershipCheck(clubId, userId)) {
                    continue;
                }
                socket.emit("clubChat:messageHidden", payload);
            }
        } catch (error) {
            console.error(
                "[club-chat] hide announce failed, emitting " +
                "nothing (history fetch still excludes it): " +
                (error && error.message));
        }
    })();
    return true;
}
