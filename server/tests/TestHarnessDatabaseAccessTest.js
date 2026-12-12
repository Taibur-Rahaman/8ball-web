// ============================================================
// TEST HARNESS DATABASE ACCESS (CP534T)
// ============================================================
//
// CP534S made the scratch harness refuse anything but a verified
// disposable server. CP534T closes the paths that went AROUND it:
//
//   D. production censuses - suites that opened the production
//      database with the application's credentials to count rows
//   E. direct pools - suites and support modules that built their
//      own pg Pool/Client from process.env.DB_*, which .env fills
//      with the application's server and role
//   F. import-time pools - suites whose static imports built the
//      APPLICATION pool from .env before any guard could run
//   G. live sections - suites that queried that application pool
//   H. children - launchers that swapped DB_NAME and kept .env's
//      server, role and password
//   I. evidence - the replacement for the census
//   J. skips - suites that reported unrun assertions as passes
//
// ---- NO DATABASE, BY CONSTRUCTION ----
// The opt-in is DELETED from this process's environment before
// anything else runs, so nothing here can be granted a connection
// even if the invoking shell set one. pg.Client's connect is
// replaced by a recorder around the one helper call that could
// reach it. The only children spawned are refused before they
// import anything that connects, and they get no opt-in either.
//
// Run: node server/tests/TestHarnessDatabaseAccessTest.js

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import pg from "pg";

import {
    DISPOSABLE_KEYS,
    DISPOSABLE_OPT_IN,
    PROHIBITED_PORTS,
    SEVERED_CONNECTION
} from "./support/disposableDatabase.js";
import {
    assertProcessOnDisposableServer,
    disposableChildEnv,
    disposableConnection,
    scratchConnectionProof
} from "./support/scratchDatabase.js";
import { openLiveScratch } from "./support/liveScratch.js";
import { importsOf } from "./support/seamAudit.js";
import { maskSource } from "./support/scratchLifecycleAudit.js";

