// ============================================================
// TEST RUNNER SUMMARY PARSER - CP224 PHASE 15
// ============================================================
//
// CP223 found that the release gate was reporting skipped
// assertions that did not exist. The runner read its skip count
// with a separate scan:
//
//     /(\d+)\s+skipped/
//
// over the SUITE'S ENTIRE OUTPUT. CP223's alert suite logs a
// reconciliation line that contains
//
//     attempted=3 opened=0 seen=3 skipped=0 failed=3
//
// and the scanner matched the "3" from `seen=3`, the space, and
// the literal word `skipped` - reporting 3 skipped assertions in
// a suite that skipped none.
//
// ---- WHY THIS IS WORTH A SUITE ----
//
// The number was cosmetic in the sense that it fed no pass/fail
// decision. It was not cosmetic in the sense that matters: the
// aggregate at the bottom of a full run is what a human reads
// before deciding to ship, and a gate that overstates how much it
// skipped is a gate nobody can calibrate. A release gate whose
// own arithmetic is wrong is not a gate.
//
// ---- THE NINETEENTH INSTANCE ----
//
// This is the same hazard class this repository has now hit
// nineteen times: a scanner matching text that LOOKS like the
// thing it is looking for. /tron/i inside "stronger". `[ \t]+$`
// where \t was the letter t. `data.userId` inside
// `socket.data.userId`. indexOf("reapPayouts") finding the
// import rather than the call. It is worth noticing that this
// time the scanner was in the test infrastructure itself.
//
// ---- SCOPE ----
//
// Parsing only. Discovery, spawning, ordering, timeouts and the
// exit-code convention are untouched, and P4 below asserts that
// by pinning the exit-code branch that decides PASS/SKIP.

import fs from "node:fs";

import path from "node:path";
import { execFileSync } from "node:child_process";

import {
    parseSuiteSummary,
    classifySuiteStatus,
    explicitPathArguments,
    selectExplicitSuites
} from "../../scripts/run-tests.mjs";

const RUNNER_SOURCE = fs.readFileSync(
    new URL("../../scripts/run-tests.mjs", import.meta.url), "utf8");

let passed = 0;
let failed = 0;

function check(label, condition, detail) {

    if (condition) {
        passed += 1;
        console.log(`  PASS  ${label}`);
        return;
    }

    failed += 1;
    console.log(`  FAIL  ${label}` +
        (detail === undefined ? "" : `  -> ${detail}`));

}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

console.log("\nTEST RUNNER SUMMARY PARSER\n");


// ============================================================
section("R. the defect CP223 found");
// ============================================================

// The exact line CP223's suite prints, verbatim.
const CP223_LOG =
    "[reconciliation] RECONCILIATION_PERSISTENCE_FAILURE " +
    "severity=CRITICAL outcome=PERSISTENCE_FAILURE " +
    "classification=TOTAL_PERSISTENCE_FAILURE attempted=3 " +
    "opened=0 seen=3 skipped=0 failed=3 consecutiveFailures=1 " +
    "occurredAt=2026-09-18T12:29:46.745Z transport=NOT_CONFIGURED";

const CP223_OUTPUT = `\n${CP223_LOG}\n\n  49 passed, 0 failed\n`;

check("R1 the CP223 output reports ZERO skipped, not three",
    parseSuiteSummary(CP223_OUTPUT).skipped === 0,
    parseSuiteSummary(CP223_OUTPUT).skipped);

check("R2 and still reports the real pass/fail counts",
    parseSuiteSummary(CP223_OUTPUT).passed === 49 &&
    parseSuiteSummary(CP223_OUTPUT).failed === 0 &&
    parseSuiteSummary(CP223_OUTPUT).ran === true);

// ---- THE CONTROL ----
//
// Without this, R1 passes just as well against a parser that
// always returns 0 - which would be a worse defect than the one
// being fixed, because real skips would vanish from the gate.
check("R1-CONTROL the OLD regex really did match that line - "
    + "R1 is not passing by being blind",
    (() => {
        const old = [...CP223_OUTPUT.matchAll(/(\d+)\s+skipped/g)]
            .pop();
        return old !== undefined && Number(old[1]) === 3;
    })(),
    "if this fails, the defect was never real");


