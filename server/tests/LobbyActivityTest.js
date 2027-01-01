// LobbyActivityTest - /api/lobby/activity without a database.
//
// A fake `db` answers the three SELECTs with canned rows and a fake
// paid-session map stands in for the live game, so this runs
// anywhere `npm test` runs. What it proves:
//   - no token / bad token -> 401 (authenticate)
//   - the counts are what the rows and sessions say, per size and
//     fee, and nothing outside the lobby's sizes and fees leaks in
//   - the answer carries counts only: no user, match or event ids
//   - one read is shared for the cache window; a failed read is
//     never cached and answers 503
//   - the "waiting" definitions are the matcher's and quick-join's
//     own, read from their files rather than restated
//
// The router and AuthService are imported DYNAMICALLY, after the
// database is severed, so this suite never binds the shared pool
// (TestDatabaseBoundaryTest's inventory stays exact).
import "./support/severApplicationDatabase.js";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import express from "express";

const { createLobbyRouter, readLobbyActivity, ACTIVITY_TTL_MS,
    QUEUE_FRESH_FOR, KNOCKOUT_LIVE_FOR } =
    await import("../routes/lobby.routes.js");
const { default: AuthService } = await import("../services/AuthService.js");
const { QUICK_JOIN_MIN_TIME_LEFT } =
    await import("../services/TournamentService.js");

let passed = 0, failed = 0;
function check(name, condition, detail = "") {
    if (condition) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
}
function section(title) { console.log(`\n  -- ${title} --`); }

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const U = 1_000_000;
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";

// The venue stakes since 2026-12-07 are 1, 2, 4, 8 ... 32,768 USDT;
// these fixtures use 2, 4, 8 and 32 (they used 2, 5, 10 and 50),
// and 3 and 7 USDT stay as amounts that are not stakes.
function fakeDb({ fail = false } = {}) {
    const log = [];
    return {
        log,
        fail,
        async query(sql, params) {
            log.push({ sql, params });
            if (this.fail) throw new Error("db down");
            const s = sql.replace(/\s+/g, " ");
            if (/FROM matches m/.test(s) && /'WAITING'/.test(s)) {
                return { rows: [
                    { fee: String(4 * U), waiting: 1 },
                    { fee: String(7 * U), waiting: 3 },   // not a stake
                    { fee: String(2 * U), waiting: 0 }    // nobody
                ] };
            }
            if (/DISTINCT ON/.test(s)) {
                return { rows: [
                    { size: 8, fee: String(8 * U), seated: 3 },
                    { size: 3, fee: String(8 * U), seated: 2 },  // no such mode
                    { size: 16, fee: String(32 * U), seated: 0 }  // empty event
                ] };
            }
            if (/JOIN tournament_players/.test(s)) {
                return { rows: [{ size: 4, fee: String(2 * U), playing: 4 }] };
            }
            throw new Error("unexpected query: " + s.slice(0, 120));
        }
    };
}

const sessions = new Map([
    ["m1", { matchId: "m1", mode: "1V1", status: "PLAYING", entryFee: 8 * U,
        players: [{ userId: A }, { userId: B }] }],
    ["m2", { matchId: "m2", mode: "1V1", status: "PLAYING", entryFee: 8 * U,
        players: [{ userId: C }, { userId: A }] }],
    ["m3", { matchId: "m3", mode: "TOURNAMENT", status: "PLAYING", entryFee: 0,
        players: [{ userId: A }, { userId: B }] }],
    ["m4", { matchId: "m4", mode: "1V1", status: "SETTLED", entryFee: 4 * U,
        players: [{ userId: A }, { userId: B }] }],
    ["m5", { matchId: "m5", mode: "1V1", status: "PLAYING", entryFee: 3 * U,
        players: [{ userId: A }, { userId: B }] }],
    // Disclosed House Computer: the bot seat is not a person and
    // must not inflate the lobby's "playing" crowd figure.
    ["m6", { matchId: "m6", mode: "1V1", status: "PLAYING", entryFee: 4 * U,
        players: [{ userId: C, houseBot: false }, { userId: B, houseBot: true }] }]
]);

const EXPECTED = [
    { size: 2, entryFeeUnits: 4 * U, playing: 1, waiting: 1 },
    { size: 2, entryFeeUnits: 8 * U, playing: 4, waiting: 0 },
    { size: 4, entryFeeUnits: 2 * U, playing: 4, waiting: 0 },
    { size: 8, entryFeeUnits: 8 * U, playing: 0, waiting: 3 }
];

