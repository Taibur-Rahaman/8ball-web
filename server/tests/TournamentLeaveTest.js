// TournamentLeaveTest - the knockout waiting room's LEAVE.
//
// TournamentService.leave with a fake database, so it runs without
// Postgres. Pins: the tournament row is locked first; only an event
// still taking entries, with no bracket, can be left, and only from
// a REGISTERED seat; the refund goes through the ONE tournament
// refund path narrowed to this player; the seat is removed and the
// seeds behind it close up in two steps; the counters are
// decremented, never assigned; any failure rolls everything back.
// Plus the route's shape: no body, no compliance gate, counts
// broadcast.
import "./support/severApplicationDatabase.js";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import TournamentService, {
    LEAVE, LEAVE_LEDGER_DESCRIPTION
} from "../services/TournamentService.js";

let passed = 0, failed = 0;
function check(name, condition, detail = "") {
    if (condition) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
}
function section(t) { console.log(`\n  -- ${t} --`); }
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const T = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const U = 1_000_000;

const row = (over = {}) => ({
    id: T, name: "8-Player Knockout · 5 USDT", status: "REGISTRATION",
    entry_fee: String(5 * U), max_players: 8, registered_players: 3,
    prize_pool: String(15 * U), bracket: null, created_at: "x",
    registration_closes_at: "2026-12-06T03:00:00.000Z", started_at: null, completed_at: null,
    ...over
});

function fakeDb({ tournament = row(), seat = { seed: 2, status: "REGISTERED" }, throwOn = null } = {}) {
    const log = { connects: 0, released: 0, queries: [] };
    return {
        log,
        async connect() {
            log.connects += 1;
            return {
                async query(sql, params) {
                    const s = sql.replace(/\s+/g, " ").trim();
                    log.queries.push({ s, params });
                    if (throwOn && throwOn.test(s)) throw new Error("boom");
                    if (s === "BEGIN" || s === "COMMIT" || s === "ROLLBACK") return { rows: [] };
                    if (/^SELECT \* FROM tournaments WHERE id = \$1 FOR UPDATE$/.test(s)) {
                        return { rows: tournament ? [tournament] : [] };
                    }
                    if (/^SELECT seed, status FROM tournament_players/.test(s)) {
                        return { rows: seat ? [seat] : [] };
                    }
                    if (/^DELETE FROM tournament_players/.test(s)) return { rowCount: 1, rows: [] };
                    if (/^UPDATE tournament_players SET seed = seed \+ 1000/.test(s)) return { rowCount: 1, rows: [] };
                    if (/^UPDATE tournament_players SET seed = seed - 1001/.test(s)) return { rowCount: 1, rows: [] };
                    if (/^UPDATE tournaments SET registered_players = registered_players - 1/.test(s)) {
                        return { rows: [{ ...tournament, registered_players: 2, prize_pool: String(10 * U) }] };
                    }
                    throw new Error("unexpected query: " + s.slice(0, 90));
                },
                release() { log.released += 1; }
            };
        }
    };
}

// The refund itself is EscrowService's (wallet lock, CAS, ledger);
// here it is stubbed so the test sees exactly what leave() asks for.
const realRefund = TournamentService._refundLockedTournamentEscrows;
const refunds = [];
TournamentService._refundLockedTournamentEscrows = async (client, id, description, opts) => {
    refunds.push({ id, description, opts });
    client.__refundAt = true;
    await client.query("SELECT 'refund-stub'").catch(() => {});
    return { refundedUnits: 5 * U, refundedPlayers: 1 };
};
const indexOf = (db, re) => db.log.queries.findIndex((q) => re.test(q.s));

