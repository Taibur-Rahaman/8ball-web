/**
 * ---- CP534X.24B: THE CONTROL-PLANE SEAM'S STATIC AUDIT ----
 *
 * The one implementation of two invariants ProductionControlPlane-
 * RecoveryTest asserts about support/controlPlaneFailure.js:
 *
 *   N5b  every database connection the seam builds comes from the
 *        validated disposableConnection() and names its database
 *        (auditSeamConnections), and
 *   N7   the seam's whole import closure holds no application module
 *        (auditSeamImports).
 *
 * The suite calls these, and so do ScratchCleanupAndSweepTest's
 * contracts (G132/G133), on in-memory mutants. There is no second
 * copy to drift.
 *
 * ---- SOURCE-AWARE, AND FAIL-CLOSED ----
 *
 * Both work on tokens, not on raw text: maskSource (the harness's
 * existing position-preserving scanner) blanks comments and the
 * contents of strings, templates and regex literals, so an import
 * written in a comment or a string is never mistaken for one, and a
 * string's value is read back from the original at the same offset.
 *
 * Neither tries to prove an arbitrary program safe. Each accepts a
 * narrow, explicit shape and reports anything else as a problem: a
 * dynamic import of a computed name, a constructor reached through an
 * alias, a config held in a variable - all refused, because their
 * provenance cannot be established statically.
 */

import path from "node:path";

import { maskSource } from "./scratchLifecycleAudit.js";

const TOKEN = /[A-Za-z_$][\w$]*|"[^"\n]*"|'[^'\n]*'|\.\.\.|\S/g;

/**
 * Tokens of executable source: {type: "name"|"string"|"punct",
 * value, line}. A string token's value is its raw text from the
 * original (escapes not processed).
 *
 * @param {string} source
 */
export function tokenize(source) {
    const text = String(source);
    const masked = maskSource(text);
    const tokens = [];
    let line = 1;
    let last = 0;
    for (const match of masked.matchAll(TOKEN)) {
        for (let k = last; k < match.index; k++) {
            if (masked.charCodeAt(k) === 10) line++;
        }
        last = match.index;
        const raw = match[0];
        if ((raw[0] === "\"" || raw[0] === "'") && raw.length >= 2) {
            tokens.push({ type: "string", line,
                value: text.slice(match.index + 1, match.index + raw.length - 1) });
        } else if (/^[A-Za-z_$]/.test(raw)) {
            tokens.push({ type: "name", value: raw, line });
        } else {
            tokens.push({ type: "punct", value: raw, line });
        }
    }
    return tokens;
}

const OPEN = { "(": ")", "[": "]", "{": "}" };

/** Index of the bracket closing the one at `open`, or -1. */
function matching(tokens, open) {
    const stack = [];
    for (let k = open; k < tokens.length; k++) {
        const t = tokens[k];
        if (t.type !== "punct") continue;
        if (OPEN[t.value]) stack.push(OPEN[t.value]);
        else if (t.value === ")" || t.value === "]" || t.value === "}") {
            if (stack.pop() !== t.value) return -1;
            if (stack.length === 0) return k;
        }
    }
    return -1;
}

function tokenTools(tokens) {
    const is = (k, type, value) => {
        const t = tokens[k];
        return Boolean(t) && t.type === type &&
            (value === undefined || t.value === value);
    };
    // `x.import`, `x.require`, `x.pg` are properties, not bindings.
    const member = (k) => is(k - 1, "punct", ".");
    // The string after a top-level `from`, scanning from `start`;
    // -1 if a statement boundary comes first.
    const fromClause = (start) => {
        let depth = 0;
        for (let k = start; k < tokens.length && k < start + 400; k++) {
            const t = tokens[k];
            if (t.type === "punct") {
                if (t.value === "{") depth++;
                else if (t.value === "}") depth--;
                else if (t.value === ";" && depth === 0) return -1;
            } else if (t.type === "name" && depth === 0) {
                if ((t.value === "import" || t.value === "export") && k > start) return -1;
                if (t.value === "from" && is(k + 1, "string")) return k + 1;
            }
        }
        return -1;
    };
    return { is, member, fromClause };
}

/**
 * Every module specifier a source reaches: static `import ... from`,
 * bare `import "x"`, dynamic `import("x")`, `export * from`,
 * `export { a } from` and `require("x")`. A dynamic import or require
 * of anything but a plain string literal is a problem, not a skip.
 *
 * @param {string} source
 * @returns {{specifiers: Array<{spec: string, kind: string, line: number,
 *     clause?: object[]}>, problems: Array<{code: string, line: number}>}}
 */
