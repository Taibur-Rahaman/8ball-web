// ============================================================
// SCRATCH DATABASE LIFECYCLE AUDIT (CP534V)
// ============================================================
//
// A static check, used by ScratchCleanupAndSweepTest, that every
// createScratchDatabase(...) in a suite reaches a cleanup on every
// path. No parser is installed in this repository and none is added
// for this: the source is masked (comments, strings, templates and
// regex literals blanked, offsets kept) and braces are matched.
//
// A create is GUARDED when, after it:
//   - it sits inside a try whose finally cleans up, or whose catch
//     cleans up and rethrows (the success path hands the database
//     to its caller, e.g. liveScratch.js and the e2e global setup);
//     or
//   - everything up to the next try-with-cleaning-finally is either
//     harmless (declarations with literal values, function
//     declarations, console output, braces) or inside a try whose
//     catch cleans up and rethrows;
// and every process.exit between the create and that cleanup is
// immediately preceded by a cleanup call - an exit skips finally.
//
// "Cleans up" means cleanupScratchDatabase(, dropScratchDatabase( or
// a .close() of a handle that does (liveScratch).

const CLEANS = /cleanupScratchDatabase\(|dropScratchDatabase\(|\bclose\(\)/;

/** Comments, strings, templates and regex literals blanked; offsets kept. */
export function maskSource(src) {

    const out = src.split("");
    const blank = (a, b) => {
        for (let i = a; i < b; i++) if (out[i] !== "\n") out[i] = " ";
    };

    let i = 0;
    let prev = "";
    const templates = [];

    while (i < src.length) {

        const c = src[i];
        const d = src[i + 1];

        if (c === "/" && d === "/") {
            const e = src.indexOf("\n", i);
            const end = e < 0 ? src.length : e;
            blank(i, end); i = end; continue;
        }

        if (c === "/" && d === "*") {
            const e = src.indexOf("*/", i + 2);
            const end = e < 0 ? src.length : e + 2;
            blank(i, end); i = end; continue;
        }

        if (c === "\"" || c === "'") {
            let j = i + 1;
            while (j < src.length && src[j] !== c && src[j] !== "\n") {
                if (src[j] === "\\") j++;
                j++;
            }
            blank(i + 1, j); i = j + 1; prev = c; continue;
        }

        if (c === "`" || (c === "}" && templates.length &&
            templates[templates.length - 1] === 0)) {
            if (c === "}") templates.pop();
            let j = i + 1;
            while (j < src.length) {
                if (src[j] === "\\") { j += 2; continue; }
                if (src[j] === "`") break;
                if (src[j] === "$" && src[j + 1] === "{") break;
                j++;
            }
            blank(i + 1, j);
            if (src[j] === "$") { templates.push(0); i = j + 2; prev = "{"; continue; }
            i = j + 1; prev = "`"; continue;
        }

        const afterKeyword = /\b(?:return|typeof|case|in|of|delete|void|throw|new|else|do|yield|await)\s*$/
            .test(src.slice(Math.max(0, i - 12), i));

        if (c === "/" && d !== "/" && d !== "*" &&
            (afterKeyword || /[(,=:[!&|?{};+\-*%<>~^]/.test(prev || ";"))) {
            let j = i + 1;
            let inClass = false;
            while (j < src.length && src[j] !== "\n") {
                if (src[j] === "\\") { j += 2; continue; }
                if (src[j] === "[") inClass = true;
                else if (src[j] === "]") inClass = false;
                else if (src[j] === "/" && !inClass) break;
                j++;
            }
            blank(i + 1, j); i = j + 1; prev = "/"; continue;
        }

        if (c === "{" && templates.length) templates[templates.length - 1]++;
        if (c === "}" && templates.length) templates[templates.length - 1]--;
        if (!/\s/.test(c)) prev = c;
        i++;

    }

    return out.join("");

}

const matchBrace = (m, open) => {
    let depth = 0;
    for (let i = open; i < m.length; i++) {
        if (m[i] === "{") depth++;
        else if (m[i] === "}") { depth--; if (depth === 0) return i; }
    }
    return -1;
};

/**
 * Local functions by name, classified:
 *   cleaning - its body cleans up (directly, or by calling another
 *              cleaning function, e.g. globalTeardown)
 *   cleaner  - cleans up AND throws: `.catch(cleaner)` covers a step
 *   factory  - only returns a function (a tripwire stub builder):
 *              calling it at install time cannot reach the database
 */
function localFunctions(m) {

    const re = /\b(?:const|let)\s+([\w$]+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>\s*\{|\b(?:async\s+)?function\s+([\w$]+)\s*\([^)]*\)\s*\{/g;
    const bodies = new Map();

    for (const f of m.matchAll(re)) {
        const open = f.index + f[0].length - 1;
        const close = matchBrace(m, open);
        if (close > 0) bodies.set(f[1] ?? f[2], m.slice(open, close + 1));
    }

    const cleaning = new Set();
    for (let pass = 0; pass < 3; pass++) {
        for (const [name, body] of bodies) {
            const callsCleaning = [...cleaning].some((n) =>
                new RegExp(`\\b${n}\\s*\\(`).test(body));
            if (CLEANS.test(body) || callsCleaning) cleaning.add(name);
        }
    }

    const cleaners = [...cleaning].filter((n) => /\bthrow\b/.test(bodies.get(n)));

    const factories = [...bodies].filter(([, body]) =>
        /^\{\s*return\s+(?:async\s+)?function\b/.test(body.trim()) &&
        !/\bawait\b|\bimport\s*\(|\.query\s*\(|process\.exit/.test(body))
        .map(([name]) => name);

    return { cleaning: [...cleaning], cleaners, factories };

}

/** Every try statement: its block, catch and finally ranges. */
function tryStatements(m, cleaning = [], cleaners = []) {

    const callsCleaning = (text) => CLEANS.test(text) || cleaning.some((n) =>
        new RegExp(`\\b${n}\\s*\\(`).test(text));
    const callsCleaner = (text) => cleaners.some((n) =>
        new RegExp(`\\b${n}\\s*\\(`).test(text));

    const out = [];

    for (const t of m.matchAll(/\btry\s*\{/g)) {

        const open = t.index + t[0].length - 1;
        const close = matchBrace(m, open);
        if (close < 0) continue;

        let k = close + 1;
        let catchOpen = -1;
        let catchClose = -1;
        let finallyOpen = -1;
        let finallyClose = -1;

        const cm = m.slice(k).match(/^\s*catch\s*(?:\([^)]*\))?\s*\{/);
        if (cm) {
            catchOpen = k + cm[0].length - 1;
            catchClose = matchBrace(m, catchOpen);
            k = catchClose + 1;
        }

        const fm = m.slice(k).match(/^\s*finally\s*\{/);
        if (fm) {
            finallyOpen = k + fm[0].length - 1;
            finallyClose = matchBrace(m, finallyOpen);
        }

        const end = finallyClose > 0 ? finallyClose : (catchClose > 0 ? catchClose : close);

        out.push({
            start: t.index,
            open, close, end,
            finallyCleans: finallyOpen > 0 &&
                callsCleaning(m.slice(finallyOpen, finallyClose)),
            // a catch that cleans up and then rethrows OR exits covers
            // every failure of its try block
            catchCleansAndRethrows: catchOpen > 0 && (
                callsCleaner(m.slice(catchOpen, catchClose)) ||
                (callsCleaning(m.slice(catchOpen, catchClose)) &&
                    /\bthrow\b|\bprocess\.exit\s*\(/.test(m.slice(catchOpen, catchClose)))),
            finallyOpen
        });

    }

    return out;

}

/** Removes statements that cannot throw or exit, or are covered. */
function nonTrivial(segment, { cleaners = [], factories = [] } = {}) {

    let s = segment;

    // function EXPRESSIONS keep their place but lose their body:
    // assigning one (a tripwire stub) runs none of it
    for (;;) {
        const f = s.match(/=\s*(?:async\s+)?function\s*[\w$]*\s*\([^)]*\)\s*\{/);
        if (!f) break;
        const open = f.index + f[0].length - 1;
        const close = matchBrace(s, open);
        if (close < 0) break;
        s = s.slice(0, f.index) + "= FUNCTION" + s.slice(close + 1);
    }

    // function declarations and arrow-function constants, bodies
    // included - declaring a function runs none of it. Parameter
    // lists are matched by balance: defaults may call things.
    for (let from = 0; ;) {
        const re = /\b(?:async\s+)?function\s+[\w$]+\s*\(|\b(?:const|let)\s+[\w$]+\s*=\s*(?:async\s*)?\(/g;
        re.lastIndex = from;
        const f = re.exec(s);
        if (!f) break;
        let i = f.index + f[0].length;
        let depth = 1;
        while (i < s.length && depth > 0) {
            if (s[i] === "(") depth++;
            else if (s[i] === ")") depth--;
            i++;
        }
        const isArrow = /=\s*(?:async\s*)?\($/.test(f[0]);

        // a concise-bodied arrow constant (possibly curried):
        // everything up to the `;` that ends the statement
        if (isArrow && /^\s*=>\s*[^{\s]/.test(s.slice(i))) {
            let j = i;
            let level = 0;
            while (j < s.length) {
                const ch = s[j];
                if ("([{".includes(ch)) level++;
                else if (")]}".includes(ch)) level--;
                else if (ch === ";" && level === 0) break;
                j++;
            }
            s = s.slice(0, f.index) + s.slice(j + 1);
            from = f.index;
            continue;
        }

        const head = s.slice(i).match(/^\s*(?:=>\s*)?\{/);
        if (!head || (isArrow && !/=>/.test(head[0]))) { from = f.index + 1; continue; }
        const open = i + head[0].length - 1;
        const close = matchBrace(s, open);
        if (close < 0) break;
        let end = close + 1;
        if (s[end] === ";") end++;
        s = s.slice(0, f.index) + s.slice(end);
        from = f.index;
    }

    // remaining callback bodies - `=> { ... }` and
    // `function (...) { ... }` passed as arguments - collapse to FN:
    // handing over a callback runs none of it. An IIFE stays a
    // visible call, `(async () => FN)()`, and is still flagged.
    for (;;) {
        const f = s.match(/=>\s*\{|\bfunction\b\s*[\w$]*\s*\([^()]*\)\s*\{/);
        if (!f) break;
        const open = f.index + f[0].length - 1;
        const close = matchBrace(s, open);
        if (close < 0) break;
        s = s.slice(0, f.index) + (f[0].startsWith("=>") ? "=> FN" : "FN") +
            s.slice(close + 1);
    }

    // console output, arguments included
    for (;;) {
        const c = s.match(/\bconsole\.(?:log|error|warn)\s*\(/);
        if (!c) break;
        let i = c.index + c[0].length;
        let depth = 1;
        while (i < s.length && depth > 0) {
            if (s[i] === "(") depth++;
            else if (s[i] === ")") depth--;
            i++;
        }
        s = s.slice(0, c.index) + s.slice(i);
    }

    // `await step().catch(cleaner)`, possibly parenthesised and
    // dereferenced: `(await import(x).catch(cleaner)).default`
    const covered = cleaners.length
        ? new RegExp(`\\.catch\\(\\s*(?:${cleaners.join("|")})\\s*\\)\\s*\\)?(?:\\.[\\w$]+)*\\s*$`)
        : null;

    const factoryCall = factories.length
        ? `(?:${factories.join("|")})\\s*\\([^()]*\\)`
        : "(?!)";

    // the right-hand sides an assignment may have and stay harmless
    // arithmetic on names and numbers, and a plain projection of an
    // array already in hand, cannot reach the database either
    // no call (a name followed by "("), no await/new/import
    const ARITHMETIC = "(?!.*\\b(?:await|new|import)\\b)" +
        "(?:\\s|[+\\-*/%()]|\\d+(?:\\.\\d+)?|[\\w$.]+(?![\\w$.]*\\s*\\())+";
    const PROJECTION = "[\\w$]+\\.map\\(\\s*\\(?[\\w$]+\\)?\\s*=>\\s*[\\w$]+\\.[\\w$]+\\s*\\)";
    // (a masked string literal is quotes around blanks)
    const VALUE = `(?:null|true|false|"\\s*"|'\\s*'|-?\\d+|\\[\\]|\\{\\}|[\\w$.]+|FUNCTION|${factoryCall}|${PROJECTION}|${ARITHMETIC})`;
    const declaration = new RegExp(`^(?:let|const|var)\\s+[\\w$]+(?:\\s*=\\s*${VALUE})?$`);
    const assignment = new RegExp(`^[\\w$.]+(?:\\[[\\w$\\s"]+\\])?(?:\\.[\\w$]+)*\\s*=\\s*${VALUE}$`);
    const literalLoop = /^for \((?:const|let) [\w$]+ of \[[^\]]*\]\)\s*(.+)$/;

    const harmless = (x) => {
        const loop = x.match(literalLoop);
        if (loop) return harmless(loop[1].trim());
        // declaring a concise arrow function runs none of it, and
        // registering a listener (pool.on("error", ...)) only stores it
        if (/^(?:const|let)\s+[\w$]+\s*=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>/.test(x)) return true;
        if (/^[\w$]+\.on\(\s*"\s*"\s*,\s*(?:(?:\([^)]*\)|[\w$]+)\s*=>|[\w$]+\s*\)$)/.test(x)) return true;
        return declaration.test(x) || assignment.test(x) ||
            /^\}?\s*(?:else)?$/.test(x) ||
            Boolean(covered && covered.test(x));
    };

    return s.split(";")
        .map((x) => x.replace(/[{}]/g, " ").replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .filter((x) => !harmless(x));

}

/**
 * @param {string} src - a suite's source
 * @returns {Array<{line: number, ok: boolean, problem?: string}>}
 */
export function analyseScratchLifecycle(src) {

    const m = maskSource(src);
    const fns = localFunctions(m);
    const tries = tryStatements(m, fns.cleaning, fns.cleaners);
    const lineOf = (pos) => src.slice(0, pos).split("\n").length;
    const results = [];

    /** The closing brace of the innermost function body around `at`. */
    const scopeCloseAround = (at) => {
        let best = null;
        for (const h of m.matchAll(/\bfunction\b[^{;]*\{|=>\s*\{/g)) {
            const open = h.index + h[0].length - 1;
            if (open >= at) break;
            const close = matchBrace(m, open);
            if (close > at && (best === null || close < best)) best = close;
        }
        return best;
    };

    /** The gap minus try statements that clean up on failure. */
    const uncovered = (from, to) => {
        let gap = m.slice(from, to);
        const covered = tries
            .filter((t) => t.start >= from && t.end < to && t.catchCleansAndRethrows)
            .sort((a, b) => b.start - a.start);
        for (const t of covered) {
            gap = gap.slice(0, t.start - from) +
                " ".repeat(t.end + 1 - t.start) + gap.slice(t.end + 1 - from);
        }
        return nonTrivial(gap, fns);
    };

    for (const call of m.matchAll(/\bcreateScratchDatabase\s*\(/g)) {

        const at = call.index;

        // the declaration of the function itself is not a call
        if (/function\s+$/.test(m.slice(Math.max(0, at - 20), at))) continue;

        const statementEnd = m.indexOf(";", at);
        let guardEnd = -1;
        let problem = null;

        const enclosing = tries
            .filter((t) => t.open < at && at < t.close &&
                (t.finallyCleans || t.catchCleansAndRethrows))
            .sort((a, b) => b.open - a.open)[0];

        // HAND-OVER: inside a function, the create is followed by a
        // try whose catch cleans up and rethrows, after which the
        // function only returns. Failure is covered here; success
        // hands the database to the caller's own teardown
        // (liveScratch.js, the e2e global setup).
        const scopeClose = scopeCloseAround(at);
        const handover = scopeClose === null ? null : tries
            .filter((t) => t.start > statementEnd && t.end < scopeClose &&
                t.catchCleansAndRethrows)
            .sort((a, b) => a.start - b.start)[0];
        const handoverOk = handover &&
            uncovered(statementEnd + 1, handover.start).length === 0 &&
            uncovered(handover.end + 1, scopeClose)
                .every((x) => /^return\b/.test(x));

        if (enclosing) {
            guardEnd = enclosing.finallyCleans ? enclosing.finallyOpen : enclosing.close;
        } else if (handoverOk) {
            guardEnd = handover.close;
        } else {

            const terminal = tries
                .filter((t) => t.start > statementEnd && t.finallyCleans)
                .sort((a, b) => a.start - b.start)[0];

            if (!terminal) {
                problem = "no finally after it drops the database";
            } else {

                guardEnd = terminal.finallyOpen;

                // the gap: everything between the create and the
                // guarding try, minus try statements that clean up
                // and rethrow on failure
                const risky = uncovered(statementEnd + 1, terminal.start);
                if (risky.length > 0) {
                    problem = "code that can throw runs before the guarding " +
                        `try: ${risky[0].slice(0, 80)}`;
                }

            }
        }

        if (!problem && guardEnd > 0) {
            for (const e of m.matchAll(/\bprocess\.exit\s*\(/g)) {
                if (e.index <= at || e.index >= guardEnd) continue;
                const before = m.slice(Math.max(at, e.index - 400), e.index);
                if (!/cleanupScratchDatabase\(|dropScratchDatabase\(/.test(before)) {
                    problem = `process.exit at line ${lineOf(e.index)} skips the cleanup`;
                    break;
                }
            }
        }

        results.push(problem
            ? { line: lineOf(at), ok: false, problem }
            : { line: lineOf(at), ok: true });

    }

    return results;

}
