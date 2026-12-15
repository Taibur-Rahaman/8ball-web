// ============================================================
// TEST RUNNER
// ============================================================
//
// The project has no test framework and does not need one. Every
// suite is a self-contained Node ESM script that prints its own
// results and sets an exit code. This just discovers them, runs
// them one at a time, and adds up what they report.
//
// ---- the exit-code convention (already in use) ----
//
//   0  every assertion passed
//   1  at least one assertion failed
//   2  the suite skipped itself
//
// Code 2 is how the PostgreSQL-backed suites report that no
// database was reachable (see PlayingRehydrationTest) and how
// suites with skipped assertions report it (see
// RematchAuthorityTest). Honouring it is the whole reason this
// runner exists rather than `node --test`, which would read a
// deliberate skip as a failure.
//
// Suites run SEQUENTIALLY and never in parallel. Several build a
// Rapier world or claim a scratch database, and running those
// concurrently would have them competing for the same resources.
//
// Adds no dependency.
//
// Run: npm test
//      npm test -- --filter=Cloth

// ---- CP437: THE RUNNER MUST READ .env TOO ----
//
// Tripwire A (below) replaces DB_NAME for every spawned suite and
// carries the real database name across as PRODUCTION_DB_NAME, so
// Tripwire B keeps an independent record of what production is.
//
// It read that name from `process.env.DB_NAME` - but .env is
// loaded by each SUITE via `import "dotenv/config"`, never by the
// runner. So in this process DB_NAME was undefined, and every
// child was handed PRODUCTION_DB_NAME="".
//
// Two consequences, both real:
//
//   * ProductionSecurityGateTest P1 failed - the name it checks
//     was an empty string.
//   * scratchDatabase.js fell back to DB_NAME, which Tripwire A
//     had already replaced, so originalDatabaseName() captured
//     the sentinel. Tripwire B's env-derived clause was guarding
//     "8ball_no_database_selected" instead of the real database.
//     The hard-coded FORBIDDEN_DATABASE_NAMES still refused
//     production, so nothing was exposed - but half of B was
//     pointed at the wrong name.
//
// Loading .env here gives Tripwire A the real name to carry.
// dotenv does not overwrite variables that are already set, so a
// child still keeps the sentinel DB_NAME this runner hands it;
// only the previously-missing PRODUCTION_DB_NAME changes.
//
// The runner opens no database connection of its own.
import "dotenv/config";

import { spawn } from "node:child_process";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..");

// Every directory holding *Test.js. The first version of this
// runner listed only the first two, so 15 suites - including the
// client network and UI coverage - were silently not running.
// Anything added here must be a real suite directory; a missing
// entry is invisible, which is exactly how those 15 went unseen.
const TEST_DIRS = [
    "server/tests",
    "src/game3d/tests",
    // Wave 16 (2026-12-15): CueBallDotsTest lived here alone and
    // was in no TEST_DIR, so it never ran (functional audit P2).
    // It was the only orphan *Test.js under src/ or server/;
    // TestRunnerParserTest section F now guards against a repeat.
    "src/game3d/balls/tests",
    "src/game3d/network/tests",
    "src/game3d/ui/tests",
    "src/network/tests",
    "src/match/tests",
    "src/game3d/table/tests",
    "src/ranking/tests",
    "src/tournament/tests"
];

// Generous: the physics suites simulate several full shots at
// 480Hz, which is slow but not stuck.
const TIMEOUT_MS = 600_000;

const ARGV = process.argv.slice(2);


