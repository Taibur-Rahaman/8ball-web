import "dotenv/config";

import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ============================================================
// BROWSER GAMEPLAY QA LAUNCHER - CP275
// ============================================================
//
// scripts/browser-gameplay-qa.mjs installs an approved
// compliance policy through the existing test-only seam and then
// starts the real server in the same process, so a browser can
// reach the real matchmaking path that CP222's fail-closed gate
// otherwise refuses.
//
// That is a QA capability standing next to a money control, so
// what has to be proven is mostly NEGATIVE:
//
//   A. it refuses NODE_ENV=production, before anything starts
//   B. it refuses any database that is not pool_platform_dev
//   C. --scratch-db widens the database guard only to names
//      assertNotProduction() accepts, and only from argv
//   D. it changes no production control
//   E. no production entry point can reach it
//   F. the ordering that makes it work is still in the file
//
// The launcher is spawned FOR REAL for A-C. A refusal asserted
// by reading source is not a refusal.
//
// Run: node server/tests/BrowserGameplayQaLauncherTest.js

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const LAUNCHER = path.join(ROOT, "scripts", "browser-gameplay-qa.mjs");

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

/**
 * Runs the launcher and resolves with what it did.
 *
 * A launcher that REFUSES exits on its own. A launcher that
 * somehow started would listen forever, so the timeout is itself
 * an assertion: `timedOut: true` means it did not refuse.
 */
function runLauncher(env, args = [], timeoutMs = 20_000) {

    return new Promise((resolve) => {

        const child = spawn(
            process.execPath,
            [LAUNCHER, ...args],
            {
                cwd: ROOT,
                env: { ...process.env, ...env },
                stdio: ["ignore", "pipe", "pipe"]
            }
        );

        let out = "";
        let err = "";

        child.stdout.on("data", (d) => { out += String(d); });
        child.stderr.on("data", (d) => { err += String(d); });

        const timer = setTimeout(() => {
            child.kill("SIGKILL");
            resolve({ code: null, out, err, timedOut: true });
        }, timeoutMs);

        child.on("exit", (code) => {
            clearTimeout(timer);
            resolve({ code, out, err, timedOut: false });
        });

    });

}

console.log("\nBROWSER GAMEPLAY QA LAUNCHER\n");

const source = await readFile(LAUNCHER, "utf8");

// ============================================================
section("A. NODE_ENV=production is refused, before any start");
// ============================================================
{
    const r = await runLauncher({
        NODE_ENV: "production",
        DB_NAME: "pool_platform_dev"
    });

    check("A1 it exits non-zero",
        r.timedOut === false && r.code !== 0,
        `code=${r.code} timedOut=${r.timedOut}`);

    check("A2 the refusal names NODE_ENV",
        r.err.includes("NODE_ENV") &&
        r.err.includes("REFUSED TO START"),
        r.err.slice(0, 160));

    // The banner is printed AFTER the guards and BEFORE the
    // policy install. Its absence is how we know the refusal
    // came first rather than after a partial boot.
    check("A3 the QA banner was never printed",
        !r.out.includes("BROWSER GAMEPLAY QA MODE"),
        r.out.slice(0, 160));

    check("A4 no server ever listened",
        !r.out.includes("listening on"),
        r.out.slice(0, 160));

    check("A5 the compliance override was never announced",
        !r.out.includes("COMPLIANCE POLICY=TEST OVERRIDE"));
}

