// ============================================================
// PASSWORD HASH GATE (Step 304, 2026-12-22)
// ============================================================
//
// Bounded bcrypt concurrency: cap + bounded FIFO queue +
// wait timeout, then an honest 503 shed. Pure except for one
// real cost-12 hash/compare roundtrip through the production
// gate and the shared-gate shed checks against Google /
// Facebook / reset with fake databases. No real database, no
// network.
//
// Run: node server/tests/PasswordHashGateTest.js

// CP534X.31: SEVER THE APPLICATION DATABASE FIRST. This suite reaches
// server/config/database.js (through the auth services it dynamically
// imports) and creates no scratch database, so its application pool was
// built from .env's DB_* - which the runner hands every suite. No
// current path queries it; severed, a future one fails locally instead
// of reaching that server.
import "./support/severApplicationDatabase.js";

import { readFileSync } from "node:fs";

// Dummy secrets BEFORE importing anything that pulls in
// config/auth.js (it fails fast without them). Values are
// test-only and never leave this process.
process.env.ACCESS_TOKEN_SECRET =
    process.env.ACCESS_TOKEN_SECRET || "gate-test-access-dummy";
process.env.REFRESH_TOKEN_SECRET =
    process.env.REFRESH_TOKEN_SECRET || "gate-test-refresh-dummy";

const {
    createPasswordHashGate,
    passwordHashGate,
    PasswordHashBusyError,
    isPasswordHashBusy,
    passwordHashBusyResponse,
    PASSWORD_HASH_MAX_CONCURRENT,
    PASSWORD_HASH_MAX_QUEUE,
    PASSWORD_HASH_WAIT_TIMEOUT_MS,
    PASSWORD_HASH_BUSY_CODE
} = await import("../services/PasswordHashGate.js");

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

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const tick = () => new Promise((resolve) => setImmediate(resolve));

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function fakeRes() {
    return {
        statusCode: 200, headers: {}, body: null,
        setHeader(k, v) { this.headers[k] = v; },
        set(k, v) { this.headers[k] = v; },
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; }
    };
}

console.log("\nPASSWORD HASH GATE\n");

// ------------------------------------------------------------
// Sizing pins (Step304 decision: cap = default
// UV_THREADPOOL_SIZE, queue admits LoadTest's 50-login wave,
// wait cap sheds instead of holding forever)
// ------------------------------------------------------------

check("1 cap is 4, the default UV_THREADPOOL_SIZE",
    PASSWORD_HASH_MAX_CONCURRENT === 4);
check("2 queue is 64, so 4 running + 46 queued admits the 50-login wave",
    PASSWORD_HASH_MAX_QUEUE === 64 &&
    PASSWORD_HASH_MAX_CONCURRENT + PASSWORD_HASH_MAX_QUEUE >= 50);
check("3 wait timeout is 25 s, inside LoadTest's 30 s per-op timeout",
    PASSWORD_HASH_WAIT_TIMEOUT_MS === 25_000 &&
    PASSWORD_HASH_WAIT_TIMEOUT_MS < 30_000);
check("4 production gate carries the pinned sizing",
    passwordHashGate.stats().maxConcurrent === 4 &&
    passwordHashGate.stats().maxQueue === 64 &&
    passwordHashGate.stats().waitTimeoutMs === 25_000);

// ------------------------------------------------------------
// (a) Concurrency never exceeds the cap under flood; FIFO;
//     queue-full sheds immediately
// ------------------------------------------------------------

