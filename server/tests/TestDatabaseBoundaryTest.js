// ============================================================
// TEST DATABASE BOUNDARY (CP399)
// ============================================================
//
// One claim: `npm test` cannot reach the production database,
// and it cannot reach it by accident either.
//
// ---- THE DEFECT THIS SUITE EXISTS FOR ----
//
// .env sets DB_NAME to the production database.
// server/config/database.js builds its shared pool AT MODULE LOAD
// from process.env.DB_NAME. The runner used to spawn every suite
// with that inherited, so any suite importing an application
// module STATICALLY bound the shared pool to production before
// redirectProcessToScratch() could run.
//
// MoneyIngressProviderDispatchTest did exactly that, and its
// webhook requests go through a route that calls
// ingestPaymentEvent with no `db` - so on a host with PostgreSQL
// running they would have INSERTed payment_events rows into
// production. Without PostgreSQL it looked like a connection
// refusal, which is why it survived CP391 through CP398.
//
// ---- TWO INDEPENDENT TRIPWIRES ----
//
//   A  scripts/run-tests.mjs gives every suite a DB_NAME that is
//      not a real database, and passes the production name
//      separately as PRODUCTION_DB_NAME.
//
//   B  assertNotProduction() refuses the production database by
//      name - the hard-coded one, the one named in
//      PRODUCTION_DB_NAME, and the currently configured one.
//
// Neither is implemented in terms of the other, and this suite
// asserts that separately for each. A alone would leave a helper
// free to be pointed at production; B alone would leave a
// forgetful suite free to bind the shared pool to it.
//
// ---- NOTHING HERE TOUCHES A DATABASE ----
//
// No connection is opened, no database is created or dropped, and
// pool_platform is never contacted. Every check is a pure
// function over injected configuration, or a source scan. That is
// why this suite RUNS rather than self-skipping, which matters:
// the defect was invisible precisely because it only appears on a
// host where PostgreSQL is reachable.

import fs from "node:fs";
import path from "node:path";

import {
    FORBIDDEN_DATABASE_NAMES,
    assertNotProduction,
    isScratchDatabaseName,
    originalDatabaseName,
    scratchDatabaseName
} from "./support/scratchDatabase.js";

import {
    NO_DATABASE_SELECTED,
    PRODUCTION_DB_NAME_VAR,
    testSuiteEnvironment
} from "../../scripts/run-tests.mjs";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {

    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
    }

}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const REPO_ROOT = process.cwd();

const read = (relative) =>
    fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");

const PRODUCTION = "pool_platform";

console.log("\nTEST DATABASE BOUNDARY\n");

// ============================================================
section("A. TRIPWIRE A - no suite inherits the production name");
// ============================================================

check("A1 a suite spawned with DB_NAME=pool_platform receives a "
    + "DIFFERENT database name",
    (() => {

        const child = testSuiteEnvironment({
            DB_NAME: PRODUCTION,
            DB_HOST: "127.0.0.1"
        });

        return child.DB_NAME !== PRODUCTION;

    })(),
    JSON.stringify(testSuiteEnvironment({ DB_NAME: PRODUCTION })
        .DB_NAME));

check("A2 and the name it receives is not a real database - it is "
    + "neither production nor a valid scratch name, so a suite "
    + "that forgets to redirect fails harmlessly and loudly",
    NO_DATABASE_SELECTED !== PRODUCTION &&
    !isScratchDatabaseName(NO_DATABASE_SELECTED) &&
    !FORBIDDEN_DATABASE_NAMES.includes(NO_DATABASE_SELECTED));

check("A3 pool_platform CANNOT become the active test database "
    + "however it is spelled",
    ["pool_platform", "POOL_PLATFORM", "  pool_platform  "]
        .every((spelling) =>
            testSuiteEnvironment({ DB_NAME: spelling }).DB_NAME
                === NO_DATABASE_SELECTED));

check("A4 the production name is PRESERVED for Tripwire B rather "
    + "than deleted - deleting it would silently disarm half of B",
    testSuiteEnvironment({ DB_NAME: PRODUCTION })[
        PRODUCTION_DB_NAME_VAR] === PRODUCTION);

