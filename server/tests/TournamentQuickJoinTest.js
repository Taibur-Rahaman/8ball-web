// TournamentQuickJoinTest - the lobby's 4X / 8X / 16X entry point.
//
// TournamentService.quickJoin with a fake database and injected
// register/create, so it runs without Postgres. Pins: bad input is
// refused before any connection; find-or-create happens under the
// advisory lock and the lock is always released; a seated player
// gets their event back; an unaffordable request opens nothing; a
// new event gets the right size, fee, name and expiry; a failed
// registration removes the event it just opened. Plus the route's
// shape and the winner-takes-all prize table it relies on.
//
// The fees here are venue stakes since 2026-12-07 (1, 2, 4, 8 ...
// 32,768 USDT): 8 and 16 USDT stand where 10 and 25 used to, and
// 7 USDT is still not a stake.

import "./support/severApplicationDatabase.js";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import TournamentService, {
    QUICK_JOIN, QUICK_JOIN_WINDOW_MS, QUICK_JOIN_LOCK_CLASS, quickJoinName, REGISTRATION
} from "../services/TournamentService.js";
import { PRIZE_SHARES_BPS, payablePlacings } from "../../src/tournament/TournamentPrizes.js";

let passed = 0, failed = 0;
function check(name, condition, detail = "") {
    if (condition) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
}
function section(t) { console.log(`\n  -- ${t} --`); }
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const USER = "11111111-1111-4111-8111-111111111111";
const U = 1_000_000;
const NOW = Date.parse("2026-12-06T02:00:00.000Z");

function fakeDb({ mine = null, open = null, throwOn = null } = {}) {
    const log = { connects: 0, queries: [], locks: 0, unlocks: 0, released: 0, deleted: [] };
    return {
        log,
        async connect() {
            log.connects += 1;
            return {
                async query(sql, params) {
                    const s = sql.replace(/\s+/g, " ");
                    log.queries.push({ s, params });
                    if (throwOn && throwOn.test(s)) throw new Error("boom");
                    if (/pg_advisory_lock/.test(s)) { log.locks += 1; return { rows: [{}] }; }
                    if (/pg_advisory_unlock/.test(s)) { log.unlocks += 1; return { rows: [{}] }; }
                    if (/JOIN tournament_players/.test(s)) return { rows: mine ? [{ id: mine }] : [] };
                    if (/WHERE status = 'REGISTRATION'/.test(s)) return { rows: open ? [{ id: open }] : [] };
                    if (/^ ?DELETE FROM tournaments/.test(s)) { log.deleted.push(params[0]); return { rowCount: 1 }; }
                    throw new Error("unexpected query: " + s.slice(0, 80));
                },
                release() { log.released += 1; }
            };
        }
    };
}

function deps(db, { registerResult = null } = {}) {
    const calls = { register: [], create: [], get: [] };
    return {
        calls,
        opts: {
            db,
            now: () => NOW,
            register: async (id, user) => {
                calls.register.push({ id, user });
                return registerResult || {
                    success: true,
                    tournament: { id, status: "REGISTRATION", registeredPlayers: 1, maxPlayers: 8 },
                    registration: { status: "REGISTERED" }
                };
            },
            create: async (spec, o) => { calls.create.push({ spec, o }); return { id: "new-t" }; },
            getTournament: async (id) => { calls.get.push(id); return { id, status: "REGISTRATION" }; }
        }
    };
}

