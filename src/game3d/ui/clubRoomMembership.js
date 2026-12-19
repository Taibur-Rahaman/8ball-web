// ============================================================
// CLUB ROOM MEMBERSHIP REFCOUNT (Step 199)
// ============================================================
//
// ClubsView and the ChatDrawer club tab ride ONE socket, so
// server-side they share ONE membership of the per-club room
// (club-chat:<id>, join membership-gated on the verified
// handshake - Steps 191/193/195). Before this helper each
// surface emitted clubChat:leave unconditionally on close /
// club change, which left the room for BOTH surfaces: the
// still-open one silently stopped receiving live
// clubChat:message / clubChat:messageHidden announces until
// its next refresh happened to re-join.
//
// This module reference-counts the holders of each
// (socket, clubId) room on the client. A surface acquires
// its club's room when it starts showing it and releases
// when it closes or moves to another club; clubChat:leave
// is emitted only when the LAST holder releases. Join stays
// a plain request carrying exactly { clubId } - the server
// gate is unchanged and naming a club here grants nothing,
// so no new wire fields and no identity ride along.
//
// Counts live in a WeakMap keyed by the socket object, so a
// discarded socket (reconnect) takes its counts with it and
// nothing leaks across connections. Each surface tracks the
// one clubId it currently holds (its _joinedClubId) and
// calls holdClubRoom() on every sync, which makes repeated
// syncs of the same club count-neutral: they re-emit the
// idempotent join (the Step 193 reconnect recovery) without
// inflating the count, so one close always balances one
// open however often a surface refreshed in between.

const holdersBySocket = new WeakMap();

function countsFor(socket) {
    let counts = holdersBySocket.get(socket);
    if (!counts) {
        counts = new Map();
        holdersBySocket.set(socket, counts);
    }
    return counts;
}

/** How many surfaces currently hold this socket's room. */
export function clubRoomRefCount(socket, clubId) {
    if (!socket || !clubId) {
        return 0;
    }
    const counts = holdersBySocket.get(socket);
    return counts ? (counts.get(clubId) || 0) : 0;
}

/**
 * One more surface holds the room: count it and ask the
 * server to join (idempotent server-side, membership-gated
 * there). Returns the new holder count.
 */
export function acquireClubRoom(socket, clubId) {
    if (!socket || !clubId ||
        typeof socket.emit !== "function") {
        return 0;
    }
    const counts = countsFor(socket);
    const next = (counts.get(clubId) || 0) + 1;
    counts.set(clubId, next);
    socket.emit("clubChat:join", { clubId });
    return next;
}

/**
 * One surface stops holding the room. clubChat:leave is
 * emitted only when that was the last holder; while another
 * surface still holds the same club on this socket the
 * socket stays in the room and keeps receiving the live
 * announces. Releasing a room nobody holds is a no-op - it
 * must never emit a leave that could strand a holder the
 * count does not know about. Returns the holder count left.
 */
export function releaseClubRoom(socket, clubId) {
    if (!socket || !clubId) {
        return 0;
    }
    const counts = holdersBySocket.get(socket);
    const held = counts ? (counts.get(clubId) || 0) : 0;
    if (held <= 0) {
        return 0;
    }
    if (held > 1) {
        counts.set(clubId, held - 1);
        return held - 1;
    }
    counts.delete(clubId);
    if (typeof socket.emit === "function") {
        socket.emit("clubChat:leave", { clubId });
    }
    return 0;
}

/**
 * Move one surface's hold from previousClubId to
 * nextClubId on this socket and return the clubId now held
 * (nextClubId, possibly null). The old room is released
 * before the new one is acquired, so a sole holder's club
 * change still leaves the old room first. Syncing the club
 * already held changes no count; it only re-emits the
 * idempotent join, which is what re-seats the socket after
 * a reconnect on the same socket object (Step 193). If the
 * count was somehow lost, that re-join re-acquires instead,
 * so the hold this surface believes it has is real again.
 */
export function holdClubRoom(socket, previousClubId,
    nextClubId) {
    const previous = previousClubId || null;
    const next = nextClubId || null;
    if (previous === next) {
        if (next) {
            if (clubRoomRefCount(socket, next) > 0) {
                socket.emit("clubChat:join",
                    { clubId: next });
            } else {
                acquireClubRoom(socket, next);
            }
        }
        return next;
    }
    if (previous) {
        releaseClubRoom(socket, previous);
    }
    if (next) {
        acquireClubRoom(socket, next);
    }
    return next;
}
