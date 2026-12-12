// ============================================================
// TOURNAMENT SESSION - the player's journey through a bracket
// ============================================================
//
// One tournament, from Join to payout, as a state machine driven
// entirely by what the server says.
//
// ---- WHY THIS EXISTS ----
// Before it, tournament socket events only refreshed a screen. A
// player could be told their match was ready and had nowhere to
// go: nothing connected tournament:matchReady to an actual game.
// This is the piece that routes a bracket match into the EXISTING
// 1v1 gameplay path - the same readyPaidMatch the lobby uses, the
// same paidGame:started, the same table, the same settlement
// funnel. It starts no game itself and contains no gameplay logic
// whatsoever.
//
// ---- THE PLAYER OPENS THE TABLE, NOT THE BRACKET ----
// A bracket event OFFERS a match; it never enters one. The only
// thing that fires onEnterMatch - and therefore the only thing
// that readies a real-money game - is enterMatch(), called from
// the PLAY YOUR MATCH button. Nothing seats a player at a table
// they did not ask to sit at.
//
// ---- NOTHING HERE IS AUTHORITATIVE ----
// Every state below is DERIVED from server payloads:
// tournament.status, `you` (computed server-side by
// GET /api/tournaments/:id) and my-match (re-checked through
// canPlayMatch). This file decides no winner, no placement, no
// payout, no advancement and no eligibility.
//
// The one decision it makes is navigational: "is this
// matchReady for me?", answered by comparing the authenticated
// user id against the two ids the SERVER put in the payload. And
// even that is only a shortcut - readying is re-authorised
// server-side against the persisted bracket, so a client that
// got this wrong would be refused rather than admitted.
//
// ---- DELIBERATELY NOT A VIEW ----
// No DOM, no socket, no fetch. It takes a client and a set of
// callbacks. That is what makes the whole flow testable without
// a browser or a server.

/**
 * Every state a player can be in, relative to one tournament.
 *
 * REGISTER    - not entered; may join if the server allows it
 * ENTERED     - entered, the field is still filling
 * FULL        - the field is complete, the bracket is being drawn
 * WAITING     - in the draw, but no match to play right now
 * MATCH_READY - the server has a match this player may play
 * PLAYING     - that match is under way
 * FINAL       - the playable match is the last round
 * ELIMINATED  - knocked out, or withdrawn
 * CHAMPION    - won it
 * FINISHED    - over, and this player did not win it
 */
export const TOURNAMENT_STATE = Object.freeze({
    REGISTER: "REGISTER",
    ENTERED: "ENTERED",
    FULL: "FULL",
    WAITING: "WAITING",
    MATCH_READY: "MATCH_READY",
    PLAYING: "PLAYING",
    FINAL: "FINAL",
    ELIMINATED: "ELIMINATED",
    CHAMPION: "CHAMPION",
    FINISHED: "FINISHED"
});

/**
 * Whether this client is receiving a tournament's live events.
 *
 * IDLE       - not asked, or deliberately unsubscribed
 * PENDING    - asked; the server has not answered yet
 * SUBSCRIBED - the server confirmed it joined the room
 * REFUSED    - the server declined, with a reason
 *
 * PENDING is not "probably subscribed". Nothing treats it as
 * success, and no live update is expected while it holds.
 */
export const SUBSCRIPTION = Object.freeze({
    IDLE: "IDLE",
    PENDING: "PENDING",
    SUBSCRIBED: "SUBSCRIBED",
    REFUSED: "REFUSED"
});

/** States from which there is nothing further to play. */
export const TERMINAL_STATES = Object.freeze([
    TOURNAMENT_STATE.ELIMINATED,
    TOURNAMENT_STATE.CHAMPION,
    TOURNAMENT_STATE.FINISHED
]);

