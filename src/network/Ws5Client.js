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
// SeasonsView, ClubsView, ReplaysView and CoachDrillsView
// call these methods instead of building their own fetch
// calls.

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
    getSeason: () => request("/seasons"),
    getMySeason: () => request("/seasons/me"),

    // ---- Missions + Coins ----
    getMissions: () => request("/missions"),
    claimMission: (missionId) => request("/missions/claim", {
        method: "POST", body: { missionId }
    }),

    // ---- Clubs ----
    createClub: (name) => request("/clubs", {
        method: "POST", body: { name }
    }),
    getMyClub: () => request("/clubs/mine"),
    getClubLeaderboard: () => request("/clubs/leaderboard"),
    getClub: (clubId) => request(`/clubs/${clubId}`),
    joinClub: (clubId) => request(`/clubs/${clubId}/join`, {
        method: "POST"
    }),
    leaveClub: (clubId) => request(`/clubs/${clubId}/leave`, {
        method: "POST"
    }),
    getClubChat: (clubId) => request(`/clubs/${clubId}/chat`),
    postClubChat: (clubId, text) => request(`/clubs/${clubId}/chat`, {
        method: "POST", body: { text }
    }),
    throwClubChallenge: (clubId, toClubId, format) =>
        request(`/clubs/${clubId}/challenge`, {
            method: "POST", body: { toClubId, format }
        }),
    // Open club-vs-club challenges for my club (newest
    // first); the server clamps limit to 1-50.
    getClubChallenges: (limit = 50) =>
        request(`/clubs/challenges?limit=${
            Math.max(1, Math.min(50,
                Number.parseInt(limit, 10) || 50))}`),
    acceptClubChallenge: (challengeId) =>
        request(`/clubs/challenges/${challengeId}/accept`, {
            method: "POST"
        }),
    recordClubChallengeResult: (challengeId, winnerClubId) =>
        request(`/clubs/challenges/${challengeId}/result`, {
            method: "POST", body: { winnerClubId }
        }),
    // Wave 24-B club hub: roles, find, weekly league, gifts.
    searchClubs: (q = "") =>
        request(`/clubs/search?q=${encodeURIComponent(q)}`),
    setClubMemberRole: (clubId, userId, role) =>
        request(`/clubs/${clubId}/members/${userId}/role`, {
            method: "POST", body: { role }
        }),
    kickClubMember: (clubId, userId) =>
        request(`/clubs/${clubId}/members/${userId}/kick`, {
            method: "POST"
        }),
    getClubLeague: () => request("/clubs/league"),
    claimClubLeaguePrize: () =>
        request("/clubs/league/claim", { method: "POST" }),
    getClubGiftRequests: (clubId) =>
        request(`/clubs/${clubId}/gift-requests`),
    requestClubGift: (clubId) =>
        request(`/clubs/${clubId}/gift-requests`, {
            method: "POST"
        }),
    donateClubGift: (requestId) =>
        request(`/clubs/gift-requests/${requestId}/donate`, {
            method: "POST"
        }),

    // ---- Replays + coach ----
    getMyReplays: () => request("/replays/mine"),
    // Next pages of the durable own-matches list. The server
    // clamps limit (1-50) and offset; nextOffset in the reply
    // is the cursor to hand back here, null at the end.
    getMyReplaysPage: (limit = 20, offset = 0) =>
        request(`/replays/mine?limit=${
            Math.max(1, Math.min(50,
                Number.parseInt(limit, 10) || 20))}&offset=${
            Math.max(0, Number.parseInt(offset, 10) || 0)}`),
    getBestShotClip: (matchId) =>
        request(`/replays/${matchId}/best-clip`),
    getReplay: (matchId) => request(`/replays/${matchId}`),
    getSlowMoLastShot: (matchId) =>
        request(`/replays/${matchId}/slowmo`),
    getShotClip: (matchId, shotNumber) =>
        request(`/replays/${matchId}/clip/${shotNumber}`),
    // Mints a persistent share link (30-day expiry; the reply
    // carries expiresAt and persistent). Seated players only.
    shareReplay: (matchId) => request(`/replays/${matchId}/share`, {
        method: "POST"
    }),
    // "Stop sharing this match": revokes every live link.
    revokeReplayShares: (matchId) =>
        request(`/replays/${matchId}/share`, { method: "DELETE" }),
    // Revokes one link (its minter, or a seated player).
    revokeShareToken: (token) =>
        request(`/replays/share/${token}`, { method: "DELETE" }),
    // The recipient reads: the token is the audience proof,
    // so a signed-in player who never sat at the table can
    // watch the replay, play a shot clip and slow-mo the
    // last shot. Unknown / expired / revoked tokens all
    // answer REPLAY_NOT_FOUND; a pre-migration server (no
    // token table yet) answers 503 UNAVAILABLE.
    getSharedReplay: (token) =>
        request(`/replays/share/${encodeURIComponent(token)}`),
    getSharedShotClip: (token, shotNumber) =>
        request(`/replays/share/${encodeURIComponent(token)}` +
            `/clip/${shotNumber}`),
    getSharedSlowMo: (token) =>
        request(`/replays/share/${encodeURIComponent(token)}/slowmo`),
    getCoach: (matchId) => request(`/coach/${matchId}`),

    // ---- Drills ----
    getDrills: () => request("/drills"),
    startDrill: (kind) => request("/drills/start", {
        method: "POST", body: { kind }
    }),
    completeDrill: (drillId, results) =>
        request(`/drills/${drillId}/complete`, {
            method: "POST", body: { results }
        }),
    getDrillFeed: () => request("/drills/feed")

};

export default Ws5Client;
