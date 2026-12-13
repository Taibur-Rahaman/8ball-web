// ============================================================
// PLAYING DISCONNECT GRACE TIMER
// ============================================================
//
// A player who drops out of a live paid match does not lose
// immediately. They get a grace period to reconnect; only when it
// expires does the match resolve in their opponent's favour.
//
// ---- WHAT THIS MODULE IS NOT ----
// It moves no money and contains no accounting. When a timer
// expires it delegates to the settlement function it was handed,
// which in production is the SAME path a normal game over takes.
// There is one money implementation in this project and this is
// not it - exactly as reapStaleWaitingMatches delegates to
// cancelWaitingMatch rather than reimplementing a refund.
//
// ---- IN MEMORY, AND THAT IS A KNOWN LIMIT ----
// Timers live in a Map in this process. A restart loses every
// armed timer, and the matches they covered stay PLAYING with
// both escrows LOCKED. The durable half of the answer is
// match_players.left_at (written in 17.11b-1, still read by
// nothing) plus a reconciliation sweep, which is a later phase.
// Until that lands, this timer improves the common case and does
// not fix the restart case. Do not mistake it for the whole
// solution.
//
// ---- EVERY DEPENDENCY IS INJECTED ----
// poolGames, the settlement function, the scheduler and the
// logger all arrive through the constructor, so the whole module
// runs with no database, no sockets and no real clock. Tests
// advance a fake scheduler instead of waiting 120 seconds.

/**
 * How long a disconnected player has to come back.
 *
 * ONE definition. Anything that needs this number imports it;
 * a second literal somewhere else is how a grace period
 * and the message telling the player about it drift apart.
 */
export const PLAYING_DISCONNECT_GRACE_MS = 120_000;

/** Reasons arm() and expiry can decline. Stable for logging. */
export const GRACE_DECLINED = {
    ALREADY_ARMED: "ALREADY_ARMED",
    NO_IDENTITY: "NO_IDENTITY",
    NO_GAME: "NO_GAME",
    NOT_A_PLAYER: "NOT_A_PLAYER",
    GAME_OVER: "GAME_OVER",
    RECONNECTED: "RECONNECTED",
    NO_OPPONENT: "NO_OPPONENT",
    // CP536: the other seat is ALSO disconnected. Both players
    // gone is the durable sweep's BOTH_ABANDONED void + refund,
    // never a forfeit to whoever happened to drop second.
    OPPONENT_ABSENT: "OPPONENT_ABSENT"
};

/**
 * What an expiry reports when the settlement callback WAS reached
 * but no settlement committed (P1F-98). Stable for logging.
 *
 * Separate from GRACE_DECLINED, which covers the expiries that
 * never reach the callback. A committed settlement carries no
 * reason: it is the one case reported as settled.
 */
export const GRACE_OUTCOME = {
    // The callback resolved without a committed result - the
    // forfeit was refused, the match was already resolved or
    // cancelled, the settlement failed, or there was nothing to
    // settle. The settlement layer's own log line says which.
    NOT_SETTLED: "NOT_SETTLED",
    // The callback threw a repeat of an outcome that had already
    // happened (its message says "already").
    ALREADY_RESOLVED: "ALREADY_RESOLVED",
    // The callback threw anything else.
    SETTLEMENT_ERROR: "SETTLEMENT_ERROR"
};

/**
 * Real Node timers, wrapped so the production path and the test
 * path have the same shape.
 *
 * unref() so an armed grace timer never holds the process open
 * during a shutdown - a pending forfeit must not be the reason
 * the server refuses to exit.
 */
const realScheduler = {

    setTimeout(fn, ms) {

        const handle = setTimeout(fn, ms);

        if (handle && typeof handle.unref === "function") {
            handle.unref();
        }

        return handle;

    },

    clearTimeout(handle) {
        clearTimeout(handle);
    }

};

/**
 * Composite key. NEVER key by userId alone: a user can in
 * principle sit in more than one match, and a single-key map
 * would let a reconnect in one match cancel the forfeit clock in
 * another.
 */
function keyOf(matchId, userId) {
    // The separator is written as an ESCAPE, not as a raw
    // byte. An earlier revision embedded a literal NUL here,
    // which is valid JavaScript but made the whole file
    // register as binary to grep and other tooling. NUL is
    // still the right separator - a uuid cannot contain one,
    // so no pair of ids can collide into the same key.
    return `${matchId}\u0000${userId}`;
}

export default class PlayerDisconnectGrace {

