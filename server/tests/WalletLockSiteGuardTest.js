// ============================================================
// WALLET LOCK SITE GUARD (P1F-120, design P1F-119B)
// ============================================================
//
// A source-contract guard over every piece of wallet SQL in
// server/. It never imports a service and never connects to a
// database: every file is read as text.
//
// ---- THE FIVE PARTS ----
//   M  mask(src)          comments and literal contents blanked in a
//                         same-length `code` channel; every string and
//                         template literal kept as a record in a
//                         separate `literals` channel.
//   S  scopes(code)       brace matching on `code` only; every `{` is
//                         given a kind; a site's scope path is the
//                         chain of NAMED scopes around it.
//   R  registrations()    router.<verb>(literal path, ...middleware,
//                         handler) - the path comes from a literal
//                         RECORD, never from masked code.
//   Q  sqlUnits/classify  literals joined by `+` form one SQL unit;
//                         each unit is LOCK, WRITE, INSERT, DELETE,
//                         TABLELOCK, READ, UNCLASSIFIABLE or nothing.
//   W  tripwire(src)      a crude line-based count used only to prove
//                         the masker did not swallow wallet SQL.
//
// ---- FAIL CLOSED ----
// A masker or bracket desync, a site under an UNKNOWN brace, two
// functions sharing a path, or a manifest path that does not resolve
// exactly once is a failure with a file:line diagnostic - never a
// silent attribution.
//
// Planted control sources are assembled from string fragments so
// this file's own text never looks like an import of application
// code to the suites that scan server/tests.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  ok    ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}`);
        if (detail) console.log(`        ${detail}`);
    }
}

function section(title) {
    console.log(`\n== ${title} ==`);
}

const BT = "`";
const Q = "\"";
const norm = (s) => s.replace(/\s+/g, " ").trim();
const inSet = (ch, chars) =>
    typeof ch === "string" && ch.length === 1 && chars.includes(ch);

function lineIndex(src) {
    const starts = [0];
    for (let i = 0; i < src.length; i += 1) {
        if (src[i] === "\n") starts.push(i + 1);
    }
    return (at) => {
        let lo = 0;
        let hi = starts.length - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (starts[mid] <= at) lo = mid; else hi = mid - 1;
        }
        return lo + 1;
    };
}

// ============================================================
// M - masker
// ============================================================

const REGEX_AFTER_WORD = new Set(["return", "typeof", "case", "do",
    "else", "in", "of", "new", "delete", "void", "throw", "await",
    "yield", "instanceof"]);

function mask(src) {
    const n = src.length;
    const out = src.split("");
    const literals = [];
    const stack = [];
    let depth = 0;
    let prev = "start";
    let i = 0;

    const blank = (a, b) => {
        for (let k = a; k < b && k < n; k += 1) {
            if (out[k] !== "\n" && out[k] !== "\r") out[k] = " ";
        }
    };
    const done = (desync) => ({ code: out.join(""), literals, desync });

    // One template chunk: up to the closing backtick or a `${`.
    const tplChunk = (rec, from) => {
        let k = from;
        while (k < n) {
            const ch = src[k];
            if (ch === "\\") {
                rec.cooked += k + 1 < n ? src[k + 1] : "";
                blank(k, k + 2);
                k += 2;
                continue;
            }
            if (ch === BT) {
                rec.end = k + 1;
                return { k: k + 1, closed: true };
            }
            if (ch === "$" && src[k + 1] === "{") {
                rec.cooked += "\u0000";
                rec.hasInterp = true;
                blank(k, k + 2);
                return { k: k + 2, closed: false };
            }
            rec.cooked += ch;
            blank(k, k + 1);
            k += 1;
        }
        return null;
    };

    if (src.startsWith("#!")) {
        const e = src.indexOf("\n");
        i = e < 0 ? n : e;
        blank(0, i);
    }

    while (i < n) {
        const c = src[i];
        const d = src[i + 1];

        if (c === "/" && d === "/") {
            const e = src.indexOf("\n", i);
            const end = e < 0 ? n : e;
            blank(i, end);
            i = end;
            continue;
        }

        if (c === "/" && d === "*") {
            const e = src.indexOf("*/", i + 2);
            if (e < 0) return done({ at: i, why: "unterminated block comment" });
            blank(i, e + 2);
            i = e + 2;
            continue;
        }

        if (c === "'" || c === Q) {
            const rec = { kind: c === "'" ? "SQ" : "DQ", start: i, end: -1,
                cooked: "", hasInterp: false };
            let k = i + 1;
            while (k < n && src[k] !== c) {
                if (src[k] === "\n") {
                    return done({ at: i, why: "unterminated string" });
                }
                if (src[k] === "\\") {
                    rec.cooked += k + 1 < n ? src[k + 1] : "";
                    blank(k, k + 2);
                    k += 2;
                    continue;
                }
                rec.cooked += src[k];
                blank(k, k + 1);
                k += 1;
            }
            if (k >= n) return done({ at: i, why: "unterminated string" });
            rec.end = k + 1;
            literals.push(rec);
            i = k + 1;
            prev = "word";
            continue;
        }

        if (c === BT) {
            const rec = { kind: "TPL", start: i, end: -1, cooked: "",
                hasInterp: false };
            literals.push(rec);
            const r = tplChunk(rec, i + 1);
            if (r === null) return done({ at: i, why: "unterminated template" });
            i = r.k;
            if (r.closed) {
                prev = "word";
            } else {
                stack.push({ rec, depth });
                prev = "start";
            }
            continue;
        }

        if (c === "/") {
            // Regex if the previous significant token cannot end an
            // expression; division otherwise.
            if (prev === "start" || prev === "punct" || prev === "kw") {
                let k = i + 1;
                let inClass = false;
                for (;;) {
                    if (k >= n || src[k] === "\n") {
                        return done({ at: i, why: "unterminated regex" });
                    }
                    const ch = src[k];
                    if (ch === "\\") { k += 2; continue; }
                    if (inClass) {
                        if (ch === "]") inClass = false;
                    } else if (ch === "[") {
                        inClass = true;
                    } else if (ch === "/") {
                        break;
                    }
                    k += 1;
                }
                blank(i + 1, k);
                i = k + 1;
                while (i < n && /[A-Za-z]/.test(src[i])) i += 1;
                prev = "word";
                continue;
            }
            prev = "punct";
            i += 1;
            continue;
        }

        if (c === "{") {
            depth += 1;
            prev = "punct";
            i += 1;
            continue;
        }

        if (c === "}") {
            const top = stack[stack.length - 1];
            if (top && top.depth === depth) {
                stack.pop();
                blank(i, i + 1);
                const r = tplChunk(top.rec, i + 1);
                if (r === null) {
                    return done({ at: top.rec.start, why: "unterminated template" });
                }
                i = r.k;
                if (r.closed) {
                    prev = "word";
                } else {
                    stack.push({ rec: top.rec, depth });
                    prev = "start";
                }
                continue;
            }
            depth -= 1;
            prev = "punct";
            i += 1;
            continue;
        }

        if (/[A-Za-z_$]/.test(c)) {
            let k = i + 1;
            while (k < n && /[\w$]/.test(src[k])) k += 1;
            prev = REGEX_AFTER_WORD.has(src.slice(i, k)) ? "kw" : "word";
            i = k;
            continue;
        }

        if (/[0-9]/.test(c)) {
            let k = i + 1;
            while (k < n && /[\w.]/.test(src[k])) k += 1;
            prev = "word";
            i = k;
            continue;
        }

        if (/\s/.test(c)) {
            i += 1;
            continue;
        }

        prev = c === ")" || c === "]" ? "word" : "punct";
        i += 1;
    }

    if (stack.length > 0) {
        return done({ at: stack[stack.length - 1].rec.start,
            why: "unterminated template" });
    }
    return done(null);
}

// ============================================================
// S - scope recognizer
// ============================================================

const K = (kind, name = null) => ({ kind, name });
const CONTROL_WORDS = new Set(["if", "for", "while", "switch", "catch"]);
const BLOCK_WORDS = new Set(["else", "try", "finally", "do", "catch"]);
const OBJECT_WORDS = new Set(["return", "const", "let", "var", "import",
    "export", "yield", "await", "typeof", "in", "of", "throw"]);

const isWordChar = (ch) => typeof ch === "string" && /[\w$]/.test(ch);

function skipWsBack(code, j) {
    while (j >= 0 && /\s/.test(code[j])) j -= 1;
    return j;
}

function wordBack(code, j) {
    if (j < 0 || !isWordChar(code[j])) return null;
    let s = j;
    while (s > 0 && isWordChar(code[s - 1])) s -= 1;
    return { word: code.slice(s, j + 1), start: s };
}

const prevWord = (code, idx) => wordBack(code, skipWsBack(code, idx - 1));

function matchParenBack(code, j) {
    let d = 0;
    for (let k = j; k >= 0; k -= 1) {
        if (code[k] === ")") d += 1;
        else if (code[k] === "(") {
            d -= 1;
            if (d === 0) return k;
        }
    }
    return -1;
}

function matchParenFwd(code, o) {
    let d = 0;
    for (let k = o; k < code.length; k += 1) {
        if (code[k] === "(") d += 1;
        else if (code[k] === ")") {
            d -= 1;
            if (d === 0) return k;
        }
    }
    return -1;
}

const isComparison = (code, eq) => inSet(code[eq - 1], "=!<>");

// (const|let|var) NAME =   -> NAME, otherwise null.
function declName(code, eq) {
    if (isComparison(code, eq)) return null;
    const w = prevWord(code, eq);
    if (!w) return null;
    const kw = prevWord(code, w.start);
    return kw && (kw.word === "const" || kw.word === "let" ||
        kw.word === "var") ? w.word : null;
}

// S5, S6, S7, S8: what binds a `function` keyword at fnStart.
function fnBinding(code, fnStart, pk, ownName) {
    let j = skipWsBack(code, fnStart - 1);
    let w = wordBack(code, j);
    if (w && w.word === "async") {
        j = skipWsBack(code, w.start - 1);
        w = wordBack(code, j);
    }
    if (w && (w.word === "export" || w.word === "default")) {
        return ownName ? K("FUNCTION", ownName) : K("UNKNOWN");
    }
    const c = j >= 0 ? code[j] : "";
    if (c === "=" && !isComparison(code, j)) {
        const name = declName(code, j);
        return name ? K("FUNCTION", name) : K("UNKNOWN");
    }
    if (c === ":") {
        if (pk !== "OBJECT") return K("UNKNOWN");
        const p = prevWord(code, j);
        return p ? K("FUNCTION", p.word) : K("UNKNOWN");
    }
    return ownName ? K("FUNCTION", ownName) : K("ANON");
}