/**
 * What the player is doing, from what the server reported.
 *
 * PURE. Same inputs, same answer, no clock and no I/O - so the
 * whole state table can be checked exhaustively in a test.
 *
 * Order matters and is deliberate: the terminal facts are
 * decided first, because a knocked-out player must read as
 * ELIMINATED even if a stale my-match response is still in
 * flight. Trusting the later signal over the earlier one is how
 * a client ends up offering a game to somebody who is out.
 *
 * @param {object} snapshot
 * @param {object} [snapshot.tournament] - the public row
 * @param {object} [snapshot.you] - server-derived position
 * @param {object} [snapshot.myMatch] - from /my-match, or null
 * @param {object} [snapshot.bracket] - the persisted bracket
 * @param {boolean} [snapshot.playing] - a table is open
 * @returns {string} a TOURNAMENT_STATE
 */
export function deriveState({
    tournament = null,
    you = null,
    myMatch = null,
    bracket = null,
    playing = false
} = {}) {

    if (!tournament) {
        return TOURNAMENT_STATE.REGISTER;
    }

    // ---- not in it ----
    if (!you || !you.registered) {
        return TOURNAMENT_STATE.REGISTER;
    }

    // ---- terminal, from the player's own row ----
    //
    // tournament_players.status is written by the server: by
    // advancement (ELIMINATED), by finalisation (CHAMPION) and
    // by cancellation (WITHDRAWN). Never inferred here from the
    // shape of the bracket.
    if (you.status === "CHAMPION") {
        return TOURNAMENT_STATE.CHAMPION;
    }

    if (you.status === "ELIMINATED" ||
        you.status === "WITHDRAWN") {
        return TOURNAMENT_STATE.ELIMINATED;
    }

    // ---- terminal, from the tournament row ----
    if (tournament.status === "FINISHED" ||
        tournament.status === "CANCELLED") {
        return TOURNAMENT_STATE.FINISHED;
    }

    // ---- there is a match ----
    if (myMatch && myMatch.matchId) {

        if (playing) {
            return TOURNAMENT_STATE.PLAYING;
        }

        // The last round is worth naming: a player about to play
        // for the title should be told so.
        const rounds = bracket && bracket.rounds
            ? Number(bracket.rounds)
            : null;

        if (rounds && Number(myMatch.round) === rounds) {
            return TOURNAMENT_STATE.FINAL;
        }

        return TOURNAMENT_STATE.MATCH_READY;

    }

    // ---- in the draw, nothing to play ----
    if (tournament.status === "IN_PROGRESS" ||
        tournament.status === "STARTING") {
        return TOURNAMENT_STATE.WAITING;
    }

    if (tournament.status === "FULL") {
        return TOURNAMENT_STATE.FULL;
    }

    return TOURNAMENT_STATE.ENTERED;

}

/** True when a state means "there is a game to walk into". */
export function isPlayable(state) {

    return state === TOURNAMENT_STATE.MATCH_READY ||
        state === TOURNAMENT_STATE.FINAL;

}

/**
 * The player's next unresolved bracket node, for DISPLAY.
 *
 * ---- ONE IMPLEMENTATION, TWO CONSUMERS ----
 * Exported as a pure function because both the session and the
 * tournament detail screen need it. The screen used to depend on
 * the session having pushed a snapshot in first, which meant that
 * a screen opened before that push showed either nothing or - far
 * worse - the opponent left over from the PREVIOUS tournament.
 * Two copies of this rule would drift; one copy cannot.
 *
 * ---- THIS IS NOT A READINESS CHECK ----
 * The shared bracket module's currentMatchFor() carries an
 * explicit warning that a client must never infer "is there a
 * match for me" from the bracket's appearance, and this does not
 * do that. Readiness is the server's my-match. This answers only
 * the weaker question: of the nodes the SERVER drew, which
 * unresolved one has my name in it, and is the other seat filled?
 *
 * @param {object} bracket - the persisted bracket
 * @param {string} userId
 * @returns {{round: number|null, opponentId: string|null}|null}
 */
