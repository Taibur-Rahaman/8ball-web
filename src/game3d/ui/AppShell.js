import { VIEW } from "./ViewState.js";

// Read-only: the catalogue is used to CHECK that the codes mapped
// below name real states. AppShell renders nothing itself - the
// lobby's existing status element stays the single status
// surface, reached through LobbyView.showFeedback().
import { FEEDBACK } from "./Feedback.js";
import { maskUsername } from "../../../shared/identity/maskUsername.js";

// ============================================================
// APP SHELL
// ============================================================
//
// The orchestration that decides WHICH view is showing and when
// the socket connects. Extracted out of main3d.js rather than
// written inline, for one reason: main3d.js cannot be imported
// in a test without a browser, WebGL, Rapier's WASM and a canvas.
// This module has none of those dependencies, so the boot
// decisions can actually be asserted.
//
// main3d.js keeps ownership of Pool3D, GameplayScene and the
// single NetworkManager; it hands them here already constructed.
// Nothing in this file creates or disposes any of them.
//
// ---- authentication rule ----
// A token in localStorage is a claim, not proof. The shell only
// shows the LOBBY once the SERVER has accepted the handshake -
// the socket's "connect" event. A rejected handshake clears the
// session and returns to LOGIN. An ordinary network failure does
// neither: the token may be perfectly good and the server merely
// unreachable, so silently logging the player out would be wrong.
//
// ---- cold start: splash -> Home (Sir, 2026-12-23) ----
// Persistent login: once logged in, a player stays logged in
// until they log out themselves. On cold start/reopen the
// splash (mounted by main3d before the shell starts) stays up
// while the stored session restores, then Home appears
// directly. LOGIN is never shown first - no login flash. The
// splash cannot stick: if restore/connect takes longer than
// bootTimeoutMs, or restore reports the server unavailable,
// LOGIN is shown (session kept) and restore keeps retrying in
// the background, entering Home by itself when the server
// answers. Only a server refusal (401: logout elsewhere,
// password reset, admin revocation) or a deliberate logout on
// this browser ends the session.

/**
 * Handshake rejections, as emitted by the server's io.use()
 * guard and surfaced verbatim by NetworkManager's connect_error
 * handler. Matched rather than re-derived so there is one
 * definition of "your token is bad".
 */
const AUTH_FAILURES = [
    "Authentication required.",
    "TOKEN_EXPIRED",
    "Invalid authentication token."
];

/**
 * Stable server codes to shared feedback keys.
 *
 * The values are FEEDBACK keys, checked against the catalogue by
 * SEARCH_FAILURE_KEYS_ARE_REAL below rather than trusted - a
 * typo here would otherwise degrade silently into SERVER_ERROR
 * and look like a server fault forever.
 *
 * The codes are the ones the server actually emits:
 *
 *   NOT_FOUND               MatchmakingService.js:431, :455
 *   NOT_WAITING             MatchmakingService.js:480
 *   NOT_A_PLAYER            MatchmakingService.js:513
 *   CANCEL_FAILED           server.js:2255-2258
 *   COMPLIANCE_NOT_AVAILABLE server.js:2031-2034
 *
 * NOT_FOUND and NOT_WAITING both mean the table stopped being
 * joinable between the click and the join - someone else took
 * the seat, or the match moved on. That is ROOM_UNAVAILABLE and
 * it is a fact about the world, not a fault.
 *
 * NOT_A_PLAYER and CANCEL_FAILED are different: a correct client
 * should not be able to produce either, so they say the honest
 * thing rather than inventing a reassuring explanation.
 *
 * ---- COMPLIANCE_NOT_AVAILABLE, AND WHY IT IS NOT SERVER_ERROR
 * ---- (CP274)
 *
 * CP222's fail-closed eligibility boundary refuses MATCH_ENTRY
 * whenever no compliance policy is configured, which is the
 * posture of this repository today
 * (ComplianceModel.COMPLIANCE_POLICY_CONFIGURED === false). The
 * server says so precisely; this table used to drop the code and
 * fall through to SERVER_ERROR, so the player was told "something
 * went wrong, please try again" about a refusal that no amount of
 * retrying can change.
 *
 * Step424B: this used to map to MAINTENANCE ("under
 * maintenance, try again shortly") - a fake state. Nothing is
 * under maintenance; paid play is not open in the demo beta
 * (money OFF, no compliance policy configured) and retrying
 * shortly changes nothing. MONEY_NOT_OPEN says exactly that
 * and names the routes that DO work (practice, free
 * challenges). Mapping it here does NOT weaken the gate and
 * does not make the match joinable - it stops the client
 * lying about why the player was refused.
 */
