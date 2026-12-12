// ============================================================
// MATCH API ACCESS CONTROL TEST
// ============================================================
//
// Every route in match.routes.js was unauthenticated. The
// dangerous ones were /:matchId/test-paid-join and
// /test-matchmaking-1v1: both lock real funds and create escrows
// for whatever userId the body named.
//
// SCOPE: route-table and middleware tests. A real Express app,
// the real router, real HTTP. Every request in sections 1-10 is
// rejected before it reaches MatchService or MatchmakingService.
//
// CP534X.33: section 11 is the exception, and it always was. 11a
// and 11b are SUPPOSED to clear authentication and the ownership
// gate, and they do reach MatchService: 11a's /test-ready runs
// markPlayerReady (pool.connect, then a transaction), and 11b's
// /test-create runs createMatch (INSERT INTO matches). The
// application pool they reach is the in-process stand-in installed
// below - nothing is connected to, nothing is written and no money
// moves - and both checks now demand the stand-in's record of that
// exact call, plus the route's database-failure response. Authorised
// happy-path behaviour needs a live Postgres and is reported as
// unverified.
//
// Run: node server/tests/MatchApiSecurityTest.js

process.env.NODE_ENV = "production";

// CP534X.31: SEVER THE APPLICATION DATABASE FIRST. This suite reaches
// server/config/database.js (through the modules it imports) and creates
// no scratch database, so its application pool was built from .env's
// DB_* - which the runner hands every suite. CP534X.32A correction: two
// paths DID use it - 11a (markPlayerReady's connect) and 11b
// (createMatch's INSERT) - as connection attempts to .env's server;
// severed, they fail locally instead.
import "./support/severApplicationDatabase.js";

// CP534X.33: and the application pool is the in-process stand-in, not a
// pool. 11a and 11b reach MatchService, whose pool calls are answered -
// and RECORDED, with their SQL and calling file - without a socket, a
// port or a DNS lookup. The sever above stays as a second layer, and
// 11d FAILS if the real config/database.js was ever evaluated.
import {
    realDatabaseLoads,
    redirectedDatabaseImports
} from "./support/injectRejectingDatabase.js";
import { rejectingDatabaseCalls } from "./support/rejectingApplicationDatabase.js";

import express from "express";
import http from "http";

import { closeServers } from "./support/httpTestServer.js";

// Dynamic import, deliberately. ESM hoists static imports above
// the NODE_ENV assignment above, which would leave IS_PRODUCTION
// false and silently disable the very gate under test - exactly
// the mistake made on the first run of WalletApiSecurityTest.
const matchRoutes = (
    await import("../routes/match.routes.js")
).default;

let passed = 0;
let failed = 0;
let skipped = 0;

/**
 * CP534U: an assertion that did NOT run. It used to be recorded with
 * check(name, true) and so counted as passed; now it is a skip, and
 * any skip makes the suite exit 2 so the runner reports PARTIAL.
 */
function skip(name, reason) {
    skipped += 1;
    console.log(`  SKIP  ${name}  (${reason})`);
}

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

function mount(router) {

    const app = express();
    app.use(express.json());
    app.use("/api/match", router);

    return http.createServer(app);

}

const prodServer = mount(matchRoutes);
await new Promise((r) => prodServer.listen(0, r));

const prodBase =
    `http://127.0.0.1:${prodServer.address().port}/api/match`;

async function call(base, method, path, { token, body } = {}) {

    const res = await fetch(base + path, {
        method,
        headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: body ? JSON.stringify(body) : undefined
    });

    let json = null;

    try {
        json = await res.json();
    } catch { /* no body */ }

    return { status: res.status, json };
}

const USER_A = "550e8400-e29b-41d4-a716-446655440000";
const USER_B = "550e8400-e29b-41d4-a716-446655440002";
const MATCH  = "6e5bc0dd-12ed-44d9-a3a7-e0b70c95db71";

// Structurally valid shape, invalid signature.
const FORGED =
    "eyJhbGciOiJIUzI1NiJ9." +
    Buffer.from(JSON.stringify({ sub: USER_B }))
        .toString("base64url") +
    ".not-a-real-signature";

const ROUTES = [
    ["POST", "/test-create",
        { mode: "1V1", entryFee: 2000000 }],
    ["POST", `/${MATCH}/test-add-player`,
        { userId: USER_B }],
    ["GET", `/${MATCH}`, null],
    ["POST", `/${MATCH}/test-ready`,
        { userId: USER_B }],
    ["POST", `/${MATCH}/test-paid-join`,
        { userId: USER_B, entryFee: 2000000 }],
    ["POST", `/${MATCH}/test-ready-paid`,
        { userId: USER_B }],
    ["POST", "/test-matchmaking-1v1",
        { userId: USER_B, entryFee: 2000000 }]
];