// ============================================================
section("P. a real skip is still counted");
// ============================================================

// RematchAuthorityTest's actual summary line.
const REAL_SKIP = "\n  38 passed, 0 failed, 5 skipped\n\n" +
    "  NOTE: skipped assertions did NOT run and must not be " +
    "reported as passing.\n";

check("P1 a genuine skipped count survives the fix",
    parseSuiteSummary(REAL_SKIP).skipped === 5,
    parseSuiteSummary(REAL_SKIP).skipped);

check("P2 with its pass and fail counts intact",
    parseSuiteSummary(REAL_SKIP).passed === 38 &&
    parseSuiteSummary(REAL_SKIP).failed === 0);

check("P3 a suite with no summary at all reports ran=false - "
    + "this is what makes exit 2 mean SKIP rather than PASS",
    (() => {
        const r = parseSuiteSummary(
            "\n  SKIPPED - no database reachable.\n");
        return r.ran === false && r.passed === 0 &&
            r.failed === 0 && r.skipped === 0;
    })());

// ---- P4 WAS REWRITTEN IN CP392, AND WHY ----
//
// P4 used to assert two SOURCE PATTERNS:
//
//     /status = ran ? STATUS.PASS : STATUS.SKIP/
//     /if (timedOut || failedCount > 0)/
//
// It had to, because the decision was inline in runOne() where no
// test could reach it. CP392 made that decision an exported pure
// function, so the claim can now be asserted on BEHAVIOUR instead
// - which is what P4 was always trying to say.
//
// The claim itself is unchanged and is not weakened: PASS/SKIP
// still turns on `ran`, and a nonzero failed count is still
// judged ahead of the exit code. Section C covers the full
// decision table; these four are the invariants P4 named.
//
// What DID change is the thing CP392 was authorised to change:
// exit 0 with no assertions executed is now SKIP rather than
// PASS. P4's old regex could not have detected that bug, because
// the bug lived in the branch the regex did not quote.

check("P4 EXECUTION SEMANTICS: PASS/SKIP still turns on whether "
    + "assertions RAN, and a nonzero failed count is still "
    + "judged ahead of the exit code",
    classifySuiteStatus(
        { code: 0, ran: true, failed: 0, timedOut: false }) === "PASS" &&
    classifySuiteStatus(
        { code: 0, ran: false, failed: 0, timedOut: false }) === "SKIP" &&
    // CP439 changed this one line from "PASS" to "PARTIAL". The
    // claim P4 names is unchanged and is not weakened: PASS/SKIP
    // still turns on `ran`. What changed is that exit 2 with
    // assertions run is no longer allowed to borrow PASS.
    classifySuiteStatus(
        { code: 2, ran: true, failed: 0, timedOut: false }) === "PARTIAL" &&
    classifySuiteStatus(
        { code: 2, ran: false, failed: 0, timedOut: false }) === "SKIP" &&
    classifySuiteStatus(
        { code: 0, ran: true, failed: 3, timedOut: false }) === "FAIL");

check("P4b and the fail-first guard is still WRITTEN that way - "
    + "a suite that fails assertions and then exits 2 must not "
    + "be read as a skip",
    /if\s*\(timedOut\s*\|\|\s*failed\s*>\s*0\)/
        .test(RUNNER_SOURCE),
    "the failed-count check must precede the exit-code branches");

