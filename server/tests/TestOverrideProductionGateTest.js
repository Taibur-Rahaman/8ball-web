import "./support/severApplicationDatabase.js"; // Step410: sever before any pool-reaching import
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
    TEST_ONLY_TIMING_OVERRIDES,
    describeTestOverridePosture,
    testOverrideRefusalLines
} from "../config/environment.js";

// CP534X.31: a child given the whole parent environment inherits .env's
// DB_HOST/PORT/USER/PASSWORD (the runner passes them to every suite).
// SEVERED_CONNECTION goes beneath the test's own overrides, so the child's
// application pool can never be built for .env's server.
import { SEVERED_CONNECTION } from "./support/disposableDatabase.js";

// ============================================================
// CP532 - TEST-ONLY TIMING SEAMS ARE REFUSED IN PRODUCTION
// ============================================================
//
// POOL_DISCONNECT_GRACE_MS and POOL_TURN_TIMEOUT_MS shorten how
// long a player has before a forfeit takes their stake. CP531
// found both were honoured by an armed (NODE_ENV=production)
// process with only a warning.
//
// What this suite guards, in order of importance:
//
//   1. An ARMED process refuses to start when either is supplied
//      - proven against a real start-production.js child, not
//      just the pure function.
//   2. An UNARMED process is never refused, so the e2e harness
//      (CP346-A) and TurnTimeoutTest keep working.
//   3. The refusal names variables and never echoes a value.
//   4. server.js checks BEFORE the port is bound and before any
//      sweep is scheduled.
//   5. The preflight agrees with the boot path.
//
// The live section needs no database: the refusal fires before
// anything connects, and DB_NAME points at a name that does not
// exist, so nothing real can be touched even if it did not.

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.error(
            `  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
    }
}

function section(title) {
    console.log(`\n-- ${title} --\n`);
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");
const START_PRODUCTION = path.join(REPO_ROOT, "server",
    "start-production.js");

console.log("\nCP532 TEST-ONLY TIMING OVERRIDE PRODUCTION GATE\n");

// ============================================================
section("A. the decision");
// ============================================================

check("A1 exactly the two forfeit-timing seams are listed",
    JSON.stringify(TEST_ONLY_TIMING_OVERRIDES) ===
        JSON.stringify(["POOL_DISCONNECT_GRACE_MS",
            "POOL_TURN_TIMEOUT_MS"]));

for (const name of TEST_ONLY_TIMING_OVERRIDES) {

    const p = describeTestOverridePosture({
        NODE_ENV: "production", [name]: "3000"
    });

    check(`A2 armed + ${name} is REFUSED`,
        p.refuse === true && p.supplied.length === 1 &&
            p.supplied[0] === name,
        JSON.stringify(p));
}

{
    const p = describeTestOverridePosture({
        NODE_ENV: "production",
        POOL_DISCONNECT_GRACE_MS: "3000",
        POOL_TURN_TIMEOUT_MS: "5000"
    });

    check("A3 armed + both is refused and names both",
        p.refuse === true && p.supplied.length === 2,
        JSON.stringify(p));
}

check("A4 armed + an INVALID value is still refused - presence " +
    "is the misconfiguration",
    describeTestOverridePosture({
        NODE_ENV: "production", POOL_TURN_TIMEOUT_MS: "abc"
    }).refuse === true);

check("A5 armed + an empty value is NOT supplied (resolver rule)",
    describeTestOverridePosture({
        NODE_ENV: "production", POOL_TURN_TIMEOUT_MS: ""
    }).refuse === false);

check("A6 armed + neither is not refused",
    describeTestOverridePosture({ NODE_ENV: "production" })
        .refuse === false);

for (const nodeEnv of [undefined, "", "development", "test"]) {

    const env = {
        POOL_DISCONNECT_GRACE_MS: "3000",
        POOL_TURN_TIMEOUT_MS: "5000"
    };

    if (nodeEnv !== undefined) {
        env.NODE_ENV = nodeEnv;
    }

    check(`A7 UNARMED (NODE_ENV=${JSON.stringify(nodeEnv)}) + both ` +
        "seams is allowed - dev/test workflows unchanged",
        describeTestOverridePosture(env).refuse === false);
}

check("A8 the decision is pure - the given env is not mutated",
    (() => {
        const env = Object.freeze({
            NODE_ENV: "production", POOL_TURN_TIMEOUT_MS: "1"
        });
        describeTestOverridePosture(env);
        return true;
    })());

// ============================================================
section("B. the refusal message");
// ============================================================

{
    const VALUE = "987654321";

    const lines = testOverrideRefusalLines(
        describeTestOverridePosture({
            NODE_ENV: "production",
            POOL_DISCONNECT_GRACE_MS: VALUE,
            POOL_TURN_TIMEOUT_MS: VALUE
        }));

    const text = lines.join("\n");

    check("B1 it says it is refusing to start",
        /REFUSING TO START/.test(text));

    check("B2 it names both variables",
        /POOL_DISCONNECT_GRACE_MS/.test(text) &&
            /POOL_TURN_TIMEOUT_MS/.test(text));

    check("B3 it never echoes a value", !text.includes(VALUE));

    check("B4 no lines when nothing is refused",
        testOverrideRefusalLines(
            describeTestOverridePosture({})).length === 0 &&
        testOverrideRefusalLines(null).length === 0);
}

// ============================================================
section("C. server.js checks before it listens");
// ============================================================

{
    const src = fs.readFileSync(
        path.join(REPO_ROOT, "server", "server.js"), "utf8");

    const start = src.indexOf("export function startServer(");
    const body = start >= 0 ? src.slice(start) : "";

    const money = body.indexOf("describeMoneyDatabasePosture()");
    const gate = body.indexOf("describeTestOverridePosture()");
    const listen = body.indexOf(".listen(");
    const sweep = body.indexOf("runAbandonmentOnce(\"startup\")");

    check("C1 startServer calls describeTestOverridePosture()",
        start >= 0 && gate > 0);

    check("C2 it runs after the money-database check",
        money > 0 && gate > money);

    check("C3 it runs BEFORE the port is bound",
        listen > 0 && gate < listen,
        `gate@${gate} listen@${listen}`);

    check("C4 it runs BEFORE the startup sweep is scheduled",
        sweep > 0 && gate < sweep);

    check("C5 a refusal ends the process with exit code 1",
        /overridePosture\.refuse\)\s*\{[\s\S]{0,300}?process\.exit\(1\)/
            .test(body));

    check("C6 there is no bypass variable",
        !/describeTestOverridePosture\([^)]/.test(body));
}

// ============================================================
section("D. the preflight agrees");
// ============================================================

{
    const { evaluateConfiguration, STATUS, CLASS } =
        await import("../../scripts/preflight-production.mjs");

    const GOOD = Object.freeze({
        NODE_ENV: "production",
        DB_HOST: "db.internal", DB_PORT: "5432",
        DB_NAME: "pool_platform", DB_USER: "app",
        DB_PASSWORD: "irrelevant-to-this-test",
        JWT_SECRET: "irrelevant-to-this-test",
        PAYMENT_WEBHOOK_SECRET: "irrelevant-to-this-test",
        ALLOWED_ORIGINS: "https://play.example.com"
    });

    check("D0 the control environment passes",
        evaluateConfiguration(GOOD, true).ok === true);

    for (const name of TEST_ONLY_TIMING_OVERRIDES) {

        const r = evaluateConfiguration(
            { ...GOOD, [name]: "3000" }, true);

        check(`D1 production target + ${name} FAILS preflight`,
            r.ok === false &&
                r.findings.some((f) => f.name === name &&
                    f.status === STATUS.INVALID &&
                    f.classification === CLASS.SAFETY_CRITICAL));

        const dev = { ...GOOD, [name]: "3000" };
        delete dev.NODE_ENV;

        const base = { ...GOOD };
        delete base.NODE_ENV;

        const rDev = evaluateConfiguration(dev, false);
        const rBase = evaluateConfiguration(base, false);

        check(`D2 non-production target + ${name} is reported, ` +
            "not failed",
            rDev.failures === rBase.failures &&
                rDev.findings.some((f) => f.name === name &&
                    f.status === STATUS.SET &&
                    f.classification === CLASS.DEVELOPMENT_ONLY));
    }

    check("D3 the preflight never echoes the seam value",
        !JSON.stringify(evaluateConfiguration(
            { ...GOOD, POOL_TURN_TIMEOUT_MS: "424242" }, true))
            .includes("424242"));
}

// ============================================================
section("E. a real armed process refuses to start");
// ============================================================

function freePort() {
    return new Promise((resolve, reject) => {
        const s = net.createServer();
        s.unref();
        s.on("error", reject);
        s.listen(0, "127.0.0.1", () => {
            const { port } = s.address();
            s.close(() => resolve(port));
        });
    });
}

function portIsFree(port) {
    return new Promise((resolve) => {
        const s = net.createServer();
        s.once("error", () => resolve(false));
        s.listen(port, "127.0.0.1", () => s.close(() => resolve(true)));
    });
}

async function bootArmed(extraEnv) {

    const port = await freePort();

    const env = {
        ...process.env,
        ...SEVERED_CONNECTION,
        // A name that cannot be a real-money database and does not
        // exist, so the money check stays quiet and nothing real
        // can be reached.
        DB_NAME: "cp532_refusal_probe_does_not_exist",
        PORT: String(port),
        ...extraEnv
    };

    // start-production.js arms it; inherit nothing.
    delete env.NODE_ENV;
    delete env.POOL_SERVER_NO_AUTOSTART;

    let log = "";

    const child = spawn(process.execPath, [START_PRODUCTION],
        { cwd: REPO_ROOT, env });

    child.stdout.on("data", (d) => { log += d; });
    child.stderr.on("data", (d) => { log += d; });

    const code = await new Promise((resolve) => {
        const timer = setTimeout(() => {
            child.kill("SIGKILL");
            resolve("TIMEOUT");
        }, 20000);
        child.once("exit", (c) => {
            clearTimeout(timer);
            resolve(c);
        });
    });

    return { code, log, port };
}

for (const name of TEST_ONLY_TIMING_OVERRIDES) {

    const { code, log, port } = await bootArmed({ [name]: "5000" });

    check(`E1 armed + ${name}: the process exited with code 1`,
        code === 1, `code=${code}\n${log.slice(-800)}`);

    check(`E2 armed + ${name}: it exited because of THIS gate`,
        /REFUSING TO START/.test(log) && log.includes(name) &&
            /TEST-ONLY seams/.test(log),
        log.slice(-800));

    check(`E3 armed + ${name}: it never listened`,
        !/Server running on port/.test(log) && await portIsFree(port));

    check(`E4 armed + ${name}: production was really armed`,
        /production mode armed/.test(log));
}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
