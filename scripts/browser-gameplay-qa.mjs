#!/usr/bin/env node
// ============================================================
// BROWSER GAMEPLAY QA LAUNCHER - CP275
// ============================================================
//
//   node scripts/browser-gameplay-qa.mjs
//
// A TEST/QA LAUNCHER. Not a server entry point, not a deployment
// path, and not reachable from either. `npm start` and `npm run
// server` are untouched and do not import this file.
//
// ---- THE PROBLEM IT SOLVES ----
//
// CP222 put one fail-closed eligibility boundary in front of
// every real-money action, and COMPLIANCE_POLICY_CONFIGURED is
// `false` in reviewed source. So `matchmaking:join` is refused
// with COMPLIANCE_NOT_AVAILABLE in EVERY environment, which
// CP274 traced from the live browser. That is correct production
// behaviour and CP275 does not change it.
//
// The Node suites get past it by installing an approved policy
// through the existing test-only seam
// (EligibilityService.__setPolicyForTests, wrapped by
// server/tests/support/compliancePolicy.js). That seam is a
// MODULE-LEVEL VARIABLE. It is installed in the process that
// will evaluate the decision, or it is not installed at all.
//
// e2e/support/testEnvironment.js SPAWNED `server/server.js` as a
// child process, so nothing ever installed the policy there. The
// browser E2E suite has therefore been unable to reach the real
// matchmaking path since CP222. This launcher is the missing
// piece: the server runs IN THIS PROCESS, after the policy is
// installed in THIS PROCESS.
//
// ---- WHY THIS IS NOT A PRODUCTION BYPASS ----
//
//   * COMPLIANCE_POLICY_CONFIGURED is still `false`. Untouched.
//   * EligibilityService is still the only evaluator. No second
//     implementation of eligibility exists; this file contains
//     no policy logic of its own and no copy of one.
//   * __setPolicyForTests is never read from an environment
//     variable, a request, a cookie, a JWT claim or client-side
//     JavaScript. It is a variable in one process's memory, set
//     by this file and by test suites, and it dies with the
//     process.
//   * This launcher REFUSES TO RUN under NODE_ENV=production,
//     before it imports anything from the application. There is
//     no flag that re-enables it.
//   * server.js independently ignores POOL_SERVER_NO_AUTOSTART in
//     production (server.js:5145) and __testInternals() throws in
//     production (server.js:5093).
//
// The gate is not weakened. It is evaluated normally, against a
// policy that exists only inside a QA process that cannot be a
// production process.
//
// ---- ORDERING IS THE SAFETY PROPERTY ----
//
// config/database.js builds its Pool from process.env.DB_NAME
// ONCE, at import. ESM hoists static imports above statements,
// so a single static `import` of anything under server/ would
// bind this process before the guards below had run. EVERY
// application import in this file is therefore dynamic, and the
// order is:
//
//   1. guards        (NODE_ENV, DB_NAME) - no app code loaded
//   2. banner
//   3. install the test policy   (dynamic import)
//   4. POOL_SERVER_NO_AUTOSTART
//   5. import server.js          (dynamic import)
//   6. startServer()
//   7. verify the APPLICATION's own pool is on the right database
//
// Step 7 is after step 6 on purpose: it asks the pool the server
// is actually using, rather than trusting that step 1 was
// enough.

// ---- FIRST IMPORT, AND LOAD-BEARING ----
//
// The guards below read DB_NAME, and on a developer machine
// DB_NAME lives in .env. Loading dotenv after the guards would
// make an entirely correct setup refuse to start; loading it
// after scratchDatabase.js would leave that module's
// ORIGINAL_DB_NAME empty and lose one of the names
// assertNotProduction() refuses. Static imports are hoisted and
// evaluated in order, so this stays first.
//
// dotenv is not an application module - it reads a file into
// process.env and binds nothing to a database. Every import
// under server/ below is still dynamic.
import "dotenv/config";

import process from "node:process";

// ---- CONFIGURATION, SUCH AS IT IS ----

const QA_DATABASE = "pool_platform_dev";

// The e2e harness creates a disposable database per run and
// needs the same launcher. Its names are validated by the same
// assertNotProduction() the Node suites use - a production name
// cannot match the scratch shape - and the flag must be passed
// explicitly on the command line, so no environment variable can
// widen the database guard on its own.
const SCRATCH_FLAG = "--scratch-db";

