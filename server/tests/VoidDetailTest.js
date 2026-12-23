// ============================================================
// VOID DETAIL - private per-seated-player figures (Step 349)
// ============================================================
//
// pool:matchVoided (room + watchers) stays {matchId, reason}
// with no money - pinned here again and by
// MatchVoidedClientTest 14b/14c. The figures travel only on
// pool:matchVoidedDetail, only to a seated player's own
// user:<id> room or own reconnecting socket, only their own
// entryReturnedUnits / balanceUnits read from the committed
// refund rows.
//
// The fake db below answers by (matchId, userId) exactly as
// the SQL gates require (seated, CANCELLED, no winner); the
// SQL text itself is pinned by source checks, and the real
// SQL was exercised against a disposable Postgres cluster
// in the Step 349 run (see step349-void-figures-summary.md).
//
// Run: node server/tests/VoidDetailTest.js

import { readFile } from "node:fs/promises";

import {
    VOID_DETAIL_EVENT,
    buildVoidDetailPayload,
    readVoidDetail,
    sendVoidDetails
} from "../net/voidDetail.js";
import { WATCHER_EVENTS } from "../net/spectateBroadcast.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}` +
            (detail ? `  ${detail}` : ""));
    }
}

// A voided match m1, seated A (entry 1 USDT, balance now
// 12.4 USDT) and B (entry 2 USDT, balance 3 USDT). S watches.
const ROWS = {
    "m1|A": {
        entry_returned: "1000000",
        refund_ledger_amount: "1000000",
        balance_units: "12400000"
    },
    "m1|B": {
        entry_returned: "2000000",
        refund_ledger_amount: "2000000",
        balance_units: "3000000"
    }
};

function fakeDb({ seated = ["A", "B"], rows = ROWS } = {}) {
    const queries = [];
    return {
        queries,
        async query(sql, params) {
            queries.push({ sql, params });
            if (/SELECT mp\.user_id/.test(sql)) {
                return {
                    rows: seated.map((user_id) => ({ user_id }))
                };
            }
            const row = rows[`${params[0]}|${params[1]}`];
            return { rows: row ? [row] : [] };
        }
    };
}