    /**
     * @param {object} deps
     * @param {Map<string, object>} deps.poolGames - matchId ->
     *   PoolMatchState. The authoritative view of what is live.
     * @param {Function} deps.settleMatch - (matchId, winnerId,
     *   loserId) => Promise. The EXISTING settlement path. This
     *   module never writes money itself. loserId is the expiring
     *   timer's own verified userId (the key it was armed with),
     *   never a payload; the settlement re-checks it against
     *   match_players.left_at under the seat lock (P1F-95/96).
     *
     *   RESOLUTION CONTRACT (P1F-98): resolves a truthy result
     *   when - and only when - a settlement committed, and null
     *   (or undefined) when nothing was settled. Only a truthy
     *   result is counted and reported as settled; a throw or a
     *   rejection is reported as failed.
     * @param {object} [deps.scheduler] - {setTimeout, clearTimeout}
     * @param {object} [deps.logger] - console-shaped
     * @param {number} [deps.graceMs]
     */
    constructor(deps = {}) {

        this.poolGames = deps.poolGames || new Map();
        this.settleMatch = deps.settleMatch || null;
        this.scheduler = deps.scheduler || realScheduler;
        this.logger = deps.logger || console;
        this.graceMs =
            Number.isFinite(deps.graceMs)
                ? deps.graceMs
                : PLAYING_DISCONNECT_GRACE_MS;

        /** key -> { matchId, userId, handle, armedAt } */
        this.timers = new Map();

        /**
         * Keys currently inside _fire(). A scheduler that
         * double-delivers - or a stray manual call - must not
         * produce two settlement attempts.
         */
        this.firing = new Set();

        /**
         * Diagnostics. Counters only, no identities.
         *
         * Every expiry that gets past the one-shot guards adds one
         * to `expired` and exactly one to ONE of: `settled` (a
         * settlement committed), `notSettled` (the callback resolved
         * without one), `failed` (the callback threw) or `declined`
         * (the callback was never reached). `declined` also counts
         * refused arm() calls. The one exception is a logger that
         * throws while a decline is being logged, which would add
         * `failed` as well.
         */
        this.stats = {
            armed: 0,
            cancelled: 0,
            expired: 0,
            settled: 0,
            declined: 0,
            notSettled: 0,
            failed: 0
        };

    }

    // --------------------------------------------------------
    // Inspection
    // --------------------------------------------------------

    has(matchId, userId) {
        return this.timers.has(keyOf(matchId, userId));
    }

    /**
     * When this player's rejoin window closes, epoch ms, or null
     * when no timer is armed for them (never dropped, already
     * back, or already expired). Read-only: asking never arms,
     * extends or cancels anything. This is what lets the lobby
     * show the returning player a live countdown to the SAME
     * deadline this timer will fire on, instead of the client
     * guessing a window of its own.
     */
    deadlineFor(matchId, userId) {
        const entry = this.timers.get(keyOf(matchId, userId));
        return entry ? entry.armedAt + this.graceMs : null;
    }

    get size() {
        return this.timers.size;
    }

    /** Keys as {matchId, userId}, for tests and diagnostics. */
    list() {
        return [...this.timers.values()].map(
            ({ matchId, userId }) => ({ matchId, userId })
        );
    }

    // --------------------------------------------------------
    // Arming
    // --------------------------------------------------------

    /**
     * Starts the grace clock for one disconnected player.
     *
     * Callers pass ONLY a matchId and a userId, and the userId
     * must already have come from a verified socket handshake.
     * There is deliberately no way to pass a winner, a loser, a
     * duration or a callback: everything else is derived from
     * server state when the timer fires.
     *
     * @returns {{armed: boolean, reason: string|null}}
     */
    arm(matchId, userId) {

        if (!matchId || !userId) {
            return this._decline(GRACE_DECLINED.NO_IDENTITY);
        }

        const key = keyOf(matchId, userId);

        // Do NOT silently replace an existing timer. A second
        // disconnect event for a player who is already on the
        // clock must not restart that clock - otherwise a client
        // that reconnects and drops repeatedly could hold a match
        // open indefinitely.
        if (this.timers.has(key)) {
            return this._decline(GRACE_DECLINED.ALREADY_ARMED);
        }

        const game = this.poolGames.get(matchId);

        // No live game means no PLAYING match in this process.
        // WAITING, FINISHED and CANCELLED matches are never in
        // poolGames - the map is populated when a match starts
        // and deleted when it settles - so this single check is
        // what keeps a grace timer off them.
        if (!game) {
            return this._decline(GRACE_DECLINED.NO_GAME);
        }

        if (!game.isPlayer(userId)) {
            return this._decline(GRACE_DECLINED.NOT_A_PLAYER);
        }

        // ---- GAMEOVER INTERLOCK (arming half) ----
        // A disconnect observed AFTER the game is decided must
        // not start a forfeit clock. Normal settlement is already
        // in flight for this match and must be the only thing
        // that resolves it.
        if (game.rules && game.rules.gameOver === true) {
            return this._decline(GRACE_DECLINED.GAME_OVER);
        }

        const handle = this.scheduler.setTimeout(
            () => { this._fire(matchId, userId); },
            this.graceMs
        );

        this.timers.set(key, {
            matchId,
            userId,
            handle,
            armedAt: Date.now()
        });

        this.stats.armed += 1;

        return { armed: true, reason: null };

    }