export function importsOf(source) {
    const tokens = tokenize(source);
    const { is, member, fromClause } = tokenTools(tokens);
    const specifiers = [];
    const problems = [];
    for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i];
        if (t.type !== "name" || member(i)) continue;
        if (t.value === "import") {
            if (is(i + 1, "punct", ":") || is(i + 1, "punct", ".")) continue;
            if (is(i + 1, "punct", "(")) {
                if (is(i + 2, "string") &&
                    (is(i + 3, "punct", ")") || is(i + 3, "punct", ","))) {
                    specifiers.push({ spec: tokens[i + 2].value, kind: "dynamic", line: t.line });
                } else {
                    problems.push({ code: "UNPROVABLE_DYNAMIC_IMPORT", line: t.line });
                }
                continue;
            }
            if (is(i + 1, "string")) {
                specifiers.push({ spec: tokens[i + 1].value, kind: "bare", line: t.line });
                continue;
            }
            const at = fromClause(i + 1);
            if (at < 0) {
                problems.push({ code: "MALFORMED_IMPORT", line: t.line });
            } else {
                specifiers.push({ spec: tokens[at].value, kind: "from", line: t.line,
                    clause: tokens.slice(i + 1, at - 1) });
            }
        } else if (t.value === "export") {
            if (is(i + 1, "punct", "*")) {
                const at = fromClause(i + 1);
                if (at < 0) problems.push({ code: "MALFORMED_EXPORT", line: t.line });
                else specifiers.push({ spec: tokens[at].value, kind: "reexport", line: t.line });
            } else if (is(i + 1, "punct", "{")) {
                const close = matching(tokens, i + 1);
                if (close < 0) {
                    problems.push({ code: "MALFORMED_EXPORT", line: t.line });
                } else if (is(close + 1, "name", "from")) {
                    if (is(close + 2, "string")) {
                        specifiers.push({ spec: tokens[close + 2].value,
                            kind: "reexport", line: t.line });
                    } else {
                        problems.push({ code: "MALFORMED_EXPORT", line: t.line });
                    }
                }
            }
        } else if (t.value === "require") {
            if (is(i + 1, "punct", "(") && is(i + 2, "string") && is(i + 3, "punct", ")")) {
                specifiers.push({ spec: tokens[i + 2].value, kind: "require", line: t.line });
            } else {
                problems.push({ code: "UNPROVABLE_REQUIRE", line: t.line });
            }
        } else if (t.value === "createRequire") {
            problems.push({ code: "UNPROVABLE_REQUIRE", line: t.line });
        }
    }
    return { specifiers, problems };
}

const isRelative = (spec) => spec.startsWith("./") || spec.startsWith("../");

/**
 * The transitive closure of relative imports from `entry`, a
 * repository-relative posix path. Cycles end at the first revisit.
 * A module outside server/tests/ is recorded and not descended into.
 *
 * @param {string} entry
 * @param {(relative: string) => string} readFile - throws if absent
 */
export function importClosure(entry, readFile) {
    const files = new Set();
    const packages = new Set();
    const problems = [];
    const queue = [entry];
    while (queue.length > 0) {
        const file = queue.shift();
        if (files.has(file)) continue;
        files.add(file);
        if (!file.startsWith("server/tests/")) continue;
        let source;
        try {
            source = readFile(file);
        } catch {
            problems.push({ code: "UNREADABLE", file });
            continue;
        }
        if (typeof source !== "string") {
            problems.push({ code: "UNREADABLE", file });
            continue;
        }
        const found = importsOf(source);
        for (const p of found.problems) problems.push({ ...p, file });
        for (const { spec, line } of found.specifiers) {
            if (spec.includes("\\")) {
                problems.push({ code: "ESCAPED_SPECIFIER", file, line, detail: spec });
            } else if (isRelative(spec)) {
                if (!/\.m?js$/.test(spec)) {
                    problems.push({ code: "UNRESOLVED_EXTENSION", file, line, detail: spec });
                    continue;
                }
                const target = path.posix.normalize(
                    path.posix.join(path.posix.dirname(file), spec));
                if (target.startsWith("..")) {
                    problems.push({ code: "OUTSIDE_REPOSITORY", file, line, detail: spec });
                    continue;
                }
                queue.push(target);
            } else if (spec.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(spec) &&
                !spec.startsWith("node:")) {
                problems.push({ code: "NON_RELATIVE_PATH", file, line, detail: spec });
            } else {
                packages.add(spec);
            }
        }
    }
    return { files: [...files].sort(), packages: [...packages].sort(), problems };
}

/**
 * N7: the seam's direct imports are `pg` and sibling support modules
 * only, and nothing in its transitive closure lies outside
 * server/tests/.
 *
 * @param {string} entry - repository-relative path of the seam
 * @param {(relative: string) => string} readFile
 */
