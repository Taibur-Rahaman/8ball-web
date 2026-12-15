// Run: node server/tests/ScratchIdentityGateTest.js
//
// ============================================================
// CP534X.33: NOTHING REACHES A POOL WHOSE DESTINATION IS UNPROVEN
// ============================================================
//
// Four gaps found by CP534X.32A, each closed in source and held here:
//
//   G1  MatchApiSecurityTest 11a/11b asked only "not 401, not 403" -
//       which a real write, a database failure and a validation 400
//       all satisfy. They must now demand the route's database-failure
//       response AND the stand-in's record of the exact pool call.
//   G2  TournamentPlayabilityTest redirected only WITH the opt-in, then
//       imported MatchService on every path - building the application
//       pool from the inherited DB_* without it. No import that reaches
//       config/database.js may precede a suite's redirect, and a
//       redirect taken only `if (permission.ok)` must be paired with an
//       `else` that installs the in-process stand-in.
//   G3  Three suites terminate backends in bulk (pg_terminate_backend
//       over pg_stat_activity) with neither pool proven. Every such
//       suite must capture the application pool after the redirect,
//       prove BOTH pools with scratchConnectionProof and REFUSE on a
//       mismatch - before its first write or termination - restrict
//       every bulk termination to this scratch database AND this role,
//       and end the application pool in a teardown that reports, never
//       swallows, a failure.
//   G4  Twenty-three suites' finally blocks imported config/database.js
//       unconditionally - so a failed create, a failed migrate or a
//       server-identity refusal BUILT the application pool from the
//       inherited DB_* just to end it. Such an import must sit inside
//       `if (... redirected ...)`, and `redirected = true` must be the
//       statement right after every redirect.
//       13 Dec 2026 (load-test restructuring): four suites now use the
//       PaymentIntentTest shape instead - create, then try { migrate;
//       redirect; all work } finally { end pools; cleanup } - with no
//       `redirected` flag and the import unguarded in the finally.
//       That shape is accepted ONLY when the import sits in the
//       finally of the try that holds the redirect, the create
//       precedes the try, and the migrate precedes the redirect
//       inside the try. The remaining pre-redirect failure window
//       (the migrate, or the redirect itself, throwing) still
//       reaches the finally import - which constructs the lazy pg
//       Pool from the inherited DB_* and ends it without ever
//       connecting, so no connection and no query reach the
//       inherited database; the pool is built, never used. G4c
//       still holds the old shape to its guard; G4d holds the new
//       shape to its try.
//   G5  CP534X.41: DepositRecoveryOperationalTest terminates ONE backend -
//       its victim's own session - and moves money through two pools,
//       with neither proven. It now proves both pools (and the role)
//       before anything is written, proves the victim pool before the
//       sweep, terminates only a pid that pg_stat_activity confirms is a
//       session of this role on this database (exactly one, never the
//       terminating session), and closes every pool observably. Its
//       finally no longer imports config/database.js, so G4 counts
//       twenty-three suites, and its termination joins G3.
//   G6  CP534X.41R: every termination statement in every suite, pinned.
//   G7  CP534X.44: RecoveryFailurePathLivenessTest's two terminations were
//       unscoped `SELECT pg_terminate_backend($1)` against pools proven
//       only by configuration, and ten of its mid-run closes swallowed
//       failure. Each victim pool is now proven before its first use, each
//       victim's pid and database are read from its own session, each kill
//       is confined in SQL and must affect exactly one session with
//       terminated = true, and every mid-run close is observed. Its gate
//       (CP534X.24: both pools proven, one combined refusal) and teardown
//       (T1-T3) are G7's to hold - so G3, written for the CP534X.33 shape,
//       leaves this one suite to G7.
//       CP534X.44S: a close that does not CONFIRM within its 5000ms bound
//       now fails the run (Z3 rejected, Z3b unresolved - a late outcome
//       kept on the entry). G7d-G7i lift closeObserved and closeVerdict
//       from the saved source and run them on fake pools, in-process.
//       CP534X.44U: victimIdentity REQUIRES the client's processID (a
//       positive integer equal to the session's own pid). G7j-G7r lift it,
//       confirmTerminated and BOTH saved termination sites, and prove every
//       refusal sends no termination query.
//
// Source-level contracts over the SAVED files, each shown to bite on
// mutants of them. No database, no network, no child process. What the
// gates do at RUNTIME against PostgreSQL is not established here.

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

console.log("\nSCRATCH IDENTITY GATES - CP534X.33\n");

// The runner's own suite directories (scripts/run-tests.mjs TEST_DIRS).
// Wave 16 (2026-12-15): + src/game3d/balls/tests, mirroring the
// runner - CueBallDotsTest was orphaned outside every TEST_DIR.
const TEST_DIRS = ["server/tests", "src/game3d/tests", "src/game3d/balls/tests", "src/game3d/network/tests",
    "src/game3d/ui/tests", "src/network/tests", "src/match/tests",
    "src/game3d/table/tests", "src/ranking/tests", "src/tournament/tests"];
const APP_DB = "server/config/database.js";

const suites = [];
for (const dir of TEST_DIRS) {
    if (!exists(dir)) continue;
    for (const name of fs.readdirSync(path.join(ROOT, dir)).sort()) {
        if (name.endsWith("Test.js") && name !== "databaseTest.js") suites.push(`${dir}/${name}`);
    }
}

// ---- shared source helpers ----