export function deriveNextNode(bracket, userId) {

    if (!userId || !bracket || !Array.isArray(bracket.matches)) {
        return null;
    }

    // The lowest round with my name in it, found by scanning
    // rather than sorting. The server's array order is left
    // exactly as it arrived: reordering a server list is how
    // position starts to look like meaning.
    let node = null;

    for (const m of bracket.matches) {

        if (m.resolved ||
            (m.playerA !== userId && m.playerB !== userId)) {
            continue;
        }

        if (!node || Number(m.round) < Number(node.round)) {
            node = m;
        }

    }

    if (!node) {
        return null;
    }

    const opponentId = node.playerA === userId
        ? (node.playerB || null)
        : (node.playerA || null);

    return {
        round: Number.isFinite(Number(node.round))
            ? Number(node.round)
            : null,

        // null means the other half of the draw has not finished.
        // It is NOT a name to be filled in later by the client.
        opponentId
    };

}

/**
 * Is this matchReady payload for me?
 *
 * The two ids come from the SERVER's payload, and the third from
 * the authenticated session. A navigational shortcut only - see
 * the header.
 */
export function isMyMatch(payload, userId) {

    if (!payload || !userId || !Array.isArray(payload.players)) {
        return false;
    }

    return payload.players.includes(userId);

}

export default class TournamentSession {

    /**
     * @param {object} options
     * @param {object} options.tournamentClient
     * @param {object} [options.authClient] - for the user id
     * @param {Function} [options.onEnterMatch] - (matchId, tId)
     *   fired only by enterMatch(), i.e. only by a player action
     * @param {Function} [options.onMatchOffered] - (matchId, tId)
     *   fired when the bracket produces a match to be OFFERED
     * @param {Function} [options.onStateChange] - (state, session)
     * @param {Function} [options.onFinished] - (result)
     * @param {Function} [options.onRefresh] - (snapshot)
     */
    constructor(options = {}) {

        const {
            tournamentClient = null,
            authClient = null,
            onEnterMatch = null,
            onMatchOffered = null,
            onStateChange = null,
            onFinished = null,
            onRefresh = null
        } = options;

        this.tournamentClient = tournamentClient;
        this.authClient = authClient;

        this.onEnterMatch = onEnterMatch;
        this.onMatchOffered = onMatchOffered;
        this.onStateChange = onStateChange;
        this.onFinished = onFinished;
        this.onRefresh = onRefresh;

        this.tournamentId = null;
        this.tournament = null;
        this.you = null;
        this.bracket = null;
        this.players = [];
        this.myMatch = null;
        this.playing = false;

        // What finalisation actually paid, exactly as broadcast.
        this.payouts = [];
        this.championId = null;

        // The last refused ready, for display. Never consulted
        // when deciding anything - see handleMatchEntryRefused.
        this.lastRefusal = null;

        // ---- LIVE-UPDATE SUBSCRIPTION ----
        //
        // Whether this client's socket is in the tournament's
        // broadcast room. Deliberately SEPARATE from `state`:
        // that describes the player's standing in the bracket
        // (eliminated, champion, waiting), which is a fact about
        // the tournament. This describes whether a socket is
        // receiving events, which is a fact about the transport.
        // Folding one into the other would make "my connection
        // dropped" indistinguishable from "I was knocked out".
        //
        // Only ever moved by a SERVER event. There is no path
        // that sets SUBSCRIBED optimistically - the client asks,
        // and the server answers.
        this.subscription = SUBSCRIPTION.IDLE;

        this.subscriptionReason = null;

        this.state = TOURNAMENT_STATE.REGISTER;

        // Bracket matches this session has already offered or
        // walked into. A tournament:matchReady can legitimately
        // arrive twice - a reconnect replays it, and both
        // semi-finals resolving together emit for the same node -
        // and offering the same match twice would announce it
        // twice.
        this._entered = new Set();

        // The match the bracket is currently offering, if any.
        // Display and routing only; the server's my-match is what
        // enterMatch() actually validates against.
        this.matchOffer = null;

        // The match a ready has already been sent for. Guards
        // against a double-click or a repeated event producing a
        // second ready, which is an error server-side. Named after
        // AppShell._readySentFor, which guards the 1v1 path in
        // exactly the same way.
        this._readySentFor = null;

    }

    get userId() {

        if (!this.authClient) {
            return null;
        }

        return this.authClient.userId ||
            (this.authClient.user ? this.authClient.user.id : null);

    }

