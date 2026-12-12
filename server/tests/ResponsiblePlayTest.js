// ResponsiblePlayTest - the player's own deposit limit and the
// session numbers, without a database.
//
// What it proves:
//   A. the calendar windows (UTC day, Monday week, calendar month)
//   B. what counts as tighter: only a change that can never let
//      more be deposited applies at once
//   C. setLimit's three outcomes against a scripted database: a
//      first limit or a lower one applies NOW, a raise / shorter
//      period / removal waits 24 h (LATER) with the old limit kept
//      in force, re-stating the limit cancels a waiting raise, and
//      asking for the same raise again does not push its time back
//   D. createIntent refuses a deposit over the limit inside its
//      transaction - ROLLBACK, no INSERT - and passes the figures on
//   E. the routes: authenticated, the token's player only, bad
//      input refused, answers in the documented shape
//   F. the session summary: entries, refunds and payouts read with
//      ABS() by type, deposits ignored, look-back bounded
//   G. the migration and the wiring
//
// The SQL itself was exercised against the real schema (all
// migrations, PGlite) when this was written; with a database
// present the disposable-database suites apply 040 like any other.
//
// Every module that reaches the shared pool is imported DYNAMICALLY,
// after the database is severed (TestDatabaseBoundaryTest).
import "./support/severApplicationDatabase.js";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import express from "express";

const RP = await import("../services/ResponsiblePlayService.js");
const { createIntent, INTENT_ERROR } =
    await import("../payments/DepositIntentService.js");
const { createResponsibleRouter } =
    await import("../routes/responsible.routes.js");
const { default: AuthService } = await import("../services/AuthService.js");

let passed = 0, failed = 0;
function check(name, condition, detail = "") {
    if (condition) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
}
function section(title) { console.log(`\n  -- ${title} --`); }

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const U = 1_000_000;
const PLAYER = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const iso = (d) => d.toISOString();

console.log("\nRESPONSIBLE PLAY\n");

// ============================================================
section("A. the windows are calendar periods in UTC");
// ============================================================
{
    // Sunday 2026-12-06 13:45 UTC.
    const sunday = new Date(Date.UTC(2026, 11, 6, 13, 45));
    const day = RP.periodWindow("DAY", sunday);
    const week = RP.periodWindow("WEEK", sunday);
    const month = RP.periodWindow("MONTH", sunday);

    check("A1 a day runs 00:00 to 00:00 UTC",
        iso(day.startsAt) === "2026-12-06T00:00:00.000Z" &&
        iso(day.resetsAt) === "2026-12-07T00:00:00.000Z");
    check("A2 a week runs Monday to Monday - Sunday belongs to the week that began the Monday before",
        iso(week.startsAt) === "2026-11-30T00:00:00.000Z" &&
        iso(week.resetsAt) === "2026-12-07T00:00:00.000Z", iso(week.startsAt));
    const monday = RP.periodWindow("WEEK", new Date(Date.UTC(2026, 11, 7, 0, 0, 1)));
    check("A3 and a minute into Monday is a new week",
        iso(monday.startsAt) === "2026-12-07T00:00:00.000Z");
    check("A4 a month runs from the 1st",
        iso(month.startsAt) === "2026-12-01T00:00:00.000Z" &&
        iso(month.resetsAt) === "2027-01-01T00:00:00.000Z");
    const feb = RP.periodWindow("MONTH", new Date(Date.UTC(2028, 1, 29, 23, 59)));
    check("A5 including a leap February",
        iso(feb.startsAt) === "2028-02-01T00:00:00.000Z" &&
        iso(feb.resetsAt) === "2028-03-01T00:00:00.000Z");
    let threw = false;
    try { RP.periodWindow("YEAR", sunday); } catch { threw = true; }
    check("A6 an unknown period is an error, not a guess", threw);
}

