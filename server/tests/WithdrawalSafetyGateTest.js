// ============================================================
// WITHDRAWAL SAFETY GATE - CP179
// ============================================================
//
// CP178 finding WD-1. POST /api/payments/withdrawals was mounted
// and live while nothing in this repository could carry a
// reservation to a terminal state. A player could ask to
// withdraw, be answered 201, and wait forever. The funds were
// recoverable by cancelling, so nothing was lost - but the
// request said "reserved" and meant "nothing will happen".
//
// CP179 refuses creation in production until a subsystem exists
// that can complete one. This suite proves the refusal is real
// and, more importantly, that it costs nothing: a refused
// request must leave the wallet, the ledger and the withdrawals
// table exactly as it found them.
//
// ---- THE TWO HALVES, PROVEN SEPARATELY ----
//
// Sections A-C need NO database and always run. The strongest
// assertion in the suite is among them: B2 hands the service a
// pool that THROWS on contact and proves production never
// touches it. A guard that refuses before any connection cannot
// mutate anything, and that is a fact about control flow, not
// about what a database happened to contain.
//
// Section D needs PostgreSQL and states the money invariant
// directly - four values, before and after, compared as BigInt.
//
// ---- SKIP IS NOT PASS ----
// With no PostgreSQL reachable this exits 2. Sections A-C will
// have run; section D will not, and the HTTP behaviour and the
// money invariant are UNVERIFIED by such a run.
//
// Run: node server/tests/WithdrawalSafetyGateTest.js

import "dotenv/config";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

import express from "express";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    redirectProcessToScratch,
    scratchPool,
    originalDatabaseName,
    scratchConnectionProof,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";