const allowScratch = process.argv.includes(SCRATCH_FLAG);

// CP288: the sweeps are startServer's own documented test-only
// option. argv only, for the same reason as SCRATCH_FLAG - no
// environment variable may turn an abandonment sweep off.
const NO_SWEEPS_FLAG = "--no-sweeps";

const noSweeps = process.argv.includes(NO_SWEEPS_FLAG);

function refuse(lines) {
    console.error("");
    console.error("============================================");
    console.error("BROWSER GAMEPLAY QA LAUNCHER REFUSED TO START");
    console.error("============================================");
    for (const line of lines) {
        console.error(line);
    }
    console.error("");
    process.exit(1);
}

// ============================================================
// 1. GUARDS - BEFORE ANY APPLICATION MODULE IS LOADED
// ============================================================

// ---- 1a. NODE_ENV ----
//
// First, and unconditional. A QA posture that can exist inside a
// production process is not a QA posture.
if (process.env.NODE_ENV === "production") {
    refuse([
        "NODE_ENV is \"production\".",
        "",
        "This is a test/QA launcher. It installs an approved",
        "compliance policy through the test-only seam so that a",
        "browser can exercise the real matchmaking path. That",
        "must never happen in a production process, and there is",
        "no flag that permits it.",
        "",
        "For a real deployment use: npm start"
    ]);
}

// ---- 1a'. ARM NODE_ENV=test (CP532A) ----
//
// Development facilities now answer only to an EXPLICIT
// environment, so this launcher must state its own. It is a test
// harness - scratch database, test compliance policy, the
// pool:testStageRack hook cp3134 drives - so it arms "test".
//
// armNonProduction refuses production (already refused above) and
// any unrecognised value; it only replaces unset, "development"
// or "test". environment.js is pure on import - arming is a
// function call - so loading it here binds nothing.
{
    const { armNonProduction, TEST } =
        await import("../server/config/environment.js");

    const armedTest = armNonProduction(TEST);

    if (!armedTest.ok) {
        refuse([
            `${armedTest.reason}.`,
            "",
            "This launcher arms NODE_ENV=test and will only do so",
            "over an unset, \"development\" or \"test\" value."
        ]);
    }
}

// ---- 1b. DB_NAME ----
const configuredDb =
    typeof process.env.DB_NAME === "string"
        ? process.env.DB_NAME.trim()
        : "";

if (configuredDb === "") {
    refuse([
        "DB_NAME is not set.",
        "",
        `Expected DB_NAME=${QA_DATABASE}.`
    ]);
}

if (configuredDb.toLowerCase() !== QA_DATABASE) {

    if (!allowScratch) {
        refuse([
            `DB_NAME is "${configuredDb}".`,
            "",
            `This launcher runs against ${QA_DATABASE} only.`,
            "",
            "The e2e harness passes " + SCRATCH_FLAG + " to use its",
            "own disposable database; that flag must be given on",
            "the command line and cannot be set by an environment",
            "variable."
        ]);
    }

    // ---- THE SCRATCH PATH, AS TWO SEPARATE QUESTIONS ----
    //
    // NOT assertNotProduction(): that helper is written for the
    // process that CREATES a scratch database, so it also
    // refuses the database this process started on. Here the
    // scratch database IS what this process started on - the
    // harness passes it in DB_NAME - so that helper would refuse
    // the one name it is supposed to accept. (It did, on the
    // first run of the CP275 reachability test, which is how
    // this comment came to exist.)
    //
    // The two questions that actually matter are asked directly,
    // and neither is reimplemented here:
    //
    //   1. is it SHAPED like a scratch name  - the same single
    //      regex assertNotProduction uses, exported for this
    //   2. is it a real-money database       - the same list
    //      server.js's own boot refusal reads
    //
    // A production name cannot match the scratch shape, so (1)
    // already excludes it; (2) is belt and braces, and reads the
    // production list rather than a copy of it.
    const {
        isScratchDatabaseName,
        FORBIDDEN_DATABASE_NAMES,
        assertProcessOnDisposableServer
    } = await import("../server/tests/support/scratchDatabase.js");

    const { PRODUCTION_DATABASE_NAMES } =
        await import("../server/config/environment.js");

    if (!isScratchDatabaseName(configuredDb)) {
        refuse([
            `DB_NAME is "${configuredDb}".`,
            "",
            SCRATCH_FLAG + " was given, but that is not a scratch",
            "database name. Expected",
            "  8ball_integration_<pid>_<timestamp>"
        ]);
    }

    const banned = new Set([
        ...PRODUCTION_DATABASE_NAMES,
        ...FORBIDDEN_DATABASE_NAMES
    ].map((n) => String(n).toLowerCase()));

    if (banned.has(configuredDb.toLowerCase())) {
        refuse([
            `DB_NAME is "${configuredDb}".`,
            "",
            "That is a real-money database name."
        ]);
    }

    // ---- CP534T: THE SERVER, NOT ONLY THE NAME ----
    //
    // A scratch NAME says nothing about which server it is on.
    // Before CP534T the e2e harness set DB_NAME alone, so this
    // process kept .env's DB_HOST, role and password. Nothing that
    // connects has been imported yet; refuse unless the opt-in is
    // valid and DB_HOST, DB_PORT, DB_USER and DB_PASSWORD are
    // exactly the disposable server the harness verified.
    try {
        assertProcessOnDisposableServer(process.env);
    } catch (error) {
        refuse([
            error.message,
            "",
            SCRATCH_FLAG + " runs only on the disposable server the",
            "e2e harness hands it (disposableChildEnv)."
        ]);
    }

}