// ============================================================
section("B. the database guard");
// ============================================================
{
    const prod = await runLauncher({ DB_NAME: "pool_platform" });

    check("B1 the real-money database is refused",
        prod.timedOut === false && prod.code !== 0,
        `code=${prod.code}`);

    check("B2 and the refusal names it",
        prod.err.includes("pool_platform") &&
        prod.err.includes("pool_platform_dev"));

    const empty = await runLauncher({ DB_NAME: "" });

    check("B3 an empty DB_NAME is refused, not defaulted",
        empty.timedOut === false && empty.code !== 0 &&
        empty.err.includes("DB_NAME"),
        `code=${empty.code}`);

    const other = await runLauncher({ DB_NAME: "some_other_db" });

    check("B4 an unrelated database is refused too",
        other.timedOut === false && other.code !== 0,
        `code=${other.code}`);

    // A scratch-SHAPED name is still refused without the flag,
    // so the flag is doing the widening and not the name.
    const scratchish = await runLauncher({
        DB_NAME: "8ball_integration_1_2"
    });

    check("B5 a scratch-shaped name is refused WITHOUT the flag",
        scratchish.timedOut === false && scratchish.code !== 0,
        `code=${scratchish.code}`);
}

// ============================================================
section("C. --scratch-db widens the guard, and only that far");
// ============================================================
{
    const prodWithFlag = await runLauncher(
        { DB_NAME: "pool_platform" }, ["--scratch-db"]);

    check("C1 the flag does NOT admit the real-money database",
        prodWithFlag.timedOut === false && prodWithFlag.code !== 0,
        `code=${prodWithFlag.code}`);

    // The SHAPE rule is what refuses it, and it refuses first.
    // A production name cannot match the scratch pattern, so the
    // production-name list below it is belt and braces rather
    // than the load-bearing check - and this assertion is what
    // says which one actually fired.
    check("C2 and the scratch-NAME-SHAPE rule is what refused it",
        // The refusal text is hard-wrapped, so "scratch" and
        // "database name" land on different lines. Match the
        // parts, not the reflowed sentence.
        prodWithFlag.err.includes("not a scratch") &&
        prodWithFlag.err.includes("database name") &&
        prodWithFlag.err.includes("8ball_integration_"),
        prodWithFlag.err.slice(0, 220));

    check("C2b the shape rule has ONE definition, shared with "
        + "assertNotProduction",
        source.includes("isScratchDatabaseName"));

    const prodFlagArmed = await runLauncher(
        { DB_NAME: "8ball_integration_1_2", NODE_ENV: "production" },
        ["--scratch-db"]);

    check("C3 the flag does not survive NODE_ENV=production",
        prodFlagArmed.timedOut === false &&
        prodFlagArmed.code !== 0 &&
        prodFlagArmed.err.includes("NODE_ENV"),
        `code=${prodFlagArmed.code}`);

    // The flag is read from argv only. An environment variable of
    // the same name must do nothing - otherwise a deployment
    // environment could widen the guard without anyone typing it.
    const viaEnv = await runLauncher({
        DB_NAME: "8ball_integration_1_2",
        SCRATCH_DB: "1",
        "--scratch-db": "1"
    });

    check("C4 an environment variable cannot supply the flag",
        viaEnv.timedOut === false && viaEnv.code !== 0,
        `code=${viaEnv.code}`);

    check("C5 the flag is read from argv, in source",
        source.includes("process.argv.includes(SCRATCH_FLAG)"));
}

// ============================================================
section("D. no production control was changed");
// ============================================================
{
    const model = await readFile(
        path.join(ROOT, "server", "compliance", "ComplianceModel.js"),
        "utf8");

    check("D1 COMPLIANCE_POLICY_CONFIGURED is still false",
        model.includes(
            "export const COMPLIANCE_POLICY_CONFIGURED = false;"));

    check("D2 the launcher never assigns it",
        !source.includes("COMPLIANCE_POLICY_CONFIGURED ="));

    const eligibility = await readFile(
        path.join(ROOT, "server", "compliance",
            "EligibilityService.js"),
        "utf8");

    check("D3 the seam is still null unless a suite sets it",
        eligibility.includes("let TEST_POLICY = null;"));

    check("D4 the seam still reads no environment variable",
        !/TEST_POLICY\s*=\s*[^;]*process\.env/.test(eligibility));

    // The one thing that would make this a second compliance
    // implementation: deciding eligibility here.
    check("D5 the launcher contains no eligibility logic",
        !source.includes("evaluateRealMoneyEligibility") &&
        !source.includes("REQUIRED_CHECKS") &&
        !source.includes("ELIGIBILITY_REASON"));

    check("D6 it installs the policy through the EXISTING support "
        + "module, not a copy",
        source.includes(
            "server/tests/support/compliancePolicy.js") &&
        source.includes("allowRealMoneyForTests"));

    check("D7 it does not touch wallets, ledgers or escrow",
        !/\bUPDATE\s+wallets\b/i.test(source) &&
        !/\bINSERT\s+INTO\s+(wallets|escrows|wallet_transactions)\b/i
            .test(source));

    check("D8 it mints no token and invents no credential",
        !source.includes("jsonwebtoken") &&
        !source.includes("jwt.sign") &&
        !source.includes("bcrypt"));
}