// ============================================================
section("B. what applies at once");
// ============================================================
{
    const L = (period, usdt) => ({ period, amountUnits: usdt * U });
    check("B1 any limit is tighter than none", RP.isTighter(null, L("MONTH", 1000)));
    check("B2 removing a limit never is", !RP.isTighter(L("DAY", 5), null));
    check("B3 a lower amount in the same period is", RP.isTighter(L("DAY", 50), L("DAY", 40)));
    check("B4 the same amount over a longer period is", RP.isTighter(L("DAY", 50), L("WEEK", 50)));
    check("B5 a higher amount is not", !RP.isTighter(L("DAY", 50), L("DAY", 51)));
    check("B6 a shorter period is not, even for less",
        !RP.isTighter(L("WEEK", 100), L("DAY", 10)));
    check("B7 the request shapes",
        RP.validateLimitRequest({ remove: true }).value === null &&
        RP.validateLimitRequest({ period: "WEEK", amountUnits: 5 * U }).valid &&
        !RP.validateLimitRequest({ period: "WEEK", amountUnits: "5" }).valid &&
        !RP.validateLimitRequest({ period: "WEEK", amountUnits: 0 }).valid &&
        !RP.validateLimitRequest({ period: "WEEK", amountUnits: -1 }).valid &&
        !RP.validateLimitRequest({ period: "WEEK", amountUnits: RP.MAX_LIMIT_UNITS + 1 }).valid &&
        !RP.validateLimitRequest({ period: "YEAR", amountUnits: 5 }).valid &&
        !RP.validateLimitRequest(null).valid);

    const now = new Date("2026-12-06T12:00:00.000Z");
    const row = { period: "DAY", amount: String(50 * U), pending_period: "DAY",
        pending_amount: String(100 * U), pending_remove: false,
        pending_effective_at: "2026-12-07T12:00:00.000Z" };
    check("B8 before a raise is due, the old limit is in force and the raise is pending",
        RP.effectiveLimit(row, now).amountUnits === 50 * U &&
        RP.pendingChange(row, now).amountUnits === 100 * U);
    const later = new Date("2026-12-07T12:00:00.000Z");
    check("B9 from the moment it is due, the raise is the limit and nothing is pending",
        RP.effectiveLimit(row, later).amountUnits === 100 * U &&
        RP.pendingChange(row, later) === null);
    const removal = { ...row, pending_period: null, pending_amount: null,
        pending_remove: true };
    check("B10 a due removal leaves no limit",
        RP.effectiveLimit(removal, later) === null &&
        RP.effectiveLimit(removal, now).amountUnits === 50 * U);

    // The limits screen words its button with its own copy of the
    // rule; this keeps the two from ever disagreeing.
    const { appliesNow } = await import("../../src/game3d/ui/LimitsView.js");
    const grid = [null];
    for (const period of RP.LIMIT_PERIODS) {
        for (const usdt of [10, 50, 100]) grid.push(L(period, usdt));
    }
    let disagree = 0;
    for (const a of grid) {
        for (const b of grid) {
            if (RP.isTighter(a, b) !== appliesNow(a, b)) disagree += 1;
        }
    }
    check("B11 the limits screen's 'applies now' is the server's rule, case for case",
        disagree === 0, String(disagree));
}

// ============================================================
section("C. setLimit against a scripted database");
// ============================================================

/** A transaction client that holds one deposit_limits row. */
function limitsDb({ user = true, row = null, used = 0 } = {}) {
    const state = { row, log: [] };
    const query = async (sql, params = []) => {
        const s = sql.replace(/\s+/g, " ").trim();
        state.log.push(s);
        if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(s)) return { rows: [] };
        if (/pg_advisory_xact_lock/.test(s)) return { rows: [{}] };
        if (/SELECT id FROM users WHERE id = \$1/.test(s)) {
            return { rows: user ? [{ id: params[0] }] : [] };
        }
        if (/FROM deposit_limits WHERE user_id = \$1/.test(s)) {
            return { rows: state.row ? [state.row] : [] };
        }
        if (/^INSERT INTO deposit_limits/.test(s)) {
            state.row = { period: params[1], amount: params[2], pending_period: null,
                pending_amount: null, pending_remove: false, pending_effective_at: null };
            return { rows: [] };
        }
        if (/^UPDATE deposit_limits/.test(s)) {
            state.row = { period: params[1], amount: params[2], pending_period: params[3],
                pending_amount: params[4], pending_remove: params[5],
                pending_effective_at: params[6] };
            return { rows: [] };
        }
        if (/FROM deposit_intents/.test(s)) return { rows: [{ used }] };
        throw new Error("unexpected query: " + s.slice(0, 100));
    };
    return {
        state,
        query,
        async connect() { return { query, release() {} }; }
    };
}

