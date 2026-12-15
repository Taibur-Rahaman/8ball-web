import { API_BASE } from "./apiConfig.js";
import AuthClient from "./AuthClient.js";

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
// enter(), result(), noShow() and rematch(). create() posts
// a category, a whole-USDT entry fee and a bracket size the
// server checks against its own fixed sets; the fee charged
// comes from the challenge row the server reads. join() can
// only ever charge the caller their own entry fee, cancel()
// can only ever refund the caller's own challenge before it
// starts, and result() can only name a seated player as the
// winner of a challenge the caller is seated in.
//
// Shaped like TournamentClient deliberately: same {ok, ...}
// result, same never-throw contract, so a caller that already
// handles one handles this.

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
                reason: (payload && payload.error) || "REQUEST_FAILED"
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
    create({ category, entryFeeUnits, size = null,
        invitedUserId = null }) {
        return request("/challenges", {
            method: "POST",
            body: { category, entryFeeUnits, size, invitedUserId }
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

    result(id, { winnerId, bracketMatchId = null }) {
        return request(`/challenges/${encodeURIComponent(id)}/result`, {
            method: "POST",
            body: { winnerId, bracketMatchId }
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
