// ============================================================
// AUTHED REQUEST TEST - the shared 401 refresh-retry
// ============================================================
//
// Pins the fix for the round-3 live failures: League panel
// intermittently unavailable, Clubs UNAUTHENTICATED while
// signed in, Friends search/suggested empty. All three were
// one cause - LeagueClient, FriendsClient and Ws5Client sent
// whatever access token was stored (15-minute life) and never
// retried, unlike WalletClient/AccountClient.
//
// Covered, through authedRequest and the migrated clients:
//   - 401 -> refresh once -> retry with the new token
//   - refresh failure and second 401 -> UNAUTHENTICATED
//   - no token but a live session -> refresh first, then send
//   - no token, no session -> UNAUTHENTICATED, nothing sent
//   - network / timeout reason strings, per client
//     (NETWORK for League/Friends, NETWORK_ERROR for Ws5)
//   - server refusal reasons (payload.error) pass through

class MemoryStorage {

    constructor() {
        this.map = new Map();
    }

    getItem(k) {
        return this.map.has(k) ? this.map.get(k) : null;
    }

    setItem(k, v) {
        this.map.set(k, String(v));
    }

    removeItem(k) {
        this.map.delete(k);
    }

}

globalThis.localStorage = new MemoryStorage();

// The session signal AuthClient.hasSession reads (phase 6N):
// the readable CSRF cookie beside the HttpOnly refresh cookie.
globalThis.document = { cookie: "" };

const AuthClient = (await import("../AuthClient.js")).default;
const { authedRequest } = await import("../authedRequest.js");
const LeagueClient = (await import("../LeagueClient.js")).default;
const FriendsClient = (await import("../FriendsClient.js")).default;
const Ws5Client = (await import("../Ws5Client.js")).default;

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

// ---- fakes -------------------------------------------------

const realRefresh = AuthClient.refresh;
let refreshCalls = 0;
let fetchCalls = [];

function reply(status, payload) {
    return {
        ok: status >= 200 && status < 300,
        status,
        async json() {
            return payload;
        }
    };
}

/** Queue of fetch outcomes: reply objects, or Errors to throw. */
function fakeFetch(outcomes) {
    fetchCalls = [];
    globalThis.fetch = async (url, init) => {
        fetchCalls.push({ url, init });
        const next = outcomes.shift();
        if (next instanceof Error) {
            throw next;
        }
        return next;
    };
}

/** Refresh succeeds and stores `token`, like AuthClient._store. */
function refreshOk(token = "new-token") {
    refreshCalls = 0;
    AuthClient.refresh = async () => {
        refreshCalls += 1;
        localStorage.setItem("accessToken", token);
        return { accessToken: token };
    };
}

function refreshFails() {
    refreshCalls = 0;
    AuthClient.refresh = async () => {
        refreshCalls += 1;
        throw new Error("No session to refresh.");
    };
}

function signedIn(token = "old-token") {
    localStorage.setItem("accessToken", token);
    document.cookie = "csrfToken=test-csrf-value";
}

function signedOut() {
    localStorage.removeItem("accessToken");
    document.cookie = "";
}

const bearer = (call) => call.init.headers.Authorization;

console.log("\nAUTHED REQUEST (401 REFRESH-RETRY)\n");

// ---- 1. happy path -----------------------------------------

section("1. a live token just works");

signedIn();
refreshOk();
fakeFetch([reply(200, { success: true, entries: [1, 2] })]);

let result = await LeagueClient.getLeague();

check("1a success spreads the payload",
    result.ok === true && result.entries.length === 2);
check("1b one fetch, stored token as bearer, no refresh",
    fetchCalls.length === 1 &&
    bearer(fetchCalls[0]) === "Bearer old-token" &&
    fetchCalls[0].url.endsWith("/api/league") &&
    refreshCalls === 0,
    JSON.stringify(fetchCalls.map((c) => c.url)));

// ---- 2. 401 -> refresh -> retry ----------------------------

section("2. an aged-out token refreshes and retries once");

signedIn();
refreshOk("fresh-token");
fakeFetch([
    // The auth middleware's real 401 shape: code + message,
    // no error field.
    reply(401, { success: false, code: "TOKEN_EXPIRED" }),
    reply(200, { success: true, entries: [] })
]);

result = await LeagueClient.getLeague();

check("2a league loads after the refresh-retry",
    result.ok === true, JSON.stringify(result));
check("2b exactly one refresh, retry carries the new token",
    refreshCalls === 1 && fetchCalls.length === 2 &&
    bearer(fetchCalls[0]) === "Bearer old-token" &&
    bearer(fetchCalls[1]) === "Bearer fresh-token");

signedIn();
refreshOk("fresh-token");
fakeFetch([
    reply(401, { success: false, code: "TOKEN_EXPIRED" }),
    reply(200, { success: true, club: { id: "c1" } })
]);

result = await Ws5Client.getMyClub();

check("2c clubs no longer UNAUTHENTICATED while signed in",
    result.ok === true && result.club.id === "c1" &&
    fetchCalls[1].url.endsWith("/api/clubs/mine"));

signedIn();
refreshOk("fresh-token");
fakeFetch([
    reply(401, { success: false, code: "TOKEN_EXPIRED" }),
    reply(200, { success: true, status: "REQUESTED" })
]);

result = await FriendsClient.request("bob_99");

check("2d a retried write resends the identical JSON body",
    result.ok === true && fetchCalls.length === 2 &&
    fetchCalls[0].init.method === "POST" &&
    fetchCalls[0].init.body === JSON.stringify({ username: "bob_99" }) &&
    fetchCalls[1].init.body === fetchCalls[0].init.body);