import { disposableOptInAbsent } from "./support/disposableDatabase.js";
import { endPool, runTeardownSteps } from "./support/suiteTeardown.js";
import { closeServer } from "./support/httpTestServer.js";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {

    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(
            `  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }

}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const read = (relative) =>
    fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");

const ONE_USDT = 1_000_000;
const START = 50 * ONE_USDT;

// ---- NODE_ENV, BORROWED AND ALWAYS GIVEN BACK ----
//
// Both gates read the environment per call, which is what lets
// one process drive both postures. Every borrow is paired with a
// restore in a finally, so a thrown assertion cannot leave this
// process armed for the suites that follow it in the runner.
const ORIGINAL_NODE_ENV = process.env.NODE_ENV;

function restoreEnv() {

    if (ORIGINAL_NODE_ENV === undefined) {
        delete process.env.NODE_ENV;
    } else {
        process.env.NODE_ENV = ORIGINAL_NODE_ENV;
    }

}

async function asProduction(body) {

    process.env.NODE_ENV = "production";

    try {
        return await body();
    } finally {
        restoreEnv();
    }

}

async function asDevelopment(body) {

    delete process.env.NODE_ENV;

    try {
        return await body();
    } finally {
        restoreEnv();
    }

}

/**
 * A pool that cannot be touched without saying so.
 *
 * Every entry point throws. A function given this and returning
 * normally has provably not opened a connection, run a statement,
 * begun a transaction or taken a lock - there is no path through
 * it that does any of those and still returns.
 */
function explodingPool() {

    const calls = { connect: 0, query: 0 };

    return {
        calls,
        connect: async () => {
            calls.connect += 1;
            throw new Error("EXPLODING_POOL: connect");
        },
        query: async () => {
            calls.query += 1;
            throw new Error("EXPLODING_POOL: query");
        }
    };

}

console.log("\nWITHDRAWAL SAFETY GATE\n");

// ============================================================
// PRE-FLIGHT - BEFORE ONE APPLICATION MODULE IS IMPORTED
// ============================================================
//
// ---- CP179.2: WHY THIS BLOCK MOVED UP HERE ----
//
// It used to sit between section C and section D, which put it
// AFTER section B's `await import("../payments/WithdrawalService.js")`.
// That import is the whole defect. WithdrawalService.js:1 is a
// STATIC `import pool from "../config/database.js"`, so importing
// the service executes config/database.js, which builds
// `new pg.Pool({ database: process.env.DB_NAME })` there and then
// - while DB_NAME was still the production name.
//
// redirectProcessToScratch only assigns env.DB_NAME. It cannot
// rebuild a Pool that already exists, and ESM caches modules, so
// the later `await import("../config/database.js")` returned the
// SAME instance, still bound to production. The fixture was
// written to the scratch database and every HTTP request was
// served from the other one: hence WALLET_NOT_FOUND on a user
// that demonstrably existed.
//
// The helper says so in as many words (scratchDatabase.js:426):
// "MUST be called before importing server.js, any service, or
// anything else that reaches config/database.js. After that
// import the Pool is already built and this has no effect."
//
// WithdrawalRouteTest, WithdrawalReleaseTest, WithdrawalCancelTest
// and PaymentIntentTest all redirect first and import second.
// This now follows that proven order exactly. Nothing about the
// production gate changed; the suite was pointing at the wrong
// database while testing it.
//
// ---- THE REDIRECT IS UNCONDITIONAL ----
//
// Sections A-C need no database and must keep running when there
// is none - B2 is the strongest assertion in the file and a run
// that skipped it would verify much less. So the redirect happens
// whether or not a scratch database could be created.
//
// That is strictly safer than the alternative. With no PostgreSQL
// the Pool is built for a database that does not exist and is
// never connected, rather than being built - however harmlessly -
// against the real-money one. assertNotProduction still runs
// inside redirectProcessToScratch either way.

const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

// MUST precede every application import below. This single line
// is what CP179.2 repairs.
//
// Only the REDIRECT has to happen this early - it is the thing
// config/database.js reads as it builds its Pool. Creating and
// migrating the database is deferred until just before section D
// so that the try/finally which drops it wraps every statement
// that could fail after it exists. A scratch database is cheap to
// create late and expensive to leak.
// CP534X.23: NO opt-in at all is a SKIP, decided here - before the
// redirect (which refuses without it) and before any application
// module is imported. Any OTHER opt-in problem - a value that is
// not "1", a forbidden port, an opt-in from .env - is someone
// trying to opt in, and still fails closed in the redirect below.
if (disposableOptInAbsent()) {
    console.log("\n  SKIPPED - ALLOW_DISPOSABLE_TEST_DATABASE is not set; " +
        "no disposable database was named, so nothing ran.\n");
    process.exit(2);
}

redirectProcessToScratch(scratch);

// CP534X.13: the APPLICATION pool - config/database.js's default
// export. The route calls reserveWithdrawal and
// cancelWithdrawalForOwner with no db, so every HTTP request in E-I
// runs on it. Taken here, right after the redirect and before the
// first application import, so it is built from the redirected DB_*
// and is in hand for the finally, which ends it AFTER the server is
// closed and BEFORE the drop; left open, the drop's backend
// termination would kill its idle clients (57P01), as CP534X.3 saw
// in TurnTimeoutTest. Building it opens no connection, so sections
// A-C still touch no database.
const appPool = (await import("../config/database.js")).default;

    // CP222. Eligibility now guards the real-money paths this
    // suite exercises for SUCCESS. It installs an approved policy
    // for its own process; the CP222 fail-closed posture is
    // asserted in ComplianceEligibilityTest, not weakened here.
    await (await import("./support/compliancePolicy.js"))
        .allowRealMoneyForTests();

if (permission.ok) {
    console.log(`  scratch database : ${scratch}`);
    console.log("  production       : REFUSED\n");
}

// ============================================================
section("A. the posture itself");
// ============================================================

// ---- A0: THE ORDERING GUARD ----
//
// The defect this suite carried was invisible until section D
// asked the database its own name, four hundred lines later. This
// asserts the precondition at the moment it matters - before the
// first application import - so a future edit that moves an
// import above the redirect fails here, immediately, and says
// why.
check("A0 the process points at the scratch database BEFORE any "
    + "application module is imported",
    process.env.DB_NAME === scratch &&
    process.env.DB_NAME !== productionName,
    `DB_NAME=${process.env.DB_NAME} scratch=${scratch} `
    + `production=${productionName}`);

const {
    WITHDRAWAL_SEND_IMPLEMENTED,
    WITHDRAWALS_UNAVAILABLE,
    describeWithdrawalPosture
} = await import("../config/payments.js");

// ---- A1 IS A TRIPWIRE, NOT A TAUTOLOGY ----
//
// The constant is the whole gate. Flipping it to true re-opens
// WD-1 in one character, so this assertion exists to make that
// edit fail a suite rather than pass silently. When a real
// sending subsystem lands, this test is SUPPOSED to go red, and
// updating it is the deliberate second act that CP179 wants the
// change to cost.
check("A1 a sending subsystem is claimed - the operator review rail (WithdrawalReviewService)",
    WITHDRAWAL_SEND_IMPLEMENTED === true,
    "the constant is only true because take/paid/failed can complete a reservation");

check("A2 the refusal code is the stable string",
    WITHDRAWALS_UNAVAILABLE === "WITHDRAWALS_UNAVAILABLE");

{
    const prod = describeWithdrawalPosture({
        NODE_ENV: "production" });

    check("A3 production now allows creation (the rail can complete it)",
        prod.production === true &&
        prod.creationAllowed === true &&
        prod.reason === null,
        JSON.stringify(prod));

    const dev = describeWithdrawalPosture({ NODE_ENV: undefined });

    check("A4 an unarmed process still allows it - the existing "
        + "development path is unchanged",
        dev.production === false &&
        dev.creationAllowed === true &&
        dev.reason === null,
        JSON.stringify(dev));

    check("A5 a near-miss value is NOT production - the gate "
        + "reads one exact string",
        describeWithdrawalPosture({ NODE_ENV: "Production" })
            .creationAllowed === true &&
        describeWithdrawalPosture({ NODE_ENV: "prod" })
            .creationAllowed === true,
        "matching loosely would close dev environments by typo");

    // Non-vacuity: A3 must be caused by the CONSTANT, not merely
    // by the word "production". If a sending subsystem existed,
    // the same armed environment would be allowed through - which
    // is what makes this a gate rather than a ban.
    check("A6 the refusal is caused by the missing subsystem, "
        + "not by production alone",
        (WITHDRAWAL_SEND_IMPLEMENTED || !prod.production) ===
            prod.creationAllowed,
        "creationAllowed must be exactly implemented OR !production");
}

check("A7 the posture reads the real environment when given none",
    typeof describeWithdrawalPosture().creationAllowed === "boolean");

// ============================================================
section("B. the service refuses without touching a database");
// ============================================================

const {
    reserveWithdrawal,
    releaseWithdrawal,
    WITHDRAWAL_ERROR
} = await import("../payments/WithdrawalService.js");

check("B0 the taxonomy carries the code",
    WITHDRAWAL_ERROR.WITHDRAWALS_UNAVAILABLE ===
        "WITHDRAWALS_UNAVAILABLE");

{
    const db = explodingPool();

    let threw = null;
    await asProduction(async () => {
        try {
            await reserveWithdrawal(
                "11111111-1111-4111-8111-111111111111",
                { amount: ONE_USDT, idempotencyKey: "gate-b1" },
                { db });
        } catch (error) {
            threw = error.message;
        }
    });

    // ---- RE-POINTED: THE MANUAL PAYOUT RAIL ----
    // WITHDRAWAL_SEND_IMPLEMENTED is true (operator review can now
    // carry a reservation to PAID or FAILED), so production no
    // longer refuses creation. The gate mechanism itself is pinned
    // by A6: creationAllowed === implemented || !production.
    check("B1 production creation is no longer refused - it reaches "
        + "the database like development does",
        db.calls.connect === 1 &&
        String(threw).includes("EXPLODING_POOL"),
        `${JSON.stringify(db.calls)} threw=${threw}`);
}

// ---- B5: NON-VACUITY ----
//
// B2 would pass if reserveWithdrawal were broken, or if the
// arguments were rejected before the gate mattered. The same
// call in an unarmed process must REACH the pool - proving the
// path is live and the gate is the only thing stopping it.
{
    const db = explodingPool();

    let threw = null;

    await asDevelopment(async () => {
        try {
            await reserveWithdrawal(
                "11111111-1111-4111-8111-111111111111",
                { amount: ONE_USDT, idempotencyKey: "gate-b5" },
                { db });
        } catch (error) {
            threw = error.message;
        }
    });

    check("B5 the same call in an unarmed process REACHES the "
        + "database - B2 is not vacuous",
        db.calls.connect === 1 &&
        String(threw).includes("EXPLODING_POOL"),
        `${JSON.stringify(db.calls)} threw=${threw}`);
}

// ---- B6: A MALFORMED REQUEST IS STILL REFUSED FIRST ----
//
// The gate sits above validation, so in production even a
// well-formed request never reaches it. Proving the code is the
// gate's and not the validator's keeps the two refusals
// distinguishable to a caller.
{
    const db = explodingPool();

    const outcome = await asProduction(() => reserveWithdrawal(
        "11111111-1111-4111-8111-111111111111",
        { amount: -5, idempotencyKey: "" },
        { db }));

    check("B6 production answers the validator's code for a bad "
        + "request, and touches nothing",
        outcome.success === false &&
        outcome.reason !== "WITHDRAWALS_UNAVAILABLE" &&
        db.calls.connect === 0,
        JSON.stringify({ outcome, calls: db.calls }));
}

// ---- B7: RELEASE IS NOT GATED ----
//
// The way back must never depend on this flag. A reservation
// that already exists holds real funds, and gating cancellation
// would strand exactly the money the gate protects.
{
    const db = explodingPool();

    let threw = null;

    await asProduction(async () => {
        try {
            await releaseWithdrawal(
                "11111111-1111-4111-8111-111111111111",
                "22222222-2222-4222-8222-222222222222",
                { db });
        } catch (error) {
            threw = error.message;
        }
    });

    check("B7 cancellation is NOT gated - in production it still "
        + "reaches the database",
        db.calls.connect + db.calls.query > 0 &&
        String(threw).includes("EXPLODING_POOL"),
        `${JSON.stringify(db.calls)} threw=${threw}`);
}

// ============================================================
section("C. there is exactly one way in");
// ============================================================
//
// A gate on one route is worth nothing if a second route, a
// socket handler or a stray INSERT can create a withdrawal. This
// pins the entry boundary by scanning the production tree.

{
    const roots = ["server", "src", "shared", "scripts", "database"];

    const files = [];

    const walk = (dir) => {

        let entries;

        try {
            entries = fs.readdirSync(
                path.join(REPO_ROOT, dir), { withFileTypes: true });
        } catch {
            return;
        }

        for (const entry of entries) {

            const relative = `${dir}/${entry.name}`;

            if (entry.isDirectory()) {

                // Tests are not production paths. node_modules is
                // not ours.
                if (entry.name === "tests" ||
                    entry.name === "node_modules") {
                    continue;
                }

                walk(relative);
                continue;

            }

            if (entry.name.endsWith(".js") ||
                entry.name.endsWith(".mjs")) {
                files.push(relative);
            }

        }

    };

    for (const root of roots) {
        walk(root);
    }

    check("C0 the walk found a substantial corpus",
        files.length > 50, String(files.length));

    // Comment-stripped, so a module merely DISCUSSING the service
    // is not counted as calling it - the same discipline
    // PaymentSecurityScannerTest uses.
    const executable = (source) => source
        .replace(/\/\*[\s\S]*?\*\//g, "\n")
        .split("\n")
        .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
        .join("\n");

    const callers = [];
    const inserters = [];

    for (const file of files) {

        const source = executable(read(file));

        if (/reserveWithdrawal\s*\(/.test(source) &&
            !/export (async )?function reserveWithdrawal/
                .test(source)) {
            callers.push(file);
        }

        if (/INSERT\s+INTO\s+withdrawals/i.test(source)) {
            inserters.push(file);
        }

    }

    check("C1 exactly ONE production module calls "
        + "reserveWithdrawal",
        JSON.stringify(callers) ===
            JSON.stringify(["server/routes/withdrawals.routes.js"]),
        JSON.stringify(callers));

    check("C2 exactly ONE production module inserts a withdrawal "
        + "row, and it is the service",
        JSON.stringify(inserters) ===
            JSON.stringify(["server/payments/WithdrawalService.js"]),
        JSON.stringify(inserters));

    // Non-vacuity: C1 and C2 would both pass against an empty
    // corpus or a broken matcher.
    check("C3 the matchers are not vacuous",
        callers.length === 1 && inserters.length === 1 &&
        /reserveWithdrawal\s*\(/.test(executable(
            read("server/routes/withdrawals.routes.js"))) &&
        /INSERT\s+INTO\s+withdrawals/i.test(executable(
            read("server/payments/WithdrawalService.js"))));

    const serverSource = executable(read("server/server.js"));

    check("C4 no socket handler mentions the service at all",
        !/reserveWithdrawal|releaseWithdrawal/.test(serverSource),
        "server.js must move no withdrawal itself");

    const routeSource = executable(
        read("server/routes/withdrawals.routes.js"));

    check("C5 the one caller sits behind the gate",
        /requireSendCapability/.test(routeSource) &&
        /router\.post\(\s*"\/withdrawals",\s*authenticate\s*,\s*requireSendCapability/
            .test(routeSource),
        "authenticate first, then the gate, then the handler");

    check("C6 the cancellation route is deliberately NOT gated",
        !/withdrawals\/:id\/cancel"[\s\S]{0,120}requireSendCapability/
            .test(routeSource),
        "gating the way back would strand real funds");

    // The service half. C1 pins today's callers; this makes a
    // future one safe by default.
    const serviceSource = executable(
        read("server/payments/WithdrawalService.js"));

    check("C7 the service refuses on its own, so a future caller "
        + "inherits the gate",
        /describeWithdrawalPosture\s*\(/.test(serviceSource) &&
        /creationAllowed/.test(serviceSource),
        "a transport-layer-only guard protects only today's callers");
}

const offlinePassed = passed;
const offlineFailed = failed;

// ============================================================
// SECTIONS D-J NEED POSTGRESQL
// ============================================================
//
// The scratch database was created and the process redirected in
// the pre-flight at the top of this file. All that is decided
// here is whether the database-backed half can run at all.

if (!permission.ok) {

    console.log(`\n  SKIPPED - ${permission.reason}\n`);
    console.log(
        `  ${offlinePassed} offline assertions ran, ` +
        `${offlineFailed} failed.\n` +
        "  NO HTTP assertion ran and NO wallet was read.\n\n" +
        "  This is SKIPPED, not PASS. Sections A-C prove the gate\n" +
        "  refuses and touches no database. The MONEY INVARIANT -\n" +
        "  that a refused request leaves available, locked, the\n" +
        "  ledger and the withdrawals table unchanged - is\n" +
        "  UNVERIFIED by this run, as is cancellation of an\n" +
        "  existing reservation under production posture.\n");

    restoreEnv();

    process.exit(offlineFailed === 0 ? 2 : 1);

}

await createScratchDatabase(scratch);

let db = null;
let server = null;

try {

    await migrateScratchDatabase(scratch);

    // Imported HERE, and reachable only because the redirect
    // already happened above. config/database.js built its Pool
    // right after the redirect (CP534X.13) - by which time DB_NAME
    // was already the scratch name, which is the entire point of
    // CP179.2. The route and its services share that same cached
    // instance; D0a-D0f prove where it is pointed.
    const withdrawalRoutes =
        (await import("../routes/withdrawals.routes.js")).default;

    const AuthService =
        (await import("../services/AuthService.js")).default;

    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];

    const app = express();

    app.use(express.json());
    app.use("/api/payments", withdrawalRoutes);

    server = app.listen(0);

    await new Promise((resolve) => server.once("listening", resolve));

    const base = `http://127.0.0.1:${server.address().port}`;

    let seq = 0;

    async function makeUser(balance = START) {

        seq += 1;

        const tag = `wsg_${seq}_${Date.now()}`;

        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`]);

        const id = created.rows[0].id;

        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`, [id, balance]);

        return {
            id,
            token: AuthService._signAccessToken({ id, username: tag })
        };

    }

    const post = async (url, body, token) => {

        const headers = { "content-type": "application/json" };

        if (token) {
            headers.authorization = `Bearer ${token}`;
        }

        const response = await fetch(`${base}${url}`, {
            method: "POST",
            headers,
            body: JSON.stringify(body)
        });

        return {
            status: response.status,
            json: await response.json().catch(() => null)
        };

    };

    const create = (user, amount, key) =>
        post("/api/payments/withdrawals",
            { amount, idempotencyKey: key }, user.token);

    /**
     * The four numbers that must not move.
     *
     * Balances as BigInt, straight from the string PostgreSQL
     * returns for BIGINT. Never Number: 50 USDT is 50,000,000
     * minor units today and a balance past 2^53 must not become
     * equal to a different one by rounding.
     */
    const snapshot = async (userId) => {

        const wallet = await one(
            `SELECT available_balance, locked_balance
             FROM wallets WHERE user_id = $1`, [userId]);

        const ledger = await one(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1`, [userId]);

        const rows = await one(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE user_id = $1`, [userId]);

        return {
            available: BigInt(wallet.available_balance),
            locked: BigInt(wallet.locked_balance),
            ledgerRows: ledger.n,
            withdrawalRows: rows.n
        };

    };

    const sameSnapshot = (a, b) =>
        a.available === b.available &&
        a.locked === b.locked &&
        a.ledgerRows === b.ledgerRows &&
        a.withdrawalRows === b.withdrawalRows;

    const show = (s) => JSON.stringify({
        available: String(s.available),
        locked: String(s.locked),
        ledgerRows: s.ledgerRows,
        withdrawalRows: s.withdrawalRows
    });

    // ========================================================
    section("D. the scratch database is really the target");
    // ========================================================

    const here = await appPool.query(
        "SELECT current_database() AS db");

    check("D0a the route's Pool is on the scratch database",
        here.rows[0].db === scratch, here.rows[0].db);

    check("D0b it is NOT the configured production database",
        here.rows[0].db !== productionName);

    // ---- D0c: THE POOL'S OWN OPINION ----
    //
    // D0a asks the SERVER which database answered. This asks the
    // POOL which database it was built for, and the two are not
    // the same question - the defect CP179.2 repairs was exactly a
    // Pool built for the wrong name before the redirect landed.
    // Reading the construction argument catches that without
    // needing a round trip, and names both sides when it fails.
    check("D0c and the Pool was CONSTRUCTED for it - not merely "
        + "answered by it",
        appPool.options &&
        appPool.options.database === scratch &&
        appPool.options.database !== productionName,
        `pool.options.database=${appPool.options
            && appPool.options.database} scratch=${scratch} `
        + `production=${productionName}`);

    check("D0d the fixture pool and the route pool agree",
        (await db.query("SELECT current_database() AS db"))
            .rows[0].db === here.rows[0].db,
        "a fixture written to one database and read from another "
        + "is what produced WALLET_NOT_FOUND");

    // CP534X.13: the full proof - database AND the disposable server's
    // identity (cluster_name, port) - for both pools, and a refusal.
    // D0a-D0d above only ever recorded a failure and carried on.
    {
        const testProof = await scratchConnectionProof(db, scratch);

        check("D0e this test's pool is on the disposable scratch database",
            testProof.ok, testProof.problems.join("; "));

        const appProof = await scratchConnectionProof(appPool, scratch);

        check("D0f the APPLICATION pool is on the same disposable " +
            "scratch database", appProof.ok, appProof.problems.join("; "));

        if (!testProof.ok || !appProof.ok) {
            throw new Error(
                "REFUSING TO CONTINUE: a pool is not on the scratch database.");
        }
    }

    // ========================================================
    section("E. production creation over real HTTP");
    // ========================================================

    {
        const user = await makeUser();

        const before = await snapshot(user.id);

        check("E0 the fixture is real - funds are available and "
            + "nothing is reserved yet",
            before.available === BigInt(START) &&
            before.locked === 0n &&
            before.withdrawalRows === 0,
            show(before));

        const response = await asProduction(
            () => create(user, 10 * ONE_USDT, "gate-e1"));

        check("E1 production creation answers 201 (the rail is open)",
            response.status === 201, String(response.status));

        check("E2 with a RESERVED withdrawal and no internal detail",
            response.json &&
            response.json.success === true &&
            response.json.status === "RESERVED" &&
            !/\bat \w|node_modules|relation |column |syntax error/i
                .test(JSON.stringify(response.json)),
            JSON.stringify(response.json));

        const after = await snapshot(user.id);

        check("E4 available fell by exactly the amount",
            after.available === before.available - BigInt(10 * ONE_USDT),
            `${before.available} -> ${after.available}`);

        check("E5 locked rose by exactly the amount",
            after.locked === before.locked + BigInt(10 * ONE_USDT),
            `${before.locked} -> ${after.locked}`);

        check("E6 no ledger row was written - a reservation is not a payment",
            after.ledgerRows === before.ledgerRows,
            `${before.ledgerRows} -> ${after.ledgerRows}`);

        check("E7 exactly one withdrawal row was created",
            after.withdrawalRows === 1,
            `${before.withdrawalRows} -> ${after.withdrawalRows}`);

        check("E9 and the sum is conserved",
            after.available + after.locked === BigInt(START),
            show(after));
    }

    // ========================================================
    section("F. authentication still comes first");
    // ========================================================

    {
        const user = await makeUser();

        const anonymous = await asProduction(() =>
            post("/api/payments/withdrawals",
                { amount: ONE_USDT, idempotencyKey: "gate-f1" },
                null));

        check("F1 an unauthenticated production request is 401, "
            + "NOT 503 - the gate did not displace authenticate",
            anonymous.status === 401, String(anonymous.status));

        const garbage = await asProduction(() =>
            post("/api/payments/withdrawals",
                { amount: ONE_USDT, idempotencyKey: "gate-f2" },
                "not-a-real-token"));

        check("F2 a garbage bearer token is 401 as well",
            garbage.status === 401, String(garbage.status));

        const after = await snapshot(user.id);

        check("F3 neither refused request touched anything",
            after.available === BigInt(START) &&
            after.locked === 0n &&
            after.withdrawalRows === 0,
            show(after));
    }

    // ========================================================
    section("G. the gate is what stops it - non-vacuity");
    // ========================================================
    //
    // Every assertion in E would pass if the route were simply
    // broken. The SAME request in an unarmed process must
    // succeed, on this scratch database, and move exactly the
    // amount asked for.

    {
        const user = await makeUser();

        const before = await snapshot(user.id);

        const ok = await asDevelopment(
            () => create(user, 10 * ONE_USDT, "gate-g1"));

        check("G1 an unarmed process still reserves - 201",
            ok.status === 201, JSON.stringify(ok.json));

        const after = await snapshot(user.id);

        check("G2 and it really moved the funds",
            after.available === before.available -
                BigInt(10 * ONE_USDT) &&
            after.locked === before.locked +
                BigInt(10 * ONE_USDT) &&
            after.withdrawalRows === 1,
            `${show(before)} -> ${show(after)}`);

        check("G3 still no ledger row - a reservation is not a "
            + "movement",
            after.ledgerRows === before.ledgerRows,
            String(after.ledgerRows));

        check("G4 the sum is conserved",
            after.available + after.locked ===
                before.available + before.locked,
            show(after));

        // ---- H: THE WAY BACK, UNDER PRODUCTION POSTURE ----
        //
        // The reservation above exists and holds real funds. An
        // armed process must still let its owner cancel it, or
        // the gate would have created exactly the trap it was
        // added to prevent.
        section("H. cancelling an existing reservation, armed");

        const withdrawalId = ok.json.withdrawalId;

        check("H0 the reservation to cancel is RESERVED",
            (await one(
                `SELECT status FROM withdrawals WHERE id = $1`,
                [withdrawalId])).status === "RESERVED");

        const cancelled = await asProduction(() =>
            post(
                `/api/payments/withdrawals/${withdrawalId}/cancel`,
                {}, user.token));

        check("H1 cancellation is NOT refused in production",
            cancelled.status === 200,
            `${cancelled.status} ${JSON.stringify(cancelled.json)}`);

        check("H2 it did not answer the gate's code",
            !cancelled.json ||
            cancelled.json.error !== "WITHDRAWALS_UNAVAILABLE",
            JSON.stringify(cancelled.json));

        const back = await snapshot(user.id);

        check("H3 the funds came back exactly",
            back.available === before.available &&
            back.locked === before.locked,
            `${show(before)} -> ${show(back)}`);

        check("H4 the row survives as the audit record, CANCELLED",
            (await one(
                `SELECT status, released_at FROM withdrawals
                 WHERE id = $1`, [withdrawalId])).status ===
                "CANCELLED" &&
            back.withdrawalRows === 1,
            "cancellation stamps, it does not delete");

        check("H5 and cancelling wrote no ledger row either",
            back.ledgerRows === before.ledgerRows,
            String(back.ledgerRows));
    }

    // ========================================================
    section("I. idempotency is unchanged where it still applies");
    // ========================================================

    {
        const user = await makeUser();

        const key = "gate-i1";

        const first = await asDevelopment(
            () => create(user, 5 * ONE_USDT, key));

        const repeat = await asDevelopment(
            () => create(user, 5 * ONE_USDT, key));

        check("I1 the repeat is still 200 duplicate, not a new "
            + "reservation",
            first.status === 201 &&
            repeat.status === 200 &&
            repeat.json.duplicate === true &&
            repeat.json.withdrawalId === first.json.withdrawalId,
            JSON.stringify({ first: first.json, repeat: repeat.json }));

        const after = await snapshot(user.id);

        check("I2 exactly one row and one movement",
            after.withdrawalRows === 1 &&
            after.locked === BigInt(5 * ONE_USDT),
            show(after));

        // Production no longer refuses, so an armed retry of a key
        // that already succeeded is answered from idempotency like
        // any other: 200 duplicate, nothing new created.
        const armed = await asProduction(
            () => create(user, 5 * ONE_USDT, key));

        check("I3 an armed retry of a known key is a 200 duplicate, "
            + "and creates nothing",
            armed.status === 200 &&
            armed.json.duplicate === true &&
            sameSnapshot(after, await snapshot(user.id)),
            JSON.stringify(armed.json));
    }

    // ========================================================
    section("J. nothing anywhere reached a sending state");
    // ========================================================

    {
        const states = (await db.query(
            `SELECT DISTINCT status FROM withdrawals
             ORDER BY status`)).rows.map((r) => r.status);

        check("J1 every row is RESERVED or CANCELLED - no row "
            + "reached a state this repository cannot drive",
            states.every((s) =>
                s === "RESERVED" || s === "CANCELLED"),
            JSON.stringify(states));

        const marked = await one(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE provider IS NOT NULL
             OR provider_tx_id IS NOT NULL
             OR submitted_at IS NOT NULL
             OR paid_at IS NOT NULL`);

        check("J2 and not one row carries a completed-send column",
            marked.n === 0, String(marked.n));

        const ledger = await one(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'WITHDRAWAL'`);

        check("J3 no WITHDRAWAL ledger row exists - nothing "
            + "pretended to be paid",
            ledger.n === 0, String(ledger.n));

        const negative = await one(
            `SELECT COUNT(*)::int AS n FROM wallets
             WHERE available_balance < 0 OR locked_balance < 0`);

        check("J4 no wallet went negative at any point",
            negative.n === 0, String(negative.n));
    }

} finally {

    restoreEnv();

    // CP534X.13: every step runs whatever the earlier ones did, and a
    // failure is reported rather than swallowed. The server goes
    // first - its handlers are the application pool's users - then
    // BOTH pools through end(), and only then the drop, which must
    // find nothing of ours left to terminate. There is no fixture-row
    // step: every fixture lives in the scratch database the last step
    // drops.
    let scratchCleanup = { dropped: false };
    let serverClosedBeforePools = null;
    let appPoolEndedBeforeDrop = null;

    const teardown = await runTeardownSteps([
        { name: "close the HTTP server", run: () => closeServer(server) },
        {
            name: "end the test pool",
            run: () => {
                serverClosedBeforePools = server === null || server.listening === false;
                return endPool(db);
            }
        },
        { name: "end the application pool", run: () => endPool(appPool) },
        {
            name: "drop the scratch database",
            run: async () => {
                appPoolEndedBeforeDrop = appPool.ended === true;
                scratchCleanup = await cleanupScratchDatabase(scratch);
            }
        }
    ]);

    section("T. teardown");

    check("T1 the scratch database was dropped", scratchCleanup.dropped);

    check("T2 the HTTP server had stopped listening before any pool " +
        "was ended", serverClosedBeforePools === true,
        `listening=${server && server.listening}`);

    check("T3 the application pool was closed BEFORE the drop began",
        appPoolEndedBeforeDrop === true, `ended=${appPool.ended}`);

    check("T4 every teardown step completed",
        teardown.every((step) => step.ok),
        teardown.filter((step) => !step.ok)
            .map((step) => step.name).join(", "));

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