{
    let active = 0;
    let peak = 0;
    const started = [];
    const gates = [];
    const gate = createPasswordHashGate({
        maxConcurrent: 2,
        maxQueue: 3,
        waitTimeoutMs: 5_000,
        compareImpl: async (text) => {
            active += 1;
            peak = Math.max(peak, active);
            started.push(text);
            const hold = deferred();
            gates.push(hold);
            await hold.promise;
            active -= 1;
            return true;
        }
    });

    const attempts = [];
    for (let i = 0; i < 10; i += 1) {
        attempts.push(gate.compare(`user${i}`, "digest")
            .then(() => "ok", (error) => error));
    }
    await tick();

    check("5 flood: exactly cap-many operations start at once",
        started.length === 2 && gate.stats().running === 2,
        JSON.stringify(started));
    check("6 flood: exactly queue-many wait, the rest shed at once",
        gate.stats().queued === 3 && gate.stats().shed === 5,
        JSON.stringify(gate.stats()));

    const shedResults = await Promise.all(attempts.slice(5));
    check("7 queue-full shed is PasswordHashBusyError / SERVER_BUSY",
        shedResults.every((r) =>
            r instanceof PasswordHashBusyError &&
            r.code === PASSWORD_HASH_BUSY_CODE &&
            isPasswordHashBusy(r)));
    check("8 shed carries a sane Retry-After estimate",
        shedResults.every((r) =>
            Number.isInteger(r.retryAfterSeconds) &&
            r.retryAfterSeconds >= 1 && r.retryAfterSeconds <= 30));

    // Drain one at a time; each release must admit the
    // longest waiter and never exceed the cap.
    for (let i = 0; i < 5; i += 1) {
        gates[i].resolve();
        await tick();
        await tick();
    }
    const settled = await Promise.all(attempts.slice(0, 5));
    check("9 queued operations all complete once admitted",
        settled.every((r) => r === "ok"));
    check("10 concurrency never exceeded the cap",
        peak === 2 && gate.stats().peakRunning === 2);
    check("11 admission is FIFO",
        JSON.stringify(started) ===
        JSON.stringify(["user0", "user1", "user2", "user3", "user4"]),
        JSON.stringify(started));
    check("12 gate drains to empty, counters agree",
        gate.stats().running === 0 && gate.stats().queued === 0 &&
        gate.stats().completed === 5 && gate.stats().shed === 5);
}

// ------------------------------------------------------------
// Wait timeout: a waiter whose turn cannot come sheds
// instead of holding its request forever
// ------------------------------------------------------------

{
    const hold = deferred();
    const gate = createPasswordHashGate({
        maxConcurrent: 1,
        maxQueue: 2,
        waitTimeoutMs: 60,
        hashImpl: async () => {
            await hold.promise;
            return "digest";
        }
    });

    const first = gate.hash("pw", 12);
    const waiterA = gate.hash("pw", 12).then(() => "ok", (e) => e);
    const waiterB = gate.hash("pw", 12).then(() => "ok", (e) => e);

    const [a, b] = await Promise.all([waiterA, waiterB]);
    check("13 waiters shed on wait timeout with SERVER_BUSY",
        isPasswordHashBusy(a) && isPasswordHashBusy(b) &&
        gate.stats().shed === 2 && gate.stats().queued === 0);

    hold.resolve();
    check("14 the running operation still completes after waiters shed",
        (await first) === "digest" && gate.stats().running === 0);
}

// ------------------------------------------------------------
// A failing operation propagates and frees its slot
// ------------------------------------------------------------

{
    let calls = 0;
    const gate = createPasswordHashGate({
        maxConcurrent: 1,
        maxQueue: 1,
        waitTimeoutMs: 5_000,
        compareImpl: async () => {
            calls += 1;
            if (calls === 1) {
                throw new Error("bcrypt exploded");
            }
            return true;
        }
    });

    const bad = gate.compare("pw", "digest").then(() => "ok", (e) => e);
    const good = gate.compare("pw", "digest");
    check("15 a non-busy failure propagates unchanged, not as a shed",
        (await bad).message === "bcrypt exploded");
    check("16 the freed slot admits the waiter",
        (await good) === true && gate.stats().shed === 0);
}

// ------------------------------------------------------------
// (b) Shed response shape + Retry-After, one shape for all
// ------------------------------------------------------------

{
    const busy = passwordHashBusyResponse(new PasswordHashBusyError(7));
    check("17 shed answers 503 with Retry-After",
        busy.status === 503 && busy.retryAfterSeconds === 7);
    check("18 shed body is the one fixed shape, no account detail",
        JSON.stringify(busy.body) === JSON.stringify({
            success: false,
            error: { code: "SERVER_BUSY" },
            message: "The server is busy. Please try again in a few seconds."
        }));
    const fallback = passwordHashBusyResponse(new Error("other"));
    check("19 a non-busy error still maps to a safe 503 shape",
        fallback.status === 503 && fallback.retryAfterSeconds === 1);
}

// ------------------------------------------------------------
// (d) Normal operation under the cap is unchanged: real
//     cost-12 hash/compare through the production gate
// ------------------------------------------------------------

{
    const digest = await passwordHashGate.hash("correct horse 1!", 12);
    check("20 real hash through the gate is a cost-12 $2b$ digest",
        /^\$2b\$12\$/.test(digest) && digest.length === 60);
    check("21 real compare accepts the right password",
        (await passwordHashGate.compare("correct horse 1!", digest)) === true);
    check("22 real compare refuses the wrong password",
        (await passwordHashGate.compare("wrong horse 1!", digest)) === false);
    check("23 unknown-user dummy hash still compares false, full cost",
        (await passwordHashGate.compare("whatever 1!",
            "$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinva")) === false);
}