export function auditSeamImports(entry, readFile) {
    const problems = [];
    let source;
    try {
        source = readFile(entry);
    } catch {
        return { ok: false, direct: [], closure: null,
            problems: [{ code: "UNREADABLE", file: entry }] };
    }
    const direct = importsOf(source).specifiers.map((s) => s.spec);
    for (const spec of direct) {
        if (spec !== "pg" && !/^\.\/[\w.-]+\.m?js$/.test(spec)) {
            problems.push({ code: "DIRECT_IMPORT_NOT_ALLOWED", file: entry, detail: spec });
        }
    }
    if (!direct.includes("pg")) problems.push({ code: "NO_PG_IMPORT", file: entry });
    const closure = importClosure(entry, readFile);
    problems.push(...closure.problems);
    for (const file of closure.files) {
        if (!file.startsWith("server/tests/")) {
            problems.push({ code: "APPLICATION_MODULE", file });
        }
    }
    if (closure.files.length < 2) problems.push({ code: "CLOSURE_NOT_WALKED", file: entry });
    return { ok: problems.length === 0, direct, closure, problems };
}

/** What the seam may import from a support module, by name, unaliased. */
export const SEAM_SUPPORT_IMPORTS = Object.freeze(["disposableConnection"]);

const DISPOSABLE_SOURCES = new Set(["./scratchDatabase.js", "./disposableDatabase.js"]);

/** Keys that would override the disposable server after the spread. */
const CONNECTION_KEYS = new Set(["host", "port", "user", "password",
    "connectionString", "ssl", "stream", "options", "Client"]);

/**
 * N5b: the only route to a connection is `new <pg>.Pool({...})` or
 * `new <pg>.Client({...})`, where <pg> is the default import of "pg";
 * each takes an object literal whose FIRST member is
 * `...disposableConnection()` - the validated configuration, called
 * with no argument - that names `database` exactly once and overrides
 * no connection key. The seam reads no environment.
 *
 * Fail-closed: a named or namespace import of pg, any other use of the
 * pg binding (destructuring, aliasing, pg.native, passing it on), a
 * `new` of anything Pool- or Client-like, a config in a variable, a
 * computed key, a dynamic import, require or eval - each a problem.
 *
 * @param {string} source
 * @returns {{ok: boolean, connections: number,
 *     problems: Array<{code: string, line: number, detail?: string}>}}
 */
