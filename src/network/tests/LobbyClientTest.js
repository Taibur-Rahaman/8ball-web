// ============================================================
// LOBBY CLIENT - the live counts, and nothing else
// ============================================================
//
// LobbyClient asks GET /api/lobby/activity and hands the lobby the
// server's counts. These checks pin what it sends (a bearer token,
// no body), what it accepts (exactly the documented rows) and what
// every kind of failure becomes ({ ok: false }, never numbers).
//
// No network: fetch and localStorage are doubles.
//
// Run: node src/network/tests/LobbyClientTest.js

class MemoryStorage {
    constructor() { this.map = new Map(); }
    getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
    setItem(k, v) { this.map.set(k, String(v)); }
    removeItem(k) { this.map.delete(k); }
}

globalThis.localStorage = new MemoryStorage();

const calls = [];
let answer = null;

globalThis.fetch = async (url, init = {}) => {
    calls.push({ url, init });
    if (typeof answer === "function") {
        return answer();
    }
    return answer;
};

const respond = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    async json() {
        if (body === undefined) throw new SyntaxError("no json");
        return body;
    }
});

const { default: LobbyClient, toActivity } = await import("../LobbyClient.js");
const { API_BASE } = await import("../apiConfig.js");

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

console.log("\nLOBBY CLIENT\n");

// ---- no session, no request ----
{
    const r = await LobbyClient.getActivity();
    check("N1 signed out: no request, and no numbers",
        calls.length === 0 && r.ok === false && r.reason === "UNAUTHENTICATED",
        JSON.stringify(r));
}

globalThis.localStorage.setItem("accessToken", "tok-123");

// ---- the request ----
{
    answer = respond(200, {
        success: true,
        asOf: "2026-12-06T12:00:00.000Z",
        tables: [
            { size: 2, entryFeeUnits: 5 * U, playing: 4, waiting: 1 },
            { size: 8, entryFeeUnits: 10 * U, playing: 0, waiting: 3 }
        ]
    });

    const r = await LobbyClient.getActivity();
    const sent = calls[0];

    check("N2 one GET to /lobby/activity with the bearer token and no body",
        calls.length === 1 &&
        sent.url === `${API_BASE}/lobby/activity` &&
        sent.init.method === "GET" &&
        sent.init.headers.Authorization === "Bearer tok-123" &&
        sent.init.body === undefined,
        JSON.stringify(sent));

    check("N3 the server's counts come back exactly as sent",
        r.ok === true && r.asOf === "2026-12-06T12:00:00.000Z" &&
        JSON.stringify(r.tables) === JSON.stringify([
            { size: 2, entryFeeUnits: 5 * U, playing: 4, waiting: 1 },
            { size: 8, entryFeeUnits: 10 * U, playing: 0, waiting: 3 }
        ]),
        JSON.stringify(r));
}

// ---- only the documented rows ----
{
    const parsed = toActivity({
        success: true,
        tables: [
            { size: 2, entryFeeUnits: 2 * U, playing: 2, waiting: 0, userId: "x" },
            { size: 3, entryFeeUnits: 2 * U, playing: 1, waiting: 0 },
            { size: 4, entryFeeUnits: 2.5, playing: 1, waiting: 0 },
            { size: 4, entryFeeUnits: 0, playing: 1, waiting: 0 },
            { size: 8, entryFeeUnits: 10 * U, playing: -1, waiting: 0 },
            { size: 8, entryFeeUnits: 10 * U, playing: "3", waiting: 0 },
            { size: 16, entryFeeUnits: 50 * U, playing: 1.5, waiting: 0 },
            { size: 16, entryFeeUnits: 50 * U, waiting: 2 },
            null
        ]
    });

    check("N4 a row that is not a lobby size, a whole fee and two whole counts is dropped",
        parsed && parsed.tables.length === 1 &&
        parsed.tables[0].size === 2 && parsed.tables[0].playing === 2,
        JSON.stringify(parsed));

    check("N5 and anything extra on a good row is not passed on",
        parsed && !("userId" in parsed.tables[0]) &&
        Object.keys(parsed.tables[0]).sort().join(",") ===
            "entryFeeUnits,playing,size,waiting");

    check("N6 an answer that is not a success with a list is refused whole",
        toActivity({ success: false, tables: [] }) === null &&
        toActivity({ success: true, tables: "lots" }) === null &&
        toActivity(null) === null);
}

// ---- every failure is { ok: false } ----
{
    answer = respond(503, { success: false, error: "UNAVAILABLE" });
    const a = await LobbyClient.getActivity();

    answer = respond(200, undefined);
    const b = await LobbyClient.getActivity();

    answer = respond(200, { success: true, tables: { size: 2 } });
    const c = await LobbyClient.getActivity();

    answer = () => { throw new TypeError("Failed to fetch"); };
    const d = await LobbyClient.getActivity();

    answer = () => {
        const e = new Error("aborted");
        e.name = "AbortError";
        throw e;
    };
    const e = await LobbyClient.getActivity();

    check("N7 a 503 is no numbers",
        a.ok === false && !("tables" in a), JSON.stringify(a));
    check("N8 an answer that is not JSON is no numbers",
        b.ok === false && !("tables" in b), JSON.stringify(b));
    check("N9 a malformed answer is no numbers",
        c.ok === false && !("tables" in c), JSON.stringify(c));
    check("N10 a network failure says NETWORK",
        d.ok === false && d.reason === "NETWORK", JSON.stringify(d));
    check("N11 a timeout says TIMEOUT",
        e.ok === false && e.reason === "TIMEOUT", JSON.stringify(e));
}

// ---- money rails (2026-12-14) ----
{
    answer = respond(200, {
        success: true, depositsEnabled: false, payoutsEnabled: false
    });
    calls.length = 0;
    const off = await LobbyClient.getMoneyRails();
    check("R1 rails off is read exactly, from the public path",
        off.ok === true && off.depositsEnabled === false &&
        off.payoutsEnabled === false &&
        calls.length === 1 &&
        calls[0].url.endsWith("/api/lobby/money-rails"),
        JSON.stringify(off) + " " + (calls[0] && calls[0].url));

    answer = respond(200, {
        success: true, depositsEnabled: "yes", payoutsEnabled: true
    });
    const bad = await LobbyClient.getMoneyRails();
    check("R2 a non-boolean answer is refused whole",
        bad.ok === false, JSON.stringify(bad));

    answer = () => { throw new TypeError("Failed to fetch"); };
    const down = await LobbyClient.getMoneyRails();
    check("R3 a network failure is { ok: false }, never a guess",
        down.ok === false && down.reason === "NETWORK",
        JSON.stringify(down));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
