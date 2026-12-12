// ============================================================
// SOCKET DISCONNECT - CONNECTIVITY OWNERSHIP
// ============================================================
//
// ---- THE BUG THIS FIXES ----
// onlinePlayers is a { userId -> socketId } map holding exactly
// ONE socket per user, last writer wins. Socket.IO does not stop
// the same authenticated user opening a second connection: two
// browser tabs both pass the handshake, both get the same
// socket.data.userId, and the second overwrites the first's
// entry.
//
// The old handler guarded the MAP correctly...
//
//     if (onlinePlayers[userId] === socket.id) {
//         delete onlinePlayers[userId];
//     }
//
// ...and then fell straight through to an UNGUARDED loop that
// called game.markDisconnected(userId) regardless. So closing a
// stale duplicate tab marked a fully-connected player as away in
// every live match, and broadcast pool:playerDisconnected to
// their opponent.
//
// Today that is cosmetic: the `disconnected` Set is only read by
// toSyncState(). It stops being cosmetic the moment a grace
// timer reads it, because it would forfeit a player who never
// left. Fixing it before that timer exists is the entire point of
// this phase - the ordering is deliberate.
//
// ---- WHY THIS LIVES IN ITS OWN MODULE ----
// server.js cannot be imported by a test: it calls
// server.listen(3000), opens Postgres and fires the stale-match
// reaper at module scope. Leaving the logic inline would have
// meant testing a hand-written replica of it, which proves
// nothing about the code that actually runs.
//
// Dependencies are injected rather than imported, so the test
// drives THIS function - the real one - with real PoolMatchState
// instances and a fake emitter. Same reasoning that put the boot
// decisions in AppShell.
//
// ---- SCOPE ----
// Connectivity bookkeeping only. No timers, no database writes,
// no forfeit, no settlement, no match status change. A
// disconnect still costs a player nothing.

/**
 * Handles one socket disconnecting.
 *
 * @param {object} deps
 * @param {Record<string, string>} deps.onlinePlayers - the live
 *   userId -> socketId map. Mutated in place.
 * @param {Map<string, object>} deps.poolGames - matchId ->
 *   PoolMatchState.
 * @param {Function} deps.emit - (room, event, payload) => void.
 *   Injected so the test does not need a Socket.IO server.
 * @param {string} deps.userId - from the verified handshake
 *   (socket.data.userId). Never from a payload.
 * @param {string} deps.socketId - the socket that just closed.
 * @param {Function} [deps.persistLeft] - async
 *   (matchId, userId) => Promise. Writes the durable
 *   match_players.left_at marker. Injected rather than imported
 *   so this function stays runnable with no database, and so a
 *   test can prove it is NOT called on a stale socket. Defaults
 *   to a no-op: presence persistence is an addition, not a
 *   precondition, and a caller that omits it still gets the
 *   in-memory behaviour verified in 17.11a.
 *
 * @returns {Promise<{isCurrentSocket: boolean,
 *            mappingRemoved: boolean,
 *            markedDisconnected: string[], emitted: number,
 *            persisted: string[], persistFailed: string[]}>}
 *   A summary, so callers and tests can assert on the decision
 *   rather than inferring it from side effects.
 */
export async function handleSocketDisconnect(deps) {

    const {
        onlinePlayers,
        poolGames,
        emit,
        userId,
        socketId,
        persistLeft = null
    } = deps;

    const summary = {
        isCurrentSocket: false,
        mappingRemoved: false,
        markedDisconnected: [],
        emitted: 0,
        persisted: [],
        persistFailed: []
    };

    // A disconnect with no verified identity cannot be attributed
    // to a player, so there is nothing to mark. Should not happen
    // - io.use() rejects unauthenticated sockets before they
    // reach connection - but a connectivity handler is the wrong
    // place to assume that.
    if (!userId || !socketId) {
        return summary;
    }

    // ---- THE OWNERSHIP TEST ----
    //
    // One question, asked once, governing every side effect
    // below: is the socket that just died still the socket this
    // user is reachable on?
    //
    // If it is not, the user has a newer live connection and is
    // NOT away. Returning here is the fix: no delete (which the
    // old code also skipped), and - the part that was missing -
    // no markDisconnected and no broadcast.
    const isCurrentSocket =
        onlinePlayers[userId] === socketId;

    summary.isCurrentSocket = isCurrentSocket;

    if (!isCurrentSocket) {
        return summary;
    }

    delete onlinePlayers[userId];

    summary.mappingRemoved = true;

    // Do NOT forfeit the match - just mark the player away and
    // let the others know. Abandonment handling is a later
    // decision with money attached, and is deliberately not
    // started here.
    for (const game of poolGames.values()) {

        if (!game.isPlayer(userId)) {
            continue;
        }

        game.markDisconnected(userId);

        summary.markedDisconnected.push(game.matchId);

        emit(
            `match:${game.matchId}`,
            "pool:playerDisconnected",
            {
                matchId: game.matchId,
                playerId: userId
            }
        );

        summary.emitted += 1;

    }

    // ---- DURABLE MARKER, AFTER the in-memory work ----
    //
    // Everything above is synchronous and has already completed
    // before this function's first await, so the ownership
    // decision, the map delete, the disconnected Set and the
    // broadcast cannot interleave with anything. Only the
    // database write is deferred.
    //
    // One small statement per match, awaited in sequence. NOT one
    // transaction around the loop: holding a transaction open
    // across an unbounded iteration, while a settlement or
    // cancellation may be waiting on those same match rows, would
    // turn a connectivity update into a money-path stall.
    //
    // A failure here is logged and swallowed on purpose. The
    // in-memory state is already correct and the players have
    // already been told; throwing out of a socket 'disconnect'
    // handler would achieve nothing except an unhandled
    // rejection. The durable marker is a recovery aid, and a
    // missing one degrades to exactly the behaviour of 17.11a.
    if (typeof persistLeft === "function") {

        for (const matchId of summary.markedDisconnected) {

            try {

                await persistLeft(matchId, userId);

                summary.persisted.push(matchId);

            } catch (error) {

                summary.persistFailed.push(matchId);

                console.error(
                    "[socket] failed to persist left_at for " +
                    `match=${matchId} user=${userId}: ` +
                    error.message
                );

            }

        }

    }

    return summary;

}

export default handleSocketDisconnect;