const SEARCH_FAILURE_KEYS = Object.freeze({
    NOT_FOUND: "ROOM_UNAVAILABLE",
    NOT_WAITING: "ROOM_UNAVAILABLE",
    NOT_A_PLAYER: "SERVER_ERROR",
    CANCEL_FAILED: "SERVER_ERROR",
    COMPLIANCE_NOT_AVAILABLE: "MONEY_NOT_OPEN",
    // Join refusals the player can act on (audit fix batch
    // 2): the socket catch passes these stable codes through
    // instead of flattening them to SERVER_ERROR, and each
    // maps to copy naming the action that changes it.
    AUTO_MATCH_OFF: "AUTO_MATCH_OFF",
    INSUFFICIENT_BALANCE: "INSUFFICIENT_BALANCE",
    BOT_FILL_ONLY: "BOT_FILL_ONLY"
});

/** Every mapped value names a real catalogue entry. */
export const SEARCH_FAILURE_KEYS_ARE_REAL =
    Object.values(SEARCH_FAILURE_KEYS)
        .every((key) => Boolean(FEEDBACK[key]));

/**
 * Which feedback state a failed search should show.
 *
 * Reads ONLY a stable code, from `reason` (matchmaking:error) or
 * `error` (paidMatch:error). Deliberately never reads `message`:
 * see _onSearchFailed for what that field has been observed to
 * carry.
 *
 * Exported so the mapping can be tested without driving a socket.
 *
 * @param {object|null} payload
 * @returns {string} a FEEDBACK key.
 */
export function searchFailureKey(payload) {

    if (!payload || typeof payload !== "object") {
        return "SERVER_ERROR";
    }

    const code = typeof payload.reason === "string"
        ? payload.reason
        : (typeof payload.code === "string"
            ? payload.code
            : (typeof payload.error === "string"
                ? payload.error : null));

    if (code !== null &&
        Object.prototype.hasOwnProperty.call(
            SEARCH_FAILURE_KEYS, code)) {

        return SEARCH_FAILURE_KEYS[code];

    }

    return "SERVER_ERROR";

}


export function isAuthFailure(error) {

    const message = error && error.message
        ? String(error.message)
        : String(error || "");

    return AUTH_FAILURES.some((m) => message.includes(m));

}

/**
 * What the lobby says when a search ends without this player
 * pressing Cancel (2026-12-07). Keyed by the `reason` the server
 * puts on matchmaking:cancelled; an opponent's Cancel carries
 * `cancelledBy` instead. Every one of these follows
 * cancelWaitingMatch (or a void), which refunds every seat in the
 * same transaction, so "back in your balance" is a fact by the
 * time the message arrives. The player's own Cancel gets no
 * message: they know why they are back.
 */
export const CANCELLED_MESSAGES = Object.freeze({
    PLAYER_LEFT: "Your opponent left before the match started. " +
        "Your entry is back in your balance.",
    OPPONENT_CANCELLED: "Your opponent cancelled before the match " +
        "started. Your entry is back in your balance.",
    EXPIRED: "No opponent joined in time. " +
        "Your entry is back in your balance.",
    RELEASED: "Your search ended while you were away. " +
        "Your entry is back in your balance.",
    GONE: "Your search has ended."
});

export default class AppShell {

    /**
     * @param {object} deps - everything injected, nothing built.
     * @param {object} deps.viewState
     * @param {object} deps.authClient
     * @param {object} deps.networkManager - the ONE instance.
     * @param {object} deps.loginView
     * @param {object} deps.lobbyView
     */
    constructor(deps = {}) {

        this.viewState = deps.viewState;
        this.authClient = deps.authClient;
        this.networkManager = deps.networkManager;
        this.loginView = deps.loginView;
        this.lobbyView = deps.lobbyView;

        // Optional. main3d.js owns the DOM; this file stays
        // element-free apart from asking the view to show a
        // message. Absent in tests that do not care about it.
        this.searchingView = deps.searchingView || null;

        // ---- SEARCHING ----
        //
        // The match this player is queued for, or null. Set from
        // the SERVER's matchmaking:joined payload and never
        // invented locally: the client must not be able to name a
        // match it was not put into.
        this.searchingMatchId = null;

        // paidMatch:ready must be sent exactly ONCE per match. A
        // second one is refused server-side with
        // "Player not found or already ready" and surfaces as a
        // paidMatch:error, so the guard is here rather than
        // relying on the error path.
        this._readySentFor = null;

        // Disclosed House Computer fallback offer for this search, or
        // null. Set from houseBot:offer; accepting seats the labelled
        // house opponent, declining keeps waiting for a real player.
        this._houseBotOffer = null;
        this._houseBotAcceptSentFor = null;

        // The socket is created once by NetworkManager.connect().
        // Repeated connects would open extra sockets, so this
        // records that we have already asked for one.
        this._connectRequested = false;

        // socket.io re-emits "connect" on every reconnection.
        // Entering the lobby and re-fetching the balance on each
        // of those would be wrong, so the LOGIN -> LOBBY
        // transition happens once per session.
        this._enteredLobby = false;

        // BOT MATCH (2026-12-13): ({ matchId, bot, players }) =>
        // void, set by main3d. Fired when the server fills the
        // practice queue with a bot — the local game starts from
        // here, not from paidGame:started, and no ready is sent.
        this.onBotMatchFound = null;

        this._authExpiryUnsubscribe = null;

        // Cold-start restore. bootTimeoutMs bounds the splash;
        // restoreRetryMs is how often a kept-but-unavailable
        // session is retried behind the login screen.
        this.bootTimeoutMs = Number.isFinite(deps.bootTimeoutMs)
            ? deps.bootTimeoutMs
            : 8000;
        this.restoreRetryMs = Number.isFinite(deps.restoreRetryMs)
            ? deps.restoreRetryMs
            : 10000;
        this._bootTimer = null;
        this._restoreTimer = null;
        this._bootInProgress = false;
        // Bumped on logout/expiry/login so a late restore answer
        // can never resurrect a session that has since ended.
        this._bootGeneration = 0;

        if (this.authClient &&
            typeof this.authClient.onSessionExpired === "function") {

            this._authExpiryUnsubscribe =
                this.authClient.onSessionExpired((error) =>
                    this._onAuthExpired(error));

        }

        this._wireViews();

    }