{
    const now = new Date("2026-12-06T12:00:00.000Z");
    const db = limitsDb({ used: 30 * U });
    const set = (body, at = now) => RP.setLimit(PLAYER, body, { db, now: at });

    let r = await set({ period: "DAY", amountUnits: 50 * U });
    check("C1 a first limit applies NOW, with the day's figures",
        r.success && r.applied === "NOW" && r.limit.amountUnits === 50 * U &&
        r.usage.usedUnits === 30 * U && r.usage.remainingUnits === 20 * U &&
        r.usage.resetsAt === "2026-12-07T00:00:00.000Z" && r.raiseDelayHours === 24,
        JSON.stringify(r));
    check("C2 inside one transaction, one change at a time for this player",
        db.state.log[0] === "BEGIN" &&
        /pg_advisory_xact_lock\(\$1, hashtext\(\$2\)\)/.test(db.state.log[1]) &&
        db.state.log.includes("COMMIT"));

    r = await set({ period: "DAY", amountUnits: 80 * U });
    check("C3 a raise waits: LATER, the old limit still in force, due in 24 hours",
        r.applied === "LATER" && r.limit.amountUnits === 50 * U &&
        r.pending.amountUnits === 80 * U &&
        r.pending.effectiveAt === "2026-12-07T12:00:00.000Z", JSON.stringify(r));

    r = await set({ period: "DAY", amountUnits: 80 * U }, new Date("2026-12-06T20:00:00.000Z"));
    check("C4 asking for the same raise again does not move its time",
        r.applied === "LATER" && r.pending.effectiveAt === "2026-12-07T12:00:00.000Z",
        JSON.stringify(r.pending));

    r = await set({ period: "DAY", amountUnits: 50 * U });
    check("C5 re-stating the limit in force cancels the raise at once",
        r.applied === "NOW" && r.pending === null && r.limit.amountUnits === 50 * U);

    r = await set({ period: "DAY", amountUnits: 50 * U });
    check("C6 and stating it again changes nothing", r.applied === "UNCHANGED");

    r = await set({ period: "DAY", amountUnits: 20 * U });
    check("C7 lowering applies NOW", r.applied === "NOW" && r.limit.amountUnits === 20 * U);

    r = await set({ remove: true });
    check("C8 removing waits 24 hours and the limit stays",
        r.applied === "LATER" && r.pending.remove === true && r.limit.amountUnits === 20 * U);

    const after = await RP.describeLimits(PLAYER, { db, now: new Date("2026-12-07T12:00:01.000Z") });
    check("C9 once the removal is due there is no limit and no window",
        after.limit === null && after.pending === null && after.usage === null);

    const none = limitsDb({ user: false });
    r = await RP.setLimit(PLAYER, { period: "DAY", amountUnits: U }, { db: none, now });
    check("C10 no such player: refused, rolled back", r.success === false &&
        r.reason === "NOT_FOUND" && none.state.log.includes("ROLLBACK"));

    r = await RP.setLimit(PLAYER, { period: "DAY", amountUnits: 1.5 }, { db: none, now });
    check("C11 a bad request touches nothing", r.success === false &&
        r.reason === "INVALID_LIMIT" && none.state.log.length === 4);
}

