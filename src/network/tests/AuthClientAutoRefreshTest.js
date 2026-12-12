// ============================================================
// AUTHCLIENT AUTOMATIC REFRESH TEST
// ============================================================
//
// Covers the browser-side token lifecycle without a live server:
//   - refresh requests are single-flight
//   - rotated credentials replace the old credentials
//   - access-token expiry schedules refresh
//   - temporary network failure keeps the session alive
//
// Server-side rotation and replay protection remain covered by
// the database-backed auth service in production.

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

    get size() {
        return this.map.size;
    }

}

globalThis.localStorage = new MemoryStorage();

// ---- THE SESSION SIGNAL, PHASE 6N ----
//
// The refresh token moved into an HttpOnly cookie, so AuthClient
// can no longer see it. What it CAN see is the CSRF cookie the
// server sets beside it, and that is what hasSession reads.
//
// Stubbing document.cookie is therefore not a convenience - it
// is how this test says "a refresh session exists". Without it
// AuthClient correctly refuses to refresh, because from its
// point of view nobody is logged in.
globalThis.document = { cookie: "csrfToken=test-csrf-value" };

const AuthClient = (
    await import("../AuthClient.js")
).default;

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

function reset() {
    AuthClient.stopAutoRefresh();
    AuthClient._refreshPromise = null;
    AuthClient.logout();
}

function jwt(expSeconds) {

    const encode = (value) =>
        Buffer.from(JSON.stringify(value))
            .toString("base64url");

    return [
        encode({ alg: "none", typ: "JWT" }),
        encode({ sub: "playerA", exp: expSeconds }),
        "signature"
    ].join(".");

}

console.log("\nAUTHCLIENT AUTOMATIC REFRESH\n");

section("1. single-flight refresh");

reset();

AuthClient._store({
    accessToken: "old-access",
    refreshToken: "old-refresh",
    user: { id: "playerA" }
});

let calls = 0;
let resolveFetch;

// Captured so 1e/1f can assert what actually went over the wire:
// no refresh token in the body, credentials included, CSRF
// header echoed from the cookie.
let lastRefreshBody = null;
let lastRefreshInit = null;

globalThis.fetch = (url, init) => {

    calls += 1;

    lastRefreshInit = init || null;

    try {
        lastRefreshBody = init && init.body
            ? JSON.parse(init.body)
            : null;
    } catch {
        lastRefreshBody = null;
    }

    return new Promise((resolve) => {
        resolveFetch = resolve;
    });

};

const first = AuthClient.refresh();
const second = AuthClient.refresh();

check(
    "1a concurrent refresh calls share one HTTP request",
    calls === 1,
    `calls=${calls}`
);

resolveFetch({
    ok: true,
    status: 200,
    async json() {
        return {
            success: true,
            accessToken: "new-access",
            refreshToken: "new-refresh",
            user: { id: "playerA" }
        };
    }
});

const [a, b] = await Promise.all([first, second]);

check(
    "1b both callers receive the rotated result",
    a.accessToken === "new-access" &&
    b.accessToken === "new-access"
);

check(
    "1c storage contains only the new access token",
    AuthClient.accessToken === "new-access"
);

// Inverted in 6N. This used to assert the rotated refresh token
// was written to localStorage. It must now assert the opposite:
// rotation happens in the cookie, and the client never sees it.
check(
    "1d the rotated refresh token never reaches localStorage",
    AuthClient.refreshToken === null &&
    localStorage.getItem("refreshToken") === null,
    "rotated server-side into an HttpOnly cookie"
);

check(
    "1e the refresh request carried no token in its body",
    lastRefreshBody !== null &&
    !("refreshToken" in lastRefreshBody),
    JSON.stringify(lastRefreshBody)
);

check(
    "1f it did carry credentials and a CSRF header",
    lastRefreshInit !== null &&
    lastRefreshInit.credentials === "include" &&
    lastRefreshInit.headers["X-CSRF-Token"] === "test-csrf-value",
    JSON.stringify(lastRefreshInit && lastRefreshInit.headers)
);

section("2. expiry scheduling");

reset();

const oldSetTimeout = globalThis.setTimeout;
const oldClearTimeout = globalThis.clearTimeout;
let scheduledDelay = null;
let scheduledFn = null;

globalThis.setTimeout = (fn, delay) => {
    scheduledFn = fn;
    scheduledDelay = delay;
    return { unref() {} };
};

globalThis.clearTimeout = () => {};

AuthClient._store({
    accessToken: jwt(Math.floor(Date.now() / 1000) + 300),
    refreshToken: "refresh",
    user: { id: "playerA" }
});

check(
    "2a access-token expiry schedules an automatic refresh",
    scheduledFn !== null
);

check(
    "2b refresh is scheduled before expiry",
    scheduledDelay > 0 &&
    scheduledDelay < 300000
);

globalThis.setTimeout = oldSetTimeout;
globalThis.clearTimeout = oldClearTimeout;
AuthClient.stopAutoRefresh();

section("3. network failure does not erase a valid session");

reset();

AuthClient._store({
    accessToken: "still-valid",
    refreshToken: "still-refresh",
    user: { id: "playerA" }
});

globalThis.fetch = async () => {
    const error = new Error("offline");
    error.name = "TypeError";
    throw error;
};

try {
    await AuthClient.refresh();
} catch {
    // Expected.
}

check(
    "3a access token survives a failed refresh",
    AuthClient.accessToken === "still-valid"
);

// Inverted in 6N: there is nothing client-side to survive. The
// cookie is untouched by a failed refresh because the server
// only replaces it on success.
check(
    "3b no refresh token is held client-side to lose",
    AuthClient.refreshToken === null &&
    localStorage.getItem("refreshToken") === null
);

check(
    "3c the session signal is still present after a failure",
    AuthClient.hasSession === true,
    "a network failure must not look like a logout"
);

reset();

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