// ---- 3. refresh failure / second 401 ------------------------

section("3. a dead session stays UNAUTHENTICATED");

signedIn();
refreshFails();
fakeFetch([reply(401, { success: false, code: "TOKEN_INVALID" })]);

result = await LeagueClient.getLeague();

check("3a refresh failure -> UNAUTHENTICATED with status 401",
    result.ok === false && result.reason === "UNAUTHENTICATED" &&
    result.status === 401 && fetchCalls.length === 1,
    JSON.stringify(result));

signedIn();
refreshOk("fresh-token");
fakeFetch([
    reply(401, { success: false, code: "TOKEN_EXPIRED" }),
    reply(401, { success: false, code: "TOKEN_INVALID" })
]);

result = await FriendsClient.getFriends();

check("3b second 401 -> UNAUTHENTICATED, refresh tried once only",
    result.ok === false && result.reason === "UNAUTHENTICATED" &&
    result.status === 401 && refreshCalls === 1 &&
    fetchCalls.length === 2,
    JSON.stringify(result));

// ---- 4. no stored token -------------------------------------

section("4. no stored token");

localStorage.removeItem("accessToken");
document.cookie = "csrfToken=test-csrf-value";
refreshOk("fresh-token");
fakeFetch([reply(200, { success: true, players: [{ username: "bob" }] })]);

result = await FriendsClient.search("bo");

check("4a live session refreshes first, then search answers",
    result.ok === true && result.players.length === 1 &&
    refreshCalls === 1 && fetchCalls.length === 1 &&
    bearer(fetchCalls[0]) === "Bearer fresh-token" &&
    fetchCalls[0].url.endsWith("/api/friends/search?q=bo"),
    JSON.stringify(result));

signedOut();
refreshOk();
fakeFetch([]);

result = await LeagueClient.getStreak();

check("4b no token, no session -> UNAUTHENTICATED, nothing sent",
    result.ok === false && result.reason === "UNAUTHENTICATED" &&
    fetchCalls.length === 0 && refreshCalls === 0);

localStorage.removeItem("accessToken");
document.cookie = "csrfToken=test-csrf-value";
refreshFails();
fakeFetch([]);

result = await Ws5Client.getMyClub();

check("4c session signal but refresh fails -> UNAUTHENTICATED",
    result.ok === false && result.reason === "UNAUTHENTICATED" &&
    fetchCalls.length === 0 && refreshCalls === 1);

// ---- 5. network / timeout reasons ---------------------------

section("5. unreachable server keeps each client's reason");

signedIn();
refreshOk();
fakeFetch([new TypeError("fetch failed")]);

result = await LeagueClient.getLeague();

check("5a League network failure -> NETWORK, no refresh",
    result.ok === false && result.reason === "NETWORK" &&
    refreshCalls === 0);

fakeFetch([new TypeError("fetch failed")]);
result = await FriendsClient.getFriends();

check("5b Friends network failure -> NETWORK",
    result.ok === false && result.reason === "NETWORK");

fakeFetch([new TypeError("fetch failed")]);
result = await Ws5Client.getMyClub();

check("5c Ws5 keeps its historical NETWORK_ERROR",
    result.ok === false && result.reason === "NETWORK_ERROR");

const abort = new Error("aborted");
abort.name = "AbortError";
fakeFetch([abort]);
result = await authedRequest("/league");

check("5d abort -> TIMEOUT",
    result.ok === false && result.reason === "TIMEOUT");

// ---- 6. server refusals pass through ------------------------

section("6. non-401 refusals are untouched");

signedIn();
refreshOk();
fakeFetch([reply(409, { success: false, error: "FRIEND_LIMIT" })]);

result = await FriendsClient.request("bob_99");

check("6a payload.error is the reason, status kept, no refresh",
    result.ok === false && result.reason === "FRIEND_LIMIT" &&
    result.status === 409 && refreshCalls === 0);

fakeFetch([reply(503, { success: false })]);
result = await Ws5Client.getSeason();

check("6b no error field -> REQUEST_FAILED",
    result.ok === false && result.reason === "REQUEST_FAILED" &&
    result.status === 503);

fakeFetch([reply(200, { success: false, error: "TRY_AGAIN" })]);
result = await LeagueClient.checkIn();

check("6c 200 with success:false is still a refusal",
    result.ok === false && result.reason === "TRY_AGAIN");

// ---- 7. exported API unchanged ------------------------------

section("7. migrated clients keep their exported API");

check("7a LeagueClient surface",
    ["getLeague", "getStreak", "checkIn"]
        .every((m) => typeof LeagueClient[m] === "function"));
check("7b FriendsClient surface",
    ["getFriends", "search", "request", "accept", "gift",
        "remove", "facebookStatus", "facebookConnectUrl"]
        .every((m) => typeof FriendsClient[m] === "function") &&
    FriendsClient.facebookConnectUrl()
        .endsWith("/api/auth/facebook/start?link=1"));
check("7c Ws5Client surface",
    ["getSeason", "getMySeason", "getMissions", "claimMission",
        "createClub", "getMyClub", "getClubLeaderboard", "getClub",
        "joinClub", "leaveClub", "getClubChat", "postClubChat",
        "searchClubs", "getClubLeague", "getMyReplays",
        "getSharedReplay", "getCoach", "getDrills", "startDrill",
        "completeDrill", "getDrillFeed"]
        .every((m) => typeof Ws5Client[m] === "function"));

AuthClient.refresh = realRefresh;
signedOut();

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