// `... ) => {` with j at the last character before "=>".
function arrowKind(code, j, pk) {
    const k = skipWsBack(code, j);
    if (k < 0 || code[k] !== ")") return K("UNKNOWN");
    const o = matchParenBack(code, k);
    if (o < 0) return K("UNKNOWN");
    let m = skipWsBack(code, o - 1);
    let w = wordBack(code, m);
    if (w && w.word === "async") {
        m = skipWsBack(code, w.start - 1);
        w = wordBack(code, m);
    }
    if (w) {
        return ["return", "await", "yield"].includes(w.word)
            ? K("ANON") : K("UNKNOWN");
    }
    const c = m >= 0 ? code[m] : "";
    if (c === "=") {
        if (isComparison(code, m)) return K("ANON");
        const name = declName(code, m);
        return name ? K("FUNCTION", name) : K("UNKNOWN");
    }
    if (c === ":") {
        if (pk !== "OBJECT") return K("UNKNOWN");
        const p = prevWord(code, m);
        return p ? K("FUNCTION", p.word) : K("UNKNOWN");
    }
    if (c === "" || inSet(c, "(,[?")) return K("ANON");
    if ((c === "&" && code[m - 1] === "&") ||
        (c === "|" && code[m - 1] === "|")) return K("ANON");
    return K("UNKNOWN");
}

// `... ( ... ) {` with o at the "(".
function parenKind(code, o, pk) {
    const w = prevWord(code, o);
    if (!w) return K("UNKNOWN");
    if (CONTROL_WORDS.has(w.word)) return K("BLOCK");
    if (w.word === "await") {
        const p = prevWord(code, w.start);
        return p && p.word === "for" ? K("BLOCK") : K("UNKNOWN");
    }
    if (w.word === "function") return fnBinding(code, w.start, pk, null);
    const k = skipWsBack(code, w.start - 1);
    if (k >= 0 && code[k] === "*") return K("UNKNOWN");
    const before = wordBack(code, k);
    if (before && before.word === "function") {
        return fnBinding(code, before.start, pk, w.word);
    }
    if (pk === "CLASS_BODY" || pk === "OBJECT") {
        let m = before;
        let kk = k;
        while (m && (m.word === "async" || m.word === "static")) {
            if (m.word === "static" && pk !== "CLASS_BODY") return K("UNKNOWN");
            kk = skipWsBack(code, m.start - 1);
            m = wordBack(code, kk);
        }
        if (m) return K("UNKNOWN"); // get, set or any other leading word
        const bc = kk >= 0 ? code[kk] : "";
        if (pk === "CLASS_BODY" && inSet(bc, "{};")) return K("FUNCTION", w.word);
        if (pk === "OBJECT" && inSet(bc, "{,")) return K("FUNCTION", w.word);
        return K("UNKNOWN");
    }
    return K("UNKNOWN"); // a method-shaped header in a block context
}

// The kind of the `{` at `at`, given the kind of the enclosing brace.
function braceKind(code, at, pk) {
    const j = skipWsBack(code, at - 1);
    if (j < 0) return K("BLOCK");
    const c = code[j];
    if (c === ">" && code[j - 1] === "=") return arrowKind(code, j - 2, pk);
    if (c === ")") {
        const o = matchParenBack(code, j);
        return o < 0 ? K("UNKNOWN") : parenKind(code, o, pk);
    }
    if (inSet(c, ";{}")) {
        return pk === "OBJECT" || pk === "CLASS_BODY" ? K("UNKNOWN") : K("BLOCK");
    }
    if (c === "=") {
        return isComparison(code, j) ? K("OBJECT") : K("OBJECT", declName(code, j));
    }
    if (inSet(c, "(,[?")) return K("OBJECT");
    if ((c === "&" && code[j - 1] === "&") || (c === "|" && code[j - 1] === "|")) {
        return K("OBJECT");
    }
    if (c === "." && code.slice(j - 2, j + 1) === "...") return K("OBJECT");
    if (c === ":") {
        if (pk === "OBJECT") return K("OBJECT");
        const from = Math.max(code.lastIndexOf(";", j), code.lastIndexOf("{", j),
            code.lastIndexOf("}", j));
        const stmt = code.slice(from + 1, j).trim();
        return /^(case\b[\s\S]*|default)$/.test(stmt) ? K("BLOCK") : K("UNKNOWN");
    }
    const w = wordBack(code, j);
    if (w) {
        if (BLOCK_WORDS.has(w.word)) return K("BLOCK");
        if (OBJECT_WORDS.has(w.word)) return K("OBJECT");
        if (w.word === "default") {
            const p = prevWord(code, w.start);
            return p && p.word === "export" ? K("OBJECT") : K("UNKNOWN");
        }
        const p1 = prevWord(code, w.start);
        if (p1 && p1.word === "class") return K("CLASS_BODY", w.word);
        if (p1 && p1.word === "extends") {
            const p2 = prevWord(code, p1.start);
            const p3 = p2 ? prevWord(code, p2.start) : null;
            if (p2 && p3 && p3.word === "class") return K("CLASS_BODY", p2.word);
        }
    }
    return K("UNKNOWN");
}

const headerText = (code, at) =>
    norm(code.slice(Math.max(0, at - 60), at)).slice(-50);

function scopes(code, lineOf) {
    const braces = [];
    const byOpen = new Map();
    const open = [];
    const parens = [];
    let balance = null;
    for (let i = 0; i < code.length; i += 1) {
        const c = code[i];
        if (c === "(" || c === "[") {
            parens.push({ c, i });
        } else if (c === ")" || c === "]") {
            const top = parens.pop();
            if (!top || (c === ")") !== (top.c === "(")) {
                balance = balance || { at: i, why: `unbalanced ${c}` };
            }
        } else if (c === "{") {
            const parent = open.length ? open[open.length - 1] : null;
            const info = braceKind(code, i, parent ? parent.kind : "MODULE");
            const b = { open: i, close: -1, kind: info.kind, name: info.name,
                parent, line: lineOf(i), header: headerText(code, i), path: null };
            braces.push(b);
            byOpen.set(i, b);
            open.push(b);
        } else if (c === "}") {
            const b = open.pop();
            if (!b) balance = balance || { at: i, why: "unbalanced }" };
            else b.close = i;
        }
    }
    if (open.length) {
        balance = balance || { at: open[open.length - 1].open, why: "unclosed {" };
    }
    if (parens.length) {
        const p = parens[parens.length - 1];
        balance = balance || { at: p.i, why: `unclosed ${p.c}` };
    }
    return { braces, byOpen, balance };
}

// Path of a position: named FUNCTION, CLASS_BODY and OBJECT scopes,
// outermost first. ANON, BLOCK and unnamed OBJECT add nothing.
function attribute(sc, at) {
    let inner = null;
    for (const b of sc.braces) {
        if (b.open < at && at < b.close && (!inner || b.open > inner.open)) {
            inner = b;
        }
    }
    const names = [];
    let unknown = null;
    let fn = null;
    for (let b = inner; b; b = b.parent) {
        if (b.kind === "UNKNOWN" && !unknown) unknown = b;
        if (b.kind === "FUNCTION" && !fn) fn = b;
        if ((b.kind === "FUNCTION" || b.kind === "CLASS_BODY" ||
            b.kind === "OBJECT") && b.name) names.unshift(b.name);
    }
    return { path: names.length ? names.join(">") : "<module>", unknown, fn };
}

// ============================================================
// Q - SQL units and the wallet classifier
// ============================================================

const T = String.raw`(?:ONLY\s+)?(?:"?public"?\s*\.\s*)?"?wallets"?(?![\w$])`;
const RX = {
    tableLock: new RegExp(String.raw`\bLOCK\s+(?:TABLE\s+)?` + T, "i"),
    del: new RegExp(String.raw`\bDELETE\s+FROM\s+` + T, "i"),
    ins: new RegExp(String.raw`\bINSERT\s+INTO\s+` + T, "i"),
    upd: new RegExp(String.raw`\bUPDATE\s+` + T, "i"),
    ref: new RegExp(String.raw`\b(?:FROM|JOIN)\s+` + T, "i"),
    rowLock: /\bFOR\s+(NO\s+KEY\s+UPDATE|UPDATE|KEY\s+SHARE|SHARE)\b/i,
    interpRef: /\b(?:FROM|JOIN)\s+(?:ONLY\s+)?\u0000/i,
    interpWrite: [
        /\bINSERT\s+INTO\s+(?:ONLY\s+)?\u0000/i,
        /\bDELETE\s+FROM\s+(?:ONLY\s+)?\u0000/i,
        /\bLOCK\s+(?:TABLE\s+)?(?:ONLY\s+)?\u0000/i,
        /(?<!\bFOR\s+(?:NO\s+KEY\s+)?)\bUPDATE\s+(?:ONLY\s+)?\u0000/i
    ],
    trailingTarget: /(?:\b(?:FROM|JOIN|INTO|TABLE)|(?<!\bFOR\s+(?:NO\s+KEY\s+)?)\bUPDATE)(?:\s+ONLY)?\s*$/
};
const TRIP_SRC = String.raw`\b(?:FROM|JOIN|UPDATE|INTO|TABLE)\s+(?:ONLY\s+)?(?:"?public"?\.)?"?wallets(?![\w$])`;
const tripCount = (text) => (text.match(new RegExp(TRIP_SRC, "gi")) || []).length;

function sqlUnits(code, literals) {
    const recs = [...literals].sort((a, b) => a.start - b.start);
    const units = [];
    let cur = null;
    for (const r of recs) {
        if (cur && r.start >= cur.end &&
            /^\s*\+\s*$/.test(code.slice(cur.end, r.start))) {
            cur.records.push(r);
            cur.end = r.end;
            cur.text += r.cooked;
            continue;
        }
        const u = { start: r.start, end: r.end, records: [r], text: r.cooked };
        units.push(u);
        // A literal nested in an interpolation is its own unit and
        // never becomes the run that later literals join.
        if (!cur || r.start >= cur.end) cur = u;
    }
    for (const u of units) {
        const b = skipWsBack(code, u.start - 1);
        let a = u.end;
        while (a < code.length && /\s/.test(code[a])) a += 1;
        u.concatBefore = b >= 0 && code[b] === "+";
        u.concatAfter = code[a] === "+";
    }
    return units;
}

