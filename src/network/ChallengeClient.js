import { authedRequest } from "./authedRequest.js";

// ============================================================
// CHALLENGE CLIENT
// ============================================================
//
// Reads the challenge board and throws / joins challenges.
//
// ---- DISPLAY ONLY, WITH ONE EXCEPTION ----
// Every figure this returns - tier, entry fee, slots filled,
// time left - was computed and stored by the server. Nothing
// here calculates any of them and nothing here can send one.
//
// The writes are create(), join(), cancel(), start(),
// enter(), noShow() and rematch(). There is no result():
// the winner is the server match engine's, never a client
// claim (P0-1 removed the participant-reported result).
// create() posts
// a category, a whole-USDT entry fee and a bracket size the
// server checks against its own fixed sets; the fee charged
// comes from the challenge row the server reads. join() can
// only ever charge the caller their own entry fee, cancel()
// can only ever refund the caller's own challenge before it
// starts, and enter() can only mark the caller present at
// their own table (the server returns that match's id).
//
// Shaped like TournamentClient deliberately: same {ok, ...}
// result, same never-throw contract, so a caller that already
// handles one handles this.

// Step503: shared 401 refresh-retry (authedRequest).
function request(path, options = {}) {
    return authedRequest(path, options);
}

const ChallengeClient = {

    list() {
        return request("/challenges");
    },

    mine() {
        return request("/challenges/mine");
    },

    get(id) {
        return request(`/challenges/${encodeURIComponent(id)}`);
    },

    // invitedUserId (Wave 6): set = private friend challenge,
    // only that friend may join; null = open board challenge.
    // The server verifies friendship and every guard.
    // venueId: the table it's played at. For USDT it has to be the
    // venue that costs this much, which the server checks.
    create({ category, entryFeeUnits, size = null,
        invitedUserId = null, venueId = null }) {
        return request("/challenges", {
            method: "POST",
            body: { category, entryFeeUnits, size, invitedUserId, venueId }
        });
    },

    join(id) {
        return request(`/challenges/${encodeURIComponent(id)}/join`, {
            method: "POST"
        });
    },

    decline(id) {
        return request(`/challenges/${encodeURIComponent(id)}/decline`, {
            method: "POST"
        });
    },

    cancel(id) {
        return request(`/challenges/${encodeURIComponent(id)}/cancel`, {
            method: "POST"
        });
    },

    start(id) {
        return request(`/challenges/${encodeURIComponent(id)}/start`, {
            method: "POST"
        });
    },

    enter(id) {
        return request(`/challenges/${encodeURIComponent(id)}/enter`, {
            method: "POST"
        });
    },

    noShow(id) {
        return request(`/challenges/${encodeURIComponent(id)}/no-show`, {
            method: "POST"
        });
    },

    rematch(id) {
        return request(`/challenges/${encodeURIComponent(id)}/rematch`, {
            method: "POST"
        });
    }

};

export default ChallengeClient;