    _wireViews() {

        if (this.loginView) {
            this.loginView.onSuccess = () => this._afterLogin();
        }

        if (this.lobbyView) {
            this.lobbyView.onLogout = () => this._afterLogout();
        }

        if (this.searchingView) {
            this.searchingView.onCancel = () => this.cancelSearch();
            // Additive hooks: the searching screen's disclosed House
            // Computer offer buttons. Views without them still work.
            this.searchingView.onHouseBotAccept = () =>
                this.acceptHouseBotOffer();
            this.searchingView.onHouseBotDecline = () =>
                this.declineHouseBotOffer();
        }

    }

    // =========================================================
    // MATCHMAKING
    // =========================================================
    //
    // Bound in _bindSocket via NetworkManager's existing callback
    // slots. No new protocol event is introduced anywhere in this
    // file - every name below already existed and was already
    // emitted by the server.

    _bindMatchmaking() {

        const net = this.networkManager;

        if (!net || this._matchmakingBound) {
            return false;
        }

        this._matchmakingBound = true;

        net.onMatchmakingJoined = (p) => this._onJoined(p);
        net.onMatchmakingUpdate = (p) => this._onUpdate(p);
        net.onMatchmakingError = (p) => this._onSearchFailed(p);
        net.onMatchmakingCancelled = (p) => this._onCancelled(p);
        net.onMatchmakingResumed = (p) => this._onResumed(p);
        net.onPaidMatchError = (p) => this._onSearchFailed(p);
        net.onHouseBotOffer = (p) => this._onHouseBotOffer(p);
        net.onHouseBotOfferClosed = (p) =>
            this._onHouseBotOfferClosed(p);

        return true;

    }

    /**
     * The Play button was pressed.
     *
     * LobbyView has ALREADY disabled itself synchronously before
     * calling this - see its _playHandler - so a second click
     * cannot arrive. This is the second line of defence, not the
     * first.
     *
     * @param {number} entryFee - smallest units, from the room
     *   the player picked. Never typed by the player, and the
     *   server re-checks it against its own allowlist regardless.
     * @param {object} [tier] - the StakeConfig tier, carried for
     *   display only. Nothing here reads a money value off it:
     *   entryFee above is what is sent, and the server decides
     *   what is actually charged.
     */
    startMatchmaking(entryFee, tier = null) {

        if (this.searchingMatchId || this._joinRequested) {
            return false;
        }

        // Kept so the searching screen and, later, the 3D
        // environment can name the room the player queued for.
        this.selectedStake = tier;

        if (!this.networkManager ||
            typeof this.networkManager.joinMatchmaking !==
                "function") {
            return false;
        }

        this._joinRequested = true;

        if (this.searchingView &&
            typeof this.searchingView.setStatus === "function") {

            this.searchingView.setStatus("Looking for an opponent…");

        }

        // Probed, not required: the DOM-free tests inject a
        // searching view with setStatus only.
        if (this.searchingView &&
            typeof this.searchingView.setStake === "function") {

            this.searchingView.setStake(tier);

        }

        if (this.searchingView &&
            typeof this.searchingView.setFound === "function") {

            this.searchingView.setFound(false);

        }

        // Enter SEARCHING immediately, before the server answers.
        // The stake is at risk from the moment this is emitted, so
        // the player must not be looking at an idle lobby in the
        // meantime.
        this.viewState.show(VIEW.SEARCHING);

        this.networkManager.joinMatchmaking(entryFee);

        return true;

    }

    /** The server accepted the join and named the match. */
    _onJoined(payload) {

        const matchId = payload && payload.match
            ? payload.match.id
            : null;

        if (!matchId) {
            return this._onSearchFailed({
                message: "Matchmaking did not return a match."
            });
        }

        this.searchingMatchId = matchId;

        this.viewState.show(VIEW.SEARCHING);


        if (this.searchingView &&
            typeof this.searchingView.setStatus === "function") {

            this.searchingView.setStatus(
                payload.action === "JOINED"
                    ? "Opponent found - starting…"
                    : "Waiting for an opponent…"
            );

        }

        // A player who joins an existing match completes it, so
        // the match is already full from their point of view.
        if (payload.action === "JOINED") {
            this._sendReadyOnce(matchId);
        }

        return true;

    }