section("A. bad input never reaches the database");
for (const [label, input, reason] of [
    ["A1 size 2 (that is 2X, a normal match)", { size: 2, entryFeeUnits: 8 * U }, QUICK_JOIN.INVALID_SIZE],
    ["A2 size 32", { size: 32, entryFeeUnits: 8 * U }, QUICK_JOIN.INVALID_SIZE],
    ["A3 size as a string", { size: "8", entryFeeUnits: 8 * U }, QUICK_JOIN.INVALID_SIZE],
    ["A4 a fee that is not a venue", { size: 8, entryFeeUnits: 7 * U }, QUICK_JOIN.INVALID_ENTRY_FEE],
    ["A5 a fractional fee", { size: 8, entryFeeUnits: 10.5 }, QUICK_JOIN.INVALID_ENTRY_FEE],
    ["A6 no fee", { size: 8 }, QUICK_JOIN.INVALID_ENTRY_FEE]
]) {
    const db = fakeDb();
    const d = deps(db);
    const r = await TournamentService.quickJoin(USER, input, d.opts);
    check(`${label} is refused (${reason}) with no connection`,
        r.success === false && r.reason === reason && db.log.connects === 0, JSON.stringify(r));
}
{
    const db = fakeDb();
    const r = await TournamentService.quickJoin(null, { size: 8, entryFeeUnits: 8 * U }, deps(db).opts);
    check("A7 no user, no connection", r.success === false && db.log.connects === 0);
}

section("B. already seated");
{
    const db = fakeDb({ mine: "seated-t" });
    const d = deps(db);
    const r = await TournamentService.quickJoin(USER, { size: 8, entryFeeUnits: 8 * U }, d.opts);
    check("B1 the player gets their event back", r.success && r.alreadyJoined === true && r.tournament.id === "seated-t");
    check("B2 and is not registered twice, nothing is created",
        d.calls.register.length === 0 && d.calls.create.length === 0);
    check("B3 the lock was taken and released, the client returned",
        db.log.locks === 1 && db.log.unlocks === 1 && db.log.released === 1);
}

section("C. not enough balance");
{
    const db = fakeDb();
    const d = deps(db, { registerResult: {
        success: false, reason: REGISTRATION.INSUFFICIENT_FUNDS,
        required: 8 * U, available: 7 * U } });
    const r = await TournamentService.quickJoin(USER, { size: 8, entryFeeUnits: 8 * U }, d.opts);
    check("C1 refused with INSUFFICIENT_FUNDS and the numbers (from register, the only wallet reader)",
        r.success === false && r.reason === REGISTRATION.INSUFFICIENT_FUNDS &&
        r.required === 8 * U && r.available === 7 * U, JSON.stringify(r));
    check("C2 the empty event opened for the attempt is removed again",
        db.log.deleted.length === 1 && db.log.deleted[0] === "new-t");
    check("C3 lock released", db.log.unlocks === 1 && db.log.released === 1);
    check("C4 quickJoin itself never reads or writes a wallet",
        !db.log.queries.some((q) => /wallets/.test(q.s)));
}

section("D. an open event exists");
{
    const db = fakeDb({ open: "open-t" });
    const d = deps(db);
    const r = await TournamentService.quickJoin(USER, { size: 8, entryFeeUnits: 8 * U }, d.opts);
    check("D1 the player is registered in it", d.calls.register.length === 1 && d.calls.register[0].id === "open-t");
    check("D2 nothing new is opened", d.calls.create.length === 0 && r.created === false);
    const openQuery = db.log.queries.find((q) => /WHERE status = 'REGISTRATION'/.test(q.s));
    check("D3 the search is for exactly this size and fee, with a free seat and time left",
        openQuery.params[0] === 8 && openQuery.params[1] === 8 * U &&
        /registered_players < max_players/.test(openQuery.s) &&
        /registration_closes_at > NOW\(\) \+ \$4::interval/.test(openQuery.s) &&
        openQuery.params[3] === "2 minutes" &&
        /ORDER BY created_at ASC/.test(openQuery.s));
    check("D3b and skips any event this player already left (escrow on record)",
        /NOT EXISTS \( SELECT 1 FROM escrows e WHERE e.tournament_id = tournaments.id AND e.user_id = \$3 \)/
            .test(openQuery.s) && openQuery.params[2] === USER, openQuery.s);
    const mineQuery = db.log.queries.find((q) => /JOIN tournament_players/.test(q.s));
    check("D3c 'already seated' means an ACTIVE seat - a knocked-out player can join again",
        /tp\.status IN \('REGISTERED', 'PLAYING'\)/.test(mineQuery.s), mineQuery.s);
}

