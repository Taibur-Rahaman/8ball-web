// ============================================================
// SERVER PARSE TEST - CP36-pre
// ============================================================
//
// Every production server file must actually PARSE.
//
// ---- WHY THIS EXISTS ----
//
// server/server.js did not parse for four commits. `calledPocket`
// was destructured twice in one block scope - once from the
// incoming payload and once from the validation verdict - which is
// a SyntaxError, so the file could not be loaded at all. The
// server could not boot.
//
// Nothing caught it, and the reason is worth stating plainly
// because it is a hole in the test strategy rather than an
// oversight in one file:
//
//   1. The suites that LOAD server.js - PlaySocketIntegrationTest,
//      AbandonmentSocketIntegrationTest, PlayingRehydrationTest,
//      PlayerPresenceTest - all need PostgreSQL, and are SKIPPED
//      when there is none. A skipped suite proves nothing.
//
//   2. The suites that INSPECT server.js - PlayAuthorityTest,
//      CalledPocketAuthorityTest, MatchActivityTimestampTest,
//      GameOverSettlementTest - read it with readFile and match it
//      with regexes. Text assertions never parse the text. Every
//      one of them passed against a file Node could not load.
//
// So the whole runnable suite could be green while the product was
// unbootable. This closes that: it needs no database, runs in the
// default environment, and uses the REAL parser rather than a
// pattern that resembles one.
//
// ---- WHY node --check AND NOT import() ----
//
// import() executes. Importing server.js would open ports, connect
// to Postgres and start timers. `node --check` runs the same
// parser and stops there, which is exactly the question being
// asked: could this file be loaded, not what happens when it is.
//
// Run: node server/tests/ServerParseTest.js

import { execFileSync } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..", ".."
);

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(title) {
    console.log(`\n--- ${title} ---`);
}

/**
 * Parses one file with Node's own parser.
 *
 * Returns null when it parses, or the parser's message when it
 * does not. The file is never executed.
 */
function parseError(absolute) {

    try {

        execFileSync(
            process.execPath,
            ["--check", absolute],
            { stdio: ["ignore", "pipe", "pipe"] }
        );

        return null;

    } catch (error) {

        const output = [
            error.stderr ? error.stderr.toString() : "",
            error.stdout ? error.stdout.toString() : ""
        ].join("");

        return output.trim() || "unknown parse failure";

    }

}

/** Every .js under `dir`, excluding the test tree. */
async function collect(dir, out = []) {

    const entries = await readdir(dir, { withFileTypes: true });

    for (const entry of entries) {

        const full = path.join(dir, entry.name);

        if (entry.isDirectory()) {

            // The tests are run by the runner itself, so a syntax
            // error in one already fails loudly and specifically.
            if (entry.name === "tests" || entry.name === "node_modules") {
                continue;
            }

            await collect(full, out);

            continue;

        }

        if (entry.name.endsWith(".js")) {
            out.push(full);
        }

    }

    return out;

}

async function run() {

    console.log("\nSERVER PARSE (CP36-pre)");

    // ========================================================
    section("A. the entry points named in package.json");
    // ========================================================
    //
    // These are the files a human or a deploy actually runs. If
    // one of them cannot be parsed, the corresponding npm script
    // is dead - which is the shape the CP31 defect took.
    const pkg = JSON.parse(await readFile(
        path.join(REPO_ROOT, "package.json"), "utf8"));

    const scripts = pkg.scripts || {};

    const entries = [];

    for (const [name, command] of Object.entries(scripts)) {

        const match = /^node\s+(\S+\.m?js)/.exec(command);

        if (match) {
            entries.push({ name, file: match[1] });
        }

    }

    check("A0 package.json declares node entry points",
        entries.length > 0,
        JSON.stringify(entries.map((e) => e.name)));

    for (const entry of entries) {

        const error = parseError(
            path.join(REPO_ROOT, entry.file));

        check(
            `A: npm run ${entry.name} -> ${entry.file} parses`,
            error === null,
            error || "");

    }

    // ========================================================
    section("B. every production file under server/");
    // ========================================================
    //
    // Not just the entry points: anything server.js imports, at
    // any depth, has to parse for the entry point to load. Walking
    // the directory rather than the import graph is deliberate -
    // it needs no resolver, and a file that is currently unused
    // still has to be valid before someone imports it.
    const files = await collect(path.join(REPO_ROOT, "server"));

    check("B0 the server tree was found and is non-trivial",
        files.length > 10,
        `${files.length} files`);

    const broken = [];

    for (const file of files) {

        const error = parseError(file);

        if (error) {
            broken.push({ file: path.relative(REPO_ROOT, file), error });
        }

    }

    check(
        `B1 all ${files.length} production server files parse`,
        broken.length === 0,
        broken.map((b) => `\n        ${b.file}: ` +
            b.error.split("\n").slice(0, 3).join(" ")).join(""));

    // ========================================================
    section("C. the specific regression");
    // ========================================================
    //
    // Named separately from the sweep above so a failure says WHAT
    // broke rather than only that something did. This is the exact
    // shape the CP31 defect took: one identifier bound twice in
    // the pool:shot handler.
    {
        const error = parseError(
            path.join(REPO_ROOT, "server", "server.js"));

        check("C1 server/server.js parses",
            error === null,
            error || "");

        check(
            "C2 and does not redeclare an identifier",
            !(error || "").includes("already been declared"),
            error || "");
    }

    {
        // The boundary the rename protects, asserted as source.
        // The raw payload call and the validated one must not share
        // a name - that is what made them collide, and keeping them
        // distinct is what stops the raw value being read after
        // validation.
        //
        // Comments stripped first, the same way every other
        // source-level assertion in this suite family does it: C5
        // counts how often the code READS the raw value, and prose
        // describing the rule is not the code obeying it.
        const strip = (src) => src
            .split("\n")
            .filter((l) => {
                const t = l.trim();
                return !(t.startsWith("//") || t.startsWith("*") ||
                    t.startsWith("/*"));
            })
            .join("\n");

        const source = strip(await readFile(
            path.join(REPO_ROOT, "server", "server.js"), "utf8"));

        check(
            "C3 the raw payload call is bound under a distinct name",
            /calledPocket:\s*rawCalledPocket/.test(source),
            "the incoming value must not be called calledPocket");

        check(
            "C4 the canonical call still comes from the verdict",
            /const\s*\{\s*english\s*,\s*calledPocket\s*\}\s*=\s*check/
                .test(source));

        check(
            "C5 and the raw one is read only on the way in",
            (source.match(/rawCalledPocket/g) || []).length === 2,
            `${(source.match(/rawCalledPocket/g) || []).length} ` +
            "occurrences - expected the binding and the " +
            "validateShot argument, nothing else");
    }

    console.log(`\n${passed} passed, ${failed} failed\n`);

    process.exit(failed === 0 ? 0 : 1);

}

run().catch((e) => {
    console.error(e);
    process.exit(1);
});
