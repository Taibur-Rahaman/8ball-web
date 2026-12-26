// Run: node server/tests/ApplicationPoolSeveranceTest.js
//
// ============================================================
// CP534X.31: NO SUITE BUILDS ITS APPLICATION POOL FROM .env
// ============================================================
//
// server/config/database.js builds the application pool from DB_* the
// moment it is first imported, and the runner hands every suite .env's
// DB_HOST/PORT/USER/PASSWORD. A suite that reaches that module without a
// scratch database (whose redirect replaces DB_*) or the CP534X.26C
// stand-in therefore holds a pool for .env's server: no current path
// queries it, but any future one would connect there with real
// credentials. Seventeen suites did. They now import the sever first.
//
//   R1  THE WHOLE TREE: every runner-discovered suite whose import
//       closure reaches config/database.js - literal, dynamic,
//       query-string dynamic or re-exported - must import
//       severApplicationDatabase.js before any relative or dynamic
//       import, unless it creates a scratch database (or a live
//       scratch) or injects the stand-in. A STATIC chain to the module
//       needs the sever even with a scratch database: the pool exists
//       before any redirect.
//   R2  THE CHILDREN: the helpers that boot the server or import its
//       modules in a child spread SEVERED_CONNECTION over the inherited
//       environment, beneath their own overrides.
//
// Source-level contracts over the SAVED files, each shown to bite on
// mutants of them. No database, no network, no child process.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { importsOf } from "./support/seamAudit.js";
import { maskSource } from "./support/scratchLifecycleAudit.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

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

const section = (title) => console.log(`\n  -- ${title} --`);

console.log("\nAPPLICATION POOL SEVERANCE - CP534X.31\n");

// The runner's own suite directories (scripts/run-tests.mjs TEST_DIRS).
// Wave 16 (2026-12-15): + src/game3d/balls/tests, mirroring the
// runner - CueBallDotsTest was orphaned outside every TEST_DIR.
const TEST_DIRS = ["server/tests", "src/game3d/tests", "src/game3d/balls/tests", "src/game3d/network/tests",
    "src/game3d/ui/tests", "src/network/tests", "src/match/tests",
    "src/game3d/table/tests", "src/ranking/tests", "src/tournament/tests"];
const APP_DB = "server/config/database.js";
const SEVER = "./support/severApplicationDatabase.js";
const STATIC_KINDS = new Set(["from", "bare", "reexport"]);