    // --------------------------------------------------------
    // Cancelling
    // --------------------------------------------------------

    /**
     * Called on a verified reconnect. Identity must be
     * socket.data.userId; a client payload must never reach this.
     *
     * @returns {boolean} whether a timer was actually cancelled.
     */
    cancel(matchId, userId) {

        const key = keyOf(matchId, userId);
        const entry = this.timers.get(key);

        if (!entry) {
            return false;
        }

        this.scheduler.clearTimeout(entry.handle);
        this.timers.delete(key);

        this.stats.cancelled += 1;

        return true;

    }

    /** Alias, per the requested conceptual API. */
    clear(matchId, userId) {
        return this.cancel(matchId, userId);
    }

    /** Shutdown hook - no handle is left dangling. */
    clearAll() {

        const n = this.timers.size;

        for (const entry of this.timers.values()) {
            this.scheduler.clearTimeout(entry.handle);
        }

        this.timers.clear();

        return n;

    }

    // --------------------------------------------------------
    // Expiry
    // --------------------------------------------------------

    /**
     * The grace period ran out.
     *
     * Re-derives EVERYTHING from server state. The timer carries
     * no winner, no seat and no match snapshot: whatever was true
     * 120 seconds ago is a hint, and the state read here is the
     * decision.
     *
     * @returns {Promise<object>} one of (P1F-98):
     *   { settled: true, matchId, winnerId, outcome } - a settlement
     *     committed; outcome is the callback's result.
     *   { settled: false, reason: GRACE_OUTCOME.NOT_SETTLED,
     *     matchId, winnerId, outcome: null } - the callback
     *     resolved without a committed result.
     *   { settled: false, reason: GRACE_OUTCOME.ALREADY_RESOLVED or
     *     GRACE_OUTCOME.SETTLEMENT_ERROR, matchId, error } - it threw.
     *   { settled: false, reason } - the callback was never reached:
     *     a GRACE_DECLINED reason, NO_SETTLER, NOT_ARMED or
     *     ALREADY_FIRING.
     */
    async _fire(matchId, userId) {

        const key = keyOf(matchId, userId);

        // ---- ONE SHOT, ENFORCED BY THE ENTRY ITSELF ----
        //
        // Expiry is only legitimate for a timer that is currently
        // armed. The entry is deleted below before the first
        // await, so a second delivery of the same callback - or a
        // stray later call - finds nothing and declines.
        //
        // This is stronger than a "have I fired this before?"
        // set, which would grow without bound, and it composes
        // with cancel(): a reconnect that removes the entry
        // between the scheduler firing and this line also stops
        // the forfeit.
        if (!this.timers.has(key)) {
            return { settled: false, reason: "NOT_ARMED" };
        }

        // Second guard, for two deliveries in the same tick that
        // both get past the check above before either deletes.
        if (this.firing.has(key)) {
            return { settled: false, reason: "ALREADY_FIRING" };
        }

        this.firing.add(key);

        // The entry goes NOW, before any await. Expiry is
        // one-shot whatever happens below - including a throw.
        this.timers.delete(key);

        this.stats.expired += 1;

        try {

            const game = this.poolGames.get(matchId);

            // Settled, cancelled, or lost to a restart. Either
            // way this process has no live match to forfeit.
            if (!game) {
                return this._declineExpiry(
                    matchId, GRACE_DECLINED.NO_GAME);
            }

            if (!game.isPlayer(userId)) {
                return this._declineExpiry(
                    matchId, GRACE_DECLINED.NOT_A_PLAYER);
            }

            // ---- GAMEOVER INTERLOCK (expiry half) ----
            // The mandatory one. If the game was decided while
            // the clock ran, normal settlement owns the outcome
            // and a forfeit must not compete with it - even
            // though the settlement layer's status guard would
            // also refuse the second attempt.
            if (game.rules && game.rules.gameOver === true) {
                return this._declineExpiry(
                    matchId, GRACE_DECLINED.GAME_OVER);
            }

            // Came back without the reconnect path cancelling
            // this timer. Belt and braces.
            if (
                game.disconnected &&
                !game.disconnected.has(userId)
            ) {
                return this._declineExpiry(
                    matchId, GRACE_DECLINED.RECONNECTED);
            }

            // ---- WINNER DERIVATION ----
            // Server state only. The loser is the user whose
            // verified socket dropped; the winner is the other
            // seat. Nothing here reads a payload, a body or a
            // query string, and there is no parameter through
            // which a winner could be supplied.
            const opponents = (game.userIds || []).filter(
                (id) => id !== userId
            );

            if (
                (game.userIds || []).length !== 2 ||
                opponents.length !== 1
            ) {

                // Do not invent a winner. Leave the match alone
                // and say so loudly - a 1v1 with the wrong number
                // of seats is a data problem, not a forfeit.
                this.logger.error(
                    "[grace] cannot derive a single opponent for " +
                    `match=${matchId} - refusing to forfeit ` +
                    `(seats=${(game.userIds || []).length})`
                );

                return this._declineExpiry(
                    matchId, GRACE_DECLINED.NO_OPPONENT);

            }

            const winnerId = opponents[0];

            // ---- BOTH PLAYERS GONE (CP536) ----
            // The opponent is disconnected too. Paying them would
            // be "last to leave wins" - a policy nobody chose, and
            // the opposite of the durable sweep, which voids and
            // refunds both stakes when both seats have left. Decline
            // and leave the match to that sweep: this module still
            // moves no money and invents no refund.
            //
            // Read from the same in-memory presence set as the
            // RECONNECTED check above. A cancelled timer alone does
            // not clear it; only the genuine reconnect path
            // (markConnected) does.
            if (
                game.disconnected &&
                game.disconnected.has(winnerId)
            ) {
                return this._declineExpiry(
                    matchId, GRACE_DECLINED.OPPONENT_ABSENT);
            }

            if (typeof this.settleMatch !== "function") {
                return this._declineExpiry(matchId, "NO_SETTLER");
            }

            this.logger.log(
                `[grace] grace expired match=${matchId} ` +
                `- forfeiting to the remaining player.`
            );

            // Delegate. One money implementation, and this is
            // not it. Deliberately NOT retried: a durable sweep
            // is the right place for recovery, and a retry loop
            // here would hammer a database that is already
            // unhappy.
            //
            // loserId is this timer's own key - the verified userId
            // it was armed for. The settlement re-checks it against
            // left_at under the seat lock, so a player who came back
            // after the checks above cannot be forfeited (P1F-96).
            const outcome = await this.settleMatch(
                matchId, winnerId, userId
            );

            // ---- ONLY A COMMITTED RESULT IS A SETTLEMENT (P1F-98) ----
            //
            // The callback resolves a truthy result when - and only
            // when - a settlement committed. null (or undefined) means
            // nothing was settled: the forfeit was refused, the match
            // was already resolved or cancelled, the settlement failed,
            // or there was nothing to settle - and the settlement
            // layer has already logged which. This used to be counted
            // and reported as settled regardless, so every refusal
            // looked like a payout.
            if (!outcome) {

                this.logger.warn(
                    `[grace] match=${matchId}: forfeit NOT applied - ` +
                    "the settlement did not commit; the settlement " +
                    "path has logged why."
                );

                // Counted after the log line, so a logger that throws
                // is counted once - as failed - and never twice.
                this.stats.notSettled += 1;

                return {
                    settled: false,
                    reason: GRACE_OUTCOME.NOT_SETTLED,
                    matchId,
                    winnerId,
                    outcome: null
                };

            }

            this.stats.settled += 1;

            return { settled: true, matchId, winnerId, outcome };

        } catch (error) {

            // A repeat of an outcome that already happened is a
            // race, not a fault - the settlement layer phrases it
            // with "already" and server.js relies on the same
            // wording.
            const benign = /already/i.test(error.message || "");

            if (benign) {

                this.logger.warn(
                    `[grace] match=${matchId} was already ` +
                    "resolved - no forfeit applied."
                );

            } else {

                this.logger.error(
                    `[grace] forfeit FAILED match=${matchId}: ` +
                    error.message +
                    " Escrows remain LOCKED; recovery is the " +
                    "durable sweep's job, not a retry here."
                );

            }

            // ---- A THROW IS NEVER A SETTLEMENT (P1F-98) ----
            //
            // Counted as failed, with the same benign / real split as
            // the logging above. Still not retried from here.
            this.stats.failed += 1;

            return {
                settled: false,
                reason: benign
                    ? GRACE_OUTCOME.ALREADY_RESOLVED
                    : GRACE_OUTCOME.SETTLEMENT_ERROR,
                matchId,
                error: error.message
            };

        } finally {

            this.firing.delete(key);

        }

    }

    // --------------------------------------------------------

    _decline(reason) {
        this.stats.declined += 1;
        return { armed: false, reason };
    }

    _declineExpiry(matchId, reason) {

        this.stats.declined += 1;

        this.logger.log(
            `[grace] expiry declined match=${matchId} ` +
            `reason=${reason}`
        );

        return { settled: false, reason };

    }

}

export { keyOf };