// ============================================================
section("E. no production entry point can reach it");
// ============================================================
{
    const pkg = JSON.parse(await readFile(
        path.join(ROOT, "package.json"), "utf8"));

    check("E1 npm start does not run the launcher",
        !pkg.scripts.start.includes("browser-gameplay-qa"),
        pkg.scripts.start);

    check("E2 npm run server does not run the launcher",
        !pkg.scripts.server.includes("browser-gameplay-qa"),
        pkg.scripts.server);

    check("E3 npm test does not run the launcher",
        !pkg.scripts.test.includes("browser-gameplay-qa"),
        pkg.scripts.test);

    const serverSource = await readFile(
        path.join(ROOT, "server", "server.js"), "utf8");

    const startProduction = await readFile(
        path.join(ROOT, "server", "start-production.js"), "utf8");

    check("E4 server.js does not import the launcher",
        !serverSource.includes("browser-gameplay-qa"));

    check("E5 start-production.js does not import the launcher",
        !startProduction.includes("browser-gameplay-qa"));

    check("E6 server.js still ignores POOL_SERVER_NO_AUTOSTART in "
        + "production",
        serverSource.includes(
            "autoStartSuppressed && process.env.NODE_ENV === " +
            "\"production\""));
}

// ============================================================
section("F. the ordering that makes it correct");
// ============================================================
{
    const iPolicy = source.indexOf("allowRealMoneyForTests()");
    const iServer = source.indexOf("import(\"../server/server.js\")");
    const iGuard = source.indexOf("NODE_ENV === \"production\"");

    check("F1 all three landmarks were found",
        iPolicy > -1 && iServer > -1 && iGuard > -1,
        `${iPolicy} ${iServer} ${iGuard}`);

    check("F2 the production guard comes before the policy install",
        iGuard < iPolicy);

    check("F3 the policy is installed BEFORE server.js is imported",
        iPolicy < iServer,
        "if this inverts, the server evaluates eligibility with no "
        + "policy and refuses every join");

    // ESM hoists static imports above every statement, so a
    // static import of anything under server/ would bind
    // config/database.js to DB_NAME before the guards ran.
    const staticServerImport =
        /^\s*import\s[^\n]*from\s+["'][^"']*\.\.\/server\//m
            .test(source);

    check("F4 no STATIC import of any server/ module",
        staticServerImport === false,
        "a hoisted import would bind the pool before the guards");

    check("F5 it verifies the application's own pool after start",
        source.includes("SELECT current_database()"));

    check("F6 the banner states the dev-endpoint exposure rather "
        + "than claiming it is closed",
        source.includes("DEV MONEY ENDPOINTS=LIVE"));
}

// ============================================================
section("G. the e2e harness uses it");
// ============================================================
{
    const env = await readFile(
        path.join(ROOT, "e2e", "support", "testEnvironment.js"),
        "utf8");

    check("G1 globalSetup spawns the launcher",
        env.includes("scripts/browser-gameplay-qa.mjs"));

    check("G2 with --scratch-db",
        env.includes("\"--scratch-db\""));

    check("G3 and no longer spawns server/server.js bare",
        !/\[\s*"server\/server\.js"\s*\]/.test(env),
        "a bare spawn has no compliance policy installed");
}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
