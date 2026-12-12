// Fair play (2026-12-08): reports, the shot record and review flags.
// No database: FairPlayService takes a `db` with query(), so a small
// stand-in answers each statement and records what it was asked.

import { readFileSync } from "node:fs";
import FairPlayService, {
    summarise, isPerfectGame, isHighPotRate, REPORT_REASONS, NOTE_MAX,
    PERFECT_GAME_MIN_SHOTS, RECENT_MIN_SHOTS, HIGH_POT_RATE, RECENT_MATCHES,
    createReportLimiter, REPORT_LIMIT, REPORT_WINDOW_MS
} from "../services/FairPlayService.js";
import ShotRecorder, { shotEntry, MAX_SHOTS } from "../services/ShotRecorder.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const server = read("../server.js");
const service = read("../services/FairPlayService.js");
const recorderSrc = read("../services/ShotRecorder.js");
const migration = read("../../database/migrations/046_fair_play.sql");
const admin = read("../routes/admin.routes.js");

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS ", label); }
    else { failed += 1; console.log("  FAIL ", label, detail ? `- ${detail}` : ""); }
}

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const M = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function fakeDb({ seats = [], status = "FINISHED", existing = false, recent = [] } = {}) {
    const calls = [];
    return {
        calls,
        async query(sql, params) {
            calls.push({ sql, params });
            if (/FROM matches m\s+JOIN match_players/.test(sql)) {
                return { rows: seats.map((user_id) => ({ status, user_id })) };
            }
            if (/INSERT INTO match_reports/.test(sql)) {
                return { rows: existing ? [] : [{ id: "r1" }] };
            }
            if (/INSERT INTO match_shot_records/.test(sql)) {
                return { rows: existing ? [] : [{ match_id: params[0] }] };
            }
            if (/FROM match_shot_records r/.test(sql)) {
                return { rows: recent.map((s) => ({ s })) };
            }
            if (/INSERT INTO fair_play_flags/.test(sql)) {
                return { rows: [{ id: "f1" }] };
            }
            if (/UPDATE (match_reports|fair_play_flags)/.test(sql)) {
                return { rows: [{ id: params[0] }] };
            }
            return { rows: [] };
        }
    };
}