// ---- 1c. THE SEAM MUST ACTUALLY EXIST ----
//
// If the test seam has been removed or renamed, this launcher
// must fail loudly rather than start a server that will refuse
// every join with COMPLIANCE_NOT_AVAILABLE and look like a bug
// in matchmaking.
let compliance = null;

try {
    compliance =
        await import("../server/tests/support/compliancePolicy.js");
} catch (error) {
    refuse([
        "The test-only compliance seam is unavailable:",
        "  " + error.message,
        "",
        "Expected server/tests/support/compliancePolicy.js to",
        "export allowRealMoneyForTests()."
    ]);
}

if (typeof compliance.allowRealMoneyForTests !== "function") {
    refuse([
        "server/tests/support/compliancePolicy.js does not export",
        "allowRealMoneyForTests()."
    ]);
}

// ============================================================
// 2. BANNER
// ============================================================
//
// It states the posture it actually has, including the part that
// is inconvenient. A banner that printed "DEV MONEY ENDPOINTS =
// DISABLED" beside a live /test-credit would be worse than no
// banner, because somebody would believe it.
//
// devOnly (server/routes/match.routes.js) and
// describeEnvironmentPosture() gate on NODE_ENV and nothing
// else. Since CP532A this launcher arms NODE_ENV=test (1a'), and
// the dev money endpoints are live under test - the same exposure
// as `npm run server` (development). It is reported rather than
// hidden.

const depositRail = await import("../server/config/deposits.js")
    .then((m) => m.DEPOSIT_RAIL_IMPLEMENTED)
    .catch(() => null);

const payoutRail = await import("../server/config/payments.js")
    .then((m) => m.WITHDRAWAL_SEND_IMPLEMENTED)
    .catch(() => null);

function railLine(label, implemented) {
    if (implemented === false) {
        return `${label}=DISABLED`;
    }
    if (implemented === null) {
        return `${label}=UNKNOWN (constant not found - INVESTIGATE)`;
    }
    return `${label}=IMPLEMENTED (!!! INVESTIGATE BEFORE USE)`;
}

console.log("");
console.log("================================================");
console.log("BROWSER GAMEPLAY QA MODE");
console.log("NON-PRODUCTION ONLY");
console.log(`DB=${configuredDb}`);
console.log(railLine("REAL DEPOSIT", depositRail));
console.log(railLine("REAL PAYOUT", payoutRail));
console.log(`DEV MONEY ENDPOINTS=LIVE (NODE_ENV=${process.env.NODE_ENV})`);
console.log("  /test-credit, /test-settle, /test-refund and the");
console.log("  /api/match/test-* routes will respond to an");
console.log("  authenticated caller, for their own user only.");
console.log("  Same exposure as `npm run server`. Loopback only.");
console.log(noSweeps
    ? "ABANDONMENT SWEEPS=OFF (--no-sweeps, test-only)"
    : "ABANDONMENT SWEEPS=ON (production default)");
