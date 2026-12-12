// Run: node server/tests/RunnerArgumentValidationTest.js
//
// ============================================================
// CP534X.27: THE RUNNER FAILS CLOSED ON ITS ARGUMENTS
// ============================================================
//
// scripts/run-tests.mjs used to drop any positional argument that did
// not end in "Test.js" and ignore any flag it did not know - so a
// typo, a bare name, a directory or an empty --filter= fell through
// to running EVERY suite. This suite proves the new contract against
// the SAVED runner, four ways:
//
//   A  the pure selection section, extracted verbatim from the saved
//      file (between its BEGIN/END markers) and evaluated, over a
//      table of valid and invalid argument lists - and the module's
//      real exports must agree with it case for case;
//   B  the REAL runner script in child processes, with a preload that
//      BLOCKS every child_process API (so no suite can ever execute),
//      records any *Test.js module resolution, every socket and every
//      DNS lookup;
//   C  mutants of the saved selection text that reintroduce each old
//      failure - every one must flip an invalid case to "run";
//   D  the wiring: arguments are refused before discovery, and the
//      refusal exits before anything is spawned.
//
// No database, no network, no suite is run.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as runner from "../../scripts/run-tests.mjs";
import { maskSource } from "./support/scratchLifecycleAudit.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const RUNNER = path.join(ROOT, "scripts", "run-tests.mjs");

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

console.log("\nRUNNER ARGUMENT VALIDATION - CP534X.27\n");

// ---- the saved selection section, evaluated ----
const SOURCE = fs.readFileSync(RUNNER, "utf8");
const BEGIN = "// ---- CP534X.27 SELECTION - BEGIN";
const END = "// ---- CP534X.27 SELECTION - END ----";
const SELECTION = SOURCE.slice(SOURCE.indexOf(BEGIN), SOURCE.indexOf(END));

const evaluate = (text) => new Function(
    text.replace(/^export /gm, "") +
    "\nreturn { parseRunnerArguments, planRun, selectExplicitSuites, explicitPathArguments };")();

// A fixed discovery, so every verdict is exact.
const DISCOVERED = Object.freeze([
    { file: "server/tests/AlphaTest.js", name: "AlphaTest.js" },
    { file: "server/tests/BetaTest.js", name: "BetaTest.js" },
    { file: "src/match/tests/GammaTest.js", name: "GammaTest.js" },
    { file: "src/ranking/tests/BetaTest.js", name: "BetaTest.js" }
]);
const files = (plan) => plan.suites.map((s) => s.file);

const VALID = [
    { name: "no arguments is the FULL run", args: [],
        mode: "FULL", files: DISCOVERED.map((s) => s.file) },
    { name: "one exact path", args: ["server/tests/AlphaTest.js"],
        mode: "TARGETED", files: ["server/tests/AlphaTest.js"] },
    { name: "two exact paths", args: ["src/match/tests/GammaTest.js", "server/tests/AlphaTest.js"],
        mode: "TARGETED", files: ["server/tests/AlphaTest.js", "src/match/tests/GammaTest.js"] },
    { name: "--verbose with a path", args: ["--verbose", "server/tests/AlphaTest.js"],
        mode: "TARGETED", files: ["server/tests/AlphaTest.js"], verbose: true },
    { name: "--runInBand with a path (documented)", args: ["--runInBand", "server/tests/AlphaTest.js"],
        mode: "TARGETED", files: ["server/tests/AlphaTest.js"] },
    { name: "a leading ./ is normalised", args: ["./server/tests/AlphaTest.js"],
        mode: "TARGETED", files: ["server/tests/AlphaTest.js"] },
    { name: "a backslash separator is normalised", args: ["server\\tests\\AlphaTest.js"],
        mode: "TARGETED", files: ["server/tests/AlphaTest.js"] },
    { name: "an UNAMBIGUOUS bare file name", args: ["GammaTest.js"],
        mode: "TARGETED", files: ["src/match/tests/GammaTest.js"] },
    { name: "--filter= selects one (case-insensitive)", args: ["--filter=gamma"],
        mode: "FILTERED", files: ["src/match/tests/GammaTest.js"] },
    { name: "--filter= selecting several, listed exactly", args: ["--filter=Beta", "--verbose"],
        mode: "FILTERED", files: ["server/tests/BetaTest.js", "src/ranking/tests/BetaTest.js"], verbose: true }
];