    /** The tournament this session is following. */
    follow(tournamentId) {

        if (this.tournamentId !== tournamentId) {

            this._entered.clear();
            this.payouts = [];
            this.championId = null;
            this.lastRefusal = null;

            // A different tournament is a different match. Neither
            // the offer nor the ready guard means anything here.
            this.matchOffer = null;
            this._readySentFor = null;

            // A different tournament is a different room. Nothing
            // is known about the new one until the server answers,
            // and carrying the old verdict over would either show
            // a stale refusal or claim a subscription that was
            // never granted.
            this.subscription = SUBSCRIPTION.IDLE;
            this.subscriptionReason = null;

        }

        this.tournamentId = tournamentId;

        return this;

    }

    /** Stops following. Does not unsubscribe - the caller owns that. */
    unfollow() {

        this.tournamentId = null;
        this.tournament = null;
        this.you = null;
        this.bracket = null;
        this.myMatch = null;
        this.playing = false;
        this.lastRefusal = null;
        this.matchOffer = null;
        this._readySentFor = null;

        // Leaving the screen ends the subscription's relevance.
        // IDLE rather than REFUSED: nothing was refused, we left.
        this.subscription = SUBSCRIPTION.IDLE;
        this.subscriptionReason = null;

        this._setState(TOURNAMENT_STATE.REGISTER);

        return this;

    }

    _setState(next) {

        if (next === this.state) {
            return false;
        }

        this.state = next;

        if (typeof this.onStateChange === "function") {
            this.onStateChange(next, this);
        }

        return true;

    }

    _recompute() {

        return this._setState(deriveState({
            tournament: this.tournament,
            you: this.you,
            myMatch: this.myMatch,
            bracket: this.bracket,
            playing: this.playing
        }));

    }

    /**
     * Refetches everything from the server and recomputes.
     *
     * This is the ONLY way this session learns anything. Socket
     * events trigger it; they never populate it. An event says
     * that something changed, and the server says what it
     * changed to - so a forged or replayed payload can move the
     * client no further than a redundant refetch.
     */
    async refresh() {

        if (!this.tournamentClient || !this.tournamentId) {
            return { ok: false, reason: "NO_TOURNAMENT" };
        }

        const id = this.tournamentId;

        const detail = await this.tournamentClient.get(id);

        // A response for a tournament we have since left must not
        // move this session.
        if (this.tournamentId !== id) {
            return { ok: false, reason: "STALE" };
        }

        if (!detail || !detail.ok) {
            return detail || { ok: false, reason: "REQUEST_FAILED" };
        }

        this.tournament = detail.tournament || null;
        this.you = detail.you || { registered: false };
        this.bracket = detail.bracket || null;

        // The roster, so a view adopting this snapshot can name
        // the players without a second round trip. Usernames and
        // seeds only - getPlayers() whitelists them server-side.
        this.players = Array.isArray(detail.players)
            ? detail.players
            : [];

        const mine = await this.tournamentClient.myMatch(id);

        if (this.tournamentId !== id) {
            return { ok: false, reason: "STALE" };
        }

        this.myMatch = mine && mine.ok ? (mine.match || null) : null;

        this._recompute();

        if (typeof this.onRefresh === "function") {
            this.onRefresh(this.snapshot());
        }

        return detail;

    }

    /**
     * The player's next unresolved bracket node, for DISPLAY.
     *
     * ---- THIS IS NOT A READINESS CHECK ----
     * The shared bracket module's currentMatchFor() carries an
     * explicit warning that the client is never allowed to infer
     * "is there a match for me" from the bracket's appearance, and
     * this does not do that. Readiness is `myMatch`, which came
     * from /my-match and was re-checked server-side by
     * canPlayMatch. Nothing here gates the PLAY button.
     *
     * What this answers is a strictly weaker, display-only
     * question: of the nodes the SERVER drew, which unresolved one
     * has my name in it, and is the other seat filled yet? That is
     * the difference between telling a player "waiting for your
     * next opponent" and "you're up against Rival" - and both of
     * those are read off the persisted bracket rather than
     * guessed.
     *
     * @returns {{round: number|null, opponentId: string|null}|null}
     */
    nextNode() {
        return deriveNextNode(this.bracket, this.userId);
    }

