import { io } from "socket.io-client";

import { API_ORIGIN } from "./apiConfig.js";
import AuthClient from "./AuthClient.js";

export default class NetworkManager {

    constructor() {

        this.socket = null;

        // Current match identity, populated from the existing
        // matchmaking / paidGame:started events. Read by the 3D
        // gameplay layer; never sent as an identity claim.
        this.matchId = null;
        this.matchPlayers = [];

        this.onMatchmakingJoined = null;
        this.onMatchmakingUpdate = null;
        this.onMatchmakingError = null;
        this.onMatchmakingCancelled = null;
        this.onMatchmakingResumed = null;
        // Disclosed House Computer fallback (paid 1v1): server offers a
        // labelled house seat after 10s; the player may accept or decline.
        this.onHouseBotOffer = null;
        this.onHouseBotOfferClosed = null;

        this.onPaidMatchUpdate = null;
        this.onPaidGameStarted = null;
        this.onPaidMatchError = null;

        // Called only after an authentication handshake fails AND
        // the refresh-token path cannot recover the session.
        // A temporary network failure never reaches this callback.
        this.onAuthExpired = null;

        this._authRefreshPromise = null;

    }

    /**
     * Opens the Socket.IO connection.
     *
     * The server runs an io.use() handshake guard that rejects any
     * socket without a valid access token, so an argument-less
     * connect() will fail with "Authentication required" and leave
     * socket.connected === false. Log in first (POST
     * /api/auth/login) and pass the accessToken here.
     *
     * @param {string} [accessToken] - falls back to the token
     *   stored in localStorage under "accessToken".
     */
    connect(accessToken) {

        const token =
            accessToken ||
            (typeof localStorage !== "undefined"
                ? localStorage.getItem("accessToken")
                : null);

        if (!token) {

            console.error(
                "No access token. The server will reject this " +
                "handshake. Log in first, e.g.\n" +
                "  await poolAuth.login('playerA', 'testpass123')"
            );

        }

        // Same origin resolution the REST clients use, so a
        // phone that can log in can also open the socket. See
        // apiConfig.js.
        this.socket = io(
            // Empty means same-origin (the Vite dev proxy path);
            // io() wants undefined rather than "" for that.
            API_ORIGIN || undefined,
            {
                // Resolve the token for EVERY handshake/reconnect.
                // Socket.IO can reconnect much later than the first
                // connect call, so a value captured here would be
                // stale after access-token rotation.
                auth: (callback) => {
                    callback({
                        token: AuthClient.accessToken || token
                    });
                },

                // Websocket first (2026-12-14): the common case
                // should not pay long-polling latency on shot
                // acceptance while an upgrade is negotiated.
                // Polling stays as the fallback for proxies or
                // carriers that break the websocket handshake -
                // this is not websocket-only.
                transports: ["websocket", "polling"],

                reconnection: true,
                reconnectionAttempts: Infinity,
                reconnectionDelay: 1000,
                // Step413 reconnect-storm guard: jittered
                // backoff to 10s so a server restart does not
                // bring every client back in the same second.
                reconnectionDelayMax: 10000,
                randomizationFactor: 0.5
            }
        );

        this.socket.on("connect", () => {

            console.log(
                "SOCKET CONNECTED:",
                this.socket.id,
                "via",
                this.socket.io.engine.transport.name
            );

        });

        this.socket.on("disconnect", (reason) => {

            console.warn(
                "SOCKET DISCONNECTED:",
                reason
            );

        });

        this.socket.on("connect_error", (error) => {

            console.error(
                "SOCKET CONNECTION ERROR:",
                error.message
            );

            if (this._isAuthFailure(error)) {
                this._recoverAuthConnection();
            }

        });

        this.socket.on(
            "matchmaking:joined",
            (data) => {

                console.log(
                    "Matchmaking joined:",
                    data
                );

                // Establish match identity as early as the server
                // offers it. paidGame:started still overwrites
                // this when the match actually begins, so there is
                // one field and one authority - this only fills it
                // in sooner. Matchmaking behaviour is unchanged:
                // nothing is emitted and no branch depends on it.
                if (data && data.matchId) {
                    this.matchId = data.matchId;
                }

                if (this.onMatchmakingJoined) {
                    this.onMatchmakingJoined(data);
                }

            }
        );


        this.socket.on(
            "matchmaking:update",
            (data) => {

                console.log(
                    "Matchmaking update:",
                    data
                );

                if (this.onMatchmakingUpdate) {
                    this.onMatchmakingUpdate(data);
                }

            }
        );


        // The player left the queue - their own doing, or the
        // opponent's. The stake has ALREADY been refunded by
        // cancelWaitingMatch before this is emitted; nothing here
        // moves money or computes a balance.
        this.socket.on(
            "matchmaking:cancelled",
            (data) => {

                console.log("Matchmaking cancelled:", data);

                // The match is over before it began. Clear the
                // identity so nothing downstream believes it is
                // still queued.
                if (data && data.matchId &&
                    data.matchId === this.matchId) {

                    this.matchId = null;
                    this.matchPlayers = [];

                }

                if (this.onMatchmakingCancelled) {
                    this.onMatchmakingCancelled(data);
                }

            }
        );

        // The answer to resumeMatchmaking(): the search still
        // stands and this socket is back in its room.
        this.socket.on(
            "matchmaking:resumed",
            (data) => {

                if (this.onMatchmakingResumed) {
                    this.onMatchmakingResumed(data);
                }

            }
        );

        this.socket.on(
            "matchmaking:error",
            (data) => {

                console.error(
                    "Matchmaking error:",
                    data
                );

                if (this.onMatchmakingError) {
                    this.onMatchmakingError(data);
                }

            }
        );

        // ---- HOUSE COMPUTER FALLBACK (paid 1v1, disclosed) ----
        //
        // The server offers a clearly labelled house opponent after a
        // wait. Nothing is seated until the player accepts; declining
        // keeps the search waiting for a human. No money moves here.
        this.socket.on("houseBot:offer", (data) => {
            if (this.onHouseBotOffer) {
                this.onHouseBotOffer(data);
            }
        });

        this.socket.on("houseBot:offerClosed", (data) => {
            if (this.onHouseBotOfferClosed) {
                this.onHouseBotOfferClosed(data);
            }
        });

        // =====================================================
        // TOURNAMENT EVENTS
        // =====================================================
        //
        // Forwarded, not acted on. Each one means "the bracket
        // moved" and the screen that cares refetches from the
        // server; nothing here updates a bracket, a standing or
        // a payout from a payload.
        //
        // These arrive only in `tournament:<id>` rooms, which the
        // server admits a socket to after checking
        // tournament_players. Receiving one is therefore already
        // proof of membership.

        this.socket.on("tournament:matchReady", (data) => {

            if (this.onTournamentMatchReady) {
                this.onTournamentMatchReady(data);
            }

        });

        this.socket.on("tournament:finished", (data) => {

            if (this.onTournamentFinished) {
                this.onTournamentFinished(data);
            }

        });

        this.socket.on("tournament:started", (data) => {

            if (this.onTournamentStarted) {
                this.onTournamentStarted(data);
            }

        });

        this.socket.on(
            "tournament:registrationChanged",
            (data) => {

                if (this.onTournamentRegistrationChanged) {
                    this.onTournamentRegistrationChanged(data);
                }

            }
        );

        // Sent on connect when the server rejoined this socket to
        // its tournament rooms. Carries ids and nothing else -
        // the client refetches the real state over REST.
        this.socket.on("tournament:resubscribed", (data) => {

            if (this.onTournamentResubscribed) {
                this.onTournamentResubscribed(data);
            }

        });

        this.socket.on("tournament:subscribed", (data) => {

            if (data && data.subscribed === false) {

                console.warn(
                    "Tournament subscription refused:",
                    data.reason
                );

            }

            if (this.onTournamentSubscribed) {
                this.onTournamentSubscribed(data);
            }

        });

        this.socket.on("paidMatch:update", (data) => {
            console.log("=== PAID MATCH UPDATE ===");
            console.log(data);

            if (this.onPaidMatchUpdate) {
                this.onPaidMatchUpdate(data);
            }
        });

        this.socket.on("paidGame:started", (data) => {
            console.log("=== PAID GAME STARTED ===");
            console.log(data);

            // Retain the match identity. This event was already
            // being received and forwarded, but nothing kept the
            // matchId, so the 3D gameplay layer had no match to
            // bind its network adapter to.
            //
            // Storing it here rather than inventing a second
            // source keeps one authority for match identity on
            // the client. The USER identity still comes from the
            // authenticated handshake server-side and is never
            // set here.
            this.matchId = data && data.matchId
                ? data.matchId
                : null;

            this.matchPlayers =
                (data && data.players) || [];

            // ---- VISUAL ONLY ----
            //
            // The stake the SERVER created the match at. Kept so
            // the table can show the right venue, and for nothing
            // else: no balance, escrow or settlement decision
            // reads it, and the server never asks the client what
            // the match cost.
            this.matchEntryFee =
                (data && Number.isInteger(data.entryFee))
                    ? data.entryFee
                    : null;

            if (this.onPaidGameStarted) {
                this.onPaidGameStarted(data);
            }
        });

        this.socket.on("paidMatch:error", (data) => {
            console.error("=== PAID MATCH ERROR ===");
            console.error(data);

            if (this.onPaidMatchError) {
                this.onPaidMatchError(data);
            }
        });


    }