    /**
     * Someone joined or left the room this player is queued in.
     *
     * "Full" is inferred from action === "JOINED", which the server
     * emits when the SECOND player is seated. Since 2026-12-07 that
     * one also carries `players` ({userId, username} per seat), so
     * the searching screen can name the opponent.
     */
    _onUpdate(payload) {

        if (!payload || payload.matchId !== this.searchingMatchId) {
            return false;
        }

        if (payload.action === "JOINED") {

            this._dropHouseBotOffer();
            this._showOpponent(payload.players);

            // The player who was waiting FIRST still had "Waiting for
            // an opponent…" under OPPONENT FOUND (seen in a real
            // match, 2026-12-08): only the second to join was told.
            // Same words _onJoined uses for the second seat.
            if (this.searchingView &&
                typeof this.searchingView.setStatus === "function") {
                this.searchingView.setStatus("Opponent found - starting…");
            }

            return this._sendReadyOnce(payload.matchId);

        }

        // ---- BOT FILLED (2026-12-13) ----
        //
        // The practice queue's bot arrived. The searching screen
        // names the opponent (the generated username, via
        // _showOpponent) exactly like a human opponent.
        // Co-founder decision 9: no AI disclosure, no level.
        // No ready handshake: the bot seat is READY by
        // construction and the match row is already PLAYING. The
        // local bot game starts from onBotMatchFound; the table
        // opens from there, not from paidGame:started.
        if (payload.action === "BOT_FILLED" && payload.bot) {

            this._dropHouseBotOffer();
            this._showOpponent(payload.players);

            if (this.searchingView &&
                typeof this.searchingView.setFound === "function") {
                this.searchingView.setFound(true);
            }

            if (this.searchingView &&
                typeof this.searchingView.setStatus === "function") {
                this.searchingView.setStatus("Opponent found - starting…");
            }

            if (typeof this.onBotMatchFound === "function") {
                this.onBotMatchFound({
                    matchId: payload.matchId,
                    bot: payload.bot,
                    botUserId: payload.botUserId || null,
                    players: payload.players || []
                });
            }

            return true;

        }

        return false;

    }

    /**
     * Names the other seat on the searching screen, when the server
     * said who it is. Only a seat that is not this player's own
     * (by the signed-in user id) is ever shown; with no known id,
     * nothing is guessed and the screen keeps saying OPPONENT.
     */
    _showOpponent(players) {

        const view = this.searchingView;
        const me = this.authClient ? this.authClient.userId : null;

        if (!Array.isArray(players) || !me || !view ||
            typeof view.setOpponent !== "function") {
            return false;
        }

        const other = players.find((p) =>
            p && typeof p.userId === "string" && p.userId !== me);

        if (!other || typeof other.username !== "string" ||
            other.username.trim() === "") {
            return false;
        }

        // The ratings ride with the names (2026-12-08). Display
        // only, like the name.
        const mine = players.find((p) => p && p.userId === me);

        // Decision 12: a human opponent is masked from the moment
        // they are found, not only once play starts - the
        // searching screen is part of the match, and the table
        // will show this same masked form. A disclosed House
        // Computer seat is NOT masked: its label is the one
        // clear name it is shown under (houseBot flag, server-set).
        const isHouseBot = other.houseBot === true;

        view.setOpponent(
            isHouseBot
                ? other.username
                : maskUsername(other.username),
            Number.isInteger(other.rating) ? other.rating : null,
            mine && Number.isInteger(mine.rating) ? mine.rating : null,
            Number.isInteger(other.level) ? other.level : null,
            {
                avatar: typeof other.avatar === "string"
                    ? other.avatar : null,
                // Games are from MY seat's perspective as
                // the server keyed them on my row.
                games: mine && mine.games ? mine.games : null,
                myLevel: mine && Number.isInteger(mine.level)
                    ? mine.level : null,
                myAvatar: mine && typeof mine.avatar === "string"
                    ? mine.avatar : null,
                houseBot: isHouseBot
            }
        );

        return true;

    }

    // =========================================================
    // DISCLOSED HOUSE COMPUTER FALLBACK (paid 1v1)
    // =========================================================
    //
    // After 10s with no real opponent the server sends
    // houseBot:offer. The player may accept (seat the clearly
    // labelled House Computer through the normal stake/escrow
    // path and the usual ready flow) or decline (no seat, keep
    // waiting for a real player). All identity and money
    // decisions stay server-side; this only forwards the choice.

    _dropHouseBotOffer() {

        this._houseBotOffer = null;
        this._houseBotAcceptSentFor = null;

        if (this.searchingView &&
            typeof this.searchingView.clearHouseBotOffer === "function") {
            this.searchingView.clearHouseBotOffer();
        }

    }