console.log("\nMATCH API ACCESS CONTROL\n");

// ============================================================
section("1-5. production: every endpoint is 404");
// ============================================================

for (const [method, path, body] of ROUTES) {

    const r = await call(prodBase, method, path, { body });

    check(
        `${method} ${path} → 404`,
        r.status === 404,
        `got ${r.status}`
    );

}

// ============================================================
section("2/5. money endpoints specifically");
// ============================================================

{
    const join = await call(
        prodBase, "POST", `/${MATCH}/test-paid-join`,
        { body: { userId: USER_B, entryFee: 2000000 } }
    );

    check(
        "2a unauthenticated paid join cannot lock funds",
        join.status === 404,
        `got ${join.status}`
    );

    const mm = await call(
        prodBase, "POST", "/test-matchmaking-1v1",
        { body: { userId: USER_B, entryFee: 2000000 } }
    );

    check(
        "2b unauthenticated matchmaking cannot lock funds",
        mm.status === 404,
        `got ${mm.status}`
    );

    check(
        "2c no match or escrow detail leaked",
        !join.json || !("match" in (join.json || {})),
        JSON.stringify(join.json)
    );
}

prodServer.close();

// ============================================================
section("6/7. dev env: gate opens, auth still blocks");
// ============================================================

process.env.NODE_ENV = "test";

const devRoutes = (
    await import("../routes/match.routes.js?dev=" + Date.now())
).default;

const devServer = mount(devRoutes);
await new Promise((r) => devServer.listen(0, r));

const devBase =
    `http://127.0.0.1:${devServer.address().port}/api/match`;

for (const [method, path, body] of ROUTES) {

    const r = await call(devBase, method, path, { body });

    check(
        `6 ${method} ${path} → 401 without a token`,
        r.status === 401,
        `got ${r.status}`
    );

}

{
    const r = await call(
        devBase, "POST", `/${MATCH}/test-paid-join`,
        { token: FORGED, body: { userId: USER_B } }
    );

    check(
        "7a forged/unsigned JWT → 401",
        r.status === 401,
        `got ${r.status}`
    );

    const g = await call(devBase, "GET", `/${MATCH}`, {
        token: FORGED
    });

    check(
        "7b forged JWT cannot read match state",
        g.status === 401,
        `got ${g.status}`
    );
}

// ============================================================
section("8/9/10. ownership - A cannot act as B");
// ============================================================
//
// Uses a REAL signed token so the request passes `authenticate`
// exactly as it would in production, leaving ownBodyUser as the
// component under test.
//
// Expect "[match] ... rejected in-process by the test harness" noise
// from 11a/11b: those requests are SUPPOSED to clear the ownership
// gate and reach the database - the CP534X.33 stand-in, which records
// the call and refuses it. That record is the evidence the guard is an
// ownership check and not a blanket refusal.

