// CP534X.31: SEVER THE APPLICATION DATABASE FIRST. This suite reaches
// server/config/database.js (through the modules it imports) and creates
// no scratch database, so its application pool was built from .env's
// DB_* - which the runner hands every suite. No current path queries it;
// severed, a future one fails locally instead of reaching that server.
import "./support/severApplicationDatabase.js";

import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ============================================================
// POSTGRESQL POOL LIFECYCLE
// ============================================================
//
// Phase 6P. One rule, and the regression that broke it:
//
//   The application's shared pool is created ONCE by
//   server/config/database.js and ended by exactly ONE thing -
//   stopServer({ closePool: true }). Nothing else may end it,
//   and importing a module must never end it.
//
// ---- WHAT WENT WRONG ----
// database/migrate.js is a CLI. It called run() at module scope
// and then pool.end(). Phase 6M added a static
// `import { pendingMigrations } from "../database/migrate.js"`
// to server.js for the boot-time schema check, and ESM fully
// evaluates an imported module - so importing server.js ran the
// migration CLI inside the server process and closed the
// application pool underneath it. Every service that queried
// afterwards failed with:
//
//     Cannot use a pool after calling end on the pool
//
// It presented as seven unrelated suite failures because it is a
// race: whichever service queried first after run() resolved was
// the one that reported it.
//
// ---- WHY THESE TESTS RUN WITHOUT POSTGRESQL ----
// Deliberately. The bug was reproducible with no database at all,
// because the damage happens at IMPORT time. A regression test
// that needed PostgreSQL would not have run on the machine where
// the bug was introduced - which is exactly why it was not
// caught. Section C spawns a real child process and asserts the
// CLI produced no output; that works everywhere.
//
// Run: node server/tests/PoolLifecycleTest.js

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const here = path.dirname(fileURLToPath(import.meta.url));

const REPO_ROOT = path.resolve(here, "..", "..");

const read = (relative) => readFile(
    new URL(relative, import.meta.url), "utf8");

/**
 * Source with comments stripped and line endings normalised.
 *
 * The \r\n normalisation matters: this repository is developed
 * on Windows, and a pattern anchored on "\n" silently fails to
 * match a line that actually ends "\r\n".
 */
// CP353: "//" lines are removed BEFORE "/* */" blocks, not after.
// Reversed, a glob path inside a line comment - server.js:3002 has
// "// server/game/* is inside PHYSICS-TEXT-DIGEST scope" - opens a
// false block comment and deletes 837 lines of server.js before any
// assertion reads it. See CP352 for the proof.
// Caveat: this does not handle a "/*" inside a string literal.
const executable = (source) => source
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");

/** Runs a child process and collects everything it said. */
function run(args, options = {}) {

    return new Promise((resolve) => {

        const child = spawn(process.execPath, args, {
            cwd: REPO_ROOT,
            env: { ...process.env, ...(options.env || {}) }
        });

        let stdout = "";
        let stderr = "";

        child.stdout.on("data", (d) => { stdout += d; });
        child.stderr.on("data", (d) => { stderr += d; });

        const timer = setTimeout(() => child.kill(), 20000);

        child.on("close", (code) => {
            clearTimeout(timer);
            resolve({ code, stdout, stderr });
        });

    });

}

console.log("\nPOSTGRESQL POOL LIFECYCLE\n");

const migrateSrc = await read("../../database/migrate.js");
const migrate = executable(migrateSrc);

// ============================================================
section("A. migrate.js has a main-module guard");
// ============================================================

