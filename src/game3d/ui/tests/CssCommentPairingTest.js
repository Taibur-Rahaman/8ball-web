// CssCommentPairingTest - every CSS block the game injects keeps its
// comments paired.
//
// The UI modules carry their CSS as template strings. A "*/" with no
// "/*" before it (or a "/*" that is never closed) does not raise an
// error anywhere: the browser silently drops the rule that follows.
// That is how the power meter's `.p3d-power.p3d-hidden` rule went
// missing - two comments were joined and one opener was lost - and
// the meter stayed on screen over the lobby and during the
// opponent's turn.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

function sourceFiles(dir) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name !== "tests" && entry.name !== "node_modules") {
                out.push(...sourceFiles(full));
            }
        } else if (entry.name.endsWith(".js")) {
            out.push(full);
        }
    }
    return out;
}

/** The first comment problem in one CSS string, or null. */
export function commentProblem(css) {
    let open = false;
    for (let i = 0; i < css.length; i += 1) {
        if (!open && css.startsWith("/*", i)) { open = true; i += 1; continue; }
        if (open && css.startsWith("*/", i)) { open = false; i += 1; continue; }
        if (!open && css.startsWith("*/", i)) return { at: i, what: "a */ with no /* before it" };
    }
    return open ? { at: css.length, what: "a /* that is never closed" } : null;
}

console.log("\nCSS COMMENT PAIRING\n");

check("the checker sees a lost opener",
    commentProblem("/* a */ b */ .x.y { opacity: 0; }") !== null);
check("the checker sees an unclosed comment",
    commentProblem(".x { color: red; } /* never closed") !== null);
check("the checker passes paired comments",
    commentProblem("/* a */ .x { color: red; } /* b */") === null);

const files = sourceFiles(path.join(ROOT, "src"));
const bad = [];
let blocks = 0;
for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    const literal = /`([^`]*)`/gs;
    let m;
    while ((m = literal.exec(text))) {
        const css = m[1];
        // CSS-shaped: braces and at least one "property: value;".
        if (!/[{}]/.test(css) || !/[a-z-]+\s*:\s*[^;{}]+;/.test(css)) continue;
        blocks += 1;
        const problem = commentProblem(css);
        if (problem) {
            const line = text.slice(0, m.index + 1 + problem.at).split("\n").length;
            bad.push(`${path.relative(ROOT, file).replace(/\\/g, "/")}:${line} ${problem.what}`);
        }
    }
}
check(`found the injected CSS (${blocks} blocks in ${files.length} files)`, blocks > 20);
check("no CSS block has an unpaired comment", bad.length === 0, bad.join("; "));

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
