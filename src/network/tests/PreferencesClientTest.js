// ============================================================
// PREFERENCES CLIENT - pending-patch persistence + retry
// (audit fix, 2026-12-15)
// ============================================================
//
// A failed PATCH /api/preferences/me used to be silently
// lost, and the next account-first read reverted the local
// choice. These checks pin the fix: a retryable failure
// persists a dirty pending patch bound to the account, the
// retry (boot / sign-in / Settings entry, via main3d's
// refreshAccountPreferences) sends it and clears the flag,
// a later change merges over the pending patch, another
// account on the same device neither inherits nor
// overwrites it, and an invalid patch is never persisted.
//
// No network: fetch and localStorage are doubles.
//
// Run: node src/network/tests/PreferencesClientTest.js

class MemoryStorage {
    constructor() { this.map = new Map(); }
    getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
    setItem(k, v) { this.map.set(k, String(v)); }
    removeItem(k) { this.map.delete(k); }
}

globalThis.localStorage = new MemoryStorage();

const calls = [];
const queue = [];

globalThis.fetch = async (url, init = {}) => {
    calls.push({ url, init });
    const next = queue.shift();
    if (typeof next === "function") return next();
    if (next instanceof Error) throw next;
    return next;
};

const respond = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    async json() { return body; }
});

const okPrefs = (preferences) =>
    respond(200, { success: true, preferences });

const { default: PreferencesClient } =
    await import("../PreferencesClient.js");
const { PENDING_PREFERENCES_STORAGE_KEY } =
    await import("../PreferencesClient.js");

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

const signIn = (userId) => {
    localStorage.setItem("accessToken", "tok");
    localStorage.setItem("userId", userId);
};

console.log("\nPREFERENCES CLIENT PENDING PATCH\n");

// A. A network failure persists the dirty patch.
signIn("user-a");
queue.push(new Error("offline"));
{
    const result = await PreferencesClient
        .patch({ sound: false });
    check("A1 failed PATCH reports not ok",
        result.ok === false && result.reason === "NETWORK");
    check("A2 pending patch persisted for the account",
        PreferencesClient.hasPendingPatch() &&
        JSON.stringify(PreferencesClient.pendingPatch()) ===
            JSON.stringify({ sound: false }) &&
        localStorage.getItem(
            PENDING_PREFERENCES_STORAGE_KEY) !== null);
}

// B. The retry sends the pending patch and clears the flag.
queue.push(okPrefs({
    orientation: null, sound: false,
    haptics: null, allowWatch: null
}));
{
    const retry = await PreferencesClient.retryPending();
    const sent = calls.at(-1);
    check("B1 retry PATCHes the pending patch",
        retry.ok === true &&
        sent.init.method === "PATCH" &&
        sent.init.body ===
            JSON.stringify({ sound: false }),
        JSON.stringify(sent));
    check("B2 success clears the dirty flag",
        !PreferencesClient.hasPendingPatch() &&
        localStorage.getItem(
            PENDING_PREFERENCES_STORAGE_KEY) === null);
    const again = await PreferencesClient.retryPending();
    check("B3 nothing pending -> skipped, no request",
        again.ok === true && again.skipped === true);
}

// C. A later change merges over the pending patch; one
//    success syncs both and clears the flag.
queue.push(new Error("offline"));
await PreferencesClient.patch({ sound: false });
queue.push(okPrefs({
    orientation: "landscape", sound: false,
    haptics: null, allowWatch: null
}));
{
    const result = await PreferencesClient
        .patch({ orientation: "landscape" });
    check("C1 merged patch sent (pending + new)",
        result.ok === true &&
        calls.at(-1).init.body === JSON.stringify({
            sound: false, orientation: "landscape"
        }),
        calls.at(-1).init.body);
    check("C2 merged success clears the flag",
        !PreferencesClient.hasPendingPatch());
}

// D. A failed retry keeps the flag for the next trigger.
queue.push(respond(500, { success: false, error: "BOOM" }));
await PreferencesClient.patch({ haptics: false });
queue.push(new Error("still offline"));
{
    const retry = await PreferencesClient.retryPending();
    check("D1 failed retry keeps the pending patch",
        retry.ok === false &&
        JSON.stringify(PreferencesClient.pendingPatch()) ===
            JSON.stringify({ haptics: false }));
}

// E. Another account neither inherits nor overwrites it.
signIn("user-b");
{
    check("E1 other account sees no pending patch",
        !PreferencesClient.hasPendingPatch() &&
        PreferencesClient.pendingPatch() === null);
    const retry = await PreferencesClient.retryPending();
    check("E2 other account's retry is a skip",
        retry.skipped === true);
    queue.push(new Error("offline"));
    await PreferencesClient.patch({ allowWatch: false });
    check("E3 other account's failure is its own entry",
        JSON.stringify(PreferencesClient.pendingPatch()) ===
            JSON.stringify({ allowWatch: false }));
}
signIn("user-a");
check("E4 first account's patch survived untouched",
    JSON.stringify(PreferencesClient.pendingPatch()) ===
        JSON.stringify({ haptics: false }));

// F. An invalid patch is refused and never persisted; a
//    server 400 is not persisted either (retrying a refusal
//    would fail forever). The existing pending patch stands.
{
    const invalid = await PreferencesClient
        .patch({ sound: "loud" });
    check("F1 invalid patch refused before any request",
        invalid.ok === false &&
        invalid.reason === "INVALID_PATCH");
}
signIn("user-c");
queue.push(respond(400,
    { success: false, error: "INVALID_VALUE:sound" }));
{
    const refused = await PreferencesClient
        .patch({ sound: false });
    check("F2 server 400 is not persisted",
        refused.ok === false &&
        !PreferencesClient.hasPendingPatch());
}

// G. Signed-out (no user id) there is no account to bind
//    to: nothing is persisted for a stranger to inherit.
localStorage.removeItem("accessToken");
localStorage.removeItem("userId");
{
    const result = await PreferencesClient
        .patch({ sound: true });
    check("G1 signed-out patch is not persisted",
        result.ok === false &&
        result.reason === "UNAUTHENTICATED" &&
        !PreferencesClient.hasPendingPatch());
}

// H. A newer change persisted while a retry is in flight
//    is not cleared by the older retry's success.
signIn("user-d");
queue.push(new Error("offline"));
await PreferencesClient.patch({ sound: false });
let releaseRetry;
queue.push(() => new Promise((resolve) => {
    releaseRetry = () => resolve(okPrefs({
        orientation: null, sound: false,
        haptics: null, allowWatch: null
    }));
}));
{
    const retrying = PreferencesClient.retryPending();
    // The retry request is in flight; a new change fails
    // and persists a merged, newer pending patch.
    queue.push(new Error("offline"));
    await PreferencesClient.patch({ haptics: false });
    releaseRetry();
    const retry = await retrying;
    check("H1 older success does not clear the newer patch",
        retry.ok === true &&
        JSON.stringify(PreferencesClient.pendingPatch()) ===
            JSON.stringify({ sound: false, haptics: false }),
        JSON.stringify(PreferencesClient.pendingPatch()));
}

console.log(`\nPreferencesClient: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
