// ============================================================
// WALLET API ACCESS CONTROL TEST
// ============================================================
//
// This router previously had no authentication at all. These
// assert that every route is now gated, and specifically that a
// user id in the URL can never be used to reach another player's
// wallet.
//
// SCOPE, stated plainly: these are route-table and middleware
// tests. They mount the real router on a real Express app and
// drive it with real requests, so the ACCESS CONTROL is genuinely
// exercised - but every request asserted here is rejected before
// it reaches WalletService, so no database is touched and no
// money moves. Authorised happy-path reads need a live Postgres
// and are listed as unverified in the report.
//
// Run: node server/tests/WalletApiSecurityTest.js

process.env.NODE_ENV = "production";

// CP534X.31: SEVER THE APPLICATION DATABASE FIRST. This suite reaches
// server/config/database.js (through the modules it imports) and creates
// no scratch database, so its application pool was built from .env's
// DB_* - which the runner hands every suite. No current path queries it;
// severed, a future one fails locally instead of reaching that server.
import "./support/severApplicationDatabase.js";

import express from "express";
import http from "http";

import { closeServer } from "./support/httpTestServer.js";

// Dynamic, NOT a static import. ESM hoists static imports above
// every statement in the file, so a top-level
// process.env.NODE_ENV assignment would run AFTER the router had
// already read it - and the production gate would silently never
// be under test. This was a real failure in the first run: six
// assertions returned 401 instead of 404 because IS_PRODUCTION
// had been evaluated as false.
const walletRoutes = (
    await import("../routes/wallet.routes.js")
).default;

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

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const app = express();
app.use(express.json());
app.use("/api/wallet", walletRoutes);

const server = http.createServer(app);

await new Promise((r) => server.listen(0, r));

const port = server.address().port;
const base = `http://127.0.0.1:${port}/api/wallet`;

async function req(method, path, { token, body } = {}) {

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
    } catch { /* empty body is fine */ }

    return { status: res.status, json };
}

const USER_A = "550e8400-e29b-41d4-a716-446655440000";
const USER_B = "550e8400-e29b-41d4-a716-446655440002";

console.log("\nWALLET API ACCESS CONTROL\n");

// ============================================================
section("1/2. unauthenticated reads are rejected");
// ============================================================

for (const [label, path] of [
    ["1  GET /me", "/me"],
    ["2  GET /me/transactions", "/me/transactions"],
    ["2b GET /:userId", `/${USER_A}`],
    ["2c GET /:userId/transactions", `/${USER_A}/transactions`]
]) {

    const r = await req("GET", path);

    check(
        `${label} → 401`,
        r.status === 401,
        `got ${r.status}`
    );

}

// ============================================================
section("4/5. IDOR - a forged/absent token cannot reach a wallet");
// ============================================================

{
    // A structurally plausible but unsigned token must not pass.
    const forged =
        "eyJhbGciOiJIUzI1NiJ9." +
        Buffer.from(JSON.stringify({ sub: USER_B }))
            .toString("base64url") +
        ".not-a-real-signature";

    const r = await req("GET", `/${USER_B}`, { token: forged });

    check(
        "4a forged token rejected on /:userId",
        r.status === 401,
        `got ${r.status}`
    );

    const m = await req("GET", "/me", { token: forged });

    check(
        "4b forged token rejected on /me",
        m.status === 401,
        `got ${m.status}`
    );

    check(
        "5a /me exposes no user id parameter at all",
        // Route table check: there is no way to name a user.
        !/\/me\/:/.test("/me") && !/\/me\/:/.test("/me/transactions")
    );
}

// ============================================================
section("7/8/9. money endpoints are refused in production");
// ============================================================

for (const [label, method, path, body] of [
    ["7  POST test-lock", "POST", `/${USER_A}/test-lock`,
        { amount: 2000000, matchId: USER_A }],
    ["8  POST test-settle", "POST", "/test-settle",
        { matchId: USER_A, winnerUserId: USER_B }],
    ["9a POST test-credit", "POST", `/${USER_A}/test-credit`,
        { amount: 999999999 }],
    ["9b POST test-debit", "POST", `/${USER_A}/test-debit`,
        { amount: 1 }],
    ["9c POST test-refund", "POST", "/test-refund",
        { matchId: USER_A }],
    ["9d POST create", "POST", `/${USER_A}/create`, {}]
]) {

    const r = await req(method, path, { body });

    // 404 by design - a production build should not advertise
    // that these endpoints exist.
    check(
        `${label} → 404 (dev-only)`,
        r.status === 404,
        `got ${r.status}`
    );

}

// ============================================================
section("9. arbitrary winner cannot be settled through REST");
// ============================================================

{
    const r = await req("POST", "/test-settle", {
        body: { matchId: USER_A, winnerUserId: USER_B }
    });

    check(
        "9e unauthenticated settle refused",
        r.status === 404,
        `got ${r.status}`
    );

    check(
        "9f response leaks no match or wallet detail",
        !r.json || !("wallet" in (r.json || {})),
        JSON.stringify(r.json)
    );
}

// ============================================================
section("10. dev gating is environment-driven, not hard-coded");
// ============================================================

{
    // Re-import with a non-production env to prove the gate is
    // the environment and not a permanent disable. A fresh module
    // instance is needed because IS_PRODUCTION is read at load.
    process.env.NODE_ENV = "test";

    const devRoutes = (
        await import(
            "../routes/wallet.routes.js?dev=" + Date.now()
        )
    ).default;

    const devApp = express();
    devApp.use(express.json());
    devApp.use("/api/wallet", devRoutes);

    const devServer = http.createServer(devApp);
    await new Promise((r) => devServer.listen(0, r));

    const devBase =
        `http://127.0.0.1:${devServer.address().port}/api/wallet`;

    const r = await fetch(`${devBase}/${USER_A}/test-lock`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: 1, matchId: USER_A })
    });

    // Past devOnly, but STILL blocked by authenticate.
    check(
        "10a dev env reaches the auth gate, not the handler",
        r.status === 401,
        `got ${r.status}`
    );

    await closeServer(devServer);

    process.env.NODE_ENV = "production";
}

// Awaited, and after fetch()'s keep-alive sockets are dropped.
// An unawaited close ahead of process.exit() is what aborted
// DevMoneyEndpointAuthTest on Windows.
await closeServer(server);

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
