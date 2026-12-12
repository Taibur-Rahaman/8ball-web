import { API_BASE } from "./apiConfig.js";
import AuthClient from "./AuthClient.js";

// ============================================================
// TOURNAMENT CLIENT
// ============================================================
//
// Reads tournaments and enters them.
//
// ---- DISPLAY ONLY, WITH ONE EXCEPTION ----
// Every figure this returns - entry fee, prize pool, player
// count, bracket, standings, champion, payouts - was computed and
// stored by the server. Nothing here calculates any of them and
// nothing here can send one.
//
// The writes are register() and leave(), which post NO BODY, and
// quickJoin(), whose body is a bracket size and a venue fee the
// server checks against its own fixed sets. The entry fee charged
// comes from the tournament row the server reads; there is no
// field through which a client could name a price, a prize, a
// seed or an opponent. leave() can only give the caller their own
// entry back, and only before the event starts.
//
// Shaped like ProfileClient and WalletClient deliberately: same
// {ok, ...} result, same never-throw contract, so a caller that
// already handles one handles this.

const REQUEST_TIMEOUT_MS = 15000;

async function request(path, { method = "GET", body = undefined } = {}) {

    const token = AuthClient.accessToken;

    if (!token) {
        return { ok: false, reason: "UNAUTHENTICATED" };
    }

    const controller = typeof AbortController !== "undefined"
        ? new AbortController()
        : null;

    const timer = controller
        ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
        : null;

    try {

        const response = await fetch(`${API_BASE}${path}`, {
            method,
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`
            },
            body: body === undefined ? undefined : JSON.stringify(body),
            signal: controller ? controller.signal : undefined
        });

        const payload = await response.json().catch(() => null);

        if (!response.ok || !payload || !payload.success) {

            return {
                ok: false,
                status: response.status,
                reason: (payload && payload.error) || "REQUEST_FAILED",
                required: payload ? payload.required : undefined,
                available: payload ? payload.available : undefined
            };

        }

        return { ok: true, ...payload };

    } catch (error) {

        return {
            ok: false,
            reason: error && error.name === "AbortError"
                ? "TIMEOUT"
                : "NETWORK"
        };

    } finally {

        if (timer) {
            clearTimeout(timer);
        }

    }

}

const TournamentClient = {

    /** Tournaments a player may browse, in the server's order. */
    list() {
        return request("/tournaments");
    },

    /**
     * One tournament: the row, its players, the persisted bracket
     * and the caller's own position in it.
     *
     * `you` is derived SERVER-SIDE. The client never works out
     * whether it is registered, what seed it holds or whether it
     * is eliminated by reading the bracket picture.
     */
    get(tournamentId) {
        return request(`/tournaments/${tournamentId}`);
    },

    /** The tournaments the signed-in player is entered in. */
    mine() {
        return request("/tournaments/mine");
    },

    /**
     * "Is there a match I should be playing right now?"
     *
     * Answered by the server from the persisted bracket and
     * re-checked through canPlayMatch, so a client that guessed
     * from the bracket cannot ask to play a match it is not in.
     */
    myMatch(tournamentId) {
        return request(`/tournaments/${tournamentId}/my-match`);
    },

    /**
     * Enters the tournament. NO BODY - see the header.
     *
     * On success the server may also have started the tournament,
     * if this registration filled the last seat. `autoStarted`
     * says whether it did, and `tournament` is the state after
     * that, so a caller does not have to refetch to find out.
     */
    register(tournamentId) {
        return request(
            `/tournaments/${tournamentId}/register`,
            { method: "POST" }
        );
    },

    /**
     * The lobby's 4X / 8X / 16X: a seat in an open knockout of
     * `size` at `entryFeeUnits`, or a new one. The server picks the
     * event, takes the entry into escrow and starts it when full.
     */
    quickJoin(size, entryFeeUnits) {
        return request("/tournaments/quick-join", {
            method: "POST",
            body: { size, entryFee: entryFeeUnits }
        });
    },

    /**
     * Leaves a knockout that has not started and returns the
     * entry. NO BODY: the caller is the token, the event is the
     * path, and the server refuses once the last seat has filled.
     */
    leave(tournamentId) {
        return request(
            `/tournaments/${tournamentId}/leave`,
            { method: "POST" }
        );
    }

};

export default TournamentClient;