function classify(u) {
    const t = u.text;
    const lock = RX.rowLock.exec(t);
    const walletRef = RX.ref.test(t) || RX.upd.test(t) || RX.ins.test(t) ||
        RX.del.test(t) || RX.tableLock.test(t);
    if ((RX.interpRef.test(t) && lock) || RX.interpWrite.some((r) => r.test(t))) {
        return { kind: "UNCLASSIFIABLE", why: "interpolated table target" };
    }
    if ((u.concatBefore || u.concatAfter) &&
        (walletRef || RX.trailingTarget.test(t))) {
        return { kind: "UNCLASSIFIABLE", why: "concatenated with a non-literal" };
    }
    if (RX.tableLock.test(t)) return { kind: "TABLELOCK" };
    if (RX.del.test(t)) return { kind: "DELETE" };
    if (RX.ins.test(t)) return { kind: "INSERT" };
    if (RX.upd.test(t)) return { kind: "WRITE" };
    if (RX.ref.test(t)) {
        if (!lock) return { kind: "READ" };
        return { kind: "LOCK", mode: norm(lock[1]).toUpperCase(),
            nowait: /\bNOWAIT\b/i.test(t), skipLocked: /\bSKIP\s+LOCKED\b/i.test(t) };
    }
    return { kind: null };
}

// ============================================================
// W - tripwire (comment LINES dropped, nothing else understood)
// ============================================================

function tripwire(src) {
    const text = src.split("\n")
        .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
    return tripCount(text);
}

// ============================================================
// R - route registrations
// ============================================================

function splitArgs(code, s, e) {
    const args = [];
    let d = 0;
    let start = s;
    for (let k = s; k < e; k += 1) {
        const c = code[k];
        if (inSet(c, "([{")) d += 1;
        else if (inSet(c, ")]}")) d -= 1;
        else if (c === "," && d === 0) {
            args.push({ s: start, e: k });
            start = k + 1;
        }
    }
    args.push({ s: start, e });
    return args;
}

function trimRange(code, r) {
    let s = r.s;
    let e = r.e;
    while (s < e && /\s/.test(code[s])) s += 1;
    while (e > s && /\s/.test(code[e - 1])) e -= 1;
    return { s, e };
}