section("E. none open: a new event");
{
    const db = fakeDb();
    const d = deps(db);
    const r = await TournamentService.quickJoin(USER, { size: 16, entryFeeUnits: 16 * U }, d.opts);
    const spec = d.calls.create[0] && d.calls.create[0].spec;
    check("E1 one event is opened", d.calls.create.length === 1 && r.created === true);
    check("E2 with the requested size and fee", spec.maxPlayers === 16 && spec.entryFeeUnits === 16 * U);
    check("E3 named for size and fee", spec.name === "16-Player Knockout · 16 USDT" && spec.name === quickJoinName(16, 16 * U));
    check("E4 registration closes after the size's window, so an unfilled event expires and refunds",
        spec.registrationClosesAt.getTime() === NOW + QUICK_JOIN_WINDOW_MS[16] &&
        QUICK_JOIN_WINDOW_MS[4] < QUICK_JOIN_WINDOW_MS[8] && QUICK_JOIN_WINDOW_MS[8] < QUICK_JOIN_WINDOW_MS[16]);
    check("E5 the event is created on the locked connection", Boolean(d.calls.create[0].o && d.calls.create[0].o.db));
    check("E6 and the player is registered in it", d.calls.register[0].id === "new-t");
    check("E7 the lock key separates sizes and fees",
        (() => {
            const lock = db.log.queries.find((q) => /pg_advisory_lock/.test(q.s));
            return lock.params[0] === QUICK_JOIN_LOCK_CLASS && lock.params[1] === 16 * 1000 + 160;
        })());
}

section("F. registration fails after opening");
{
    const db = fakeDb();
    const d = deps(db, { registerResult: { success: false, reason: "INSUFFICIENT_FUNDS" } });
    const r = await TournamentService.quickJoin(USER, { size: 4, entryFeeUnits: 2 * U }, d.opts);
    check("F1 the failure is passed through", r.success === false && r.reason === "INSUFFICIENT_FUNDS");
    check("F2 the empty event it opened is deleted (only if still empty)",
        db.log.deleted.length === 1 && db.log.deleted[0] === "new-t" &&
        db.log.queries.some((q) => /DELETE FROM tournaments WHERE id = \$1 AND registered_players = 0/.test(q.s)));
    const db2 = fakeDb({ open: "open-t" });
    await TournamentService.quickJoin(USER, { size: 4, entryFeeUnits: 2 * U },
        deps(db2, { registerResult: { success: false, reason: "TOURNAMENT_FULL" } }).opts);
    check("F3 an existing event is never deleted", db2.log.deleted.length === 0);
}

section("G. the lock is released even when a query throws");
{
    const db = fakeDb({ throwOn: /WHERE status = 'REGISTRATION'/ });
    let threw = false;
    try { await TournamentService.quickJoin(USER, { size: 8, entryFeeUnits: 8 * U }, deps(db).opts); }
    catch { threw = true; }
    check("G1 the error propagates", threw);
    check("G2 the lock and the client are still released", db.log.unlocks === 1 && db.log.released === 1);
}

section("H. route and prize table");
{
    const route = read("server/routes/tournament.routes.js");
    const block = route.slice(route.indexOf('router.post("/quick-join"'));
    check("H1 POST /quick-join exists behind authenticate", /router\.post\("\/quick-join", authenticate,/.test(route));
    check("H2 it runs the compliance gate for TOURNAMENT_ENTRY", /requireRealMoneyEligibility\(\s*req\.userId, MONEY_ACTION\.TOURNAMENT_ENTRY\)/.test(block));
    check("H3 it reads no identity from the body", !/body\.(userId|user_id|walletId|email|username)/.test(block));
    check("H4 a full event starts the same way as a normal registration", /startFullTournament\(tournament\.id\)/.test(block));
    check("H5 the prize table is winner takes all",
        PRIZE_SHARES_BPS.length === 1 && PRIZE_SHARES_BPS[0] === 10_000 &&
        [4, 8, 16].every((n) => payablePlacings(n) === 1));
    const client = read("src/network/TournamentClient.js");
    check("H6 the client sends only size and entry fee",
        /quickJoin\(size, entryFeeUnits\)/.test(client) && /body: \{ size, entryFee: entryFeeUnits \}/.test(client));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;