    _onHouseBotOffer(payload) {

        if (!payload || !payload.matchId ||
            payload.matchId !== this.searchingMatchId) {
            return false;
        }

        if (this._readySentFor === payload.matchId) {
            return false;
        }

        this._houseBotOffer = payload;

        if (this.searchingView &&
            typeof this.searchingView.setHouseBotOffer === "function") {
            this.searchingView.setHouseBotOffer(payload);
        }

        return true;

    }

    _onHouseBotOfferClosed(payload) {

        if (!payload || !payload.matchId ||
            payload.matchId !== this.searchingMatchId) {
            return false;
        }

        this._dropHouseBotOffer();
        return true;

    }

    /** Player tapped "Play the house computer" on the offer. */
    acceptHouseBotOffer() {

        const matchId = this.searchingMatchId;

        if (!matchId || !this._houseBotOffer ||
            this._houseBotOffer.matchId !== matchId ||
            this._houseBotAcceptSentFor === matchId) {
            return false;
        }

        if (!this.networkManager ||
            typeof this.networkManager.acceptHouseBot !== "function") {
            return false;
        }

        this._houseBotAcceptSentFor = matchId;
        this._houseBotOffer = null;

        if (this.searchingView &&
            typeof this.searchingView.clearHouseBotOffer === "function") {
            this.searchingView.clearHouseBotOffer();
        }

        if (this.searchingView &&
            typeof this.searchingView.setStatus === "function") {
            this.searchingView.setStatus(
                "Seating the House Computer\u2026");
        }

        return this.networkManager.acceptHouseBot(matchId);

    }

    /** Player tapped "Keep waiting for a human" on the offer. */
    declineHouseBotOffer() {

        const matchId = this.searchingMatchId;

        if (!matchId || !this._houseBotOffer ||
            this._houseBotOffer.matchId !== matchId) {
            return false;
        }

        if (!this.networkManager ||
            typeof this.networkManager.declineHouseBot !== "function") {
            return false;
        }

        this._houseBotOffer = null;

        if (this.searchingView &&
            typeof this.searchingView.clearHouseBotOffer === "function") {
            this.searchingView.clearHouseBotOffer();
        }

        if (this.searchingView &&
            typeof this.searchingView.setStatus === "function") {
            this.searchingView.setStatus(
                "Waiting for a real player\u2026");
        }

        return this.networkManager.declineHouseBot(matchId);

    }

    /**
     * paidMatch:ready, at most once per match.
     *
     * Duplicate matchmaking:update events are expected - the
     * server broadcasts to the whole room, so both players see
     * the same one - and a second ready is an error server-side.
     */
    _sendReadyOnce(matchId) {

        if (!matchId || this._readySentFor === matchId) {
            return false;
        }

        // Both seats are filled. Informational: the table still
        // opens on the server's paidGame:started.
        if (this.searchingView &&
            typeof this.searchingView.setFound === "function") {

            this.searchingView.setFound(true);

        }

        if (!this.networkManager ||
            typeof this.networkManager.readyPaidMatch !==
                "function") {
            return false;
        }

        this._readySentFor = matchId;

        this.networkManager.readyPaidMatch(matchId);

        return true;

    }

    /** The Cancel button in the searching view. */
    cancelSearch() {

        const matchId = this.searchingMatchId;

        if (!matchId || !this.networkManager ||
            typeof this.networkManager.cancelMatchmaking !==
                "function") {

            // Nothing to cancel - do not strand the player in
            // SEARCHING because of it.
            this._leaveSearching();

            return false;

        }

        if (this.searchingView &&
            typeof this.searchingView.setStatus === "function") {

            this.searchingView.setStatus("Cancelling…");

        }

        return this.networkManager.cancelMatchmaking(matchId);

    }

    /**
     * The server cancelled the search and refunded it: the player
     * pressed Cancel, or (2026-12-07) the server ended it because the
     * opponent's app had gone (PLAYER_LEFT) or the search had waited
     * too long (EXPIRED). The last two now arrive unasked, so one
     * that names a different match than this screen is waiting on
     * changes nothing, and the player is told why they are back.
     */
    _onCancelled(payload = null) {

        const matchId = payload && payload.matchId;

        // Only the search this screen is waiting on. A cancellation
        // that names a match while nothing is being searched for
        // (a late duplicate, or one for a seat in some other tab)
        // must not pull the player out of wherever they are now.
        if (matchId && matchId !== this.searchingMatchId) {
            return null;
        }

        const reason = payload &&
            (payload.reason ||
                (payload.cancelledBy ? "OPPONENT_CANCELLED" : null));

        this._leaveSearching(
            (reason && CANCELLED_MESSAGES[reason]) || "");

        return VIEW.LOBBY;

    }

