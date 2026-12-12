// ============================================================
// CP402 HOST CHECK
// ============================================================
//
// Run from D:\Projects\8ball-web:
//
//     node scripts/cp402-host-check.mjs
//
// Exit codes follow this repository's convention:
//
//   0  the host can run the scratch-database suites
//   2  it cannot yet - a prerequisite is missing (NOT a failure)
//   1  the check itself could not be completed
//
// ---- WHY THIS IS NOT A POWERSHELL SCRIPT ----
//
// The PowerShell version of this check read $env:DB_USER and
// $env:DB_NAME. Those values live in .env, not in the Windows
// process environment - Node loads them through "dotenv/config",
// and PowerShell does not. So $env:DB_USER is empty and the
// script stops at "DB_USER is not set" before reaching the
// privilege query.
//
// It also shelled out to `psql`. This project has no psql
// dependency; it talks to PostgreSQL through the `pg` driver. On
// Windows psql is frequently absent from PATH even when the
// server is running, and a missing command is a terminating
// error in PowerShell.
//
// ---- WHY IT CALLS THE REPOSITORY'S OWN GATE ----
//
// checkCreateDatabasePermission() is the exact function the six
// repaired suites gate on. Asking it directly means this check
// cannot disagree with them: same .env, same driver, same role,
// same query. A separate implementation could pass here and
// still leave the suites skipping.

import "dotenv/config";

import {
    FORBIDDEN_DATABASE_NAMES,
    checkCreateDatabasePermission,
    originalDatabaseName
} from "../server/tests/support/scratchDatabase.js";

const SUITES = Object.freeze([
    "CancelWaitingMatchTest",
    "DoubleAbandonmentTest",
    "MatchAbandonmentReaperTest",
    "PlayerPresenceTest",
    "SettlementStatusGuardTest",
    "WaitingMatchReaperTest"
]);

/** Presence only. A value is never printed. */
const presence = (name) =>
    typeof process.env[name] === "string" &&
    process.env[name].trim() !== ""
        ? "PRESENT"
        : "ABSENT";

console.log("\n=== CP402 HOST CHECK ===\n");

console.log("  configuration, as the TESTS will read it");
console.log(`    DB_HOST            : ${process.env.DB_HOST ?? "<unset>"}`);
console.log(`    DB_PORT            : ${process.env.DB_PORT ?? "<unset>"}`);
console.log(`    DB_USER            : ${process.env.DB_USER ?? "<unset>"}`);
console.log(`    DB_PASSWORD        : ${presence("DB_PASSWORD")}`);
console.log(`    DB_NAME            : ${process.env.DB_NAME ?? "<unset>"}`);
console.log(`    PRODUCTION_DB_NAME : ${process.env.PRODUCTION_DB_NAME ?? "<unset>"}`);
console.log(`    NODE_ENV           : ${process.env.NODE_ENV ?? "<unset>"}`);

// ---- the production-name warning, stated not enforced ----
//
// This check does not alter .env. It only says plainly whether
// the configured database is the one the guards treat as
// production.
const configured = originalDatabaseName();

console.log("");

if (FORBIDDEN_DATABASE_NAMES
    .map((n) => n.toLowerCase())
    .includes(configured)) {

    console.log(
        `  NOTE: the configured database is "${configured}", which the`);
    console.log(
        "        harness guards treat as production. That is safe for");
    console.log(
        "        the test run - the suites create their own scratch");
    console.log(
        "        database and never use this name - but it is worth");
    console.log(
        "        changing so the developer default is not production.");
    console.log("");

}

// ---- the actual gate ----

let result;

try {

    result = await checkCreateDatabasePermission();

} catch (error) {

    console.log("  CHECK COULD NOT COMPLETE");
    console.log(`    ${error.message}`);
    console.log("");
    process.exit(1);

}

// ---- "unknown" is not "false" ----
//
// When the maintenance database is unreachable the helper never
// runs its pg_roles query, so it returns no rolcreatedb or
// rolsuper at all. Printing `false` for that would state a fact
// about the role that nothing established - the role may well
// have the privilege. Reported as unknown instead.
const asked = Object.prototype.hasOwnProperty
    .call(result, "rolcreatedb");

const flag = (value) => (asked ? String(value === true) : "unknown");

console.log("  scratch-database privilege");
console.log(`    role         : ${result.user ?? "<unknown>"}`);
console.log(`    rolcreatedb  : ${flag(result.rolcreatedb)}`);
console.log(`    rolsuper     : ${flag(result.rolsuper)}`);

if (!asked) {
    console.log(
        "    (the role was never queried - see the reason below)");
}

if (result.ok) {

    console.log("");
    console.log("  PASS - this host can create and drop a scratch database.");
    console.log("");
    console.log("  The six repaired suites will execute rather than skip:");
    for (const s of SUITES) {
        console.log(`    node server/tests/${s}.js`);
    }
    console.log("");
    console.log("  Run server/tests/TestDatabaseBoundaryTest.js FIRST.");
    console.log("");

    process.exit(0);

}

// ---- not ready, and why ----
//
// Exit 2, not 1. Nothing has failed: the host is simply not yet
// able to run these suites, and that is the same code the suites
// themselves use when they skip for this reason.

console.log("");
console.log("  NOT READY - the scratch-database suites would SKIP.");
console.log("");
console.log(`    ${result.reason}`);
console.log("");
console.log("  This is not a test failure and not a regression. Until it");
console.log("  is resolved the six suites exit 2, which the runner reports");
console.log("  as SKIPPED - never as passing.");
console.log("");

process.exit(2);
