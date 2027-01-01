// ============================================================
// POOL NETWORK ADAPTER
// ============================================================
//
// The only place gameplay talks to the network. GameplayScene
// holds no Socket.IO code, and this file holds no game rules -
// so neither can quietly grow into the other.
//
// Reuses the EXISTING authenticated socket from NetworkManager.
// It never opens a second connection and never sends a userId:
// identity comes from the verified handshake, server-side.
//
// ---- authority ----
// Outbound, this sends shot INPUT only. Inbound, the server's
// result is authoritative and is applied without re-deriving
// anything locally. There is deliberately no code path here that
// reports an outcome to the server.
//
// ---- offline ----
// If there is no socket, every send is a no-op that returns
// false and `online` stays false. Local development at
// /pool3d.html keeps working. A real match must check `online`
// before treating play as authoritative - see isAuthoritative().

import { TurnClock } from "./TurnClock.js";

const EVENTS = Object.freeze({
    SHOT: "pool:shot",
    SHOT_ACCEPTED: "pool:shotAccepted",
    SHOT_REJECTED: "pool:shotRejected",
    SHOT_RESULT: "pool:shotResult",
    TURN_CHANGED: "pool:turnChanged",
    BALL_IN_HAND: "pool:ballInHand",
    CUE_BALL_PLACED: "pool:cueBallPlaced",
    GAME_OVER: "pool:gameOver",
    SYNC_STATE: "pool:syncState",
    PLAYER_DISCONNECTED: "pool:playerDisconnected",

    // Terminal, and NOT a game over: a match voided because both
    // players abandoned has no winner and no result to render.
    // The server emits it after the refund has already committed
    // (17.11d), and again from pool:syncState when a player
    // reconnects into a match that is no longer live.
    MATCH_VOIDED: "pool:matchVoided",

    REMATCH: "pool:rematch",

    // EXIT & FORFEIT (2026-12-07). The server settled a forfeit
    // since the button was added, but nothing ever sent this, so
    // the button closed its dialog and the match went on.
    FORFEIT: "pool:forfeit"
});

// Position error above which the server state is applied rather
// than the local simulation kept.
export const RECONCILE_THRESHOLD = 0.001;

// How long a sent shot may go unanswered before the adapter
// asks the server for a snapshot. sendShot() locks pendingShot
// pre-emit and only a matching result/rejection (or a sync
// saying no shot is in flight) releases it, so one lost answer
// used to block every later shot for the rest of the match.
// Generous against the server's synchronous simulation (a
// break is ~300ms) plus broadcast; the repair is a resync,
// never a blind local clear - the server may have accepted.
export const SHOT_ACK_TIMEOUT_MS = 4000;

// Bounded re-arms: after this many unanswered resync requests
// the timer stops rather than polling forever. The reconnect
// resync and the syncState recovery valve still apply.
export const SHOT_ACK_MAX_RESYNCS = 8;