for (const key of DISPOSABLE_KEYS) {
    delete process.env[key];
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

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

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const listJs = (dir) => fs.readdirSync(path.join(ROOT, dir))
    .filter((f) => f.endsWith(".js") || f.endsWith(".mjs"))
    .map((f) => `${dir}/${f}`);

/** Source with comments removed, so prose never counts as code. */
const executable = (src) => src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !/^\s*\/\//.test(line))
    .join("\n");

const SELF = "server/tests/TestHarnessDatabaseAccessTest.js";

const SUITES = listJs("server/tests")
    .filter((f) => f.endsWith("Test.js") && f !== SELF);

// ============================================================
section("D. no production census remains");
// ============================================================

{
    // A pool ON the production database is section E's business
    // (database: productionName). These are the census's own parts.
    // RecoveryFailurePathLivenessTest's prodPool() is a
    // production-SHAPED pool on the scratch database, not a census.
    const CENSUS_MARKERS = [
        /\bproductionCensus\b/, /\bprodBefore\b/, /\bprodAfter\b/,
        /\bPRODUCTION_TABLES\b/, /process\.env\.CENSUS_DB_/
    ];

    const offenders = SUITES.filter((f) => {
        const src = executable(read(f));
        return CENSUS_MARKERS.some((re) => re.test(src));
    });

    check("D1 no suite holds a production census pool, census " +
        "function or before/after snapshot",
        offenders.length === 0, JSON.stringify(offenders));

    const census = [
        "PlaySocketIntegrationTest", "PlayingRehydrationTest",
        "ProductionSecurityGateTest", "ShutdownPresenceBarrierTest",
        "StrandedMatchTest", "TournamentE2ESmokeTest",
        "TournamentFinalisationRecoveryE2ETest", "TournamentMatchE2ETest",
        "TournamentReconnectE2ETest", "TournamentRestartRecoveryE2ETest",
        "TurnTimeoutTest", "ScratchDatabaseTest"
    ];

    const missingProof = census.filter((n) =>
        !/scratchConnectionProof\(/.test(
            executable(read(`server/tests/${n}.js`))));

    check("D2 each of the twelve former census suites proves its " +
        "scratch connection instead",
        missingProof.length === 0, JSON.stringify(missingProof));
}

// ============================================================
section("E. every direct pool takes the disposable connection");
// ============================================================

// Assembled, so this file's own text never matches the scan.
const CONSTRUCTION = new RegExp(
    "new\\s+(?:pg\\.)?(?:" + "Pool|Client" + ")\\s*\\(\\s*\\{", "g");

/** Every pg Pool/Client config block, brace-balanced. */
const constructions = (src) => {
    const found = [];
    let m;
    CONSTRUCTION.lastIndex = 0;
    while ((m = CONSTRUCTION.exec(src))) {
        let i = m.index + m[0].length;
        let depth = 1;
        while (depth > 0 && i < src.length) {
            if (src[i] === "{") depth += 1;
            else if (src[i] === "}") depth -= 1;
            i += 1;
        }
        found.push(src.slice(m.index + m[0].length, i - 1));
    }
    return found;
};

// Not suites (the runner discovers only *Test.js) and not harness:
// operator inspection tools that read the configured database on
// purpose. Named here so a new one cannot slip in unnoticed.
const OPERATOR_TOOLS = new Set([
    "server/tests/InspectFullSchema.js",
    "server/tests/InspectSchemaKeys.js"
]);

// The guarded factory itself builds from the validated config.
const FACTORY = "server/tests/support/scratchDatabase.js";

const SCANNED = [
    ...listJs("server/tests"),
    ...listJs("server/tests/support"),
    ...listJs("e2e/support")
].filter((f) => f !== SELF && f !== FACTORY && !OPERATOR_TOOLS.has(f));

const FORBIDDEN_IN_CONFIG =
    /(?:process\.)?env\.DB_|productionName|originalDatabaseName\(|CENSUS/;

/** A config block is safe if it spreads the disposable connection. */
const safeConfig = (block, src) => {
    if (FORBIDDEN_IN_CONFIG.test(block)) return false;
    if (/disposableConnection\(\)/.test(block)) return true;
    // ...baseCfg() / ...cfg built in the same file from it
    return /\.\.\.(?:baseCfg\(\)|cfg\b)/.test(block) &&
        /disposableConnection\(\)/.test(src) &&
        !/(?:process\.)?env\.DB_(?:HOST|PORT|USER|PASSWORD)/.test(src);
};

{
    let total = 0;
    const unsafe = [];

    for (const f of SCANNED) {
        const src = executable(read(f));
        for (const block of constructions(src)) {
            // TestDatabaseBoundaryTest's C4c plants a production
            // construction inside a STRING to prove its own scan
            // bites; that string is data, not a connection.
            if (f.endsWith("TestDatabaseBoundaryTest.js") &&
                /"pool" \+ "_platform"/.test(block)) {
                continue;
            }
            total += 1;
            if (!safeConfig(block, src)) {
                unsafe.push(`${f}: ${block.replace(/\s+/g, " ").slice(0, 70)}`);
            }
        }
    }

    check("E1 every pg Pool/Client in the test tree, its support " +
        "modules and the e2e harness spreads disposableConnection()",
        unsafe.length === 0, JSON.stringify(unsafe));

    check("E1b NON-VACUITY: the scan inspected the constructions",
        total >= 30, String(total));

    check("E2 and it BITES on a planted DB_* construction",
        !safeConfig(" host: process.env.DB_HOST, database: scratch ", "") &&
        !safeConfig(" ...disposableConnection(), database: productionName ",
            "") &&
        safeConfig(" ...disposableConnection(), database: scratch ", ""));

    check("E3 the operator tools stay outside the runner - their " +
        "names do not end in Test.js",
        [...OPERATOR_TOOLS].every((f) =>
            fs.existsSync(path.join(ROOT, f)) && !f.endsWith("Test.js")));

    check("E4 no harness module falls back to \"postgres\" credentials",
        listJs("server/tests/support").every((f) =>
            !/\?\?\s*["']postgres["']/.test(executable(read(f)))));
}

// ============================================================
section("F. import-time application pools are severed first");
// ============================================================

const SEVERED_SUITES = [
    "server/tests/TournamentEscrowSecurityTest.js",
    "server/tests/TournamentLifecycleTest.js",
    "server/tests/TournamentLiveLifecycleTest.js",
    "server/tests/CommercialComplianceMonitoringTest.js",
    "server/tests/ExecutionComplianceGateTest.js"
];

{
    const order = SEVERED_SUITES.map((f) => {
        const src = executable(read(f));
        const sever = src.indexOf('import "./support/severApplicationDatabase.js"');
        const firstApp = src.search(/from\s+["']\.\.\//);
        return { f, ok: sever >= 0 && firstApp > sever };
    });

    check("F1 the five suites sever the application database before " +
        "their first application import",
        order.every((o) => o.ok),
        JSON.stringify(order.filter((o) => !o.ok).map((o) => o.f)));

    // A real child: hostile DB_* in, the application pool out.
    const childSource = `
        await import(${JSON.stringify(pathToFileURL(path.join(
            ROOT, "server/tests/support/severApplicationDatabase.js")).href)});
        const pool = (await import(${JSON.stringify(pathToFileURL(path.join(
            ROOT, "server/config/database.js")).href)})).default;
        console.log(JSON.stringify({
            host: pool.options.host, port: pool.options.port,
            database: pool.options.database, user: pool.options.user,
            production: process.env.PRODUCTION_DB_NAME,
            idle: pool.totalCount
        }));
        await pool.end();
    `;

    const result = await new Promise((resolve) => {
        const child = spawn(process.execPath,
            ["--input-type=module", "-e", childSource], {
                cwd: os.tmpdir(),
                env: {
                    PATH: process.env.PATH,
                    SystemRoot: process.env.SystemRoot,
                    DB_HOST: "application-server.example",
                    DB_PORT: "5432",
                    DB_NAME: "pool" + "_platform",
                    DB_USER: "app_role",
                    DB_PASSWORD: "not-a-real-password"
                },
                stdio: ["ignore", "pipe", "pipe"]
            });
        let out = "";
        let err = "";
        child.stdout.on("data", (d) => { out += d; });
        child.stderr.on("data", (d) => { err += d; });
        const timer = setTimeout(() => child.kill("SIGKILL"), 20000);
        child.on("exit", (code) => {
            clearTimeout(timer);
            let parsed = null;
            try {
                parsed = JSON.parse(out.trim().split("\n").pop());
            } catch {}
            resolve({ code, parsed, err });
        });
    });

    const p = result.parsed;

    check("F2 with hostile DB_* set, the application pool is built " +
        "against the severed loopback address",
        result.code === 0 && p !== null &&
            p.host === SEVERED_CONNECTION.DB_HOST &&
            p.database === SEVERED_CONNECTION.DB_NAME &&
            p.user === SEVERED_CONNECTION.DB_USER,
        `code=${result.code} ${result.err.split("\n")[0]}`);

    check("F2b ...and opened no connection building it",
        p !== null && p.idle === 0);

    check("F3 the production name is kept for the scratch harness's " +
        "refusals (PRODUCTION_DB_NAME)",
        p !== null && p.production === "pool" + "_platform");

    // ---- CP534X.26A: loopback, a closed privileged port, no DNS ----
    //
    // Every DB_* that config/database.js builds its Pool from must be
    // severed, the host must be a loopback IP LITERAL (an IP is never
    // looked up, so no DNS query leaves the machine - the former
    // ".invalid" name still cost one), and the port must be below
    // 1024 and never a PostgreSQL port. Driven against the real
    // SEVERED_CONNECTION and the real config/database.js, then against
    // mutants of each.
    const LOOPBACK_V4 = /^127\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;
    const poolKeys = (databaseSource) => {
        const code = executable(databaseSource);
        const at = code.indexOf("new Pool({");
        const block = at < 0 ? "" : code.slice(at, code.indexOf("})", at));
        return [...new Set([...block.matchAll(/process\.env\.([A-Z_]+)/g)
            .map((m) => m[1])])].sort();
    };
    const loopbackSevered = (severed, databaseSource) => {
        const keys = poolKeys(databaseSource);
        const port = Number(severed.DB_PORT);
        const testPort = Number(process.env.TEST_DB_PORT);
        return keys.length >= 5 &&
            keys.every((k) => typeof severed[k] === "string" && severed[k] !== "") &&
            LOOPBACK_V4.test(severed.DB_HOST) &&
            /^[0-9]+$/.test(String(severed.DB_PORT)) && port >= 1 && port < 1024 &&
            !PROHIBITED_PORTS.includes(port) && port !== 45432 &&
            !(Number.isFinite(testPort) && port === testPort);
    };
    const databaseJs = read("server/config/database.js");
    check("F4 the severed connection is a loopback IP literal on a closed " +
        "privileged port - every DB_* the application Pool reads is " +
        "redirected, and no DNS name is used",
        loopbackSevered(SEVERED_CONNECTION, databaseJs),
        JSON.stringify({ keys: poolKeys(databaseJs), port: SEVERED_CONNECTION.DB_PORT }));

    // database.js is CRLF; the anchor takes either ending.
    const withKey = (src, key) => src.replace(/ {4}ssl(\r?\n)\}\);/, (m, eol) =>
        `    ssl,${eol}    stream: process.env.${key}${eol}});`);
    const f4Mutants = {
        "a .invalid DNS name": [{ ...SEVERED_CONNECTION, DB_HOST: "application-database.invalid" }, databaseJs],
        "localhost (a name, resolved)": [{ ...SEVERED_CONNECTION, DB_HOST: "localhost" }, databaseJs],
        "a non-loopback IP": [{ ...SEVERED_CONNECTION, DB_HOST: "10.0.0.1" }, databaseJs],
        "PostgreSQL's port": [{ ...SEVERED_CONNECTION, DB_PORT: "5432" }, databaseJs],
        "the disposable cluster's port": [{ ...SEVERED_CONNECTION, DB_PORT: "45432" }, databaseJs],
        "an unprivileged port": [{ ...SEVERED_CONNECTION, DB_PORT: "8080" }, databaseJs],
        "DB_USER left unsevered": [(({ DB_USER, ...rest }) => rest)(SEVERED_CONNECTION), databaseJs],
        "the Pool reading a DB_* the sever does not set":
            [SEVERED_CONNECTION, withKey(databaseJs, "DB_SOCKET")]
    };
    const f4Results = Object.entries(f4Mutants).map(([name, [severed, source]]) => ({
        name,
        applied: severed !== SEVERED_CONNECTION || source !== databaseJs,
        refused: loopbackSevered(severed, source) === false
    }));
    check("F4b ...and it BITES on a .invalid name, localhost, a non-loopback " +
        "IP, port 5432, port 45432, an unprivileged port, an unsevered " +
        "DB_USER and a Pool key the sever does not cover",
        f4Results.length === 8 && f4Results.every((r) => r.applied && r.refused),
        JSON.stringify(f4Results.filter((r) => !(r.applied && r.refused))));
}

// ============================================================
section("F5. the live-metrics suite boots the server SEVERED (CP534X.26)");
// ============================================================
//
// OperationalMetricsLiveTest boots the real server and requests
// /readyz, which runs SELECT 1 on the application pool. It used to
// change DB_NAME only, so the probe connected - with .env's host,
// port, user and password, which the runner hands every suite - to
// whatever server .env names. It now imports the sever module FIRST.
// These contracts read the SAVED suite and the real readiness wiring,
// and each is shown to bite on in-memory mutants of that source.
{
    const LIVE = "server/tests/OperationalMetricsLiveTest.js";
    const SEVER = "./support/severApplicationDatabase.js";
    const live = read(LIVE);
    const BACKTICK = String.fromCharCode(96);
    // Comments out, strings kept - for reading wiring by its literals.
    const withStrings = (src) => src
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");

    // F5: the sever import is the FIRST import of any kind - static,
    // bare or dynamic - and the only one; everything that can reach
    // config/database.js comes after it. Token-based (seamAudit's
    // importsOf), so a commented-out or quoted import does not count.
    const severFirst = (src) => {
        const specs = importsOf(src).specifiers;
        const severs = specs.filter((s) => s.spec === SEVER);
        return specs.length > 1 && severs.length === 1 &&
            specs[0].spec === SEVER && specs[0].kind === "bare" &&
            specs.slice(1).every((s) => s.line > specs[0].line);
    };

    // F5b: after severing, nothing may put a real server back - no
    // assignment to DB_HOST/PORT/USER/PASSWORD, no bulk or computed
    // env write, no .env reload. Only DB_NAME may be set (to the
    // suite's scratch label). Read from executable code only.
    const noEnvRevert = (src) => {
        const code = maskSource(src);
        return !/process\.env\.DB_(?:HOST|PORT|USER|PASSWORD|SSL)\s*=(?!=)/.test(code) &&
            !/process\.env\s*\[/.test(code) &&
            !/process\.env\s*=(?!=)/.test(code) &&
            !/Object\.assign\(\s*process\.env/.test(code) &&
            !/delete\s+process\.env/.test(code) &&
            !/\bdotenv\b|\bloadEnvFile\b|\boverride\s*:/.test(code) &&
            !importsOf(src).specifiers.some((s) => /dotenv|config\/loadEnvFile/.test(s.spec));
    };

    // F5c: the readiness failure path the suite relies on is the real
    // one. /readyz runs SELECT 1 on the `db` it was given, and on
    // failure counts it and answers 503; server.js gives it the
    // application pool; and the suite requests /readyz and FAILS if
    // it is ever answered 200.
    const readyzHandler = (src) => {
        const code = withStrings(src);
        const at = code.indexOf("router.get(\"/readyz\"");
        if (at < 0) return "";
        const next = code.indexOf("router.get(", at + 10);
        return code.slice(at, next < 0 ? undefined : next);
    };
    const readinessWired = (health, server) => {
        const h = readyzHandler(health);
        const tryAt = h.indexOf("try {");
        const queryAt = h.indexOf("await db.query(\"SELECT 1\")");
        const catchAt = h.indexOf("} catch (error) {");
        const okAt = h.indexOf("res.status(200)");
        const tail = catchAt < 0 ? "" : h.slice(catchAt);
        const s = withStrings(server);
        const router = s.slice(s.indexOf("createHealthRouter({"),
            s.indexOf("})", s.indexOf("createHealthRouter({")));
        return tryAt >= 0 && queryAt > tryAt && okAt > queryAt && catchAt > okAt &&
            /noteReadinessFailure\(\)/.test(tail) && /res\.status\(503\)/.test(tail) &&
            !/res\.status\(200\)/.test(tail) &&
            /^import pgPool from "\.\/config\/database\.js";$/m.test(s) &&
            /\bdb:\s*pgPool\b/.test(router);
    };
    const suiteDemandsFailure = (src) => {
        const code = withStrings(src);
        const hit = code.indexOf("await hit(\"/readyz\")");
        const branch = code.indexOf("if (readyRes.status === 503) {");
        const elseAt = code.indexOf("} else {", branch);
        const end = code.indexOf("section(\"C.", elseAt);
        const otherwise = elseAt < 0 || end < 0 ? "" : code.slice(elseAt, end);
        return hit > 0 && branch > hit && elseAt > branch &&
            /check\("B5 [^"]*"[\s\S]*?,\s*false,/.test(otherwise) &&
            !/,\s*true,/.test(otherwise) &&
            /check\("B3 /.test(code);
    };

    const health = read("server/routes/health.routes.js");
    const server = read("server/server.js");

    check("F5 OperationalMetricsLiveTest imports the sever module FIRST - " +
        "before every static, bare and dynamic import, and once",
        severFirst(live));
    check("F5b ...and nothing after it can restore .env's server: no " +
        "DB_HOST/PORT/USER/PASSWORD write, no bulk env write, no .env reload",
        noEnvRevert(live));
    check("F5c /readyz still takes the REAL failure path - SELECT 1 on the " +
        "application pool, counted and answered 503 - and the suite FAILS " +
        "if it is ever answered 200",
        readinessWired(health, server) && suiteDemandsFailure(live));

    // ---- mutants: each must apply, and each must be refused ----
    const SEVER_LINE = "import \"./support/severApplicationDatabase.js\";\n";
    const FIRST_NODE = "import fs from \"fs\";\n";
    const swap = (src, from, to) => (src.includes(from) ? src.replace(from, () => to) : null);
    const liveMutants = {
        "sever import removed": [swap(live, SEVER_LINE, ""), severFirst],
        "sever import commented out": [swap(live, SEVER_LINE, "// " + SEVER_LINE), severFirst],
        "sever import moved after a node import":
            [swap(swap(live, SEVER_LINE, "") || "", FIRST_NODE, FIRST_NODE + SEVER_LINE), severFirst],
        "sever import made dynamic, after the server import":
            [swap(swap(live, SEVER_LINE, "") || "", "const serverModule = await import(\"../server.js\");",
                "const serverModule = await import(\"../server.js\");\nawait import(\"" + "./support/severApplicationDatabase.js\");"),
            severFirst],
        "application module imported before the sever":
            [swap(live, SEVER_LINE, "import \"../config/database.js\";\n" + SEVER_LINE), severFirst],
        "sever import duplicated later":
            [swap(live, FIRST_NODE, FIRST_NODE + SEVER_LINE), severFirst],
        "DB_HOST put back after the sever":
            [swap(live, "process.env.PORT = \"0\";", "process.env.PORT = \"0\";\nprocess.env.DB_HOST = \"localhost\";"), noEnvRevert],
        "bulk env write after the sever":
            [swap(live, "process.env.PORT = \"0\";", "process.env.PORT = \"0\";\nObject.assign(process.env, saved);"), noEnvRevert],
        ".env reloaded with override":
            [swap(live, FIRST_NODE, FIRST_NODE + "import dotenv from \"dotenv\";\ndotenv.config({ override: true });\n"), noEnvRevert],
        "B5 200-branch reverted to a pass":
            [swap(live, "        false,\n        " + BACKTICK + "readyz returned",
                "        true,\n        " + BACKTICK + "readyz returned"), suiteDemandsFailure],
        "/readyz request removed":
            [swap(live, "const readyRes = await hit(\"/readyz\");", "const readyRes = { status: 503 };"), suiteDemandsFailure]
    };
    const wiringMutants = {
        "/readyz no longer queries": [swap(health, "await db.query(\"SELECT 1\");", "await Promise.resolve();"), server],
        "/readyz failure answered 200": [swap(health,
            "return res.status(503).json({\n                status: \"degraded\"",
            "return res.status(200).json({\n                status: \"degraded\""), server],
        "health router given another db": [health, swap(server, "    db: pgPool\n", "    db: otherPool\n")]
    };
    const results = [
        ...Object.entries(liveMutants).map(([name, [src, predicate]]) => ({
            name, applied: typeof src === "string" && src !== live,
            refused: typeof src === "string" && predicate(src) === false })),
        ...Object.entries(wiringMutants).map(([name, [h, s]]) => ({
            name, applied: typeof h === "string" && typeof s === "string" && (h !== health || s !== server),
            refused: typeof h === "string" && typeof s === "string" && readinessWired(h, s) === false }))
    ];
    results.forEach((r) => console.log("        F5 mutant  " +
        (r.applied && r.refused ? "REFUSED " : (r.applied ? "MISSED  " : "NOT APPLIED ")) + r.name));
    check("F5d the three contracts BITE: removing, commenting out, reordering, " +
        "deferring or duplicating the sever import; an application import " +
        "ahead of it; restoring DB_HOST, a bulk env write or an .env reload; " +
        "a B5 that passes on 200; and a /readyz that does not query, answers " +
        "200 on failure or is given another pool - each mutant applied and refused",
        results.length === 14 && results.every((r) => r.applied && r.refused),
        JSON.stringify(results.filter((r) => !(r.applied && r.refused))));

    // F5e: the real handler, in a real child, on the SEVERED pool. The
    // child refuses to query unless the pool is on the severed loopback
    // address AND the severed port is proven closed; it records the DNS
    // lookups made while /readyz runs (CP534X.26A: there must be none),
    // times the probe, and keeps the handler's logged error code - so
    // this can only ever be a local refusal, never a server.
    const url = (rel) => JSON.stringify(pathToFileURL(path.join(ROOT, rel)).href);
    const childSource = `
        import dns from "node:dns";
        import net from "node:net";
        // Lookups are recorded by name; only those made while /readyz
        // runs count, so nothing done to set the probe up can mask one.
        const lookups = [];
        const realLookup = dns.lookup;
        dns.lookup = (...args) => { lookups.push(String(args[0])); return realLookup(...args); };
        const realPromiseLookup = dns.promises.lookup;
        dns.promises.lookup = (...args) => { lookups.push(String(args[0])); return realPromiseLookup(...args); };
        const logged = [];
        const realError = console.error;
        console.error = (...args) => { logged.push(args.map(String).join(" ")); };
        await import(${url("server/tests/support/severApplicationDatabase.js")});
        const pool = (await import(${url("server/config/database.js")})).default;
        const { createHealthRouter } = await import(${url("server/routes/health.routes.js")});
        const M = await import(${url("server/operations/OperationalMetrics.js")});
        const out = { host: pool.options.host, port: pool.options.port };
        if (pool.options.host !== ${JSON.stringify(SEVERED_CONNECTION.DB_HOST)} ||
            Number(pool.options.port) !== ${Number(SEVERED_CONNECTION.DB_PORT)}) {
            console.log(JSON.stringify({ ...out, refused: "not severed" }));
            process.exit(3);
        }
        // CP534X.26B: the port must be PROVEN closed, fail-closed. A bare
        // TCP connect (no byte is written) is refused only if nothing
        // listens there; anything else - a listener, a timeout, any other
        // error - stops the child before the pool is used. (A listen()
        // probe was not proof: on Windows it binds 127.0.0.1 beside a
        // 0.0.0.0 listener, and on Unix port 1 fails EACCES either way.)
        const notClosed = await new Promise((resolve) => {
            const socket = net.connect({ host: pool.options.host,
                port: Number(pool.options.port) });
            const done = (reason) => { socket.destroy(); resolve(reason); };
            socket.once("connect", () => done("something is listening"));
            socket.once("error", (e) => done(e.code === "ECONNREFUSED" ? null : String(e.code)));
            socket.setTimeout(5000, () => done("no answer within 5 s"));
        });
        if (notClosed !== null) {
            console.log(JSON.stringify({ ...out, refused: "port not proven closed: " + notClosed }));
            process.exit(4);
        }
        const router = createHealthRouter({ isShuttingDown: () => false, db: pool });
        const layer = router.stack.find((l) => l.route && l.route.path === "/readyz");
        const before = M.readCounter(M.COUNTER.DATABASE_READINESS_FAILURES);
        const lookupsBefore = lookups.length;
        const started = Date.now();
        const res = await new Promise((resolve) => {
            const r = { code: null, status(c) { this.code = c; return this; },
                json(b) { resolve({ code: this.code, body: b }); return this; } };
            layer.route.stack[0].handle({}, r, (e) => resolve({ code: "next", body: String(e) }));
        });
        out.ms = Date.now() - started;
        out.status = res.code;
        out.body = res.body;
        out.counted = M.readCounter(M.COUNTER.DATABASE_READINESS_FAILURES) - before;
        out.lookups = lookups.slice(lookupsBefore);
        out.refusedLocally = logged.some((l) => /readiness failed: .*ECONNREFUSED/.test(l));
        out.dnsError = logged.some((l) => /ENOTFOUND|EAI_AGAIN|getaddrinfo/.test(l));
        out.idle = pool.totalCount;
        await pool.end().catch(() => {});
        console.error = realError;
        console.log(JSON.stringify(out));
    `;
    const probe = await new Promise((resolve) => {
        const child = spawn(process.execPath,
            ["--input-type=module", "-e", childSource], {
                cwd: ROOT,
                env: {
                    PATH: process.env.PATH,
                    SystemRoot: process.env.SystemRoot,
                    NODE_ENV: "test",
                    DB_HOST: "application-server.example",
                    DB_PORT: "5432",
                    DB_NAME: "pool" + "_platform",
                    DB_USER: "app_role",
                    DB_PASSWORD: "not-a-real-password"
                },
                stdio: ["ignore", "pipe", "pipe"]
            });
        let out = "";
        let err = "";
        child.stdout.on("data", (d) => { out += d; });
        child.stderr.on("data", (d) => { err += d; });
        const timer = setTimeout(() => child.kill("SIGKILL"), 30000);
        child.on("exit", (code) => {
            clearTimeout(timer);
            let parsed = null;
            try { parsed = JSON.parse(out.trim().split("\n").pop()); } catch {}
            resolve({ code, parsed, err });
        });
    });
    const q = probe.parsed;
    check("F5e with hostile DB_* set, the real /readyz handler on the SEVERED " +
        "application pool answers 503 and counts one readiness failure - the " +
        "pool on the loopback address, nothing listening there",
        probe.code === 0 && q !== null && q.refused === undefined &&
            q.host === SEVERED_CONNECTION.DB_HOST && q.status === 503 &&
            q.body && q.body.database === "unavailable" && q.counted === 1,
        `code=${probe.code} ${JSON.stringify(q)} ${probe.err.split("\n")[0] || ""}`);

    check("F5f ...refused LOCALLY and promptly, with no DNS lookup at all: " +
        "ECONNREFUSED on loopback, no resolver error, zero lookups " +
        "requested, under 10 s",
        q !== null && q.refusedLocally === true && q.dnsError === false &&
            Array.isArray(q.lookups) && q.lookups.length === 0 &&
            typeof q.ms === "number" && q.ms < 10000,
        JSON.stringify(q && { ms: q.ms, lookups: q.lookups,
            refusedLocally: q.refusedLocally, dnsError: q.dnsError }));
}

// ============================================================
section("F6. the live-metrics pool is an in-process stand-in (CP534X.26C)");
// ============================================================
//
// The sever points the application pool at 127.0.0.1:1, which is safe
// only while nothing listens there - a property of the machine, and a
// port check cannot remove the race between checking and connecting.
// OperationalMetricsLiveTest now also imports injectRejectingDatabase.js,
// which answers every import of server/config/database.js with
// rejectingApplicationDatabase.js: a pool that rejects every query
// without opening anything. These contracts read the SAVED suite and
// drive the REAL hook and stand-in in a child.
{
    const LIVE = "server/tests/OperationalMetricsLiveTest.js";
    const SEVER = "./support/severApplicationDatabase.js";
    const INJECT = "./support/injectRejectingDatabase.js";
    const STAND_IN = "./support/rejectingApplicationDatabase.js";
    const live = read(LIVE);

    // F6: the injection is the SECOND import - straight after the
    // sever, before every other static, bare or dynamic import - and
    // appears once; the suite's B6/B7 checks demand the stand-in.
    const injectedSecond = (src) => {
        const specs = importsOf(src).specifiers;
        return specs.length > 2 && specs[0].spec === SEVER &&
            specs[1].spec === INJECT &&
            specs.filter((s) => s.spec === INJECT).length === 1 &&
            specs.slice(2).every((s) => s.line > specs[1].line) &&
            specs.slice(2).some((s) => s.spec === STAND_IN);
    };
    const demandsStandIn = (src) => {
        const code = maskSource(src);
        const raw = src;
        return /check\("B6 /.test(raw) && /check\("B7 /.test(raw) &&
            /readinessCalls\.length === 1/.test(code) &&
            /readinessCalls\[0\]\.sql === /.test(code) &&
            /realDatabaseLoads\(\)\.length === 0/.test(code) &&
            /redirectedDatabaseImports\(\)\.some\(/.test(code);
    };
    check("F6 OperationalMetricsLiveTest imports the database injection " +
        "SECOND - right after the sever, before everything else, once - " +
        "and its B6/B7 checks demand the stand-in, not the severed pool",
        injectedSecond(live) && demandsStandIn(live));

    const INJECT_LINE = "import {\n    realDatabaseLoads,\n    redirectedDatabaseImports\n} from \"./support/injectRejectingDatabase.js\";\n";
    const swap = (src, from, to) => (src.includes(from) ? src.replace(from, () => to) : null);
    const f6Mutants = {
        "injection removed": [swap(live, INJECT_LINE, ""), injectedSecond],
        "injection made dynamic after the server import":
            [swap(swap(live, INJECT_LINE, "") || "",
                "const serverModule = await import(\"../server.js\");",
                "const serverModule = await import(\"../server.js\");\nawait import(\"" + INJECT + "\");"),
            injectedSecond],
        "an application import between the sever and the injection":
            [swap(live, INJECT_LINE, "import \"../config/database.js\";\n" + INJECT_LINE), injectedSecond],
        "B6 removed": [swap(live, "check(\"B6 ", "console.log(\"B6 "), demandsStandIn],
        "B7 no longer demands zero real loads":
            [swap(live, "realDatabaseLoads().length === 0 &&", "true &&"), demandsStandIn]
    };
    const f6Results = Object.entries(f6Mutants).map(([name, [src, predicate]]) => ({
        name, applied: typeof src === "string" && src !== live,
        refused: typeof src === "string" && predicate(src) === false }));
    check("F6b ...and it BITES on the injection removed, deferred behind " +
        "the server import or preceded by an application import, and on " +
        "B6 or B7 weakened",
        f6Results.length === 5 && f6Results.every((r) => r.applied && r.refused),
        JSON.stringify(f6Results.filter((r) => !(r.applied && r.refused))));

    // F6c / F6d: the REAL hook and stand-in in a child with hostile DB_*.
    // The child traps DNS and every socket connect; the control child
    // skips the injection and must be told apart by the same verdict.
    const url = (rel) => JSON.stringify(pathToFileURL(path.join(ROOT, rel)).href);
    const childFor = (inject) => `
        import dns from "node:dns";
        import net from "node:net";
        const lookups = [];
        const realLookup = dns.lookup;
        dns.lookup = (...args) => { lookups.push(String(args[0])); return realLookup(...args); };
        const realPromiseLookup = dns.promises.lookup;
        dns.promises.lookup = (...args) => { lookups.push(String(args[0])); return realPromiseLookup(...args); };
        let sockets = 0;
        const realConnect = net.Socket.prototype.connect;
        net.Socket.prototype.connect = function (...args) { sockets += 1; return realConnect.apply(this, args); };
        console.error = () => {};
        await import(${url("server/tests/support/severApplicationDatabase.js")});
        const hook = ${inject ? `await import(${url("server/tests/support/injectRejectingDatabase.js")})` : "null"};
        const standIn = await import(${url("server/tests/support/rejectingApplicationDatabase.js")});
        const pool = (await import(${url("server/config/database.js")})).default;
        const out = { injected: pool === standIn.default &&
            pool[standIn.REJECTING_DATABASE] === true };
        if (!out.injected) {
            // The control: report, but never query the real pool.
            out.host = pool.options && pool.options.host;
            await pool.end().catch(() => {});
            console.log(JSON.stringify(out));
            process.exit(0);
        }
        const rooms = await import(${url("server/net/tournamentRooms.js")});
        let error = null;
        try {
            await rooms.isParticipant("00000000-0000-4000-8000-000000000000", "u1");
        } catch (e) { error = e; }
        out.staticImporterRejected = Boolean(error && error.code === "ECONNREFUSED" &&
            error[standIn.REJECTING_DATABASE] === true);
        const { createHealthRouter } = await import(${url("server/routes/health.routes.js")});
        const M = await import(${url("server/operations/OperationalMetrics.js")});
        const router = createHealthRouter({ isShuttingDown: () => false, db: pool });
        const layer = router.stack.find((l) => l.route && l.route.path === "/readyz");
        const before = M.readCounter(M.COUNTER.DATABASE_READINESS_FAILURES);
        const callsBefore = standIn.rejectingDatabaseCalls().length;
        const res = await new Promise((resolve) => {
            const r = { code: null, status(c) { this.code = c; return this; },
                json(b) { resolve({ code: this.code, body: b }); return this; } };
            layer.route.stack[0].handle({}, r, (e) => resolve({ code: "next", body: String(e) }));
        });
        out.status = res.code;
        out.database = res.body && res.body.database;
        out.counted = M.readCounter(M.COUNTER.DATABASE_READINESS_FAILURES) - before;
        out.readinessCalls = standIn.rejectingDatabaseCalls().slice(callsBefore);
        out.realLoads = hook.realDatabaseLoads().length;
        out.lookups = lookups;
        out.sockets = sockets;
        console.log(JSON.stringify(out));
    `;
    const runChildProbe = (source) => new Promise((resolve) => {
        const child = spawn(process.execPath, ["--input-type=module", "-e", source], {
            cwd: ROOT,
            env: {
                PATH: process.env.PATH,
                SystemRoot: process.env.SystemRoot,
                NODE_ENV: "test",
                DB_HOST: "application-server.example",
                DB_PORT: "5432",
                DB_NAME: "pool" + "_platform",
                DB_USER: "app_role",
                DB_PASSWORD: "not-a-real-password"
            },
            stdio: ["ignore", "pipe", "pipe"]
        });
        let out = "";
        let err = "";
        child.stdout.on("data", (d) => { out += d; });
        child.stderr.on("data", (d) => { err += d; });
        const timer = setTimeout(() => child.kill("SIGKILL"), 30000);
        child.on("exit", (code) => {
            clearTimeout(timer);
            let parsed = null;
            try { parsed = JSON.parse(out.trim().split("\n").pop()); } catch {}
            resolve({ code, parsed, err });
        });
    });
    const verdict = (r) => r.code === 0 && r.parsed !== null && r.parsed.injected === true &&
        r.parsed.staticImporterRejected === true && r.parsed.status === 503 &&
        r.parsed.database === "unavailable" && r.parsed.counted === 1 &&
        Array.isArray(r.parsed.readinessCalls) && r.parsed.readinessCalls.length === 1 &&
        r.parsed.readinessCalls[0].sql === "SELECT 1" && r.parsed.realLoads === 0 &&
        Array.isArray(r.parsed.lookups) && r.parsed.lookups.length === 0 && r.parsed.sockets === 0;
    const injected = await runChildProbe(childFor(true));
    const control = await runChildProbe(childFor(false));
    check("F6c with hostile DB_* set, the REAL hook hands every importer the " +
        "stand-in: a static importer's query and the real /readyz handler " +
        "are rejected in-process - 503, one failure counted, its SELECT 1 " +
        "recorded - with the real database.js never loaded, ZERO sockets " +
        "and ZERO DNS lookups",
        verdict(injected),
        `code=${injected.code} ${JSON.stringify(injected.parsed)} ${injected.err.split("\n")[0] || ""}`);
    check("F6d ...and the same verdict REFUSES a control child without the " +
        "injection - its pool is the real (severed) one, so the stand-in " +
        "checks cannot pass by accident",
        control.code === 0 && control.parsed !== null &&
            control.parsed.injected === false && verdict(control) === false,
        `code=${control.code} ${JSON.stringify(control.parsed)}`);
}

// ============================================================
section("F7. the money-ingress skip path is in-process (CP534X.26D)");
// ============================================================
//
// MoneyIngressProviderDispatchTest's no-opt-in path used to send each
// validly signed request's ingestion to the severed pool - a refused
// connect to 127.0.0.1:1, safe only while nothing listens there. It
// now registers injectRejectingDatabase.js on that path only, before
// config/database.js is first imported. F7 RUNS THE SAVED SUITE in a
// child - no opt-in, hostile DB_* on a closed loopback IP (so a
// regression shows as a connect, never as a DNS query), and a probe
// preloaded with --import that records every socket and every DNS
// lookup. F7b runs it again with registerHooks removed: it must FAIL,
// never fall back to the sentinel. (The source-order contracts for
// this path are ScratchCleanupAndSweepTest G79-G89.)
{
    const MONEY = path.join(ROOT, "server/tests/MoneyIngressProviderDispatchTest.js");
    const probeSource = (sabotage) => [
        "import fs from \"node:fs\";",
        "import dns from \"node:dns\";",
        "import net from \"node:net\";",
        sabotage ? "import nodeModule from \"node:module\";" : "",
        sabotage ? "nodeModule.registerHooks = undefined; nodeModule.syncBuiltinESMExports();" : "",
        "const seen = { connects: [], lookups: [] };",
        "const realLookup = dns.lookup;",
        "dns.lookup = (...a) => { seen.lookups.push(String(a[0])); return realLookup(...a); };",
        "const realPromiseLookup = dns.promises.lookup;",
        "dns.promises.lookup = (...a) => { seen.lookups.push(String(a[0])); return realPromiseLookup(...a); };",
        "const realConnect = net.Socket.prototype.connect;",
        "net.Socket.prototype.connect = function (...args) {",
        "    const a = Array.isArray(args[0]) ? args[0][0] : args[0];",
        "    const o = a && typeof a === \"object\" ? a : { port: a, host: typeof args[1] === \"string\" ? args[1] : null };",
        "    seen.connects.push({ host: o.path ? \"pipe\" : String(o.host ?? \"\"), port: o.port == null ? null : Number(o.port) });",
        "    return realConnect.apply(this, args);",
        "};",
        "process.on(\"exit\", () => { fs.writeSync(1, \"\\n__F7_PROBE__\" + JSON.stringify(seen) + \"\\n\"); });"
    ].filter(Boolean).join("\n");
    const runMoney = (sabotage) => new Promise((resolve) => {
        const child = spawn(process.execPath, [
            "--import=data:text/javascript," + encodeURIComponent(probeSource(sabotage)),
            MONEY
        ], {
            cwd: ROOT,
            env: {
                PATH: process.env.PATH,
                SystemRoot: process.env.SystemRoot,
                NODE_ENV: "test",
                DB_HOST: "127.0.0.1",
                DB_PORT: "2",
                DB_NAME: "pool" + "_platform",
                DB_USER: "app_role",
                DB_PASSWORD: "not-a-real-password"
            },
            stdio: ["ignore", "pipe", "pipe"]
        });
        let out = "";
        let err = "";
        child.stdout.on("data", (d) => { out += d; });
        child.stderr.on("data", (d) => { err += d; });
        const timer = setTimeout(() => child.kill("SIGKILL"), 120000);
        child.on("exit", (code) => {
            clearTimeout(timer);
            const line = out.split("\n").find((l) => l.startsWith("__F7_PROBE__"));
            let probe = null;
            try { probe = JSON.parse(line.slice("__F7_PROBE__".length)); } catch {}
            const summary = /(\d+) passed, (\d+) failed, (\d+) skipped/.exec(out);
            resolve({ code, out, err, probe,
                passed: summary ? Number(summary[1]) : null,
                failed: summary ? Number(summary[2]) : null,
                skipped: summary ? Number(summary[3]) : null });
        });
    });
    // Its own per-request servers are ephemeral loopback ports; nothing
    // else may be contacted - not the sentinel, not the hostile DB_*.
    const localOnly = (p) => p !== null &&
        p.connects.every((c) => c.host === "127.0.0.1" && c.port >= 1024 && c.port !== 5432 && c.port !== 45432) &&
        p.lookups.every((l) => l === "127.0.0.1" || l === "localhost");
    const passedCheck = (out, id) => new RegExp("^\\s+PASS\\s+" + id + " ", "m").test(out);

    const normal = await runMoney(false);
    check("F7 with NO opt-in, the saved MoneyIngressProviderDispatchTest takes " +
        "the in-process path: 0b proves the stand-in, R1/R1c prove the signed " +
        "request reached ingestPaymentEvent's own db.connect(), nothing fails, " +
        "the DB-backed claims are SKIPPED - and the child made no connection " +
        "but its own per-request servers, and no DNS lookup of any name",
        normal.code === 2 && normal.failed === 0 && normal.skipped > 0 &&
            passedCheck(normal.out, "0b") && passedCheck(normal.out, "R1") &&
            passedCheck(normal.out, "R1c") && passedCheck(normal.out, "R2") &&
            localOnly(normal.probe) && normal.probe.connects.length > 0,
        JSON.stringify({ code: normal.code, failed: normal.failed, skipped: normal.skipped,
            probe: normal.probe && { connects: normal.probe.connects.filter((c) => c.port < 1024 || c.host !== "127.0.0.1"),
                lookups: normal.probe.lookups } }));

    const sabotaged = await runMoney(true);
    check("F7b ...and with registerHooks UNAVAILABLE the same path FAILS " +
        "CLOSED - the suite exits as a failure, says why, and never falls " +
        "back to the sentinel: no connection to 127.0.0.1:1 or anywhere else",
        sabotaged.code !== 0 && sabotaged.code !== 2 &&
            /REFUSING TO RUN: node:module registerHooks is unavailable/.test(sabotaged.out + sabotaged.err) &&
            !passedCheck(sabotaged.out, "R1") &&
            sabotaged.probe !== null && sabotaged.probe.connects.length === 0 &&
            sabotaged.probe.lookups.length === 0,
        JSON.stringify({ code: sabotaged.code, probe: sabotaged.probe,
            err: sabotaged.err.split("\n").find((l) => /REFUSING|Error/.test(l)) || "" }));
}

// ============================================================
section("G. the tournament live sections never use the application pool");
// ============================================================

{
    const tournament = SEVERED_SUITES.slice(0, 3);

    check("G1 none imports config/database.js",
        tournament.every((f) =>
            !/config\/database\.js/.test(executable(read(f)))));

    check("G2 each opens its live database through openLiveScratch()",
        tournament.every((f) =>
            /await openLiveScratch\(\)/.test(executable(read(f)))));

    check("G3 each closes it in a finally",
        tournament.every((f) =>
            /\} finally \{\s*if \(live\) await live\.close\(\);/
                .test(executable(read(f)))));

    // Without the opt-in, openLiveScratch must return null having
    // opened nothing - so the live cases are SKIPPED.
    const proto = pg.Client.prototype;
    const original = proto.connect;
    let connects = 0;
    proto.connect = async function recordedConnect() {
        connects += 1;
        throw new Error("CP534T: this suite never connects");
    };

    const lines = [];
    let live;
    try {
        live = await openLiveScratch((line) => lines.push(line));
    } finally {
        proto.connect = original;
    }

    check("G4 without the opt-in openLiveScratch() returns null",
        live === null);

    check("G4b ...having opened no connection", connects === 0);

    check("G4c ...and says why, as a SKIP",
        lines.some((l) => /SKIPPED - DISPOSABLE DATABASE REFUSED/.test(l)),
        JSON.stringify(lines));
}

// ============================================================
section("H. children get the disposable connection or nothing");
// ============================================================

const SECRET = crypto.randomBytes(24).toString("hex");

const GOOD = Object.freeze({
    [DISPOSABLE_OPT_IN]: "1",
    TEST_DB_HOST: "127.0.0.1",
    TEST_DB_PORT: "55439",
    TEST_DB_USER: "cp534t_disposable_role",
    TEST_DB_PASSWORD: SECRET,
    TEST_DB_EXPECTED_CLUSTER_NAME: "8ball_disposable_cp534t",
    DB_HOST: "application-server.example",
    DB_PORT: "5433",
    DB_USER: "app_role",
    DB_PASSWORD: "application-password",
    DB_NAME: "8ball_no_database_selected"
});

const NAME = "8ball_integration_1_534";

const throwsRefusal = (fn) => {
    try {
        fn();
        return null;
    } catch (error) {
        return error.message;
    }
};

{
    const child = disposableChildEnv(NAME, GOOD);

    check("H1 disposableChildEnv moves the WHOLE connection, not " +
        "just DB_NAME",
        child.DB_NAME === NAME &&
            child.DB_HOST === GOOD.TEST_DB_HOST &&
            child.DB_PORT === GOOD.TEST_DB_PORT &&
            child.DB_USER === GOOD.TEST_DB_USER &&
            child.DB_PASSWORD === SECRET);

    check("H1b and leaves the caller's environment untouched",
        GOOD.DB_HOST === "application-server.example");

    const noOptIn = { ...GOOD };
    delete noOptIn[DISPOSABLE_OPT_IN];

    check("H2 without the opt-in it refuses",
        /DISPOSABLE DATABASE REFUSED/.test(
            throwsRefusal(() => disposableChildEnv(NAME, noOptIn)) ?? ""));

    check("H3 a production name is refused as a child database",
        /SCRATCH DATABASE REFUSED/.test(
            throwsRefusal(() =>
                disposableChildEnv("pool" + "_platform", GOOD)) ?? ""));

    check("H4 a process launched with the disposable environment " +
        "passes its own check",
        throwsRefusal(() => assertProcessOnDisposableServer(child)) === null);

    for (const [label, mutate] of [
        ["DB_NAME swapped alone (.env's server kept)",
            (e) => ({ ...GOOD, DB_NAME: NAME })],
        ["another DB_HOST", (e) => ({ ...e, DB_HOST: "127.0.0.2" })],
        ["another DB_PORT", (e) => ({ ...e, DB_PORT: "5433" })],
        ["another DB_USER", (e) => ({ ...e, DB_USER: "app_role" })],
        ["another DB_PASSWORD", (e) => ({ ...e, DB_PASSWORD: "x" })],
        ["a non-scratch DB_NAME",
            (e) => ({ ...e, DB_NAME: "pool" + "_platform" })],
        ["no opt-in", (e) => {
            const x = { ...e };
            delete x[DISPOSABLE_OPT_IN];
            return x;
        }]
    ]) {
        const message = throwsRefusal(() =>
            assertProcessOnDisposableServer(mutate(child)));
        check(`H5 a launched process refuses: ${label}`,
            /DISPOSABLE DATABASE REFUSED/.test(message ?? ""),
            message ?? "did not throw");
        check(`H5b ...without printing a value (${label})`,
            message === null || (!message.includes(SECRET) &&
                !message.includes("application-password") &&
                !message.includes("127.0.0.1")));
    }

    const LAUNCHERS = [
        ...listJs("server/tests"), ...listJs("server/tests/support"),
        ...listJs("e2e/support"), ...listJs("scripts")
    ].filter((f) => f !== SELF);

    const nameOnly = LAUNCHERS.filter((f) =>
        /\.\.\.process\.env,\s*DB_NAME:\s*(?:scratch|name|state\.scratch)\b/
            .test(executable(read(f))));

    check("H6 no launcher swaps DB_NAME alone onto an inherited " +
        "environment",
        nameOnly.length === 0, JSON.stringify(nameOnly));

    check("H7 the e2e backend, the reachability backend and the " +
        "production-gate boot use disposableChildEnv",
        ["e2e/support/testEnvironment.js",
            "server/tests/BrowserQaMatchmakingReachabilityTest.js",
            "server/tests/ProductionSecurityGateTest.js"]
            .every((f) => /disposableChildEnv\(/.test(executable(read(f)))));

    check("H8 children that need no database get SEVERED DB_*",
        /\.\.\.process\.env, \.\.\.SEVERED_CONNECTION, \.\.\.env/.test(
            read("server/tests/ProductionSecurityGateTest.js")) &&
        /\.\.\.process\.env, \.\.\.SEVERED_CONNECTION,/.test(
            read("server/tests/ControlPlaneRecoveryLongRunTest.js")));

    check("H9 no child script carries a password on its command line",
        !/password:\s*\$\{/.test(
            read("server/tests/ProductionControlPlaneRecoveryTest.js")));

    // The QA launcher, spawned for real with a scratch name and NO
    // opt-in: it must refuse before importing anything that
    // connects. DB_* point nowhere as a second fence.
    const launcherEnv = { ...process.env };
    for (const key of DISPOSABLE_KEYS) delete launcherEnv[key];

    const launched = await new Promise((resolve) => {
        const child = spawn(process.execPath,
            [path.join(ROOT, "scripts", "browser-gameplay-qa.mjs"),
                "--scratch-db"], {
                cwd: ROOT,
                env: {
                    ...launcherEnv,
                    NODE_ENV: "test",
                    DB_NAME: NAME,
                    DB_HOST: "127.0.0.1",
                    DB_PORT: "1"
                },
                stdio: ["ignore", "pipe", "pipe"]
            });
        let out = "";
        let err = "";
        child.stdout.on("data", (d) => { out += d; });
        child.stderr.on("data", (d) => { err += d; });
        const timer = setTimeout(() => {
            child.kill("SIGKILL");
            resolve({ code: null, out, err, timedOut: true });
        }, 20000);
        child.on("exit", (code) => {
            clearTimeout(timer);
            resolve({ code, out, err, timedOut: false });
        });
    });

    check("H10 the QA launcher refuses a scratch name without the " +
        "disposable server",
        launched.timedOut === false && launched.code !== 0 &&
            /DISPOSABLE DATABASE REFUSED/.test(launched.out + launched.err),
        `code=${launched.code}`);

    check("H10b ...before starting a server",
        !/listening|Server running/i.test(launched.out + launched.err));
}

// ============================================================
section("I. the census's replacement");
// ============================================================

{
    check("I1 disposableConnection() refuses without the opt-in",
        /DISPOSABLE DATABASE REFUSED/.test(
            throwsRefusal(() => disposableConnection({})) ?? ""));

    const config = disposableConnection(GOOD);

    check("I2 disposableConnection() is the TEST_DB_* server, never DB_*",
        config.host === GOOD.TEST_DB_HOST && config.port === 55439 &&
            config.user === GOOD.TEST_DB_USER &&
            config.password === SECRET &&
            !("database" in config));

    const mock = (row, error = null) => ({
        async query() {
            if (error) throw error;
            return { rows: row ? [row] : [] };
        }
    });

    const ROW = {
        database_name: NAME,
        cluster_name: GOOD.TEST_DB_EXPECTED_CLUSTER_NAME,
        server_port: 55439
    };

    const proof = async (row, error) =>
        scratchConnectionProof(mock(row, error), NAME, GOOD);

    check("I3 the expected scratch database on the disposable " +
        "server is proven", (await proof(ROW)).ok === true);

    for (const [label, row, error] of [
        ["another database", { ...ROW, database_name: "pool" + "_platform" }],
        ["another cluster", { ...ROW, cluster_name: "main" }],
        ["another server port", { ...ROW, server_port: 5432 }],
        ["no row", null],
        ["a failed query", ROW, Object.assign(new Error("x"), { code: "08006" })]
    ]) {
        check(`I4 ${label} is not proof`,
            (await proof(row, error)).ok === false);
    }

    check("I5 a non-scratch name is never proof, even if the server " +
        "agrees",
        (await scratchConnectionProof(
            mock({ ...ROW, database_name: "pool" + "_platform" }),
            "pool" + "_platform", GOOD)).ok === false);
}

// ============================================================
section("J. a skip is reported as a skip");
// ============================================================

{
    const dbSuites = SUITES.filter((f) =>
        /checkCreateDatabasePermission|openLiveScratch/.test(read(f)));

    const exitZero = dbSuites.filter((f) =>
        /process\.exit\(0\)/.test(executable(read(f))));

    check("J1 no database suite exits 0 - its skip path cannot " +
        "become a pass",
        exitZero.length === 0, JSON.stringify(exitZero));

    check("J1b NON-VACUITY: the database suites were found",
        dbSuites.length >= 90, String(dbSuites.length));

    check("J2 the two suites that exited 0 with skips now exit 2",
        ["server/tests/TournamentApiSecurityTest.js",
            "server/tests/TournamentPlayabilityTest.js"]
            .every((f) => /passed === 0 \|\| skipped > 0/.test(read(f))));

    check("J3 the three severed tournament suites exit 2 on any skip",
        SEVERED_SUITES.slice(0, 3).every((f) =>
            /skipped > 0 \? 2 : 0/.test(read(f))));
}

// ============================================================

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);
