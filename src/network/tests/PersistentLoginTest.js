// ============================================================
// PERSISTENT LOGIN - client restore (Sir, 2026-12-23)
// ============================================================
//
// Once logged in, stay logged in until manual logout:
//   a. reload with a good access token restores with NO
//      network (splash -> Home immediately)
//   b. fresh context (access token gone/expired, persistent
//      refresh cookie present) restores by rotating
//   c. server refusal (401: logout elsewhere / password
//      reset / admin) ends the session and marks signed-out
//   d. transient failure (503 deploy, offline) keeps the
//      session - never a logout
//   e. manual logout revokes server-side, and the signed-out
//      marker blocks resurrection even if that request is lost
//   f. signing in again clears the marker
//
// Run: node src/network/tests/PersistentLoginTest.js

class MemoryStorage {
    constructor() { this.map = new Map(); }
    getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
    setItem(k, v) { this.map.set(k, String(v)); }
    removeItem(k) { this.map.delete(k); }
}

globalThis.localStorage = new MemoryStorage();
globalThis.document = { cookie: "csrfToken=test-csrf-value" };

const AuthClient = (await import("../AuthClient.js")).default;

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

function jwt(expSeconds) {
    const encode = (v) =>
        Buffer.from(JSON.stringify(v)).toString("base64url");
    return [
        encode({ alg: "none", typ: "JWT" }),
        encode({ sub: "playerA", exp: expSeconds }),
        "signature"
    ].join(".");
}

const nowSec = () => Math.floor(Date.now() / 1000);
const goodToken = () => jwt(nowSec() + 900);
const deadToken = () => jwt(nowSec() - 900);

let fetchCalls = [];

function stubFetch(handler) {
    fetchCalls = [];
    globalThis.fetch = async (url, init) => {
        fetchCalls.push({ url, init });
        return handler(url, init);
    };
}

const json = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    async json() { return body; }
});

function reset() {
    AuthClient.stopAutoRefresh();
    AuthClient._refreshPromise = null;
    AuthClient._retryDelayMs = null;
    localStorage.map.clear();
    document.cookie = "csrfToken=test-csrf-value";
    fetchCalls = [];
}

console.log("\nPERSISTENT LOGIN (client)\n");

section("a. reload with a good access token: no network");

{
    reset();
    AuthClient._store({
        accessToken: goodToken(),
        user: { id: "playerA", username: "Alice_9" }
    });
    stubFetch(async () => {
        throw new Error("must not be called");
    });

    const result = await AuthClient.restoreSession();

    check("a1 restored from the stored token",
        result.status === "restored" && result.via === "stored");
    check("a2 zero network on the splash path",
        fetchCalls.length === 0);
}

section("b. fresh context: cookie restores the session");

{
    reset();
    // Browser restarted / localStorage cleared: only the
    // persistent refresh cookie (signalled by the CSRF cookie)
    // and an aged-out access token remain.
    localStorage.setItem("accessToken", deadToken());

    const fresh = goodToken();
    stubFetch(async () => json(200, {
        success: true,
        accessToken: fresh,
        user: { id: "playerA", username: "Alice_9" }
    }));

    const result = await AuthClient.restoreSession();

    check("b1 restored by rotating the refresh cookie",
        result.status === "restored" && result.via === "refresh");
    check("b2 exactly one refresh call, credentials included",
        fetchCalls.length === 1 &&
        fetchCalls[0].url.includes("/auth/refresh") &&
        fetchCalls[0].init.credentials === "include");
    check("b3 fresh access token stored",
        AuthClient.accessToken === fresh);
}

section("c. server refusal ends the session");

{
    reset();
    localStorage.setItem("accessToken", deadToken());
    stubFetch(async () => json(401, {
        success: false,
        message: "Invalid or expired refresh token."
    }));

    const result = await AuthClient.restoreSession();

    check("c1 401 -> signed-out",
        result.status === "signed-out");
    check("c2 local session cleared and marker set",
        AuthClient.accessToken === null &&
        AuthClient.signedOut === true);
}

section("d. transient failure keeps the session");

for (const [label, handler] of [
    ["503 during a deploy",
        async () => json(503, { success: false })],
    ["429 rate limit",
        async () => json(429, { success: false })],
    ["offline",
        async () => { throw new TypeError("offline"); }]
]) {

    reset();
    const token = deadToken();
    localStorage.setItem("accessToken", token);
    stubFetch(handler);

    const result = await AuthClient.restoreSession();

    check(`d ${label}: unavailable, session kept`,
        result.status === "unavailable" &&
        AuthClient.accessToken === token &&
        AuthClient.signedOut === false &&
        AuthClient.hasSession === true);

    AuthClient.stopAutoRefresh();
}

section("e. manual logout revokes and cannot resurrect");

{
    reset();
    AuthClient._store({
        accessToken: goodToken(),
        user: { id: "playerA", username: "Alice_9" }
    });
    stubFetch(async (url) => {
        if (url.includes("/auth/logout")) {
            document.cookie = "";
            return json(200, { success: true });
        }
        throw new Error("unexpected " + url);
    });

    const confirmed = await AuthClient.manualLogout();

    check("e1 server confirmed the logout",
        confirmed === true &&
        fetchCalls.length === 1 &&
        fetchCalls[0].url.includes("/auth/logout"));
    check("e2 local session gone, marker set",
        AuthClient.accessToken === null &&
        AuthClient.signedOut === true);

    // Even if a stale cookie somehow remained, restore refuses.
    document.cookie = "csrfToken=stale";
    stubFetch(async () => {
        throw new Error("must not be called");
    });
    const result = await AuthClient.restoreSession();

    check("e3 no resurrection on reopen",
        result.status === "signed-out" &&
        fetchCalls.length === 0);
}

{
    // Offline manual logout: request lost, marker still wins.
    reset();
    AuthClient._store({
        accessToken: goodToken(),
        user: { id: "playerA" }
    });
    stubFetch(async () => { throw new TypeError("offline"); });

    const confirmed = await AuthClient.manualLogout();

    check("e4 offline logout unconfirmed but marker set",
        confirmed === false && AuthClient.signedOut === true);

    const result = await AuthClient.restoreSession();

    check("e5 reopen after offline logout shows login",
        result.status === "signed-out");
}

section("f. signing in again clears the marker");

{
    reset();
    AuthClient.logout();
    check("f1 marker set by logout", AuthClient.signedOut);

    AuthClient._store({
        accessToken: goodToken(),
        user: { id: "playerA" }
    });

    check("f2 marker cleared by sign-in",
        AuthClient.signedOut === false);

    stubFetch(async () => {
        throw new Error("must not be called");
    });
    const result = await AuthClient.restoreSession();

    check("f3 restore works again after sign-in",
        result.status === "restored");
}

reset();

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