async function run() {

console.log("\nVOID DETAIL - PRIVATE FIGURES\n");

// ---- payload shaping: real rows only, never invented ----
{
    const p = buildVoidDetailPayload("m1", ROWS["m1|A"]);
    check("1a payload is matchId + own two figures only",
        JSON.stringify(Object.keys(p).sort()) ===
            JSON.stringify(["balanceUnits",
                "entryReturnedUnits", "matchId"]) &&
        p.entryReturnedUnits === 1000000 &&
        p.balanceUnits === 12400000,
        JSON.stringify(p));

    check("1b ledger/escrow disagreement omits the entry",
        buildVoidDetailPayload("m1", {
            entry_returned: "1000000",
            refund_ledger_amount: "999999",
            balance_units: "12400000"
        }).entryReturnedUnits === undefined);

    check("1c missing ledger row omits the entry",
        buildVoidDetailPayload("m1", {
            entry_returned: "1000000",
            refund_ledger_amount: null,
            balance_units: "12400000"
        }).entryReturnedUnits === undefined);

    check("1d no readable figure -> no payload at all",
        buildVoidDetailPayload("m1", {
            entry_returned: null,
            refund_ledger_amount: null,
            balance_units: null
        }) === null &&
        buildVoidDetailPayload("m1", null) === null);

    check("1e balance-only detail still sends",
        buildVoidDetailPayload("m1", {
            entry_returned: null,
            refund_ledger_amount: null,
            balance_units: "0"
        }).balanceUnits === 0);

    check("1f non-integer / negative figures are refused",
        buildVoidDetailPayload("m1", {
            entry_returned: "1.5",
            refund_ledger_amount: "1.5",
            balance_units: "-5"
        }) === null);
}

// ---- per-player isolation, spectator gets nothing ----
{
    const db = fakeDb();
    const sent = [];
    const count = await sendVoidDetails({
        db,
        matchId: "m1",
        emitToUser: (userId, payload) =>
            sent.push({ userId, payload })
    });

    const a = sent.find((s) => s.userId === "A");
    const b = sent.find((s) => s.userId === "B");

    check("2a exactly the two seated players are sent a detail",
        count === 2 && sent.length === 2 &&
        sent.every((s) => s.userId === "A" ||
            s.userId === "B"),
        JSON.stringify(sent));

    check("2b A receives only A's figures",
        a.payload.entryReturnedUnits === 1000000 &&
        a.payload.balanceUnits === 12400000 &&
        !JSON.stringify(a.payload).includes("2000000") &&
        !JSON.stringify(a.payload).includes("3000000"));

    check("2c B receives only B's figures",
        b.payload.entryReturnedUnits === 2000000 &&
        b.payload.balanceUnits === 3000000 &&
        !JSON.stringify(b.payload).includes("12400000"));

    check("2d spectator S is never a recipient",
        !sent.some((s) => s.userId === "S"));

    const spec = await readVoidDetail(db, "m1", "S");
    check("2e a spectator read returns null (no seat, no row)",
        spec === null);

    check("2f every read is keyed by match + that user only",
        db.queries
            .filter((q) => q.params.length === 2)
            .every((q) => q.params[0] === "m1" &&
                ["A", "B", "S"].includes(q.params[1])));
}

// ---- one player's failure never blocks the other ----
{
    const db = fakeDb();
    const sent = [];
    const errors = [];
    const flaky = {
        async query(sql, params) {
            if (params[1] === "A") {
                throw new Error("boom");
            }
            return db.query(sql, params);
        }
    };
    const count = await sendVoidDetails({
        db: flaky,
        matchId: "m1",
        emitToUser: (userId, payload) =>
            sent.push({ userId, payload }),
        onError: (userId) => errors.push(userId)
    });
    check("3a A's failed read still delivers B's detail",
        count === 1 && sent[0].userId === "B" &&
        errors.join(",") === "A");
}

// ---- source contract: gates, rooms, watcher exclusion ----
{
    const detail = await readFile(
        new URL("../net/voidDetail.js", import.meta.url),
        "utf8");
    const server = await readFile(
        new URL("../server.js", import.meta.url), "utf8");
    const spectate = await readFile(
        new URL("../net/spectateBroadcast.js", import.meta.url),
        "utf8");
    const main = await readFile(
        new URL("../../src/game3d/main3d.js", import.meta.url),
        "utf8");

    check("4a event name is the private detail event",
        VOID_DETAIL_EVENT === "pool:matchVoidedDetail");

    check("4b SQL gates: seated + CANCELLED + no winner",
        /JOIN match_players mp/.test(detail) &&
        /mp\.user_id = \$2/.test(detail) &&
        /m\.status = 'CANCELLED'/.test(detail) &&
        /m\.winner_id IS NULL/.test(detail));

    check("4c entry proof: REFUNDED escrow + MATCH_REFUND ledger",
        /e\.status = 'REFUNDED'/.test(detail) &&
        /wt\.type = 'MATCH_REFUND'/.test(detail) &&
        /w\.available_balance AS balance_units/.test(detail));

    check("4d detail is read-only (no money movement)",
        !/\b(INSERT|UPDATE|DELETE)\b/.test(
            detail.replace(/\/\/[^\n]*/g, "")));

    check("4e room void payload unchanged, no money (14b/14c)",
        /pool:matchVoided",\s*\{\s*matchId,\s*reason:\s*"BOTH_PLAYERS_ABANDONED"\s*\}/
            .test(server.replace(/\s+/g, " ")
                .replace(/" \{/g, '" {')) &&
        !/pool:matchVoided",\s*\{[^}]*(balance|escrow|amount|token)/i
            .test(server));

    check("4f detail never goes through the match room",
        !/emitToMatch\([^)]*VOID_DETAIL_EVENT/.test(server) &&
        !/emitToMatch\([^)]*matchVoidedDetail/.test(server));

    check("4g detail goes to user room + own socket only",
        /io\.to\(userRoom\(userId\)\)\s*\.emit\(VOID_DETAIL_EVENT/
            .test(server.replace(/\s+/g, " ")) &&
        /socket\.emit\(VOID_DETAIL_EVENT, detail\)/
            .test(server));

    check("4h watchers never hear the detail event",
        !WATCHER_EVENTS.has(VOID_DETAIL_EVENT) &&
        spectate.includes('"entryReturnedUnits"') &&
        spectate.includes('"balanceUnits"'));

    check("4i client fills rows only, spectator-guarded",
        main.includes(
            'network.socket.on("pool:matchVoidedDetail"') &&
        main.includes("applyVoidDetail(payload)"));
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);

}

run();