check("P4c the NOTHING-RAN guard is present, and the old "
    + "unconditional pass-on-exit-0 is gone",
    // CP492: the guard now also turns a crash into FAIL - see C9.
    /if \(!ran\) \{\s*return code === 0 \|\| code === 2 \? STATUS\.SKIP : STATUS\.FAIL;/
        .test(RUNNER_SOURCE) &&
    !/else if \(code === 0\) \{\s*status = STATUS\.PASS;/
        .test(RUNNER_SOURCE),
    "exit 0 must not be able to mean PASS on its own");

check("P5 importing the runner does NOT run the suites - the "
    + "direct-invocation guard is present",
    /invokedDirectly/.test(RUNNER_SOURCE) &&
    /endsWith\("run-tests\.mjs"\)/.test(RUNNER_SOURCE));

check("P5-CONTROL and this suite proves it behaviourally - it "
    + "imported the runner and is still the only thing running",
    typeof parseSuiteSummary === "function");


// ============================================================
section("H. arbitrary suite output cannot corrupt the aggregate");
// ============================================================

// Each of these is a line a suite could legitimately print. None
// of them is a summary, and none may contribute a count.
const HOSTILE = [
    ["a metrics line", "  seen=9 skipped=0 failed=0"],
    ["prose", "  12 skipped rows were ignored by the importer"],
    ["a test NAME containing the words",
        "  PASS  B7 47 passed, 9 failed is not a summary line"],
    ["a json blob",
        '  {"passed":99,"failed":99,"skipped":99}'],
    ["a table row", "  | 7 passed | 3 failed | 4 skipped |"],
    ["an assertion label",
        "  PASS  the report says 5 skipped"],
    ["a log with a bare count", "  total=4 skipped"]
];

for (const [what, line] of HOSTILE) {

    const out = `${line}\n\n  10 passed, 0 failed\n`;
    const r = parseSuiteSummary(out);

    check(`H-${what} cannot change the counts`,
        r.passed === 10 && r.failed === 0 && r.skipped === 0,
        `${r.passed}/${r.failed}/${r.skipped}`);

}

// ---- THE ONE THAT IS ALLOWED TO WIN ----
//
// A suite printing something summary-shaped BEFORE its real
// summary must lose to the real one, because the parser takes the
// LAST match. Asserted rather than assumed: it is the property
// that lets a suite print section totals safely.
check("H-last the FINAL summary wins over an earlier one",
    (() => {
        const r = parseSuiteSummary(
            "  section A: 3 passed, 0 failed\n" +
            "  section B: 4 passed, 0 failed\n" +
            "\n  7 passed, 0 failed, 2 skipped\n");
        return r.passed === 7 && r.skipped === 2;
    })());

check("H-nul non-string input does not throw",
    (() => {
        for (const value of [null, undefined, 0, {}, []]) {
            const r = parseSuiteSummary(value);
            if (r.ran !== false || r.skipped !== 0) {
                return false;
            }
        }
        return true;
    })());

check("H-separated a skipped count on its own LINE is not part "
    + "of the summary and is not counted",
    (() => {
        const r = parseSuiteSummary(
            "  10 passed, 0 failed\n  3 skipped\n");
        return r.skipped === 0;
    })(),
    "the count must be attached to the pass/fail pair");


// ============================================================
section("A. the aggregate a human reads");
// ============================================================

// The number CP223 reported for the full tree was 55 skipped,
// and some of that was this defect. The parser cannot fix the
// aggregate on its own - but it can guarantee that summing
// parsed results never counts a log line.
check("A1 summing many suites counts only real skips",
    (() => {

        const suites = [
            CP223_OUTPUT,                       // 0 real
            REAL_SKIP,                          // 5 real
            "  20 passed, 0 failed\n",          // 0
            "  seen=7 skipped=0\n  8 passed, 0 failed\n" // 0
        ];

        const total = suites
            .map(parseSuiteSummary)
            .reduce((sum, r) => sum + r.skipped, 0);

        return total === 5;

    })());


// ============================================================
// CP392 - THE RUNNER'S OWN JUDGEMENT
// ============================================================
//
// parseSuiteSummary answers "what did the suite report". These
// assertions cover the decision that USES that answer, which
// until CP392 was inline in runOne() where nothing could reach
// it.
//
// ---- THE DEFECT ----
//
// `code === 0` returned PASS unconditionally, including when no
// summary was printed at all - meaning not one assertion ran. So
// a suite whose skip path returns (rather than calling
// process.exit(2)) was reported:
//
//     PASS  RecoveryFailurePathLivenessTest.js    exit 0
//
// with its assertions - including a frozen whole-file route hash
// - never executed. That is the false green CP391 reported and
// CP392 closes.

console.log("\n  -- C. runner classification (CP392) --");

const classify = (code, ran, failed = 0, timedOut = false) =>
    classifySuiteStatus({ code, ran, failed, timedOut });

check("C1 THE DEFECT: exit 0 with NO assertions run is SKIP, " +
    "never PASS",
    classify(0, false) === "SKIP",
    classify(0, false));

check("C2 exit 0 WITH assertions run is PASS",
    classify(0, true) === "PASS");

check("C3 exit 2 with no assertions run is SKIP - unchanged",
    classify(2, false) === "SKIP");

// ---- C4 WAS REWRITTEN IN CP439, AND WHY ----
//
// C4 asserted that exit 2 with assertions run is PASS. CP392's
// reason was that a suite which ran 95 assertions and gated one
// section has not "skipped" - true, and still true. But that
// rules out SKIP; it does not establish PASS, and the gap is
// where ScratchDatabaseTest came to be printed
//
//     PASS  ScratchDatabaseTest.js   13 passed, 0 failed
//
// with its create/migrate/drop half never executed. CP439 gives
// that case its own status instead of borrowing either one.

check("C4 THE DEFECT: exit 2 WITH assertions run is PARTIAL - " +
    "it ran, it did not fail, and it did not run everything",
    classify(2, true) === "PARTIAL",
    classify(2, true));

check("C4b and PARTIAL is neither of the two statuses it used " +
    "to be collapsed into",
    classify(2, true) !== "PASS" &&
    classify(2, true) !== "SKIP");

check("C4c PASS now means the suite ran EVERYTHING - exit 0 is " +
    "the only route to it",
    classify(0, true) === "PASS" &&
    [1, 2, 7, 137].every((code) => classify(code, true) !== "PASS"));

check("C4d the four exit codes stay distinguishable from one " +
    "another - no two collapse",
    new Set([
        classify(0, true),
        classify(1, true),
        classify(2, true),
        classify(0, false)
    ]).size === 4);

check("C5 a reported failure is FAIL whatever the exit code - " +
    "failed > 0 is judged BEFORE the code",
    classify(0, true, 1) === "FAIL" &&
    classify(2, true, 1) === "FAIL" &&
    classify(1, true, 1) === "FAIL");

check("C6 a timeout is FAIL even with a clean exit code and " +
    "assertions run",
    classify(0, true, 0, true) === "FAIL");

check("C7 an unexpected exit code with assertions run is FAIL",
    classify(7, true) === "FAIL" &&
    classify(1, true) === "FAIL");

check("C8 NOTHING-RAN beats every exit code - no code can turn " +
    "zero assertions into a pass",
    [0, 1, 2, 7, 137].every((code) =>
        classify(code, false) !== "PASS"));

check("C9 CP492: a suite that CRASHES before any assertion is " +
    "FAIL, not SKIP - only exit 0 and exit 2 are skip conventions",
    [1, 7, 137].every((code) => classify(code, false) === "FAIL") &&
    classify(0, false) === "SKIP" &&
    classify(2, false) === "SKIP",
    [1, 7, 137].map((code) => classify(code, false)).join(","));

// ---- END-TO-END: two real suites, through the real runner ----
//
// Section 1 of the brief asks for the runner to be proved with
// one known-skipped and one known-passing suite. These are
// written to disk, executed by the REAL runner via --filter, and
// its printed classification is read back.
//
// The skipping fixture deliberately exits 0 WITHOUT a summary -
// which is exactly the shape that used to be reported PASS.

console.log("\n  -- D. end-to-end, through the real runner --");

const FIXTURE_DIR = path.join(process.cwd(), "server/tests");

const PASSING = path.join(FIXTURE_DIR, "Cp392FixturePassTest.js");
const SKIPPING = path.join(FIXTURE_DIR, "Cp392FixtureSkipTest.js");

// CP439. The ScratchDatabaseTest shape: assertions DID run and
// passed, then the suite exited 2 before the rest of itself,
// reporting no skipped count at all. Until CP439 this printed
// PASS.
const PARTIALLY = path.join(FIXTURE_DIR, "Cp392FixturePartialTest.js");

let runnerOutput = "";

try {

    fs.writeFileSync(PASSING,
        "// CP392 fixture: runs one assertion and passes.\n" +
        "console.log('  PASS  fixture assertion');\n" +
        "console.log('\\n  1 passed, 0 failed\\n');\n" +
        "process.exit(0);\n");

    // Exits 0 having printed NO summary - the false-green shape.
    fs.writeFileSync(SKIPPING,
        "// CP392 fixture: self-skips and exits 0 with no summary.\n" +
        "console.log('  SKIP  fixture gate  no database');\n" +
        "process.exit(0);\n");

    fs.writeFileSync(PARTIALLY,
        "// CP439 fixture: runs assertions, then self-skips the\n" +
        "// rest and exits 2 WITHOUT reporting a skipped count.\n" +
        "console.log('  PASS  fixture assertion');\n" +
        "console.log('\\n  2 passed, 0 failed\\n');\n" +
        "process.exit(2);\n");

    runnerOutput = execFileSync(
        process.execPath,
        ["scripts/run-tests.mjs", "--filter=Cp392Fixture"],
        { cwd: process.cwd(), encoding: "utf8", timeout: 60_000 }
    );

} catch (error) {

    // The runner exits non-zero when anything is skipped or
    // failing, so a thrown error is expected here; its stdout is
    // what matters.
    runnerOutput = `${error.stdout ?? ""}${error.stderr ?? ""}`;

} finally {

    for (const file of [PASSING, SKIPPING, PARTIALLY]) {
        try {
            fs.unlinkSync(file);
        } catch { /* already gone */ }
    }

}

check("D1 the real runner reports the passing fixture as PASS",
    /PASS\s+Cp392FixturePassTest\.js/.test(runnerOutput),
    runnerOutput.split("\n").filter((l) => /Cp392/.test(l)).join(" | "));

check("D2 THE FIX, END TO END: the real runner reports the " +
    "exit-0 self-skipping fixture as SKIP, not PASS",
    /SKIP\s+Cp392FixtureSkipTest\.js/.test(runnerOutput) &&
    !/PASS\s+Cp392FixtureSkipTest\.js/.test(runnerOutput),
    runnerOutput.split("\n").filter((l) => /Cp392/.test(l)).join(" | "));

check("D3 and it says WHY rather than printing a bare exit code",
    /Cp392FixtureSkipTest\.js\s+skipped - no assertions ran/
        .test(runnerOutput));

check("D4 the skip is listed as explicitly NOT passing",
    /RAN NO ASSERTIONS[\s\S]*Cp392FixtureSkipTest/.test(runnerOutput));

check("D6 CP439 END TO END: the real runner reports the exit-2 " +
    "fixture as PARTIAL, not PASS",
    /PARTIAL\s+Cp392FixturePartialTest\.js/.test(runnerOutput) &&
    !/PASS\s+Cp392FixturePartialTest\.js/.test(runnerOutput),
    runnerOutput.split("\n").filter((l) => /Cp392/.test(l)).join(" | "));

check("D7 and it does not render as a clean count - the detail " +
    "says some assertions were NOT run",
    /Cp392FixturePartialTest\.js\s+2 passed, 0 failed, some NOT run \(exit 2\)/
        .test(runnerOutput),
    runnerOutput.split("\n").filter((l) => /Partial/.test(l)).join(" | "));

check("D8 the partial suite is called out as NOT fully verified",
    /did NOT run every assertion[\s\S]*Cp392FixturePartialTest/
        .test(runnerOutput));

check("D9 PARTIAL is NOT counted in the suite-level passed total " +
    "- one fixture passed, and it was the passing one",
    /suites\s+3 total\s+1 passed/.test(runnerOutput),
    runnerOutput.split("\n").filter((l) => /suites/.test(l)).join(" | "));

check("D5 the fixtures were cleaned up",
    !fs.existsSync(PASSING) && !fs.existsSync(SKIPPING) &&
    !fs.existsSync(PARTIALLY));

// ============================================================
// CP436 - EXPLICIT SUITE PATHS ON THE COMMAND LINE
// ============================================================
//
// `npm test -- --runInBand server/tests/TestRunnerParserTest.js`
// used to print "Running 232 test suite(s)": ARGV was read but
// only `--filter=` was parsed, so a positional path was discarded
// and every TEST_DIR was scanned anyway.
//
// The selection is a pure function over the DISCOVERED list, so
// it is tested here rather than by spawning the runner. The rule
// it encodes is that a path SELECTS a known suite and can never
// introduce a file.

console.log("\n  -- E. explicit suite paths (CP436) --");

const DISCOVERED = Object.freeze([
    { dir: "server/tests", name: "AlphaTest.js",
      file: "server/tests/AlphaTest.js" },
    { dir: "server/tests", name: "BetaTest.js",
      file: "server/tests/BetaTest.js" },
    { dir: "src/match/tests", name: "GammaTest.js",
      file: "src/match/tests/GammaTest.js" },
    // The same file name in two directories - the ambiguity case.
    { dir: "src/ranking/tests", name: "BetaTest.js",
      file: "src/ranking/tests/BetaTest.js" }
]);

const pick = (...args) => selectExplicitSuites(DISCOVERED, args);

check("E1 no positional path means NO explicit selection, so the "
    + "full discovered run is untouched",
    explicitPathArguments([]).length === 0 &&
    explicitPathArguments(["--runInBand"]).length === 0 &&
    explicitPathArguments(["--verbose", "--filter=Cloth"]).length === 0);

check("E2 one full path selects exactly one suite",
    (() => {
        const r = pick("server/tests/AlphaTest.js");
        return r.selected.length === 1 &&
            r.selected[0].file === "server/tests/AlphaTest.js" &&
            r.unknown.length === 0;
    })());

check("E3 two paths select exactly two suites",
    (() => {
        const r = pick("server/tests/AlphaTest.js",
            "src/match/tests/GammaTest.js");
        return r.selected.length === 2;
    })());

check("E4 --runInBand is consumed as a flag, never treated as a "
    + "path",
    (() => {
        const r = pick("--runInBand", "server/tests/AlphaTest.js");
        return r.selected.length === 1 && r.unknown.length === 0;
    })());

check("E5 a leading ./ and a backslash separator resolve to the "
    + "same suite",
    pick("./server/tests/AlphaTest.js").selected.length === 1 &&
    pick("server\\tests\\AlphaTest.js").selected.length === 1);

check("E6 a BARE file name resolves when it is unambiguous",
    (() => {
        const r = pick("GammaTest.js");
        return r.selected.length === 1 &&
            r.selected[0].file === "src/match/tests/GammaTest.js";
    })());

check("E7 a bare name matching TWO directories is refused as "
    + "ambiguous, not guessed at",
    (() => {
        const r = pick("BetaTest.js");
        return r.selected.length === 0 &&
            r.ambiguous.length === 1 &&
            r.ambiguous[0] === "BetaTest.js";
    })());

check("E8 THE SAFETY RULE: a path that is not a discovered suite "
    + "is reported unknown and selects nothing - the CLI cannot "
    + "introduce a file to execute",
    (() => {
        const r = pick("server/tests/NotDiscoveredTest.js");
        return r.selected.length === 0 &&
            r.unknown.length === 1;
    })());

check("E8b and that includes a real file in a directory the "
    + "runner does not scan",
    pick("scripts/run-tests.mjs").requested.length === 0);

check("E9 the same suite named twice runs ONCE",
    (() => {
        const r = pick("server/tests/AlphaTest.js",
            "./server/tests/AlphaTest.js", "AlphaTest.js");
        return r.selected.length === 1;
    })());

check("E10 selection is in DISCOVERY order, not argument order, "
    + "so the run is deterministic however the paths were typed",
    (() => {
        const a = pick("src/match/tests/GammaTest.js",
            "server/tests/AlphaTest.js");
        const b = pick("server/tests/AlphaTest.js",
            "src/match/tests/GammaTest.js");
        return JSON.stringify(a.selected.map((e) => e.file)) ===
            JSON.stringify(b.selected.map((e) => e.file)) &&
            a.selected[0].file === "server/tests/AlphaTest.js";
    })());

check("E11 NON-VACUITY: the selector is actually narrowing - an "
    + "empty argument list selects nothing rather than everything",
    pick().selected.length === 0 &&
    DISCOVERED.length === 4);

// CP534X.27: the wiring moved into planRun(), which calls
// selectExplicitSuites() for paths; the arguments are validated before
// discovery and a refusal exits before anything is spawned.
check("E12 and the runner WIRES it - arguments are validated, then "
    + "planRun() narrows discover() before anything is spawned",
    (() => {
        const src = fs.readFileSync(
            "scripts/run-tests.mjs", "utf8");
        return /selectExplicitSuites\(discovered, parsed\.paths\)/.test(src) &&
            /const plan = planRun\(await discover\(\), ARGV\);/.test(src) &&
            /const suites = plan\.suites;/.test(src) &&
            src.indexOf("parseRunnerArguments(ARGV)") <
                src.indexOf("planRun(await discover(), ARGV)");
    })());

// ---- F. NO ORPHAN SUITES (Wave 16, 2026-12-15) ----
//
// CueBallDotsTest sat in src/game3d/balls/tests, a directory in
// no TEST_DIR, so the runner never discovered it and it never
// ran (functional audit 2026-12-15, P2). It was the only orphan
// *Test.js under src/ or server/. Adding its directory fixes
// that one suite; this section fixes the class: every *Test.js
// under src/ or server/ must live in a directory the runner
// scans, parsed from the runner's own source so the two cannot
// drift apart silently again.
section("F. no orphan suites outside the runner's TEST_DIRS");

{
    const block = RUNNER_SOURCE.match(
        /const TEST_DIRS = \[([\s\S]*?)\];/);
    const dirs = block
        ? [...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1])
        : [];

    const orphansOf = (files, scanned) => files.filter(
        (f) => !scanned.includes(
            f.slice(0, f.lastIndexOf("/"))));

    const walk = (dir) => fs.readdirSync(dir, {
        withFileTypes: true
    }).flatMap((entry) => {
        const rel = `${dir}/${entry.name}`;
        if (entry.isDirectory()) {
            return entry.name === "node_modules"
                ? [] : walk(rel);
        }
        return entry.name.endsWith("Test.js") ? [rel] : [];
    });

    const suites = [...walk("src"), ...walk("server")];
    const orphans = orphansOf(suites, dirs);

    check("F1 the runner declares a non-empty TEST_DIRS",
        dirs.length > 0, JSON.stringify(dirs));

    check("F2 every *Test.js under src/ and server/ is in a "
        + "scanned directory",
        orphans.length === 0, JSON.stringify(orphans));

    check("F3 CueBallDotsTest is discovered, not orphaned",
        suites.includes(
            "src/game3d/balls/tests/CueBallDotsTest.js")
        && dirs.includes("src/game3d/balls/tests"));

    check("F4 NON-VACUITY: the orphan check bites on a suite "
        + "in an unscanned directory",
        orphansOf(
            ["src/game3d/balls/tests/CueBallDotsTest.js",
             "src/nowhere/tests/GhostTest.js"],
            dirs).join(",")
            === "src/nowhere/tests/GhostTest.js");

    check("F5 the walk actually found the suite tree",
        suites.length > 400, String(suites.length));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);