// A dynamic import whose argument STARTS with a relative literal -
// `import("../routes/x.js?dev=" + Date.now())` - is unprovable to
// importsOf, but its target is plain: the literal, without the query.
const QUERIED_DYNAMIC = /\bimport\(\s*["'](\.\.?\/[^"'?]+)(?:\?[^"']*)?["']\s*\+/g;

const depsCache = new Map();
const depsOf = (rel, source) => {
    if (source === undefined && depsCache.has(rel)) return depsCache.get(rel);
    let text = source;
    if (text === undefined) {
        try { text = read(rel); } catch { text = ""; }
    }
    const found = importsOf(text).specifiers.map((s) => ({ spec: s.spec, kind: s.kind }));
    for (const m of text.matchAll(QUERIED_DYNAMIC)) found.push({ spec: m[1], kind: "dynamic" });
    const deps = [];
    for (const { spec, kind } of found) {
        if (!spec.startsWith("./") && !spec.startsWith("../")) continue;
        let target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec.split(/[?#]/)[0]));
        if (!/\.m?js$/.test(target) && exists(`${target}.js`)) target += ".js";
        deps.push({ target, kind });
    }
    if (source === undefined) depsCache.set(rel, deps);
    return deps;
};
const reaches = (rel, source, kinds = null) => {
    const seen = new Set([rel]);
    const queue = depsOf(rel, source).filter((d) => !kinds || kinds.has(d.kind)).map((d) => d.target);
    while (queue.length) {
        const file = queue.shift();
        if (seen.has(file)) continue;
        seen.add(file);
        if (file === APP_DB) return true;
        for (const d of depsOf(file)) {
            if (!kinds || kinds.has(d.kind)) queue.push(d.target);
        }
    }
    return false;
};

/** The rule, for one suite's source. */
const verdict = (rel, source) => {
    const code = maskSource(source);
    const specs = importsOf(source).specifiers;
    const scratch = /\b(createScratchDatabase|withScratchDatabase|openLiveScratch)\s*\(/.test(code);
    const injects = specs.some((s) => /injectRejectingDatabase\.js$/.test(s.spec));
    const anyReach = reaches(rel, source);
    const staticReach = reaches(rel, source, STATIC_KINDS);
    const governed = !injects && ((anyReach && !scratch) || staticReach);
    const severAt = specs.findIndex((s) => (s.spec === SEVER ||
        s.spec.endsWith("/server/tests/support/severApplicationDatabase.js")) &&
        s.kind === "bare");
    const before = severAt < 0 ? [] : specs.slice(0, severAt);
    const severedFirst = severAt >= 0 &&
        before.every((s) => !s.spec.startsWith(".") && s.kind !== "dynamic");
    return { governed, severedFirst, scratch, injects, anyReach, staticReach };
};

const suites = [];
for (const dir of TEST_DIRS) {
    if (!exists(dir)) continue;
    for (const name of fs.readdirSync(path.join(ROOT, dir)).sort()) {
        if (name.endsWith("Test.js") && name !== "databaseTest.js") suites.push(`${dir}/${name}`);
    }
}

// ============================================================
section("R1. every suite that can reach the application pool severs it first");
// ============================================================
const SEVERED_IN_CP534X31 = ["DevMoneyEndpointAuthTest", "DisconnectGraceOverrideTest",
    "EntryFeeTest", "MatchAbandonmentServiceTest", "MatchApiSecurityTest",
    "PayoutFoundationTest", "PayoutObservabilityTest", "PoolLifecycleTest",
    "ProductionIntegrationApprovalTest", "ProductionOperationsTest",
    "ProfileApiSecurityTest", "ReconciliationReviewServiceTest",
    "ReconciliationSignalTest", "WalletApiSecurityTest", "WebhookSignatureTest",
    "WorkerLifecycleTest", "TournamentApiSecurityTest"]
    .map((n) => `server/tests/${n}.js`);
{
    const results = suites.map((rel) => ({ rel, ...verdict(rel, read(rel)) }));
    const governed = results.filter((r) => r.governed);
    const offenders = governed.filter((r) => !r.severedFirst).map((r) => r.rel);

    check(`R1 of ${suites.length} discovered suites, every one of the ` +
        `${governed.length} that can reach config/database.js without a ` +
        "scratch database or the stand-in - or that reaches it STATICALLY - " +
        "imports the sever before any relative or dynamic import",
        suites.length > 200 && offenders.length === 0, JSON.stringify(offenders));

    // CP534X.33: MatchApiSecurityTest's 11a/11b DO reach the pool, so it
    // now injects the stand-in (whose call record they assert) - which
    // takes it out of the governed set. It must still sever first.
    const MOVED_TO_STAND_IN = "server/tests/MatchApiSecurityTest.js";
    check("R1b NON-VACUITY: the governed set holds the suites severed in " +
        "CP534X.31 and the five that already were - and the ones that " +
        "inject the CP534X.26C stand-in are exempt, not missed: the two " +
        "before, and MatchApiSecurityTest since CP534X.33, which still " +
        "imports the sever first",
        SEVERED_IN_CP534X31.filter((rel) => rel !== MOVED_TO_STAND_IN)
            .every((rel) => governed.some((g) => g.rel === rel)) &&
            results.some((r) => r.rel === MOVED_TO_STAND_IN &&
                r.injects && !r.governed && r.severedFirst) &&
            ["TournamentEscrowSecurityTest", "TournamentLifecycleTest",
                "TournamentLiveLifecycleTest", "CommercialComplianceMonitoringTest",
                "ExecutionComplianceGateTest"]
                .every((n) => governed.some((g) => g.rel === `server/tests/${n}.js`)) &&
            ["OperationalMetricsLiveTest", "MoneyIngressProviderDispatchTest"]
                .every((n) => results.some((r) => r.rel === `server/tests/${n}.js` &&
                    r.injects && !r.governed)),
        JSON.stringify(governed.map((g) => path.basename(g.rel))));

    check("R1c and a scratch suite reached only DYNAMICALLY (redirected before " +
        "it loads the module) is correctly NOT governed",
        results.some((r) => r.scratch && r.anyReach && !r.staticReach && !r.governed));

    // ---- mutants: the old behaviour, and the ways back to it ----
    const SEVER_LINE = "import \"./support/severApplicationDatabase.js\";\n";
    const entryFee = read("server/tests/EntryFeeTest.js");
    const grace = read("server/tests/DisconnectGraceOverrideTest.js");
    const devMoney = read("server/tests/DevMoneyEndpointAuthTest.js");
    const firstRelative = (src) => {
        const lines = src.split("\n");
        const at = lines.findIndex((l, i) => i > 0 && /^\} from "\.\.\//.test(l));
        return at;
    };
    const mutants = {
        "the sever removed (the pre-CP534X.31 EntryFeeTest)":
            ["server/tests/EntryFeeTest.js", entryFee.replace(SEVER_LINE, "")],
        "the sever moved after a static application import":
            ["server/tests/DisconnectGraceOverrideTest.js", (() => {
                const without = grace.replace(SEVER_LINE, "");
                const lines = without.split("\n");
                const at = firstRelative(without);
                if (at < 0) return grace;
                lines.splice(at + 1, 0, SEVER_LINE.trimEnd());
                return lines.join("\n");
            })()],
        "the sever removed where only a QUERY-STRING dynamic import reaches it":
            ["server/tests/DevMoneyEndpointAuthTest.js", devMoney.replace(SEVER_LINE, "")],
        "a NEW suite that dynamically imports a service, unsevered":
            ["server/tests/NewlyAddedTest.js",
                "const svc = await import(\"../services/AuthService.js\");\nconsole.log(svc);\n"]
    };
    const original = (rel) => (exists(rel) ? read(rel) : "");
    const outcome = Object.entries(mutants).map(([name, [rel, src]]) => {
        const v = verdict(rel, src);
        return { name, applied: src !== original(rel), caught: v.governed && !v.severedFirst };
    });
    check("R1d ...and it BITES on the sever removed, moved after a static " +
        "application import, removed where only a query-string dynamic import " +
        "reaches the module, and on a NEW unsevered suite",
        outcome.every((o) => o.applied && o.caught), JSON.stringify(outcome));
}

// ============================================================
section("R2. children that boot or import the server inherit no .env server");
// ============================================================
{
    // file -> how many times the inherited environment must be severed
    const SITES = {
        "server/tests/TestOverrideProductionGateTest.js":
            [/\.\.\.process\.env,\s*\.\.\.SEVERED_CONNECTION,\s*DB_NAME:/g, 1],
        "server/tests/EnvironmentGatingTest.js":
            [/\{ \.\.\.process\.env, \.\.\.SEVERED_CONNECTION, \.\.\.extraEnv \}/g, 2],
        "server/tests/ProductionGateTest.js":
            [/\{ \.\.\.process\.env, \.\.\.SEVERED_CONNECTION \}/g, 1],
        "server/tests/ProductionSecurityGateTest.js":
            [/\{ \.\.\.process\.env, \.\.\.SEVERED_CONNECTION, \.\.\.env \}/g, 1],
        "server/tests/ControlPlaneRecoveryLongRunTest.js":
            [/\{ \.\.\.process\.env, \.\.\.SEVERED_CONNECTION,/g, 1]
    };
    const bareSpread = /\{\s*\.\.\.process\.env\s*(?:,\s*\.\.\.extraEnv\s*)?\}|\.\.\.process\.env,\s*(?!\.\.\.SEVERED_CONNECTION)\s*DB_NAME:/;
    const siteOk = (src, [pattern, count]) =>
        (maskSource(src).match(pattern) || []).length === count &&
        !bareSpread.test(maskSource(src)) &&
        /import \{ SEVERED_CONNECTION \} from "\.\/support\/disposableDatabase\.js";/.test(src);
    const results = Object.entries(SITES).map(([rel, rule]) => ({ rel, ok: siteOk(read(rel), rule) }));
    check("R2 every helper that starts the production or development entry, " +
        "or imports the server's modules, in a child severs the environment it " +
        "passes on - SEVERED_CONNECTION beneath the test's own overrides",
        results.every((r) => r.ok), JSON.stringify(results.filter((r) => !r.ok)));

    const gate = read("server/tests/TestOverrideProductionGateTest.js");
    const gating = read("server/tests/EnvironmentGatingTest.js");
    const prodGate = read("server/tests/ProductionGateTest.js");
    const childMutants = {
        "the production boot inherits .env again (pre-CP534X.31)":
            [gate.replace("        ...SEVERED_CONNECTION,\n", ""), SITES["server/tests/TestOverrideProductionGateTest.js"]],
        "one EnvironmentGating helper unsevered":
            [gating.replace("{ ...process.env, ...SEVERED_CONNECTION, ...extraEnv }",
                "{ ...process.env, ...extraEnv }"), SITES["server/tests/EnvironmentGatingTest.js"]],
        "the ProductionGate child unsevered":
            [prodGate.replace("{ ...process.env, ...SEVERED_CONNECTION }", "{ ...process.env }"),
                SITES["server/tests/ProductionGateTest.js"]],
        "the severed values spread ABOVE process.env (overridden by it)":
            [gating.split("{ ...process.env, ...SEVERED_CONNECTION, ...extraEnv }")
                .join("{ ...SEVERED_CONNECTION, ...process.env, ...extraEnv }"),
                SITES["server/tests/EnvironmentGatingTest.js"]]
    };
    const outcome = Object.entries(childMutants).map(([name, [src, rule]]) =>
        ({ name, caught: siteOk(src, rule) === false }));
    check("R2b ...and it BITES on the production boot inheriting .env again, an " +
        "unsevered helper, an unsevered ProductionGate child, and the severed " +
        "values placed where process.env would override them",
        outcome.every((o) => o.caught), JSON.stringify(outcome));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);