// ------------------------------------------------------------
// HTTP layer: login/register shed mapping, and (c) no
// account-existence leak — identical shed for a real name
// and a name that does not exist; non-busy answers unchanged
// ------------------------------------------------------------

{
    const { default: AuthService, authRefusal } =
        await import("../services/AuthService.js");
    const { default: AuthController } =
        await import("../controllers/AuthController.js");

    const realLogin = AuthService.login;
    const realRegister = AuthService.register;
    try {
        AuthService.login = async () => {
            throw new PasswordHashBusyError(9);
        };
        const reqFor = (identifier) => ({
            body: { identifier, password: "whatever 1!" },
            get: () => null,
            ip: "127.0.0.1"
        });
        const resReal = fakeRes();
        await AuthController.login(reqFor("real_user"), resReal);
        const resGhost = fakeRes();
        await AuthController.login(reqFor("no_such_user"), resGhost);

        check("24 shed login answers 503 + Retry-After, not 401",
            resReal.statusCode === 503 &&
            resReal.headers["Retry-After"] === "9" &&
            resReal.body.error.code === "SERVER_BUSY");
        check("25 shed login is byte-identical for real and unknown names",
            resGhost.statusCode === resReal.statusCode &&
            JSON.stringify(resGhost.body) === JSON.stringify(resReal.body) &&
            resGhost.headers["Retry-After"] ===
                resReal.headers["Retry-After"]);

        AuthService.login = async () => {
            // Step497: the real service tags credential refusals.
            throw authRefusal("Invalid credentials.",
                "INVALID_CREDENTIALS", 401);
        };
        const resWrong = fakeRes();
        await AuthController.login(reqFor("real_user"), resWrong);
        check("26 under the cap, wrong credentials still answer 401 as before",
            resWrong.statusCode === 401 &&
            JSON.stringify(resWrong.body) === JSON.stringify({
                success: false, code: "INVALID_CREDENTIALS",
                message: "Invalid credentials."
            }) &&
            resWrong.headers["Retry-After"] === undefined);

        AuthService.register = async () => {
            throw new PasswordHashBusyError(3);
        };
        const resReg = fakeRes();
        await AuthController.register(
            { body: {}, get: () => null, ip: "127.0.0.1" }, resReg);
        check("27 shed register answers the same 503 shape",
            resReg.statusCode === 503 &&
            resReg.headers["Retry-After"] === "3" &&
            resReg.body.error.code === "SERVER_BUSY");

        AuthService.register = async () => {
            throw new Error("Password must be at least 8 characters.");
        };
        const resRegBad = fakeRes();
        await AuthController.register(
            { body: {}, get: () => null, ip: "127.0.0.1" }, resRegBad);
        check("28 under the cap, register validation still answers 400",
            resRegBad.statusCode === 400 &&
            resRegBad.body.message ===
                "Password must be at least 8 characters.");
    } finally {
        AuthService.login = realLogin;
        AuthService.register = realRegister;
    }
}

// ------------------------------------------------------------
// Reset shed at the HTTP layer: 503 + Retry-After, link
// unspent (service level below); other refusals unchanged
// ------------------------------------------------------------

{
    const { createAccountHandlers } =
        await import("../controllers/AccountController.js");
    const { RECOVERY_ERROR } =
        await import("../services/AccountRecoveryService.js");

    const busyHandlers = createAccountHandlers({
        resetPassword: async () => ({
            success: false,
            reason: RECOVERY_ERROR.SERVER_BUSY,
            retryAfterSeconds: 11
        })
    });
    const resBusy = fakeRes();
    await busyHandlers.resetPassword(
        { body: { token: "x", password: "NewPass1!x" } }, resBusy);
    check("29 shed reset answers 503 + Retry-After + SERVER_BUSY",
        resBusy.statusCode === 503 &&
        resBusy.headers["Retry-After"] === "11" &&
        resBusy.body.success === false &&
        resBusy.body.error === "SERVER_BUSY");

    const invalidHandlers = createAccountHandlers({
        resetPassword: async () => ({
            success: false, reason: RECOVERY_ERROR.LINK_INVALID
        })
    });
    const resInvalid = fakeRes();
    await invalidHandlers.resetPassword(
        { body: { token: "x", password: "NewPass1!x" } }, resInvalid);
    check("30 under the cap, a bad reset link still answers 400, no Retry-After",
        resInvalid.statusCode === 400 &&
        resInvalid.body.error === "LINK_INVALID" &&
        resInvalid.headers["Retry-After"] === undefined);
}