// ============================================================
section("D. createIntent holds the line inside its transaction");
// ============================================================
{
    const intentDb = () => {
        const log = [];
        const query = async (sql) => {
            const s = sql.replace(/\s+/g, " ").trim();
            log.push(s);
            if (/FROM wallets/.test(s)) return { rows: [{ user_id: PLAYER }] };
            if (/COUNT\(\*\)::int AS n/.test(s)) return { rows: [{ n: 0 }] };
            if (/^INSERT INTO deposit_intents/.test(s)) {
                return { rows: [{ id: "i-1", status: "ACTIVE", currency: "USDT",
                    amount: "5000000", expires_at: new Date(), created_at: new Date() }] };
            }
            return { rows: [] };
        };
        return { log, async connect() { return { query, release() {} }; } };
    };

    const figures = { period: "DAY", limitUnits: 50 * U, usedUnits: 48 * U,
        remainingUnits: 2 * U, resetsAt: "2026-12-07T00:00:00.000Z" };
    const seen = [];
    const refusing = async (client, userId, amount) => {
        seen.push({ userId, amount, client: typeof client.query });
        return { allowed: false, limit: figures };
    };

    const db = intentDb();
    const o = await createIntent(PLAYER, { amount: 5 * U }, { db, limitCheck: refusing });

    check("D1 over the limit: refused with the player's own figures",
        o.success === false && o.reason === INTENT_ERROR.DEPOSIT_LIMIT_REACHED &&
        JSON.stringify(o.limit) === JSON.stringify(figures), JSON.stringify(o));
    check("D2 the check ran on the transaction's client, for this player and this amount",
        seen.length === 1 && seen[0].userId === PLAYER && seen[0].amount === 5 * U &&
        seen[0].client === "function");
    check("D3 after the wallet lock, and nothing was written: ROLLBACK, no INSERT",
        db.log.findIndex((s) => /FROM wallets/.test(s)) <
            db.log.findIndex((s) => s === "ROLLBACK") &&
        !db.log.some((s) => /^INSERT INTO deposit_intents/.test(s)) &&
        !db.log.includes("COMMIT"), JSON.stringify(db.log));

    const ok = intentDb();
    const allowed = await createIntent(PLAYER, { amount: 5 * U },
        { db: ok, limitCheck: async () => ({ allowed: true }) });
    check("D4 inside the limit it opens the address as before",
        allowed.success === true && ok.log.some((s) => /^INSERT INTO deposit_intents/.test(s)) &&
        ok.log.includes("COMMIT"));

    const src = read("server/payments/DepositIntentService.js");
    check("D5 the production default is the real check",
        /limitCheck = depositLimitCheck/.test(src) &&
        /import \{ depositLimitCheck \} from "\.\.\/services\/ResponsiblePlayService\.js";/.test(src));

    const route = read("server/routes/paymentIntents.routes.js");
    check("D6 the route answers 409 and passes the figures on - and only for this refusal",
        /INTENT_ERROR\.DEPOSIT_LIMIT_REACHED\s*\n?\s*\? 409|DEPOSIT_LIMIT_REACHED[\s\S]{0,40}\? 409/.test(route) &&
        /outcome\.reason === INTENT_ERROR\.DEPOSIT_LIMIT_REACHED &&\s*\n?\s*outcome\.limit\s*\n?\s*\? \{ limit: outcome\.limit \}/.test(route));
}