{
    // A REAL signed token for USER_A, produced by AuthService
    // itself - so `authenticate` genuinely verifies it and
    // ownBodyUser is reached the same way it would be in
    // production. Falls back to skipping rather than faking if
    // the signing secret is not present in this environment.
    const AuthService = (
        await import("../services/AuthService.js")
    ).default;

    let tokenA = null;

    try {
        tokenA = AuthService._signAccessToken({
            id: USER_A,
            username: "userA"
        });
    } catch (e) {
        console.log("    (token signing unavailable: " +
            e.message + ")");
    }

    const b = devBase;

    for (const [label, path] of [
        ["8  act as B via test-add-player",
            `/${MATCH}/test-add-player`],
        ["9  mark B ready",
            `/${MATCH}/test-ready`],
        ["10a join paid match as B",
            `/${MATCH}/test-paid-join`],
        ["10b ready-paid as B",
            `/${MATCH}/test-ready-paid`],
        ["10c matchmake as B",
            "/test-matchmaking-1v1"]
    ]) {

        if (!tokenA) {
            skip(label, "no signing secret");
            continue;
        }

        const r = await call(b, "POST", path, {
            token: tokenA,
            body: { userId: USER_B, entryFee: 2000000 }
        });

        check(
            `${label} → 403`,
            r.status === 403,
            `got ${r.status}`
        );

    }

    // Sanity: the guard is an ownership check, not a blanket
    // refusal. A caller naming THEMSELVES gets past it, and then
    // fails on the database.
    //
    // CP534X.33: "not 401 and not 403" was all 11a/11b used to ask -
    // which a REAL WRITE (200), a database failure (400) and a
    // VALIDATION failure (400) all satisfy. Each now demands, together:
    //   - the route's DATABASE-failure response: 400, success false and
    //     error.code exactly MATCH_REQUEST_FAILED (match.routes.js's
    //     catch - a validation 400 carries a message and no code);
    //   - the stand-in's record of exactly ONE pool call during the
    //     request: the expected operation, from MatchService.js.
    // 11c shows a validation failure and a success both fail it, and
    // that the old assertion passed all three.
    const MATCH_REQUEST_FAILED = "MATCH_REQUEST_FAILED";

    const refusedAtDatabase = (r, calls, expected) =>
        r.status === 400 &&
        r.json !== null && r.json.success === false &&
        r.json.error !== undefined && r.json.error !== null &&
        r.json.error.code === MATCH_REQUEST_FAILED &&
        calls.length === 1 &&
        calls[0].operation === expected.operation &&
        calls[0].caller === "MatchService.js" &&
        expected.sql.test(calls[0].sql ?? "");

    // markPlayerReady: pool.connect() first (MatchService.js), refused
    // before its transaction. createMatch: one INSERT through pool.query.
    const READY = { operation: "connect", sql: /^$/ };
    const CREATE = { operation: "query", sql: /^INSERT INTO matches \(/ };

    const callsDuring = async (request) => {
        const before = rejectingDatabaseCalls().length;
        const r = await request();
        return { r, calls: rejectingDatabaseCalls().slice(before) };
    };

    const shown = ({ r, calls }) =>
        `got ${r.status} ${JSON.stringify(r.json)} calls=${JSON.stringify(calls)}`;

    if (tokenA) {

        const own = await callsDuring(() =>
            call(b, "POST", `/${MATCH}/test-ready`, {
                token: tokenA,
                body: { userId: USER_A }
            }));

        check(
            "11a own userId passes the ownership gate - and reaches " +
            "markPlayerReady's pool.connect(), which is refused: " +
            "400 MATCH_REQUEST_FAILED",
            refusedAtDatabase(own.r, own.calls, READY),
            shown(own)
        );

        const noId = await callsDuring(() =>
            call(b, "POST", "/test-create", {
                token: tokenA,
                body: { mode: "1V1", entryFee: 2000000 }
            }));

        check(
            "11b absent userId is not an impersonation - and reaches " +
            "createMatch's INSERT INTO matches, which is refused: " +
            "400 MATCH_REQUEST_FAILED",
            refusedAtDatabase(noId.r, noId.calls, CREATE),
            shown(noId)
        );

        const invalid = await callsDuring(() =>
            call(b, "POST", "/test-create", {
                token: tokenA,
                body: { mode: "1V1", entryFee: 1 }
            }));

        check(
            "11c a VALIDATION failure (an unpermitted stake) is a 400 " +
            "with no error code and no database call - and does NOT " +
            "satisfy 11b's predicate",
            invalid.r.status === 400 &&
                invalid.calls.length === 0 &&
                !refusedAtDatabase(invalid.r, invalid.calls, CREATE),
            shown(invalid)
        );

        const success = {
            r: { status: 200, json: { success: true, match: { id: MATCH } } },
            calls: [{ operation: "query", caller: "MatchService.js",
                sql: "INSERT INTO matches ( mode, entry_fee )" }]
        };

        check(
            "11c2 a SUCCESSFUL write - 200 { success: true, match }, " +
            "even with the INSERT recorded - does NOT satisfy it",
            !refusedAtDatabase(success.r, success.calls, CREATE)
        );

        const oldAssertion = (r) => r.status !== 403 && r.status !== 401;

        check(
            "11c3 ...while the pre-CP534X.33 assertion passed the " +
            "validation failure and the success alike",
            oldAssertion(invalid.r) && oldAssertion(success.r)
        );

    } else {
        for (const label of [
            "11a own userId passes the ownership gate",
            "11b absent userId is not an impersonation",
            "11c a validation failure does not satisfy 11b",
            "11c2 a successful write does not satisfy 11b",
            "11c3 the old assertion passed both"
        ]) {
            skip(label, "no signing secret");
        }
    }

    check(
        "11d the routes got the in-process stand-in: the real " +
        "config/database.js was never evaluated",
        realDatabaseLoads().length === 0 &&
            redirectedDatabaseImports().length > 0,
        `realLoads=${realDatabaseLoads().length} ` +
            `importers=${redirectedDatabaseImports().length}`
    );
}

// Both servers, awaited. prodServer was never closed at all,
// which left a listening handle and fetch's keep-alive sockets
// alive across process.exit() - the same teardown race that
// aborted DevMoneyEndpointAuthTest on Windows.
await closeServers(devServer, prodServer);

process.env.NODE_ENV = "production";

console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped\n`);

process.exitCode = failed > 0 ? 1 : (skipped > 0 ? 2 : 0);