    /** A player's display name, from the server's roster. */
    nameFor(userId) {

        if (!userId || !Array.isArray(this.players)) {
            return null;
        }

        const player = this.players.find(
            (p) => p.userId === userId);

        return player ? player.username : null;

    }

    /** A plain, inert copy of what the server last said. */
    snapshot() {

        const next = this.nextNode();

        return {
            tournamentId: this.tournamentId,
            state: this.state,
            tournament: this.tournament,
            you: this.you,
            bracket: this.bracket,
            players: this.players,
            myMatch: this.myMatch,
            playing: this.playing,
            championId: this.championId,
            payouts: this.payouts,

            // ---- display-only progression detail ----
            //
            // Carried on the snapshot so the result card reads ONE
            // state source rather than growing a second one. Both
            // are derived from the bracket the server persisted.
            userId: this.userId,
            nextRound: next ? next.round : null,
            nextOpponentId: next ? next.opponentId : null,
            nextOpponentName: next
                ? this.nameFor(next.opponentId)
                : null
        };

    }

    /**
     * A bracket match became playable.
     *
     * If it is this player's, OFFER it. Nothing is readied here.
     *
     * ---- WHY AN OFFER AND NOT AN ENTRY (G3) ----
     * This used to call onEnterMatch, which readies the match,
     * which opens a table. A player could be pulled out of the
     * lobby and seated at a real-money game by an event they did
     * not ask for and might not have been present for. Entry fees
     * are already escrowed at registration, so a match entered
     * while the player was away from the keyboard is a match they
     * can forfeit without ever having seen it.
     *
     * The bracket moving is now a fact to be SHOWN. Playing it is
     * a decision the player makes, through the PLAY YOUR MATCH
     * button that already existed on the detail view.
     *
     * @returns {boolean} whether this player was offered a match
     */
    handleMatchReady(payload = {}) {

        if (!payload || !payload.tournamentId) {
            return false;
        }

        // An event for a different tournament still matters: the
        // player may be following one and entered in another. But
        // it must not repaint THIS session.
        if (payload.tournamentId !== this.tournamentId) {
            return this._offerIfMine(payload);
        }

        const entered = this._offerIfMine(payload);

        // Whether or not it was ours, the bracket moved.
        this.refresh();

        return entered;

    }

    _offerIfMine(payload) {

        if (!isMyMatch(payload, this.userId)) {
            return false;
        }

        const matchId = payload.matchId;

        // `_entered` is the dedupe. A bracket event can arrive
        // more than once - a reconnect replays it, and
        // handleStarted and handleMatchReady can both describe the
        // same match - and an offer already made must not be
        // announced twice.
        if (!matchId || this._entered.has(matchId)) {
            return false;
        }

        this._entered.add(matchId);

        this.matchOffer = { matchId, tournamentId: payload.tournamentId };

        if (typeof this.onMatchOffered === "function") {
            this.onMatchOffered(matchId, payload.tournamentId);
        }

        return true;

    }