// ============================================================
section("E. the routes");
// ============================================================
const calls = [];
const app = express();
app.use(express.json());
app.use("/api/responsible", createResponsibleRouter({
    async describeLimits(userId) {
        calls.push(["describe", userId]);
        return { limit: { period: "WEEK", amountUnits: 100 * U }, pending: null,
            usage: { period: "WEEK", limitUnits: 100 * U, usedUnits: 0,
                remainingUnits: 100 * U, startsAt: "a", resetsAt: "b" },
            raiseDelayHours: 24 };
    },
    async setLimit(userId, body) {
        calls.push(["set", userId, body]);
        if (body.period === "YEAR") return { success: false, reason: "INVALID_LIMIT" };
        return { success: true, applied: "NOW", limit: { period: body.period,
            amountUnits: body.amountUnits }, pending: null, usage: null };
    },
    async sessionSummary(userId, minutes) {
        calls.push(["session", userId, minutes]);
        return { minutes, stakedUnits: 15 * U, paidOutUnits: 9 * U, netUnits: -6 * U };
    }
}));
const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}/api/responsible`;
const token = AuthService._signAccessToken({ id: PLAYER, username: "pat" });
async function call(p, init = {}, auth = token) {
    const r = await fetch(base + p, { ...init, headers: {
        "Content-Type": "application/json",
        ...(auth ? { Authorization: `Bearer ${auth}` } : {}) } });
    return { status: r.status, body: await r.json().catch(() => ({})) };
}

try {
    const noToken = await call("/limits", {}, null);
    check("E1 no token -> 401 and nothing read", noToken.status === 401 && calls.length === 0);

    const g = await call("/limits");
    check("E2 GET /limits answers for the token's player",
        g.status === 200 && g.body.success === true && g.body.limit.period === "WEEK" &&
        calls.at(-1)[0] === "describe" && calls.at(-1)[1] === PLAYER);

    const p = await call("/limits", { method: "PUT",
        body: JSON.stringify({ period: "DAY", amountUnits: 5 * U, userId: OTHER }) });
    check("E3 PUT acts on the token's player even when the body names another",
        p.status === 200 && p.body.applied === "NOW" &&
        calls.at(-1)[1] === PLAYER, JSON.stringify(calls.at(-1)));

    const bad = await call("/limits", { method: "PUT",
        body: JSON.stringify({ period: "YEAR", amountUnits: 5 }) });
    check("E4 a bad limit -> 400 with the code", bad.status === 400 &&
        bad.body.error === "INVALID_LIMIT");

    const s = await call("/session?minutes=32");
    check("E5 GET /session gives the player's numbers for those minutes",
        s.status === 200 && s.body.netUnits === -6 * U && s.body.minutes === 32 &&
        calls.at(-1)[0] === "session" && calls.at(-1)[1] === PLAYER && calls.at(-1)[2] === 32);

    const n = calls.length;
    const s1 = await call("/session?minutes=0");
    const s2 = await call("/session?minutes=abc");
    const s3 = await call(`/session?minutes=${RP.MAX_SESSION_MINUTES + 1}`);
    check("E6 minutes outside 1..1440 -> 400, nothing read",
        [s1, s2, s3].every((r) => r.status === 400 && r.body.error === "INVALID_MINUTES") &&
        calls.length === n);
} finally {
    await new Promise((resolve) => server.close(resolve));
}

// ============================================================
section("F. the session summary");
// ============================================================
{
    const seen = [];
    const db = { async query(sql, params) {
        seen.push({ sql: sql.replace(/\s+/g, " "), params });
        return { rows: [{ entries: String(20 * U), refunds: String(5 * U), payouts: String(9 * U) }] };
    } };
    const out = await RP.sessionSummary(PLAYER, 32.2, { db });
    check("F1 staked = entries less refunds, net = payouts + refunds - entries",
        out.minutes === 33 && out.stakedUnits === 15 * U &&
        out.paidOutUnits === 9 * U && out.netUnits === -6 * U, JSON.stringify(out));
    const q = seen[0];
    check("F2 every amount through ABS(), the direction from the type",
        (q.sql.match(/SUM\(ABS\(amount\)\)/g) || []).length === 3 &&
        JSON.stringify(q.params.slice(2)) === JSON.stringify([
            ["MATCH_ENTRY", "TOURNAMENT_ENTRY"],
            ["MATCH_REFUND", "TOURNAMENT_REFUND"],
            ["MATCH_WIN", "TOURNAMENT_PRIZE"]]));
    check("F3 deposits and withdrawals are not play",
        !/DEPOSIT|WITHDRAW/.test(JSON.stringify(q.params)));
    check("F4 the player's own rows, over the asked minutes",
        q.params[0] === PLAYER && /WHERE user_id = \$1/.test(q.sql) &&
        /NOW\(\) - \(\$2::int \* INTERVAL '1 minute'\)/.test(q.sql));
    await RP.sessionSummary(PLAYER, 99_999, { db });
    await RP.sessionSummary(PLAYER, -5, { db });
    check("F5 the look-back is held to 1..1440 minutes",
        seen[1].params[1] === 1440 && seen[2].params[1] === 1);
    check("F6 the summary reads; it never writes",
        !/\b(INSERT|UPDATE|DELETE)\b/.test(seen.map((x) => x.sql).join(" ")));
}

// The profile's NET RESULT (2026-12-07): the same sums over the
// whole account, no time window.
{
    const seen = [];
    const db = { async query(sql, params) {
        seen.push({ sql: sql.replace(/\s+/g, " "), params });
        return { rows: [{ entries: String(3 * U), refunds: "0", payouts: String(1.8 * U) }] };
    } };
    const out = await RP.lifetimeSummary(PLAYER, { db });
    check("F7 lifetime: one 1 USDT win (1.8 paid) and two 1 USDT losses is -1.2",
        out.stakedUnits === 3 * U && out.paidOutUnits === 1.8 * U &&
        out.netUnits === -1.2 * U, JSON.stringify(out));
    const q = seen[0];
    check("F8 the same ledger types, every amount through ABS()",
        (q.sql.match(/SUM\(ABS\(amount\)\)/g) || []).length === 3 &&
        JSON.stringify(q.params.slice(1)) === JSON.stringify([
            ["MATCH_ENTRY", "TOURNAMENT_ENTRY"],
            ["MATCH_REFUND", "TOURNAMENT_REFUND"],
            ["MATCH_WIN", "TOURNAMENT_PRIZE"]]));
    check("F9 the player's own rows, all of them: no time window",
        q.params[0] === PLAYER && /WHERE user_id = \$1\s*$/.test(q.sql.trim()) &&
        !/INTERVAL|created_at/.test(q.sql));
    check("F10 it reads; it never writes",
        !/\b(INSERT|UPDATE|DELETE)\b/.test(q.sql));

    const route = read("server/routes/profile.routes.js");
    const me = route.slice(route.indexOf('router.get("/me"'),
        route.indexOf('router.get("/history"'));
    const other = route.slice(route.indexOf('router.get("/:userId"'));
    check("F11 only the player's own profile carries it, never another's card",
        /lifetimeSummary\(req\.userId\)/.test(me) &&
        !/lifetimeSummary|play/.test(other));
}

// ============================================================
section("G. the migration and the wiring");
// ============================================================
{
    const sql = read("database/migrations/040_deposit_limits.sql");
    check("G1 one row per player, keyed and tied to users",
        /user_id UUID NOT NULL PRIMARY KEY/.test(sql) &&
        /REFERENCES users \(id\)/.test(sql));
    check("G2 periods, positive amounts, and only the three pending shapes",
        /CHECK \(period IN \('DAY', 'WEEK', 'MONTH'\)\)/.test(sql) &&
        /CHECK \(amount > 0\)/.test(sql) &&
        /deposit_limits_pending_shape_check/.test(sql));
    check("G3 it touches no money table",
        !/\b(wallets|wallet_transactions|escrows|deposit_intents|payment_events)\b/
            .test(sql.replace(/--.*$/gm, "")));
    const server = read("server/server.js");
    check("G4 server mounts /api/responsible",
        /app\.use\(\s*"\/api\/responsible",\s*createResponsibleRouter\(\)\s*\)/.test(server));
    const routes = read("server/routes/responsible.routes.js");
    check("G5 the router is behind authenticate and never reads a user id from a request",
        /router\.use\(authenticate\);/.test(routes) &&
        !/req\.(body|query|params)\.(userId|user_id|id)\b/.test(routes));
    const service = read("server/services/ResponsiblePlayService.js")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
    check("G6 the service moves no money and takes no wallet lock",
        !/WalletService|EscrowService|INSERT INTO wallet|UPDATE wallets|UPDATE wallet_transactions|FROM wallets/
            .test(service));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;