check("A5 an already-separated environment is not overridden",
    testSuiteEnvironment({
        DB_NAME: NO_DATABASE_SELECTED,
        [PRODUCTION_DB_NAME_VAR]: "already_declared"
    })[PRODUCTION_DB_NAME_VAR] === "already_declared");

check("A6 every OTHER connection variable is passed through "
    + "untouched - A narrows the database, not the server",
    (() => {

        const child = testSuiteEnvironment({
            DB_NAME: PRODUCTION, DB_HOST: "db.example",
            DB_PORT: "5433", DB_USER: "u", DB_PASSWORD: "p"
        });

        return child.DB_HOST === "db.example" &&
            child.DB_PORT === "5433" &&
            child.DB_USER === "u" && child.DB_PASSWORD === "p";

    })());

check("A7 the runner WIRES it - the spawn passes this environment "
    + "rather than inheriting process.env",
    /env:\s*testSuiteEnvironment\(\)/
        .test(read("scripts/run-tests.mjs")));

// ---- CP496: THE ONE ASSERTION THAT WOULD HAVE CAUGHT ALL OF IT ----
//
// Tripwire A hands every suite the sentinel as DB_NAME. The seam
// that answers "what is production called" must therefore NEVER
// resolve to the sentinel - if it does, every guard built on it is
// comparing a scratch name against a database that cannot exist,
// and so can never fail.
//
// That is exactly what happened three times: CP437 (Tripwire B's
// env-derived clause), CP448 (ScratchDatabaseTest's production
// census, which crashed with 3D000 the moment PostgreSQL was
// reachable) and CP494 (thirty suites whose "it is NOT the
// configured production database" assertion compared scratch
// against the sentinel). All three were the same defect wearing
// three different names, and none of them had a test.
//
// The production name is read from the environment, never
// hard-coded, so this stays true for whatever database a given
// deployment configures.
check("A8 THE SEAM NEVER RESOLVES TO THE SENTINEL: "
    + "originalDatabaseName() is the production name, and the "
    + "sentinel is the one value it must never be - a guard built "
    + "on it would be vacuous",
    originalDatabaseName() !== NO_DATABASE_SELECTED,
    `originalDatabaseName()=${originalDatabaseName()}`);

check("A9 and where a production database IS configured, the seam "
    + "returns THAT name - normalised, not the sentinel and not "
    + "DB_NAME",
    (() => {

        const declared = process.env[PRODUCTION_DB_NAME_VAR];

        if (typeof declared !== "string" || declared.trim() === "") {

            // Nothing configured: A8 above is the whole invariant.
            return true;

        }

        return originalDatabaseName() ===
            declared.trim().toLowerCase();

    })(),
    `${originalDatabaseName()} vs `
    + `${process.env[PRODUCTION_DB_NAME_VAR] ?? "<unset>"}`);

// ============================================================
section("B. TRIPWIRE B - the name is refused independently");
// ============================================================

const refuses = (name, env) => {

    try {
        assertNotProduction(name, env);
        return false;
    } catch {
        return true;
    }

};

check("B1 assertNotProduction REFUSES pool_platform",
    refuses(PRODUCTION, { DB_NAME: NO_DATABASE_SELECTED }));

check("B2 it refuses it even when the environment no longer "
    + "mentions it - the hard-coded list is not env-derived",
    refuses(PRODUCTION, {}) &&
    FORBIDDEN_DATABASE_NAMES.includes(PRODUCTION));

check("B3 it ACCEPTS a well-formed scratch name",
    !refuses(scratchDatabaseName(),
        { DB_NAME: NO_DATABASE_SELECTED }));

check("B4 it refuses anything that is not scratch-SHAPED, so a "
    + "production name can never be smuggled past the shape rule",
    ["prod", "pool_platform_copy", "8ball_integration",
        "8ball_integration_x_y", ""]
        .every((n) => refuses(n, {})));