    /**
     * The answer to matchmaking:resume, sent after a reconnect
     * while searching: the search still stands, and the server
     * has put this new socket back in the match's room. If the
     * other seat filled while this phone was away, the
     * matchmaking:update that announced it went to the old socket,
     * so ready is sent from here instead (once, as always).
     */
    _onResumed(payload) {

        if (!payload || !payload.matchId ||
            payload.matchId !== this.searchingMatchId) {
            return false;
        }

        if (payload.full !== true) {
            return false;
        }

        if (this.searchingView &&
            typeof this.searchingView.setStatus === "function") {

            this.searchingView.setStatus("Opponent found - starting…");

        }

        return this._sendReadyOnce(payload.matchId);

    }

    /**
     * Anything that ends the search unhappily: matchmaking:error
     * (bad stake, insufficient balance) or paidMatch:error (a
     * ready that was refused).
     *
     * Both land here so there is ONE way out of SEARCHING for
     * failure, and no combination of events can leave the player
     * stuck on a spinner.
     *
     * ---- CP164: payload.message IS NOT RENDERED ----
     *
     * This read `payload.message` and handed it to
     * lobbyView.setStatus, which printed it verbatim. The old
     * test asserted exactly that, calling it "the SERVER's own
     * words reach the player, unaltered".
     *
     * The server does not always send words. Two of its emit
     * sites are catch blocks:
     *
     *     server.js:1984-1990   matchmaking:error
     *     server.js:3111-3116   paidMatch:error
     *
     * both of the form `{ message: error.message }`, where the
     * error came out of MatchmakingService. Two of the throws it
     * can carry are
     *
     *     "No wallet for user <uuid>"                (:558-560)
     *     "Locked balance <n> is less than escrow
     *      amount <n> for user <uuid>"               (:575-579)
     *
     * - ANOTHER player's user id and their locked balance, drawn
     * from the escrow row rather than from the socket's own
     * session, rendered on an unrelated player's lobby. A pg
     * driver failure in the same transaction arrives by the same
     * route.
     *
     * _onConnectError six hundred lines below already states the
     * rule this path was missing: "Never the raw error: it can
     * carry a stack or a server internal." So the message is not
     * sanitised, filtered or truncated here - it is not read at
     * all. Only a stable CODE decides what the player sees, and
     * an unrecognised one resolves to SERVER_ERROR.
     *
     * The server-side half - emitting codes from those two catch
     * blocks and keeping the detail in the log - is a separate
     * checkpoint. This one cannot change server code, and the
     * client should not be trusting that field regardless.
     */
    _onSearchFailed(payload) {

        const key = searchFailureKey(payload);

        this._leaveSearching();

        if (this.lobbyView &&
            typeof this.lobbyView.showFeedback === "function") {

            this.lobbyView.showFeedback(key);

        }

        return VIEW.LOBBY;

    }

    /**
     * The single exit from SEARCHING back to the lobby.
     *
     * Clears the queued match, releases the ready guard and
     * re-enables Play. Every failure and cancellation path routes
     * through here so none of them can forget one of the three.
     */
    _leaveSearching(message = "") {

        this.searchingMatchId = null;
        this._joinRequested = false;
        this._readySentFor = null;
        this.selectedStake = null;
        this._dropHouseBotOffer();

        if (this.searchingView &&
            typeof this.searchingView.setFound === "function") {

            this.searchingView.setFound(false);

        }

        if (message && this.lobbyView &&
            typeof this.lobbyView.setStatus === "function") {

            this.lobbyView.setStatus(message);

        }

        this._releasePlay();

        return this.viewState.show(VIEW.LOBBY);

    }

    /**
     * Hands the Play button back.
     *
     * Only ever re-enables a button that was enabled to begin
     * with: lobbyView.playEnabled stays false while Play is
     * switched off for the release, so this cannot turn it on
     * behind the activation step.
     */
    _releasePlay() {

        if (!this.lobbyView ||
            typeof this.lobbyView.setPlayEnabled !== "function") {
            return false;
        }

        if (this.lobbyView.playEnabled !== true) {
            return false;
        }

        this.lobbyView.setPlayEnabled(true);

        return true;

    }

    /**
     * The match actually started. Called from main3d.js on
     * paidGame:started, which is the only authority for it.
     */
    onMatchStarted() {

        this._joinRequested = false;
        this.searchingMatchId = null;
        this._dropHouseBotOffer();

        if (this.searchingView &&
            typeof this.searchingView.setStatus === "function") {

            this.searchingView.setStatus("");

        }

        return this.showMatch();

    }

    /**
     * A terminal outcome - gameOver or matchVoided. Returns the
     * player to the lobby with Play available again.
     */
    onMatchEnded() {

        this._readySentFor = null;

        return this._leaveSearching();

    }