{
    check("A1 an isCli guard exists",
        /const isCli\s*=/.test(migrate));

    check("A2 it compares the resolved entry against this module",
        /path\.resolve\(process\.argv\[1\]\)/.test(migrate) &&
        /fileURLToPath\(import\.meta\.url\)/.test(migrate));

    check("A3 BOTH sides are resolved",
        /path\.resolve\(\s*\n?\s*fileURLToPath\(import\.meta\.url\)\)|path\.resolve\(fileURLToPath\(import\.meta\.url\)\)/
            .test(migrate),
        "an unresolved side would differ on Windows by drive " +
        "letter or separator and silently disable the CLI");

    check("A4 a missing argv[1] is handled",
        /Boolean\(process\.argv\[1\]\)|process\.argv\[1\] &&/
            .test(migrate));

    check("A5 no new dependency was needed",
        /^import path from "path";$/m.test(
            migrateSrc.replace(/\r\n/g, "\n")) &&
        /^import \{ fileURLToPath \} from "url";$/m.test(
            migrateSrc.replace(/\r\n/g, "\n")),
        "path and fileURLToPath were already imported");
}

// ============================================================
section("B. run() is not executed unconditionally");
// ============================================================

{
    // Every occurrence of run() being CALLED. The declaration
    // `async function run()` is excluded by name rather than by
    // a preceding-character trick - "function run()" has a SPACE
    // before run, so a [^n] guard matches it instead of skipping
    // it, which is how this assertion first mis-fired.
    const calls = [...migrate.matchAll(/\brun\(\)/g)].filter(
        (m) => !/function\s+$/.test(
            migrate.slice(Math.max(0, m.index - 12), m.index)));

    check("B1 run() is called exactly once in the file",
        calls.length === 1, String(calls.length));

    check("B1a and the declaration is still present",
        /async function run\(\) \{/.test(migrate));

    const guardAt = migrate.indexOf("if (isCli)");
    const callAt = migrate.indexOf("run()\n        .then");

    check("B2 the guard precedes the call",
        guardAt > -1 && callAt > guardAt,
        `guard@${guardAt} call@${callAt}`);

    // The precise regression: a bare `run()` at column 0.
    check("B3 run() is NOT invoked at module scope",
        !/^run\(\)/m.test(migrate),
        "this exact line is what executed the CLI on import");

    check("B4 pool.end() is NOT called at module scope",
        !/^\s*pool\.end\(\)/m.test(
            migrate.slice(0, guardAt > -1 ? guardAt : undefined)),
        "nothing may end the shared pool before the guard");

    check("B5 the CLI behaviour inside the guard is unchanged",
        /run\(\)\s*\n\s*\.then\(\(\) => pool\.end\(\)\)/
            .test(migrate) &&
        /\.catch\(\(error\) => \{[\s\S]{0,200}process\.exit\(1\)/
            .test(migrate),
        "the fix is where it runs, not what it does");
}

// ============================================================
section("C. importing migrate.js runs no CLI");
// ============================================================

{
    // THE BEHAVIOURAL TEST. Before the fix this child attempted
    // to connect, printed a connection error and exited 1 - with
    // no PostgreSQL anywhere in sight. Now it must be silent.
    const importOnly = await run([
        "--input-type=module",
        "-e",
        'await import("./database/migrate.js");'
    ]);

    check("C1 importing exits cleanly",
        importOnly.code === 0,
        `exit=${importOnly.code} stderr=${
            importOnly.stderr.slice(0, 200)}`);

    const said = importOnly.stdout + importOnly.stderr;

    check("C2 it applies no migration",
        !/applying |Done\. \d+ migration/.test(said),
        said.slice(0, 200));

    check("C3 it does not try to reach a database",
        !/ECONNREFUSED|ENOTFOUND|password authentication|does not exist/i
            .test(said),
        said.slice(0, 200));

    check("C4 it produces no CLI output at all",
        said.replace(/ExperimentalWarning[\s\S]*?\n/g, "")
            .replace(/◇[^\n]*\n/g, "")
            .trim() === "",
        JSON.stringify(said.slice(0, 200)));
}

// ============================================================
section("D. pendingMigrations is still importable");
// ============================================================

{
    const module = await import("../../database/migrate.js");

    check("D1 pendingMigrations is exported",
        typeof module.pendingMigrations === "function");

    check("D2 it is the ONLY export",
        Object.keys(module).filter((k) => k !== "default")
            .join(",") === "pendingMigrations",
        Object.keys(module).join(","));

    check("D3 importing it did not exit this process",
        true,
        "reaching here at all is the assertion");
}

// ============================================================
section("E. importing does not end the shared pool");
// ============================================================

{
    // The direct regression, in-process. `pg` exposes both flags;
    // `ending` covers the window where end() has been called but
    // has not yet settled, which is what a race would leave.
    const pool = (await import(
        "../../server/config/database.js")).default;

    check("E1 the shared pool exists",
        pool && typeof pool.connect === "function");

    check("E2 it has NOT been ended",
        pool.ended === false,
        `ended=${pool.ended}`);

    check("E3 it is not in the middle of ending",
        pool.ending === false,
        `ending=${pool.ending}`);

    check("E4 it is still usable",
        typeof pool.query === "function" &&
        pool.ended !== true,
        "this is the exact state the failing suites lost");

    // Closed so this test leaves no handle behind. Ending it
    // here is safe precisely because nothing else in this
    // process is using it - which is the point being made.
    await pool.end().catch(() => {});

    check("E5 ending it explicitly still works",
        pool.ended === true,
        "the pool is closable; it just must not close itself");
}

// ============================================================
section("F. the harness still runs migrations as a CHILD");
// ============================================================

{
    const harness = executable(
        await read("./support/scratchDatabase.js"));

    const start = harness.indexOf(
        "export function migrateScratchDatabase");

    const body = harness.slice(start, start + 900);

    check("F1 migrateScratchDatabase exists",
        start > -1);

    check("F2 it SPAWNS the CLI",
        /spawn\(\s*\n?\s*process\.execPath/.test(body),
        "a child process, so argv[1] makes the guard true");

    check("F3 it passes the migrate.js path",
        /path\.join\("database", "migrate\.js"\)/.test(body));

    check("F4 it runs from the repository root",
        /cwd: REPO_ROOT/.test(body),
        "path.resolve() in the guard is evaluated against this");

    check("F5 it redirects DB_NAME to the scratch database",
        /env: \{ \.\.\.env, DB_NAME: name \}/.test(body));

    check("F6 it does NOT import migrate.js",
        !/import\([^)]*migrate\.js/.test(harness) &&
        !/from "[^"]*migrate\.js"/.test(harness),
        "importing it would depend on the very side effect that " +
        "Phase 6P removed");

    check("F7 it fails loudly on a non-zero exit",
        /reject\(new Error\([\s\S]{0,120}exited/.test(body));
}

// ============================================================
section("G. the server asks about the schema, never applies it");
// ============================================================

{
    const server = executable(
        await read("../../server/server.js"));

    check("G1 reportSchemaStatus exists",
        /async function reportSchemaStatus\(\)/.test(server));

    const start = server.indexOf(
        "async function reportSchemaStatus()");

    const body = server.slice(start, server.indexOf(
        "// ============", start + 10));

    check("G2 it only READS pending migrations",
        /pendingMigrations\(\{ db: pgPool \}\)/.test(body));

    check("G3 it applies nothing",
        !/\brun\(\)|applyMigrations|INSERT|CREATE TABLE|ALTER/i
            .test(body),
        "N instances would race the same DDL");

    check("G4 it never ends the pool",
        !/pgPool\.end\(\)|pool\.end\(\)/.test(body));

    check("G5 it is not fatal",
        /catch \(error\)[\s\S]{0,200}could not determine/
            .test(body),
        "a briefly unreachable database must not stop the boot");

    // Ownership, restated as an assertion.
    const endCalls =
        (server.match(/pgPool\.end\(\)/g) || []).length;

    check("G6 server.js ends the pool in exactly ONE place",
        endCalls === 1, String(endCalls));

    // ---- G7 REBUILT: NESTING, NOT A CHARACTER BUDGET ----
    //
    // It read `/performShutdown[\s\S]{0,3000}pgPool.end()/` and
    // CP194 pushed the call past that window by inserting the
    // application-worker drain barrier - which is precisely the
    // thing that SHOULD sit between the start of the shutdown and
    // the pool closing. The body is now 3795 characters and the
    // claim was never about distance: it is "the one pgPool.end()
    // lives INSIDE performShutdown".
    //
    // So the parameter list is skipped, the body is matched by
    // braces, and the call is located within it. A barrier twice
    // this size passes; a pgPool.end() moved anywhere else fails.
    // ReconciliationWiringTest C1 was converted the same way and
    // for the same reason - a bound that needs raising whenever
    // the guarded region legitimately grows is measuring the
    // wrong property.
    //
    // G7b proves the extraction by mutation rather than trusting
    // it, and G7c keeps CP194's ordering claim visible here.
    const bodyOfFunction = (source, name) => {

        const at = source.indexOf(`async function ${name}`);

        if (at === -1) {
            return null;
        }

        // Skip the parameter list - performShutdown destructures,
        // so the first `{` after the name belongs to the
        // PARAMETERS, not the body.
        let depth = 0;
        let closeParen = -1;

        for (let i = source.indexOf("(", at); i < source.length; i += 1) {
            if (source[i] === "(") {
                depth += 1;
            } else if (source[i] === ")") {
                depth -= 1;
                if (depth === 0) {
                    closeParen = i;
                    break;
                }
            }
        }

        const open = source.indexOf("{", closeParen);

        depth = 0;

        for (let i = open; i < source.length; i += 1) {
            if (source[i] === "{") {
                depth += 1;
            } else if (source[i] === "}") {
                depth -= 1;
                if (depth === 0) {
                    return source.slice(open, i + 1);
                }
            }
        }

        return null;

    };

    const shutdownBody = bodyOfFunction(server, "performShutdown");

    check("G7 and that place is the shutdown path",
        shutdownBody !== null &&
        shutdownBody.includes("pgPool.end()"),
        shutdownBody === null
            ? "performShutdown body not found"
            : `${shutdownBody.length} chars`);

    check("G7b the body extraction is not vacuous - it skipped "
        + "the destructured parameter list",
        shutdownBody !== null &&
        shutdownBody.length > 500 &&
        !shutdownBody.startsWith("{ closePool") &&
        shutdownBody.includes("clearInterval(reaperTimer)"),
        "the first brace after the name belongs to the parameters");

    check("G7c (CP194) the worker drain barrier runs BEFORE the "
        + "pool closes - no application work may need the "
        + "database afterwards",
        shutdownBody !== null &&
        shutdownBody.indexOf("drainWorkers(") > -1 &&
        shutdownBody.indexOf("drainWorkers(") <
            shutdownBody.indexOf("pgPool.end()"));

    check("G8 the import of pendingMigrations is unchanged",
        /import \{ pendingMigrations \} from "\.\.\/database\/migrate\.js"/
            .test(server),
        "6P fixed the imported module, not the importer");
}

// ============================================================
section("H. no other module ends the application pool");
// ============================================================

{
    // Repository-wide. A service that ended the shared pool
    // would reproduce this bug from a different direction.
    const files = [
        "../services/AuthService.js",
        "../services/MatchService.js",
        "../services/MatchmakingService.js",
        "../services/MatchSettlementService.js",
        "../services/TournamentService.js",
        "../services/WalletService.js",
        "../services/RankingService.js",
        "../wallet/EscrowService.js",
        "../net/tournamentRooms.js",
        "../net/tournamentNotifier.js",
        "../config/database.js"
    ];

    const offenders = [];

    for (const file of files) {

        const src = executable(await read(file));

        if (/\bpool\.end\(\)/.test(src)) {
            offenders.push(file);
        }

    }

    check("H1 no service ends the shared pool",
        offenders.length === 0,
        JSON.stringify(offenders));

    const dbSrc = executable(await read("../config/database.js"));

    check("H2 the pool module itself never ends it",
        !/\.end\(\)/.test(dbSrc),
        "it creates the pool; stopServer owns closing it");

    check("H3 the pool is a single shared export",
        /export default pool/.test(dbSrc) &&
        (dbSrc.match(/new Pool\(/g) || []).length === 1);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