// ============================================================
// CP436: EXPLICIT SUITE PATHS ON THE COMMAND LINE
// ============================================================
//
// ---- THE DEFECT ----
//
//     npm test -- --runInBand server/tests/TestRunnerParserTest.js
//
// printed "Running 232 test suite(s)". ARGV was read, but only
// `--filter=` was ever parsed; a positional path was silently
// discarded and discover() scanned every TEST_DIR regardless. A
// developer asking for one suite got the whole run and no
// indication that their argument had been ignored.
//
// ---- THE RULE ----
//
// An explicit path SELECTS from the discovered suites. It never
// introduces a file. Anything named on the command line must
// already be a discovered `*Test.js` suite in a TEST_DIR, or the
// run stops - so the CLI cannot be used to execute an arbitrary
// file through the runner.
//
// ============================================================
// CP534X.27: EVERY ARGUMENT IS VALIDATED - NOTHING FALLS THROUGH
// ============================================================
//
// CP436 still dropped any positional argument that did not end in
// "Test.js", and ignored any flag it did not know. With nothing left,
// the run fell through to EVERY suite: `run-tests.mjs FooTest` (no
// .js), a directory, a typo'd flag such as --verbosee or --fliter=x,
// or an empty --filter= all meant "run everything", silently.
//
// The contract now:
//
//   (no arguments)              FULL - every discovered suite, and
//                               the run says so
//   path/to/FooTest.js ...      TARGETED - exactly those discovered
//                               suites, each named once
//   --filter=<text>             FILTERED - suites whose file name
//                               contains <text> (case-insensitive),
//                               listed before anything runs
//   --verbose                   print every suite's output
//   --runInBand                 accepted; suites already run one at
//                               a time
//
// Anything else is REFUSED before discovery and before any suite is
// spawned: an unknown or misspelled flag, --filter with no "=" or an
// empty value, a positional that is not a *Test.js file (bare name,
// missing .js, directory, other .js), a wildcard, an absolute path,
// "." or ".." segments, a path that is not a discovered suite, an
// ambiguous bare name, the same suite twice, and --filter together
// with paths (the paths used to win silently). A refusal exits 1
// and runs nothing.
//
// The section between the BEGIN/END markers is pure - no import, no
// I/O - so RunnerArgumentValidationTest can evaluate THIS saved text
// and its mutants directly.

// ---- CP534X.27 SELECTION - BEGIN (pure: no imports, no I/O) ----

/** Flags the runner consumes itself, never suite paths. */
const RUNNER_FLAGS = Object.freeze([
    "--runInBand",
    "--verbose"
]);

/** The only option that takes a value, and only in this form. */
const FILTER_PREFIX = "--filter=";

/**
 * The positional suite paths in `args`.
 *
 * `--runInBand` is accepted and ignored: suites already run one
 * at a time, so it describes what the runner does anyway. It is
 * listed rather than silently swallowed by a generic "starts with
 * a dash" rule, because an unrecognised flag should not be
 * mistaken for a path.
 *
 * @param {string[]} args
 * @returns {string[]}
 */
export function explicitPathArguments(args = []) {

    return args.filter((arg) =>
        typeof arg === "string" &&
        !RUNNER_FLAGS.includes(arg) &&
        !arg.startsWith("--") &&
        arg.endsWith("Test.js"));

}