    /**
     * The player asked to play their tournament match. (G3)
     *
     * This is the ONLY route from a bracket into a table. The
     * automatic one was removed; nothing readies a tournament
     * match except a player deciding to.
     *
     * ---- IT RE-READS BEFORE IT ACTS ----
     * The click can come minutes after the offer, and in that time
     * the server may have voided the match, finished the
     * tournament or knocked the player out. So the first thing
     * this does is refresh, and every check below runs against
     * what the server just said rather than what the screen was
     * showing. A stale button therefore cannot ready a stale
     * match - it re-reads, finds no such match, and declines.
     *
     * ---- IT IS NOT A SECURITY BOUNDARY ----
     * The server re-authorises every ready against the persisted
     * bracket and refuses anything else - that is what G2 handles.
     * These checks exist to stop the CLIENT sending a request it
     * already knows is wrong, not to decide who may play.
     *
     * @param {string} matchId
     * @returns {Promise<boolean>} whether a ready was sent
     */
    async enterMatch(matchId) {

        if (!matchId) {
            return false;
        }

        // Already asked for this exact match. A second ready is an
        // error server-side, and double-clicking a button is not a
        // reason to send one. Mirrors AppShell's _readySentFor,
        // which guards the 1v1 path the same way.
        if (this._readySentFor === matchId) {
            return false;
        }

        // ---- CLAIMED BEFORE THE AWAIT, NOT AFTER ----
        //
        // This used to be set only once every check below had
        // passed - which left the whole refresh() round trip
        // unguarded. Two clicks inside that window both read a
        // null flag, both passed, and both fired onEnterMatch: two
        // readies for one match, on a real-money table.
        //
        // The flag is therefore claimed here, synchronously,
        // before any await can yield to the second click. If a
        // check below then refuses, the claim is released so a
        // legitimate retry is still possible - a refusal must not
        // lock the player out of a match they are still in.
        this._readySentFor = matchId;

        const release = () => {

            if (this._readySentFor === matchId) {
                this._readySentFor = null;
            }

            return false;

        };

        await this.refresh();

        // Knocked out, withdrawn, finished, or simply nothing to
        // play. isPlayable is derived from the server's own `you`
        // row and my-match, so an eliminated player has no
        // playable state to be in.
        if (!isPlayable(this.state)) {
            return release();
        }

        // The server's current match for this player, which is not
        // necessarily the one the button was rendered from.
        if (!this.myMatch || this.myMatch.matchId !== matchId) {
            return release();
        }

        this._entered.add(matchId);

        if (typeof this.onEnterMatch === "function") {
            this.onEnterMatch(matchId, this.tournamentId);
        }

        return true;

    }

    /**
     * Records that a subscription has been ASKED for.
     *
     * PENDING, never SUBSCRIBED. The client cannot know it is in
     * the room until the server says so, and inventing that
     * knowledge is precisely what this phase exists to avoid.
     *
     * @param {string} tournamentId
     * @returns {string} the new subscription state
     */
    markSubscribePending(tournamentId) {

        if (tournamentId && tournamentId === this.tournamentId) {

            this.subscription = SUBSCRIPTION.PENDING;
            this.subscriptionReason = null;

        }

        return this.subscription;

    }

    /**
     * The server answered a tournament:subscribe.
     *
     * Payload, verified against server.js rather than assumed:
     *
     *   success  { tournamentId, subscribed: true }
     *   refused  { tournamentId, subscribed: false, reason }
     *
     * where reason is one of UNAUTHENTICATED,
     * INVALID_TOURNAMENT_ID, NOT_A_PARTICIPANT or
     * SUBSCRIPTION_FAILED.
     *
     * ---- REFUSAL IS NOT AN ERROR STATE ----
     * It means this client will not receive live events, so the
     * screen would silently stop updating. The recovery is the
     * same one used everywhere else in this file: re-read from
     * the server, which is authoritative regardless of whether a
     * socket room was joined. A refused subscription therefore
     * degrades the screen from live to snapshot - it never
     * fabricates data and never loses the tournament.
     *
     * ---- NO RETRY HERE ----
     * Deliberately. Three of the four reasons are permanent for
     * this client, and retrying a refusal in a callback driven by
     * that refusal is how a subscription storm starts.
     *
     * @param {object} payload
     * @returns {boolean} whether this payload was for us
     */
    handleSubscribed(payload = {}) {

        if (!payload || !payload.tournamentId ||
            payload.tournamentId !== this.tournamentId) {
            return false;
        }

        if (payload.subscribed === true) {

            this.subscription = SUBSCRIPTION.SUBSCRIBED;
            this.subscriptionReason = null;

            return true;

        }

        this.subscription = SUBSCRIPTION.REFUSED;

        // Carried for display only. Nothing branches on it.
        this.subscriptionReason = payload.reason || null;

        // The screen is now a snapshot rather than a live view,
        // so make the snapshot current.
        this.refresh();

        return true;

    }

