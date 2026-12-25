// AdminPanelTest - /api/admin without a database.
//
// A fake `db` records every query and answers with canned rows,
// so this runs anywhere `npm test` runs. What it proves:
//   - no token / wrong token  -> 401 (authenticate)
//   - token without the grant -> 403 (PLATFORM_ADMIN gate)
//   - every endpoint answers for an admin with the documented shape
//   - the only write is the status route, and it refuses self and
//     unknown statuses
//   - no SQL in the router inserts into or updates a money table
//   - the admin page exists and never calls a money endpoint
import "./support/severApplicationDatabase.js";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import express from "express";
import AuthService from "../services/AuthService.js";
import { createAdminRouter } from "../routes/admin.routes.js";
import { PLATFORM_ADMIN, isPlatformAdmin, requirePlatformAdmin }
    from "../auth/PlatformAdminAuthority.js";

let passed = 0, failed = 0;
function check(name, condition, detail = "") {
    if (condition) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
}
function section(title) { console.log(`\n  -- ${title} --`); }

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const ADMIN = "11111111-1111-4111-8111-111111111111";
const PLAYER = "22222222-2222-4222-8222-222222222222";

function fakeDb() {
    const log = [];
    return {
        log,
        async query(sql, params) {
            log.push({ sql, params });
            const s = sql.replace(/\s+/g, " ");
            if (/FROM user_authorities ua/.test(s)) {
                return { rows: params[0] === ADMIN ? [{ "?column?": 1 }] : [] };
            }
            // Wave24-D recovery lookup: the player is neither
            // allowlisted nor verified, so the gate still 403s.
            if (/SELECT email, email_verified_at, status FROM users/.test(s)) {
                return { rows: [{ email: "pat@x.io",
                    email_verified_at: null, status: "ACTIVE" }] };
            }
            if (/COUNT\(\*\)::int AS total,/.test(s) && /FROM users`?\s*$/.test(s.trim()) || /new_24h/.test(s)) {
                return { rows: [{ total: 3, active: 2, new_24h: 1, new_7d: 2 }] };
            }
            if (/SUM\(available_balance\)/.test(s)) return { rows: [{ available: "5000000", locked: "1000000" }] };
            if (/AS playing,/.test(s)) return { rows: [{ playing: 1, waiting: 0, finished_24h: 2, pot_24h: "4000000" }] };
            if (/credited_24h/.test(s)) return { rows: [{ open: 1, credited_24h: "20000000", credited_total: "90000000" }] };
            if (/pending_amount/.test(s)) return { rows: [{ pending: 0, pending_amount: "0", paid_total: "0" }] };
            if (/FROM platform_fees`?\s*$/.test(s.trim()) && /last_24h/.test(s)) {
                return { rows: [{ total: "400000", last_24h: "200000", last_7d: "400000", settled: 2 }] };
            }
            if (/SELECT id, username, country FROM users WHERE id = ANY/.test(s)) {
                return { rows: params[0].map((id) => ({ id, username: id === ADMIN ? "boss" : "pat", country: "BD" })) };
            }
            if (/FROM users u LEFT JOIN wallets w/.test(s)) {
                return { rows: [{ id: PLAYER, username: "pat", email: "pat@x.io", status: "ACTIVE", country: "BD",
                    level: 3, rating: 1050, created_at: new Date(), last_login_at: null,
                    available: "2500000", locked: "0", total: 1 }] };
            }
            if (/FROM users WHERE id = \$1/.test(s) && /avatar/.test(s)) {
                return { rows: params[0] === PLAYER ? [{ id: PLAYER, username: "pat", email: "pat@x.io",
                    status: "ACTIVE", country: "BD", level: 3, exp: 10, rating: 1050, avatar: null,
                    created_at: new Date(), last_login_at: null }] : [] };
            }
            if (/FROM wallets WHERE user_id/.test(s)) return { rows: [{ available: "2500000", locked: "0" }] };
            if (/FROM wallet_transactions WHERE user_id/.test(s)) {
                return { rows: [{ id: "t1", type: "DEPOSIT_CREDIT", amount: "2500000", balance_before: "0",
                    balance_after: "2500000", reference_id: null, description: null, created_at: new Date() }] };
            }
            if (/FROM match_players mp JOIN matches m/.test(s)) return { rows: [] };
            if (/FROM deposit_intents WHERE user_id/.test(s)) return { rows: [] };
            if (/FROM withdrawals WHERE user_id/.test(s)) return { rows: [] };
            if (/SELECT authority, granted_at/.test(s)) return { rows: [] };
            if (/INSERT INTO admin_audit_log/.test(s)) return { rows: [] };
            if (/UPDATE users SET status/.test(s)) {
                return { rows: params[0] === PLAYER ? [{ id: PLAYER, username: "pat", status: params[1] }] : [] };
            }
            if (/SELECT DISTINCT type FROM wallet_transactions/.test(s)) return { rows: [{ type: "DEPOSIT_CREDIT" }] };
            if (/FROM wallet_transactions t/.test(s)) {
                return { rows: [{ id: "t1", user_id: PLAYER, username: "pat", type: "MATCH_ENTRY", amount: "-2000000",
                    balance_before: "2500000", balance_after: "500000", reference_id: null, description: null,
                    created_at: new Date(), total: 1 }] };
            }
            if (/FROM deposit_intents d/.test(s)) return { rows: [] };
            if (/FROM withdrawals w/.test(s)) return { rows: [] };
            if (/FROM matches m/.test(s)) return { rows: [] };
            if (/GROUP BY 1 ORDER BY 1/.test(s)) return { rows: [{ day: "2026-12-06", fee: "200000", gross: "2000000", count: 1 }] };
            if (/GROUP BY source_kind/.test(s)) return { rows: [
                { source_kind: "CHALLENGE", fee: "400000", gross: "4000000", count: 2 },
                { source_kind: "MATCH", fee: "400000", gross: "4000000", count: 2 },
                { source_kind: "TOURNAMENT", fee: "100000", gross: "1000000", count: 1 }] };
            if (/FROM platform_fees pf/.test(s)) return { rows: [
                { id: "f1", source_kind: "CHALLENGE", source_id: "escrow-1",
                  challenge_id: "challenge-1", gross: "4000000", fee: "400000",
                  fee_bps: 1000, created_at: new Date() },
                { id: "f2", source_kind: "MATCH", source_id: "match-1",
                  challenge_id: null, gross: "4000000", fee: "400000",
                  fee_bps: 1000, created_at: new Date() }] };
            throw new Error("unexpected query: " + s.slice(0, 120));
        }
    };
}