let clock = 1_800_000_000_000;
const db = fakeDb();
const app = express();
app.use("/api/lobby", createLobbyRouter({
    db, getLiveState: () => ({ paidGameSessions: sessions }), now: () => clock
}));
const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}/api/lobby`;
const token = AuthService._signAccessToken({ id: A, username: "pat" });

async function call(p, auth = token) {
    const r = await fetch(base + p, {
        headers: auth ? { Authorization: `Bearer ${auth}` } : {}
    });
    const text = await r.text();
    let body = {};
    try { body = JSON.parse(text); } catch { body = {}; }
    return { status: r.status, body, text, cache: r.headers.get("cache-control") };
}

console.log("\nLOBBY ACTIVITY\n");

try {
    section("A. signed-in players only");
    const a1 = await call("/activity", null);
    check("A1 no token -> 401", a1.status === 401, String(a1.status));
    const a2 = await call("/activity", "not.a.token");
    check("A2 garbage token -> 401", a2.status === 401, String(a2.status));
    check("A3 and neither reached the database", db.log.length === 0, String(db.log.length));

    section("B. the counts");
    const b = await call("/activity");
    check("B1 200 with success and an ISO time",
        b.status === 200 && b.body.success === true &&
        b.body.asOf === new Date(clock).toISOString(), b.text.slice(0, 200));
    check("B2 one row per busy table, sorted by size then fee, with exactly these counts",
        JSON.stringify(b.body.tables) === JSON.stringify(EXPECTED), JSON.stringify(b.body.tables));
    check("B3 1v1 playing comes from live sessions only (two tables of two at 8 USDT)",
        b.body.tables.find((t) => t.size === 2 && t.entryFeeUnits === 8 * U)?.playing === 4);
    check("B4 a settled session, a bracket match and a fee that is not a stake are not counted",
        !b.body.tables.some((t) => t.entryFeeUnits === 3 * U || t.entryFeeUnits === 7 * U) &&
        !b.body.tables.some((t) => t.entryFeeUnits === 0));
    check("B4a a House Computer seat does not count as a person playing",
        b.body.tables.find((t) => t.size === 2 && t.entryFeeUnits === 4 * U)?.playing === 1);
    check("B5 a size that is not a lobby mode is not reported, nor an empty table",
        !b.body.tables.some((t) => t.size === 3) &&
        !b.body.tables.some((t) => t.playing === 0 && t.waiting === 0));
    check("B6 the answer is never cached by the browser", b.cache === "no-store", String(b.cache));

    section("C. counts only - nobody is named");
    check("C1 no uuid anywhere in the answer", !/[0-9a-f]{8}-[0-9a-f]{4}-/i.test(b.text));
    check("C2 no id or name field of any kind",
        !/userId|matchId|tournamentId|username|"id"|players"/.test(b.text), b.text.slice(0, 200));
    check("C3 every row has exactly the four documented fields",
        b.body.tables.every((t) =>
            Object.keys(t).sort().join(",") === "entryFeeUnits,playing,size,waiting"));

    section("D. one read for the cache window");
    const before = db.log.length;
    await call("/activity");
    clock += ACTIVITY_TTL_MS - 1;
    await call("/activity");
    check("D1 requests inside the window share the first read (three queries, once)",
        before === 3 && db.log.length === 3, `${before} -> ${db.log.length}`);
    clock += 1;
    const d2 = await call("/activity");
    check("D2 when the window has passed, it reads again",
        db.log.length === 6 && d2.body.asOf === new Date(clock).toISOString(), String(db.log.length));
    clock += ACTIVITY_TTL_MS;
    const together = await Promise.all([call("/activity"), call("/activity"), call("/activity")]);
    check("D3 three requests that arrive together share one read",
        db.log.length === 9 && together.every((r) => r.status === 200), String(db.log.length));
    check("D4 the cache window is a few seconds, not minutes",
        ACTIVITY_TTL_MS >= 1_000 && ACTIVITY_TTL_MS <= 10_000, String(ACTIVITY_TTL_MS));

    section("E. a failed read");
    clock += ACTIVITY_TTL_MS;
    db.fail = true;
    const e1 = await call("/activity");
    check("E1 answers 503 UNAVAILABLE and no numbers",
        e1.status === 503 && e1.body.success === false && e1.body.error === "UNAVAILABLE" &&
        !("tables" in e1.body), e1.text);
    check("E2 and says nothing about why", !/db down/.test(e1.text));
    db.fail = false;
    const e3 = await call("/activity");
    check("E3 is not cached: the very next request reads again and answers",
        e3.status === 200 && JSON.stringify(e3.body.tables) === JSON.stringify(EXPECTED));

    section("F. the definitions are the matcher's own");
    const q = db.log.map((l) => l.sql.replace(/\s+/g, " "));
    const queue = q.find((s) => /FROM matches m/.test(s)) || "";
    const next = q.find((s) => /DISTINCT ON/.test(s)) || "";
    const running = q.find((s) => /JOIN tournament_players/.test(s)) || "";
    const matcher = read("server/services/MatchmakingService.js");
    check("F1 the queue window is MatchmakingService's MATCH_STALE_AFTER",
        new RegExp(`const MATCH_STALE_AFTER = "${QUEUE_FRESH_FOR}";`).test(matcher) &&
        queue.includes(`INTERVAL '${QUEUE_FRESH_FOR}'`), QUEUE_FRESH_FOR);
    check("F2 waiting means alone at a fresh paid 1v1, never a bracket match",
        /m\.mode = '1V1'/.test(queue) && /m\.status = 'WAITING'/.test(queue) &&
        /m\.tournament_id IS NULL/.test(queue) && /\) = 1/.test(queue));
    const quickJoin = read("server/services/TournamentService.js");
    check("F3 the next event is quick-join's choice: open, no bracket, a free seat, time left, oldest first",
        /t\.status = 'REGISTRATION'/.test(next) && /t\.bracket IS NULL/.test(next) &&
        /t\.registered_players < t\.max_players/.test(next) &&
        /registration_closes_at > NOW\(\) \+ \$1::interval/.test(next) &&
        /t\.created_at ASC/.test(next) &&
        /ORDER BY created_at ASC/.test(quickJoin) && /bracket IS NULL/.test(quickJoin));
    check("F4 with quick-join's own minimum time left",
        db.log.find((l) => /DISTINCT ON/.test(l.sql))?.params?.[0] === QUICK_JOIN_MIN_TIME_LEFT &&
        /QUICK_JOIN_MIN_TIME_LEFT\]/.test(quickJoin), String(QUICK_JOIN_MIN_TIME_LEFT));
    check("F5 playing in a knockout means still in an event that has started, recently",
        /t\.status IN \('FULL', 'STARTING', 'IN_PROGRESS'\)/.test(running) &&
        /tp\.status IN \('REGISTERED', 'PLAYING'\)/.test(running) &&
        running.includes(`INTERVAL '${KNOCKOUT_LIVE_FOR}'`));

    section("G. read-only");
    const src = read("server/routes/lobby.routes.js");
    check("G1 the router writes nothing",
        !/\b(INSERT|UPDATE|DELETE)\b/.test(src.replace(/\/\/.*$/gm, "")));
    // 2026-12-14: /money-rails derives two booleans from the
    // allowlist constants (config/deposits.js,
    // PayoutProviderContract.js) - read-only, moves nothing.
    // The guard's intent stands: no money-moving SERVICE.
    check("G2 and imports no wallet, escrow, settlement or payout service",
        !/WalletService|EscrowService|MatchSettlementService|WithdrawalService|PaymentCreditProcessor|WithdrawalSettlement|PayoutRecovery/.test(src) &&
        // Step410: posture derived via describeMoneyRailsPosture
        // with the live (empty) allowlists passed in.
        /describeMoneyRailsPosture\(process\.env/.test(src) &&
        /liveDepositNetworks: SUPPORTED_DEPOSIT_NETWORKS/.test(src) &&
        /livePayoutNetworks: SUPPORTED_PAYOUT_NETWORKS/.test(src));
    check("G3 every route is behind authenticate",
        /router\.use\(authenticate\);[\s\S]*router\.get\("\/activity"/.test(src));
    const serverSrc = read("server/server.js");
    // 2026-12-07: plus the online count for the lobby's "live
    // now" line - a number of sockets, still nothing else.
    check("G4 server mounts /api/lobby with the paid-session map, the online count and nothing else",
        /app\.use\(\s*"\/api\/lobby",\s*createLobbyRouter\(\{(?:\s*\/\/[^\n]*)*\s*getLiveState: \(\) => \(\{\s*paidGameSessions,\s*onlineCount: Object\.keys\(onlinePlayers\)\.length\s*\}\)\s*\}\)\s*\)/
            .test(serverSrc));

    section("H. the reader on its own");
    const direct = await readLobbyActivity({ db: fakeDb(), sessions: null });
    const directExpected = EXPECTED
        .filter((t) => t.waiting > 0 || t.size > 2)
        .map((t) => t.size === 2 ? { ...t, playing: 0 } : t);
    check("H1 with no live map it still reports the queue and the knockouts",
        JSON.stringify(direct) === JSON.stringify(directExpected),
        JSON.stringify(direct));

    section("I. the online count (2026-12-07)");
    {
        const make = (live) => {
            const a = express();
            a.use("/api/lobby", createLobbyRouter({
                db: fakeDb(), getLiveState: () => live, now: () => clock
            }));
            return new Promise((resolve) => {
                const s = a.listen(0, "127.0.0.1", () => resolve(s));
            });
        };
        const ask = async (srv) => {
            const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/lobby/activity`,
                { headers: { Authorization: `Bearer ${token}` } });
            const body = await r.json();
            await new Promise((resolve) => srv.close(resolve));
            return body;
        };
        const counted = await ask(await make({ paidGameSessions: sessions, onlineCount: 37 }));
        check("I1 the server's online count is passed through",
            counted.success === true && counted.online === 37, JSON.stringify(counted.online));
        const missing = await ask(await make({ paidGameSessions: sessions }));
        check("I2 no count supplied -> null, never a made-up 0",
            missing.online === null, JSON.stringify(missing.online));
        const junk = await ask(await make({ paidGameSessions: sessions, onlineCount: "lots" }));
        check("I3 a count that is not a whole number -> null",
            junk.online === null, JSON.stringify(junk.online));
        check("I4 the tables are unchanged beside it",
            JSON.stringify(counted.tables) === JSON.stringify(missing.tables));
    }

} finally {
    await new Promise((resolve) => server.close(resolve));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;
