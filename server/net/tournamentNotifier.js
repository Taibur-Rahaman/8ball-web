import { tournamentRoom } from "./tournamentRooms.js";

// ============================================================
// TOURNAMENT NOTIFIER - one seam for route-originated events
// ============================================================
//
// A tournament now starts itself from the REST registration
// route, which means the bracket can come into existence
// somewhere that has no `io`. Importing server.js to get one
// would be circular - server.js imports the routes - and would
// also make the routes unimportable by a test, since server.js
// binds a port at module scope.
//
// So server.js pushes `io` in here once at startup, and anything
// that needs to announce something asks this module.
//
// ---- IDENTITY ONLY ----
// Every payload below carries ids and counts. No pool figure, no
// payout, no balance, no escrow. The tournament:finished event
// emitted from server.js does carry server-computed payouts,
// because a champion has to be told what they won; that one
// stays where it is, next to the finalisation that produced the
// numbers.
//
// ---- SILENT WHEN UNBOUND ----
// Unbound, every method is a no-op that returns false. A test
// importing the routes gets no emits and no crash, and a missed
// announcement can never fail a registration or a payout: the
// database is the source of truth and every client refetches on
// entry.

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

/**
 * A tournament filled up and seeded its bracket.
 *
 * Ids and counts. The client refetches the tournament to render
 * it - this only says "now, and go look".
 *
 * @param {object} details
 * @returns {boolean} whether anything was emitted
 */
export function tournamentStarted({
    tournamentId,
    matches = []
} = {}) {

    if (!io || !tournamentId) {
        return false;
    }

    io.to(tournamentRoom(tournamentId)).emit(
        "tournament:started",
        {
            tournamentId,
            matches: matches.map((m) => ({
                matchId: m.matchId,
                tournamentMatchId: m.node,
                players: [m.playerA, m.playerB]
            }))
        }
    );

    return true;

}

/**
 * Somebody registered, so the field changed size.
 *
 * Sent to the room so a player watching the detail screen sees
 * the count move without polling. registeredPlayers and
 * maxPlayers are counts, not money.
 */
export function registrationChanged({
    tournamentId,
    registeredPlayers,
    maxPlayers,
    status
} = {}) {

    if (!io || !tournamentId) {
        return false;
    }

    io.to(tournamentRoom(tournamentId)).emit(
        "tournament:registrationChanged",
        { tournamentId, registeredPlayers, maxPlayers, status }
    );

    return true;

}

/**
 * Adds one socket to a tournament room.
 *
 * Used after a registration so the player who just joined starts
 * hearing about the tournament immediately, rather than on their
 * next reconnect. The membership that authorises this was
 * established by the registration itself.
 */
export function addSocketToRoom(socketId, tournamentId) {

    if (!io || !socketId || !tournamentId) {
        return false;
    }

    const socket = io.sockets.sockets.get(socketId);

    if (!socket) {
        return false;
    }

    socket.join(tournamentRoom(tournamentId));

    return true;

}