    _isAuthFailure(error) {

        const message = error && error.message
            ? String(error.message)
            : String(error || "");

        return (
            message.includes("Authentication required.") ||
            message.includes("TOKEN_EXPIRED") ||
            message.includes("Invalid authentication token.")
        );

    }

    /**
     * Recover a rejected socket handshake without throwing the
     * player out of a live match.
     *
     * AuthClient owns refresh-token rotation. NetworkManager owns
     * the socket, so after refresh it simply allows Socket.IO to
     * retry with the NEW access token via the dynamic auth callback
     * installed above. PoolNetworkAdapter already listens for
     * `connect` and requests authoritative match state again.
     */
    _recoverAuthConnection() {

        if (this._authRefreshPromise) {
            return this._authRefreshPromise;
        }

        // A deliberate logout in this browser must not be
        // undone by a racing socket reconnect.
        if (AuthClient.signedOut) {

            if (typeof this.onAuthExpired === "function") {
                this.onAuthExpired(
                    new Error("Signed out."));
            }

            return Promise.resolve(false);

        }

        this._authRefreshPromise = AuthClient.refresh()
            .then(() => {

                if (!this.socket) {
                    return false;
                }

                if (!this.socket.connected) {
                    this.socket.connect();
                }

                return true;

            })
            .catch((error) => {

                // Do not log the player out for a network
                // outage, a deploy 5xx, or a rate limit.
                // AuthClient's automatic refresh retry will keep
                // trying while the refresh token remains valid,
                // and socket.io's own reconnection re-asks here.
                if (AuthClient.isTransientAuthError(error)) {
                    return false;
                }

                if (typeof this.onAuthExpired === "function") {
                    this.onAuthExpired(error);
                }

                return false;

            })
            .finally(() => {
                this._authRefreshPromise = null;
            });

        return this._authRefreshPromise;

    }