console.log("COMPLIANCE POLICY=TEST OVERRIDE, THIS PROCESS ONLY");
console.log("  COMPLIANCE_POLICY_CONFIGURED is still false in");
console.log("  reviewed source. Nothing here changes it.");
console.log("================================================");
console.log("");

// ============================================================
// 3. INSTALL THE POLICY - BEFORE server.js IS IMPORTED
// ============================================================

await compliance.allowRealMoneyForTests();

{
    // Prove it took, through the same module the server will
    // use, rather than assuming the call worked.
    const eligibility =
        await import("../server/compliance/EligibilityService.js");

    if (eligibility.policyOverrideInstalled() !== true) {
        refuse([
            "allowRealMoneyForTests() ran but",
            "policyOverrideInstalled() is still false.",
            "",
            "Starting now would produce a server that refuses",
            "every join with COMPLIANCE_NOT_AVAILABLE."
        ]);
    }
}

// ============================================================
// 4-6. START THE REAL SERVER, IN THIS PROCESS
// ============================================================

process.env.POOL_SERVER_NO_AUTOSTART = "1";

const serverModule = await import("../server/server.js");

const harness = await serverModule.startServer({
    // No port argument: resolvePort() honours PORT and defaults
    // to 3000, which is where vite.config.js already proxies
    // /api and /socket.io. The browser therefore needs no change
    // at all.
    //
    // ---- CP288: THE SWEEPS ARE OPTIONAL, AND DEFAULT ON ----
    //
    // startSweeps is startServer's own documented test-only
    // option (server.js:4378, :4527-4530 - "startSweeps:false is
    // the only way a test may" run without the unscoped reaper
    // and abandonment sweeps). Seven Node suites already use it:
    // AbandonmentSocketIntegrationTest, MatchmakingErrorPayloadTest,
    // OperationalMetricsLiveTest, PlayAuthorityTest,
    // PlayingRehydrationTest among them.
    //
    // It was hard-wired true here, which is why the CP287
    // scheduling measurement was contaminated: the abandonment
    // sweep forfeited the match before round 1 and the samples
    // described a dead game.
    //
    // ---- WHY argv AND NOT AN ENVIRONMENT VARIABLE ----
    //
    // Same rule as --scratch-db: it must be typed on the command
    // line, so no environment can turn the sweeps off on its own.
    // The default is unchanged (sweeps ON), which is what
    // DeploymentReadinessTest:462 asserts against server.js, and
    // this launcher already refuses to run at all under
    // NODE_ENV=production - so there is no production path to
    // this flag.
    //
    // gameplay-timeout.spec.js NEEDS the sweeps; it must never be
    // run with this flag.
    startSweeps: !noSweeps
});

// ============================================================
// 7. VERIFY THE APPLICATION'S OWN POOL
// ============================================================
//
// Step 1b read an environment variable. This asks the pool the
// running server is actually holding. If an import had been
// hoisted above the guards, these two would disagree and this is
// where that shows up.

{
    const appPool =
        (await import("../server/config/database.js")).default;

    const where = await appPool.query(
        "SELECT current_database() AS db");

    const actual = where.rows[0].db;

    if (actual.toLowerCase() !== configuredDb.toLowerCase()) {
        console.error(
            `[qa] APPLICATION POOL IS ON "${actual}", NOT ` +
            `"${configuredDb}" - shutting down.`);
        await harness.close();
        process.exit(1);
    }

    console.log(`[qa] application pool verified on ${actual}`);
}

console.log(`[qa] listening on http://127.0.0.1:${harness.port}`);
console.log("[qa] vite: npm run dev   then open http://localhost:5173");
console.log("[qa] sign in as playerA and playerB (npm run seed)");
console.log("");

// ============================================================
// TEARDOWN
// ============================================================
//
// The policy override lives only in this process's memory, so
// exiting removes it. Resetting explicitly anyway costs nothing
// and keeps the lifetime stated rather than implied.

let closing = false;

async function shutdown(signal) {

    if (closing) { return; }
    closing = true;

    console.log(`\n[qa] ${signal} - shutting down`);

    try {
        await compliance.resetRealMoneyForTests();
    } catch { /* exiting anyway */ }

    try {
        await harness.close();
    } catch (error) {
        console.error("[qa] close failed: " + error.message);
    }

    process.exit(0);

}

process.on("SIGINT", () => { shutdown("SIGINT"); });
process.on("SIGTERM", () => { shutdown("SIGTERM"); });