function registrations(res) {
    const { code, literals } = res.m;
    const out = [];
    for (const h of code.matchAll(/\brouter\s*\.\s*(post|get|put|patch|delete)\s*\(/g)) {
        const open = h.index + h[0].length - 1;
        const close = matchParenFwd(code, open);
        if (close < 0) continue;
        const args = splitArgs(code, open + 1, close);
        if (args.length < 2) continue;
        const a0 = trimRange(code, args[0]);
        const rec = literals.find((r) => r.start === a0.s && r.end === a0.e);
        const literal = Boolean(rec) && (rec.kind !== "TPL" || !rec.hasInterp);
        const last = args[args.length - 1];
        out.push({ method: h[1], path: literal ? rec.cooked : null,
            pathKind: literal ? "LITERAL" : "NON_LITERAL",
            middleArgs: args.slice(1, -1).map((a) => norm(code.slice(a.s, a.e))),
            handlerStart: last.s, handlerEnd: last.e, line: res.lineOf(h.index) });
    }
    return out;
}

// ============================================================
// analysis of one file
// ============================================================

const AUDITED_CALLS = {
    escrowRefund: /\bEscrowService\s*\.\s*refund\s*\(/g,
    walletCredit: /\bWalletService\s*\.\s*credit\s*\(/g,
    walletDebit: /\bWalletService\s*\.\s*debit\s*\(/g,
    walletLockFunds: /\bWalletService\s*\.\s*lockFunds\s*\(/g,
    injectedCredit: /(^|[^\w$.])wallet\s*\.\s*credit\s*\(/g,
    releaseAmount: /\.\s*releaseAmount\s*\(/g,
    refundTournamentEscrow: /\.\s*refundTournamentEscrow\s*\(/g,
    settlePaidWithdrawal: /\.\s*settlePaidWithdrawal\s*\(/g,
    releaseLockedWithdrawal: /\.\s*releaseLockedWithdrawal\s*\(/g,
    releaseToWinner: /\.\s*releaseToWinner\s*\(/g
};

function locate(res, site) {
    const a = attribute(res.sc, site.at);
    site.path = a.path;
    site.line = res.lineOf(site.at);
    site.fn = a.fn;
    site.unattributable = Boolean(a.unknown);
    if (a.unknown) {
        res.diagnostics.push(`UNATTRIBUTABLE ${res.rel}:${site.line}: enclosing ` +
            `brace at line ${a.unknown.line} is UNKNOWN (${a.unknown.header})`);
    } else if (a.fn && (res.fnPaths.get(a.fn.path) || []).length > 1) {
        res.diagnostics.push(`DUPLICATE_PATH ${res.rel}:${site.line}: ` +
            `${a.fn.path} is declared at lines ` +
            res.fnPaths.get(a.fn.path).map((b) => b.line).join(", "));
    }
    return site;
}

function analyze(rel, src) {
    const lineOf = lineIndex(src);
    const m = mask(src);
    const res = { rel, src, lineOf, m, sc: null, units: [], sites: [],
        helpers: [], calls: {}, diagnostics: [], fnPaths: new Map() };
    if (m.desync) {
        res.diagnostics.push(`DESYNC ${rel}:${lineOf(m.desync.at)}: ${m.desync.why}`);
        return res;
    }
    const sc = scopes(m.code, lineOf);
    res.sc = sc;
    if (sc.balance) {
        res.diagnostics.push(`DESYNC ${rel}:${lineOf(sc.balance.at)}: ${sc.balance.why}`);
        return res;
    }
    for (const b of sc.braces) {
        if (b.kind !== "FUNCTION") continue;
        b.path = attribute(sc, b.open + 1).path;
        if (!res.fnPaths.has(b.path)) res.fnPaths.set(b.path, []);
        res.fnPaths.get(b.path).push(b);
    }
    res.units = sqlUnits(m.code, m.literals);
    for (const u of res.units) {
        u.cls = classify(u);
        if (u.cls.kind) {
            res.sites.push(locate(res, { kind: u.cls.kind, at: u.start, unit: u }));
        }
    }
    for (const h of m.code.matchAll(/(^|[^\w$.])lockWalletsInOrder\s*\(/g)) {
        const at = h.index + h[1].length;
        if (/\bfunction\s+$/.test(m.code.slice(Math.max(0, at - 40), at))) continue;
        res.helpers.push(locate(res, { kind: "HELPER", at }));
    }
    for (const [name, re] of Object.entries(AUDITED_CALLS)) {
        res.calls[name] = [...m.code.matchAll(re)].map((h) =>
            locate(res, { kind: "CALL", at: h.index + (h[1] || "").length }));
    }
    return res;
}

const fnBraces = (res, p) => res.fnPaths.get(p) || [];
const unitsIn = (res, b) => res.units.filter((u) => u.start > b.open && u.start < b.close);
const sitesAt = (res, p, kind) => res.sites.filter((s) => s.path === p && s.kind === kind);

// Every audited call matching `re` in this file must sit in the one
// handler registered under the literal path `want` with devOnly first.
function routeCallCheck(res, re, want) {
    const regs = registrations(res);
    const calls = [...res.m.code.matchAll(re)].map((h) => h.index);
    const problems = [];
    const target = regs.filter((r) => r.pathKind === "LITERAL" && r.path === want);
    if (calls.length !== 1) problems.push(`call count ${calls.length}, expected 1`);
    if (target.length !== 1) {
        problems.push(`${target.length} registrations with literal path ${want}`);
    }
    const reg = target.length === 1 ? target[0] : null;
    if (reg && reg.method !== "post") problems.push(`method is ${reg.method}`);
    if (reg && reg.middleArgs[0] !== "devOnly") {
        problems.push(`middleArgs[0] is ${reg.middleArgs[0]}`);
    }
    for (const at of calls) {
        if (reg && reg.handlerStart <= at && at < reg.handlerEnd) continue;
        const inside = regs.find((r) => r.handlerStart <= at && at < r.handlerEnd);
        problems.push(`call at line ${res.lineOf(at)} is inside ` +
            (inside ? `${inside.path === null ? "<non-literal>" : inside.path} ` +
                `[${inside.middleArgs.join(", ")}]` : "no registration") +
            `, not ${want} [devOnly]`);
    }
    return { ok: problems.length === 0, problems };
}

// ============================================================
// the pinned manifest (P1F-119A/B)
// ============================================================

const LW = { LOCK: 1, WRITE: 1 };
const MANIFEST = {
    "server/wallet/walletLocks.js": { "<module>": { LOCK: 1 } },
    "server/services/TournamentService.js": {
        "TournamentService>register": LW,
        "TournamentService>finalize": { HELPER: 1 },
        "TournamentService>_refundLockedTournamentEscrows": { HELPER: 1 }
    },
    "server/services/MatchSettlementService.js": {
        "MatchSettlementService>settleMatch": { LOCK: 1, WRITE: 2, HELPER: 1 }
    },
    "server/services/MatchVoidService.js": { "MatchVoidService>voidMatch": LW },
    "server/services/MatchmakingService.js": {
        "MatchmakingService>join1v1": { LOCK: 1 },
        "MatchmakingService>cancelWaitingMatch": LW
    },
    "server/services/MatchService.js": { "MatchService>joinPaidMatch": LW },
    "server/wallet/EscrowService.js": {
        "EscrowService>releaseAmount": { LOCK: 2, WRITE: 2 },
        "EscrowService>refundTournamentEscrow": LW,
        // Step414: winner credit + owner locked-parts consume
        // (the owner debit was missing before).
        "EscrowService>releaseToWinner": { LOCK: 2, WRITE: 2 },
        "EscrowService>refund": LW,
        // 10% platform fee on a tournament pot (2026-12): the fee
        // share leaves the payer's locked balance, single-row lock
        // then write, the same shape as releaseToWinner.
        "EscrowService>releaseToPlatform": LW
    },
    "server/services/WalletService.js": {
        "WalletService>createWallet": { INSERT: 1 },
        "WalletService>getWallet": { READ: 1 },
        "WalletService>credit": LW,
        "WalletService>debit": LW,
        "WalletService>lockFunds": LW,
        "WalletService>settlePaidWithdrawal": LW,
        "WalletService>releaseLockedWithdrawal": LW
    },
    "server/payments/WithdrawalService.js": {
        reserveWithdrawal: LW,
        releaseWithdrawal: LW
    },
    "server/payments/DepositIntentService.js": { createIntent: { LOCK: 1 } },
    "server/wallet/LedgerReconciliation.js": { reconcileWallets: { READ: 2 } },
    // Admin panel (2026-12): read-only - totals, the player list's
    // balance columns, one player's wallet. No lock, no write.
    "server/routes/admin.routes.js": { createAdminRouter: { READ: 3 } },
    // Cue shop (2026-12-08): buying a cue skin locks the buyer's own
    // wallet row, then lowers available_balance in the same scope
    // and transaction as the ledger row. Single-row lock then write,
    // the shape of WalletService>debit. Covered by CueShopTest.
    "server/services/CueSkinService.js": { "CueSkinService>purchase": LW },
    // Challenges WS1 (2026-12): entry-fee escrow. getPlayer reads
    // balances for the anti-collusion join check (no lock, read
    // only); lockFee locks the joiner's row then moves the fee to
    // locked_balance; refundEscrow locks then returns it;
    // settleToWinner locks the escrows, then the winner's row,
    // then writes the losers' locked-balance drops (atomic
    // decrement) and the winner's payout. Covered by
    // ChallengeServiceTest (90/90).
    "server/services/ChallengeService.js": {
        "PostgresChallengeStore>getPlayer": { READ: 1 },
        "PostgresChallengeStore>lockFee": LW,
        "PostgresChallengeStore>refundEscrow": LW,
        "PostgresChallengeStore>settleToWinner": { LOCK: 1, WRITE: 2 }
    },
    // Board designs WS4 (2026-12): buying a board design locks the
    // buyer's row, then atomically lowers available_balance with
    // an available_balance >= price guard, same shape as
    // CueSkinService>purchase.
    "server/services/BoardDesignService.js": { "BoardDesignService>purchase": LW },
    // Void private figures Step349 (2026-12-23): readVoidDetail is
    // one read-only SELECT joining the REFUNDED escrow, the
    // MATCH_REFUND ledger row and the player's own wallet balance
    // to prove the entry came back. No lock, no write; the refund
    // itself already committed in MatchVoidService. Covered by
    // VoidDetailTest (22/22). Re-baselined 23 Dec 2026 after
    // run140 B1/B2/B5/B8 (READ 7->8, sites 59->60, files 15->16).
    "server/net/voidDetail.js": { readVoidDetail: { READ: 1 } },
    // Step411/414 bonus balance: balances read; grant/revoke/
    // expire each lock the wallet row then write bonus_balance
    // in the same transaction as the grant + ledger rows.
    // Step410: debitBonus (admin bonus adjustment) same shape.
    "server/services/BonusWalletService.js": {
        "BonusWalletService>balances": { READ: 1 },
        "BonusWalletService>grantBonus": LW,
        "BonusWalletService>revokeBonus": LW,
        "BonusWalletService>debitBonus": LW,
        "BonusWalletService>expireBonuses": LW
    },
    // Disclosed House Computer fallback (paid 1v1 offer + knockout
    // fill, 2026-12-31): the two bot-picking helpers READ the bot's
    // wallet balance to refuse a seat the house cannot cover. No
    // lock, no write; the actual escrow/debit still goes through
    // MatchService.joinPaidMatch / TournamentService.register.
    // Re-baselined: files 17->18, READ 9->11, sites 71->73.
    "server/bots/houseBots.js": {
        "pickAvailableHouseBotForStake": { READ: 1 },
        "pickHouseBotsForStakes": { READ: 1 }
    }
};

const TRIP_PINS = {
    "server/wallet/walletLocks.js": 1,
    "server/services/TournamentService.js": 2,
    "server/services/MatchSettlementService.js": 3,
    "server/services/MatchVoidService.js": 2,
    "server/services/MatchmakingService.js": 3,
    "server/services/MatchService.js": 2,
    "server/wallet/EscrowService.js": 14,
    "server/services/WalletService.js": 12,
    "server/payments/WithdrawalService.js": 4,
    "server/payments/DepositIntentService.js": 1,
    "server/wallet/LedgerReconciliation.js": 2,
    "server/routes/admin.routes.js": 3,
    "server/services/CueSkinService.js": 2,
    "server/services/ChallengeService.js": 8,
    "server/services/BoardDesignService.js": 2,
    "server/net/voidDetail.js": 1,
    "server/services/BonusWalletService.js": 9,
    "server/bots/houseBots.js": 2
};

const SINGLE = [
    ["server/services/TournamentService.js", "TournamentService>register"],
    ["server/services/MatchmakingService.js", "MatchmakingService>join1v1"],
    ["server/services/MatchService.js", "MatchService>joinPaidMatch"],
    ["server/services/WalletService.js", "WalletService>credit"],
    ["server/services/WalletService.js", "WalletService>debit"],
    ["server/services/WalletService.js", "WalletService>lockFunds"],
    ["server/services/WalletService.js", "WalletService>settlePaidWithdrawal"],
    ["server/services/WalletService.js", "WalletService>releaseLockedWithdrawal"],
    ["server/payments/WithdrawalService.js", "reserveWithdrawal"],
    ["server/payments/WithdrawalService.js", "releaseWithdrawal"],
    ["server/payments/DepositIntentService.js", "createIntent"],
    ["server/services/CueSkinService.js", "CueSkinService>purchase"]
];
const SERIALISE_ONLY = [
    ["server/services/MatchmakingService.js", "MatchmakingService>join1v1"],
    ["server/payments/DepositIntentService.js", "createIntent"]
];

function manifestDiff(rel, res, expected) {
    const inv = {};
    const all = [...res.sites, ...res.helpers];
    for (const s of all) {
        inv[s.path] = inv[s.path] || {};
        inv[s.path][s.kind] = (inv[s.path][s.kind] || 0) + 1;
    }
    const want = expected || {};
    const problems = [];
    for (const p of [...new Set([...Object.keys(inv), ...Object.keys(want)])].sort()) {
        const a = inv[p] || {};
        const e = want[p] || {};
        for (const k of [...new Set([...Object.keys(a), ...Object.keys(e)])].sort()) {
            if ((a[k] || 0) === (e[k] || 0)) continue;
            const lines = all.filter((s) => s.path === p && s.kind === k).map((s) => s.line);
            problems.push(`UNCLASSIFIED wallet SQL: ${rel} · ${p} · ${k} expected ` +
                `${e[k] || 0}, found ${a[k] || 0}` +
                (lines.length ? ` (line ${lines.join(", ")})` : ""));
        }
    }
    return problems;
}

// ============================================================
// planted controls
// ============================================================

const sq = (sql) => "q(" + BT + sql + BT + ");";
const LOCK_SQL = "SELECT a FROM wallets WHERE user_id = $1 FOR UPDATE";
const WRITE_SQL = "UPDATE wallets SET a = 1 WHERE user_id = $1";
const READ_SQL = "SELECT * FROM wallets";
const siteList = (res) => res.sites.map((s) => `${s.kind}@${s.path}`);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

section("M. masker controls");
{
    const m1 = analyze("ctl/M1.js", "// FROM wallets FOR UPDATE {\n" +
        "/* UPDATE wallets { */\n/** @param {object} x */\nconst a = 1;\n");
    check("M1 comment text and braces in comments are blanked and make no literal",
        m1.m.literals.length === 0 && !m1.m.code.includes("{") &&
        m1.sc.braces.length === 0 && m1.sites.length === 0 &&
        m1.diagnostics.length === 0, JSON.stringify(m1.diagnostics));

    const m2 = analyze("ctl/M2.js",
        "const a = \"it\\\"s\";\nconst b = 'a\\'b';\n");
    check("M2 strings with escaped quotes are one record each, correctly cooked",
        m2.m.literals.length === 2 && m2.m.literals[0].cooked === "it\"s" &&
        m2.m.literals[1].cooked === "a'b" && m2.diagnostics.length === 0,
        JSON.stringify(m2.m.literals.map((r) => r.cooked)));

    const m3 = analyze("ctl/M3.js", "const q = " + BT + "A ${ f(\"x\") } B ${ " +
        BT + "in${y}ner" + BT + " } C" + BT + ";\n");
    const lits = [...m3.m.literals].sort((a, b) => a.start - b.start);
    const outer = lits[0];
    check("M3 a template with interpolations is one record; strings and " +
        "templates inside interpolations are separate records; the " +
        "interpolation code stays in the code channel",
        m3.diagnostics.length === 0 && lits.length === 3 &&
        outer.kind === "TPL" && outer.hasInterp === true &&
        outer.cooked === "A \u0000 B \u0000 C" &&
        lits.some((r) => r.kind === "DQ" && r.cooked === "x") &&
        lits.some((r) => r.kind === "TPL" && r.cooked === "in\u0000ner") &&
        m3.m.code.slice(outer.start, outer.end).includes("f(") &&
        !m3.m.code.includes("${"),
        JSON.stringify(lits.map((r) => [r.kind, r.cooked])));

    const m4src = "const r1 = /FROM wallets/.test(x);\n" +
        "const r2 = /[\"'" + BT + "]/g;\n" +
        "function g() { return /a\\/b/; }\n" +
        "const d = a / b / c;\n";
    const m4 = analyze("ctl/M4.js", m4src);
    check("M4 regex literals (including quote classes and an escaped " +
        "slash) are blanked without desync; division stays code",
        m4.diagnostics.length === 0 && m4.m.literals.length === 0 &&
        m4.sites.length === 0 && m4.m.code.includes("a / b / c") &&
        !m4.m.code.includes("wallets"), JSON.stringify(m4.diagnostics));

    const m5 = analyze("ctl/M5.js", "const u1 = \"SELECT a \" +\n" +
        "    \"FROM wallets \" +\n    \"WHERE user_id = $1 FOR UPDATE\";\n" +
        "const u2 = \"SELECT a FROM wallets WHERE user_id = \" + id + " +
        "\" FOR UPDATE\";\n");
    check("M5 a three-piece literal concatenation is one LOCK unit; " +
        "wallet SQL concatenated with a non-literal is UNCLASSIFIABLE",
        same(m5.sites.map((s) => s.kind), ["LOCK", "UNCLASSIFIABLE"]) &&
        m5.sites[0].unit.records.length === 3, JSON.stringify(siteList(m5)));

    const bad = [
        ["const s = \"abc;\n", 1, "unterminated string"],
        ["const t = " + BT + "abc\n", 1, "unterminated template"],
        ["\nconst r = /abc\n", 2, "unterminated regex"],
        ["/* never closed\n", 1, "unterminated block comment"],
        ["function f() {\n", 1, "unclosed {"]
    ];
    const got = bad.map(([src, line, why]) => {
        const d = analyze("ctl/M6.js", src).diagnostics[0] || "";
        return d.startsWith(`DESYNC ctl/M6.js:${line}:`) && d.includes(why);
    });
    check("M6 an unterminated string, template, regex or block comment, and " +
        "an unclosed brace, each fail closed as DESYNC with the right line",
        got.every(Boolean), JSON.stringify(got));
}

section("P/N. scope recognizer controls");
{
    const p1 = analyze("ctl/P1.js", "class Svc {\n  static async finalize(id, {\n" +
        "    db = pool\n  } = {}) {\n    " + sq(LOCK_SQL) + "\n  }\n" +
        "  async plain() {\n    " + sq(WRITE_SQL) + "\n  }\n}\n");
    check("P1 class methods (static async with multi-line default " +
        "parameters, and plain async) give Svc>finalize and Svc>plain",
        same(siteList(p1), ["LOCK@Svc>finalize", "WRITE@Svc>plain"]) &&
        p1.diagnostics.length === 0, JSON.stringify([siteList(p1), p1.diagnostics]));

    const p2 = analyze("ctl/P2.js", "const api = {\n  async run(x) {\n    " +
        sq(WRITE_SQL) + "\n  },\n  other: async () => {\n    " + sq(READ_SQL) +
        "\n  },\n  fn: function () {\n    " + sq(LOCK_SQL) + "\n  }\n};\n");
    check("P2 object-literal method, property arrow and property function " +
        "give api>run, api>other and api>fn",
        same(siteList(p2), ["WRITE@api>run", "READ@api>other", "LOCK@api>fn"]) &&
        p2.diagnostics.length === 0, JSON.stringify([siteList(p2), p2.diagnostics]));

    const p3 = analyze("ctl/P3.js", "function f() {\n  if (a) {\n" +
        "    for (const x of y) {\n      try {\n        " + sq(LOCK_SQL) +
        "\n      } catch (e) {\n      } finally {\n      }\n    }\n" +
        "  } else {\n    switch (k) {\n      case 1: {\n        " + sq(WRITE_SQL) +
        "\n      }\n    }\n  }\n}\n");
    check("P3 if/for/try/catch/finally/else/switch/case blocks add nothing: " +
        "both sites are at f",
        same(siteList(p3), ["LOCK@f", "WRITE@f"]) && p3.diagnostics.length === 0,
        JSON.stringify([siteList(p3), p3.diagnostics]));

    const p4 = analyze("ctl/P4.js", "class Svc {\n  static async m() {\n" +
        "    rows.forEach(async (r) => {\n      function inner() {\n        " +
        sq(WRITE_SQL) + "\n      }\n      const inner2 = async () => {\n        " +
        sq(LOCK_SQL) + "\n      };\n      " + sq(READ_SQL) + "\n    });\n  }\n}\n");
    check("P4 named functions nested in an anonymous callback keep their " +
        "names (Svc>m>inner, Svc>m>inner2); the callback itself is elided",
        same(siteList(p4), ["WRITE@Svc>m>inner", "LOCK@Svc>m>inner2", "READ@Svc>m"]) &&
        p4.diagnostics.length === 0, JSON.stringify([siteList(p4), p4.diagnostics]));

    const p5 = analyze("ctl/P5.js", "export const SQL = \"" + LOCK_SQL + "\";\n" +
        "export async function reconcileWallets({\n  a = 1\n} = {}) {\n  " +
        sq(READ_SQL) + "\n}\n");
    check("P5 a module constant is <module>; an exported async function " +
        "with destructured defaults is reconcileWallets",
        same(siteList(p5), ["LOCK@<module>", "READ@reconcileWallets"]) &&
        p5.diagnostics.length === 0, JSON.stringify([siteList(p5), p5.diagnostics]));

    const p6 = analyze("ctl/P6.js", "router.post(\"/x\", devOnly, async (req, res) => {\n" +
        "  await EscrowService.refund(a);\n});\n");
    const reg6 = registrations(p6);
    const call6 = p6.calls.escrowRefund;
    check("P6 an anonymous route handler is elided (<module>) and R reads " +
        "the literal path, the middleware and the handler range",
        call6.length === 1 && call6[0].path === "<module>" && reg6.length === 1 &&
        reg6[0].path === "/x" && reg6[0].pathKind === "LITERAL" &&
        same(reg6[0].middleArgs, ["devOnly"]) &&
        reg6[0].handlerStart <= call6[0].at && call6[0].at < reg6[0].handlerEnd &&
        p6.diagnostics.length === 0, JSON.stringify(reg6));

    const n1 = analyze("ctl/N1.js", "function f() { outer: { " + sq(LOCK_SQL) + " } }\n");
    check("N1 a site under a label is UNATTRIBUTABLE, naming line 1 and outer:",
        n1.diagnostics.length === 1 && n1.diagnostics[0].includes("UNATTRIBUTABLE") &&
        n1.diagnostics[0].includes("line 1") && n1.diagnostics[0].includes("outer:"),
        JSON.stringify(n1.diagnostics));

    const n2 = analyze("ctl/N2.js", "function f() { weird(x) { " + sq(WRITE_SQL) + " } }\n");
    check("N2 a method-shaped header inside a function body is UNKNOWN, " +
        "never attributed to weird",
        n2.diagnostics.length === 1 && n2.diagnostics[0].includes("UNATTRIBUTABLE") &&
        n2.sites.length === 1 && n2.sites[0].path !== "f>weird" &&
        n2.sites[0].unattributable === true, JSON.stringify(n2.diagnostics));

    const n3 = analyze("ctl/N3.js", "class X { get w() { " + sq(LOCK_SQL) + " } }\n");
    check("N3 removed grammar (a getter) fails closed as UNATTRIBUTABLE",
        n3.diagnostics.length === 1 && n3.diagnostics[0].includes("UNATTRIBUTABLE"),
        JSON.stringify(n3.diagnostics));

    const n4 = analyze("ctl/N4.js", "class Svc { static async m() { " +
        "a.forEach(async () => { function inner() { " + sq(WRITE_SQL) + " } });\n" +
        "b.forEach(async () => { function inner() { " + sq(WRITE_SQL) + " } }); } }\n");
    check("N4 two inner functions with the same elided path are " +
        "DUPLICATE_PATH, reporting both lines",
        n4.diagnostics.length === 2 && n4.diagnostics.every((d) =>
            d.includes("DUPLICATE_PATH") && d.includes("Svc>m>inner") &&
            d.includes("lines 1, 2")), JSON.stringify(n4.diagnostics));

    const n5 = analyze("ctl/N5.js", "class X { get w() { return 1; } }\n" +
        "function f() { " + sq(LOCK_SQL) + " }\n");
    check("N5 an UNKNOWN brace away from every site produces no diagnostic",
        n5.diagnostics.length === 0 && same(siteList(n5), ["LOCK@f"]),
        JSON.stringify([siteList(n5), n5.diagnostics]));
}

section("Q. SQL classifier controls");
{
    const cases = [
        ["SELECT a FROM wallets AS w WHERE w.user_id = $1 FOR UPDATE", "LOCK", "UPDATE"],
        ["SELECT a FROM public.wallets WHERE user_id = $1 FOR UPDATE", "LOCK", "UPDATE"],
        ["SELECT a FROM \"wallets\" WHERE user_id = $1 FOR UPDATE", "LOCK", "UPDATE"],
        ["SELECT e.id FROM escrows e JOIN wallets w ON w.user_id = e.user_id " +
            "FOR UPDATE OF e", "LOCK", "UPDATE"],
        ["SELECT a FROM ONLY wallets WHERE user_id = $1 FOR NO KEY UPDATE",
            "LOCK", "NO KEY UPDATE"],
        ["SELECT a FROM wallets WHERE user_id = $1 FOR SHARE", "LOCK", "SHARE"],
        ["SELECT a FROM wallets WHERE user_id = $1 FOR KEY SHARE NOWAIT",
            "LOCK", "KEY SHARE", "nowait"],
        ["SELECT a FROM wallets WHERE user_id = $1 FOR UPDATE SKIP LOCKED",
            "LOCK", "UPDATE", "skipLocked"],
        ["UPDATE wallets SET a = 1 WHERE user_id = $1", "WRITE"],
        ["UPDATE ONLY wallets SET a = 1", "WRITE"],
        ["WITH x AS (UPDATE wallets SET a = 1 RETURNING user_id) SELECT 1", "WRITE"],
        ["INSERT INTO wallets (user_id) VALUES ($1)", "INSERT"],
        ["DELETE FROM wallets WHERE user_id = $1", "DELETE"],
        ["LOCK TABLE wallets IN EXCLUSIVE MODE", "TABLELOCK"],
        ["SELECT * FROM wallets WHERE user_id = $1", "READ"],
        ["SELECT * FROM wallet_transactions WHERE user_id = $1 FOR UPDATE", null],
        ["SELECT a FROM \u0000 WHERE id = $1 FOR UPDATE", "UNCLASSIFIABLE"],
        ["UPDATE \u0000 SET a = 1", "UNCLASSIFIABLE"]
    ];
    const wrong = cases.filter(([text, kind, mode, flag]) => {
        const c = classify({ text, concatBefore: false, concatAfter: false });
        if (c.kind !== kind) return true;
        if (kind === "LOCK" && c.mode !== mode) return true;
        if (kind === "LOCK" && (flag === "nowait") !== c.nowait) return true;
        if (kind === "LOCK" && (flag === "skipLocked") !== c.skipLocked) return true;
        return false;
    });
    check("Q1 every SQL variant is classified with the right kind, lock " +
        "mode and NOWAIT/SKIP LOCKED flags",
        wrong.length === 0, JSON.stringify(wrong));
}

const RE_REFUND = AUDITED_CALLS.escrowRefund;
const replaceOnce = (src, a, b) => {
    const i = src.indexOf(a);
    if (i < 0 || src.indexOf(a, i + 1) >= 0) return null;
    return src.slice(0, i) + b + src.slice(i + a.length);
};

section("E4/E5. route association controls (synthetic)");
{
    const call = "  await EscrowService.refund(e, r, { actorUserId: req.userId });\n";
    const reg = (p, mw) => "router.post(" + p + ", " + mw + "async (req, res) => {\n";
    const BASE = reg("\"/test-refund\"", "devOnly, authenticate, ") + call + "});\n";
    const rc = (src) => routeCallCheck(analyze("ctl/E4.js", src), RE_REFUND, "/test-refund");

    const pos = rc(BASE);
    check("E4-P the call inside the devOnly /test-refund handler passes",
        pos.ok, JSON.stringify(pos.problems));

    const n1 = rc(reg("\"/test-refund\"", "devOnly, authenticate, ") +
        "  res.json({});\n});\n" + reg("\"/refund\"", "authenticate, ") + call + "});\n");
    check("E4-N1 the call moved into another route fails, naming /refund [authenticate]",
        !n1.ok && n1.problems.some((p) => p.includes("inside /refund [authenticate]")),
        JSON.stringify(n1.problems));

    const n2 = rc(reg("\"/test-refund\"", "devOnly, authenticate, ") +
        "  res.json({});\n});\nasync function helper() {\n" + call + "}\n");
    check("E4-N2 the call moved into a module-level helper fails: no registration",
        !n2.ok && n2.problems.some((p) => p.includes("inside no registration")),
        JSON.stringify(n2.problems));

    const n3 = rc(BASE.replace("\"/test-refund\"", "\"/test-refund-x\""));
    check("E4-N3 a renamed route path fails: no /test-refund registration",
        !n3.ok && n3.problems.some((p) => p.startsWith("0 registrations")),
        JSON.stringify(n3.problems));

    const n4 = rc(BASE.replace("devOnly, ", ""));
    check("E4-N4 devOnly removed from the registration fails",
        !n4.ok && n4.problems.some((p) => p.includes("middleArgs[0] is authenticate")),
        JSON.stringify(n4.problems));

    const n5src = BASE.replace("\"/test-refund\"", BT + "/${p}" + BT);
    const n5regs = registrations(analyze("ctl/E4.js", n5src));
    const n5 = rc(n5src);
    check("E4-N5 an interpolated route path is NON_LITERAL and fails",
        !n5.ok && n5regs.length === 1 && n5regs[0].pathKind === "NON_LITERAL",
        JSON.stringify(n5.problems));

    const n6 = rc(BASE.replace(call, call + call));
    check("E4-N6 a duplicated call fails on its count",
        !n6.ok && n6.problems.some((p) => p.startsWith("call count 2")),
        JSON.stringify(n6.problems));
}

// ============================================================
// real files
// ============================================================

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

function walk(dirRel, skip) {
    const abs = path.join(ROOT, dirRel);
    if (!fs.existsSync(abs)) return [];
    const out = [];
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
        const rel = `${dirRel}/${e.name}`;
        if (e.isDirectory()) {
            if (!skip.has(e.name)) out.push(...walk(rel, skip));
        } else if (/\.(m|c)?js$/.test(e.name)) {
            out.push(rel);
        }
    }
    return out.sort();
}

try {

    const SERVER_FILES = walk("server", new Set(["tests", "node_modules"]));
    const A = new Map(SERVER_FILES.map((rel) => [rel, analyze(rel, read(rel))]));
    const get = (rel) => A.get(rel);
    const fnOf = (rel, p) => {
        const list = fnBraces(get(rel), p);
        return list.length === 1 ? list[0] : null;
    };
    const allSites = [...A.values()].flatMap((r) => r.sites.map((s) => ({ rel: r.rel, ...s })));
    const allHelpers = [...A.values()].flatMap((r) => r.helpers.map((s) => ({ rel: r.rel, ...s })));
    const callsOf = (name) => [...A.values()].flatMap((r) =>
        r.calls[name] ? r.calls[name].map((c) => ({ rel: r.rel, ...c })) : []);

    section("Real-file planted controls");
    {
        const WS = "server/services/WalletService.js";
        const planted = replaceOnce(read(WS), "    static async getWallet(userId) {",
            "    static async sneaky(userId) {\n        await pool.query(" + BT +
            "SELECT * FROM wallets WHERE user_id = $1 FOR UPDATE" + BT +
            ", [userId]);\n    }\n\n    static async getWallet(userId) {");
        const diff = planted ? manifestDiff(WS, analyze(WS, planted), MANIFEST[WS]) : null;
        check("T10 a locking method planted in WalletService.js fails the " +
            "manifest with its path, kind and line",
            Array.isArray(diff) && diff.length === 1 &&
            /WalletService>sneaky · LOCK expected 0, found 1 \(line \d+\)/.test(diff[0]),
            planted ? JSON.stringify(diff) : "planted control could not be built");

        const RT = "server/routes/wallet.routes.js";
        const moved = replaceOnce(read(RT), "await EscrowService.refund(",
            "await Promise.resolve(");
        const r1 = moved === null ? null : routeCallCheck(analyze(RT, moved +
            "\nrouter.post(\"/moved\", authenticate, async (req, res) => {\n" +
            "    const EscrowService = req.app.locals.escrow;\n" +
            "    await EscrowService.refund(req.body.escrowId, null, " +
            "{ actorUserId: req.userId });\n});\n"), RE_REFUND, "/test-refund");
        check("E4-R1 EscrowService.refund() moved out of the permitted route " +
            "into /moved fails E4",
            r1 !== null && !r1.ok &&
            r1.problems.some((p) => p.includes("inside /moved [authenticate]")),
            r1 ? JSON.stringify(r1.problems) : "planted control could not be built");

        const noDev = replaceOnce(read(RT), "router.post(\"/test-refund\", devOnly, authenticate,",
            "router.post(\"/test-refund\", authenticate,");
        const r2 = noDev === null ? null : routeCallCheck(analyze(RT, noDev), RE_REFUND, "/test-refund");
        check("E4-R2 devOnly removed from /test-refund fails E4",
            r2 !== null && !r2.ok &&
            r2.problems.some((p) => p.includes("middleArgs[0] is authenticate")),
            r2 ? JSON.stringify(r2.problems) : "planted control could not be built");

        const noDevCredit = replaceOnce(read(RT),
            "router.post(\"/:userId/test-credit\", devOnly, authenticate,",
            "router.post(\"/:userId/test-credit\", authenticate,");
        const r3 = noDevCredit === null ? null : routeCallCheck(analyze(RT, noDevCredit),
            AUDITED_CALLS.walletCredit, "/:userId/test-credit");
        check("E5-R1 devOnly removed from /:userId/test-credit fails E5",
            r3 !== null && !r3.ok &&
            r3.problems.some((p) => p.includes("middleArgs[0] is authenticate")),
            r3 ? JSON.stringify(r3.problems) : "planted control could not be built");

        const PC = "server/payments/PaymentCreditProcessor.js";
        const movedCredit = replaceOnce(read(PC), "await wallet.credit(",
            "await Promise.resolve(");
        const pc = movedCredit === null ? null : analyze(PC, movedCredit +
            "\nexport async function sneak(wallet) {\n    await wallet.credit(1, 2);\n}\n");
        const pcPaths = pc ? pc.calls.injectedCredit.map((c) => c.path) : null;
        check("E5-R2 wallet.credit() moved out of creditPaymentEvent fails E5 with path sneak",
            pc !== null && same(pcPaths, ["sneak"]) &&
            !pcPaths.every((p) => p === "creditPaymentEvent"),
            pc ? JSON.stringify(pcPaths) : "planted control could not be built");
    }

    section("B. inventory");
    {
        const diags = [...A.values()].flatMap((r) => r.diagnostics);
        check(`B0 every one of the ${SERVER_FILES.length} server files masks ` +
            "without desync and every site, helper call and audited call is " +
            "attributable to a unique scope", SERVER_FILES.length > 0 && diags.length === 0,
            diags.slice(0, 10).join(" | "));

        const withSql = [...A.values()].filter((r) => r.sites.length > 0)
            .map((r) => r.rel).sort();
        check("B1 exactly the 18 manifest files contain wallet SQL",
            same(withSql, Object.keys(MANIFEST).sort()), JSON.stringify(withSql));

        const problems = SERVER_FILES.flatMap((rel) =>
            manifestDiff(rel, get(rel), MANIFEST[rel]));
        check("B2 every file, scope path and kind (LOCK, WRITE, INSERT, READ, " +
            "HELPER) matches the manifest exactly",
            problems.length === 0, problems.join(" | "));

        const anchors = Object.entries(MANIFEST).flatMap(([rel, paths]) =>
            Object.keys(paths).filter((p) => p !== "<module>")
                .filter((p) => !get(rel) || fnBraces(get(rel), p).length !== 1)
                .map((p) => `${rel} · ${p} resolves ${get(rel) ? fnBraces(get(rel), p).length : 0} times`));
        check("B3 every manifest path resolves to exactly one function scope",
            anchors.length === 0, anchors.join(" | "));

        const forbidden = allSites.filter((s) =>
            ["DELETE", "TABLELOCK", "UNCLASSIFIABLE"].includes(s.kind) ||
            (s.kind === "LOCK" && (s.unit.cls.mode !== "UPDATE" ||
                s.unit.cls.nowait || s.unit.cls.skipLocked)));
        check("B4 no DELETE, LOCK TABLE, UNCLASSIFIABLE, SHARE mode, NOWAIT or " +
            "SKIP LOCKED on wallets anywhere in server/",
            forbidden.length === 0,
            JSON.stringify(forbidden.map((s) => `${s.rel}:${s.line} ${s.kind}`)));

        const trip = SERVER_FILES.map((rel) => {
            const r = get(rel);
            const units = r.units.reduce((n, u) => n + tripCount(u.text), 0);
            return { rel, wire: tripwire(r.src), units, pin: TRIP_PINS[rel] || 0 };
        }).filter((t) => t.wire !== t.units || t.wire !== t.pin);
        const total = SERVER_FILES.reduce((n, rel) => n + tripwire(get(rel).src), 0);
        check("B5 per file, the tripwire count equals the classifier's literal " +
            "count and the pinned number (73 in total)",
            trip.length === 0 && total === 73, JSON.stringify({ total, trip }));

        const unlocked = allSites.filter((s) => s.kind === "WRITE").filter((w) =>
            !allSites.some((l) => l.rel === w.rel && l.path === w.path &&
                l.kind === "LOCK" && l.at < w.at) &&
            !allHelpers.some((h) => h.rel === w.rel && h.path === w.path && h.at < w.at));
        check("B6 every WRITE follows a wallet LOCK or helper call in the same scope",
            unlocked.length === 0,
            JSON.stringify(unlocked.map((s) => `${s.rel}:${s.line}`)));

        const SETTLE = "MatchSettlementService>settleMatch";
        const badPredicate = allSites.filter((s) => s.kind === "LOCK").filter((s) => {
            const t = norm(s.unit.text);
            if (s.path === SETTLE) {
                return !/user_id = ANY\(\$1::uuid\[\]\)/.test(t) ||
                    !/ORDER BY user_id ASC/.test(t) ||
                    !allHelpers.some((h) => h.rel === s.rel && h.path === SETTLE && h.at < s.at);
            }
            return !/\bWHERE user_id = \$1\b/.test(t) || /=\s*ANY\s*\(|\bIN\s*\(/i.test(t);
        });
        check("B7 every LOCK is single-row user_id = $1, except the settleMatch " +
            "= ANY re-read, which follows the helper call",
            badPredicate.length === 0,
            JSON.stringify(badPredicate.map((s) => `${s.rel}:${s.line}`)));

        const count = (k) => allSites.filter((s) => s.kind === k).length;
        const totals = { LOCK: count("LOCK"), WRITE: count("WRITE"),
            INSERT: count("INSERT"), READ: count("READ"), HELPER: allHelpers.length };
        check("B8 totals: 31 LOCK, 30 WRITE, 1 INSERT, 11 READ (73 SQL sites) " +
            "and 3 HELPER calls counted separately",
            same(totals, { LOCK: 31, WRITE: 30, INSERT: 1, READ: 11, HELPER: 3 }) &&
            allSites.length === 73, JSON.stringify(totals));
    }

    section("C. the helper and its integration points");
    {
        const WL = "server/wallet/walletLocks.js";
        const TS = "server/services/TournamentService.js";
        const MSS = "server/services/MatchSettlementService.js";
        const wl = get(WL);

        check("C1 walletLocks.js imports nothing (no import, import() or require())",
            Boolean(wl) && !/\bimport\b/.test(wl.m.code) && !/\brequire\s*\(/.test(wl.m.code));

        const helperSql = wl ? wl.sites.filter((s) => s.path === "<module>" && s.kind === "LOCK") : [];
        check("C2 WALLET_LOCK_SQL is exactly the one-row lock statement",
            helperSql.length === 1 && norm(helperSql[0].unit.text) ===
                "SELECT user_id, available_balance, locked_balance FROM wallets " +
                "WHERE user_id = $1 FOR UPDATE",
            helperSql.length ? norm(helperSql[0].unit.text) : "missing");

        const lw = wl ? fnBraces(wl, "lockWalletsInOrder") : [];
        const body = lw.length === 1 ? wl.m.code.slice(lw[0].open, lw[0].close) : "";
        const loopAt = body.search(/for\s*\(\s*const\s+userId\s+of\s+order\s*\)/);
        const txLits = lw.length === 1 ? unitsIn(wl, lw[0]).filter((u) =>
            /^\s*(BEGIN|COMMIT|ROLLBACK)\b/i.test(u.text)) : [];
        check("C3 lockWalletsInOrder validates first, then awaits one " +
            "client.query(WALLET_LOCK_SQL, [userId]) per wallet; no Promise.all, " +
            "try, connect, release or transaction statement",
            body.length > 0 && body.indexOf("walletLockOrder(userIds)") >= 0 &&
            loopAt > body.indexOf("walletLockOrder(userIds)") &&
            /await\s+client\.query\(\s*WALLET_LOCK_SQL\s*,\s*\[\s*userId\s*\]\s*\)/.test(body) &&
            !/Promise\s*\.\s*all|\btry\b|\.\s*connect\s*\(|\.\s*release\s*\(/.test(body) &&
            txLits.length === 0);

        const EXACT_IMPORT = "import { lockWalletsInOrder } fr" + "om " + Q +
            ".." + "/wallet/walletLocks.js" + Q + ";";
        const importers = [...A.values()].filter((r) =>
            r.m.literals.some((l) => /(^|\/)walletLocks(\.js)?$/.test(l.cooked)));
        const importOk = importers.every((r) => {
            const at = r.src.indexOf(EXACT_IMPORT);
            const lits = r.m.literals.filter((l) => /(^|\/)walletLocks(\.js)?$/.test(l.cooked));
            return at >= 0 && r.src.indexOf(EXACT_IMPORT, at + 1) < 0 &&
                lits.length === 1 && lits[0].start === at + EXACT_IMPORT.indexOf(Q);
        });
        check("C4 only TournamentService and MatchSettlementService import " +
            "walletLocks.js, each with exactly the plain named import",
            same(importers.map((r) => r.rel).sort(), [MSS, TS].sort()) && importOk,
            JSON.stringify(importers.map((r) => r.rel)));

        const leaks = [...A.values()].filter((r) => r.rel !== WL &&
            /\bWALLET_LOCK_SQL\b|\bwalletLockOrder\b/.test(r.m.code)).map((r) => r.rel);
        check("C5 WALLET_LOCK_SQL and walletLockOrder are used nowhere else in server/",
            leaks.length === 0, JSON.stringify(leaks));

        const helperOf = (rel, p) => allHelpers.filter((h) => h.rel === rel && h.path === p);
        const ts = get(TS);
        const fin = fnOf(TS, "TournamentService>finalize");
        let c6 = false;
        if (fin) {
            const code = ts.m.code;
            const h = helperOf(TS, "TournamentService>finalize");
            const conserve = code.indexOf("!isConserved(distribution)", fin.open);
            const hAt = h.length === 1 ? h[0].at : -1;
            const missing = hAt < 0 ? -1 : code.indexOf("walletSet.missing.length > 0", hAt);
            const relRe = /EscrowService\s*\.\s*releaseAmount\s*\(/g;
            relRe.lastIndex = fin.open;
            const rel = relRe.exec(code);
            const releaseAt = rel ? rel.index : -1;
            const argsOk = hAt >= 0 && /^lockWalletsInOrder\s*\(\s*client\s*,\s*\[\s*\.\.\.prizeRecipients\s*,\s*\.\.\.escrows\.map\(\s*\(\s*escrow\s*\)\s*=>\s*escrow\.user_id\s*\)\s*\]\s*\)/
                .test(code.slice(hAt));
            const earlyWrite = unitsIn(ts, fin).some((u) => u.start < missing &&
                /\b(UPDATE\s+[\w."]+\s+SET|INSERT\s+INTO|DELETE\s+FROM)\b/i.test(u.text));
            c6 = argsOk && conserve > fin.open && conserve < hAt && hAt < missing &&
                missing < releaseAt && releaseAt < fin.close && !earlyWrite;
        }
        check("C6 finalize: conservation check, then the helper over every " +
            "positive-payout recipient and escrow owner, then the missing " +
            "check, then the first releaseAmount; no write before the check", c6);

        const ref = fnOf(TS, "TournamentService>_refundLockedTournamentEscrows");
        let c7 = false;
        if (ref) {
            const code = ts.m.code;
            const esc = unitsIn(ts, ref).filter((u) => norm(u.text) ===
                "SELECT id, user_id FROM escrows WHERE tournament_id = $1 AND " +
                "status = 'LOCKED' AND ($2::uuid IS NULL OR user_id = $2::uuid) " +
                "ORDER BY id FOR UPDATE");
            const h = helperOf(TS, "TournamentService>_refundLockedTournamentEscrows");
            const hAt = h.length === 1 ? h[0].at : -1;
            const missing = hAt < 0 ? -1 : code.indexOf("walletSet.missing.length > 0", hAt);
            const rRe = /EscrowService\s*\.\s*refundTournamentEscrow\s*\(/g;
            rRe.lastIndex = ref.open;
            const r = rRe.exec(code);
            const refundAt = r ? r.index : -1;
            const argsOk = hAt >= 0 && /^lockWalletsInOrder\s*\(\s*client\s*,\s*escrowResult\.rows\.map\(\s*\(\s*escrow\s*\)\s*=>\s*escrow\.user_id\s*\)\s*\)/
                .test(code.slice(hAt));
            c7 = esc.length === 1 && argsOk && esc[0].start < hAt && hAt < missing &&
                missing < refundAt && refundAt < ref.close;
        }
        check("C7 refund loop: SELECT id, user_id escrows FOR UPDATE, then the " +
            "helper over every owner, then the missing check, then the first " +
            "refundTournamentEscrow", c7);

        const mss = get(MSS);
        const settle = fnOf(MSS, "MatchSettlementService>settleMatch");
        let c8 = false;
        let c8detail = "settleMatch not resolved";
        if (settle) {
            const code = mss.m.code;
            const tRe = /if\s*\(\s*isTournamentMatch\s*\)\s*\{/g;
            tRe.lastIndex = settle.open;
            const t = tRe.exec(code);
            const tb = t ? mss.sc.byOpen.get(t.index + t[0].length - 1) : null;
            const inBranch = (x) => tb && x.at > tb.open && x.at < tb.close;
            const msg = mss.m.literals.filter((l) => l.start > settle.open &&
                l.start < settle.close && l.cooked === "Could not identify losing player.");
            const h = helperOf(MSS, "MatchSettlementService>settleMatch");
            const hAt = h.length === 1 ? h[0].at : -1;
            const missing = hAt < 0 ? -1 : code.indexOf("walletSet.missing.length > 0", hAt);
            const locks = sitesAt(mss, "MatchSettlementService>settleMatch", "LOCK");
            const writes = sitesAt(mss, "MatchSettlementService>settleMatch", "WRITE");
            const argsOk = hAt >= 0 && /^lockWalletsInOrder\s*\(\s*client\s*,\s*\[\s*winnerUserId\s*,\s*loserEscrow\.user_id\s*\]\s*\)/
                .test(code.slice(hAt));
            const branchClean = Boolean(tb) &&
                !mss.sites.some(inBranch) && !mss.helpers.some(inBranch);
            c8 = branchClean && msg.length === 1 && tb.close < msg[0].start &&
                argsOk && msg[0].start < hAt && hAt < missing && locks.length === 1 &&
                missing < locks[0].at && writes.length === 2 &&
                locks[0].at < Math.min(...writes.map((w) => w.at));
            c8detail = JSON.stringify({ branchClean, msg: msg.length, argsOk,
                hAt, missing, locks: locks.map((l) => l.line), writes: writes.map((w) => w.line) });
        }
        check("C8 settleMatch: the tournament branch has no wallet SQL or helper; " +
            "the paid path checks the loser, then the helper over winner and " +
            "loser, then the missing check, then the re-read, then the first write",
            c8, c8detail);
    }

    section("D. ascending escrow loops");
    {
        const ESCROW_Q = "SELECT id, user_id, amount, cash_amount, " +
            "bonus_amount, status FROM escrows WHERE " +
            "match_id = $1 ORDER BY user_id ASC FOR UPDATE";
        const loopCheck = (rel, p, loopRe, alias) => {
            const res = get(rel);
            const fn = fnOf(rel, p);
            if (!res || !fn) return { ok: false, why: "scope not resolved" };
            const code = res.m.code;
            const inFn = unitsIn(res, fn);
            const esc = inFn.filter((u) => norm(u.text) === ESCROW_Q);
            const matches = inFn.filter((u) => /\bFROM\s+matches\b[\s\S]*\bFOR\s+UPDATE\b/i.test(u.text));
            const locks = sitesAt(res, p, "LOCK");
            loopRe.lastIndex = fn.open;
            const loop = loopRe.exec(code);
            const lb = loop ? res.sc.byOpen.get(loop.index + loop[0].length - 1) : null;
            const lock = locks.length === 1 ? locks[0] : null;
            const fnCode = code.slice(fn.open, fn.close);
            const parts = {
                escrowQuery: esc.length === 1,
                matchesFirst: esc.length === 1 && matches.length >= 1 &&
                    matches[0].start < esc[0].start,
                oneLock: Boolean(lock),
                lockAfterEscrows: Boolean(lock) && esc.length === 1 && lock.at > esc[0].start,
                insideLoop: Boolean(lock) && Boolean(lb) && lock.at > lb.open && lock.at < lb.close,
                param: Boolean(lock) && /^\s*,\s*\[\s*escrow\.user_id\s*\]/.test(code.slice(lock.unit.end)),
                alias: alias ? alias.test(fnCode) : true,
                noResort: !/\.\s*(sort|reverse|toSorted)\s*\(/.test(fnCode)
            };
            return { ok: Object.values(parts).every(Boolean), why: JSON.stringify(parts) };
        };

        const d1 = loopCheck("server/services/MatchVoidService.js", "MatchVoidService>voidMatch",
            /for\s*\(\s*const\s+escrow\s+of\s+escrows\s*\)\s*\{/g,
            /const\s+escrows\s*=\s*escrowResult\.rows\s*;/);
        check("D1 voidMatch: matches FOR UPDATE, then escrows ORDER BY user_id " +
            "ASC FOR UPDATE, then one wallet lock inside for (const escrow of " +
            "escrows) with [escrow.user_id]; nothing re-sorts", d1.ok, d1.why);

        const d2 = loopCheck("server/services/MatchmakingService.js",
            "MatchmakingService>cancelWaitingMatch",
            /for\s*\(\s*const\s+escrow\s+of\s+escrowResult\.rows\s*\)\s*\{/g, null);
        check("D2 cancelWaitingMatch: the same ascending loop over " +
            "escrowResult.rows", d2.ok, d2.why);

        check("D3 both loops take matches, then escrows, then wallets",
            d1.ok && d2.ok && JSON.parse(d1.why).matchesFirst &&
            JSON.parse(d2.why).matchesFirst);
    }

    section("E. documented exceptions");
    {
        const e1 = SINGLE.filter(([rel, p]) => {
            const locks = get(rel) ? sitesAt(get(rel), p, "LOCK") : [];
            return locks.length !== 1 || !/\bWHERE user_id = \$1\b/.test(norm(locks[0].unit.text)) ||
                /=\s*ANY\s*\(|\bIN\s*\(/i.test(locks[0].unit.text);
        });
        check("E1 every single-wallet path has exactly one LOCK on user_id = $1",
            e1.length === 0, JSON.stringify(e1));

        const e2 = SERIALISE_ONLY.filter(([rel, p]) => !get(rel) ||
            sitesAt(get(rel), p, "LOCK").length !== 1 ||
            sitesAt(get(rel), p, "WRITE").length !== 0);
        check("E2 join1v1 and createIntent lock to serialise the user and write nothing",
            e2.length === 0, JSON.stringify(e2));

        const dbFiles = walk("database", new Set(["node_modules"]));
        const dbA = dbFiles.map((rel) => analyze(rel, read(rel)));
        const dbDesync = dbA.flatMap((r) => r.diagnostics.filter((d) => d.startsWith("DESYNC")));
        const winners = [...callsOf("releaseToWinner"),
            ...dbA.flatMap((r) => (r.calls.releaseToWinner || []).map((c) => ({ rel: r.rel, ...c })))];
        check("E3 EscrowService.releaseToWinner is classified UNUSED: no call in " +
            "server/ or database/ (reclassify before calling it)",
            winners.length === 0 && dbDesync.length === 0,
            JSON.stringify({ winners: winners.map((c) => `${c.rel}:${c.line}`), dbDesync }));

        const RT = "server/routes/wallet.routes.js";
        const refunds = callsOf("escrowRefund");
        const e4 = get(RT) ? routeCallCheck(get(RT), RE_REFUND, "/test-refund") : { ok: false, problems: ["no file"] };
        check("E4 EscrowService.refund() is called once in server/, inside the " +
            "devOnly POST /test-refund handler",
            refunds.length === 1 && refunds[0].rel === RT && e4.ok,
            JSON.stringify({ calls: refunds.map((c) => `${c.rel}:${c.line}`), problems: e4.problems }));

        // 2026-12-17 run43, REVIEWED: WalletService.credit now
        // has exactly TWO callers in server/ - the devOnly
        // test-credit handler and Wave24-C's demo-only
        // applyGatewayEvent (non-DEMO refused pre-credit;
        // PaymentSecurityScannerTest A13-A15 pin the guard,
        // E5c pins the lock order). debit/lockFunds unchanged:
        // once each, devOnly handlers only.
        const GT = "server/providers/gateway/GatewayTopupService.js";
        const routes = [["walletDebit", "/:userId/test-debit"],
            ["walletLockFunds", "/:userId/test-lock"]];
        const e5a = routes.map(([name, want]) => {
            const calls = callsOf(name);
            const r = get(RT) ? routeCallCheck(get(RT), AUDITED_CALLS[name], want) : { ok: false, problems: [] };
            return { name, ok: calls.length === 1 && calls[0].rel === RT && r.ok,
                calls: calls.map((c) => `${c.rel}:${c.line}`), problems: r.problems };
        });
        const creditCalls = callsOf("walletCredit");
        const creditRoute = get(RT)
            ? routeCallCheck(get(RT), AUDITED_CALLS.walletCredit,
                "/:userId/test-credit")
            : { ok: false, problems: ["no file"] };
        e5a.push({
            name: "walletCredit",
            ok: creditCalls.length === 2 &&
                creditCalls.filter((c) => c.rel === RT).length === 1 &&
                creditCalls.filter((c) => c.rel === GT &&
                    c.path === "applyGatewayEvent").length === 1 &&
                creditRoute.ok,
            calls: creditCalls.map((c) => `${c.rel}:${c.line} ${c.path}`),
            problems: creditRoute.problems
        });
        check("E5a WalletService.credit is called twice in server/ " +
            "(devOnly test-credit + demo-only applyGatewayEvent); " +
            "debit/lockFunds once each in their devOnly handlers",
            e5a.every((x) => x.ok), JSON.stringify(e5a.filter((x) => !x.ok)));

        // Lock order on the gateway path: topup row lock, then
        // the non-DEMO refusal, then the wallet credit (which
        // takes the single wallet row lock) on the caller's
        // client, credited_at stamped, all in one transaction.
        const gt = read(GT);
        const order = [
            gt.indexOf('client.query("BEGIN")'),
            gt.indexOf("FOR UPDATE`,"),
            gt.indexOf('outcome: "REAL_MONEY_CREDIT_DISABLED"'),
            gt.indexOf("await WalletService.credit("),
            gt.indexOf("credited_at = NOW(),"),
            gt.lastIndexOf('client.query("COMMIT")')
        ];
        check("E5c gateway credit lock order: BEGIN < topup " +
            "FOR UPDATE < non-DEMO refusal < credit < credited_at " +
            "< COMMIT, credit joins caller transaction",
            order.every((v, i) => v > 0 &&
                (i === 0 || v > order[i - 1])) &&
            gt.slice(order[3], order[3] + 700).includes("client,"),
            JSON.stringify(order));

        const named = [
            ["releaseAmount", "server/services/TournamentService.js", "TournamentService>finalize"],
            ["refundTournamentEscrow", "server/services/TournamentService.js",
                "TournamentService>_refundLockedTournamentEscrows"],
            ["settlePaidWithdrawal", "server/wallet/WithdrawalSettlementService.js", "transitionWithdrawal"],
            ["releaseLockedWithdrawal", "server/wallet/WithdrawalSettlementService.js", "transitionWithdrawal"]
        ];
        const e5b = named.map(([name, rel, p]) => {
            const calls = callsOf(name);
            return { name, ok: calls.length === 1 && calls[0].rel === rel && calls[0].path === p,
                calls: calls.map((c) => `${c.rel}:${c.line} ${c.path}`) };
        });
        // Step410 (Step414 admin ops): injected wallet.credit has
        // a second documented caller - AdminOpsService.adjustBalance
        // (platform-admin only, capped, reasoned, audited,
        // idempotent). Exactly these two scopes, no third.
        const ic = callsOf("injectedCredit");
        const icScopes = ic.map((c) => `${c.rel} ${c.path}`).sort();
        e5b.push({ name: "injectedCredit",
            ok: JSON.stringify(icScopes) === JSON.stringify([
                "server/payments/PaymentCreditProcessor.js creditPaymentEvent",
                "server/services/AdminOpsService.js AdminOpsService>adjustBalance"
            ].sort()),
            calls: ic.map((c) => `${c.rel}:${c.line} ${c.path}`) });
        check("E5b releaseAmount, refundTournamentEscrow, " +
            "settlePaidWithdrawal and releaseLockedWithdrawal each have exactly " +
            "one caller; injected wallet.credit exactly its two documented " +
            "scopes (deposit credit + admin adjustment)",
            e5b.every((x) => x.ok), JSON.stringify(e5b.filter((x) => !x.ok)));
    }

} catch (error) {
    check("Z the guard ran to completion", false, error && error.stack);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exitCode = failed > 0 ? 1 : 0;