    /**
     * The boot decision.
     *
     * No stored session (or a deliberate logout on this
     * browser): LOGIN at once. A stored session: show NOTHING -
     * the splash main3d mounted stays up - while the session
     * restores, then connect; LOBBY appears on the socket's
     * "connect", LOGIN only if the server refuses the session
     * or the boot timeout passes. Never a login flash, never a
     * stuck splash.
     *
     * @returns {string|null} the view shown synchronously, or
     *   null while restoring behind the splash.
     */
    start() {

        // A page reload keeps the stored session, so restart the
        // automatic refresh scheduler as well. Login/register
        // already start it through AuthClient._store().
        if (this.authClient &&
            typeof this.authClient.startAutoRefresh === "function") {

            this.authClient.startAutoRefresh();

        }

        const auth = this.authClient;

        const mayHaveSession = Boolean(auth) &&
            !auth.signedOut &&
            Boolean(auth.accessToken || auth.hasSession);

        if (!mayHaveSession) {

            // No stored session: show LOGIN and do NOT open a
            // socket. An unauthenticated connect would be
            // rejected by the handshake guard anyway, and asking
            // is a wasted round trip that produces a confusing
            // error.
            this.viewState.show(VIEW.LOGIN);

            return VIEW.LOGIN;

        }

        if (this._bootInProgress) {
            return null;
        }

        this._bootInProgress = true;

        const generation = ++this._bootGeneration;

        this._armBootTimeout(generation);
        this._restoreSession(generation);

        return null;

    }

    /** Bounds the splash: slow restore/connect -> LOGIN. */
    _armBootTimeout(generation) {

        this._clearBootTimer();

        this._bootTimer = setTimeout(() => {

            this._bootTimer = null;

            if (generation !== this._bootGeneration ||
                this._enteredLobby) {
                return;
            }

            // The session is KEPT - this is only the splash
            // giving up. Restore/reconnect continue behind the
            // login screen and enter Home when they succeed.
            if (this.viewState.getCurrentView() !== VIEW.LOGIN) {

                this.viewState.show(VIEW.LOGIN);

                if (this.loginView &&
                    typeof this.loginView._setMessage ===
                        "function") {

                    this.loginView._setMessage(
                        "Cannot reach the server. Retrying...",
                        "busy"
                    );

                }

            }

        }, this.bootTimeoutMs);

        if (this._bootTimer &&
            typeof this._bootTimer.unref === "function") {
            this._bootTimer.unref();
        }

    }

    _clearBootTimer() {

        if (this._bootTimer !== null) {
            clearTimeout(this._bootTimer);
            this._bootTimer = null;
        }

    }

    _clearRestoreTimer() {

        if (this._restoreTimer !== null) {
            clearTimeout(this._restoreTimer);
            this._restoreTimer = null;
        }

    }

    /** One restore attempt; retries while unavailable. */
    _restoreSession(generation) {

        const auth = this.authClient;

        if (!auth || typeof auth.restoreSession !== "function") {

            // Legacy/fake client with only a stored token: the
            // handshake is the verdict, exactly as before - but
            // still behind the splash, not a login flash.
            this._connect(auth ? auth.accessToken : null);

            return;

        }

        let attempt;

        try {
            attempt = auth.restoreSession({
                timeoutMs: this.bootTimeoutMs
            });
        } catch {
            attempt = Promise.resolve({ status: "unavailable" });
        }

        Promise.resolve(attempt)
            .then((result) =>
                this._onRestoreResult(result, generation))
            .catch(() => this._onRestoreResult(
                { status: "unavailable" }, generation));

    }

    _onRestoreResult(result, generation) {

        if (generation !== this._bootGeneration ||
            this._enteredLobby ||
            (this.authClient && this.authClient.signedOut)) {
            return;
        }

        const status = result && result.status;

        if (status === "restored") {

            const token = this.authClient
                ? this.authClient.accessToken
                : null;

            if (token) {
                this._connect(token);
                return;
            }

            // Restored without a token cannot handshake; fall
            // through to unavailable and keep retrying.

        }

        if (status === "signed-out") {

            this._bootInProgress = false;
            this._clearBootTimer();
            this._clearRestoreTimer();
            this.viewState.show(VIEW.LOGIN);

            return;

        }

        // Unavailable (offline / deploy / timeout): login for
        // now, session kept, retry behind it until Home.
        this._clearBootTimer();

        if (this.viewState.getCurrentView() !== VIEW.LOGIN) {

            this.viewState.show(VIEW.LOGIN);

            if (this.loginView &&
                typeof this.loginView._setMessage === "function") {

                this.loginView._setMessage(
                    "Cannot reach the server. Retrying...",
                    "busy"
                );

            }

        }

        this._clearRestoreTimer();

        this._restoreTimer = setTimeout(() => {

            this._restoreTimer = null;

            if (generation === this._bootGeneration &&
                !this._enteredLobby) {
                this._restoreSession(generation);
            }

        }, this.restoreRetryMs);

        if (this._restoreTimer &&
            typeof this._restoreTimer.unref === "function") {
            this._restoreTimer.unref();
        }

    }

    _connect(token) {

        if (this._connectRequested || !this.networkManager) {
            return false;
        }

        this._connectRequested = true;

        this.networkManager.connect(token);

        this._bindSocket();

        return true;

    }