    /**
     * Ready up in a database-backed paid match.
     *
     * No userId argument: the server takes identity from the
     * authenticated handshake and ignores anything the client
     * sends, so passing one here would be misleading.
     */
    readyPaidMatch(matchId) {
        if (!matchId) {
            console.error("Paid match ready requires matchId");
            return;
        }

        console.log("Sending paidMatch:ready:", { matchId });

        this.socket.emit("paidMatch:ready", { matchId });
    }

    /**
     * Report a finished bot match (2026-12-13).
     *
     * The local bot game ended; the server closes the match row
     * and the audit log from this. Fire-and-forget: a failed
     * report leaves the row PLAYING (residue, no money) and must
     * never re-open the table. No userId argument — the server
     * takes identity from the authenticated handshake. The
     * winner is one of the two seat user ids the server itself
     * issued at fill time.
     *
     * @param {string} matchId
     * @param {string} winnerUserId
     * @returns {boolean} whether anything was sent
     */
    reportBotMatchResult(matchId, winnerUserId) {

        if (!this.socket || !matchId || !winnerUserId) {
            return false;
        }

        this.socket.emit("botMatch:result", { matchId, winnerUserId });

        return true;

    }

    /**
     * Heartbeat a live bot match (Step 175, 2026-12-18).
     *
     * The local bot game sends this once a minute while it is
     * live so the server's last_activity_at measures idleness
     * and the stale PLAYING cleanup never cancels a game still
     * being played. Fire-and-forget, no reply owed. No userId
     * argument - the server takes identity from the
     * authenticated handshake and verifies the human seat
     * itself; the match id is the only thing sent.
     *
     * @param {string} matchId
     * @returns {boolean} whether anything was sent
     */
    reportBotMatchActivity(matchId) {

        if (!this.socket || !matchId) {
            return false;
        }

        this.socket.emit("botMatch:activity", { matchId });

        return true;

    }