console.log("A. reporting a match");
{
    let db = fakeDb({ seats: [A, B] });
    let r = await FairPlayService.report(db, A, M, { reason: "CHEATING", note: "  aimed too well \u0007 " });
    const insert = db.calls.find((c) => /INSERT INTO match_reports/.test(c.sql));
    check("A1 a seated player can report", r.ok && r.reported && r.already === false);
    check("A2 the reported player is the OTHER seat, from the match's own rows", insert.params[1] === A && insert.params[2] === B);
    check("A3 the note is trimmed and control characters are removed", insert.params[4] === "aimed too well");
    check("A4 nothing the client sends names the reported player", !/body\.(reported|userId|username)/.test(service));

    db = fakeDb({ seats: [A, B] });
    r = await FairPlayService.report(db, C, M, { reason: "CHEATING" });
    check("A5 a player who was not seated gets the same answer as no such match", !r.ok && r.error === "MATCH_NOT_FOUND" && !db.calls.some((c) => /INSERT/.test(c.sql)));

    db = fakeDb({ seats: [] });
    r = await FairPlayService.report(db, A, M, { reason: "CHEATING" });
    check("A6 an unknown match is refused", r.error === "MATCH_NOT_FOUND");

    db = fakeDb({ seats: [A], status: "CANCELLED" });
    r = await FairPlayService.report(db, A, M, { reason: "OTHER" });
    check("A7 a match that never had an opponent is refused", r.error === "NOT_PLAYED");

    db = fakeDb({ seats: [A, B], status: "WAITING" });
    r = await FairPlayService.report(db, A, M, { reason: "OTHER" });
    check("A8 a match not yet played is refused", r.error === "NOT_PLAYED");

    db = fakeDb({ seats: [A, B] });
    r = await FairPlayService.report(db, A, M, { reason: "HE_IS_BAD" });
    check("A9 only the four listed reasons", r.error === "INVALID_REASON" && db.calls.length === 0 && REPORT_REASONS.length === 4);
    r = await FairPlayService.report(db, A, M, { reason: "OTHER", note: "x".repeat(NOTE_MAX + 1) });
    check("A10 a note past the limit is refused, not cut", r.error === "NOTE_TOO_LONG");
    r = await FairPlayService.report(db, A, M, { reason: "OTHER", note: { $ne: 1 } });
    check("A11 a note that is not text is refused", r.error === "INVALID_NOTE");
    r = await FairPlayService.report(db, A, "1 OR 1=1", { reason: "OTHER" });
    check("A12 a match id that is not a UUID never reaches the database", r.error === "INVALID_MATCH" && db.calls.length === 0);

    db = fakeDb({ seats: [A, B], existing: true });
    r = await FairPlayService.report(db, A, M, { reason: "STALLING" });
    check("A13 a second report on the same match is the same report", r.ok && r.already === true);
    check("A14 every statement is a fixed string: values travel as parameters only",
        [...service.matchAll(/db\.query\(\s*`([\s\S]*?)`/g)].every((m) => m[1].indexOf("${") === -1));
}

console.log("B. the shot recorder");
{
    let t = 1000;
    const rec = new ShotRecorder({ now: () => (t += 500) });
    const res = (o = {}) => ({ firstContactBall: 3, pocketedBalls: [3], foul: false, foulReason: null, nextPlayerId: A, gameOver: false, ...o });
    rec.add(M, { userId: A, direction: { x: 0.123456789, z: -0.99 }, power: 0.812345, english: { x: 0.1, y: -0.2 }, calledPocket: 4, result: res() });
    rec.add(M, { userId: A, direction: { x: 1, z: 0 }, power: 0.5, english: { x: 0, y: 0 }, calledPocket: null, result: res({ pocketedBalls: [], foul: true, foulReason: "WRONG_POCKET", nextPlayerId: B }) });
    const shots = rec.take(M);
    check("B1 shots are numbered in order", shots.length === 2 && shots[0].n === 1 && shots[1].n === 2);
    check("B2 aim, power, spin and call are kept, rounded", shots[0].dir[0] === 0.1235 && shots[0].power === 0.8123 && shots[0].spin[1] === -0.2 && shots[0].called === 4);
    check("B3 what the server's simulation said is kept", shots[0].first === 3 && shots[0].potted[0] === 3 && shots[0].kept === true && shots[1].foul && shots[1].reason === "WRONG_POCKET" && shots[1].kept === false);
    check("B4 each shot carries the server's clock", shots[0].at === 1500 && shots[1].at === 2000);
    check("B5 taking a record empties it: a second teardown writes nothing", rec.take(M) === null);
    check("B6 bad input cannot throw", rec.add(null, {}) === 0 && rec.add(M, null) === 0 && shotEntry(1, {}).userId === null);
    const small = new ShotRecorder({ maxShots: 3 });
    for (let i = 0; i < 10; i += 1) small.add(M, { userId: A, result: res() });
    check("B7 a match's list is capped", small.count(M) === 3 && MAX_SHOTS === 400);
    check("B8 the recorder has no database, socket or wallet", !/^import /m.test(recorderSrc) && !/wallet|escrow|socket\.emit|query\(/i.test(recorderSrc.replace(/\/\/.*$/gm, "")));
}

console.log("C. totals and flags");
{
    const pot = (userId) => ({ userId, potted: [1], foul: false });
    const miss = (userId) => ({ userId, potted: [], foul: false });
    const foul = (userId) => ({ userId, potted: [2], foul: true });
    const s = summarise([pot(A), pot(A), miss(A), foul(A), pot(B)]);
    check("C1 totals per player", s[A].shots === 4 && s[A].potting === 2 && s[A].fouls === 1 && s[B].shots === 1);
    check("C2 a ball potted on a foul is not a potting shot", s[A].balls === 2);
    check("C3 a perfect game needs enough shots, all potting, no foul",
        isPerfectGame({ shots: PERFECT_GAME_MIN_SHOTS, potting: PERFECT_GAME_MIN_SHOTS, fouls: 0 }) &&
        !isPerfectGame({ shots: PERFECT_GAME_MIN_SHOTS - 1, potting: PERFECT_GAME_MIN_SHOTS - 1, fouls: 0 }) &&
        !isPerfectGame({ shots: 9, potting: 8, fouls: 0 }));
    check("C4 a high pot rate needs enough shots across matches",
        isHighPotRate({ shots: RECENT_MIN_SHOTS, potting: Math.ceil(RECENT_MIN_SHOTS * HIGH_POT_RATE) }) &&
        !isHighPotRate({ shots: RECENT_MIN_SHOTS - 1, potting: RECENT_MIN_SHOTS - 1 }) &&
        !isHighPotRate({ shots: 100, potting: 84 }));

    const perfect = Array.from({ length: 8 }, () => pot(A)).concat([miss(B)]);
    let db = fakeDb();
    let r = await FairPlayService.saveShotRecord(db, M, perfect);
    const flagged = db.calls.filter((c) => /INSERT INTO fair_play_flags/.test(c.sql));
    check("C5 a perfect game is saved and flagged for that player only", r.saved && flagged.length === 1 && flagged[0].params[0] === A && flagged[0].params[2] === "PERFECT_GAME");

    db = fakeDb({ recent: Array.from({ length: 5 }, () => ({ shots: 10, potting: 9, fouls: 0, balls: 9 })) });
    r = await FairPlayService.saveShotRecord(db, M, [pot(A), miss(A), pot(B)]);
    check("C6 a long run of high pot rates is flagged", r.flags === 2 && db.calls.some((c) => /fair_play_flags/.test(c.sql) && c.params[2] === "HIGH_POT_RATE"));
    check("C7 the run looks at the last ten recorded matches", db.calls.find((c) => /FROM match_shot_records r/.test(c.sql)).params[1] === RECENT_MATCHES && RECENT_MATCHES === 10);

    db = fakeDb({ existing: true });
    r = await FairPlayService.saveShotRecord(db, M, perfect);
    check("C8 a record already written is not written or flagged again", !r.saved && r.flags === 0 && !db.calls.some((c) => /fair_play_flags/.test(c.sql)));
    r = await FairPlayService.saveShotRecord({ query: async () => { throw new Error("pool closed"); } }, M, perfect);
    check("C9 a failing database cannot throw into a teardown", r.saved === false);
    r = await FairPlayService.saveShotRecord(fakeDb(), M, []);
    check("C10 a match with no shots writes nothing", r.saved === false);
}

console.log("D. it decides nothing");
{
    const code = service.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    check("D1 the service never touches money, ratings or a match's outcome", !/\b(wallets?|escrows?|wallet_transactions|available_balance|winner_id|rating)\b/i.test(code.replace(/match_players|matches m/g, "")));
    check("D2 it writes only its own three tables", [...code.matchAll(/(INSERT INTO|UPDATE)\s+(\w+)/g)].every((m) => ["match_reports", "match_shot_records", "fair_play_flags"].includes(m[2])));
    check("D3 the only UPDATEs mark a row reviewed", (code.match(/UPDATE /g) || []).length === 2 && (code.match(/SET status = 'REVIEWED', reviewed_at = now\(\)/g) || []).length === 2);
    check("D4 no table name is ever built from a request", !/\$\{table\}/.test(code) && (await FairPlayService.markReviewed(fakeDb(), "wallets", A)).error === "INVALID_KIND");
    check("D5 the migration alters no existing table", !/ALTER TABLE/.test(migration) && (migration.match(/CREATE TABLE IF NOT EXISTS/g) || []).length === 3);
    check("D6 one report per player per match, in the database", /UNIQUE INDEX IF NOT EXISTS idx_match_reports_once\s+ON match_reports \(match_id, reporter_id\)/.test(migration));
    check("D7 a player cannot be recorded reporting themselves", /CHECK \(reporter_id <> reported_id\)/.test(migration));
}

console.log("E. wired into the server");
{
    check("E1 the shot is recorded after the server resolves it, before the result is sent",
        server.indexOf("shotRecorder.add(matchId, {") > server.indexOf("recordMatchActivity(matchId);\n\n            // The server's own account") &&
        server.indexOf("shotRecorder.add(matchId, {") < server.indexOf('"pool:shotResult",\n                { matchId, ...result }'));
    check("E2 the shooter is the verified socket's user, not a payload field", /shotRecorder\.add\(matchId, \{\s*userId: socket\.data\.userId,/.test(server));
    check("E3 every board that leaves memory keeps its record: the hook is on the map's own delete",
        /const dropBoard = poolGames\.delete\.bind\(poolGames\);\s*poolGames\.delete = \(matchId\) => \{\s*const had = dropBoard\(matchId\);\s*keepShotRecord\(matchId\);\s*return had;/.test(server));
    {
        // the hook's own text, run against a real Map
        const body = server.slice(server.indexOf("const dropBoard = poolGames.delete.bind(poolGames);"), server.indexOf("// ---- THE SHOT RECORD") > server.indexOf("const dropBoard") ? undefined : server.indexOf("function recordMatchActivity(matchId) {"));
        const hook = body.slice(0, body.indexOf("    };\n}") + 6);
        const kept = [];
        const map = new Map([["m1", 1]]);
        new Function("poolGames", "keepShotRecord", hook)(map, (id) => kept.push(id));
        const first = map.delete("m1"), second = map.delete("m1");
        check("E3b the map still answers as a Map does, and the record is asked for each time", first === true && second === false && !map.has("m1") && kept.join() === "m1,m1");
    }
    check("E4 the write is never awaited by a teardown", /void FairPlayService\.saveShotRecord\(pgPool, matchId, shots\);/.test(server));
    check("E5 the report route is mounted", /app\.use\("\/api\/fairplay", createFairPlayRouter\(\)\);/.test(server));
    check("E6 staff endpoints sit behind the admin router's authority check", /router\.get\("\/fairplay"/.test(admin) && admin.indexOf('router.get("/fairplay"') > admin.indexOf("requirePlatformAdmin({"));
}

console.log("F. the route");
{
    // The router binds the application database when imported, so it
    // is read here as text; its one moving part, the limiter, is a
    // pure function and is run.
    const route = read("../routes/fairplay.routes.js");
    check("F1 signed-in players only", /router\.use\(authenticate\);/.test(route));
    check("F2 the answer names nobody: success, reported, already", /success: true,\s*reported: true,\s*already: result\.already === true\s*\}/.test(route));
    check("F3 the answer is never cached", /res\.set\("Cache-Control", "no-store"\);/.test(route));
    check("F4 the user is the verified token's, the match is the path's, never the body's", /FairPlayService\.report\(\s*db, req\.userId, req\.params\.matchId, req\.body\)/.test(route));
    check("F5 a failure inside says UNAVAILABLE and nothing about why", /error: "UNAVAILABLE"/.test(route) && !/error\.message\s*\}/.test(route));
    let t = 0;
    const allowed = createReportLimiter({ now: () => t });
    let ok = 0;
    for (let i = 0; i < REPORT_LIMIT + 5; i += 1) if (allowed(A)) ok += 1;
    check("F6 one account cannot flood the review list", ok === REPORT_LIMIT && allowed(B) === true);
    t = REPORT_WINDOW_MS + 1;
    check("F7 and may report again once the hour has passed", allowed(A) === true);
    check("F8 the route refuses with 429 before any query", route.indexOf("if (!allowed(req.userId))") < route.indexOf("FairPlayService.report("));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
