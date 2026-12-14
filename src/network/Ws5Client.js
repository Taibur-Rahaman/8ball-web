// ============================================================
// WS5 CLIENT - seasons, missions, clubs, replays, drills,
// coach (2026-12-12)
// ============================================================
//
// Thin fetch wrappers over the WS5 routes, in the same shape
// as ChatClient: every call acts as the signed-in player -
// the server takes who you are from the token, and nothing
// here sends a user id. Same {ok, ...} result and
// never-throw contract as FriendsClient, so a caller that
// handles one handles this.
//
// No UI view is wired to this client yet: the views for
// seasons, clubs, replay and coach are the next step, and
// they call these methods instead of building their own
// fetch calls.

import { API_BASE } from "./apiConfig.js";
import AuthClient from "./AuthClient.js";

const REQUEST_TIMEOUT_MS = 15000;

async function request(path, { method = "GET", body } = {}) {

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
                "Authorization": `Bearer ${token}`
            },
            body: body ? JSON.stringify(body) : undefined,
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
                : "NETWORK_ERROR"
        };

    } finally {

        if (timer) {
            clearTimeout(timer);
        }

    }

}

const Ws5Client = {

    // ---- Seasons ----
    getSeason: () => request("/api/seasons"),
    getMySeason: () => request("/api/seasons/me"),

    // ---- Missions + Coins ----
    getMissions: () => request("/api/missions"),
    claimMission: (missionId) => request("/api/missions/claim", {
        method: "POST", body: { missionId }
    }),

    // ---- Clubs ----
    createClub: (name) => request("/api/clubs", {
        method: "POST", body: { name }
    }),
    getMyClub: () => request("/api/clubs/mine"),
    getClubLeaderboard: () => request("/api/clubs/leaderboard"),
    getClub: (clubId) => request(`/api/clubs/${clubId}`),
    joinClub: (clubId) => request(`/api/clubs/${clubId}/join`, {
        method: "POST"
    }),
    leaveClub: (clubId) => request(`/api/clubs/${clubId}/leave`, {
        method: "POST"
    }),
    getClubChat: (clubId) => request(`/api/clubs/${clubId}/chat`),
    postClubChat: (clubId, text) => request(`/api/clubs/${clubId}/chat`, {
        method: "POST", body: { text }
    }),
    throwClubChallenge: (clubId, toClubId, format) =>
        request(`/api/clubs/${clubId}/challenge`, {
            method: "POST", body: { toClubId, format }
        }),
    acceptClubChallenge: (challengeId) =>
        request(`/api/clubs/challenges/${challengeId}/accept`, {
            method: "POST"
        }),
    recordClubChallengeResult: (challengeId, winnerClubId) =>
        request(`/api/clubs/challenges/${challengeId}/result`, {
            method: "POST", body: { winnerClubId }
        }),

    // ---- Replays + coach ----
    getReplay: (matchId) => request(`/api/replays/${matchId}`),
    getSlowMoLastShot: (matchId) =>
        request(`/api/replays/${matchId}/slowmo`),
    getShotClip: (matchId, shotNumber) =>
        request(`/api/replays/${matchId}/clip/${shotNumber}`),
    shareReplay: (matchId) => request(`/api/replays/${matchId}/share`, {
        method: "POST"
    }),
    getSharedReplay: (token) => request(`/api/replays/share/${token}`),
    getCoach: (matchId) => request(`/api/coach/${matchId}`),

    // ---- Drills ----
    getDrills: () => request("/api/drills"),
    startDrill: (kind) => request("/api/drills/start", {
        method: "POST", body: { kind }
    }),
    completeDrill: (drillId, results) =>
        request(`/api/drills/${drillId}/complete`, {
            method: "POST", body: { results }
        }),
    getDrillFeed: () => request("/api/drills/feed")

};

export default Ws5Client;