export function auditSeamConnections(source) {
    const tokens = tokenize(source);
    const { is, member, fromClause } = tokenTools(tokens);
    const problems = [];
    const flag = (code, k, detail) => problems.push({ code,
        line: tokens[k] ? tokens[k].line : 0, ...(detail ? { detail } : {}) });
    const declaration = new Set();
    let pgName = null;
    let disposableImported = false;

    // 1. Declarations: what may be imported, and how.
    for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i];
        if (t.type !== "name" || member(i)) continue;
        if (t.value === "import") {
            if (is(i + 1, "punct", ":") || is(i + 1, "punct", ".")) continue;
            if (is(i + 1, "punct", "(")) { flag("DYNAMIC_IMPORT", i); continue; }
            if (is(i + 1, "string")) { flag("BARE_IMPORT", i, tokens[i + 1].value); continue; }
            const at = fromClause(i + 1);
            if (at < 0) { flag("MALFORMED_IMPORT", i); continue; }
            for (let k = i; k <= at; k++) declaration.add(k);
            const spec = tokens[at].value;
            const clause = tokens.slice(i + 1, at - 1);
            if (spec === "pg") {
                if (clause[0] && clause[0].type === "name") pgName = clause[0].value;
                if (clause.some((c) => c.type === "punct" && c.value === "{")) {
                    flag("PG_NAMED_IMPORT", i);
                }
                if (clause.some((c) => c.type === "punct" && c.value === "*")) {
                    flag("PG_NAMESPACE_IMPORT", i);
                }
            } else if (isRelative(spec)) {
                const shape = clause.map((c) => c.value).join(" ");
                const named = /^\{ ([\w$]+(?: , [\w$]+)*)(?: ,)? \}$/.exec(shape);
                const names = named ? named[1].split(" , ") : [];
                if (!named || names.some((n) => !SEAM_SUPPORT_IMPORTS.includes(n))) {
                    flag("IMPORT_NOT_AUDITED", i, `${shape} from ${spec}`);
                }
                if (names.includes("disposableConnection")) {
                    if (DISPOSABLE_SOURCES.has(spec)) disposableImported = true;
                    else flag("DISPOSABLE_PROVENANCE", i, spec);
                }
            } else {
                flag("IMPORT_NOT_AUDITED", i, spec);
            }
        } else if (t.value === "require" || t.value === "createRequire" ||
            t.value === "eval" || (t.value === "Function" && is(i + 1, "punct", "("))) {
            flag("UNANALYSABLE", i, t.value);
        }
    }

    // 2. No environment, by any path.
    tokens.forEach((t, k) => {
        if (t.type === "name" && t.value === "process") flag("ENV_READ", k);
    });

    // 3. The pg binding is used ONLY as `new pg.Pool(` / `new pg.Client(`.
    const constructions = [];
    tokens.forEach((t, k) => {
        if (t.type !== "name" || t.value !== pgName || member(k) || declaration.has(k)) return;
        if (is(k - 1, "name", "new") && is(k + 1, "punct", ".") &&
            is(k + 2, "name") && /^(Pool|Client)$/.test(tokens[k + 2].value) &&
            is(k + 3, "punct", "(")) {
            constructions.push(k + 3);
        } else {
            flag("PG_ESCAPE", k);
        }
    });

    // 4. Nothing else Pool- or Client-like is constructed.
    tokens.forEach((t, k) => {
        if (t.type !== "name" || t.value !== "new" || member(k)) return;
        const next = tokens[k + 1];
        if (!next) return;
        if (next.type === "punct" && (next.value === "(" || next.value === "[")) {
            flag("UNANALYSABLE_CONSTRUCTOR", k);
        } else if (next.type === "name" && next.value !== pgName && /pool|client/i.test(next.value)) {
            flag("BARE_CONSTRUCTOR", k, next.value);
        }
    });

    // 5. Each construction's configuration.
    for (const open of constructions) {
        if (!is(open + 1, "punct", "{")) { flag("CONFIG_NOT_LITERAL", open); continue; }
        const close = matching(tokens, open + 1);
        if (close < 0) { flag("CONFIG_NOT_LITERAL", open); continue; }
        if (!is(close + 1, "punct", ")")) flag("EXTRA_ARGUMENTS", close);
        const members = [];
        let current = [];
        let depth = 0;
        for (let k = open + 2; k < close; k++) {
            const t = tokens[k];
            if (t.type === "punct") {
                if (OPEN[t.value]) depth++;
                else if (t.value === ")" || t.value === "]" || t.value === "}") depth--;
                else if (t.value === "," && depth === 0) { members.push(current); current = []; continue; }
            }
            current.push({ ...t, k });
        }
        if (current.length) members.push(current);
        const isSpread = (m) => m[0] && m[0].value === "..." &&
            m[1] && m[1].value === "disposableConnection";
        const spreadAt = members.findIndex(isSpread);
        if (spreadAt < 0) flag("NO_DISPOSABLE_SPREAD", open);
        else if (spreadAt > 0) flag("SPREAD_NOT_FIRST", open);
        let databases = 0;
        members.forEach((m, index) => {
            if (index === spreadAt) {
                if (!(m.length === 4 && m[2].value === "(" && m[3].value === ")")) {
                    flag("DISPOSABLE_ARGUMENTS", m[0].k);
                }
                return;
            }
            if (m[0].value === "...") { flag("EXTRA_SPREAD", m[0].k); return; }
            if (m[0].value === "[") { flag("COMPUTED_KEY", m[0].k); return; }
            const key = m[0].value;
            if (CONNECTION_KEYS.has(key)) flag("CONNECTION_KEY", m[0].k, key);
            if (key === "database") {
                databases++;
                if (m.length > 1) {
                    const value = m.slice(2);
                    const empty = value.length === 0 || (value.length === 1 &&
                        (value[0].value === "undefined" || value[0].value === "null" ||
                         (value[0].type === "string" && value[0].value === "")));
                    if (m[1].value !== ":" || empty) flag("DATABASE_EMPTY", m[0].k);
                }
            }
        });
        if (databases === 0) flag("NO_DATABASE", open);
        if (databases > 1) flag("DUPLICATE_DATABASE", open);
    }

    // 6. disposableConnection is the imported function, only ever spread.
    tokens.forEach((t, k) => {
        if (t.type !== "name" || t.value !== "disposableConnection" ||
            member(k) || declaration.has(k)) return;
        if (!(is(k - 1, "punct", "...") && is(k + 1, "punct", "("))) {
            flag("DISPOSABLE_SHADOWED", k);
        }
    });
    if (constructions.length > 0 && !disposableImported) flag("DISPOSABLE_PROVENANCE", 0);
    if (constructions.length === 0) flag("NO_CONNECTIONS", 0);

    return { ok: problems.length === 0, connections: constructions.length, problems };
}