const resolveFrom = (rel, spec) => {
    let target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec.split(/[?#]/)[0]));
    if (!/\.m?js$/.test(target) && exists(`${target}.js`)) target += ".js";
    return target;
};
const reachCache = new Map();
/** Does this module's import closure reach config/database.js? */
const reaches = (file) => {
    if (file === APP_DB) return true;
    if (reachCache.has(file)) return reachCache.get(file);
    reachCache.set(file, false);
    let specs = [];
    try { specs = importsOf(read(file)).specifiers; } catch { /* unreadable */ }
    const hit = specs.some((s) => s.spec.startsWith(".") && reaches(resolveFrom(file, s.spec)));
    reachCache.set(file, hit);
    return hit;
};

/** Brace pairs of masked code: open offset -> close offset. */
const bracePairs = (code) => {
    const pairs = new Map();
    const stack = [];
    for (let i = 0; i < code.length; i++) {
        if (code[i] === "{") stack.push(i);
        else if (code[i] === "}" && stack.length) pairs.set(stack.pop(), i);
    }
    return pairs;
};
/** Blocks containing offset p, innermost first, as [open, close]. */
const enclosing = (pairs, p) => [...pairs]
    .filter(([s, e]) => s < p && p < e)
    .sort((a, b) => b[0] - a[0]);
const headerOf = (code, open) => code.slice(Math.max(0, open - 120), open);
const lineOf = (src, p) => src.slice(0, p).split("\n").length;
/** Offsets where `re` matches in CODE (not in a comment or a string). */
const codeMatches = (src, code, re) => [...src.matchAll(re)]
    .filter((m) => code[m.index] === src[m.index] && code[m.index] !== " ")
    .map((m) => ({ at: m.index, end: m.index + m[0].length, text: m[0] }));
/** Template literals in code: { at, end, text } with the raw text. */
const templates = (src, code) => {
    const out = [];
    let open = -1;
    for (let i = 0; i < code.length; i++) {
        if (code[i] !== "`") continue;
        if (open < 0) open = i;
        else { out.push({ at: open, end: i, text: src.slice(open + 1, i) }); open = -1; }
    }
    return out;
};
/**
 * CP534X.41S: every string and template literal in code, as [open, close]
 * offsets of its delimiters. The mask blanks comments and regex literals
 * WHOLE - delimiters included - but keeps a string's or a template's own
 * delimiters, so pairing the surviving quotes finds exactly the literals.
 */
const literalRanges = (code) => {
    const ranges = [];
    let quote = null;
    let open = -1;
    for (let i = 0; i < code.length; i++) {
        const ch = code[i];
        if (quote === null) {
            if (ch === "\"" || ch === "'" || ch === "`") { quote = ch; open = i; }
        } else if (ch === quote) {
            ranges.push([open, i]);
            quote = null;
        }
    }
    return ranges;
};
/**
 * CP534X.41S: terminate_backend / cancel_backend tokens that are EXECUTABLE
 * SQL - inside an ordinary "..." or '...' string, a template literal, or a
 * piece of assembled SQL ("pg_" + "terminate_backend") - with the text of
 * the literal holding each. A token in a comment or a regex literal is not
 * a statement and is not returned. Content is read from the RAW source.
 */
const terminationTokens = (src, code) => {
    const ranges = literalRanges(code);
    return [...src.matchAll(/terminate_backend|cancel_backend/g)].map((m) => {
        const range = ranges.find(([a, b]) => a < m.index && m.index < b);
        return range ? { at: m.index, text: src.slice(range[0] + 1, range[1]) } : null;
    }).filter(Boolean);
};
/** Relative dynamic imports in code that reach config/database.js. */
const reachingImports = (rel, src, code) =>
    codeMatches(src, code, /\bimport\(\s*["'](\.\.?\/[^"'?]+)[^"']*["']/g)
        .filter((m) => code[m.at] === "i")
        .filter((m) => reaches(resolveFrom(rel, /["'](\.\.?\/[^"'?]+)/.exec(m.text)[1])));

// ============================================================
section("G1. MatchApiSecurityTest 11a/11b cannot pass on a write or a validation 400");
// ============================================================
const MATCH_API = "server/tests/MatchApiSecurityTest.js";

/** The G1 rule, for MatchApiSecurityTest's source. */
const g1 = (src) => {
    const problems = [];
    const specs = importsOf(src).specifiers;
    const at = (re) => specs.findIndex((s) => re.test(s.spec));
    const sever = at(/severApplicationDatabase\.js$/);
    const inject = at(/injectRejectingDatabase\.js$/);
    const routes = at(/routes\/match\.routes\.js$/);
    if (!(sever === 0 && inject > sever && (routes < 0 || inject < routes))) {
        problems.push("the sever, then the stand-in, must precede every application import");
    }
    // Each check's text, from its label to the end of the call.
    const callOf = (label) => {
        const i = src.indexOf(`"${label}`);
        if (i < 0) return "";
        return src.slice(i, src.indexOf(");", i) + 2);
    };
    const a = callOf("11a own userId passes the ownership gate");
    const b = callOf("11b absent userId is not an impersonation");
    if (!/refusedAtDatabase\(own\.r, own\.calls, READY\)/.test(a)) problems.push("11a does not demand the refused connect");
    if (!/refusedAtDatabase\(noId\.r, noId\.calls, CREATE\)/.test(b)) problems.push("11b does not demand the refused INSERT");
    if (/status !== 403/.test(a) || /status !== 403/.test(b)) problems.push("the old not-401/403 assertion is back");
    const pred = /const refusedAtDatabase = \(r, calls, expected\) =>[\s\S]*?;\n/.exec(src);
    const p = pred ? pred[0] : "";
    for (const [need, why] of [
        [/r\.status === 400/, "the 400 status"],
        [/r\.json\.error\.code === MATCH_REQUEST_FAILED/, "the MATCH_REQUEST_FAILED code"],
        [/r\.json\.success === false/, "success false"],
        [/calls\.length === 1/, "exactly one recorded call"],
        [/calls\[0\]\.operation === expected\.operation/, "the expected operation"],
        [/calls\[0\]\.caller === "MatchService\.js"/, "the MatchService.js caller"],
        [/expected\.sql\.test\(/, "the expected SQL"]]) {
        if (!need.test(p)) problems.push(`the predicate drops ${why}`);
    }
    if (!/const READY = \{ operation: "connect"/.test(src)) problems.push("READY is not the connect");
    if (!/const CREATE = \{ operation: "query", sql: \/\^INSERT INTO matches/.test(src)) problems.push("CREATE is not the INSERT");
    for (const label of ["11c a VALIDATION failure", "11c2 a SUCCESSFUL write", "11d the routes got the in-process stand-in"]) {
        if (!src.includes(`"${label}`)) problems.push(`${label.split(" ")[0]} is missing`);
    }
    return problems;
};
{
    const src = read(MATCH_API);
    const problems = g1(src);
    check("G1 11a and 11b demand 400 MATCH_REQUEST_FAILED AND the stand-in's " +
        "record of exactly markPlayerReady's connect / createMatch's INSERT, " +
        "from MatchService.js - and 11c/11c2/11d hold the line",
        problems.length === 0, JSON.stringify(problems));

    const mutants = {
        "11a back to not-401/403":
            src.replace("refusedAtDatabase(own.r, own.calls, READY)",
                "own.r.status !== 403 && own.r.status !== 401"),
        "11b back to not-401/403":
            src.replace("refusedAtDatabase(noId.r, noId.calls, CREATE)",
                "noId.r.status !== 403 && noId.r.status !== 401"),
        "the predicate no longer demands the status and the code":
            src.replace("        r.status === 400 &&\n", "")
                .replace("        r.json.error.code === MATCH_REQUEST_FAILED &&\n", ""),
        "the predicate no longer demands the call evidence":
            src.replace("        calls.length === 1 &&\n", "")
                .replace("        calls[0].caller === \"MatchService.js\" &&\n", ""),
        "the stand-in removed (sever only)":
            src.replace(/import \{\n    realDatabaseLoads,\n    redirectedDatabaseImports\n\} from "\.\/support\/injectRejectingDatabase\.js";\n/, ""),
        "11c (the validation discriminator) removed":
            src.replace("\"11c a VALIDATION failure", "\"11x a removed check")
    };
    const outcome = Object.entries(mutants).map(([name, m]) =>
        ({ name, applied: m !== src, caught: g1(m).length > 0 }));
    check("G1b ...and it BITES on either check restored to not-401/403, the " +
        "status or code dropped, the call evidence dropped, the stand-in " +
        "removed, and the validation discriminator removed",
        outcome.every((o) => o.applied && o.caught), JSON.stringify(outcome));
}

// ============================================================
section("G2. no application pool before - or without - the redirect");
// ============================================================

/** The G2 rule, for one suite. */
const g2 = (rel, src) => {
    const code = maskSource(src);
    const reds = codeMatches(src, code, /\bredirectProcessToScratch\s*\(\s*scratch\s*\)/g);
    if (reds.length === 0) return { applies: false, conditional: false, problems: [] };
    const pairs = bracePairs(code);
    const reach = reachingImports(rel, src, code);
    const problems = [];
    for (const m of reach) {
        if (m.at < reds[0].at) problems.push(`line ${lineOf(src, m.at)} imports before the redirect`);
    }
    let conditional = false;
    for (const r of reds) {
        const gate = enclosing(pairs, r.at)
            .find(([open]) => /if\s*\(\s*permission\.ok\s*\)\s*$/.test(headerOf(code, open)));
        if (!gate) continue;
        conditional = true;
        const [, close] = gate;
        const elseOpen = /^\s*else\s*\{/.exec(code.slice(close + 1));
        let standIn = false;
        if (elseOpen) {
            const open = close + elseOpen[0].length;
            const body = src.slice(open, pairs.get(open));
            // The hook, AND the sever beneath it - imported, or applied
            // directly as MoneyIngressProviderDispatchTest does (CP534X.19).
            standIn = /\bimport\(\s*["']\.\/support\/injectRejectingDatabase\.js["']\s*\)/.test(body) &&
                (/\bimport\(\s*["']\.\/support\/severApplicationDatabase\.js["']\s*\)/.test(body) ||
                    /\bObject\.assign\(\s*process\.env\s*,\s*SEVERED_CONNECTION\s*\)/.test(body));
        }
        for (const m of reach) {
            if (m.at > close && !standIn) {
                problems.push(`line ${lineOf(src, m.at)} reaches the pool on the no-opt-in path`);
            }
        }
    }
    return { applies: true, conditional, problems };
};
{
    const results = suites.map((rel) => ({ rel, ...g2(rel, read(rel)) }));
    const applied = results.filter((r) => r.applies);
    const offenders = applied.filter((r) => r.problems.length);
    check(`G2 of ${applied.length} redirecting suites, none reaches ` +
        "config/database.js before its redirect - or, where the redirect is " +
        "taken only `if (permission.ok)`, without the stand-in on the other path",
        applied.length >= 85 && offenders.length === 0,
        JSON.stringify(offenders.map((o) => [o.rel, o.problems])));

    const PLAY = "server/tests/TournamentPlayabilityTest.js";
    const play = read(PLAY);
    check("G2b NON-VACUITY: TournamentPlayabilityTest and " +
        "MoneyIngressProviderDispatchTest are both found as conditional " +
        "redirects, and TournamentPlayabilityTest keeps its runtime check C2g",
        results.some((r) => r.rel === PLAY && r.conditional) &&
            results.some((r) => r.rel === "server/tests/MoneyIngressProviderDispatchTest.js" &&
                r.conditional) &&
            /check\("C2g the application pool matches the path taken/.test(play) &&
            /injection\.realDatabaseLoads\(\)\.length === 0/.test(play));

    const ELSE = /\} else \{\n\n    \/\/ CP534X\.33: NO REDIRECT, SO NO REAL POOL\.[\s\S]*?injection = await import\("\.\/support\/injectRejectingDatabase\.js"\);\n\n\}/;
    const IMPORT = "const MatchService =\n    (await import(\"../services/MatchService.js\")).default;\n";
    const mutants = {
        "the stand-in branch removed (the pre-CP534X.33 file)":
            play.replace(ELSE, "}"),
        "the MatchService import moved above the redirect":
            play.replace(IMPORT, "").replace("let scratch = null;\n", `let scratch = null;\n${IMPORT}`),
        "the stand-in branch keeps the sever but not the hook":
            play.replace("    injection = await import(\"./support/injectRejectingDatabase.js\");\n", ""),
        "the stand-in branch keeps the hook but not the sever":
            play.replace("    await import(\"./support/severApplicationDatabase.js\");\n", "")
    };
    const outcome = Object.entries(mutants).map(([name, m]) =>
        ({ name, applied: m !== play, caught: g2(PLAY, m).problems.length > 0 }));
    check("G2c ...and it BITES on the stand-in branch removed, the import " +
        "moved above the redirect, and the hook or the sever dropped from " +
        "the branch",
        outcome.every((o) => o.applied && o.caught), JSON.stringify(outcome));
}

// ============================================================
section("G3. no backend is terminated until both pools are proven");
// ============================================================
// CP534X.41: DepositRecoveryOperationalTest's single-pid termination now
// reads pg_stat_activity, so G3's rule applies to it too.
const TERMINATORS = ["DuplicatePathPoolSafetyTest", "WebhookConnectionLifecycleTest",
    "WebhookReplayDeliverySafetyTest", "DepositRecoveryOperationalTest"]
    .map((n) => `server/tests/${n}.js`);
// CP534X.44: suites whose termination contract is G7's, not G3's.
const GOVERNED_BY_G7 = ["server/tests/RecoveryFailurePathLivenessTest.js"];

/** The G3 rule, for one suite. */
const g3 = (rel, src) => {
    const code = maskSource(src);
    const bulk = templates(src, code)
        .filter((t) => /pg_terminate_backend/.test(t.text) && /pg_stat_activity/.test(t.text));
    if (bulk.length === 0) return { applies: false, problems: [] };
    const problems = [];
    for (const t of bulk) {
        if (!/datname\s*=\s*current_database\(\)/.test(t.text) ||
            !/usename\s*=\s*current_user\b/.test(t.text)) {
            problems.push(`line ${lineOf(src, t.at)}: not restricted to this database and role`);
        }
    }
    const first = (re) => codeMatches(src, code, re)[0];
    if (!first(/import \{[^}]*\bscratchConnectionProof\b[^}]*\} from "\.\/support\/scratchDatabase\.js";/g)) {
        problems.push("scratchConnectionProof is not imported");
    }
    const redirect = first(/\bredirectProcessToScratch\(scratch\);/g);
    const capture = first(/\bappPool = \(await import\("\.\.\/config\/database\.js"\)\)\.default;/g);
    const testProof = first(/const testProof = await scratchConnectionProof\(db, scratch\);/g);
    const refuseTest = first(/if \(!testProof\.ok\) \{\s*throw new Error\(/g);
    const client = first(/const appClient = await appPool\.connect\(\);/g);
    const appProof = first(/appProof = await scratchConnectionProof\(appClient, scratch\);/g);
    const refuseApp = first(/if \(!appProof\.ok\) \{\s*throw new Error\(/g);
    const steps = [["the redirect", redirect], ["the application pool captured", capture],
        ["the test pool proven", testProof], ["the refusal on it", refuseTest],
        ["an application-pool client", client], ["the application pool proven", appProof],
        ["the refusal on it", refuseApp]];
    const missing = steps.filter(([, m]) => !m).map(([n]) => n);
    if (missing.length) {
        problems.push(`missing: ${missing.join(", ")}`);
    } else {
        for (let i = 1; i < steps.length; i++) {
            if (!(steps[i - 1][1].at < steps[i][1].at)) problems.push(`out of order: ${steps[i][0]}`);
        }
        const gateEnd = refuseApp.end;
        // Nothing between the first proof and the last refusal may catch.
        if (/\bcatch\b/.test(code.slice(testProof.at, gateEnd))) problems.push("a failed proof can be caught");
        // The gate runs where the redirect runs - not inside a function.
        const pairs = bracePairs(code);
        const innermost = (p) => (enclosing(pairs, p)[0] || [-1])[0];
        if (innermost(testProof.at) !== innermost(redirect.at) ||
            innermost(refuseApp.at) !== innermost(redirect.at)) {
            problems.push("the gate is not at the redirect's own level");
        }
        const writes = templates(src, code)
            .filter((t) => /\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|TRUNCATE)\b/i.test(t.text));
        for (const t of [...bulk, ...writes]) {
            if (t.at < gateEnd) problems.push(`line ${lineOf(src, t.at)} writes or terminates before the gate`);
        }
    }
    // Teardown: the LAST finally ends the application pool and reports.
    const finals = codeMatches(src, code, /\bfinally\s*\{/g);
    const last = finals[finals.length - 1];
    const lastBody = last ? code.slice(last.at, bracePairs(code).get(last.end - 1)) : "";
    if (!/\bendPool\(appPool\)/.test(lastBody)) problems.push("the teardown does not end the application pool");
    if (!/failed \+= teardownFailures/.test(lastBody)) problems.push("a teardown failure is not counted");
    if (/\.catch\(\s*\(\)\s*=>\s*\{\s*\}\s*\)/.test(lastBody)) problems.push("the teardown swallows a failure");
    if (/\b(defaultPool|appPool)\.end\(\)\s*\.catch\(\s*\(\)\s*=>\s*\{\s*\}\s*\)/.test(code)) {
        problems.push("the application pool's end is swallowed somewhere");
    }
    return { applies: true, problems };
};
{
    // CP534X.44: RecoveryFailurePathLiveness now confines its terminations
    // through pg_stat_activity, which brings it under G3's detector - but
    // its gate and teardown are the CP534X.24 design, held by G7 instead.
    const results = suites.filter((rel) => !GOVERNED_BY_G7.includes(rel))
        .map((rel) => ({ rel, ...g3(rel, read(rel)) }));
    const applied = results.filter((r) => r.applies);
    const offenders = applied.filter((r) => r.problems.length);
    check(`G3 every suite that terminates backends in bulk (${applied.length}) ` +
        "captures the application pool after the redirect, proves BOTH pools " +
        "and refuses before its first write or termination, restricts every " +
        "termination to this database and role, and ends the application " +
        "pool in a teardown that reports failure",
        offenders.length === 0, JSON.stringify(offenders.map((o) => [o.rel, o.problems])));

    check("G3b NON-VACUITY: the three CP534X.32A suites and " +
        "DepositRecoveryOperationalTest (CP534X.41) are among them",
        TERMINATORS.every((rel) => applied.some((r) => r.rel === rel)),
        JSON.stringify(applied.map((r) => r.rel)));

    const dup = read(TERMINATORS[0]);
    const GATE = /\n\n\/\/ ---- CP534X\.33: BOTH POOLS PROVEN BEFORE ANYTHING IS WRITTEN ----[\s\S]*?backend terminated\."\);\n\}\n/;
    const gate = (GATE.exec(dup) || [""])[0];
    const TERM_LINE = "        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity\n";
    const mutants = {
        "the identity gate removed":
            dup.replace(GATE, "\n"),
        "the gate moved after the first termination": (() => {
            const without = dup.replace(GATE, "\n");
            const at = without.indexOf(TERM_LINE);
            const lineEnd = without.indexOf("\n", without.indexOf("pg_backend_pid()`)", at));
            return at < 0 ? dup : without.slice(0, lineEnd + 1) + gate + without.slice(lineEnd + 1);
        })(),
        "the role restriction removed":
            dup.replace("         AND usename = current_user\n", ""),
        "the application pool's cleanup removed":
            dup.replace("await bounded(endPool(appPool), 5000)", "await bounded(Promise.resolve(), 5000)"),
        "a failed application-pool proof swallowed (logged, not thrown)":
            dup.replace(/if \(!appProof\.ok\) \{\n    throw new Error\(/, "if (!appProof.ok) {\n    console.log("),
        "a failed test-pool proof caught":
            dup.replace("const testProof = await scratchConnectionProof(db, scratch);",
                "let testProof;\ntry { testProof = await scratchConnectionProof(db, scratch); } catch { testProof = { ok: true, problems: [] }; }"),
        "the application pool's end swallowed again":
            dup.replace("        // CP534X.33: the application pool is ended - and the outcome\n",
                "        await defaultPool.end().catch(() => {});\n")
    };
    const outcome = Object.entries(mutants).map(([name, m]) =>
        ({ name, applied: m !== dup, caught: g3(TERMINATORS[0], m).problems.length > 0 }));
    check("G3c ...and it BITES on the gate removed, the gate moved after the " +
        "first termination, the role restriction removed, the application " +
        "pool's cleanup removed, a failed proof swallowed or caught, and the " +
        "application pool's end swallowed again",
        outcome.every((o) => o.applied && o.caught), JSON.stringify(outcome));
}

// ============================================================
section("G4. a finally builds no application pool from the inherited DB_*");
// ============================================================

/** The G4 rule, for one suite. */
const g4 = (rel, src) => {
    const code = maskSource(src);
    const pairs = bracePairs(code);
    const finallyBlocks = codeMatches(src, code, /\bfinally\s*\{/g)
        .map((m) => ({ keyword: m.at, open: m.end - 1, close: pairs.get(m.end - 1) }));
    const inFinally = codeMatches(src, code, /\bimport\(\s*["']\.\.\/config\/database\.js["']\s*\)/g)
        .map((m) => ({ ...m, block: finallyBlocks.find((b) => b.open < m.at && m.at < b.close) }))
        .filter((m) => m.block);
    if (inFinally.length === 0) return { applies: false, problems: [] };
    const problems = [];
    const flagDecls = codeMatches(src, code, /\blet redirected = false;/g);
    if (flagDecls.length === 1) {
        // CP534X.33 shape: the flag guards the finally import.
        for (const m of inFinally) {
            const guarded = enclosing(pairs, m.at)
                .some(([open]) => /if\s*\([^()]*\bredirected\b[^()]*\)\s*$/.test(headerOf(code, open)));
            if (!guarded) problems.push(`line ${lineOf(src, m.at)} is not inside if (... redirected ...)`);
        }
        for (const r of codeMatches(src, code, /\bredirectProcessToScratch\(scratch\);/g)) {
            if (!/^\s*redirected = true;/.test(code.slice(r.end))) {
                problems.push(`line ${lineOf(src, r.at)}: redirected = true is not the next statement`);
            }
        }
    } else if (flagDecls.length === 0) {
        // 13 Dec 2026 shape (load-test restructuring): no flag - the
        // redirect sits inside the same try whose finally imports
        // config/database.js, after create and migrate.
        const redirects = codeMatches(src, code, /\bredirectProcessToScratch\(scratch\);/g);
        const creates = codeMatches(src, code, /\bawait createScratchDatabase\(scratch\);/g);
        const migrates = codeMatches(src, code, /\bawait migrateScratchDatabase\(scratch\);/g);
        const tryBlocks = codeMatches(src, code, /\btry\s*\{/g)
            .map((m) => [m.end - 1, pairs.get(m.end - 1)]);
        for (const m of inFinally) {
            // The try this finally belongs to: its closing brace is
            // the `}` immediately before the `finally` keyword.
            const owning = tryBlocks
                .filter(([open, close]) => close !== undefined && close < m.block.keyword &&
                    /^\s*$/.test(code.slice(close + 1, m.block.keyword)))
                .sort((a, b) => b[1] - a[1])[0];
            const line = lineOf(src, m.at);
            if (!owning) {
                problems.push(`line ${line} is not in the finally of the try that holds the redirect`);
                continue;
            }
            const inTry = redirects.filter((r) => owning[0] < r.at && r.at < owning[1]);
            if (inTry.length === 0) {
                problems.push(`line ${line} is not in the finally of the try that holds the redirect`);
                continue;
            }
            if (!creates.some((c) => c.at < owning[0])) {
                problems.push(`line ${line}: the create does not precede the try that holds the redirect`);
            }
            if (!migrates.some((g) => owning[0] < g.at && g.at < inTry[0].at)) {
                problems.push(`line ${line}: the migrate does not precede the redirect inside that try`);
            }
        }
    } else {
        problems.push("redirected is not declared false once");
    }
    return { applies: true, problems };
};
{
    const results = suites.map((rel) => ({ rel, ...g4(rel, read(rel)) }));
    const applied = results.filter((r) => r.applies);
    const offenders = applied.filter((r) => r.problems.length);
    check(`G4 every suite whose finally imports config/database.js ` +
        `(${applied.length}) does so only inside if (... redirected ...), ` +
        "with redirected = true right after the redirect - or, in the " +
        "13 Dec 2026 try/finally shape, inside the finally of the try " +
        "that holds the redirect after create and migrate",
        offenders.length === 0, JSON.stringify(offenders.map((o) => [o.rel, o.problems])));

    // CP534X.41: twenty-three, not twenty-four - DepositRecoveryOperational
    // captures its application pool after the redirect and ends THAT in
    // its finally, so it no longer imports config/database.js there.
    check("G4b NON-VACUITY: the twenty-two CP534X.33 suites still using a " +
        "guarded finally import and ProductionSecurityGateTest are all found",
        applied.length >= 23 && ["RematchAuthorityTest", "ConcurrentJoinTest",
            "WebhookAuthenticityBoundaryTest", "PlayAuthorityTest",
            "DepositReconciliationTruthTest", "ProductionSecurityGateTest"]
            .every((n) => applied.some((r) => r.rel === `server/tests/${n}.js`)),
        String(applied.length));

    const REL = "server/tests/ConcurrentJoinTest.js";
    const cj = read(REL);
    const mutants = {
        "the guard removed (the pre-CP534X.33 finally)":
            cj.replace("    if (redirected) {\n", "    {\n"),
        "the flag set BEFORE the redirect":
            cj.replace("    redirectProcessToScratch(scratch);\n    redirected = true;\n",
                "    redirected = true;\n    redirectProcessToScratch(scratch);\n"),
        "the flag never set":
            cj.replace("    redirected = true;\n", ""),
        "the guard on something else":
            cj.replace("    if (redirected) {\n", "    if (scratch) {\n")
    };
    const outcome = Object.entries(mutants).map(([name, m]) =>
        ({ name, applied: m !== cj, caught: g4(REL, m).problems.length > 0 }));
    check("G4c ...and it BITES on the guard removed, the flag set before the " +
        "redirect, the flag never set, and a guard on something else",
        outcome.every((o) => o.applied && o.caught), JSON.stringify(outcome));

    // 13 Dec 2026: the new try/finally shape must bite too - on the
    // redirect leaving the try, and on the create or the migrate
    // leaving its place in the shape.
    const REL4 = "server/tests/BotMatchmakingTest.js";
    const bm = read(REL4);
    const mutants4 = {
        "the redirect removed from the try":
            bm.replace("    redirectProcessToScratch(scratch);\n", ""),
        "the redirect moved before the create":
            bm.replace("    redirectProcessToScratch(scratch);\n", "")
                .replace("await createScratchDatabase(scratch);",
                    "redirectProcessToScratch(scratch);\nawait createScratchDatabase(scratch);"),
        "the create moved inside the try":
            bm.replace("await createScratchDatabase(scratch);\n\ntry {",
                "try {\n\n    await createScratchDatabase(scratch);"),
        "the migrate moved after the redirect":
            bm.replace("    await migrateScratchDatabase(scratch);\n    redirectProcessToScratch(scratch);\n",
                "    redirectProcessToScratch(scratch);\n    await migrateScratchDatabase(scratch);\n")
    };
    const outcome4 = Object.entries(mutants4).map(([name, m]) =>
        ({ name, applied: m !== bm, caught: g4(REL4, m).problems.length > 0 }));
    check("G4d ...and it BITES on the new shape too: the redirect " +
        "removed from the try, moved before the create, the create " +
        "moved inside the try, and the migrate moved after the redirect",
        outcome4.every((o) => o.applied && o.caught), JSON.stringify(outcome4));
}

// ============================================================
section("G5. DepositRecoveryOperational: one confirmed backend, proven pools, observed closes");
// ============================================================
const DRO = "server/tests/DepositRecoveryOperationalTest.js";

/** The G5 rule, for DepositRecoveryOperationalTest's source. */
const g5 = (src) => {
    const code = maskSource(src);
    const problems = [];
    const first = (re) => { const m = codeMatches(src, code, re)[0]; return m ? m : null; };
    const before = (a, b) => a !== null && b !== null && a.at < b.at;
    const behaviour = first(/\bsection\("A\. CP254 baseline"\)/g);
    if (!behaviour) problems.push("section A not found");

    // Both pools as the disposable test role, refused before section A.
    const role = first(/const EXPECTED_ROLE = disposableConnection\(\)\.user;/g);
    const testRole = first(/const testRoleOk = testProof\.ok && await roleOf\(db\) === EXPECTED_ROLE;/g);
    const appRole = first(/appRoleOk = appProof\.ok && await roleOf\(appClient\) === EXPECTED_ROLE;/g);
    const testRoleRefusal = first(/if \(!testRoleOk\) \{\s*throw new Error\(/g);
    const appRoleRefusal = first(/if \(!appRoleOk\) \{\s*throw new Error\(/g);
    for (const [what, m] of [["the expected role", role], ["the test pool's role check", testRole],
        ["the application pool's role check", appRole], ["the test pool's role refusal", testRoleRefusal],
        ["the application pool's role refusal", appRoleRefusal]]) {
        if (!before(m, behaviour)) problems.push(`missing before section A: ${what}`);
    }

    // Exactly one termination, confined, refused unless exactly one row.
    //
    // CP534X.41R/41S: every EXECUTABLE termination token is counted - in an
    // ordinary "..." or '...' string, a template, or a piece of assembled
    // SQL ("pg_" + "terminate_backend"), the literal's content read from
    // the raw source. A token in a comment or a regex literal is not a
    // statement and is not counted (CP534X.41R counted those too, so a
    // comment naming the function would have failed G5 falsely). The file
    // may hold exactly ONE executable token, inside the one filtered
    // template.
    const raw = terminationTokens(src, code).map((t) => t.at);
    const terms = templates(src, code).filter((t) => /pg_terminate_backend/.test(t.text));
    if (raw.length !== 1 || terms.length !== 1) {
        problems.push(`expected exactly ONE executable termination token in the whole file, inside ONE template - ` +
            `found ${raw.length} executable token(s) at line(s) ${raw.map((p) => lineOf(src, p)).join(",")} ` +
            `and ${terms.length} termination template(s)`);
    }
    const term = terms[0] || null;
    if (term && !(raw.length === 1 && raw[0] > term.at && raw[0] < term.end)) {
        problems.push("the termination token is not the one inside the filtered template");
    }
    if (term) {
        for (const [what, re] of [["pid = $1", /WHERE pid = \$1::int/], ["this database", /datname = current_database\(\)/],
            ["this role", /usename = current_user/], ["not the terminating session", /pid <> pg_backend_pid\(\)/]]) {
            if (!re.test(term.text)) problems.push(`the termination is not restricted to ${what}`);
        }
    }
    const issued = first(/const killed = await db\.query\(/g);
    const exactlyOne = first(/if \(killed\.rowCount !== 1 \|\|\s*killed\.rows\[0\]\.terminated !== true\) \{\s*throw new Error\(/g);
    const tore = first(/\btore = true;/g);
    if (!issued) problems.push("the termination is not issued as `const killed = await db.query(`");
    if (!(term && before(exactlyOne, tore) && exactlyOne.at > term.at)) {
        problems.push("no exactly-one refusal between the termination and `tore = true`");
    }

    // The pid comes from the victim's OWN client, on this scratch database.
    const self = first(/const self = \(await c\.query\(/g);
    const selfDb = first(/if \(self\.db !== scratch\) \{\s*throw new Error\(/g);
    const pid = first(/const pid = Number\(self\.pid\);/g);
    if (!(self && term && self.at < term.at)) problems.push("the pid is not read from the victim's own client before the termination");
    if (!(selfDb && term && selfDb.at < term.at)) problems.push("the victim session's database is not checked before the termination");
    if (!pid) problems.push("the pid is not taken from the victim's own session row");

    // The victim pool is proven before its sweep.
    const vProof = first(/const victimProof = await scratchConnectionProof\(victim, scratch\);/g);
    const vRefusal = first(/if \(!victimProof\.ok\) \{\s*throw new Error\(/g);
    const vSweep = first(/reapPaymentEvents\(\{\s*db: victim,/g);
    if (!(before(vProof, vRefusal) && before(vRefusal, vSweep))) problems.push("the victim pool is not proven and refused before its sweep");

    // CP534X.41R: the termination comes after EVERY identity validation.
    const testProofRefusal = first(/if \(!testProof\.ok\) \{\s*throw new Error\(/g);
    const appProofRefusal = first(/if \(!appProof\.ok\) \{\s*throw new Error\(/g);
    for (const [what, m] of [["the test-pool proof refusal", testProofRefusal], ["the test-pool role refusal", testRoleRefusal],
        ["the application-pool proof refusal", appProofRefusal], ["the application-pool role refusal", appRoleRefusal],
        ["the victim-pool proof refusal", vRefusal], ["the victim session's database refusal", selfDb]]) {
        if (!(m && term && m.at < term.at)) problems.push(`the termination does not come after ${what}`);
    }

    // Every pool closes observably - and the victim exactly once.
    if (/\.end\(\)\.catch\(\s*\(\)\s*=>\s*\{\s*\}\s*\)/.test(code)) problems.push("a pool's end() is swallowed");
    if (codeMatches(src, code, /\bcloseObserved\(/g).length < 4) problems.push("worker and victim closes are not all observed");
    if (!/check\("Z1 every worker and victim pool/.test(src)) problems.push("check Z1 is missing");
    const victimEnds = codeMatches(src, code, /\bvictim\.end\(/g).length;
    const victimObserved = codeMatches(src, code, /\bcloseObserved\(\s*victim\b/g).length;
    if (victimEnds !== 0 || victimObserved !== 1) {
        problems.push(`the victim pool must be shut down exactly ONCE, through closeObserved - found ${victimEnds} victim.end() and ${victimObserved} closeObserved(victim)`);
    }
    if (!/withTimeout\(\s*closeObserved\(victim, /.test(code)) {
        problems.push("the bounded wait is not applied to the victim's single observed shutdown");
    }
    if (!/if \(victimClosed === undefined\) \{\s*console\.log\(/.test(code) || !/NOT CONFIRMED CLOSED/.test(src)) {
        problems.push("a victim shutdown that times out is not reported as NOT CONFIRMED CLOSED");
    }

    // CP534X.41R: the test and application pools are ended exactly ONCE
    // in the whole file - by the teardown - and never by a bare end().
    for (const [what, re] of [["endPool(db)", /\bendPool\(\s*db\s*\)/g], ["endPool(appPool)", /\bendPool\(\s*appPool\s*\)/g]]) {
        const n = codeMatches(src, code, re).length;
        if (n !== 1) problems.push(`${what} appears ${n} times - each pool must be ended exactly once`);
    }
    if (codeMatches(src, code, /\b(db|appPool)\.end\(/g).length !== 0) problems.push("the test or application pool is ended outside endPool");

    // The teardown: both pools ended, the drop verified, failures counted.
    const finals = codeMatches(src, code, /\bfinally\s*\{/g);
    const last = finals[finals.length - 1];
    const body = last ? src.slice(last.at, bracePairs(code).get(last.end - 1)) : "";
    const bodyCode = last ? code.slice(last.at, bracePairs(code).get(last.end - 1)) : "";
    for (const [what, re] of [["runTeardownSteps", /runTeardownSteps\(\[/], ["the test pool ended", /endPool\(db\)/],
        ["the application pool ended", /endPool\(appPool\)/], ["the drop verified", /outcome\.dropped !== true/],
        ["teardown failures counted", /failed \+= teardownFailures;/]]) {
        if (!re.test(bodyCode)) problems.push(`the teardown lacks ${what}`);
    }
    if (/config\/database\.js/.test(body)) problems.push("the teardown imports config/database.js");
    if (/\bcatch\s*\{/.test(bodyCode)) problems.push("the teardown swallows an error");
    return problems;
};
{
    const src = read(DRO);
    const problems = g5(src);
    check("G5 DepositRecoveryOperational proves both pools AS THE TEST ROLE " +
        "before section A, proves the victim pool before its sweep, " +
        "terminates only a pid pg_stat_activity confirms is ONE session of " +
        "this role on this database read from the victim's own client, and " +
        "closes every pool observably",
        problems.length === 0, JSON.stringify(problems));

    const TERM = /const killed = await db\.query\(\n\s*`SELECT pg_terminate_backend\(pid\)[\s\S]*?`, \[pid\]\);/;
    const mutants = {
        "the termination unconfined (the pre-CP534X.41 statement)":
            src.replace(TERM, "const killed = await db.query(\n" +
                "                    \"SELECT pg_terminate_backend($1::int) AS terminated\", [pid]);"),
        "the role filter dropped":
            src.replace("                       AND usename = current_user\n", ""),
        "the database filter dropped":
            src.replace("                       AND datname = current_database()\n", ""),
        "the terminating session no longer excluded":
            src.replace("                       AND pid <> pg_backend_pid()`, [pid]);", "`, [pid]);"),
        "the exactly-one refusal removed":
            src.replace("if (killed.rowCount !== 1 ||\n                    killed.rows[0].terminated !== true) {", "if (false) {"),
        "the pid read from an UNRELATED connection (the terminating pool)":
            src.replace("const self = (await c.query(", "const self = (await db.query("),
        "the victim session's database not checked":
            src.replace("if (self.db !== scratch) {", "if (false) {"),
        "the victim pool's proof removed":
            src.replace("const victimProof = await scratchConnectionProof(victim, scratch);",
                "const victimProof = { ok: true, problems: [] };"),
        "the test pool's role refusal removed":
            src.replace("if (!testRoleOk) {", "if (false) {"),
        "the application pool's role refusal removed":
            src.replace("if (!appRoleOk) {", "if (false) {"),
        "a worker pool's close swallowed again":
            src.replace("close: () => closeObserved(pool, \"an independent worker pool\")",
                "close: () => pool.end().catch(() => {})"),
        "check Z1 removed":
            src.replace("check(\"Z1 every worker and victim pool", "check(\"Zx removed"),
        "the application pool's end swallowed in the teardown":
            src.replace("run: () => endPool(appPool) },", "run: () => appPool.end().catch(() => {}) },"),
        "the drop no longer verified":
            src.replace("outcome.dropped !== true", "false"),
        "teardown failures not counted":
            src.replace("    failed += teardownFailures;\n", ""),
        "the teardown re-imports config/database.js":
            src.replace("    const teardown = await runTeardownSteps([",
                "    await (await import(\"../config/database.js\")).default.end();\n    const teardown = await runTeardownSteps([")
    };
    const outcome = Object.entries(mutants).map(([name, m]) =>
        ({ name, applied: m !== src, caught: g5(m).length > 0 }));
    check("G5b ...and it BITES on every one of sixteen mutants: the termination " +
        "unconfined, each filter dropped, the exactly-one refusal removed, a " +
        "pid from an unrelated connection, the victim's database unchecked, " +
        "the victim proof removed, either role refusal removed, a close " +
        "swallowed, Z1 removed, the teardown swallowing, unverified or " +
        "uncounted, and the teardown re-importing the pool",
        outcome.every((o) => o.applied && o.caught), JSON.stringify(outcome.filter((o) => !o.applied || !o.caught)));

    const g3Gate = src.replace(/if \(!testProof\.ok\) \{\n    throw new Error\(/, "if (!testProof.ok) {\n    console.log(");
    check("G5c ...and G3 itself now bites on this suite: a test-pool proof " +
        "that only logs a mismatch is caught",
        g3Gate !== src && g3(DRO, g3Gate).problems.length > 0);

    // ---- CP534X.41R: the termination, the victim's shutdown and the
    // teardown, each attacked the way a regression would actually look ----
    const KILL = "                const killed = await db.query(";
    const ADD_BEFORE_KILL = (line) => src.replace(KILL, `${line}\n${KILL}`);
    const SELF_CHECK = /\n {16}if \(self\.db !== scratch\) \{\n[\s\S]*?\n {16}\}\n/;
    const selfCheck = (SELF_CHECK.exec(src) || [""])[0];
    const VICTIM_CLOSE = "        closeObserved(victim, \"the torn victim pool\"), 3000);";
    const APP_STEP = "        { name: \"end the application pool\", run: () => endPool(appPool) },";
    const TEST_STEP = "        { name: \"end the test pool\", run: () => endPool(db) },";
    const TEARDOWN = "    const teardown = await runTeardownSteps([";
    const killStatement = (TERM.exec(src) || [""])[0];
    const r41 = {
        "an UNFILTERED ordinary DOUBLE-QUOTED statement added before the filtered one":
            ADD_BEFORE_KILL("                await db.query(\"SELECT pg_terminate_backend($1::int)\", [pid]);"),
        "an UNFILTERED ordinary SINGLE-QUOTED statement added":
            ADD_BEFORE_KILL("                await db.query('SELECT pg_terminate_backend($1::int)', [pid]);"),
        "the filtered template REPLACED by an unfiltered TEMPLATE statement":
            src.replace(TERM, "const killed = await db.query(\n" +
                "                    `SELECT pg_terminate_backend($1::int) AS terminated`, [pid]);"),
        "an unfiltered TEMPLATE statement added alongside the filtered one":
            ADD_BEFORE_KILL("                await db.query(`SELECT pg_terminate_backend($1::int)`, [pid]);"),
        "a SECOND termination, itself correctly filtered":
            ADD_BEFORE_KILL("                " + killStatement.replace("const killed", "const killedAgain")),
        "a DYNAMICALLY ASSEMBLED termination (\"pg_\" + \"terminate_backend\")":
            ADD_BEFORE_KILL("                await db.query(\"SELECT pg_\" + \"terminate_backend($1::int)\", [pid]);"),
        "the victim's database validated only AFTER the termination":
            selfCheck ? src.replace(selfCheck, "\n").replace("                tore = true;", `                tore = true;${selfCheck.trimEnd()}`) : src,
        "the victim pool proven only AFTER the termination":
            src.replace("    const victimProof = await scratchConnectionProof(victim, scratch);\n", "    let victimProof = { ok: true, problems: [] };\n")
                .replace("                tore = true;", "                tore = true;\n                victimProof = await scratchConnectionProof(victim, scratch);"),
        "the exactly-one refusal checks only the row count, not the result":
            src.replace("if (killed.rowCount !== 1 ||\n                    killed.rows[0].terminated !== true) {", "if (killed.rowCount !== 1) {"),
        "the victim ended TWICE (an extra swallowed end())":
            src.replace(VICTIM_CLOSE, `${VICTIM_CLOSE}\n    await victim.end().catch(() => {});`),
        "the victim ended TWICE (two observed closes)":
            src.replace(VICTIM_CLOSE, `${VICTIM_CLOSE}\n    await closeObserved(victim, "again");`),
        "the victim's close swallowed instead of observed":
            src.replace("closeObserved(victim, \"the torn victim pool\")", "victim.end().catch(() => {})"),
        "the bound removed from the victim's close":
            src.replace("withTimeout(\n        closeObserved(victim, \"the torn victim pool\"), 3000)", "closeObserved(victim, \"the torn victim pool\")"),
        "a timed-out victim close no longer reported":
            src.replace("if (victimClosed === undefined) {", "if (false) {"),
        "the APPLICATION pool ended twice in the teardown":
            src.replace(APP_STEP, `${APP_STEP}\n        { name: "end it again", run: () => endPool(appPool) },`),
        "the TEST pool ended twice in the teardown":
            src.replace(TEST_STEP, `${TEST_STEP}\n        { name: "end it again", run: () => endPool(db) },`),
        "the test pool also ended by a bare db.end()":
            src.replace(TEARDOWN, `    await db.end();\n${TEARDOWN}`),
        "a teardown step that SWALLOWS its own end failure":
            src.replace(APP_STEP, "        { name: \"end the application pool\", run: async () => { try { await endPool(appPool); } catch { /* swallowed */ } } },"),
        "the finally lazily re-imports the application pool to end it":
            src.replace(TEARDOWN, `    appPool = appPool ?? (await import("../config/database.js")).default;\n${TEARDOWN}`)
    };
    const r41Outcome = Object.entries(r41).map(([name, m]) => {
        const problems41 = g5(m);
        return { name, applied: m !== src, caught: problems41.length > 0, why: problems41[0] };
    });
    check("G5d ...and it BITES on all nineteen CP534X.41R mutants: unfiltered " +
        "double-quoted, single-quoted and template statements, a second " +
        "filtered termination, dynamically assembled SQL, identity validated " +
        "only after the termination, a result-blind refusal, the victim ended " +
        "twice or swallowed or unbounded or its timeout unreported, either " +
        "pool ended twice or by a bare end(), a swallowing teardown step, and " +
        "a teardown that re-imports the application pool",
        r41Outcome.every((o) => o.applied && o.caught),
        JSON.stringify(r41Outcome.filter((o) => !o.applied || !o.caught)));
    console.log("        G5d reasons: " + r41Outcome.map((o) => `[${o.name}] ${o.why}`).join("\n                     "));

    // ---- CP534X.41S: what is NOT a statement must not fail G5; every
    // unsafe statement - however it is quoted or assembled - must ----
    const notStatements = {
        "a LINE COMMENT mentioning pg_terminate_backend":
            ADD_BEFORE_KILL("                // pg_terminate_backend is called once, below, filtered"),
        "a BLOCK COMMENT mentioning pg_cancel_backend and pg_terminate_backend":
            ADD_BEFORE_KILL("                /* never pg_cancel_backend; never an unfiltered pg_terminate_backend */"),
        "a COMMENT that quotes the old SQL in double quotes":
            ADD_BEFORE_KILL("                // the old \"SELECT pg_terminate_backend($1::int)\" is gone"),
        "a REGEX LITERAL mentioning pg_terminate_backend":
            ADD_BEFORE_KILL("                const namesTermination = /pg_terminate_backend\\(/.test(\"\");"),
        "a REGEX LITERAL holding quotes around pg_terminate_backend":
            ADD_BEFORE_KILL("                const quotedName = /\"pg_terminate_backend\"|'pg_cancel_backend'/.test(\"\");")
    };
    const unsafeStatements = {
        "an unfiltered ORDINARY DOUBLE-QUOTED statement":
            ADD_BEFORE_KILL("                await db.query(\"SELECT pg_terminate_backend($1::int)\", [pid]);"),
        "an unfiltered ORDINARY SINGLE-QUOTED statement":
            ADD_BEFORE_KILL("                await db.query('SELECT pg_cancel_backend($1::int)', [pid]);"),
        "an unfiltered TEMPLATE statement":
            ADD_BEFORE_KILL("                await db.query(`SELECT pg_terminate_backend($1::int)`, [pid]);"),
        "DYNAMICALLY ASSEMBLED termination SQL":
            ADD_BEFORE_KILL("                await db.query(\"SELECT pg_\" + \"terminate_backend($1::int)\", [pid]);"),
        "TWO termination statements (the second also filtered)":
            ADD_BEFORE_KILL("                " + killStatement.replace("const killed", "const killedAgain")),
        "TWO termination statements (the second an unfiltered string)":
            src.replace("                tore = true;", "                await db.query(\"SELECT pg_terminate_backend($1)\", [pid]);\n                tore = true;")
    };
    const quiet = Object.entries(notStatements).map(([name, m]) =>
        ({ name, applied: m !== src, problems: g5(m) }));
    const loud = Object.entries(unsafeStatements).map(([name, m]) => {
        const p = g5(m);
        return { name, applied: m !== src, caught: p.length > 0, why: p[0] };
    });
    check("G5e comments and regex literals that merely NAME pg_terminate_backend " +
        "or pg_cancel_backend - even quoting the old SQL - cause NO false " +
        "failure, while an unfiltered double-quoted, single-quoted or template " +
        "statement, assembled SQL, and a second statement (filtered or not) " +
        "are ALL caught",
        quiet.every((q) => q.applied && q.problems.length === 0) &&
            loud.every((l) => l.applied && l.caught),
        JSON.stringify({ falseFailures: quiet.filter((q) => !q.applied || q.problems.length),
            missed: loud.filter((l) => !l.applied || !l.caught) }));
    console.log("        G5e not statements: " + quiet.map((q) => `[${q.name}] problems=${q.problems.length}`).join("\n                            "));
    console.log("        G5e unsafe:         " + loud.map((l) => `[${l.name}] ${l.why}`).join("\n                            "));
}

// ============================================================
section("G6. every termination statement in every suite is accounted for");
// ============================================================

/**
 * CP534X.41R: every terminate_backend / cancel_backend token that sits
 * INSIDE a string or template literal - ordinary "..." and '...'
 * included, and so pieces of assembled SQL too - with its literal's text.
 * Tokens in comments and regex literals are not statements and are left
 * out. Literals are found from the masked source's surviving delimiters;
 * their CONTENT is read from the raw source.
 */
const terminationLiterals = (src) =>
    terminationTokens(src, maskSource(src)).map(({ at, text }) => ({
        line: lineOf(src, at),
        confined: /pg_stat_activity/.test(text) &&
            /datname\s*=\s*current_database\(\)/.test(text) && /usename\s*=\s*current_user\b/.test(text)
    }));

// The whole inventory, pinned. CP534X.44 confined RecoveryFailurePathLiveness's
// two (formerly unconfined `SELECT pg_terminate_backend($1)`), so every
// termination statement in the repository is now confined. Anything new,
// anywhere - or any confined one losing a filter - fails.
const TERMINATION_INVENTORY = {
    "server/tests/DuplicatePathPoolSafetyTest.js": { confined: 1, unconfined: 0 },
    "server/tests/WebhookConnectionLifecycleTest.js": { confined: 2, unconfined: 0 },
    "server/tests/WebhookReplayDeliverySafetyTest.js": { confined: 1, unconfined: 0 },
    "server/tests/DepositRecoveryOperationalTest.js": { confined: 1, unconfined: 0 },
    "server/tests/RecoveryFailurePathLivenessTest.js": { confined: 2, unconfined: 0 }
};
const SELF = "server/tests/ScratchIdentityGateTest.js";
const inventoryOf = (sources) => {
    const found = {};
    for (const [rel, src] of Object.entries(sources)) {
        if (rel === SELF) continue;
        const lits = terminationLiterals(src);
        if (lits.length === 0) continue;
        found[rel] = { confined: lits.filter((l) => l.confined).length,
            unconfined: lits.filter((l) => !l.confined).length,
            lines: lits.map((l) => `${l.line}${l.confined ? "" : "!"}`) };
    }
    return found;
};
const inventoryMatches = (found) =>
    Object.keys(found).length === Object.keys(TERMINATION_INVENTORY).length &&
    Object.entries(TERMINATION_INVENTORY).every(([rel, want]) =>
        found[rel] && found[rel].confined === want.confined && found[rel].unconfined === want.unconfined);
{
    const sources = Object.fromEntries(suites.map((rel) => [rel, read(rel)]));
    const found = inventoryOf(sources);
    check(`G6 every termination statement in the ${suites.length} discovered suites ` +
        "- in template AND ordinary string literals - is in the pinned " +
        "inventory: seven confined (pg_stat_activity, this database, this " +
        "role) in five suites - RecoveryFailurePathLiveness's two since " +
        "CP534X.44 - and NO unconfined termination anywhere",
        inventoryMatches(found), JSON.stringify(found));

    const cj = "server/tests/ConcurrentJoinTest.js";
    const dpp = "server/tests/DuplicatePathPoolSafetyTest.js";
    const mutants = {
        "an unfiltered DOUBLE-QUOTED termination added to another suite":
            { ...sources, [cj]: `${sources[cj]}\nawait db.query("SELECT pg_terminate_backend($1)", [1]);\n` },
        "an unfiltered SINGLE-QUOTED termination added to another suite":
            { ...sources, [cj]: `${sources[cj]}\nawait db.query('SELECT pg_cancel_backend($1)', [1]);\n` },
        "an assembled termination added to another suite":
            { ...sources, [cj]: `${sources[cj]}\nawait db.query("SELECT pg_" + "terminate_backend($1)", [1]);\n` },
        "a confined termination loses its role filter":
            { ...sources, [dpp]: sources[dpp].replace("         AND usename = current_user\n", "") },
        "a third unconfined termination in RecoveryFailurePathLiveness":
            { ...sources, "server/tests/RecoveryFailurePathLivenessTest.js":
                `${sources["server/tests/RecoveryFailurePathLivenessTest.js"]}\nawait db.query("SELECT pg_terminate_backend($1)", [2]);\n` }
    };
    const outcome = Object.entries(mutants).map(([name, s]) => ({ name, caught: !inventoryMatches(inventoryOf(s)) }));
    const commentOnly = { ...sources, [cj]: `${sources[cj]}\n// pg_terminate_backend is never called here\n` };
    check("G6b ...and it BITES on an unfiltered double-quoted, single-quoted or " +
        "assembled termination anywhere new, a confined one losing its role " +
        "filter, and a third unconfined one - while a mere COMMENT naming " +
        "the function is not mistaken for a statement",
        outcome.every((o) => o.caught) && inventoryMatches(inventoryOf(commentOnly)),
        JSON.stringify(outcome.filter((o) => !o.caught)));
}

// ============================================================
section("G7. RecoveryFailurePathLiveness: two confirmed backends, proven victim pools, observed closes");
// ============================================================
const RFPL = GOVERNED_BY_G7[0];

/** The G7 rule, for RecoveryFailurePathLivenessTest's source. */
const g7 = (src) => {
    const code = maskSource(src);
    const problems = [];
    const all = (re) => codeMatches(src, code, re);
    const first = (re) => all(re)[0] || null;
    const behaviour = first(/\bsection\("A\. /g);

    // The suite's gate: both pools proven, refused, before section A.
    const testProof = first(/const testProof = await scratchConnectionProof\(db, scratch\);/g);
    const appProof = first(/const appProof = await scratchConnectionProof\(appPool, scratch\);/g);
    const gateRefusal = first(/if \(!testProof\.ok \|\| !appProof\.ok\) \{\s*throw new Error\(/g);
    if (!(testProof && appProof && gateRefusal && behaviour &&
        testProof.at < gateRefusal.at && appProof.at < gateRefusal.at && gateRefusal.at < behaviour.at)) {
        problems.push("the test and application pools are not both proven and refused before section A");
    }

    // EXACTLY TWO executable termination tokens - in "...", '...', templates
    // or assembled pieces; comments and regex literals do not count - each
    // inside a template confined to pid, database, role and not-self, and
    // each fed straight to confirmTerminated.
    const tokens = terminationTokens(src, code);
    const terms = templates(src, code).filter((t) => /pg_terminate_backend/.test(t.text));
    if (tokens.length !== 2 || terms.length !== 2 ||
        !tokens.every((k) => terms.some((t) => k.at > t.at && k.at < t.end))) {
        problems.push(`expected exactly TWO executable termination tokens, each inside a termination ` +
            `template - found ${tokens.length} token(s) at line(s) ${tokens.map((k) => lineOf(src, k.at)).join(",")} ` +
            `and ${terms.length} template(s)`);
    }
    for (const t of terms) {
        for (const [what, re] of [["pid = $1", /WHERE pid = \$1::int/], ["this database", /datname = current_database\(\)/],
            ["this role", /usename = current_user/], ["not the terminating session", /pid <> pg_backend_pid\(\)/]]) {
            if (!re.test(t.text)) problems.push(`line ${lineOf(src, t.at)}: the termination is not restricted to ${what}`);
        }
        if (!/confirmTerminated\(await db\.query\(\s*$/.test(code.slice(Math.max(0, t.at - 60), t.at))) {
            problems.push(`line ${lineOf(src, t.at)}: the termination's result is not checked by confirmTerminated`);
        }
    }

    // Each termination: its victim pool proven before, its victim's identity
    // read from its own session before - and never after the previous one.
    const pools = all(/await provenVictimPool\(/g);
    const idents = all(/const pid = await victimIdentity\(/g);
    if (pools.length !== 2) problems.push(`expected two proven victim pools, found ${pools.length}`);
    terms.forEach((t, i) => {
        const lower = i === 0 ? -1 : terms[i - 1].end;
        if (!pools.some((p) => p.at > lower && p.at < t.at)) problems.push(`line ${lineOf(src, t.at)}: no proven victim pool before this termination`);
        if (!idents.some((v) => v.at > lower && v.at < t.at)) problems.push(`line ${lineOf(src, t.at)}: the victim's identity is not read before this termination`);
    });

    // The helpers do what they claim.
    const body = (re) => {
        const m = first(re);
        if (!m) return "";
        const open = code.indexOf("{", m.end);
        return src.slice(open, bracePairs(code).get(open));
    };
    const ident = body(/const victimIdentity = async \(victim\) =>/g);
    if (!/self\.db !== scratch/.test(ident) || !/victim\.processID/.test(ident) || (ident.match(/throw new Error\(/g) || []).length < 2) {
        problems.push("victimIdentity does not refuse a foreign database and an unestablished pid");
    }
    const confirm = body(/const confirmTerminated = \(killed\) =>/g);
    for (const [what, re] of [["rowCount 1", /killed\.rowCount !== 1/], ["exactly one row", /killed\.rows\.length !== 1/],
        ["terminated true", /killed\.rows\[0\]\.terminated !== true/], ["a refusal", /throw new Error\(/]]) {
        if (!re.test(confirm)) problems.push(`confirmTerminated does not require ${what}`);
    }
    const proven = body(/const provenVictimPool = async \(max, label\) =>/g);
    if (!/scratchConnectionProof\(pool, scratch\)/.test(proven) || !/if \(!proof\.ok\) \{[\s\S]*throw new Error\(/.test(proven)) {
        problems.push("provenVictimPool does not prove the pool and refuse");
    }
    if (!/check\("F1-kill [\s\S]{0,200}killConfirmed === true/.test(src)) problems.push("F1-kill does not assert the confirmed kill");

    // Every mid-run close observed. CP534X.44S: bounded at the teardown's
    // 5000ms, every call awaited (or returned to an awaiting caller), no
    // pool ended any other way, and BOTH verdicts wired: Z3 on rejected,
    // Z3b on unresolved. What closeObserved DOES is proven by running it
    // (closeBehaviour, below), not by reading it.
    if (/\.end\(\)\.catch\(\s*\(\)\s*=>\s*\{\s*\}\s*\)/.test(code)) problems.push("a pool's end() is swallowed");
    const bound = first(/const CLOSE_BOUND_MS = (\d+);/g);
    if (!bound || Number(/(\d+)/.exec(bound.text)[1]) < 5000) problems.push("the close bound is not at least the teardown's 5000ms");
    const closeDef = first(/const closeObserved = async \(pool, what, ms = CLOSE_BOUND_MS\) =>/g);
    if (!closeDef) problems.push("closeObserved does not default to CLOSE_BOUND_MS");
    const closeBody = body(/const closeObserved = async \(pool, what, ms = CLOSE_BOUND_MS\) =>/g);
    if (!/NOT CONFIRMED CLOSED/.test(closeBody)) problems.push("closeObserved does not report NOT CONFIRMED CLOSED");
    const closeCalls = all(/\bcloseObserved\(/g);
    if (closeCalls.length < 11) problems.push(`expected at least eleven closeObserved calls (ten mid-run sites and the refusal), found ${closeCalls.length}`);
    for (const m of closeCalls) {
        if (!/(\bawait|=>)\s*$/.test(code.slice(Math.max(0, m.at - 12), m.at))) {
            problems.push(`line ${lineOf(src, m.at)}: a closeObserved result is neither awaited nor returned`);
        }
    }
    const closeEnd = closeDef ? bracePairs(code).get(code.indexOf("{", closeDef.end)) : -1;
    for (const m of all(/\b[\w.]+\.end\(\)/g)) {
        const inHelper = closeDef && m.at > closeDef.at && m.at < closeEnd;
        if (!inHelper && !/^await counted\.end\(\)$/.test(code.slice(m.at - 6, m.end))) {
            problems.push(`line ${lineOf(src, m.at)}: a pool is ended outside closeObserved`);
        }
    }
    if (!/end: \(\) => closeObserved\(pool, /.test(code)) problems.push("countingPool's end does not go through closeObserved");
    if (!/const closes = closeVerdict\(\);/.test(code)) problems.push("the close verdict is not read");
    if (!/check\("Z3 [\s\S]{0,200}closes\.rejected\.length === 0/.test(src)) problems.push("check Z3 is missing");
    if (!/check\("Z3b [\s\S]{0,200}closes\.unresolved\.length === 0/.test(src)) problems.push("check Z3b is missing");

    // The teardown: every step attempted, each failure counted.
    const finals = all(/\bfinally\s*\{/g);
    const last = finals[finals.length - 1];
    const finBody = last ? code.slice(last.at, bracePairs(code).get(last.end - 1)) : "";
    const finRaw = last ? src.slice(last.at, bracePairs(code).get(last.end - 1)) : "";
    for (const [what, re] of [["runTeardownSteps", /runTeardownSteps\(\[/], ["the test pool ended", /endPool\(db\)/],
        ["the application pool ended", /endPool\(appPool\)/], ["the drop", /cleanupScratchDatabase\(scratch\)/]]) {
        if (!re.test(finBody)) problems.push(`the teardown lacks ${what}`);
    }
    if (!/check\("T3 every teardown step completed",\s*teardown\.every\(\(step\) => step\.ok\)/.test(finRaw)) problems.push("T3 does not count every teardown step");
    if (/config\/database\.js/.test(finRaw)) problems.push("the teardown imports config/database.js");
    if (/\bcatch\s*\{/.test(finBody)) problems.push("the teardown swallows an error");
    return problems;
};

/**
 * CP534X.44S: what closeObserved and closeVerdict DO, run offline. The two
 * helpers are lifted from the SAVED source (CLOSE_BOUND_MS through the end
 * of closeVerdict) and run against fake pools with a short bound - no pg,
 * no socket, nothing of the suite's own top level. Every scenario gets a
 * fresh ledger and is itself bounded, so a mutant that drops the bound
 * reads as a failure rather than a hang.
 */
const CLOSE_PROBE_MS = 25;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const closeHelpers = (src) => {
    const code = maskSource(src);
    const start = codeMatches(src, code, /const CLOSE_BOUND_MS = /g)[0];
    const verdict = codeMatches(src, code, /const closeVerdict = \(\) =>/g)[0];
    if (!start || !verdict || verdict.at < start.at) return null;
    const close = bracePairs(code).get(code.indexOf("{", verdict.end));
    if (close === undefined) return null;
    const region = src.slice(start.at, close + 1);
    return () => {
        const logs = [];
        const lifted = new Function("sleep", "console",
            `${region};\nreturn { closeObserved, closeVerdict };`)(wait, { log: (s) => logs.push(String(s)) });
        return { logs, ...lifted };
    };
};
const fakePools = {
    closes: () => ({ end: async () => {} }),
    rejects: () => ({ end: async () => { throw new Error("end-boom\n    at a stack line"); } }),
    throwsSync: () => ({ end: () => { throw new Error("sync-boom"); } }),
    hangs: () => ({ end: () => new Promise(() => {}) }),
    lateRejects: () => ({ end: () => new Promise((_, reject) =>
        setTimeout(() => reject(new Error("late-boom")), CLOSE_PROBE_MS * 3)) }),
    lateCloses: () => ({ end: () => new Promise((resolve) => setTimeout(resolve, CLOSE_PROBE_MS * 3)) })
};
const notConfirmed = (logs) => logs.filter((l) => /NOT CONFIRMED CLOSED/.test(l)).length;
const CLOSE_SCENARIOS = {
    success: async (h) => {
        const r = await h.closeObserved(fakePools.closes(), "P", CLOSE_PROBE_MS);
        const v = h.closeVerdict();
        return { ok: r === "closed" && v.observed === 1 && v.rejected.length === 0 &&
            v.unresolved.length === 0 && h.logs.length === 0, detail: { r, v, logs: h.logs } };
    },
    rejection: async (h) => {
        const a = await h.closeObserved(fakePools.rejects(), "P", CLOSE_PROBE_MS);
        const b = await h.closeObserved(fakePools.throwsSync(), "Q", CLOSE_PROBE_MS);
        const v = h.closeVerdict();
        return { ok: a === "rejected" && b === "rejected" && v.rejected.length === 2 &&
            /^P: rejected \(end-boom\)$/.test(v.rejected[0]) && /^Q: rejected \(sync-boom\)$/.test(v.rejected[1]) &&
            v.unresolved.length === 0 && notConfirmed(h.logs) === 2, detail: { a, b, v, logs: h.logs } };
    },
    timeout: async (h) => {
        const t0 = Date.now();
        const r = await h.closeObserved(fakePools.hangs(), "P", CLOSE_PROBE_MS);
        const took = Date.now() - t0;
        const v = h.closeVerdict();
        return { ok: r === "timeout" && took >= CLOSE_PROBE_MS - 5 && v.rejected.length === 0 &&
            v.unresolved.length === 1 && /^P: timeout$/.test(v.unresolved[0]) && notConfirmed(h.logs) === 1,
        detail: { r, took, v, logs: h.logs } };
    },
    lateRejection: async (h) => {
        const r = await h.closeObserved(fakePools.lateRejects(), "P", CLOSE_PROBE_MS);
        await wait(CLOSE_PROBE_MS * 6);
        const v = h.closeVerdict();
        return { ok: r === "timeout" && v.unresolved.length === 1 &&
            /^P: timeout \(later rejected: late-boom\)$/.test(v.unresolved[0]), detail: { r, v } };
    },
    lateClose: async (h) => {
        const r = await h.closeObserved(fakePools.lateCloses(), "P", CLOSE_PROBE_MS);
        await wait(CLOSE_PROBE_MS * 6);
        const v = h.closeVerdict();
        return { ok: r === "timeout" && v.unresolved.length === 1 &&
            /^P: timeout \(later closed\)$/.test(v.unresolved[0]), detail: { r, v } };
    },
    verdict: async (h) => {
        const notAwaited = h.closeObserved(fakePools.hangs(), "never awaited", CLOSE_PROBE_MS);
        const early = h.closeVerdict();
        await h.closeObserved(fakePools.closes(), "fine", CLOSE_PROBE_MS);
        await h.closeObserved(fakePools.rejects(), "bad", CLOSE_PROBE_MS);
        await notAwaited;
        const v = h.closeVerdict();
        return { ok: early.observed === 1 && early.unresolved.length === 1 &&
            /^never awaited: pending$/.test(early.unresolved[0]) &&
            v.observed === 3 && v.rejected.length === 1 && v.unresolved.length === 1 &&
            /^never awaited: timeout$/.test(v.unresolved[0]), detail: { early, v } };
    }
};
const closeBehaviour = async (src) => {
    const helpers = closeHelpers(src);
    if (!helpers) return { problems: ["closeObserved and closeVerdict could not be lifted from the source"], results: {} };
    const results = Object.fromEntries(await Promise.all(Object.entries(CLOSE_SCENARIOS).map(async ([name, run]) => {
        try {
            const h = helpers();
            return [name, await Promise.race([run(h), wait(CLOSE_PROBE_MS * 200).then(() =>
                ({ ok: false, detail: "the scenario never finished - the close is unbounded" }))])];
        } catch (error) {
            return [name, { ok: false, detail: `threw: ${error.message}` }];
        }
    })));
    const problems = Object.entries(results).filter(([, r]) => !r.ok)
        .map(([name, r]) => `closeObserved ${name}: ${JSON.stringify(r.detail)}`);
    return { problems, results };
};
/**
 * CP534X.44U: the victim's pid proof, run offline. victimIdentity and
 * confirmTerminated are lifted from the SAVED source together with BOTH
 * saved termination sites (section B, from `const pid = await
 * victimIdentity(dead);` to its `[pid]));`, and section F, to its
 * `killConfirmed = true;`), and driven with fake clients whose every query
 * is recorded. A refusal must throw, must leave the terminating pool's
 * query log EMPTY at both sites, and - for an invalid processID - must not
 * even ask the victim.
 */
const PID_SCRATCH = "8ball_integration_1_1";
const pidHelpers = (src) => {
    const code = maskSource(src);
    const fn = (re) => {
        const m = codeMatches(src, code, re)[0];
        if (!m) return null;
        const close = bracePairs(code).get(code.indexOf("{", m.end));
        return close === undefined ? null : src.slice(m.at, close + 1);
    };
    const site = (startRe, endText) => {
        const m = codeMatches(src, code, startRe)[0];
        const end = m ? src.indexOf(endText, m.at) : -1;
        return end < 0 ? null : src.slice(m.at, end + endText.length);
    };
    const ident = fn(/const victimIdentity = async \(victim\) =>/g);
    const confirm = fn(/const confirmTerminated = \(killed\) =>/g);
    const siteB = site(/const pid = await victimIdentity\(dead\);/g, "`, [pid]));");
    const siteF = site(/const pid = await victimIdentity\(client\);/g, "killConfirmed = true;");
    if (!ident || !confirm || !siteB || !siteF) return null;
    return new Function("scratch", `${ident};\n${confirm};\nreturn {\n` +
        `siteB: async (dead, db) => {\n${siteB}\nreturn pid;\n},\n` +
        `siteF: async (client, db) => {\nlet killConfirmed = false;\n${siteF}\nreturn killConfirmed;\n}\n};`)(PID_SCRATCH);
};
const fakeVictim = (processID, sessionPid = 4242, db = PID_SCRATCH) => {
    const calls = [];
    return { processID, calls,
        query: async (sql) => { calls.push(sql); return { rows: [{ pid: sessionPid, db }] }; } };
};
const fakeKiller = (result = { rowCount: 1, rows: [{ terminated: true }] }) => {
    const calls = [];
    return { calls, query: async (sql, params) => { calls.push({ sql, params }); return result; } };
};
// [label, processID, sessionPid, victimDb, mustNotAskVictim]
const PID_REFUSALS = {
    undefined: [["undefined", undefined]],
    null: [["null", null]],
    nonPositive: [["zero", 0], ["negative", -4242]],
    nonInteger: [["fractional", 4242.5], ["numeric string", "4242"], ["NaN", NaN], ["boolean", true]],
    mismatch: [["mismatched", 4242, 9999]],
    foreignDatabase: [["foreign database", 4242, 4242, "postgres"]]
};
const pidBehaviour = async (src) => {
    let helpers;
    try { helpers = pidHelpers(src); } catch (error) { helpers = null; }
    if (!helpers) return { problems: ["victimIdentity, confirmTerminated or a termination site could not be lifted"], results: {} };
    const results = {};
    for (const [group, cases] of Object.entries(PID_REFUSALS)) {
        const out = [];
        for (const [label, processID, sessionPid = 4242, victimDb = PID_SCRATCH] of cases) {
            for (const siteName of ["siteB", "siteF"]) {
                const victim = fakeVictim(processID, sessionPid, victimDb);
                const killer = fakeKiller();
                let refused = null;
                try { await helpers[siteName](victim, killer); } catch (error) { refused = error.message; }
                const invalidClaim = !(Number.isInteger(processID) && processID > 0);
                out.push({ label, site: siteName, refused: /^REFUSING TO TERMINATE/.test(refused || ""),
                    terminationQueries: killer.calls.length, victimAsked: victim.calls.length,
                    ok: /^REFUSING TO TERMINATE/.test(refused || "") && killer.calls.length === 0 &&
                        (!invalidClaim || victim.calls.length === 0) });
            }
        }
        results[group] = { ok: out.every((o) => o.ok), detail: out };
    }
    const match = [];
    for (const siteName of ["siteB", "siteF"]) {
        const victim = fakeVictim(4242);
        const killer = fakeKiller();
        let value; let threw = null;
        try { value = await helpers[siteName](victim, killer); } catch (error) { threw = error.message; }
        const q = killer.calls[0] || {};
        match.push({ site: siteName, threw, value, terminationQueries: killer.calls.length,
            ok: threw === null && killer.calls.length === 1 && JSON.stringify(q.params) === "[4242]" &&
                /pid <> pg_backend_pid\(\)/.test(q.sql || "") && value === (siteName === "siteB" ? 4242 : true) });
    }
    results.match = { ok: match.every((m) => m.ok), detail: match };
    const unconfirmed = [];
    for (const siteName of ["siteB", "siteF"]) {
        let threw = null;
        try { await helpers[siteName](fakeVictim(4242), fakeKiller({ rowCount: 0, rows: [] })); } catch (error) { threw = error.message; }
        unconfirmed.push({ site: siteName, ok: /^REFUSING TO CONTINUE/.test(threw || "") });
    }
    results.unconfirmed = { ok: unconfirmed.every((u) => u.ok), detail: unconfirmed };
    const problems = Object.entries(results).filter(([, r]) => !r.ok)
        .map(([name, r]) => `victim pid proof ${name}: ${JSON.stringify(r.detail.filter((d) => !d.ok))}`);
    return { problems, results };
};
/** The whole G7 contract: the source rule and the lifted helpers' behaviour. */
const g7all = async (src) => [...g7(src), ...(await closeBehaviour(src)).problems,
    ...(await pidBehaviour(src)).problems];
{
    const src = read(RFPL);
    const behaviour = await closeBehaviour(src);
    const pidProof = await pidBehaviour(src);
    const problems = [...g7(src), ...behaviour.problems, ...pidProof.problems];
    check("G7 RecoveryFailurePathLiveness proves both pools before section A, " +
        "proves each victim pool before its first use, reads each victim's pid " +
        "and database from its own session, confines BOTH terminations to " +
        "exactly one session of this role on this database (terminated = " +
        "true, else refused), and observes every mid-run close - bounded at " +
        "5000ms, awaited, and failed by Z3 (rejected) or Z3b (unresolved)",
        problems.length === 0, JSON.stringify(problems));

    // CP534X.44S: the lifted helpers, scenario by scenario.
    const scenario = (name) => behaviour.results[name] || { ok: false, detail: "not run" };
    for (const [id, name, claim] of [
        ["G7d", "success", "a close that resolves is CLOSED, logs nothing, and leaves Z3 and Z3b clean"],
        ["G7e", "rejection", "a close that rejects - or throws synchronously - is REJECTED, its first line kept, counted by Z3 only"],
        ["G7f", "timeout", "a close still running at the bound is TIMEOUT, printed NOT CONFIRMED CLOSED AND counted by Z3b"],
        ["G7g", "lateRejection", "a rejection arriving AFTER the bound is kept on the same entry, which stays unresolved"],
        ["G7h", "lateClose", "a close that succeeds only after the bound still fails Z3b - late is not confirmed"],
        ["G7i", "verdict", "a close never awaited is PENDING (unresolved) in the verdict, and a mixed ledger splits exactly"]
    ]) {
        check(`${id} closeObserved, run offline: ${claim}`, scenario(name).ok, JSON.stringify(scenario(name).detail));
    }

    // CP534X.44U: the strict pid proof, at BOTH saved termination sites.
    const proof = (name) => pidProof.results[name] || { ok: false, detail: "not run" };
    for (const [id, name, claim] of [
        ["G7j", "undefined", "an UNDEFINED processID is refused before the victim is asked"],
        ["G7k", "null", "a NULL processID (pg's value before BackendKeyData) is refused before the victim is asked"],
        ["G7l", "nonPositive", "a ZERO or NEGATIVE processID is refused before the victim is asked"],
        ["G7m", "nonInteger", "a NON-INTEGER processID - fractional, numeric string, NaN, boolean - is refused, never coerced"],
        ["G7n", "mismatch", "a processID that DIFFERS from the pid the victim's own session reports is refused"],
        ["G7o", "foreignDatabase", "a victim session on another database is still refused"],
        ["G7p", "match", "a VALID, MATCHING processID passes: exactly one confined termination query, for that pid, at each site"],
        ["G7q", "unconfirmed", "a termination that affects no session is still refused by confirmTerminated at each site"]
    ]) {
        check(`${id} victim pid proof, run offline at sites B and F: ${claim}` +
            (/^G7[j-o]$/.test(id) ? " - and NO termination query is sent" : ""),
            proof(name).ok, JSON.stringify(proof(name).detail));
    }
    const refusalRuns = Object.keys(PID_REFUSALS).flatMap((g) => proof(g).detail || []);
    check(`G7r across all ${refusalRuns.length} refusal runs (${Object.values(PID_REFUSALS).flat().length} cases x 2 sites) ` +
        "the terminating pool received ZERO queries",
        refusalRuns.length === Object.values(PID_REFUSALS).flat().length * 2 &&
            refusalRuns.every((r) => r.refused && r.terminationQueries === 0),
        JSON.stringify(refusalRuns.filter((r) => !r.refused || r.terminationQueries !== 0)));

    const K1 = "        const pid = await victimIdentity(dead);\n";
    const K2 = "                const pid = await victimIdentity(client);\n";
    const T1 = /        confirmTerminated\(await db\.query\(\n {12}`SELECT pg_terminate_backend\(pid\) AS terminated[\s\S]*?`, \[pid\]\)\);\n/;
    const t1 = (T1.exec(src) || [""])[0];
    const before = (anchor, line) => src.replace(anchor, `${line}\n${anchor}`);
    const quiet = {
        "a LINE COMMENT naming pg_terminate_backend": before(K1, "        // pg_terminate_backend is only ever called confined, below"),
        "a BLOCK COMMENT naming both functions": before(K1, "        /* never pg_cancel_backend; never an unscoped pg_terminate_backend($1) */"),
        "a COMMENT quoting the old SQL": before(K1, "        // the old \"SELECT pg_terminate_backend($1)\" is gone"),
        "a REGEX LITERAL naming pg_terminate_backend": before(K1, "        const named = /pg_terminate_backend\\(/.test(\"\");"),
        "a REGEX LITERAL holding quotes": before(K1, "        const quoted = /\"pg_terminate_backend\"|'pg_cancel_backend'/.test(\"\");"),
        "a COMMENT naming pool.end()": before(K1, "        // pool.end() is only ever called by closeObserved")
    };
    const loud = {
        "an unfiltered DOUBLE-QUOTED statement added": before(K1, "        await db.query(\"SELECT pg_terminate_backend($1)\", [dead.processID]);"),
        "an unfiltered SINGLE-QUOTED statement added": before(K2, "                await db.query('SELECT pg_cancel_backend($1)', [client.processID]);"),
        "an unfiltered TEMPLATE statement replacing the first": t1 ? src.replace(t1,
            "        confirmTerminated(await db.query(`SELECT pg_terminate_backend($1) AS terminated`, [pid]));\n") : src,
        "DYNAMICALLY ASSEMBLED termination SQL added": before(K1, "        await db.query(\"SELECT pg_\" + \"terminate_backend($1)\", [dead.processID]);"),
        "a THIRD termination statement (itself confined)": t1 ? src.replace(t1, t1 + t1.replace("confirmTerminated(", "confirmTerminated(")) : src,
        "the victim's identity read AFTER the first termination": t1 ? src.replace(K1 + t1, t1.replace("[pid]", "[dead.processID]") + K1) : src,
        "the exactly-one-row check removed": src.replace("killed.rows.length !== 1 || ", ""),
        "the terminated-true check removed": src.replace(" || killed.rows[0].terminated !== true", ""),
        "the rowCount check removed": src.replace("killed.rowCount !== 1 || ", ""),
        "the result check bypassed at the first site": t1 ? src.replace(t1, t1.replace("confirmTerminated(await db.query(", "(await db.query(")) : src,
        "the victim's database not checked": src.replace("if (!self || self.db !== scratch) {", "if (!self) {"),
        "the victim's pid not checked against its processID": src.replace(
            "pid <= 0 || pid !== claimed) {", "pid <= 0) {"),
        // CP534X.44U: the strict pid proof.
        "the pre-CP44U proof restored (processID compared only when defined)": src.replace(
            /    const claimed = victim\.processID;\n    if \(!Number\.isInteger\(claimed\) \|\| claimed <= 0\) \{\n[^\n]*\n[^\n]*\n    \}\n/, "")
            .replace("pid <= 0 || pid !== claimed) {",
                "pid <= 0 ||\n        (victim.processID !== undefined && Number(victim.processID) !== pid)) {"),
        "the processID validity check removed (victim asked first)": src.replace(
            /    if \(!Number\.isInteger\(claimed\) \|\| claimed <= 0\) \{\n[^\n]*\n[^\n]*\n    \}\n/, ""),
        "a zero or negative processID admitted": src.replace(
            "if (!Number.isInteger(claimed) || claimed <= 0) {", "if (!Number.isInteger(claimed)) {"),
        "a non-integer processID COERCED with Number()": src.replace(
            "const claimed = victim.processID;", "const claimed = Number(victim.processID);"),
        "a missing processID tolerated": src.replace(
            "if (!Number.isInteger(claimed) || claimed <= 0) {", "if (claimed != null && (!Number.isInteger(claimed) || claimed <= 0)) {")
            .replace("pid <= 0 || pid !== claimed) {", "pid <= 0 || (claimed != null && pid !== claimed)) {"),
        "the section F victim pool no longer proven": src.replace(
            "const pool = await provenVictimPool(2, \"F1-pre the section F victim pool\");", "const pool = prodPool(2);"),
        "provenVictimPool no longer refuses": src.replace(
            "        throw new Error(`REFUSING TO CONTINUE: ${label} is not on the ` +\n            \"disposable scratch database - no backend terminated.\");\n", ""),
        "F1-kill removed": src.replace("check(\"F1-kill the processor's", "check(\"F1-x removed"),
        "a mid-run close SWALLOWED again": src.replace("await closeObserved(pool, \"the section B pool\");",
            "await Promise.race([pool.end().catch(() => {}), sleep(800)]);"),
        "a close rejection no longer recorded": src.replace("(error) => ({ outcome: \"rejected\",", "(error) => ({ outcome: \"closed\","),
        "Z3 removed": src.replace("check(\"Z3 NO mid-run pool close REJECTED", "check(\"Zx removed"),
        // CP534X.44S: an unconfirmed close must fail the run.
        "a timeout PRINTED but not recorded": src.replace("    closeLedger.push(entry);\n", "")
            .replace("    entry.error = first.error ?? null;\n",
                "    entry.error = first.error ?? null;\n    if (first.outcome !== \"timeout\") closeLedger.push(entry);\n"),
        "a timeout IGNORED by the verdict": src.replace(
            "unresolved: closeLedger.filter((c) => c.outcome !== \"closed\" &&\n            c.outcome !== \"rejected\")",
            "unresolved: closeLedger.filter((c) => c.outcome === \"pending\")"),
        "ONLY REJECTED closes counted (Z3b always passes)": src.replace(
            "closes.unresolved.length === 0, closes.unresolved.join", "true, closes.unresolved.join"),
        "Z3b removed": src.replace("check(\"Z3b EVERY mid-run pool close", "check(\"Zy removed"),
        "a LATE REJECTION lost after the timeout": src.replace(
            /        ending\.then\(\(late\) => \{\n[^\n]*\n        \}\);\n/, ""),
        "a timeout REPORTED AS CLOSED": src.replace("sleep(ms).then(() => ({ outcome: \"timeout\" }))",
            "sleep(ms).then(() => ({ outcome: \"closed\" }))"),
        "the close bound back to 800ms": src.replace("const CLOSE_BOUND_MS = 5000;", "const CLOSE_BOUND_MS = 800;"),
        "the close left UNBOUNDED": src.replace(
            "const first = await Promise.race([ending,\n        sleep(ms).then(() => ({ outcome: \"timeout\" }))]);",
            "const first = await ending;"),
        "a mid-run close NOT AWAITED": src.replace("await closeObserved(pool, \"the section B pool\");",
            "closeObserved(pool, \"the section B pool\");"),
        "a RAW end() in place of closeObserved": src.replace("await closeObserved(pool, \"the section B pool\");",
            "await pool.end();"),
        "the close verdict never read": src.replace("const closes = closeVerdict();",
            "const closes = { rejected: [], unresolved: [] };"),
        "the suite's gate refusal removed": src.replace(/if \(!testProof\.ok \|\| !appProof\.ok\) \{\n\s*throw new Error\(/, "if (false) {\n        throw new Error("),
        "a teardown step that swallows": src.replace("run: () => within(endPool(appPool), 5000, \"application pool\")",
            "run: async () => { try { await within(endPool(appPool), 5000, \"application pool\"); } catch { /* swallowed */ } }"),
        "T3 no longer counts every step": src.replace("teardown.every((step) => step.ok)", "true")
    };
    const q = await Promise.all(Object.entries(quiet).map(async ([name, m]) =>
        ({ name, applied: m !== src, problems: await g7all(m) })));
    const l = await Promise.all(Object.entries(loud).map(async ([name, m]) => {
        const p = await g7all(m);
        return { name, applied: m !== src, caught: p.length > 0, why: p[0] };
    }));
    check(`G7b comments and regex literals naming the functions - even quoting ` +
        `the old SQL - cause NO false failure (${q.length} positive mutants), while all ` +
        `${l.length} unsafe mutants are caught: unfiltered double-quoted, ` +
        "single-quoted and template statements, assembled SQL, a third " +
        "statement, identity read after the kill, each result check removed " +
        "or bypassed, the victim's database or pid unchecked, a victim pool " +
        "unproven or unrefused, F1-kill removed, a close swallowed or its " +
        "rejection unrecorded, Z3 removed, the gate refusal removed, a " +
        "swallowing teardown step, T3 no longer counting - and (CP534X.44S) " +
        "a timeout printed but not recorded, ignored by the verdict, or " +
        "reported as closed, only rejections counted, Z3b removed, a late " +
        "rejection lost, the bound at 800ms or gone, a close not awaited or " +
        "bypassed by a raw end(), and the verdict never read - and (CP534X.44U) " +
        "the pid proof weakened: restored to its pre-CP44U form, its validity " +
        "check removed, zero/negative admitted, a non-integer coerced, a " +
        "missing processID tolerated, or the comparison dropped",
        q.every((x) => x.applied && x.problems.length === 0) && l.every((x) => x.applied && x.caught),
        JSON.stringify({ falseFailures: q.filter((x) => !x.applied || x.problems.length),
            missed: l.filter((x) => !x.applied || !x.caught) }));
    console.log("        G7b positive: " + q.map((x) => `[${x.name}] problems=${x.problems.length}`).join("\n                      "));
    console.log("        G7b negative: " + l.map((x) => `[${x.name}] ${x.why}`).join("\n                      "));

    check("G7c ...and G3, written for the CP534X.33 gate, leaves this suite " +
        "to G7 while still holding the other four",
        g3(RFPL, src).applies === true &&
            TERMINATORS.every((rel) => g3(rel, read(rel)).problems.length === 0));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);