/** `./a\b.js` and `a/b.js` are the same request. */
const normalisePath = (value) =>
    String(value).replace(/\\/g, "/").replace(/^\.\//, "");

/**
 * Resolve explicit path arguments against the discovered suites.
 *
 * Pure, and exported so the selection can be tested without
 * spawning anything - the same reason parseSuiteSummary and
 * classifySuiteStatus are exported.
 *
 * A request matches either the full repository-relative path
 * (`server/tests/FooTest.js`) or the bare file name
 * (`FooTest.js`). A bare name matching more than one discovered
 * suite is AMBIGUOUS and refused rather than guessed at: two
 * TEST_DIRS may hold the same file name, and picking one would be
 * a coin toss about which test ran.
 *
 * @param {Array<{file: string, name: string}>} discovered
 * @param {string[]} args
 * @returns {{requested: string[], selected: Array, unknown: string[],
 *            ambiguous: string[]}}
 */
export function selectExplicitSuites(discovered = [], args = []) {

    const requested = explicitPathArguments(args).map(normalisePath);

    const unknown = [];
    const ambiguous = [];
    const chosen = new Set();

    for (const request of requested) {

        const byPath = discovered.filter((entry) =>
            normalisePath(entry.file) === request);

        const matches = byPath.length > 0
            ? byPath
            : discovered.filter((entry) => entry.name === request);

        if (matches.length === 0) {
            unknown.push(request);
            continue;
        }

        if (matches.length > 1) {
            ambiguous.push(request);
            continue;
        }

        // A Set keyed on the resolved file deduplicates a suite
        // named twice, so it is never run twice.
        chosen.add(matches[0].file);

    }

    // Discovery order, not argument order: the run stays
    // deterministic however the paths were typed.
    const selected = discovered
        .filter((entry) => chosen.has(entry.file));

    return { requested, selected, unknown, ambiguous };

}

const WILDCARD = /[*?[\]{}]/;

/**
 * CP534X.27: validate EVERY argument; refuse anything not understood.
 *
 * @param {string[]} args
 * @returns {{ok: boolean, problems: string[], mode: string,
 *            paths: string[], filter: string|null, verbose: boolean}}
 */
export function parseRunnerArguments(args = []) {

    const problems = [];
    const paths = [];
    let filter = null;
    let filters = 0;
    let verbose = false;

    for (const arg of args) {

        if (typeof arg !== "string" || arg.trim() === "") {
            problems.push("an empty argument is neither a suite nor an option");
            continue;
        }

        if (arg === "--verbose") {
            verbose = true;
            continue;
        }

        if (arg === "--runInBand") {
            continue;
        }

        if (arg.startsWith(FILTER_PREFIX)) {
            filters += 1;
            const value = arg.slice(FILTER_PREFIX.length).trim();
            if (value === "") {
                problems.push("--filter= has no value - an empty filter " +
                    "would select every suite");
            } else if (WILDCARD.test(value)) {
                problems.push(`--filter=${value}: a filter is a plain ` +
                    "substring of the file name, not a pattern");
            } else {
                filter = value.toLowerCase();
            }
            continue;
        }

        if (arg === "--filter") {
            problems.push("--filter needs \"=<text>\" (for example " +
                "--filter=Cloth); a separate value is not read");
            continue;
        }

        if (arg.startsWith("-")) {
            problems.push(`unknown option "${arg}" - the runner ` +
                "understands --verbose, --runInBand and --filter=<text>");
            continue;
        }

        const request = normalisePath(arg);
        const segments = request.split("/");

        if (WILDCARD.test(request)) {
            problems.push(`"${arg}": wildcards are not expanded - ` +
                "name each suite file");
        } else if (/^[A-Za-z]:/.test(request) || request.startsWith("/")) {
            problems.push(`"${arg}": give a repository-relative path, ` +
                "such as server/tests/FooTest.js");
        } else if (segments.includes("..") || segments.includes(".")) {
            problems.push(`"${arg}": "." and ".." path segments are ` +
                "not allowed");
        } else if (request.endsWith("/")) {
            problems.push(`"${arg}": a directory is not a suite - ` +
                "name each *Test.js file");
        } else if (!request.endsWith("Test.js")) {
            problems.push(`"${arg}": not a *Test.js suite file` +
                (/\.[A-Za-z0-9]+$/.test(request) ? ""
                    : " - a bare name, a directory or a missing .js " +
                      "extension is refused"));
        } else {
            paths.push(arg);
        }

    }

    if (filters > 1) {
        problems.push("--filter= may be given once");
    }

    if (filter !== null && paths.length > 0) {
        problems.push("--filter= cannot be combined with suite paths - " +
            "the paths would silently override it");
    }

    const mode = paths.length > 0 ? "TARGETED"
        : (filter !== null ? "FILTERED" : "FULL");

    return { ok: problems.length === 0, problems, mode, paths,
        filter, verbose };

}

/**
 * CP534X.27: the whole decision - what runs, in which mode, or why
 * nothing does. A refusal never degrades into a wider run.
 *
 * @param {Array<{file: string, name: string}>} discovered
 * @param {string[]} args
 * @returns {{action: "run"|"refuse",
 *            mode: "FULL"|"TARGETED"|"FILTERED"|"REFUSED", suites: Array,
 *            verbose: boolean, problems: string[]}}
 */
export function planRun(discovered = [], args = []) {

    const parsed = parseRunnerArguments(args);

    // A refusal has no mode of its own - never FULL, so it cannot be
    // mistaken for a fall-through to the full run.
    const refuse = (problems) => ({ action: "refuse", mode: "REFUSED",
        suites: [], verbose: parsed.verbose, problems });

    if (!parsed.ok) {
        return refuse(parsed.problems);
    }

    if (parsed.mode === "TARGETED") {

        const selection = selectExplicitSuites(discovered, parsed.paths);

        const problems = [
            ...selection.unknown.map((request) =>
                `NOT A KNOWN TEST SUITE: ${request}`),
            ...selection.ambiguous.map((request) =>
                `AMBIGUOUS - more than one suite is named "${request}". ` +
                "Give the full path.")
        ];

        if (problems.length === 0 &&
            selection.selected.length !== parsed.paths.length) {
            problems.push("the same suite is named more than once - " +
                "name each suite once");
        }

        if (problems.length > 0) {
            return refuse(problems);
        }

        return { action: "run", mode: "TARGETED",
            suites: selection.selected, verbose: parsed.verbose,
            problems: [] };

    }

    const suites = parsed.mode === "FILTERED"
        ? discovered.filter((entry) =>
            entry.name.toLowerCase().includes(parsed.filter))
        : [...discovered];

    if (suites.length === 0) {
        return refuse([parsed.mode === "FILTERED"
            ? `--filter=${parsed.filter} matches no discovered suite`
            : "no test suites were discovered"]);
    }

    return { action: "run", mode: parsed.mode, suites,
        verbose: parsed.verbose, problems: [] };

}

// ---- CP534X.27 SELECTION - END ----

export const STATUS = {
    PASS: "PASS",
    FAIL: "FAIL",
    SKIP: "SKIP",

    // CP439. Exit 2 with assertions run: the suite executed, did
    // not fail, and did NOT run everything it contains. That is
    // neither PASS nor SKIP, and collapsing it into either one
    // loses the only fact a reader needs.
    PARTIAL: "PARTIAL"
};


// ============================================================
// CP399: TRIPWIRE A - NO SUITE INHERITS THE PRODUCTION DATABASE
// ============================================================
//
// ---- THE DEFECT THIS CLOSES ----
//
// .env sets DB_NAME to the production database. The runner used to
// spawn each suite with no `env` option, so every child inherited
// it, and server/config/database.js builds its shared pool AT
// MODULE LOAD from process.env.DB_NAME.
//
// The established discipline handles that: create a scratch
// database, call redirectProcessToScratch(), and only THEN
// dynamically import the application modules, so the pool binds to
// the scratch name. PaymentEventIngestionTest and
// PaymentEventFlowTest both say so in a comment at the top.
//
// But it is a discipline, not a mechanism. A suite that imports
// the route STATICALLY binds the shared pool to the production
// database before any redirect can run - and
// MoneyIngressProviderDispatchTest did exactly that. On a host
// with PostgreSQL actually running, its webhook requests would
// have inserted payment_events rows into production. On a host
// without PostgreSQL it looked like a connection refusal, which is
// why it went unnoticed.
//
// ---- WHAT THIS DOES ----
//
// Every suite is given a DB_NAME that is deliberately NOT a real
// database: a name no deployment uses and that is not a valid
// scratch name either. A suite that forgets to redirect now fails
// to connect to something harmless and says so loudly, instead of
// succeeding against production.
//
// ---- WHY THE REAL NAME IS STILL PASSED ----
//
// TRIPWIRE B (assertNotProduction) refuses the production database
// by name, and it learns that name from the environment at import.
// If this function simply deleted DB_NAME, B would lose half its
// input and the two tripwires would stop being independent -
// exactly what CP399 forbids. So the real name travels as
// PRODUCTION_DB_NAME, which scratchDatabase.js reads in preference
// to DB_NAME.
//
// A and B therefore remain independent: A stops a suite reaching
// production, B stops a scratch helper being pointed at it, and
// neither is implemented in terms of the other.

/** A name that is not production, and not a valid scratch name. */
export const NO_DATABASE_SELECTED = "8ball_no_database_selected";

/** The variable that carries the real production name to the suites. */
export const PRODUCTION_DB_NAME_VAR = "PRODUCTION_DB_NAME";

/**
 * The environment every suite is spawned with.
 *
 * Exported so TestRunnerParserTest can assert it rather than
 * trusting it.
 *
 * @param {object} [env] injectable for tests
 */
export function testSuiteEnvironment(env = process.env) {

    const inherited =
        typeof env.DB_NAME === "string" ? env.DB_NAME.trim() : "";

    return {
        ...env,

        // CP532A: suites run under an EXPLICIT test environment.
        // Development facilities (dev money endpoints, the test
        // rack, __testInternals) no longer open on an unset
        // NODE_ENV, so the runner states it. Unconditional, like
        // Tripwire A: an inherited production or development value
        // from the developer's shell must not leak into a suite.
        // Suites that need another posture (production gates,
        // unset-posture checks) set it themselves, explicitly.
        NODE_ENV: "test",

        // Tripwire A.
        DB_NAME: NO_DATABASE_SELECTED,

        // Tripwire B's input, preserved. An already-set value wins,
        // so a caller that has already separated the two is not
        // overridden.
        [PRODUCTION_DB_NAME_VAR]:
            env[PRODUCTION_DB_NAME_VAR] ?? inherited
    };

}


/**
 * The status of one finished suite.
 *
 * Exported and pure so the RUNNER'S OWN JUDGEMENT can be tested
 * rather than reasoned about - see TestRunnerParserTest. It used
 * to be inline in runOne(), where nothing could reach it.
 *
 * ============================================================
 * CP392: A SUITE THAT RAN NOTHING HAS NOT PASSED
 * ============================================================
 *
 * The defect this closes: `code === 0` returned PASS
 * unconditionally, including when the suite printed no summary at
 * all - meaning NOT ONE assertion executed.
 *
 * That is how a self-skipping suite came to be reported as
 *
 *     PASS  RecoveryFailurePathLivenessTest.js    exit 0
 *
 * while its assertions - including a frozen route hash - never
 * ran. Exit 2 was already handled correctly; exit 0 was not, and
 * a suite whose skip path simply returns rather than calling
 * process.exit(2) lands there.
 *
 * The rule is now the same for both: EXECUTION decides, and the
 * exit code only distinguishes passing from failing among suites
 * that actually did something.
 *
 * This is deliberately a reporting fix. No assertion was touched
 * to produce it, and no suite was made to skip or stop skipping.
 * Suites that genuinely pass are unaffected: they print a summary,
 * so `ran` is true.
 *
 * @param {{code: number, timedOut: boolean, ran: boolean,
 *          failed: number}} outcome
 * @returns {string} one of STATUS
 */
export function classifySuiteStatus({ code, timedOut, ran, failed }) {

    // A timeout or a reported failure is a failure, whatever the
    // exit code says. failed > 0 is checked FIRST and on purpose:
    // a suite that fails assertions and then exits 2 is failing,
    // not skipping.
    if (timedOut || failed > 0) {
        return STATUS.FAIL;
    }

    // ---- NOTHING RAN ----
    //
    // Checked before the exit code, because no exit code can make
    // zero assertions into a pass. A suite that never reached an
    // assertion - no database, an early return, a gate at the top
    // of the file - is SKIPPED.
    //
    // Exit 2 covers two different things and still does: a suite
    // that ran its assertions and merely skipped SOME of them
    // PASSED, and calling that "skipped" would hide 95 real
    // passing assertions behind one gated section. That case is
    // the `ran === true` path below.
    //
    // ---- CP492: A CRASH IS NOT A SKIP ----
    //
    // Only 0 and 2 are skip conventions. A suite that dies before
    // its first assertion - an uncaught throw, a refused
    // connection - exits 1, and calling that SKIP let the whole
    // run exit 0 with the crash listed only as "RAN NO
    // ASSERTIONS". TournamentMatchE2ETest did exactly that when
    // its production census connected to the Tripwire A sentinel.
    if (!ran) {
        return code === 0 || code === 2 ? STATUS.SKIP : STATUS.FAIL;
    }

    // ---- CP439: RAN, BUT NOT ALL OF IT ----
    //
    // THE DEFECT THIS CLOSES. CP392 returned PASS here for both
    // exit 0 and exit 2, so ScratchDatabaseTest - which runs its
    // offline tripwire assertions, cannot reach PostgreSQL, and
    // calls process.exit(2) before the create/migrate/drop half -
    // was reported:
    //
    //     PASS  ScratchDatabaseTest.js   13 passed, 0 failed
    //
    // with "0 skipped" at suite level. Nothing in that line tells
    // a reader that half the suite never executed.
    //
    // CP392's reasoning for the old behaviour was sound as far as
    // it went: a suite that ran 95 assertions and gated one
    // section has NOT "skipped", and calling it SKIP would hide
    // 95 real passes. That argument rules out SKIP. It does not
    // establish PASS - which is the step CP392 got wrong.
    //
    // So exit 2 with assertions run is its own status. PASS now
    // means what it says: the suite ran and ran everything.
    //
    // This is a reporting fix only. No assertion was touched, no
    // suite was made to skip or stop skipping, exit 2 is still
    // emitted and still propagated, and a suite that genuinely
    // passes everything exits 0 and is unaffected.
    if (code === 2) {
        return STATUS.PARTIAL;
    }

    if (code === 0) {
        return STATUS.PASS;
    }

    return STATUS.FAIL;

}

// Not an assertion suite. server/tests/databaseTest.js is a
// manual connectivity check that catches its own error and
// leaves the exit code at 0, so with no database reachable it
// would be counted as a passing suite. Excluded rather than
// reported as a false green; it is still runnable by hand with
// `node server/tests/databaseTest.js`.
const NOT_SUITES = new Set(["databaseTest.js"]);

async function discover() {

    const found = [];

    for (const dir of TEST_DIRS) {

        let entries;

        try {
            entries = await readdir(path.join(ROOT, dir));
        } catch {
            continue;
        }

        for (const name of entries) {

            if (!name.endsWith("Test.js") ||
                NOT_SUITES.has(name)) {
                continue;
            }

            // CP534X.27: discovery is unfiltered. planRun() applies
            // --filter= (which may no longer be combined with paths),
            // so every selection is decided in one pure place.
            found.push({ dir, name, file: path.join(dir, name) });

        }

    }

    return found.sort((a, b) => a.file.localeCompare(b.file));

}

/**
 * Reads a suite's own summary line out of its output.
 *
 * ---- EXPORTED SO IT CAN BE TESTED ----
 *
 * CP224 extracted this from inside runOne, unchanged in
 * behaviour, because the defect it fixes was a PARSING defect and
 * a parser that only exists inside a closure driven by real child
 * processes cannot be given hostile input. TestRunnerParserTest
 * drives it directly. Nothing about how suites are discovered,
 * spawned, ordered or exit-coded is affected.
 *
 * The summary is the LAST match, not the first: a suite may print
 * section totals on the way, and its final word is the one that
 * counts.
 *
 * @param {string} out the suite's combined stdout+stderr
 * @returns {{ran: boolean, passed: number, failed: number,
 *            skipped: number}}
 */
export function parseSuiteSummary(out) {

    const summary = [...String(out ?? "").matchAll(
        /(\d+)\s+passed,\s+(\d+)\s+failed(?:,\s+(\d+)\s+skipped)?/g
    )].pop();

    if (!summary) {
        return { ran: false, passed: 0, failed: 0, skipped: 0 };
    }

    return {
        ran: true,
        passed: Number(summary[1]),
        failed: Number(summary[2]),
        skipped: summary[3] === undefined ? 0 : Number(summary[3])
    };

}


function runOne(entry) {

    return new Promise((resolve) => {

        const started = Date.now();

        const child = spawn(
            process.execPath,
            [path.join(ROOT, entry.file)],
            {
                cwd: ROOT,
                stdio: ["ignore", "pipe", "pipe"],
                env: testSuiteEnvironment()
            }
        );

        let out = "";
        let timedOut = false;

        const timer = setTimeout(() => {
            timedOut = true;
            child.kill("SIGKILL");
        }, TIMEOUT_MS);

        child.stdout.on("data", (d) => {
            out += d;
        });

        child.stderr.on("data", (d) => {
            out += d;
        });

        child.on("close", (code) => {

            clearTimeout(timer);

            // ---- CP224: ONE MATCH, NOT TWO ----
            //
            // The skipped count used to be read by a SEPARATE
            // /(\d+)\s+skipped/ scan over the whole output, which
            // is a lexical scanner reading something that is not
            // the summary. Any suite logging a line like
            //
            //     ... attempted=3 opened=0 seen=3 skipped=0 ...
            //
            // fed it the "3" from `seen=3`, the space, and then
            // the literal word `skipped` - so CP223's alert suite
            // was reported as "3 skipped" while skipping nothing.
            // It inflated the release gate's aggregate, which is
            // the number a human reads to decide whether to ship.
            //
            // Anchoring the count to the summary line closes it.
            // Nothing about EXECUTION changes.
            const parsed = parseSuiteSummary(out);

            const ran = parsed.ran;
            const failedCount = parsed.failed;

            // CP392: one pure, exported decision. See
            // classifySuiteStatus - a suite that ran no
            // assertions is SKIPPED whatever its exit code.
            const status = classifySuiteStatus({
                code,
                timedOut,
                ran,
                failed: failedCount
            });

            resolve({
                ...entry,
                status,
                code,
                timedOut,
                passed: parsed.passed,
                failed: failedCount,
                skipped: parsed.skipped,
                ranAssertions: ran,
                ms: Date.now() - started,
                out
            });

        });

    });

}

// ---- CP224: RUN ONLY WHEN INVOKED DIRECTLY ----
//
// Everything below this line used to execute on IMPORT, so
// importing this module to reach one exported function would
// discover and run all 172 suites. The same guard the operator
// scripts already use (backup-database.mjs, restore-database.mjs,
// verify-database-backup.mjs), for the same reason.
//
// `npm test` and `node scripts/run-tests.mjs` are unaffected:
// both invoke this file directly, so the check is true and the
// runner behaves exactly as before.
const invokedDirectly =
    process.argv[1] &&
    process.argv[1].endsWith("run-tests.mjs");

if (!invokedDirectly) {
    // Importers get the exports and nothing else.
} else {

// ---- CP534X.27: validate, decide, show - then and only then run ----
//
// The arguments are checked BEFORE discovery, and the whole decision
// is planRun()'s: a refusal prints why, runs nothing and exits 1. It
// can never widen into a fuller run.
const refuseRun = (problems) => {

    console.log("\n  RUNNER ARGUMENTS REFUSED - nothing was run:\n");

    for (const problem of problems) {
        console.log(`    ${problem}`);
    }

    console.log(
        "\n  Usage: node scripts/run-tests.mjs [--verbose] [--runInBand]" +
        "\n         [--filter=<text> | <path>/<Name>Test.js ...]" +
        "\n  With no arguments every discovered suite runs." +
        "\n  The runner only executes *Test.js suites it has discovered" +
        "\n  in its own TEST_DIRS.\n");

    process.exit(1);

};

const parsedArguments = parseRunnerArguments(ARGV);

if (!parsedArguments.ok) {
    refuseRun(parsedArguments.problems);
}

const plan = planRun(await discover(), ARGV);

if (plan.action !== "run") {
    refuseRun(plan.problems);
}

const suites = plan.suites;
const VERBOSE = plan.verbose;

console.log(`\nSelection: ${plan.mode} - ${suites.length} suite(s)` +
    (plan.mode === "FULL" ? " (no arguments: every discovered suite)" : ""));

for (const entry of suites) {
    console.log(`  - ${entry.file.replace(/\\/g, "/")}`);
}

console.log(`\nRunning ${suites.length} test suite(s)\n`);

const results = [];

for (const entry of suites) {

    const r = await runOne(entry);

    results.push(r);

    const tag =
        r.status === STATUS.PASS ? "PASS"
            : r.status === STATUS.SKIP ? "SKIP"
                : r.status === STATUS.PARTIAL ? "PARTIAL"
                    : "FAIL";

    const detail = r.timedOut
        ? `timed out after ${TIMEOUT_MS / 1000}s`
        // CP439: a partial suite must never render as a clean
        // count. A suite can exit 2 having reported NO skipped
        // assertions at all (it bailed out before counting them),
        // which is exactly how ScratchDatabaseTest read as
        // "13 passed, 0 failed" - indistinguishable from a pass.
        : r.status === STATUS.PARTIAL
            ? `${r.passed} passed, ${r.failed} failed, ` +
              (r.skipped
                  ? `${r.skipped} NOT run`
                  : "some NOT run") +
              ` (exit ${r.code})`
        : r.ranAssertions
            ? `${r.passed} passed, ${r.failed} failed` +
              (r.skipped ? `, ${r.skipped} skipped` : "")
            // CP392: say WHY, and never imply a result. The old
            // text read "exit 0" here for a suite that ran
            // nothing, which looked like a clean pass.
            : (r.status === STATUS.SKIP
                ? `skipped - no assertions ran (exit ${r.code})`
                : `crashed before any assertion ran (exit ${r.code})`);

    console.log(
        `  ${tag.padEnd(7)}  ${r.name.padEnd(42)} ` +
        `${detail.padEnd(46)} ${(r.ms / 1000).toFixed(1)}s`);

    // A failing suite's own output is the useful part.
    if (r.status === STATUS.FAIL || VERBOSE) {
        console.log(
            r.out.split("\n").map((l) => `        ${l}`).join("\n"));
    }

}

// ---- totals ----

const totals = results.reduce((acc, r) => ({
    passed: acc.passed + r.passed,
    failed: acc.failed + r.failed,
    skipped: acc.skipped + r.skipped
}), { passed: 0, failed: 0, skipped: 0 });

const byStatus = (s) =>
    results.filter((r) => r.status === s).length;

console.log(`\n${"-".repeat(70)}`);
console.log(
    `  suites   ${results.length} total   ` +
    `${byStatus(STATUS.PASS)} passed   ` +
    `${byStatus(STATUS.FAIL)} failed   ` +
    `${byStatus(STATUS.PARTIAL)} partial   ` +
    `${byStatus(STATUS.SKIP)} skipped`);
console.log(
    `  asserts  ${totals.passed} passed   ` +
    `${totals.failed} failed   ` +
    `${totals.skipped} skipped`);

const dbSkipped = results.filter(
    (r) => r.status === STATUS.SKIP && !r.ranAssertions);

if (dbSkipped.length) {

    // CP392: the wording no longer asserts a CAUSE. Most of these
    // are an unreachable PostgreSQL, but a suite can reach this
    // list by returning early for any reason, and naming the
    // wrong cause is how a reader stops reading the list.
    console.log(
        `\n  ${dbSkipped.length} suite(s) RAN NO ASSERTIONS ` +
        "- these are NOT passing:");

    for (const r of dbSkipped) {
        console.log(`    ${r.name}  (exit ${r.code})`);
    }

}

// CP439: the partial suites get their own callout, for the same
// reason the RAN NO ASSERTIONS list exists - a status column is
// easy to skim past, and "PASS" next to a security gate is how a
// reader concludes something was verified when it was not.
const partial = results.filter((r) => r.status === STATUS.PARTIAL);

if (partial.length) {

    console.log(
        `\n  ${partial.length} suite(s) did NOT run every assertion ` +
        "- these are NOT fully verified:");

    for (const r of partial) {
        console.log(
            `    ${r.name}  (exit ${r.code}, ` +
            `${r.passed} ran and passed, ` +
            `${r.skipped || "an unreported number of"} not run)`);
    }

}

const failures = results.filter((r) => r.status === STATUS.FAIL);

if (failures.length) {
    console.log(`\n  FAILING SUITES:`);
    for (const r of failures) {
        console.log(`    ${r.name}`);
    }
}

console.log("");

process.exit(failures.length > 0 ? 1 : 0);

}