try {

section("A. refusals change nothing");
{
    const db = fakeDb();
    const r = await TournamentService.leave(null, USER, { db });
    const r2 = await TournamentService.leave(T, "", { db });
    check("A1 no ids: refused before any connection",
        r.reason === LEAVE.NOT_FOUND && r2.reason === LEAVE.NOT_FOUND && db.log.connects === 0);
}
for (const [label, over, seat, reason] of [
    ["A2 unknown event", null, undefined, LEAVE.NOT_FOUND],
    ["A3 a cancelled event (its entries were already returned)", { status: "CANCELLED" }, undefined, LEAVE.CANCELLED],
    ["A4 a FULL event belongs to its field", { status: "FULL" }, undefined, LEAVE.STARTED],
    ["A5 an event that is playing", { status: "IN_PROGRESS" }, undefined, LEAVE.STARTED],
    ["A6 a bracket already drawn", { bracket: { rounds: [] } }, undefined, LEAVE.STARTED],
    ["A7 a player with no seat", {}, null, LEAVE.NOT_REGISTERED],
    ["A8 a seat that is not REGISTERED", {}, { seed: 1, status: "WITHDRAWN" }, LEAVE.NOT_REGISTERED]
]) {
    refunds.length = 0;
    const db = fakeDb({ tournament: over === null ? null : row(over), seat: seat === undefined ? { seed: 2, status: "REGISTERED" } : seat });
    const r = await TournamentService.leave(T, USER, { db });
    const writes = db.log.queries.filter((q) => /^(DELETE|UPDATE)/.test(q.s));
    check(`${label}: ${reason}, rolled back, nothing refunded or written`,
        r.success === false && r.reason === reason && refunds.length === 0 && writes.length === 0 &&
        db.log.queries.some((q) => q.s === "ROLLBACK") && !db.log.queries.some((q) => q.s === "COMMIT") &&
        db.log.released === 1, JSON.stringify(r));
}

section("B. a clean leave");
{
    refunds.length = 0;
    const db = fakeDb();
    const r = await TournamentService.leave(T, USER, { db });
    check("B1 success, with the amount the refund returned",
        r.success === true && r.reason === LEAVE.OK && r.refundedUnits === 5 * U, JSON.stringify(r));
    const lockT = indexOf(db, /^SELECT \* FROM tournaments WHERE id = \$1 FOR UPDATE$/);
    const lockSeat = indexOf(db, /^SELECT seed, status FROM tournament_players .* FOR UPDATE$/);
    const refundAt = indexOf(db, /refund-stub/);
    const del = indexOf(db, /^DELETE FROM tournament_players/);
    const up = indexOf(db, /seed = seed \+ 1000/);
    const down = indexOf(db, /seed = seed - 1001/);
    const counters = indexOf(db, /registered_players = registered_players - 1/);
    const commit = db.log.queries.findIndex((q) => q.s === "COMMIT");
    check("B2 BEGIN, the tournament row first, then the seat, then the refund, then the writes, then COMMIT",
        db.log.queries[0].s === "BEGIN" && lockT === 1 && lockSeat > lockT && refundAt > lockSeat &&
        del > refundAt && up > del && down > up && counters > down && commit > counters,
        JSON.stringify([lockT, lockSeat, refundAt, del, up, down, counters, commit]));
    check("B3 the refund is the shared one, narrowed to THIS player, with the leave description",
        refunds.length === 1 && refunds[0].id === T && refunds[0].opts && refunds[0].opts.userId === USER &&
        refunds[0].description === LEAVE_LEDGER_DESCRIPTION, JSON.stringify(refunds));
    check("B4 the seat removed is the caller's, in this event",
        JSON.stringify(db.log.queries[del].params) === JSON.stringify([T, USER]));
    check("B5 seeds behind the leaver close up: +1000 above the seed, then -1001",
        JSON.stringify(db.log.queries[up].params) === JSON.stringify([T, 2]) &&
        /seed > \$2/.test(db.log.queries[up].s) &&
        /seed > 1000/.test(db.log.queries[down].s));
    check("B6 counters are decremented by what was actually refunded, never assigned",
        JSON.stringify(db.log.queries[counters].params) === JSON.stringify([T, 5 * U]) &&
        /prize_pool = prize_pool - \$2/.test(db.log.queries[counters].s));
    check("B7 the public row comes back (2 of 8 now)",
        r.tournament && r.tournament.registeredPlayers === 2 && r.tournament.maxPlayers === 8 &&
        r.tournament.prizePoolUnits === 10 * U);
    check("B8 the client went back exactly once", db.log.released === 1);
}

section("C. a failure part-way rolls everything back");
{
    refunds.length = 0;
    const db = fakeDb({ throwOn: /^DELETE FROM tournament_players/ });
    let threw = null;
    try { await TournamentService.leave(T, USER, { db }); } catch (e) { threw = e; }
    check("C1 the error surfaces (the route answers 500, LEAVE_FAILED)", threw && threw.message === "boom");
    check("C2 ROLLBACK, no COMMIT, client released once",
        db.log.queries.some((q) => q.s === "ROLLBACK") && !db.log.queries.some((q) => q.s === "COMMIT") &&
        db.log.released === 1);
}

} finally {
    TournamentService._refundLockedTournamentEscrows = realRefund;
}

section("D. the shared refund helper, narrowed");
{
    const seen = [];
    const client = { async query(sql, params) { seen.push({ s: sql.replace(/\s+/g, " ").trim(), params }); return { rows: [] }; } };
    const all = await TournamentService._refundLockedTournamentEscrows(client, T, "x");
    const one = await TournamentService._refundLockedTournamentEscrows(client, T, "x", { userId: USER });
    check("D1 without a user it still selects every LOCKED escrow of the event (cancel is unchanged)",
        seen[0].params[0] === T && seen[0].params[1] === null && all.refundedPlayers === 0);
    check("D2 with a user, only that player's escrow",
        seen[seen.length - 1].params[1] === USER &&
        /AND \(\$2::uuid IS NULL OR user_id = \$2::uuid\)/.test(seen[seen.length - 1].s) &&
        one.refundedUnits === 0, JSON.stringify(seen[seen.length - 1]));
}

section("E. the route");
{
    const routes = read("server/routes/tournament.routes.js");
    const start = routes.indexOf('router.post("/:id/leave"');
    const block = start === -1 ? "" : routes.slice(start, routes.indexOf("export default", start));
    check("E1 POST /:id/leave exists behind authenticate", /router\.post\("\/:id\/leave", authenticate,/.test(routes));
    check("E2 it reads no body - the player is the token, the event is the path",
        block.length > 0 && !/req\.body/.test(block));
    check("E3 it validates the id shape first", /UUID_PATTERN\.test\(id/.test(block));
    check("E4 it calls leave with the token's user only",
        /TournamentService\.leave\(id, req\.userId\)/.test(block));
    check("E5 no compliance gate: giving a player their own entry back is never blocked",
        !/requireRealMoneyEligibility/.test(block));
    check("E6 the shrink is broadcast as counts", /registrationChanged\(\{/.test(block));
    check("E7 unknown event 404, every other refusal 409, a crash 500 LEAVE_FAILED",
        /TOURNAMENT_NOT_FOUND" \? 404 : 409/.test(block) && /LEAVE_FAILED/.test(block));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;
