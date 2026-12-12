// ============================================================
// ACCOUNT CLIENT - what it sends, what it accepts
// ============================================================
//
// The reset calls carry no session at all (the link's token is the
// credential); the email calls carry the bearer token and refresh it
// once. Answers outside the documented shape are refused as
// MALFORMED, and the server's error codes and extra fields (tries
// left, the wait, the failed rules) are passed on as they came.
//
// No network: fetch, localStorage and the token refresh are doubles.
//
// Run: node src/network/tests/AccountClientTest.js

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
    return next;
};

const respond = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    async json() { return body; }
});

const { default: AuthClient } = await import("../AuthClient.js");
const { default: AccountClient } = await import("../AccountClient.js");
const { API_BASE } = await import("../apiConfig.js");

let refreshes = 0;
AuthClient.refresh = async () => {
    refreshes += 1;
    globalThis.localStorage.setItem("accessToken", "tok-fresh");
};

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
}

const TOKEN = "A".repeat(43);

console.log("\nACCOUNT CLIENT\n");

{
    queue.push(respond(202, { success: true }));
    const r = await AccountClient.forgotPassword("pat@x.io");
    const sent = calls.at(-1);
    check("C1 forgot: POST the address only, no session, no credentials",
        sent.url === `${API_BASE}/auth/password/forgot` && sent.init.method === "POST" &&
        sent.init.body === JSON.stringify({ email: "pat@x.io" }) &&
        !("Authorization" in sent.init.headers) && sent.init.credentials === undefined &&
        r.ok === true && Object.keys(r).join() === "ok", JSON.stringify(sent));

    queue.push(respond(200, { success: true, emailMasked: "pat•••@x.io", expiresAt: "x" }));
    const c = await AccountClient.checkReset(TOKEN);
    check("C2 check: the token, and the masked address back",
        calls.at(-1).init.body === JSON.stringify({ token: TOKEN }) &&
        c.ok && c.emailMasked === "pat•••@x.io");

    queue.push(respond(410, { success: false, error: "LINK_EXPIRED" }));
    const e = await AccountClient.checkReset(TOKEN);
    check("C3 an expired link comes back as LINK_EXPIRED",
        e.ok === false && e.reason === "LINK_EXPIRED" && e.status === 410);

    queue.push(respond(400, { success: false, error: "WEAK_PASSWORD", problems: ["NUMBER", "SYMBOL"] }));
    const w = await AccountClient.resetPassword(TOKEN, "password");
    check("C4 reset: token and password; the failed rules are passed on",
        calls.at(-1).init.body === JSON.stringify({ token: TOKEN, password: "password" }) &&
        !w.ok && w.reason === "WEAK_PASSWORD" && w.problems.join() === "NUMBER,SYMBOL");

    queue.push(respond(200, { success: true, withdrawalsPausedUntil: "2026-12-07T10:00:00.000Z" }));
    const ok = await AccountClient.resetPassword(TOKEN, "Good-pass1");
    check("C5 a reset answers with when withdrawals open again",
        ok.ok && ok.withdrawalsPausedUntil === "2026-12-07T10:00:00.000Z");

    queue.push(respond(429, { success: false, error: { code: "TOO_MANY_REQUESTS" } }));
    const t = await AccountClient.forgotPassword("pat@x.io");
    check("C6 the rate limiter's answer reads as TOO_MANY_REQUESTS",
        !t.ok && t.reason === "TOO_MANY_REQUESTS");

    queue.push(() => { throw new TypeError("Failed to fetch"); });
    const n = await AccountClient.forgotPassword("pat@x.io");
    check("C7 no server: NETWORK", !n.ok && n.reason === "NETWORK");
}

{
    const before = calls.length;
    const r = await AccountClient.sendCode();
    check("C8 signed out: the email calls send nothing",
        calls.length === before && !r.ok && r.reason === "UNAUTHENTICATED");
}

globalThis.localStorage.setItem("accessToken", "tok-1");

{
    queue.push(respond(200, { success: true, emailMasked: "pat•••@x.io",
        expiresInSeconds: 600, resendAfterSeconds: 60 }));
    const r = await AccountClient.sendCode();
    check("C9 send-code carries the bearer token and returns the timings",
        calls.at(-1).url === `${API_BASE}/auth/email/send-code` &&
        calls.at(-1).init.headers.Authorization === "Bearer tok-1" &&
        r.ok && r.expiresInSeconds === 600 && r.resendAfterSeconds === 60);

    queue.push(respond(429, { success: false, error: "RESEND_TOO_SOON", retryAfterSeconds: 37 }));
    const soon = await AccountClient.sendCode();
    check("C10 too soon passes on the wait", !soon.ok && soon.reason === "RESEND_TOO_SOON" &&
        soon.retryAfterSeconds === 37);

    queue.push(respond(400, { success: false, error: "CODE_WRONG", attemptsLeft: 3 }));
    const wrong = await AccountClient.verifyCode("123456");
    check("C11 verify sends the code only, and passes on the tries left",
        calls.at(-1).init.body === JSON.stringify({ code: "123456" }) &&
        !wrong.ok && wrong.reason === "CODE_WRONG" && wrong.attemptsLeft === 3);

    queue.push(respond(200, { success: true, emailVerified: true }));
    const yes = await AccountClient.verifyCode("424242");
    check("C12 a right code says so", yes.ok && yes.emailVerified === true);

    queue.push(respond(200, { success: true, emailMasked: "new•••@x.io", codeSent: false,
        retryAfterSeconds: 30, mail: "MAIL_UNAVAILABLE" }));
    const ch = await AccountClient.changeEmail("new@x.io");
    check("C13 change-email: the address only; the answer in full",
        calls.at(-1).init.body === JSON.stringify({ email: "new@x.io" }) &&
        ch.ok && ch.codeSent === false && ch.retryAfterSeconds === 30 && ch.mailUnavailable === true);

    queue.push(respond(401, { success: false }));
    queue.push(respond(200, { success: true, emailVerified: true }));
    const again = await AccountClient.verifyCode("424242");
    check("C14 a lapsed token is refreshed once and the call retried",
        refreshes === 1 && calls.at(-1).init.headers.Authorization === "Bearer tok-fresh" && again.ok);

    queue.push(respond(401, { success: false }));
    queue.push(respond(401, { success: false }));
    const twice = await AccountClient.sendCode();
    check("C15 but only once", refreshes === 2 && !twice.ok);
}

{
    queue.push(respond(200, { success: true, emailMasked: "", expiresAt: "x" }));
    const a = await AccountClient.checkReset(TOKEN);
    queue.push(respond(200, { success: true, emailMasked: "a•••@x.io", expiresInSeconds: "600", resendAfterSeconds: 60 }));
    const b = await AccountClient.sendCode();
    queue.push(respond(200, { success: true, emailVerified: "yes" }));
    const c = await AccountClient.verifyCode("424242");
    queue.push(respond(400, { success: false, error: "CODE_WRONG", attemptsLeft: -1, problems: [1] }));
    const d = await AccountClient.verifyCode("424242");
    check("C16 anything off-shape is MALFORMED, and odd extras are dropped",
        a.reason === "MALFORMED" && b.reason === "MALFORMED" && c.reason === "MALFORMED" &&
        d.reason === "CODE_WRONG" && !("attemptsLeft" in d) && !("problems" in d));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