// ------------------------------------------------------------
// One shared gate across services: fill the production gate
// (4 running + 64 queued), then Google sign-in, Facebook
// sign-in and password reset must all shed SERVER_BUSY and
// write nothing
// ------------------------------------------------------------

{
    const { default: GoogleAuthService } =
        await import("../services/GoogleAuthService.js");
    const { default: FacebookAuthService } =
        await import("../services/FacebookAuthService.js");
    const { resetPassword, RECOVERY_ERROR } =
        await import("../services/AccountRecoveryService.js");

    const holds = [];
    const blockers = [];
    for (let i = 0;
        i < PASSWORD_HASH_MAX_CONCURRENT + PASSWORD_HASH_MAX_QUEUE;
        i += 1) {
        const hold = deferred();
        holds.push(hold);
        blockers.push(passwordHashGate.run(() => hold.promise));
    }
    await tick();
    check("31 production gate is full: 4 running + 64 queued",
        passwordHashGate.stats().running === 4 &&
        passwordHashGate.stats().queued === 64);

    const emptyDb = { query: async () => ({ rows: [] }) };
    const google = await GoogleAuthService.signIn(
        { id: "google-sub-1", name: "Gate Test", email: null },
        { db: emptyDb });
    check("32 Google placeholder hash sheds as SERVER_BUSY, creates nothing",
        google.ok === false && google.error === "SERVER_BUSY" &&
        Number.isInteger(google.retryAfterSeconds));

    const facebook = await FacebookAuthService.signIn(
        { id: "123456789", name: "Gate Test", email: null },
        { db: emptyDb });
    check("33 Facebook placeholder hash sheds as SERVER_BUSY, creates nothing",
        facebook.ok === false && facebook.error === "SERVER_BUSY" &&
        Number.isInteger(facebook.retryAfterSeconds));

    let connectCalled = false;
    let queryCount = 0;
    const resetDb = {
        query: async () => {
            queryCount += 1;
            if (queryCount === 1) {
                return {
                    rows: [{
                        id: "link-1", user_id: "user-1",
                        expires_at: new Date(Date.now() + 60_000),
                        used_at: null
                    }]
                };
            }
            return {
                rows: [{
                    id: "user-1", email: "gate@test.invalid",
                    password_hash: "$2b$12$" + "x".repeat(53),
                    status: "ACTIVE"
                }]
            };
        },
        connect: async () => {
            connectCalled = true;
            throw new Error("must not open a transaction on shed");
        }
    };
    const reset = await resetPassword(
        "A".repeat(43), "NewPass1!x", { db: resetDb });
    check("34 reset sheds as SERVER_BUSY before any transaction, link unspent",
        reset.success === false &&
        reset.reason === RECOVERY_ERROR.SERVER_BUSY &&
        Number.isInteger(reset.retryAfterSeconds) &&
        connectCalled === false);

    holds.forEach((hold) => hold.resolve());
    await Promise.all(blockers);
    check("35 shared gate drains clean after the flood",
        passwordHashGate.stats().running === 0 &&
        passwordHashGate.stats().queued === 0);
}

// ------------------------------------------------------------
// Source guards: the gate is the only server bcrypt caller
// on request paths; rounds unchanged; dummy-hash guard kept
// ------------------------------------------------------------

{
    const services = [
        "../services/AuthService.js",
        "../services/AccountRecoveryService.js",
        "../services/GoogleAuthService.js",
        "../services/FacebookAuthService.js"
    ];
    check("36 no auth service imports bcrypt directly any more",
        services.every((rel) => !read(rel).includes('from "bcrypt"')));
    check("37 every auth service goes through the shared gate",
        services.every((rel) => read(rel).includes("passwordHashGate")));
    const auth = read("../services/AuthService.js");
    check("38 login keeps the dummy-hash timing guard before the gated compare",
        auth.indexOf("$2a$12$invalid") !== -1 &&
        auth.indexOf("$2a$12$invalid") <
            auth.indexOf("passwordHashGate.compare"));
    check("39 BCRYPT_ROUNDS default is still 12",
        /BCRYPT_ROUNDS \|\| 12/.test(read("../config/auth.js")));
    check("40 Google/Facebook placeholder cost is still 10",
        read("../services/GoogleAuthService.js")
            .includes('toString("hex"), 10)') &&
        read("../services/FacebookAuthService.js")
            .includes('toString("hex"), 10)'));
    check("41 gate does not raise UV_THREADPOOL_SIZE",
        !read("../services/PasswordHashGate.js")
            .includes("process.env.UV_THREADPOOL_SIZE ="));
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