function makeShotId() {

    if (
        typeof crypto !== "undefined" &&
        typeof crypto.randomUUID === "function"
    ) {
        return crypto.randomUUID();
    }

    return `shot-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

}

export default class PoolNetworkAdapter {

    /**
     * @param {NetworkManager} networkManager - existing,
     *   already-authenticated connection.
     * @param {object} [options] - timer injection for tests;
     *   production callers pass nothing and get the globals.
     */
    constructor(networkManager = null, options = {}) {

        this.network = networkManager;

        this._setTimeout = options.setTimeoutFn ||
            ((fn, ms) => setTimeout(fn, ms));
        this._clearTimeout = options.clearTimeoutFn ||
            ((id) => clearTimeout(id));
        this._ackTimeoutMs = options.ackTimeoutMs ??
            SHOT_ACK_TIMEOUT_MS;

        // Pending-shot ack watchdog state (see SHOT_ACK_*).
        this._ackTimer = null;
        this._ackShotId = null;
        this._ackResyncs = 0;

        this.matchId = null;
        this.localPlayerId = null;
        this.currentPlayerId = null;

        this.gameState = null;
        this.shotInProgress = false;

        this.lastShotId = null;
        this.pendingShot = null;
        this.lastServerResult = null;
        this.maxReconciliationError = 0;

        // ---- CP216: THE SERVER'S SHOT SEQUENCE, MIRRORED ----
        //
        // null until the server states one. Never incremented
        // locally and never guessed: this client only ever repeats
        // a number it was given, and a number it repeats can only
        // cause its own shot to be refused.
        this.serverShotSequence = null;

        // Shot ids this client has already started visually, so a
        // duplicated broadcast or a reconnect replay cannot start
        // the same shot twice.
        this._startedShots = new Set();

        // The authoritative turn deadline, kept here beside the
        // other authoritative mirrors (currentPlayerId, gameState,
        // shotInProgress) because it is the same kind of thing:
        // a fact the server states and the client only reflects.
        //
        // Owned by the adapter rather than the HUD so there is one
        // copy. Two components each tracking their own countdown
        // is two chances to leave a stale one running.
        this.turnClock = new TurnClock();

        this.handlers = {
            onShotAccepted: null,
            onShotResult: null,
            onShotRejected: null,
            onTurnChanged: null,
            onBallInHand: null,
            onCueBallPlaced: null,
            onGameOver: null,
            onSyncState: null,
            onPlayerDisconnected: null,
            onMatchVoided: null
        };

        this._bound = false;

        // CP530B. The (event, fn) pairs this adapter has attached to
        // the socket, so disconnect() can remove exactly those.
        // Declared here as well as in connect() so disconnect() is
        // safe to call on an adapter that never connected.
        this._subscriptions = [];

    }

    // --------------------------------------------------------
    // Connection
    // --------------------------------------------------------

    get socket() {
        return this.network ? this.network.socket : null;
    }

    get connected() {
        return Boolean(this.socket && this.socket.connected);
    }

    /** True only when the server is actually driving the match. */
    isAuthoritative() {
        return Boolean(this.matchId && this.connected);
    }

    /**
     * Binds to the existing authenticated socket. Does NOT create
     * one - NetworkManager owns the connection and its token.
     */
    connect() {

        if (!this.socket) {
            return false;
        }

        if (this._bound) {
            return true;
        }

        // ---- CP530B: REMEMBER WHAT WAS SUBSCRIBED ----
        //
        // disconnect() used to set _bound = false and nothing else,
        // and the socket.on subscriptions it left behind were never
        // removed. connect() then saw _bound false and subscribed to
        // everything a SECOND time, so one server event reached the
        // single handler slot twice - three times after the next
        // match, and so on for the lifetime of the page.
        //
        // It is reachable, not theoretical: GameplayScene:444 reuses
        // the adapter across matches ("Reuse an adapter left over
        // from a previous match"), :2054 calls disconnect() at the
        // end of a paid match, and joinMatch() -> connect() runs
        // again for the next one.
        //
        // Every subscription is recorded as the (event, fn) pair that
        // was actually passed to socket.on, so disconnect() removes
        // exactly those and can never detach a listener belonging to
        // NetworkManager or anything else sharing this socket.
        this._subscriptions = [];

        const subscribe = (event, fn) => {
            this._subscriptions.push([event, fn]);
            this.socket.on(event, fn);
        };

        const on = (event, handlerName, transform, hold = null) => {

            subscribe(event, (payload) => {

                if (transform) {
                    transform(payload);
                }

                const tell = () => {

                    const handler = this.handlers[handlerName];

                    if (typeof handler === "function") {
                        handler(payload);
                    }

                };

                if (hold) {
                    hold(payload, tell);
                } else {
                    tell();
                }

            });

        };

        on(EVENTS.SHOT_ACCEPTED, "onShotAccepted", (p) => {

            this.shotInProgress = true;
            this.lastShotId = p.shotId;

        });

        on(EVENTS.SHOT_RESULT, "onShotResult", (p) => {

            this.shotInProgress = false;
            this.lastServerResult = p;

            // ---- CP530B: CLEAR ONLY THIS SHOT'S PENDING STATE ----
            //
            // This was `this.pendingShot = null` unconditionally, so
            // a redelivered or delayed result for an EARLIER shot
            // cleared a newer one that was still genuinely in
            // flight. canShoot() then let another shot go out while
            // the previous one was unanswered.
            //
            // The protocol already carries the correlation and needs
            // no new field: PoolMatchState sets
            // `currentShotId = shot.clientShotId` when it admits the
            // shot, and every result it builds carries
            // `shotId: this.currentShotId` - the client's OWN id,
            // echoed back. replayResultFor() returns that same
            // object, so the duplicate-recovery path carries it too.
            //
            // serverShotId is deliberately NOT used here. It is a
            // monotonic sequence in a different namespace, and
            // comparing it against a clientShotId would be inventing
            // a mapping.
            this._releasePendingShot(p && p.shotId);

            // ---- CP216: REMEMBER THE AUTHORITATIVE SEQUENCE ----
            //
            // Taken from the SERVER's field, never counted locally.
            // The next shot echoes it back so the server can refuse
            // a shot composed against a board it has moved past.
            //
            // Guarded rather than assigned blind: an older server
            // that omits the field must leave the assumption
            // unset, so the client asserts nothing rather than
            // asserting `undefined` - which would be a number the
            // server has never held.
            if (Number.isInteger(p && p.serverShotId)) {
                this.serverShotSequence = p.serverShotId;
            }

        });

        on(EVENTS.SHOT_REJECTED, "onShotRejected", (p) => {

            this.shotInProgress = false;

            // A server-side simulation failure gives the turn a
            // fresh shot clock and says so; every other rejection
            // carries no deadline, and apply() leaves the running
            // countdown alone.
            this.turnClock.apply(p);

            // CP530B. Same correlation, different key: every
            // rejection raised on the SHOT path echoes the id the
            // client sent, as `clientShotId` (server.js:2598, 2660,
            // 2826, 2849).
            //
            // Three other sites emit pool:shotRejected WITHOUT an id
            // - server.js:3235, :3280 and :3424 - but those refuse a
            // syncState or a rematch request, not a shot. Clearing
            // on them would discard a shot that is legitimately in
            // flight, so an id-less rejection deliberately releases
            // nothing.
            this._releasePendingShot(p && p.clientShotId);

            console.warn(
                "[pool-net] shot rejected:",
                p && p.reason
            );

        });

        on(EVENTS.TURN_CHANGED, "onTurnChanged", (p) => {
            this.currentPlayerId = p.currentPlayerId;
            this.turnClock.apply(p);
        });

        on(EVENTS.BALL_IN_HAND, "onBallInHand");
        on(EVENTS.CUE_BALL_PLACED, "onCueBallPlaced");

        on(EVENTS.GAME_OVER, "onGameOver", () => {

            this.shotInProgress = false;

            // The match is over; a shot still awaiting its
            // answer will never get one that matters, and this
            // adapter is reused for the next match. Leaving
            // pendingShot set would block canShoot() there.
            this.pendingShot = null;
            this._clearShotAckTimer();

            // Unconditional, and NOT dependent on the server
            // having sent a null deadline. pool:gameOver is the
            // one event that means "this match is over" no matter
            // which of the several paths produced it - a won rack,
            // a disconnect forfeit, a timeout forfeit, a void.
            // Some of those settle from the sweep and never emit a
            // turnChanged, so waiting to be told to clear would
            // leave a countdown ticking under a game-over screen.
            this.turnClock.clear();

        }, (payload, tell) => {

            // ---- THE LAST SHOT IS SEEN FIRST (2027-01-01) ----
            //
            // This arrives together with the result of the shot
            // that won the match, before a ball has moved on this
            // screen. The scene takes the match down when it hears
            // it, so it hears it once the shot has been played:
            // main3d hands the network a TableStay for that. Without
            // one (the tests, the headless server) it is told at
            // once, as ever.
            const wait = this.network && this.network.afterLastShot;

            if (typeof wait === "function") {
                wait(payload, tell);
            } else {
                tell();
            }

        });

        on(EVENTS.SYNC_STATE, "onSyncState", (p) => {

            this.currentPlayerId = p.currentPlayerId;
            this.gameState = p.gameState;
            this.shotInProgress = Boolean(p.shotInProgress);

            // ---- CP530B: THE AUTHORITATIVE RECOVERY VALVE ----
            //
            // Correlation means a response that cannot be matched
            // releases nothing, so a pending shot whose answer never
            // arrives at all - a drop mid-flight - would otherwise
            // keep canShoot() false for the rest of the match.
            //
            // The server's own snapshot is the authority on whether
            // a shot is in flight. When it says none is, there is
            // nothing to wait for and the local lock is stale. This
            // reads an existing field and invents nothing; the
            // reconnect path already takes shotSequence from the
            // same payload for the same reason.
            if (!this.shotInProgress) {
                this.pendingShot = null;
                this._clearShotAckTimer();
            }

            // CP216. The reconnect path: a client that missed
            // results while away takes the authoritative sequence
            // from the snapshot rather than from its own count,
            // which is exactly the count that is wrong.
            if (Number.isInteger(p && p.shotSequence)) {
                this.serverShotSequence = p.shotSequence;
            }

            this.turnClock.apply(p);

            // A snapshot of a decided game must not run a clock,
            // whatever the payload's deadline says. Belt and
            // braces with the server's own null - reconnecting
            // into a finished match is exactly the case where a
            // stale countdown would be most alarming.
            if (p.gameOver === true) {
                this.turnClock.clear();
            }

        });

        on(EVENTS.PLAYER_DISCONNECTED, "onPlayerDisconnected");

        // No local state is derived from this - the scene owns
        // the terminal transition. The adapter only stops
        // treating a shot as in flight, exactly as it does for
        // GAME_OVER.
        on(EVENTS.MATCH_VOIDED, "onMatchVoided", () => {
            this.shotInProgress = false;
            this.pendingShot = null;
            this._clearShotAckTimer();

            // A voided match has no turn to run out. Same reason
            // as GAME_OVER: the void is decided server-side and
            // does not arrive as a turn change.
            this.turnClock.clear();
        });

        // A reconnect must not resume from stale local state -
        // always re-request the authoritative board.
        //
        // Recorded like every other listener so disconnect() takes
        // it down with the rest. Leaving it outside the record would
        // mean connect() added a second copy on the next match while
        // the first stayed attached - the same defect, surviving in
        // the one listener that triggers the resync.
        //
        // Written as a literal this.socket.on("connect", ...) rather
        // than routed through subscribe(): ClientShotDedupTest C1
        // asserts on that exact call shape to prove this adapter
        // binds "connect" and never "disconnect". The pair is pushed
        // by hand so the guard keeps working and the listener is
        // still removable.
        const onSocketConnect = () => {

            if (this.matchId) {
                this.requestSync();
            }

        };

        this._subscriptions.push(["connect", onSocketConnect]);

        this.socket.on("connect", onSocketConnect);

        this._bound = true;

        return true;

    }

    /**
     * Leaves the match.
     *
     * ---- THIS IS A MATCH BOUNDARY, NOT A NETWORK EVENT ----
     *
     * Worth stating plainly, because the name suggests otherwise:
     * the only production caller is GameplayScene._endPaidMatch().
     * This adapter binds socket.on("connect") but NOT
     * socket.on("disconnect"), so a dropped connection never
     * reaches here - it reconnects and calls requestSync(), with
     * matchId and _bound left alone.
     */
    disconnect() {

        // ---- CP530B: UNSUBSCRIBE WHAT connect() SUBSCRIBED ----
        //
        // _bound = false on its own is NOT sufficient: it lets
        // connect() run again while the old socket.on listeners are
        // still attached. Each pair is removed by the same (event,
        // fn) identity it was added with, so nothing belonging to
        // NetworkManager - which owns the socket - can be detached
        // by accident.
        //
        // off() is optional-called because the socket here is
        // whatever NetworkManager supplied, and the test fakes
        // implement on/emit only. removeListener is tried second for
        // an EventEmitter-shaped socket.
        for (const [event, fn] of this._subscriptions) {

            if (typeof this.socket?.off === "function") {
                this.socket.off(event, fn);
            } else if (
                typeof this.socket?.removeListener === "function"
            ) {
                this.socket.removeListener(event, fn);
            }

        }

        this._subscriptions = [];

        // The handler SLOTS are deliberately left alone. GameplayScene
        // registers them before calling joinMatch(), so clearing them
        // here would drop callbacks that the next match has already
        // installed. The slots were never the leak.

        // The socket belongs to NetworkManager; this only stops
        // routing gameplay events into the scene.
        this._bound = false;
        this.matchId = null;

        // ---- THE REPLAY GUARD IS PER MATCH ----
        //
        // _startedShots stops a duplicated pool:shotAccepted from
        // striking the ball twice, and shot ids are only ever
        // compared inside the match that issued them - the server's
        // own seenShotIds lives on the PoolMatchState and dies with
        // it. Carrying the client's copy into the next match
        // protects nothing and grows for the lifetime of the page.
        //
        // Cleared HERE and nowhere else for the reason above: this
        // is the one point that means "that match is over", and it
        // is unreachable while a match is live, so same-match
        // replay protection is untouched.
        this._startedShots.clear();

        // ---- AND THE CLOCK IS PER MATCH TOO ----
        //
        // For the same reason and at the same boundary. A deadline
        // belongs to one turn of one match; carrying it past the
        // end of that match can only ever produce a countdown for
        // a turn nobody is taking. Cleared here so that a second
        // match starting on the same page begins with no clock and
        // waits to be told, rather than inheriting one.
        this.turnClock.clear();

        // ---- AND SO IS THE SHOT SEQUENCE (CP216) ----
        //
        // Same boundary, same reason. A sequence belongs to one
        // match's PoolMatchState and means nothing in the next one:
        // carrying it over would have the first shot of match two
        // assert a number from match one, and the server would
        // refuse a shot that was never stale. Back to null so the
        // client asserts nothing until it is told.
        this.serverShotSequence = null;

        // ---- AND THE PENDING SHOT + ITS ACK TIMER ----
        //
        // Same boundary, same reason. A shot left pending by a
        // match that ended without an answer would block
        // canShoot() in the next match (a joinMatch sync only
        // releases it when the server says no shot is in
        // flight, which is false while the new opponent is
        // shooting), and its ack timer would keep requesting
        // syncs for a match that no longer exists.
        this.pendingShot = null;
        this._clearShotAckTimer();

    }

    joinMatch(matchId, localPlayerId = null) {

        this.matchId = matchId;
        this.localPlayerId = localPlayerId;

        this.connect();

        this.requestSync();

        return this.matchId;

    }

    // --------------------------------------------------------
    // Outbound - INPUT ONLY
    // --------------------------------------------------------

    get isMyTurn() {

        return Boolean(
            this.localPlayerId &&
            this.currentPlayerId &&
            this.localPlayerId === this.currentPlayerId
        );

    }

    /**
     * Releases the pending shot ONLY when `respondedShotId` is the
     * shot that is actually in flight.
     *
     * ---- WHY A MISMATCH RELEASES NOTHING ----
     *
     * A response that names a different shot is answering an older
     * request. Clearing on it would tell canShoot() that nothing is
     * outstanding while the current shot is still unanswered, which
     * is the defect this method exists to close.
     *
     * ---- WHY A MISSING ID RELEASES NOTHING EITHER ----
     *
     * Every response on the shot path carries an id. One that does
     * not is not answering a shot, so it has no pending state to
     * release. Guessing "probably this one" is exactly the silent
     * clear the checkpoint forbids.
     *
     * Ids are compared as strings and a null never matches a null,
     * so two id-less messages are not treated as the same shot.
     *
     * @param {string|null|undefined} respondedShotId
     * @returns {boolean} whether the pending shot was released.
     */
    _releasePendingShot(respondedShotId) {

        const pending = this.pendingShot;

        if (!pending) {
            return false;
        }

        const mine = pending.clientShotId;

        if (
            respondedShotId === null ||
            respondedShotId === undefined ||
            mine === null ||
            mine === undefined ||
            String(respondedShotId) !== String(mine)
        ) {

            // Observable rather than silent: a stuck pending shot is
            // a bug worth seeing, and the counter is what a test or
            // a diagnostic can assert on.
            this.unmatchedShotResponses =
                (this.unmatchedShotResponses || 0) + 1;

            return false;

        }

        this.pendingShot = null;
        this._clearShotAckTimer();

        return true;

    }

    // --------------------------------------------------------
    // Pending-shot ack watchdog
    // --------------------------------------------------------
    //
    // Armed by sendShot(), disarmed wherever pendingShot
    // clears. On expiry it does NOT clear pendingShot - the
    // server may have accepted the shot and only the answer
    // was lost, so clearing locally would let a second shot
    // out against a board that already moved. It requests a
    // snapshot instead: syncState is the existing recovery
    // valve and releases the lock iff the server says no shot
    // is in flight. Re-arms a bounded number of times while
    // the same shot stays pending.

    _armShotAckTimer(clientShotId) {

        this._clearShotAckTimer();

        this._ackShotId = clientShotId;
        this._ackResyncs = 0;

        this._scheduleShotAckTimer();

    }

    _scheduleShotAckTimer() {

        this._ackTimer = this._setTimeout(() => {

            this._ackTimer = null;

            const pending = this.pendingShot;

            // Answered (or superseded) since arming: stop.
            if (
                !pending ||
                String(pending.clientShotId) !==
                    String(this._ackShotId)
            ) {
                this._ackShotId = null;
                this._ackResyncs = 0;
                return;
            }

            this._ackResyncs += 1;

            console.warn(
                "[pool-net] shot unanswered after " +
                `${this._ackTimeoutMs}ms; requesting sync ` +
                `(${this._ackResyncs}/${SHOT_ACK_MAX_RESYNCS}).`
            );

            this.requestSync();

            if (this._ackResyncs < SHOT_ACK_MAX_RESYNCS) {
                this._scheduleShotAckTimer();
            } else {
                this._ackShotId = null;
                this._ackResyncs = 0;
            }

        }, this._ackTimeoutMs);

        // Node timers must not hold a test process open; the
        // browser's numeric id has no unref.
        if (this._ackTimer &&
            typeof this._ackTimer.unref === "function") {
            this._ackTimer.unref();
        }

    }

    _clearShotAckTimer() {

        if (this._ackTimer !== null) {
            this._clearTimeout(this._ackTimer);
            this._ackTimer = null;
        }

        this._ackShotId = null;
        this._ackResyncs = 0;

    }


    /** Everything that must hold before a shot may be sent. */
    canShoot() {

        return (
            this.connected &&
            Boolean(this.matchId) &&
            this.isMyTurn &&
            !this.shotInProgress &&
            !this.pendingShot
        );

    }

    /**
     * Sends shot INPUT. Deliberately carries no outcome - no
     * positions, pots, fouls, contacts or winner.
     */
    sendShot({
        direction,
        power,
        englishX = 0,
        englishY = 0,

        // The pocket nominated for the 8, or null for none.
        // Defaulted like english, so a caller that does not name
        // one sends an explicit "no call" rather than omitting the
        // field - the server treats absent and null alike, but a
        // stable payload shape is what ShotRoutingTest pins.
        calledPocket = null
    }) {

        if (!this.canShoot()) {
            return null;
        }

        const clientShotId = makeShotId();

        // Locked immediately, so a double click or a repeated
        // input cannot emit twice while the server replies.
        this.pendingShot = {
            clientShotId,
            direction,
            power,
            englishX,
            englishY,
            calledPocket
        };

        this.shotInProgress = true;

        const payload = {
            matchId: this.matchId,
            direction: { x: direction.x, z: direction.z },
            power,
            englishX,
            englishY,
            calledPocket,
            clientShotId
        };

        // ---- CP216: THE ASSUMPTION THIS SHOT WAS AIMED AT ----
        //
        // Sent only when the client has actually been told a
        // sequence by the server. Before the first result there is
        // nothing to assert, and asserting a guess - 0, say - would
        // be the client inventing authority, which is the one thing
        // this field must never become.
        //
        // The server treats it as grounds for REFUSAL only, so
        // omitting it can never buy a client anything.
        if (Number.isInteger(this.serverShotSequence)) {
            payload.clientShotSequence = this.serverShotSequence;
        }

        // Armed BEFORE the emit, so the watchdog exists even if
        // the emit throws or the answer is delivered
        // synchronously (which disarms it via
        // _releasePendingShot).
        this._armShotAckTimer(clientShotId);

        this.socket.emit(EVENTS.SHOT, payload);

        return clientShotId;

    }

    sendCueBallPlacement(x, z) {

        if (!this.connected || !this.matchId) {
            return false;
        }

        this.socket.emit(EVENTS.CUE_BALL_PLACED, {
            matchId: this.matchId,
            x,
            z
        });

        return true;

    }

    requestSync() {

        if (!this.connected || !this.matchId) {
            return false;
        }

        this.socket.emit(EVENTS.SYNC_STATE, {
            matchId: this.matchId
        });

        return true;

    }

    sendRematch() {

        if (!this.connected || !this.matchId) {
            return false;
        }

        this.socket.emit(EVENTS.REMATCH, {
            matchId: this.matchId
        });

        return true;

    }

    /**
     * Leaves the match. The server checks the sender is a player in
     * a live match, records them as having left, and settles the
     * match to the opponent; the result card then arrives as the
     * usual settled pool:gameOver. Nothing is decided here.
     *
     * False when there is no live connection or match, so the
     * caller keeps the player at the table rather than pretending.
     */
    sendForfeit() {

        if (!this.connected || !this.matchId) {
            return false;
        }

        this.socket.emit(EVENTS.FORFEIT, {
            matchId: this.matchId
        });

        return true;

    }

    // --------------------------------------------------------
    // Shot de-duplication
    // --------------------------------------------------------

    /**
     * True the first time a given shot id is seen. Guards the
     * visual playback against duplicated broadcasts and reconnect
     * replays.
     */
    claimShot(shotId) {

        if (!shotId) {
            return true;
        }

        if (this._startedShots.has(shotId)) {
            return false;
        }

        this._startedShots.add(shotId);

        return true;

    }

    // --------------------------------------------------------
    // Callback registration
    // --------------------------------------------------------

    onShotAccepted(fn) { this.handlers.onShotAccepted = fn; }
    onShotResult(fn) { this.handlers.onShotResult = fn; }
    onShotRejected(fn) { this.handlers.onShotRejected = fn; }
    onTurnChanged(fn) { this.handlers.onTurnChanged = fn; }
    onBallInHand(fn) { this.handlers.onBallInHand = fn; }
    onCueBallPlaced(fn) { this.handlers.onCueBallPlaced = fn; }
    onGameOver(fn) { this.handlers.onGameOver = fn; }
    onSyncState(fn) { this.handlers.onSyncState = fn; }
    onMatchVoided(fn) { this.handlers.onMatchVoided = fn; }
    onPlayerDisconnected(fn) {
        this.handlers.onPlayerDisconnected = fn;
    }

    // --------------------------------------------------------
    // Diagnostics
    // --------------------------------------------------------

    describe() {

        return {
            connected: this.connected,
            socketId: this.socket ? this.socket.id : null,
            localPlayerId: this.localPlayerId,
            matchId: this.matchId,
            currentPlayerId: this.currentPlayerId,
            isMyTurn: this.isMyTurn,
            shotInProgress: this.shotInProgress,
            gameState: this.gameState,
            lastShotId: this.lastShotId,
            authoritative: this.isAuthoritative()
        };

    }

    describeShot() {

        return {
            connected: this.connected,
            matchId: this.matchId,
            localPlayerId: this.localPlayerId,
            currentPlayerId: this.currentPlayerId,
            shotInProgress: this.shotInProgress,
            lastShotId: this.lastShotId,
            pendingShot: this.pendingShot,
            lastServerResult: this.lastServerResult,
            maxReconciliationError: this.maxReconciliationError
        };

    }

}

export { EVENTS as POOL_EVENTS };