    /**
     * The socket reconnected and the server rejoined its rooms.
     *
     * Payload is a DIFFERENT shape from tournament:subscribed -
     * { tournamentIds: [...] } with no per-tournament flag - so
     * it is handled separately rather than squeezed through the
     * same branch.
     *
     * A tournament present in that list is confirmed subscribed
     * by the server, which is what makes it safe to clear a
     * stale refusal. One that is absent is left alone: the
     * server did not mention it, so nothing is known about it.
     *
     * @param {object} payload
     * @returns {boolean} whether OUR tournament was restored
     */
    handleResubscribed(payload = {}) {

        const ids = payload && Array.isArray(payload.tournamentIds)
            ? payload.tournamentIds
            : [];

        if (!this.tournamentId || !ids.includes(this.tournamentId)) {
            return false;
        }

        this.subscription = SUBSCRIPTION.SUBSCRIBED;
        this.subscriptionReason = null;

        return true;

    }

    /** True when live updates are confirmed to be arriving. */
    get isSubscribed() {
        return this.subscription === SUBSCRIPTION.SUBSCRIBED;
    }

    /**
     * Is this match one this session is playing, or just tried to?
     *
     * ---- WHY BOTH SOURCES ----
     * `myMatch` is the server's answer from /my-match, re-checked
     * through canPlayMatch - the authoritative one. But it is
     * populated by refresh(), and handleMatchReady() enters a
     * match BEFORE that refresh resolves. A refusal can therefore
     * arrive while myMatch is still null.
     *
     * `_entered` covers exactly that window: it records the match
     * ids this session handed to onEnterMatch. Between them, a
     * refusal is attributable to the tournament at every point in
     * the sequence.
     *
     * This is used for ROUTING - deciding which screen a refused
     * ready belongs to. It is not a security decision and grants
     * nothing; the server already refused the ready.
     *
     * @param {string} matchId
     * @returns {boolean}
     */
    isTournamentMatch(matchId) {

        if (!matchId) {
            return false;
        }

        if (this.myMatch && this.myMatch.matchId === matchId) {
            return true;
        }

        return this._entered.has(matchId);

    }

    /**
     * The server refused to let this player ready a bracket match.
     *
     * Reached from paidMatch:error with reasons the bracket owns -
     * NOT_YOUR_MATCH, ELIMINATED, NODE_ALREADY_RESOLVED,
     * MATCH_FINISHED, TOURNAMENT_NOT_RUNNING. All of them mean the
     * client's picture of the bracket is behind the server's.
     *
     * ---- WHAT THIS DOES NOT DO ----
     * It does not decide anything from the reason string. The
     * reason is carried for DISPLAY only; the recovery is
     * identical in every case, because the correct response to
     * "your view is stale" is always to re-read rather than to
     * infer. A forged reason therefore changes a message and
     * nothing else.
     *
     * The entered-match record is cleared so a legitimate retry is
     * possible - a refusal caused by a transient condition must
     * not lock the player out of a match they are still in. If
     * they are genuinely out, the refresh below is what says so,
     * and the bracket simply stops offering the match.
     *
     * @param {string} matchId
     * @param {string} [reason] - server code, for display only
     * @returns {Promise<object>|false} the refresh, or false when
     *   this match was not ours
     */
    handleMatchEntryRefused(matchId, reason = null) {

        if (!this.isTournamentMatch(matchId)) {
            return false;
        }

        this._entered.delete(matchId);

        // The ready that was refused did not take, so the guard
        // against sending a second one must lift. Otherwise a
        // transient refusal would leave the PLAY button
        // permanently inert for a match the player is still in.
        if (this._readySentFor === matchId) {
            this._readySentFor = null;
        }

        // A refused ready means no table opened.
        this.playing = false;

        // Do NOT assume the match is gone - the server decides
        // that. Clearing myMatch here would hide a still-valid
        // match if the refusal were transient.
        this.lastRefusal = { matchId, reason: reason || null };

        this._recompute();

        return this.refresh();

    }