const INVALID = [
    { name: "bare suite name, no .js", args: ["AlphaTest"], why: /not a \*Test\.js suite file/ },
    { name: "misspelled suite file", args: ["AlpaTest.js"], why: /NOT A KNOWN TEST SUITE/ },
    { name: "missing .js extension on a path", args: ["server/tests/AlphaTest"], why: /missing \.js/ },
    { name: "unknown --verbosee", args: ["--verbosee"], why: /unknown option "--verbosee"/ },
    { name: "unknown arbitrary flag", args: ["--everything"], why: /unknown option/ },
    { name: "unknown short flag", args: ["-v"], why: /unknown option "-v"/ },
    { name: "misspelled --fliter=", args: ["--fliter=Alpha"], why: /unknown option/ },
    { name: "empty --filter=", args: ["--filter="], why: /has no value/ },
    { name: "blank --filter=", args: ["--filter=   "], why: /has no value/ },
    { name: "--filter without =", args: ["--filter"], why: /needs "=<text>"/ },
    { name: "wildcard in --filter=", args: ["--filter=*"], why: /not a pattern/ },
    { name: "two --filter=", args: ["--filter=Alpha", "--filter=Gamma"], why: /may be given once/ },
    { name: "directory with a slash", args: ["server/tests/"], why: /directory is not a suite/ },
    { name: "directory without a slash", args: ["server/tests"], why: /not a \*Test\.js suite file/ },
    { name: "non-test .js file", args: ["server/tests/support/scratchDatabase.js"], why: /not a \*Test\.js suite file/ },
    { name: "nonexistent *Test.js", args: ["server/tests/NopeTest.js"], why: /NOT A KNOWN TEST SUITE/ },
    { name: "traversal inside the tree", args: ["server/tests/../tests/AlphaTest.js"], why: /path segments are not allowed/ },
    { name: "traversal out of the tree", args: ["../server/tests/AlphaTest.js"], why: /path segments are not allowed/ },
    { name: "absolute POSIX path", args: ["/server/tests/AlphaTest.js"], why: /repository-relative/ },
    { name: "absolute drive path", args: ["D:/Projects/x/server/tests/AlphaTest.js"], why: /repository-relative/ },
    { name: "ambiguous bare name", args: ["BetaTest.js"], why: /AMBIGUOUS/ },
    { name: "the same suite twice", args: ["server/tests/AlphaTest.js", "AlphaTest.js"], why: /named more than once/ },
    { name: "unexpanded wildcard path", args: ["server/tests/*Test.js"], why: /wildcards are not expanded/ },
    { name: "--filter= with a path", args: ["--filter=Alpha", "server/tests/AlphaTest.js"], why: /cannot be combined/ },
    { name: "an empty argument", args: [""], why: /empty argument/ },
    { name: "a valid path beside an unknown flag", args: ["server/tests/AlphaTest.js", "--verbosee"], why: /unknown option/ },
    { name: "--filter= matching nothing", args: ["--filter=zzz"], why: /matches no discovered suite/ }
];

const validOk = (impl, c) => {
    const plan = impl.planRun(DISCOVERED, c.args);
    return plan.action === "run" && plan.mode === c.mode &&
        JSON.stringify(files(plan)) === JSON.stringify(c.files) &&
        plan.verbose === (c.verbose === true) && plan.problems.length === 0;
};
const invalidOk = (impl, c) => {
    const plan = impl.planRun(DISCOVERED, c.args);
    return plan.action === "refuse" && plan.mode === "REFUSED" &&
        plan.suites.length === 0 && plan.problems.some((p) => c.why.test(p));
};

