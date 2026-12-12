// ============================================================
// RESPONSIBLE CLIENT - what it sends, what it accepts
// ============================================================
//
// The limit and session calls carry the server's answers and refuse
// anything outside the documented shape, so the screens built on
// them show the server's figures or none.
//
// No network: fetch, localStorage and the token refresh are doubles.
//
// Run: node src/network/tests/ResponsibleClientTest.js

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
const { default: ResponsibleClient, toLimits, toSession } =
    await import("../ResponsibleClient.js");
const { API_BASE } = await import("../apiConfig.js");

let refreshes = 0;
AuthClient.refresh = async () => {
    refreshes += 1;
    globalThis.localStorage.setItem("accessToken", "tok-fresh");
};

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

const U = 1_000_000;
const LIMITS = {
    success: true,
    applied: "LATER",
    limit: { period: "DAY", amountUnits: 50 * U },
    pending: { remove: false, period: "DAY", amountUnits: 80 * U,
        effectiveAt: "2026-12-07T12:00:00.000Z" },
    usage: { period: "DAY", limitUnits: 50 * U, usedUnits: 30 * U,
        remainingUnits: 20 * U, startsAt: "2026-12-06T00:00:00.000Z",
        resetsAt: "2026-12-07T00:00:00.000Z" },
    raiseDelayHours: 24
};

console.log("\nRESPONSIBLE CLIENT\n");

{
    const r = await ResponsibleClient.getLimits();
    check("C1 signed out: no request", calls.length === 0 &&
        r.ok === false && r.reason === "UNAUTHENTICATED");
}

globalThis.localStorage.setItem("accessToken", "tok-1");

{
    queue.push(respond(200, LIMITS));
    const r = await ResponsibleClient.setLimit("DAY", 80 * U);
    const sent = calls.at(-1);
    check("C2 PUT /responsible/limits with the period and units only",
        sent.url === `${API_BASE}/responsible/limits` &&
        sent.init.method === "PUT" &&
        sent.init.body === JSON.stringify({ period: "DAY", amountUnits: 80 * U }) &&
        sent.init.headers.Authorization === "Bearer tok-1", JSON.stringify(sent));
    check("C3 the server's answer comes back as it was",
        r.ok === true && r.applied === "LATER" && r.limit.amountUnits === 50 * U &&
        r.pending.amountUnits === 80 * U && r.usage.remainingUnits === 20 * U);

    queue.push(respond(200, { ...LIMITS, applied: "LATER",
        pending: { remove: true, period: null, amountUnits: null, effectiveAt: "x" } }));
    await ResponsibleClient.removeLimit();
    check("C4 removing sends { remove: true } and nothing else",
        calls.at(-1).init.body === JSON.stringify({ remove: true }));

    queue.push(respond(200, { success: true, minutes: 33, stakedUnits: 15 * U,
        paidOutUnits: 9 * U, netUnits: -6 * U }));
    const s = await ResponsibleClient.getSession(32.2);
    check("C5 the session is asked for whole minutes",
        calls.at(-1).url === `${API_BASE}/responsible/session?minutes=33` &&
        s.ok === true && s.netUnits === -6 * U);

    queue.push(respond(200, { success: true, minutes: 1440, stakedUnits: 0,
        paidOutUnits: 0, netUnits: 0 }));
    await ResponsibleClient.getSession(99999);
    check("C6 and never more than a day", /minutes=1440$/.test(calls.at(-1).url));
}

{
    queue.push(respond(401, { success: false }));
    queue.push(respond(200, LIMITS));
    const before = calls.length;
    const r = await ResponsibleClient.getLimits();
    check("C7 a lapsed token is refreshed once and the call retried",
        refreshes === 1 && calls.length === before + 2 &&
        calls.at(-1).init.headers.Authorization === "Bearer tok-fresh" && r.ok === true);

    queue.push(respond(401, { success: false }));
    queue.push(respond(401, { success: false }));
    const r2 = await ResponsibleClient.getLimits();
    check("C8 but only once", refreshes === 2 && r2.ok === false);
}

{
    queue.push(respond(400, { success: false, error: "INVALID_LIMIT" }));
    const a = await ResponsibleClient.setLimit("YEAR", 5);
    check("C9 the server's error code is passed on", a.ok === false && a.reason === "INVALID_LIMIT");

    queue.push(respond(200, { success: true, limit: { period: "DAY", amountUnits: "50" },
        pending: null, usage: null }));
    const b = await ResponsibleClient.getLimits();
    check("C10 a limit that is not whole units is refused as MALFORMED",
        b.ok === false && b.reason === "MALFORMED");

    queue.push(respond(200, { success: true, minutes: 30, stakedUnits: 1.5,
        paidOutUnits: 0, netUnits: 0 }));
    const c = await ResponsibleClient.getSession(30);
    check("C11 so is a session figure that is not whole units",
        c.ok === false && c.reason === "MALFORMED");

    queue.push(() => { throw new TypeError("Failed to fetch"); });
    const d = await ResponsibleClient.getLimits();
    check("C12 a network failure says NETWORK", d.ok === false && d.reason === "NETWORK");

    check("C13 the shape checks on their own",
        toLimits({ limit: null, pending: null, usage: null }) !== null &&
        toLimits({ limit: { period: "YEAR", amountUnits: 5 }, pending: null, usage: null }) === null &&
        toSession({ minutes: 30, stakedUnits: 0, paidOutUnits: 0, netUnits: -1 }) !== null &&
        toSession({ minutes: 30, stakedUnits: -1, paidOutUnits: 0, netUnits: 0 }) === null);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