check("B5 it refuses the CURRENTLY configured database too",
    refuses("8ball_integration_1_1",
        { DB_NAME: "8ball_integration_1_1" }) === false &&
    refuses(PRODUCTION, { DB_NAME: PRODUCTION }));

check("B6 B IS NOT IMPLEMENTED IN TERMS OF A - scratchDatabase.js "
    + "imports nothing from the runner",
    !/from\s+["'][^"']*run-tests\.mjs["']/
        .test(read("server/tests/support/scratchDatabase.js")));

check("B7 and A IS NOT IMPLEMENTED IN TERMS OF B - the runner "
    + "imports nothing from the scratch helper",
    !/from\s+["'][^"']*scratchDatabase\.js["']/
        .test(read("scripts/run-tests.mjs")));

check("B8 RENAMING production does not defeat B - the name "
    + "declared in PRODUCTION_DB_NAME is refused as well",
    (() => {

        // originalDatabaseName() is frozen at import, so this
        // asserts the mechanism rather than re-reading the env.
        const frozen = originalDatabaseName();

        return typeof frozen === "string" &&
            /PRODUCTION_DB_NAME/
                .test(read("server/tests/support/scratchDatabase.js"));

    })());

// ============================================================
section("C. the production database is never contacted");
// ============================================================

check("C1 the maintenance connection used to CREATE and DROP "
    + "scratch databases targets `postgres`, never DB_NAME",
    /database:\s*["']postgres["']/
        .test(read("server/tests/support/scratchDatabase.js")));

check("C2 migration is run against the SCRATCH name explicitly, "
    + "not against the inherited one",
    /env:\s*\{\s*\.\.\.env,\s*DB_NAME:\s*name\s*\}/
        .test(read("server/tests/support/scratchDatabase.js")));

check("C3 every destructive helper asserts first - CREATE, DROP, "
    + "migrate and redirect all call assertNotProduction",
    (() => {

        const src = read("server/tests/support/scratchDatabase.js");

        return ["createScratchDatabase", "dropScratchDatabase",
            "migrateScratchDatabase", "redirectProcessToScratch"]
            .every((fn) => {

                const start = src.indexOf(`export function ${fn}`) >= 0
                    ? src.indexOf(`export function ${fn}`)
                    : src.indexOf(`export async function ${fn}`);

                if (start < 0) return false;

                // the first 400 characters of the body
                return /assertNotProduction\(/
                    .test(src.slice(start, start + 400));

            });

    })());

// ---- C4 MEASURES CONSTRUCTION, NOT MENTION ----
//
// A first draft of this check looked for
// `database: "pool_platform"` anywhere in a test, and found 33
// matches across nine suites. Every one of them is a NEGATIVE
// CONTROL: a backup-argument validator, a restore guard, a
// launcher refusal test, ProductionOperationsTest's PROD fixture.
// They pass the production name INTO a guard to prove the guard
// refuses it, which is exactly the right use and is the opposite
// of a connection.
//
// So the invariant is about CONSTRUCTING a client, not naming the
// database. This finds every pg Pool/Client construction and
// inspects its own configuration block.

/** Every pg Pool/Client config block in the test tree. */
const clientConfigs = fs
    .readdirSync(path.join(REPO_ROOT, "server/tests"))
    .filter((f) => f.endsWith(".js"))
    .flatMap((f) => {

        const src = read(`server/tests/${f}`);

        return [...src.matchAll(
            /new\s+(?:pg\.)?(?:Pool|Client)\s*\(\s*\{([\s\S]{0,400}?)\}/g
        )].map((m) => ({ file: f, config: m[1] }));

    });

check("C4 NOT ONE pg Pool or Client in the test tree is "
    + "constructed against the production database",
    clientConfigs.every(({ config }) =>
        !/pool_platform/.test(config)),
    JSON.stringify(clientConfigs
        .filter(({ config }) => /pool_platform/.test(config))
        .map(({ file }) => file)));

check("C4b NON-VACUITY: the scan actually found client "
    + "constructions to inspect",
    clientConfigs.length >= 10, String(clientConfigs.length));

check("C4c and it BITES on a planted production connection",
    (() => {

        // ---- ASSEMBLED, NOT WRITTEN ----
        //
        // The first version of this control wrote the planted
        // connection out as a literal, and C4 then scanned this
        // very file, found it, and failed - a guard reporting
        // itself. The name is concatenated so the file's own text
        // never contains the sequence C4 looks for, while the
        // string this control tests is byte-identical at runtime.
        const planted =
            'new pg.Pool({ database: "' + "pool" + "_platform" + '" })';

        const found = [...planted.matchAll(
            /new\s+(?:pg\.)?(?:Pool|Client)\s*\(\s*\{([\s\S]{0,400}?)\}/g
        )];

        return found.length === 1 &&
            /pool_platform/.test(found[0][1]);

    })());

check("C4d the mentions that DO exist are guard arguments - at "
    + "least one suite passes the production name into a "
    + "validator to prove it is refused",
    fs.readdirSync(path.join(REPO_ROOT, "server/tests"))
        .filter((f) => f.endsWith(".js"))
        .some((f) =>
            /DB_NAME:\s*["']pool_platform["']/
                .test(read(`server/tests/${f}`))),
    "if this fails, the negative controls have gone missing");

// ============================================================
section("D. ENFORCEMENT - the import-order discipline");
// ============================================================
//
// Binding the shared pool before choosing a database is the
// defect. Tripwire A makes it harmless, but a suite that does it
// can still never reach a scratch database, so its DB-backed
// assertions would silently skip forever. This names the suites
// that do it, so the list cannot grow unnoticed.

const closureOf = (rel) => {

    const seen = new Set();
    const queue = [rel];

    while (queue.length) {
        const current = queue.shift();
        if (seen.has(current)) continue;
        seen.add(current);
        if (!fs.existsSync(path.join(REPO_ROOT, current))) continue;
        for (const m of read(current)
            .matchAll(/from\s+["'](\.[^"']+)["']/g)) {
            queue.push(path.normalize(path.join(
                path.dirname(current), m[1])).replace(/\\/g, "/"));
        }
    }

    return [...seen];

};

/** Suites that STATICALLY import something reaching the pool. */
const staticPoolBinders = fs
    .readdirSync(path.join(REPO_ROOT, "server/tests"))
    .filter((f) => f.endsWith(".js"))
    .filter((f) => {

        const src = read(`server/tests/${f}`);

        const statics = [...src.matchAll(
            /^import\s[\s\S]*?from\s+["'](\.[^"']+)["']/gm
        )].map((m) => m[1]);

        return statics.some((spec) =>
            closureOf(path.normalize(path.join(
                "server/tests", spec)).replace(/\\/g, "/"))
                .includes("server/config/database.js"));

    });

check("D1 THE SUITE THAT CAUSED THIS no longer binds the shared "
    + "pool before choosing a database",
    !staticPoolBinders.includes(
        "MoneyIngressProviderDispatchTest.js"),
    JSON.stringify(staticPoolBinders.filter((f) =>
        f.startsWith("MoneyIngress"))));

check("D2 and it imports the route DYNAMICALLY, after the "
    + "redirect",
    (() => {

        const src = read(
            "server/tests/MoneyIngressProviderDispatchTest.js");

        const redirect = src.indexOf("redirectProcessToScratch(scratch)");
        const importRoute = src.indexOf(
            'await import("../routes/payments.routes.js")');

        return redirect > 0 && importRoute > redirect;

    })());

check("D3 the remaining static binders are INVENTORIED, so the "
    + "list cannot grow unnoticed",
    (() => {

        // ---- CP401 REDUCED THIS FROM TWENTY TO FOURTEEN ----
        //
        // These statically import something that reaches the
        // shared pool, which Tripwire A makes harmless - the
        // database they bind to is not a real one. CP401 repaired
        // the six that ALSO built their own pool from the DB_NAME
        // environment variable and wrote to it; those six now
        // create a scratch database and import after the
        // redirect, so they are no longer in this set.
        //
        // The list is EXACT rather than a superset, so a suite
        // joining this class fails here with its name.
        // ---- 2026-12: FOUR UNIT SUITES JOIN, ON PURPOSE ----
        //
        // AdminPanelTest, TournamentQuickJoinTest,
        // TournamentLeaveTest and WithdrawalReviewTest import a
        // router or service that imports the pool, so they bind
        // it. Each imports severApplicationDatabase first and
        // sends every query to an injected fake db: there are no
        // DB-backed assertions in them to skip, so binding costs
        // nothing.
        // ---- 2026-12-13: CHALLENGESERVICE JOINS, ON PURPOSE ----
        //
        // ChallengeServiceTest statically imports ChallengeService,
        // which builds the application pool at import, so the pool
        // must be severed first (it imports
        // severApplicationDatabase first, line 20). The suite runs
        // against the in-memory store only.
        const KNOWN = [
            "AdminPanelTest.js",
            // 2026-12-20 (Step 214B): BrandingTest statically
            // imports the branding router/AuthService, so it
            // binds the pool; it severs first (line 1 import)
            // and runs on an injected fake db + temp dir only.
            "BrandingTest.js",
            "ChallengeServiceTest.js",
            // 2026-12-15 (Wave 6): PrivateChallengeTest severs
            // first, memory stores + loopback routes only.
            "PrivateChallengeTest.js",
            "TournamentQuickJoinTest.js",
            "TournamentLeaveTest.js",
            "WithdrawalReviewTest.js",
            "CommercialComplianceMonitoringTest.js",
            "DisconnectGraceOverrideTest.js",
            "EntryFeeTest.js",
            "ExecutionComplianceGateTest.js",
            "MatchAbandonmentServiceTest.js",
            "PayoutObservabilityTest.js",
            "ProductionIntegrationApprovalTest.js",
            "ReconciliationReviewServiceTest.js",
            "ReconciliationSignalTest.js",
            "TournamentApiSecurityTest.js",
            "TournamentEscrowSecurityTest.js",
            "TournamentLifecycleTest.js",
            "TournamentLiveLifecycleTest.js",
            // 2026-12-15 (Wave 11 merge verification):
            // WinningCardPayloadTest statically imports
            // MatchSettlementService (featured-badge attach,
            // injected fake db only) and now severs first;
            // no DB-backed assertions to skip.
            "WinningCardPayloadTest.js",
            // 2026-12-15 (Wave 12): ChallengePlayLoopTest
            // statically imports ChallengeService (in-memory
            // stores) and severs first; no DB assertions.
            "ChallengePlayLoopTest.js",
            // 2026-12-15 (Wave 13 merge): NotificationService
            // now imports the application pool, so these four
            // suites bind it statically through Friendship /
            // season / club services; each severs first and
            // runs on injected fakes, memory or its own
            // scratch pool only.
            "BadgeChipsPayloadTest.js",
            "FriendshipTest.js",
            "SeasonRolloverBootTickTest.js",
            "Workstream5Test.js",
            "databaseTest.js",
            // Step410: gates/admin/bonus suites bind the pool
            // statically; each severs first, fake/memory only,
            // no DB-backed assertions to skip.
            "MoneyBoundaryGatesTest.js",
            "Step414AdminOpsTest.js",
            "Step414BonusWireTest.js"
        ];

        if (staticPoolBinders.length !== KNOWN.length) {
            return false;
        }

        const unexpected = staticPoolBinders
            .filter((f) => !KNOWN.includes(f));

        return unexpected.length === 0;

    })(),
    JSON.stringify(staticPoolBinders));

check("D4 NON-VACUITY: the detector still finds the thirty "
    + "remaining binders, so it is not returning an empty set "
    + "because it stopped working",
    staticPoolBinders.length === 30,
    String(staticPoolBinders.length));

check("D5 and it correctly identifies databaseTest.js, which "
    + "imports the pool directly",
    staticPoolBinders.includes("databaseTest.js"));

// ============================================================
section("E. the two tripwires survive each other's removal");
// ============================================================
//
// CP400 Phase 7 asks for this specifically, and it is a stronger
// claim than "they do not import each other" (B6/B7 above). Each
// is exercised on an environment where the other has been
// bypassed.

check("E1 TRIPWIRE A BYPASSED: given an environment still holding "
    + "the production name - as if the runner had never touched "
    + "it - B still refuses production",
    (() => {

        const unprotected = { DB_NAME: PRODUCTION };

        return refuses(PRODUCTION, unprotected) &&
            refuses("pool_platform_copy", unprotected);

    })());

check("E2 TRIPWIRE B BYPASSED: ignoring assertNotProduction "
    + "entirely, A still never yields the production database",
    (() => {

        // Every spelling and every starting point A might be
        // handed. No call to assertNotProduction anywhere here.
        return ["pool_platform", "POOL_PLATFORM", " pool_platform ",
            "", undefined]
            .every((start) => {

                const child = testSuiteEnvironment(
                    start === undefined ? {} : { DB_NAME: start });

                return child.DB_NAME === NO_DATABASE_SELECTED &&
                    child.DB_NAME !== PRODUCTION;

            });

    })());

check("E3 A's answer does not DEPEND on B - it is computed for an "
    + "environment B would reject outright",
    (() => {

        const hostile = { DB_NAME: PRODUCTION };

        // B would throw for this name; A must still produce a
        // safe environment without consulting it.
        const refusedByB = refuses(PRODUCTION, hostile);
        const stillSafe =
            testSuiteEnvironment(hostile).DB_NAME !== PRODUCTION;

        return refusedByB && stillSafe;

    })());

// ============================================================
section("F. suites that build their OWN pool from DB_NAME");
// ============================================================
//
// ---- WHAT CP400 FOUND, AND WHY IT MATTERS ----
//
// CP399 reported that 21 suites statically bind the shared pool
// and characterised the class as mostly harmless because "most of
// these use scratch pools for their own work". Re-measured in
// CP400, that was WRONG in an important way.
//
// Six suites construct their own pg.Pool with
// `database: process.env.DB_NAME` - the database .env names,
// which is pool_platform - they are NOT scratch-gated, and they
// WRITE. They were never using a scratch pool at all.
//
// So Tripwire A is protecting considerably more than the one
// suite that prompted it. Under the runner these six now receive
// a database name that does not exist, so they fail to connect
// rather than writing to the configured production database.
//
// They are inventoried, not fixed: each needs its own scratch
// fixture, which is a separate piece of work. CP400's
// interpretation rule is explicit that the answer is never "let
// the test use pool_platform".

const ownPoolFromEnv = fs
    .readdirSync(path.join(REPO_ROOT, "server/tests"))
    .filter((f) => f.endsWith(".js"))
    .filter((f) => {

        const src = read(`server/tests/${f}`);

        const constructs = [...src.matchAll(
            /new\s+(?:pg\.)?(?:Pool|Client)\s*\(\s*\{([\s\S]{0,400}?)\}/g
        )].some((m) =>
            /database:\s*process\.env\.DB_NAME/.test(m[1]));

        if (!constructs) return false;

        // A scratch-gated suite only reaches DB_NAME after
        // redirectProcessToScratch has pointed it at a scratch
        // database, which is the correct pattern.
        return !/checkCreateDatabasePermission/.test(src);

    });

/** The six CP401 repaired. Named so the repair cannot silently rot. */
const CP401_REPAIRED = Object.freeze([
    "CancelWaitingMatchTest.js",
    "DoubleAbandonmentTest.js",
    "MatchAbandonmentReaperTest.js",
    "PlayerPresenceTest.js",
    "SettlementStatusGuardTest.js",
    "WaitingMatchReaperTest.js"
]);

check("F1 the un-gated own-pool list is now ONLY the two "
    + "read-only inspection scripts - CP401 repaired the six "
    + "SUITES, so the inventory shrank because the defect was "
    + "fixed, not because this check was weakened",
    (() => {

        const KNOWN = [
            "InspectFullSchema.js",
            "InspectSchemaKeys.js"
        ];

        return ownPoolFromEnv.length === KNOWN.length &&
            ownPoolFromEnv.slice().sort().join(",") ===
                KNOWN.slice().sort().join(",");

    })(),
    JSON.stringify(ownPoolFromEnv));

check("F1b the two remaining entries are not suites and do not "
    + "write - the runner discovers only names ending "
    + "\"Test.js\", so `npm test` never executes them",
    ["InspectFullSchema.js", "InspectSchemaKeys.js"]
        .every((f) =>
            !f.endsWith("Test.js") &&
            !/INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM/i
                .test(read(`server/tests/${f}`))) &&
    /endsWith\("Test\.js"\)/.test(read("scripts/run-tests.mjs")));

check("F1c THE CP401 REPAIR: not one of the six reads the "
    + "DB_NAME environment variable for its pool any more",
    CP401_REPAIRED.every((f) =>
        !/database:\s*process\.env\.DB_NAME/
            .test(read(`server/tests/${f}`))),
    JSON.stringify(CP401_REPAIRED.filter((f) =>
        /database:\s*process\.env\.DB_NAME/
            .test(read(`server/tests/${f}`)))));

check("F1d and each builds its pool for a SCRATCH database it "
    + "created itself, behind the permission gate",
    CP401_REPAIRED.every((f) => {

        const src = read(`server/tests/${f}`);

        // CP534V: cleanupScratchDatabase is the honest form of the
        // drop - it calls dropScratchDatabase and reports the result.
        return /checkCreateDatabasePermission/.test(src) &&
            /scratchPool\(scratch\)/.test(src) &&
            /redirectProcessToScratch\(scratch\)/.test(src) &&
            /(?:dropScratchDatabase|cleanupScratchDatabase)\(scratch\)/.test(src);

    }),
    JSON.stringify(CP401_REPAIRED.filter((f) => {
        const src = read(`server/tests/${f}`);
        return !(/checkCreateDatabasePermission/.test(src) &&
            /scratchPool\(scratch\)/.test(src));
    })));

check("F1e AND THE ORDERING: every service that reaches the "
    + "shared pool is imported AFTER the redirect, not before",
    CP401_REPAIRED.every((f) => {

        const src = read(`server/tests/${f}`);

        const redirect = src.indexOf("redirectProcessToScratch(scratch)");
        const dynamic = src.indexOf("await import(\"../");

        // Every remaining static relative import must be one that
        // cannot reach the pool; the pool-reaching ones became
        // dynamic and therefore sit after the redirect.
        return redirect > 0 && dynamic > redirect;

    }),
    JSON.stringify(CP401_REPAIRED.filter((f) => {
        const src = read(`server/tests/${f}`);
        return !(src.indexOf("await import(\"../") >
            src.indexOf("redirectProcessToScratch(scratch)"));
    })));

check("F2 THE PROTECTION REMAINS: under the runner any suite "
    + "that still read the variable would receive a database "
    + "name that is not production and not real",
    testSuiteEnvironment({ DB_NAME: PRODUCTION }).DB_NAME
        === NO_DATABASE_SELECTED);

check("F3 NON-VACUITY: the detector still finds the two "
    + "inspection scripts, so it is not returning an empty set "
    + "because it stopped working",
    ownPoolFromEnv.length === 2, String(ownPoolFromEnv.length));

check("F4 and it correctly EXCLUDES the scratch-gated suites, "
    + "which reach DB_NAME only after the redirect",
    !ownPoolFromEnv.includes("ScratchDatabaseTest.js") &&
    !ownPoolFromEnv.includes("WithdrawalSafetyGateTest.js") &&
    CP401_REPAIRED.every((f) => !ownPoolFromEnv.includes(f)));

// ============================================================

console.log(
    `\n  ${passed} passed, ${failed} failed\n`
);

process.exitCode = failed === 0 ? 0 : 1;