    /**
     * Asks to listen to a tournament's room.
     *
     * A REQUEST, not a grant. The server checks the caller's
     * tournament_players row before joining the socket to
     * anything, and answers tournament:subscribed either way. No
     * user id is sent - identity comes from the verified
     * handshake, so naming somebody else here would achieve
     * nothing.
     *
     * @param {string} tournamentId
     * @returns {boolean} whether anything was sent
     */
    subscribeTournament(tournamentId) {

        if (!this.socket || !tournamentId) {
            return false;
        }

        this.socket.emit(
            "tournament:subscribe", { tournamentId });

        return true;

    }

    /** Stops listening. Safe to call for a room never joined. */
    unsubscribeTournament(tournamentId) {

        if (!this.socket || !tournamentId) {
            return false;
        }

        this.socket.emit(
            "tournament:unsubscribe", { tournamentId });

        return true;

    }

    /**
     * Accept the disclosed House Computer fallback for the waiting paid 1v1.
     * The server verifies the caller is the lone waiting human and seats the
     * bot through the normal escrow path; the usual JOINED/ready flow follows.
     */
    acceptHouseBot(matchId) {

        const id = matchId || this.matchId;

        if (!this.socket || !id) {
            return false;
        }

        this.socket.emit("houseBot:accept", { matchId: id });
        return true;

    }

    /**
     * Decline the disclosed House Computer fallback and keep waiting for a
     * human. No money moves; the server suppresses further offers for this match.
     */
    declineHouseBot(matchId) {

        const id = matchId || this.matchId;

        if (!this.socket || !id) {
            return false;
        }

        this.socket.emit("houseBot:decline", { matchId: id });
        return true;

    }

    /**
     * Database-backed USDT matchmaking.
     *
     * This creates/joins a real `matches` row and locks real
     * escrow, so entryFee is in smallest units (1 USDT =
     * 1,000,000).
     *
     * No userId argument: identity comes from the authenticated
     * handshake server-side. That is deliberate - accepting a
     * client-supplied id here would let any connected client
     * stake another player's wallet.
     *
     * @param {number} entryFee - integer, smallest units
     */
    joinMatchmaking(entryFee) {

        this.socket.emit(
            "matchmaking:join",
            {
                mode: "1V1",
                entryFee
            }
        );

    }

    /**
     * Leaves a WAITING match and gets the stake back.
     *
     * The matchId is the server's own, taken from
     * matchmaking:joined - never invented here. Identity is NOT
     * sent: the server reads socket.data.userId from the verified
     * handshake and refuses to cancel a match the caller is not
     * in, so naming a user here would be both useless and wrong.
     *
     * Existing protocol. matchmaking:cancel and
     * matchmaking:cancelled have been implemented and verified
     * server-side since 17.7; this is the first client caller.
     *
     * @param {string} matchId
     * @returns {boolean} whether anything was sent.
     */
    cancelMatchmaking(matchId) {

        const id = matchId || this.matchId;

        if (!this.socket || !id) {

            console.warn(
                "Cancel ignored: no socket or no match to cancel."
            );

            return false;

        }

        this.socket.emit("matchmaking:cancel", { matchId: id });

        return true;

    }

    /**
     * After a reconnect mid-search: asks where the search stands.
     *
     * The server answers matchmaking:resumed (still waiting, and
     * this socket is back in the room), matchmaking:cancelled
     * (it ended while the phone was away, refunded), or the match
     * itself if it has started. Read-only server-side; the match
     * named must be one the caller is seated in.
     *
     * @param {string} matchId - the server's own, from
     *   matchmaking:joined.
     * @returns {boolean} whether anything was sent.
     */
    resumeMatchmaking(matchId) {

        if (!this.socket || !matchId) {
            return false;
        }

        this.socket.emit("matchmaking:resume", { matchId });

        return true;

    }

}