    _bindSocket() {

        const socket = this.networkManager
            ? this.networkManager.socket
            : null;

        if (!socket || this._socketBound) {
            return;
        }

        this._socketBound = true;

        // NetworkManager owns the refresh/reconnect attempt. This
        // callback runs only after that recovery path has failed.
        if (this.networkManager) {
            this.networkManager.onAuthExpired = (error) =>
                this._onAuthExpired(error);
        }

        socket.on("connect", () => this._onConnected());

        socket.on("connect_error", (error) =>
            this._onConnectError(error));

        this._bindMatchmaking();

    }

    _onConnected() {

        // Guarded: socket.io fires this again after every
        // reconnect, and the lobby must not be re-entered
        // mid-match.
        if (this._enteredLobby) {

            // A reconnect in the middle of a search. The new
            // socket is in no rooms, so ask the server where the
            // search stands (see _onResumed and _onCancelled).
            if (this.searchingMatchId && this.networkManager &&
                typeof this.networkManager.resumeMatchmaking ===
                    "function") {

                this.networkManager.resumeMatchmaking(
                    this.searchingMatchId);

            }

            return;
        }

        this._enteredLobby = true;
        this._bootInProgress = false;
        this._clearBootTimer();
        this._clearRestoreTimer();

        this.viewState.show(VIEW.LOBBY);

        if (this.lobbyView &&
            typeof this.lobbyView.refreshBalance === "function") {

            this.lobbyView.refreshBalance();

        }

    }

    _onAuthExpired(error) {

        this._bootGeneration += 1;
        this._bootInProgress = false;
        this._clearBootTimer();
        this._clearRestoreTimer();

        if (this.authClient &&
            typeof this.authClient.logout === "function") {

            this.authClient.logout();

        }

        this._connectRequested = false;
        this._socketBound = false;
        this._enteredLobby = false;
        this._matchmakingBound = false;
        this.searchingMatchId = null;
        this._joinRequested = false;
        this._readySentFor = null;

        if (this.networkManager) {
            this.networkManager.matchId = null;
            this.networkManager.matchPlayers = [];
        }

        this.viewState.show(VIEW.LOGIN);

        return error;

    }

    _onConnectError(error) {

        if (isAuthFailure(error)) {

            // NetworkManager handles the refresh-token rotation
            // and retries the handshake with the new access token.
            // Do NOT log out here: this callback fires before that
            // asynchronous recovery has completed.
            return "AUTH_REFRESH";

        }

        // Anything else - server down, DNS, CORS - is NOT an
        // authentication problem. The session stays, and the
        // player is told something safe. Never the raw error:
        // it can carry a stack or a server internal.
        if (this.loginView &&
            typeof this.loginView._setMessage === "function") {

            this.loginView._setMessage(
                "Cannot reach the server. Retrying...", "busy"
            );

        }

        return "NETWORK";

    }

    /** LoginView reported a successful sign-in. */
    _afterLogin() {

        this._bootGeneration += 1;
        this._bootInProgress = false;
        this._clearBootTimer();
        this._clearRestoreTimer();

        const token = this.authClient
            ? this.authClient.accessToken
            : null;

        if (!token) {
            return false;
        }

        // Still LOGIN at this point. The lobby appears only once
        // the server accepts the handshake - a token that looks
        // valid locally may still be refused.
        return this._connect(token);

    }

    /**
     * LobbyView already called authClient.logout() before this
     * runs - see LobbyView.logout(). This must not call it again.
     */
    _afterLogout() {

        this._bootGeneration += 1;
        this._bootInProgress = false;
        this._clearBootTimer();
        this._clearRestoreTimer();

        // Manual logout must end the session SERVER-side too,
        // not just clear this tab: revoke the refresh token and
        // clear the cookies. LobbyView already cleared local
        // keys (and set the signed-out marker); the cookie is
        // what the server needs. Fire-and-forget - the marker
        // protects this browser even if the request is lost.
        const auth = this.authClient;

        if (auth && typeof auth.manualLogout === "function") {

            try {

                const pending = auth.manualLogout();

                if (pending &&
                    typeof pending.catch === "function") {
                    pending.catch(() => {});
                }

            } catch {
                // Local logout already happened; nothing to undo.
            }

        }

        const socket = this.networkManager
            ? this.networkManager.socket
            : null;

        if (socket && socket.connected &&
            typeof socket.disconnect === "function") {

            socket.disconnect();

        }

        // Allow a fresh connect for the next sign-in. The
        // NetworkManager itself is NOT recreated - one per page.
        this._connectRequested = false;
        this._socketBound = false;
        this._enteredLobby = false;
        this._matchmakingBound = false;
        this.searchingMatchId = null;
        this._joinRequested = false;
        this._readySentFor = null;

        if (this.networkManager) {
            this.networkManager.matchId = null;
            this.networkManager.matchPlayers = [];
        }

        this.viewState.show(VIEW.LOGIN);

        return VIEW.LOGIN;

    }

    /** The live table. Called via onMatchStarted(). */
    showMatch() {
        return this.viewState.show(VIEW.MATCH);
    }

    showResult() {
        return this.viewState.show(VIEW.RESULT);
    }

}