// ============================================================
section("A. the saved selection section, case by case");
// ============================================================
{
    const extracted = evaluate(SELECTION);

    check("A0 the selection section is present and pure - BEGIN/END " +
        "markers found, no import and no I/O inside",
        SOURCE.indexOf(BEGIN) > 0 && SOURCE.indexOf(END) > SOURCE.indexOf(BEGIN) &&
            !/^\s*import\s|\bimport\(|\bawait\s|\breaddir\(|\bspawn\(|process\.(exit|env)|console\./m
                .test(SELECTION));

    for (const c of VALID) {
        check(`A1 VALID: ${c.name} -> ${c.mode} ${c.files.length}`,
            validOk(extracted, c),
            JSON.stringify(extracted.planRun(DISCOVERED, c.args)));
    }

    for (const c of INVALID) {
        check(`A2 REFUSED: ${c.name} - nothing selected, never FULL`,
            invalidOk(extracted, c),
            JSON.stringify(extracted.planRun(DISCOVERED, c.args)));
    }

    check("A3 the module's REAL exports agree with the saved section on " +
        "every case",
        [...VALID, ...INVALID].every((c) =>
            JSON.stringify(runner.planRun(DISCOVERED, c.args)) ===
            JSON.stringify(extracted.planRun(DISCOVERED, c.args))));
}

// ============================================================
section("B. the REAL runner, in child processes, executing nothing");
// ============================================================
//
// The preload replaces every child_process API before the runner
// loads (syncBuiltinESMExports updates the runner's named import), so
// the first attempt to spawn a suite records it and exits 97 - nothing
// ever runs. It also records any *Test.js module resolved in the
// runner process, every socket connect and every DNS lookup.

const PRELOAD = [
    "import fs from \"node:fs\";",
    "import cp from \"node:child_process\";",
    "import nodeModule from \"node:module\";",
    "import net from \"node:net\";",
    "import dns from \"node:dns\";",
    "import fsp from \"node:fs/promises\";",
    "const rec = { spawns: [], suites: [], connects: 0, lookups: 0, readdirs: 0 };",
    // 2026-12-07: stdout and stderr made blocking. On a pipe, Node may
    // queue console output and write it later; process.exit(97) below
    // then dropped whatever was still queued, so the parent saw the
    // listing cut short (170 of 283 lines) and B4 failed at random.
    "for (const s of [process.stdout, process.stderr]) { if (s._handle && typeof s._handle.setBlocking === \"function\") s._handle.setBlocking(true); }",
    // CP534X.27A: discovery is readdir over TEST_DIRS - count it, so a
    // syntactically invalid invocation can be shown to discover NOTHING.
    "const realReaddir = fsp.readdir;",
    "fsp.readdir = (...a) => { rec.readdirs += 1; return realReaddir(...a); };",
    // 2026-12-07: written to the end even when the pipe is full. A
    // non-blocking pipe throws EAGAIN once the parent falls behind,
    // and the throw turned a clean probe exit (97) into a crash (1)
    // part-way through the listing - B4 failed about one run in
    // two once the suite list passed 280 entries.
    "const flush = () => { const b = Buffer.from(\"\\n__RUNNER_PROBE__\" + JSON.stringify(rec) + \"\\n\");",
    "    for (let o = 0; o < b.length;) { try { o += fs.writeSync(1, b, o); } catch (e) { if (e.code !== \"EAGAIN\") throw e; } } };",
    "for (const n of [\"spawn\", \"spawnSync\", \"execFile\", \"execFileSync\", \"fork\", \"exec\", \"execSync\"]) {",
    "    cp[n] = (...a) => {",
    "        const target = Array.isArray(a[1]) ? String(a[1][0]) : String(a[0]);",
    "        rec.spawns.push(target.replace(/\\\\/g, \"/\"));",
    "        flush();",
    "        process.exit(97);",
    "    };",
    "}",
    "nodeModule.syncBuiltinESMExports();",
    "nodeModule.registerHooks({ resolve(s, c, next) { const r = next(s, c);",
    "    if (/Test\\.js(\\?|$)/.test(String(r.url))) rec.suites.push(String(r.url).split(\"/\").pop());",
    "    return r; } });",
    "const realConnect = net.Socket.prototype.connect;",
    "net.Socket.prototype.connect = function (...a) { rec.connects += 1; return realConnect.apply(this, a); };",
    "const realLookup = dns.lookup;",
    "dns.lookup = (...a) => { rec.lookups += 1; return realLookup(...a); };",
    "process.on(\"exit\", flush);"
].join("\n");

const runRunner = (args) => new Promise((resolve) => {
    const child = spawn(process.execPath, [
        "--import=data:text/javascript," + encodeURIComponent(PRELOAD),
        RUNNER, ...args
    ], {
        cwd: ROOT,
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
        stdio: ["ignore", "pipe", "pipe"]
    });
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    const timer = setTimeout(() => child.kill("SIGKILL"), 60000);
    // "close", not "exit": exit can fire while the child's last
    // output is still in the pipe, which cut the listing short.
    child.on("close", (code) => {
        clearTimeout(timer);
        const lines = out.split("\n").filter((l) => l.startsWith("__RUNNER_PROBE__"));
        let probe = null;
        try { probe = JSON.parse(lines.pop().slice("__RUNNER_PROBE__".length)); } catch { /* none */ }
        resolve({ code, out, probe });
    });
});

const clean = (r) => r.probe !== null && r.probe.suites.length === 0 &&
    r.probe.connects === 0 && r.probe.lookups === 0;

{
    // Every table case (the fixture names are not real suites, so the
    // real runner refuses each one too), plus real-name variants.
    const CHILD_INVALID = INVALID.map((c) => c.args)
        .concat([["TestRunnerParserTest"], ["server/tests/TestRunnerParserTest"],
            ["server/tests/TestRunnerParserTest.js", "--verbosee"],
            ["--filter=zzz_no_such_suite"],
            ["server/tests/TestRunnerParserTest.js", "TestRunnerParserTest.js"],
            ["--filter=TestRunner", "server/tests/TestRunnerParserTest.js"]]);

    const results = [];
    for (const args of CHILD_INVALID) {
        const r = await runRunner(args);
        results.push({ args, code: r.code, refused: /RUNNER ARGUMENTS REFUSED - nothing was run/.test(r.out),
            noSelection: !/Selection:|Running \d+ test suite/.test(r.out),
            spawns: r.probe ? r.probe.spawns.length : null, clean: clean(r),
            readdirs: r.probe ? r.probe.readdirs : null,
            // Refused by the ARGUMENTS alone (the saved parser says so),
            // as opposed to by what discovery found.
            syntactic: runner.parseRunnerArguments(args).ok === false });
    }
    const bad = results.filter((x) => !(x.code === 1 && x.refused && x.noSelection && x.spawns === 0 && x.clean));
    check(`B1 every one of ${results.length} invalid invocations of the REAL runner ` +
        "exits 1, prints the refusal, selects nothing, spawns nothing, imports " +
        "no suite, and opens no socket and no DNS lookup",
        results.length >= 20 && bad.length === 0,
        JSON.stringify(bad));

    // CP534X.27A: an invocation the arguments alone refuse never reaches
    // discovery - zero readdir. Only a WELL-FORMED request whose suite
    // turns out unknown, ambiguous, duplicated or unmatched needs the
    // discovered list to be refused; it may read TEST_DIRS, and still
    // spawns and imports nothing (B1).
    const syntactic = results.filter((x) => x.syntactic);
    const semantic = results.filter((x) => !x.syntactic);
    check(`B1b each of the ${syntactic.length} invocations refused by its ARGUMENTS ` +
        "performs ZERO discovery - not one readdir - before exiting 1",
        syntactic.length >= 20 && syntactic.every((x) => x.readdirs === 0),
        JSON.stringify(syntactic.filter((x) => x.readdirs !== 0)));
    check(`B1c and the ${semantic.length} well-formed requests refused by WHAT ` +
        "DISCOVERY FOUND (unknown, ambiguous, duplicated, unmatched) only read " +
        "the test directories - then exit 1 with nothing spawned or imported",
        semantic.length >= 4 && semantic.every((x) => x.readdirs > 0 &&
            x.code === 1 && x.spawns === 0 && x.clean),
        JSON.stringify(semantic.map((x) => ({ args: x.args, readdirs: x.readdirs }))));

    const target = "server/tests/TestRunnerParserTest.js";
    const one = await runRunner([target]);
    check("B2 an exact path: the REAL runner prints TARGETED and exactly that " +
        "suite, and the only spawn attempt is that suite",
        /Selection: TARGETED - 1 suite\(s\)/.test(one.out) &&
            one.out.includes(`  - ${target}`) && one.code === 97 &&
            one.probe && one.probe.spawns.length === 1 &&
            one.probe.spawns[0].endsWith(target) && clean(one),
        JSON.stringify({ code: one.code, probe: one.probe }));

    const filtered = await runRunner(["--filter=TestRunnerParser"]);
    check("B3 --filter=: the REAL runner prints FILTERED and the exact list " +
        "before anything is spawned",
        /Selection: FILTERED - 1 suite\(s\)/.test(filtered.out) &&
            filtered.out.includes(`  - ${target}`) && filtered.code === 97 &&
            filtered.probe && filtered.probe.spawns.length === 1 && clean(filtered),
        JSON.stringify({ code: filtered.code, probe: filtered.probe }));

    const full = await runRunner([]);
    const listed = (full.out.match(/^ {2}- \S+Test\.js$/gm) || []).length;
    const announced = Number((/Selection: FULL - (\d+) suite\(s\)/.exec(full.out) || [])[1]);
    check("B4 no arguments: the REAL runner says FULL, lists every discovered " +
        "suite, and only THEN tries to run the first",
        announced > 100 && listed === announced &&
            /every discovered suite/.test(full.out) && full.code === 97 &&
            full.probe && full.probe.spawns.length === 1 && clean(full),
        JSON.stringify({ code: full.code, announced, listed }));
}

// ============================================================
section("C. mutants of the saved selection - each old failure returns");
// ============================================================
{
    const between = (text, from, to, replacement) => {
        const a = text.indexOf(from);
        const b = a < 0 ? -1 : text.indexOf(to, a + from.length);
        return a < 0 || b < 0 ? null : text.slice(0, a + from.length) + replacement + text.slice(b);
    };
    const swap = (text, from, to) => (text.includes(from) ? text.replace(from, () => to) : null);
    const S = SELECTION;
    const MUTANTS = [
        { name: "unknown flags ignored", targets: ["unknown --verbosee", "unknown arbitrary flag", "misspelled --fliter="],
            text: between(S, "if (arg.startsWith(\"-\")) {", "continue;", "\n            ") },
        { name: "malformed positionals ignored", targets: ["directory without a slash", "non-test .js file"],
            text: between(S, "} else if (!request.endsWith(\"Test.js\")) {", "} else {", "\n        ") },
        { name: "a bare name dropped as an empty selection", targets: ["bare suite name, no .js"],
            text: swap(S, "const request = normalisePath(arg);",
                "const request = normalisePath(arg);\n        if (!/\\.js$/.test(request)) { continue; }") },
        { name: "selection failure falls back to FULL", targets: ["misspelled suite file", "nonexistent *Test.js", "ambiguous bare name"],
            text: swap(S, "        if (problems.length > 0) {\n            return refuse(problems);\n        }",
                "        if (problems.length > 0) {\n            return { action: \"run\", mode: \"FULL\", suites: [...discovered], verbose: parsed.verbose, problems: [] };\n        }") },
        { name: "--filter without = silently ignored", targets: ["--filter without ="],
            text: between(S, "if (arg === \"--filter\") {", "continue;", "\n            ") },
        { name: "path traversal allowed", targets: ["traversal inside the tree", "traversal out of the tree"],
            text: swap(S, "segments.includes(\"..\") || segments.includes(\".\")", "false") },
        { name: "an ambiguous name accepted", targets: ["ambiguous bare name"],
            text: swap(S, "        if (matches.length > 1) {\n            ambiguous.push(request);\n            continue;\n        }\n", "") },
        { name: "an empty --filter= accepted", targets: ["empty --filter="],
            text: swap(S, "if (value === \"\") {", "if (false) {") },
        { name: "--filter= silently overridden by paths", targets: ["--filter= with a path"],
            text: swap(S, "if (filter !== null && paths.length > 0) {", "if (false) {") },
        { name: "the same suite twice accepted", targets: ["the same suite twice"],
            text: swap(S, "selection.selected.length !== parsed.paths.length", "false") }
    ];
    const outcome = MUTANTS.map((m) => {
        if (typeof m.text !== "string" || m.text === S) return { name: m.name, applied: false, killed: false };
        let impl;
        try { impl = evaluate(m.text); } catch (e) { return { name: m.name, applied: true, killed: false, error: e.message }; }
        const cases = INVALID.filter((c) => m.targets.includes(c.name));
        const flipped = cases.filter((c) => !invalidOk(impl, c));
        return { name: m.name, applied: true, targets: cases.length,
            killed: cases.length === m.targets.length && flipped.length > 0,
            flipped: flipped.map((c) => c.name) };
    });
    outcome.forEach((o) => console.log(`        mutant ${o.killed ? "KILLED " : "SURVIVED"} ${o.name}` +
        (o.flipped ? `  [${o.flipped.join(", ")}]` : "")));
    check("C1 every mutant reintroducing an old failure applies, evaluates, " +
        "and makes at least one targeted invalid case RUN - so the table " +
        "above would catch it",
        outcome.length === 10 && outcome.every((o) => o.applied && o.killed),
        JSON.stringify(outcome.filter((o) => !(o.applied && o.killed))));
}

// ============================================================
section("D. the wiring - refuse before discovery, exit before spawn");
// ============================================================
{
    const main = SOURCE.slice(SOURCE.indexOf("if (!invokedDirectly) {"));
    const wiring = (src) => {
        const m = src.slice(src.indexOf("if (!invokedDirectly) {"));
        const refuseStart = m.indexOf("const refuseRun = (problems) => {");
        const refuseBody = refuseStart < 0 ? "" : m.slice(refuseStart, m.indexOf("\n};", refuseStart));
        const parseAt = m.indexOf("const parsedArguments = parseRunnerArguments(ARGV);");
        const discoverAt = m.indexOf("planRun(await discover(), ARGV)");
        const selectionAt = m.indexOf("Selection: ${plan.mode}");
        const firstRun = m.indexOf("await runOne(");
        return refuseStart > 0 && parseAt > refuseStart && discoverAt > parseAt &&
            selectionAt > discoverAt && firstRun > selectionAt &&
            /process\.exit\(1\);$/.test(refuseBody.trim()) &&
            /if \(!parsedArguments\.ok\) \{\s*refuseRun\(parsedArguments\.problems\);\s*\}/.test(m) &&
            /if \(plan\.action !== "run"\) \{\s*refuseRun\(plan\.problems\);\s*\}/.test(m);
    };
    check("D1 the runner validates its arguments BEFORE discovery, lets " +
        "planRun() decide, exits 1 on any refusal, and prints the mode " +
        "and list before the first suite runs",
        main.length > 0 && wiring(SOURCE));

    const wiringMutants = {
        "refusal does not exit": SOURCE.replace("    process.exit(1);\n\n};", "\n};"),
        "argument check skipped": SOURCE.replace(
            "if (!parsedArguments.ok) {\n    refuseRun(parsedArguments.problems);\n}", ""),
        "plan refusal ignored": SOURCE.replace(
            "if (plan.action !== \"run\") {\n    refuseRun(plan.problems);\n}", "")
    };
    const wiringOutcome = Object.entries(wiringMutants).map(([name, src]) =>
        ({ name, applied: src !== SOURCE, refused: src !== SOURCE && wiring(src) === false }));
    check("D2 ...and that check BITES on a refusal that does not exit, a " +
        "skipped argument check and an ignored plan refusal",
        wiringOutcome.every((o) => o.applied && o.refused),
        JSON.stringify(wiringOutcome));

    // ---- CP534X.27A: NO discover() call anywhere before validation ----
    //
    // D1 compares two chosen strings; this finds EVERY executable call
    // of discover( in the WHOLE file - comments and strings masked by the
    // harness's maskSource, the definition excluded - and requires each
    // to sit after the argument-refusal guard, which itself sits in the
    // directly-invoked block before the first suite runs.
    const GUARD = /if \(!parsedArguments\.ok\) \{\s*refuseRun\(parsedArguments\.problems\);\s*\}/g;
    const discoveryAfterValidation = (src) => {
        const code = maskSource(src);
        const guards = [...code.matchAll(GUARD)];
        if (guards.length !== 1) return { ok: false, why: `guards=${guards.length}` };
        const guardEnd = guards[0].index + guards[0][0].length;
        const calls = [...code.matchAll(/\bdiscover\s*\(/g)]
            .filter((m) => !/function\s+$/.test(code.slice(Math.max(0, m.index - 20), m.index)))
            .map((m) => m.index);
        const mainAt = code.indexOf("if (!invokedDirectly) {");
        const firstRun = code.indexOf("await runOne(");
        const early = calls.filter((at) => at < guardEnd);
        return {
            ok: calls.length >= 1 && early.length === 0 &&
                guards[0].index > mainAt && mainAt > 0 && firstRun > guardEnd,
            calls: calls.length, early: early.length
        };
    };
    const realDiscovery = discoveryAfterValidation(SOURCE);
    check("D3 EVERY executable discover() call in the saved runner comes " +
        "AFTER the argument-refusal guard - none at module scope, none early " +
        "in the main block (comments and strings masked)",
        realDiscovery.ok && realDiscovery.calls === 1,
        JSON.stringify(realDiscovery));

    const MAIN_OPEN = "if (!invokedDirectly) {\n    // Importers get the exports and nothing else.\n} else {\n";
    const PARSE_LINE = "const parsedArguments = parseRunnerArguments(ARGV);\n";
    const GUARD_TEXT = "if (!parsedArguments.ok) {\n    refuseRun(parsedArguments.problems);\n}\n";
    const PLAN_LINE = "const plan = planRun(await discover(), ARGV);\n";
    const at = (anchor, insert) => (SOURCE.split(anchor).length === 2
        ? SOURCE.replace(anchor, () => anchor + insert) : null);
    const before = (anchor, insert) => (SOURCE.split(anchor).length === 2
        ? SOURCE.replace(anchor, () => insert + anchor) : null);
    const discoveryMutants = {
        "an early await discover() before parsing": at(MAIN_OPEN, "\nlet early = await discover();\n"),
        "a standalone discover() before parsing": at(MAIN_OPEN, "\ndiscover();\n"),
        "a second discovery before validation": before(PARSE_LINE, "const warm = await discover();\n"),
        "discovery at module scope": at("const ARGV = process.argv.slice(2);\n", "const preloaded = discover();\n"),
        "invalid arguments still trigger discovery (guard after it)": (() => {
            const moved = SOURCE.replace(GUARD_TEXT, "");
            return moved === SOURCE || moved.split(PLAN_LINE).length !== 2 ? null
                : moved.replace(PLAN_LINE, () => "const discovered = await discover();\n" +
                    GUARD_TEXT + "const plan = planRun(discovered, ARGV);\n");
        })(),
        "invalid arguments still trigger discovery (guard removed)": SOURCE.split(GUARD_TEXT).length === 2
            ? SOURCE.replace(GUARD_TEXT, "") : null
    };
    const discoveryOutcome = Object.entries(discoveryMutants).map(([name, src]) => ({
        name, applied: typeof src === "string" && src !== SOURCE,
        refused: typeof src === "string" && src !== SOURCE && discoveryAfterValidation(src).ok === false }));
    discoveryOutcome.forEach((o) => console.log("        discovery mutant " +
        (o.applied && o.refused ? "REFUSED " : (o.applied ? "MISSED  " : "NOT APPLIED ")) + o.name));
    const decoy = at(MAIN_OPEN, "\n// await discover() here would be wrong\nconst note = \"discover()\";\n");
    check("D4 ...and it BITES on an early await discover(), a standalone " +
        "discover(), a second discovery before validation, discovery at " +
        "module scope, and a guard moved after discovery or removed - while a " +
        "discover() in a comment or a string is correctly NOT counted",
        discoveryOutcome.length === 6 && discoveryOutcome.every((o) => o.applied && o.refused) &&
            typeof decoy === "string" && discoveryAfterValidation(decoy).ok === true,
        JSON.stringify({ outcome: discoveryOutcome.filter((o) => !(o.applied && o.refused)),
            decoy: decoy && discoveryAfterValidation(decoy) }));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);