const db = fakeDb();
const fakeIo = { sockets: { sockets: new Map([
    ["s1", { data: { userId: PLAYER } }],
    ["s2", { data: { userId: PLAYER } }],
    ["s3", { data: { userId: ADMIN } }],
    ["s4", { data: {} }]
]) } };
const paidGameSessions = new Map([["m1", { matchId: "m1", mode: "1V1", status: "PLAYING",
    entryFee: 2000000, players: [{ userId: PLAYER }, { userId: ADMIN }], currentTurn: PLAYER, startedAt: new Date().toISOString() }]]);

const app = express();
app.use(express.json());
app.use("/api/admin", createAdminRouter({ db, getLiveState: () => ({ io: fakeIo, paidGameSessions }) }));
const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
const base = `http://127.0.0.1:${server.address().port}/api/admin`;

const adminToken = AuthService._signAccessToken({ id: ADMIN, username: "boss" });
const playerToken = AuthService._signAccessToken({ id: PLAYER, username: "pat" });
async function call(p, token, init = {}) {
    const r = await fetch(base + p, { ...init, headers: { "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init.headers || {}) } });
    return { status: r.status, body: await r.json().catch(() => ({})) };
}

try {
    section("A. gate");
    const a1 = await call("/overview", null);
    check("A1 no token -> 401", a1.status === 401, String(a1.status));
    const a2 = await call("/overview", "not.a.token");
    check("A2 garbage token -> 401", a2.status === 401, String(a2.status));
    const a3 = await call("/overview", playerToken);
    check("A3 player without grant -> 403 NOT_PLATFORM_ADMIN",
        a3.status === 403 && a3.body.error === "NOT_PLATFORM_ADMIN", JSON.stringify(a3));
    check("A4 isPlatformAdmin rejects non-uuid without querying", await isPlatformAdmin("boss", { db }) === false);
    check("A5 PLATFORM_ADMIN is the authority string the migration admits",
        PLATFORM_ADMIN === "PLATFORM_ADMIN" &&
        read("database/migrations/038_platform_admin_authority.sql").includes("'PLATFORM_ADMIN'"));
    check("A6 gate middleware answers 500, not a throw, when the check fails", await (async () => {
        const mw = requirePlatformAdmin({ check: async () => { throw new Error("db down"); } });
        let status = null; let body = null;
        await mw({ userId: ADMIN }, { status(s) { status = s; return this; }, json(b) { body = b; } }, () => {});
        return status === 500 && body.error === "AUTHORITY_CHECK_FAILED";
    })());

    section("B. overview + live");
    const o = await call("/overview", adminToken);
    check("B1 overview 200 with sections",
        o.status === 200 && o.body.players && o.body.balances && o.body.fees && o.body.withdrawals, JSON.stringify(o.body).slice(0, 200));
    check("B2 online counts distinct users with a userId (2, not 4 sockets)", o.body.players.online === 2, String(o.body.players.online));
    check("B3 live matches from the paid-session map", o.body.matches.live === 1);
    check("B4 balances are numbers in units", o.body.balances.available === 5000000 && o.body.balances.locked === 1000000);
    check("B5 fees surfaced", o.body.fees.last24h === 200000 && o.body.fees.settled === 2);
    const l = await call("/live", adminToken);
    check("B6 live resolves usernames for players and matches",
        l.status === 200 && l.body.online.find((x) => x.userId === PLAYER)?.username === "pat" &&
        l.body.online.find((x) => x.userId === PLAYER)?.sockets === 2 &&
        l.body.matches[0].players.map((p) => p.username).join(",") === "pat,boss" &&
        l.body.matches[0].currentTurnUsername === "pat", JSON.stringify(l.body).slice(0, 300));

    section("C. players");
    const p = await call("/players?q=pa&status=active&limit=10", adminToken);
    check("C1 players list with balances and online flag",
        p.status === 200 && p.body.total === 1 && p.body.players[0].available === 2500000 && p.body.players[0].online === true,
        JSON.stringify(p.body).slice(0, 200));
    const lastList = db.log.filter((q) => /FROM users u\s+LEFT JOIN wallets/.test(q.sql)).pop();
    check("C2 search and status are parameterised, never interpolated",
        lastList.params.includes("%pa%") && lastList.params.includes("ACTIVE") && !/pa%|ACTIVE/.test(lastList.sql));
    const d = await call(`/players/${PLAYER}`, adminToken);
    check("C3 player detail bundles wallet, ledger, matches, deposits, withdrawals",
        d.status === 200 && d.body.player.username === "pat" && d.body.player.available === 2500000 &&
        d.body.transactions.length === 1 && Array.isArray(d.body.deposits) && Array.isArray(d.body.withdrawals),
        JSON.stringify(d.body).slice(0, 200));
    check("C4 bad id -> 400", (await call("/players/nope", adminToken)).status === 400);
    check("C5 unknown id -> 404", (await call(`/players/${ADMIN}`, adminToken)).status === 404);

    section("D. status change is the only write");
    const s1 = await call(`/players/${PLAYER}/status`, adminToken, { method: "POST", body: JSON.stringify({ status: "suspended" }) });
    check("D1 suspend -> 200, status SUSPENDED", s1.status === 200 && s1.body.player.status === "SUSPENDED", JSON.stringify(s1));
    const s2 = await call(`/players/${PLAYER}/status`, adminToken, { method: "POST", body: JSON.stringify({ status: "BANNED" }) });
    check("D2 unknown status -> 400", s2.status === 400 && s2.body.error === "INVALID_STATUS");
    const s3 = await call(`/players/${ADMIN}/status`, adminToken, { method: "POST", body: JSON.stringify({ status: "SUSPENDED" }) });
    check("D3 cannot change own status", s3.status === 400 && s3.body.error === "CANNOT_CHANGE_OWN_STATUS");
    const s4 = await call(`/players/${PLAYER}/status`, playerToken, { method: "POST", body: JSON.stringify({ status: "ACTIVE" }) });
    check("D4 non-admin cannot change status", s4.status === 403);
    const writes = db.log.filter((q) => /\b(INSERT|UPDATE|DELETE)\b/i.test(q.sql));
    check("D5 SQL writes so far are UPDATE users SET status + audit log (Step414)",
        writes.length === 2 && /UPDATE users SET status/.test(writes[0].sql) &&
        /INSERT INTO admin_audit_log/.test(writes[1].sql), writes.map((w) => w.sql.slice(0, 60)).join(" | "));

    section("E. ledger, deposits, withdrawals, matches, fees");
    const t = await call("/transactions?type=match_entry&q=pat", adminToken);
    check("E1 transactions with types list and usernames",
        t.status === 200 && t.body.types.includes("DEPOSIT_CREDIT") && t.body.transactions[0].amount === -2000000 &&
        t.body.transactions[0].username === "pat", JSON.stringify(t.body).slice(0, 200));
    for (const [route, key] of [["/deposits?status=active", "deposits"], ["/withdrawals?status=paid", "withdrawals"], ["/matches?status=finished", "matches"]]) {
        const r = await call(route, adminToken);
        check(`E2 ${route} -> 200 ${key}[]`, r.status === 200 && Array.isArray(r.body[key]) && typeof r.body.total === "number", JSON.stringify(r.body).slice(0, 120));
    }
    const f = await call("/fees?days=400", adminToken);
    check("E3 fees: days clamped to 90, daily + byKind + recent",
        f.status === 200 && f.body.days === 90 && f.body.daily[0].fee === 200000 && f.body.byKind[0].kind === "CHALLENGE" && Array.isArray(f.body.recent),
        JSON.stringify(f.body).slice(0, 200));
    check("E3b fees: byKind totals by kind incl. CHALLENGE, human labels, totals = sum(byKind)",
        f.body.byKind.map((k) => k.kindLabel).join(",") === "Challenge,Match,Tournament" &&
        f.body.totals.fee === 900000 && f.body.totals.gross === 9000000 && f.body.totals.count === 5 &&
        f.body.totals.fee === f.body.byKind.reduce((a, k) => a + k.fee, 0),
        JSON.stringify(f.body.byKind));
    check("E3c fees: window is the daily scope, distinct from all-time totals",
        f.body.window.fee === 200000 && f.body.window.count === 1 && f.body.window.fee !== f.body.totals.fee);
    check("E3d fees: CHALLENGE recent resolves escrow source to its challenge; MATCH stays null",
        f.body.recent[0].kindLabel === "Challenge" && f.body.recent[0].sourceId === "escrow-1" &&
        f.body.recent[0].challengeId === "challenge-1" && f.body.recent[1].challengeId === null,
        JSON.stringify(f.body.recent));
    const big = await call("/transactions?limit=99999&offset=-5", adminToken);
    check("E4 limit capped at 200, offset floored at 0", big.status === 200 && big.body.limit === 200 && big.body.offset === 0);

    section("F. source boundaries");
    const src = read("server/routes/admin.routes.js").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    check("F1 router never writes a money table",
        !/\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(wallets|wallet_transactions|deposit_intents|withdrawals|matches|platform_fees|escrow\w*)\b/i.test(src));
    check("F2 the single UPDATE is users.status", (src.match(/\bUPDATE\b/gi) || []).length === 1 && /UPDATE users SET status/.test(src));
    // Step410: BonusWalletService is allowed (platform-admin
    // bonus grant/revoke routes, Step411) - it moves bonus
    // only, never cash. Cash wallet/settlement/payout stay out.
    check("F3 router imports no cash wallet, settlement or payout service",
        !/\bWalletService\b|EscrowService|MatchSettlementService|WithdrawalService|PaymentCreditProcessor|payoutProvider/.test(src));
    const serverSrc = read("server/server.js");
    check("F4 server mounts /api/admin with the live state accessor",
        /app\.use\(\s*"\/api\/admin",\s*createAdminRouter\(\{\s*getLiveState: \(\) => \(\{ io, paidGameSessions \}\)/.test(serverSrc));
    const grant = read("scripts/grant-admin.mjs");
    check("F5 PLATFORM_ADMIN is granted only by the CLI, not by any route",
        /INSERT INTO user_authorities/.test(grant) && !/(INSERT\s+INTO|UPDATE)\s+user_authorities/i.test(src));
    const page = read("public/admin/index.html");
    check("F6 admin page exists, talks only to /api/admin and /api/auth",
        /\/admin\/overview/.test(page) && !/\/api\/wallet|\/payments\//.test(page));
    check("F7 admin page carries no secret or API key", !/x-api-key|NOWPAYMENTS_API_KEY|IPN_SECRET|TTATACN|1F2ZHQ8/i.test(page));
    check("F8 USDT displayed from integer units (1_000_000)", /1_000_000/.test(page));
    check("F9 fees UI uses human kind labels + all-time scope, never the raw enum tile",
        /kindLabel/.test(page) && /fees \(all time\)/.test(page) &&
        !/esc\(k\.kind\)/.test(page) && !/tag\(x\.kind\)/.test(page) &&
        /in Challenge fees/.test(page));
    check("F10 fee readers never sum affiliate rake (attribution, not extra money)",
        !/affiliate_events/.test(src));

} finally {
    await new Promise((resolve) => server.close(resolve));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;