    /**
     * The bracket was seeded and round one exists.
     *
     * Routed through the SAME path as a later round's
     * matchReady, so the first match a player plays behaves
     * exactly like the third. Before this, round one arrived on a
     * different event and would have needed a second, parallel
     * way into gameplay - which is the thing this whole file
     * exists to avoid.
     *
     * @returns {boolean} whether this player entered a match
     */
    handleStarted(payload = {}) {

        if (!payload || !payload.tournamentId) {
            return false;
        }

        let entered = false;

        for (const match of payload.matches || []) {

            entered = this._offerIfMine({
                tournamentId: payload.tournamentId,
                matchId: match.matchId,
                players: match.players
            }) || entered;

        }

        if (payload.tournamentId === this.tournamentId) {
            this.refresh();
        }

        return entered;

    }

    /** The player's table opened. */
    markPlaying(isPlaying = true) {

        this.playing = Boolean(isPlaying);

        this._recompute();

        return this.state;

    }

    /**
     * The player's bracket match ended.
     *
     * Refetches rather than concluding anything: whether this
     * player advanced, was knocked out, or has another match is
     * the server's answer, and it is not necessarily known at the
     * moment the table closes.
     */
    handleMatchEnded() {

        this.playing = false;
        this.myMatch = null;

        this._recompute();

        return this.refresh();

    }

    /**
     * The tournament finished.
     *
     * The champion and the payouts are stored EXACTLY as
     * broadcast - these are the figures finalize() paid out of
     * escrow. Nothing is recomputed, reordered or split here.
     */
    handleFinished(payload = {}) {

        if (!payload ||
            payload.tournamentId !== this.tournamentId) {
            return false;
        }

        this.championId = payload.championId || null;

        // ---- PLACEMENT IS BEST-EFFORT, DELIBERATELY ----
        //
        // The live finalisation sends {playerId, placement,
        // amount}. The already-finalised REPLAY branch rebuilds
        // payouts from wallet_transactions and can only send
        // {playerId, amount} - the placing is not stored on the
        // ledger row. So a player who reconnects after the
        // tournament ended gets the same money with no placing.
        //
        // It is therefore carried when present and null when not,
        // and nothing is ever inferred to fill the gap. A UI that
        // guessed 2nd from array order would be right on the first
        // broadcast and wrong on every replay.
        this.payouts = Array.isArray(payload.payouts)
            ? payload.payouts.map((p) => ({
                playerId: p.playerId,
                amount: p.amount,
                placement: Number.isFinite(p.placement)
                    ? p.placement
                    : null
            }))
            : [];

        this.playing = false;
        this.myMatch = null;

        // Refetch before announcing: `you.status` becomes
        // CHAMPION inside the same transaction that paid, so the
        // authoritative answer to "did I win" is one request
        // away, not in this payload.
        return this.refresh().then(() => {

            if (typeof this.onFinished === "function") {
                this.onFinished(this.snapshot());
            }

            return true;

        });

    }

    /**
     * Rebuilds the session after a reconnect.
     *
     * Everything comes back from the server: which tournaments
     * this player is in, what their status is, and whether there
     * is a match waiting. Nothing is restored from local state,
     * because local state is exactly what a reconnect cannot
     * vouch for.
     *
     * @returns {Promise<object|null>} the resumed snapshot
     */
    async restore() {

        if (!this.tournamentClient) {
            return null;
        }

        const mine = await this.tournamentClient.mine();

        if (!mine || !mine.ok ||
            !Array.isArray(mine.tournaments)) {
            return null;
        }

        // The one still being played, preferred over one already
        // decided. The server's own status field decides this.
        const live = mine.tournaments.find(
            (t) => t.status === "IN_PROGRESS" ||
                t.status === "STARTING" ||
                t.status === "FULL") ||
            mine.tournaments.find(
                (t) => t.status === "REGISTRATION" ||
                    t.status === "UPCOMING");

        if (!live) {
            return null;
        }

        this.follow(live.id);

        await this.refresh();

        // A match that was already playable when the connection
        // dropped is re-OFFERED, exactly as a matchReady would
        // have offered it. It is not re-entered: a reconnect is
        // not a decision to play, and readying on the strength of
        // one would seat a player who reloaded the page.
        if (isPlayable(this.state) &&
            this.myMatch && this.myMatch.matchId) {

            this._offerIfMine({
                tournamentId: this.tournamentId,
                matchId: this.myMatch.matchId,
                players: [this.userId]
            });

        }

        return this.snapshot();

    }

}
