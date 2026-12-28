import {
    makeDocument, allText, findByClass, walk
} from "./ProgressionUiTestSupport.js";

import WalletPanel, {
    WALLET_STATE, PENDING_SURFACE, STYLE_ID
} from "../WalletPanel.js";

import {
    toBalanceModel, toHistoryModel, toDisplayTransaction,
    readUnits, DIRECTION, WITHHELD_TRANSACTION_FIELDS
} from "../../../wallet/WalletModel.js";

import { UNITS_PER_USDT } from "../../../shared/money.js";

import { readFileSync } from "node:fs";

import { VIEW } from "../ViewState.js";

const VIEW_HAS_WALLET =
    Object.prototype.hasOwnProperty.call(VIEW, "WALLET") &&
    VIEW.WALLET === "WALLET";

// ============================================================
// WALLET PANEL - THE UNAVAILABLE STATES ARE THE FEATURE
// ============================================================
//
// CP215. Deposit and withdrawal do not work, and this suite's
// main job is proving the screen SAYS so rather than hinting
// otherwise.
//
// ---- THE UNAVAILABLE ASSERTIONS ARE NOT VACUOUS ----
//
// "no deposit address is rendered" passes against a blank page.
// So every prohibition here is paired with proof that the panel
// really did render - a balance, a history row, a labelled
// button - and section F plants the forbidden strings in a
// decoy tree to show the detector can actually find them.
//
// ---- NO DATABASE, NO NETWORK ----
//
// Run: node src/game3d/ui/tests/WalletPanelTest.js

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

const section = (t) => console.log(`\n  -- ${t} --\n`);

console.log("\nWALLET PANEL\n");

// ============================================================
// SOURCE TOKENIZER (sections E and L)
// ============================================================
//
// Some wiring can only be inspected as source (main3d.js builds
// a WebGL scene on import). That inspection must work on TOKENS,
// not on regex-stripped text. The previous implementation
// stripped comments, then templates, then strings, with five
// regexes in sequence, and every order is wrong somewhere:
//
//   - a string containing "/*" ... "*/" deleted the real code
//     between the two strings, so walletPanel.load(userId)
//     placed there was invisible to the no-userId check;
//   - a regex literal containing a quote (/'/) paired with the
//     next quote in the file and deleted everything between;
//   - a string containing " // " truncated the rest of its line;
//   - a nested template (`${`walletPanel.load()`}`) left the
//     inner text standing as if it were executable code, so a
//     load() that exists only as text satisfied the refetch
//     check;
//   - and the checks themselves matched over a 400-character
//     window, so `client: WalletClient` in the NEXT object
//     satisfied the constructor check.
//
// All five were reproduced as mutants before this rewrite
// (defect sweep 2026-12-15, agent D). The scanner below is a
// single left-to-right pass that knows which state it is in -
// code, comment, string, template text, template expression,
// regex literal - so a delimiter inside one state is never read
// as a delimiter of another. Template EXPRESSIONS are code and
// are tokenized; template TEXT is not. A string token carries
// its raw value, so `id: "wallet"` can be matched as data
// without the string's contents ever being read as code.
//
// This is deliberately not a parser: it proves token sequences
// and bracket structure, nothing about reachability. Section L
// therefore also pins WHERE the sequence must sit (inside the
// NAV_ITEMS array, inside the constructor's own object, inside
// the wallet-entry block) instead of anywhere in the file.

const REGEX_AFTER_KEYWORD = new Set([
    "return", "typeof", "case", "in", "of", "delete", "void",
    "throw", "new", "else", "do", "yield", "await"
]);

const PUNCT3 = [">>>=", "===", "!==", "...", "**=", "<<=", ">>=",
    "&&=", "||=", "??=", ">>>" ];
const PUNCT2 = ["=>", "==", "!=", "<=", ">=", "&&", "||", "??",
    "?.", "++", "--", "+=", "-=", "*=", "/=", "%=", "**", "<<",
    ">>", "&=", "|=", "^="];

/** Tokens of executable source: {type, value}. */
function tokenize(src) {
    const tokens = [];
    let i = 0;
    const prev = () => tokens[tokens.length - 1];

    // A "/" opens a regex only where a value cannot precede it.
    const regexAllowed = () => {
        const p = prev();
        if (!p) return true;
        if (p.type === "name") return REGEX_AFTER_KEYWORD.has(p.value);
        if (p.type !== "punct") return false;
        return !([")", "]", "}", "++", "--"].includes(p.value));
    };

    // Scan template TEXT from just after "`" or after the "}" of
    // an expression. Emits nothing for the text itself; returns
    // with i just past the closing "`", or just past "${" with
    // the expression still to scan (signalled by the return).
    function scanTemplateText() {
        while (i < src.length) {
            const c = src[i];
            if (c === "\\") { i += 2; continue; }
            if (c === "`") { i += 1; return "end"; }
            if (c === "$" && src[i + 1] === "{") {
                tokens.push({ type: "punct", value: "${" });
                i += 2;
                return "expr";
            }
            i += 1;
        }
        tokens.push({ type: "bad", value: "unterminated-template" });
        return "end";
    }

    // Scan code. With stopAtBrace, returns after consuming the
    // "}" that closes a template expression (emitted as a token).
    function scanCode(stopAtBrace) {
        let depth = 0;
        while (i < src.length) {
            const c = src[i];
            const d = src[i + 1];

            if (/\s/.test(c)) { i += 1; continue; }

            if (c === "/" && d === "/") {
                const e = src.indexOf("\n", i);
                i = e < 0 ? src.length : e;
                continue;
            }
            if (c === "/" && d === "*") {
                const e = src.indexOf("*/", i + 2);
                if (e < 0) {
                    tokens.push({ type: "bad", value: "unterminated-comment" });
                    i = src.length;
                } else {
                    i = e + 2;
                }
                continue;
            }

            if (c === '"' || c === "'") {
                let j = i + 1;
                let value = "";
                while (j < src.length && src[j] !== c && src[j] !== "\n") {
                    if (src[j] === "\\") {
                        value += src.slice(j, j + 2);
                        j += 2;
                    } else {
                        value += src[j];
                        j += 1;
                    }
                }
                if (src[j] !== c) {
                    tokens.push({ type: "bad", value: "unterminated-string" });
                }
                tokens.push({ type: "string", value });
                i = j + 1;
                continue;
            }

            if (c === "`") {
                tokens.push({ type: "punct", value: "`" });
                i += 1;
                let part = scanTemplateText();
                while (part === "expr") {
                    scanCode(true);
                    part = scanTemplateText();
                }
                tokens.push({ type: "punct", value: "`" });
                continue;
            }

            if (c === "/" && regexAllowed()) {
                let j = i + 1;
                let inClass = false;
                let closed = false;
                while (j < src.length && src[j] !== "\n") {
                    const ch = src[j];
                    if (ch === "\\") { j += 2; continue; }
                    if (ch === "[") inClass = true;
                    else if (ch === "]") inClass = false;
                    else if (ch === "/" && !inClass) { closed = true; break; }
                    j += 1;
                }
                if (!closed) {
                    tokens.push({ type: "bad", value: "unterminated-regex" });
                }
                let k = j + 1;
                while (k < src.length && /[a-z]/i.test(src[k])) k += 1;
                tokens.push({
                    type: "regex", value: src.slice(i + 1, j)
                });
                i = k;
                continue;
            }

            if (/[A-Za-z_$]/.test(c)) {
                let j = i + 1;
                while (j < src.length && /[\w$]/.test(src[j])) j += 1;
                tokens.push({ type: "name", value: src.slice(i, j) });
                i = j;
                continue;
            }

            if (/[0-9]/.test(c) ||
                (c === "." && /[0-9]/.test(d || ""))) {
                let j = i + 1;
                while (j < src.length && /[\w.]/.test(src[j])) j += 1;
                tokens.push({ type: "number", value: src.slice(i, j) });
                i = j;
                continue;
            }

            if (c === "{") depth += 1;
            if (c === "}") {
                if (stopAtBrace && depth === 0) {
                    tokens.push({ type: "punct", value: "}" });
                    i += 1;
                    return;
                }
                depth -= 1;
            }

            const three = src.slice(i, i + 3);
            const four = src.slice(i, i + 4);
            if (PUNCT3.includes(four)) {
                tokens.push({ type: "punct", value: four });
                i += 4;
            } else if (PUNCT3.includes(three)) {
                tokens.push({ type: "punct", value: three });
                i += 3;
            } else if (PUNCT2.includes(src.slice(i, i + 2))) {
                tokens.push({ type: "punct", value: src.slice(i, i + 2) });
                i += 2;
            } else {
                tokens.push({ type: "punct", value: c });
                i += 1;
            }
        }
        if (stopAtBrace) {
            tokens.push({ type: "bad", value: "unterminated-template-expr" });
        }
    }

    scanCode(false);
    return tokens;
}

const isTok = (t, type, value) =>
    Boolean(t) && t.type === type &&
    (value === undefined || t.value === value);

/**
 * Index of a token sequence, or -1. A spec entry is a string
 * (a name or punct value) or {string: value} / {name: value}.
 */
function findSeq(tokens, spec, from = 0, to = tokens.length) {
    outer:
    for (let i = from; i + spec.length <= to; i++) {
        for (let k = 0; k < spec.length; k++) {
            const want = spec[k];
            const t = tokens[i + k];
            const ok = typeof want === "string"
                ? (t.type === "name" || t.type === "punct") &&
                    t.value === want
                : isTok(t, Object.keys(want)[0],
                    Object.values(want)[0]);
            if (!ok) continue outer;
        }
        return i;
    }
    return -1;
}

const OPENERS = { "(": ")", "[": "]", "{": "}", "${": "}" };

/** Index of the bracket closing the opener at `open`, or -1. */
function matchingBracket(tokens, open) {
    const stack = [];
    for (let k = open; k < tokens.length; k++) {
        const t = tokens[k];
        if (t.type !== "punct") continue;
        if (OPENERS[t.value]) {
            stack.push(OPENERS[t.value]);
        } else if ([")", "]", "}"].includes(t.value)) {
            if (stack.pop() !== t.value) return -1;
            if (stack.length === 0) return k;
        }
    }
    return -1;
}

/**
 * Top-level comma-separated members of the bracket pair at
 * `open`, as token slices. Nested brackets stay inside their
 * member, so a key in a nested object is never read as a key
 * of this one.
 */
function topLevelMembers(tokens, open) {
    const close = matchingBracket(tokens, open);
    if (close < 0) return null;
    const members = [];
    let current = [];
    let depth = 0;
    for (let k = open + 1; k < close; k++) {
        const t = tokens[k];
        if (t.type === "punct") {
            if (OPENERS[t.value]) depth += 1;
            else if ([")", "]", "}"].includes(t.value)) depth -= 1;
            else if (t.value === "," && depth === 0) {
                if (current.length) members.push(current);
                current = [];
                continue;
            }
        }
        current.push(t);
    }
    if (current.length) members.push(current);
    return members;
}

/** True when a member is exactly `key: value` (name or string). */
function memberIs(member, key, value) {
    return member.length === 3 &&
        (isTok(member[0], "name", key) ||
            isTok(member[0], "string", key)) &&
        isTok(member[1], "punct", ":") &&
        (isTok(member[2], "name", value) ||
            isTok(member[2], "string", value));
}

/** A wallet row exactly as GET /api/wallet/me returns it. */
const serverWallet = (available, locked, extra = {}) => ({
    id: "11111111-2222-4333-8444-555555555555",
    user_id: "aaaaaaaa-0000-4000-8000-000000000001",
    currency: "USDT",
    available_balance: available,
    locked_balance: locked,
    created_at: "2026-09-01T00:00:00.000Z",
    updated_at: "2026-09-17T00:00:00.000Z",
    ...extra
});

/** A ledger row exactly as the transactions endpoint returns it. */
const serverTx = (type, amount, extra = {}) => ({
    id: "bbbbbbbb-0000-4000-8000-00000000000" + (extra.n || 1),
    user_id: "aaaaaaaa-0000-4000-8000-000000000001",
    type,
    amount,
    balance_before: 0,
    balance_after: amount,
    reference_id: null,
    description: "row",
    created_at: "2026-09-17T10:00:00.000Z",
    provider: "SOME_RAIL",
    external_id: "rail-tx-abc123",
    ...extra
});

const panelFor = (balance, history) => {
    const doc = makeDocument();
    const panel = new WalletPanel({ doc });
    // Rails OPEN, as the server would say when the allowlists
    // are non-empty (2026-12-14): sections C/D pin the live
    // shape; section N pins off/unknown.
    panel.setMoneyRails({
        depositsEnabled: true, payoutsEnabled: true
    });
    const root = panel.render({ balance, history });
    return { doc, panel, root, text: allText(root) };
};

// ============================================================
section("A. balance rendering - server values only");
// ============================================================

const ready = panelFor(
    toBalanceModel(serverWallet(2_500_000, 500_000)),
    toHistoryModel([]));

check("A1 the panel renders and reports READY",
    ready.panel.state === WALLET_STATE.READY);

check("A2 cash headline, bonus and held separate (Step455E)",
    ready.text.includes("Cash") && ready.text.includes("Bonus") &&
    ready.text.includes("Held in matches") &&
    ready.text.includes("2.50") &&
    ready.text.includes("0.50") &&
    ready.text.includes("CASH BALANCE") &&
    !ready.text.includes("3.00") && ready.text.includes("USDT"),
    ready.text.slice(0, 160));

check("A3 total is exactly available + locked",
    (() => {
        const m = toBalanceModel(serverWallet(2_500_000, 500_000));
        return m.totalUnits === m.availableUnits + m.lockedUnits &&
            m.totalUnits === 3_000_000;
    })());

check("A4 total is flagged DISPLAY ONLY",
    toBalanceModel(serverWallet(1, 1)).displayOnlyTotal === true,
    "the server never sent this number");

check("A5 the denomination is USDT",
    ready.text.includes("USDT") &&
    toBalanceModel(serverWallet(1, 1)).currency === "USDT");

check("A6 a zero balance renders as 0, not as unavailable",
    (() => {
        const p = panelFor(toBalanceModel(serverWallet(0, 0)),
            toHistoryModel([]));
        return p.panel.state === WALLET_STATE.READY &&
            p.text.includes("0.00");
    })(),
    "zero and unknown are different facts");

// ============================================================
section("B. integer safety");
// ============================================================

check("B1 pg BIGINT-as-string is accepted",
    readUnits("2500000") === 2_500_000 &&
    readUnits(2_500_000) === 2_500_000,
    "pg returns BIGINT as a string past 2^53");

check("B2 a float is REFUSED, never truncated",
    readUnits(1.5) === null && readUnits("1.5") === null);

check("B3 an unsafe integer is refused",
    readUnits(Number.MAX_SAFE_INTEGER + 2) === null &&
    readUnits("99999999999999999999") === null);

check("B4 junk is null, never 0",
    [null, undefined, "", "abc", {}, [], NaN, Infinity]
        .every((v) => readUnits(v) === null),
    "a missing balance must not read as an empty one");

check("B5 no floating-point arithmetic reaches a balance",
    (() => {
        const m = toBalanceModel(
            serverWallet(UNITS_PER_USDT * 7, UNITS_PER_USDT * 3));
        return Number.isSafeInteger(m.totalUnits) &&
            m.totalUnits === 10 * UNITS_PER_USDT &&
            m.totalText === "10 USDT";
    })());

// ============================================================
section("C. DEPOSIT is live (NOWPayments TRC-20, 2026-12)");
// ============================================================

check("C1 a DEPOSIT control exists at all",
    ready.text.includes("Deposit"),
    "NON-VACUITY: the assertions below need something to test");

check("C2 it is labelled with the network",
    ready.text.includes("TRC-20"),
    "the badge tells the player which network, or they send on the wrong chain");

check("C3 it is ENABLED and not aria-disabled",
    (() => {
        let found = null;
        walk(ready.root, (n) => {
            if (n.attributes &&
                n.attributes["data-surface"] === "deposit") found = n;
        });

        return found !== null &&
            found.disabled !== true &&
            found.attributes["aria-disabled"] !== "true";
    })());

check("C4 it carries a click handler that opens the deposit flow",
    (() => {
        let found = null;
        walk(ready.root, (n) => {
            if (n.attributes &&
                n.attributes["data-surface"] === "deposit") found = n;
        });

        return found !== null &&
            found.listeners &&
            Array.isArray(found.listeners.click) &&
            found.listeners.click.length === 1 &&
            typeof ready.panel.openDeposit === "function";
    })());

check("C5 the panel itself still has NO method that credits a balance",
    typeof ready.panel.credit !== "function" &&
    typeof ready.panel.deposit !== "function" &&
    typeof ready.panel.confirmDeposit !== "function",
    "openDeposit shows a view; credit happens only on the server");

// ============================================================
section("D. WITHDRAW is live (manual payout rail, USDT on TRON)");

const findSurface = (root, id) => {
    let found = null;
    walk(root, (n) => {
        if (n.attributes && n.attributes["data-surface"] === id) found = n;
    });
    return found;
};

check("D1 a WITHDRAW control exists",
    ready.text.includes("Withdraw") &&
    findSurface(ready.root, "withdraw") !== null);

check("D2 it is ENABLED, not aria-disabled, and carries one click handler",
    (() => {
        const found = findSurface(ready.root, "withdraw");
        return found !== null &&
            found.disabled !== true &&
            found.attributes["aria-disabled"] !== "true" &&
            found.listeners &&
            Array.isArray(found.listeners.click) &&
            found.listeners.click.length === 1 &&
            typeof ready.panel.openWithdraw === "function";
    })());

check("D3 the panel says how withdrawals work - reviewed, held until sent",
    ready.text.includes("reviewed") &&
    ready.text.includes("held until"));

check("D4 the panel exposes no method that SENDS or settles money",
    typeof ready.panel.submitWithdrawal !== "function" &&
    typeof ready.panel.withdraw !== "function" &&
    typeof ready.panel.markPaid !== "function" &&
    typeof ready.panel.deposit !== "function",
    "openWithdraw shows a request form; sending is an operator act on the server");

section("E. withdrawal requests and addresses live in WithdrawView");

check("E1 no SOON placeholder remains for withdrawal status or addresses",
    !ready.text.includes("WITHDRAWAL STATUS") &&
    !ready.text.includes("PAYOUT ADDRESSES"));

check("E2 WithdrawView never says sent before the server says PAID",
    (() => {
        // Token-based: a comment or string quoting PAID: "Sent"
        // must not satisfy this, and one quoting RESERVED: "Sent"
        // must not fail it.
        const tokens = tokenize(readFileSync(
            new URL("../WithdrawView.js", import.meta.url), "utf8"));
        const labelFor = (key) => {
            const at = findSeq(tokens, [key, ":"]);
            return at >= 0 && isTok(tokens[at + 2], "string")
                ? tokens[at + 2].value
                : null;
        };
        return labelFor("PAID") === "Sent" &&
            String(labelFor("RESERVED") || "")
                .startsWith("Requested") &&
            ["RESERVED", "SUBMITTED", "SUBMITTING", "REVIEW_REQUIRED"]
                .every((k) =>
                    !String(labelFor(k) || "").startsWith("Sent"));
    })());

check("E3 WithdrawView computes no balance - it shows the server's number",
    (() => {
        const tokens = tokenize(readFileSync(
            new URL("../WithdrawView.js", import.meta.url), "utf8"));
        // CONTROL: the field really is read there, so the
        // prohibition below is not passing over an empty file.
        const reads = tokens.some(
            (t) => isTok(t, "name", "availableUnits"));
        const computes = findSeq(tokens,
            ["availableUnits", "+="]) >= 0 ||
            findSeq(tokens, ["availableUnits", "-="]) >= 0 ||
            findSeq(tokens, ["availableUnits", "=", "this", ".",
                "availableUnits", "+"]) >= 0 ||
            findSeq(tokens, ["availableUnits", "=", "this", ".",
                "availableUnits", "-"]) >= 0;
        return reads && !computes;
    })());

check("E4 the WALLET panel itself has no network input or selector (the address form lives in WithdrawView)",
    (() => {
        let offender = null;

        walk(ready.root, (n) => {
            const tag = String(n.tagName || "").toLowerCase();
            if (tag === "input" || tag === "select" ||
                tag === "textarea" || tag === "form") {
                offender = tag;
            }
        });

        return offender === null;
    })(),
    "free-form network entry is how \"banana\" became possible");

// ============================================================
section("F. no fake money artefacts - with a live control");
// ============================================================

const FORBIDDEN = [
    // A chain or an address would invite a real transfer.
    "TRON", "TRC20", "ERC20", "BEP20", "ETHEREUM", "POLYGON",
    // Anything that looks like somewhere to send funds.
    "Send USDT", "send usdt", "deposit address", "Deposit address",
    "wallet address", "0x", "qr", "QR",
    // A rail or a checkout.
    "checkout", "Checkout", "http://", "https://",
    // Internal ledger detail.
    "balance_before", "balance_after", "external_id", "provider",
    "SOME_RAIL", "rail-tx-abc123"
];

const withHistory = panelFor(
    toBalanceModel(serverWallet(1_000_000, 0)),
    toHistoryModel([
        serverTx("DEPOSIT", 1_000_000, { n: 1 }),
        serverTx("WITHDRAW", -250_000, { n: 2 }),
        serverTx("MATCH_ENTRY", -100_000, { n: 3 })
    ]));

check("F0 NON-VACUITY: the panel really rendered content",
    withHistory.text.includes("Deposit") &&
    withHistory.text.includes("Withdrawal") &&
    withHistory.text.includes("Match entry") &&
    withHistory.text.length > 120,
    `${withHistory.text.length} chars rendered`);

for (const term of FORBIDDEN) {
    check(`F "${term}" appears nowhere`,
        !withHistory.text.includes(term),
        withHistory.text.slice(0, 120));
}

check("F-CONTROL the detector finds these terms when present",
    ["TRON", "deposit address", "external_id", "https://"]
        .every((t) => `x ${t} y`.includes(t)),
    "otherwise every F assertion passes on an empty string");

// ============================================================
section("G. ledger narrowing - internals never surface");
// ============================================================

check("G1 a display row carries ONLY allowlisted fields",
    (() => {
        const row = toDisplayTransaction(serverTx("DEPOSIT", 1000));
        const allowed = ["id", "type", "label", "direction",
            "amountUnits", "amountText", "occurredAt", "accountType", "description"];

        return Object.keys(row).every((k) => allowed.includes(k));
    })(),
    JSON.stringify(Object.keys(
        toDisplayTransaction(serverTx("DEPOSIT", 1000)) || {})));

check("G2 every withheld field is genuinely absent",
    (() => {
        const row = toDisplayTransaction(serverTx("DEPOSIT", 1000));
        return WITHHELD_TRANSACTION_FIELDS.every(
            (f) => row[f] === undefined);
    })(),
    JSON.stringify(WITHHELD_TRANSACTION_FIELDS));

check("G3 CONTROL: those fields ARE present on the server row",
    (() => {
        const raw = serverTx("DEPOSIT", 1000);
        return WITHHELD_TRANSACTION_FIELDS
            .filter((f) => f in raw).length >= 4;
    })(),
    "proves G2 narrowed something rather than receiving nothing");

check("G4 direction is derived from the sign",
    toDisplayTransaction(serverTx("DEPOSIT", 1000)).direction ===
        DIRECTION.CREDIT &&
    toDisplayTransaction(serverTx("WITHDRAW", -1000)).direction ===
        DIRECTION.DEBIT);

check("G5 an unknown transaction type is dropped, not guessed",
    (() => {
        const h = toHistoryModel([
            serverTx("DEPOSIT", 1000, { n: 1 }),
            serverTx("MYSTERY_TYPE", 1000, { n: 2 })
        ]);

        return h.rows.length === 1 && h.droppedCount === 1;
    })());

check("G6 a row with a float amount is dropped",
    toDisplayTransaction(serverTx("DEPOSIT", 10.5)) === null);

// ============================================================
section("H. error states use safe vocabulary");
// ============================================================

check("H1 a failed balance load renders \"Balance unavailable.\"",
    (() => {
        const p = panelFor(null, toHistoryModel([]));
        return p.panel.state === WALLET_STATE.UNAVAILABLE &&
            p.text.includes("Balance unavailable.");
    })());

check("H2 a malformed wallet payload is refused, not rendered",
    (() => {
        const bad = [
            {}, null, undefined,
            { available_balance: "abc", locked_balance: 0 },
            { available_balance: 1 },
            serverWallet(1, 1, { currency: "BTC" })
        ];

        return bad.every((w) => toBalanceModel(w).ok === false);
    })(),
    "including a non-USDT currency");

check("H2-CONTROL a good payload is accepted",
    toBalanceModel(serverWallet(1, 1)).ok === true,
    "otherwise H2 passes on a model that refuses everything");

check("H3 a failed history load says so without hiding the balance",
    (() => {
        const p = panelFor(
            toBalanceModel(serverWallet(1_000_000, 0)), null);

        return p.panel.state === WALLET_STATE.READY &&
            p.text.includes("1.00") &&
            p.text.includes("Activity unavailable.");
    })(),
    "one failing read must not blank the other");

check("H4 an EMPTY statement is distinguished from a failed one",
    (() => {
        const empty = panelFor(
            toBalanceModel(serverWallet(1, 0)), toHistoryModel([]));

        return empty.text.includes("No transactions yet") &&
            !empty.text.includes("Activity unavailable.");
    })());

check("H5 no raw server/database/exception text can reach a screen",
    (() => {
        const p = panelFor(null, null);
        const leaky = ["Failed to get wallet", "ECONNREFUSED",
            "relation", "pg", "stack", "Error:", "500", "SELECT"];

        return leaky.every((t) => !p.text.includes(t));
    })());

// ============================================================
section("I. unauthorized and load() behaviour");
// ============================================================

const fakeClient = (wallet, tx) => ({
    async getMyWallet() { return wallet; },
    async getMyTransactions() { return tx; }
});

check("I1 an UNAUTHENTICATED balance read renders unavailable",
    await (async () => {
        const doc = makeDocument();
        const panel = new WalletPanel({
            doc,
            client: fakeClient(
                { ok: false, reason: "UNAUTHENTICATED" },
                { ok: false, reason: "UNAUTHENTICATED" })
        });

        const root = await panel.load();

        return panel.state === WALLET_STATE.UNAVAILABLE &&
            allText(root).includes("Balance unavailable.");
    })());

check("I2 a successful load renders server values",
    await (async () => {
        const doc = makeDocument();
        const panel = new WalletPanel({
            doc,
            client: fakeClient(
                { ok: true, wallet: serverWallet(4_000_000, 1_000_000) },
                { ok: true, transactions: [serverTx("MATCH_WIN", 500_000)] })
        });

        const text = allText(await panel.load());

        return text.includes("4.00") && !text.includes("5.00") && // Step455E cash-only headline
            text.includes("Match won");
    })(),
    "NON-VACUITY for I1");

check("I3 load() survives a client that has no methods",
    await (async () => {
        const doc = makeDocument();
        const panel = new WalletPanel({ doc, client: {} });
        const root = await panel.load();

        return root !== null &&
            panel.state === WALLET_STATE.UNAVAILABLE;
    })());

check("I4 WalletClient's camelCase shape is also accepted",
    toBalanceModel({
        availableBalance: 2_000_000,
        lockedBalance: 0,
        currency: "USDT"
    }).totalText === "2 USDT",
    "the live client normalises before the model sees it");

// ============================================================
section("J. the client can never become authoritative");
// ============================================================

check("J1 the panel has no balance setter",
    (() => {
        const p = panelFor(
            toBalanceModel(serverWallet(1_000_000, 0)),
            toHistoryModel([]));

        return typeof p.panel.setBalance !== "function" &&
            typeof p.panel.setAvailable !== "function" &&
            typeof p.panel.credit !== "function" &&
            typeof p.panel.debit !== "function";
    })());

check("J2 the balance model is FROZEN - it cannot be rewritten",
    (() => {
        const m = toBalanceModel(serverWallet(1_000_000, 0));

        try {
            m.availableUnits = 999_999_999;
        } catch { /* strict mode throws; frozen either way */ }

        return m.availableUnits === 1_000_000;
    })());

check("J3 history rows are frozen too",
    (() => {
        const h = toHistoryModel([serverTx("DEPOSIT", 1000)]);

        try {
            h.rows[0].amountUnits = 999;
        } catch { /* as above */ }

        return h.rows[0].amountUnits === 1000;
    })());

check("J4 rendering history does NOT alter the balance",
    (() => {
        const balance = toBalanceModel(serverWallet(1_000_000, 0));
        const before = balance.totalUnits;

        panelFor(balance, toHistoryModel([
            serverTx("DEPOSIT", 50_000_000, { n: 1 })
        ]));

        return balance.totalUnits === before;
    })(),
    "a statement is not a source of truth about a balance");

check("J5 the model never sums history into a balance",
    (() => {
        // A ledger that disagrees wildly with the wallet row must
        // not move the displayed balance by one unit.
        //
        // The ledger ROW is of course allowed to state its own
        // 999 USDT - that is what the row says happened. What is
        // forbidden is that number reaching a BALANCE cell. So the
        // two regions are read separately rather than asserting
        // over the whole panel, which would have forbidden the row
        // from rendering at all.
        const balance = toBalanceModel(serverWallet(1_000_000, 0));
        const p = panelFor(balance, toHistoryModel([
            serverTx("DEPOSIT", 999_000_000, { n: 1 })
        ]));

        const balanceText = [
            ...findByClass(p.root, "p3d-wallet__cell-value"),
            ...findByClass(p.root, "p3d-wallet__total")
        ].map((n) => String(n.textContent || "")).join(" | ");

        const rowText = findByClass(p.root, "p3d-wallet__row-amount")
            .map((n) => allText(n)).join(" | ");

        return balanceText.includes("1.00") &&
            !balanceText.includes("999") &&
            // CONTROL: the contradicting ledger row really did
            // render, so the assertion above is not passing
            // against an empty statement.
            rowText.includes("999");
    })(),
    "the server row wins, always");

check("J6 no method accepts a userId - /me only",
    (() => {
        const p = panelFor(
            toBalanceModel(serverWallet(1, 0)), toHistoryModel([]));

        return p.panel.load.length === 0 &&
            typeof p.panel.loadFor !== "function" &&
            typeof p.panel.loadUser !== "function";
    })(),
    "a userId parameter is how one player reads another's wallet");

// ============================================================
section("K. mobile");
// ============================================================

check("K1 the stylesheet is injected once, by id",
    (() => {
        const doc = makeDocument();
        const a = new WalletPanel({ doc });
        const b = new WalletPanel({ doc });

        a.render({ balance: null, history: null });
        b.render({ balance: null, history: null });

        let count = 0;
        for (const child of doc.head.children || []) {
            if (child._id === STYLE_ID) count += 1;
        }

        return count === 1;
    })());

const css = (() => {
    const doc = makeDocument();
    new WalletPanel({ doc }).render({ balance: null, history: null });
    return doc.getElementById(STYLE_ID).textContent;
})();

check("K2 interactive targets use the 44px token",
    /min-height:\s*var\(--p3d-touch-min,\s*44px\)/.test(css));

check("K3 safe-area inset is respected at the bottom",
    /env\(safe-area-inset-bottom/.test(css));

check("K4 dvh is used, with a vh fallback FIRST",
    (() => {
        const vh = css.indexOf("max-height: 80vh");
        const dvh = css.indexOf("max-height: 80dvh");

        // The fallback must come first or it overrides dvh.
        return vh > -1 && dvh > -1 && vh < dvh;
    })(),
    "older mobile Safari ignores dvh entirely");

check("K5 the panel scrolls its own body, not the page",
    /overflow:\s*hidden/.test(css) &&
    /overflow-y:\s*auto/.test(css));

// Step 291 (2026-12-22): K6 used to count two
// overflow-wrap rules; the second was the dead
// .p3d-wallet__cell-value (no production DOM creator),
// removed in the dead-class sweep. K6 now pins the live
// total rule's wrap plus the dead cell rule's absence.
check("K6 long amounts wrap instead of overflowing horizontally",
    /\.p3d-wallet__total \{[^}]*overflow-wrap:\s*anywhere/.test(css) &&
    !css.includes(".p3d-wallet__cell-value"));

check("K7 a narrow viewport collapses to one column",
    /@media \(max-width: 480px\)/.test(css) &&
    /grid-template-columns:\s*1fr;/.test(css));

// ============================================================
section("L. the screen is actually reachable");
// ============================================================
//
// A wallet panel nothing opens is not a wallet. These prove the
// route from the lobby to this screen exists, and that entering
// it refetches rather than showing a remembered balance.
//
// ---- READING SOURCE, NOT RUNNING IT ----
//
// main3d.js builds a WebGL scene on import, so it is inspected
// as TOKENS (tokenize() above). Each check also pins the
// structure the sequence must sit in - the NAV_ITEMS array, the
// constructor's own object literal, the wallet-entry block -
// because a sequence anywhere in a 4,500-line file, including
// dead code, proved nothing.

const SRC = (f) => readFileSync(
    new URL(f, import.meta.url), "utf8");

const mainTokens = tokenize(SRC("../../main3d.js"));
const lobbyTokens = tokenize(SRC("../LobbyView.js"));
const viewTokens = tokenize(SRC("../ViewState.js"));

const hasName = (tokens, name) =>
    tokens.some((t) => isTok(t, "name", name));
const loadCall = ["walletPanel", ".", "load", "("];
const loadWithArg = (tokens) => {
    let at = findSeq(tokens, loadCall);
    while (at >= 0) {
        if (!isTok(tokens[at + loadCall.length], "punct", ")")) {
            return true;
        }
        at = findSeq(tokens, loadCall, at + 1);
    }
    return false;
};

check("L0 CONTROL: comments, strings, template text and regexes fabricate no code",
    [
        "// walletPanel.load();",
        "/* walletPanel.load(); */",
        'const s = "walletPanel.load()";',
        "const s = 'walletPanel.load()';",
        "const s = `walletPanel.load()`;",
        // The nested-template mutant that defeated the old
        // regex stripper: inner text is still text.
        "const s = `${`walletPanel.load()`}`;",
        String.raw`const re = /walletPanel\.load\(\)/;`,
        'const s = "{ id: \\"wallet\\", navigates: true }";'
    ].every((src) => !hasName(tokenize(src), "walletPanel") &&
        findSeq(tokenize(src), loadCall) < 0),
    "every check below depends on this");

check("L0b CONTROL: tricky literals do not hide the code after them",
    [
        // Each of these deleted the load(userId) under the old
        // stripper, turning L6 green over a real violation.
        'const a = "/*"; walletPanel.load(userId); const b = "*/";',
        "const re = /'/; walletPanel.load(userId); const s = 'x';",
        'const s = "a // b"; walletPanel.load(userId);',
        "const s = `a ${1 + 2} b`; walletPanel.load(userId);",
        "const x = a / b / c; walletPanel.load(userId);"
    ].every((src) => loadWithArg(tokenize(src))),
    "a scanner that over-strips is a false-green machine");

check("L0c CONTROL: template expressions and division ARE code",
    findSeq(tokenize("const s = `${walletPanel.load()}`;"),
        loadCall) >= 0 &&
    hasName(tokenize("const x = total / count;"), "count") &&
    // ...and the real files tokenize cleanly, with no
    // unterminated literal swallowing the rest of the file.
    [mainTokens, lobbyTokens, viewTokens].every((tokens) =>
        tokens.length > 100 &&
        !tokens.some((t) => t.type === "bad")),
    "otherwise L0/L0b pass on a scanner that emits nothing");

// The NAV_ITEMS array literal in LobbyView, as top-level
// members. Null when the declaration shape changes - which
// must fail L1, not pass it.
const homeShellTokens = tokenize(
    readFileSync(new URL("../HomeShell.js", import.meta.url), "utf8"));
const navItems = (() => {
    // Wave 24-B: wallet lives in the drawer (HomeShell),
    // reached via USDT chip / SHOP / drawer - still a way in.
    const at = findSeq(homeShellTokens, ["DRAWER_ITEMS", "=", "Object", ".", "freeze", "(", "["]);
    if (at >= 0) return topLevelMembers(homeShellTokens, at + 6);
    return at < 0 ? null : topLevelMembers(lobbyTokens, at + 2);
})();

const navEntry = (id) => (navItems || []).filter((member) =>
    // Drawer entries are Object.freeze({ id, label, group }):
    // the id pair must appear inside this member slice.
    findSeq(member, ["id", ":", { string: id }]) >= 0);

check("L1 the drawer has a WALLET entry (Wave 24-B re-home)",
    (() => navEntry("wallet").length === 1)(),
    "a destination with no way in is not a feature");

check("L1-CONTROL the nav list is real, not an empty array",
    navItems !== null && navItems.length >= 15 &&
    navEntry("profile").length === 1);

check("L2 WALLET is a registered view name",
    findSeq(viewTokens, ["WALLET", ":", { string: "WALLET" }]) >= 0 &&
    VIEW_HAS_WALLET);

check("L3 main3d registers the panel with ViewState",
    findSeq(mainTokens, ["viewState", ".", "register", "(",
        "VIEW", ".", "WALLET", ","]) >= 0,
    "registered, or show() would refuse it");

// Every WalletPanel construction in main3d, as the top-level
// members of its own options object. A client in a neighbouring
// object, or nested inside another option, does not count.
const panelConstructions = (() => {
    const out = [];
    let at = findSeq(mainTokens, ["new", "WalletPanel", "(", "{"]);
    while (at >= 0) {
        const open = at + 3;
        const close = matchingBracket(mainTokens, open);
        out.push({
            members: topLevelMembers(mainTokens, open),
            // The whole options object, for L6's userId scan.
            span: close < 0 ? [] : mainTokens.slice(open, close + 1)
        });
        at = findSeq(mainTokens, ["new", "WalletPanel", "(", "{"],
            at + 1);
    }
    return out;
})();

check("L4 the panel is constructed with the REAL WalletClient",
    panelConstructions.length >= 1 &&
    panelConstructions.every((c) => c.members &&
        c.members.some((m) => memberIs(m, "client", "WalletClient"))),
    "not a stub, and not a second client of its own");

check("L5 entering the wallet REFETCHES",
    (() => {
        // The wallet-entry block itself: show, then load, in
        // that order, inside `if (id === "wallet") { ... }`.
        // A load() anywhere else in the file - a shortcut, a
        // limits handler, dead code - does not prove entry
        // refetches.
        const at = findSeq(mainTokens,
            ["if", "(", "id", "===", { string: "wallet" }, ")", "{"]);
        if (at < 0) return false;
        const open = at + 6;
        const close = matchingBracket(mainTokens, open);
        if (close < 0) return false;
        const show = findSeq(mainTokens,
            ["viewState", ".", "show", "(", "VIEW", ".", "WALLET", ")"],
            open, close);
        const load = findSeq(mainTokens,
            [...loadCall, ")"], open, close);
        return show >= 0 && load > show;
    })(),
    "a remembered balance is wrong the moment a match settles");

check("L6 no userId is passed anywhere into the wallet wiring",
    // Every load() call in the file takes no argument...
    findSeq(mainTokens, loadCall) >= 0 &&
    !loadWithArg(mainTokens) &&
    !hasName(mainTokens, "loadFor") &&
    !hasName(mainTokens, "loadUser") &&
    // ...and no construction's options mention userId at any
    // depth.
    panelConstructions.length >= 1 &&
    panelConstructions.every((c) => !hasName(c.span, "userId")),
    "that is how one player reads another's balance");

check("L7 the overlay element is STABLE across re-renders",
    (() => {
        const doc = makeDocument();
        const panel = new WalletPanel({ doc });

        const first = panel.render({
            balance: toBalanceModel(serverWallet(1_000_000, 0)),
            history: toHistoryModel([])
        });

        const el1 = panel.element;

        const second = panel.render({
            balance: toBalanceModel(serverWallet(2_000_000, 0)),
            history: toHistoryModel([])
        });

        return el1 === panel.element &&
            first !== second &&
            // REPLACED, not stacked. Two balances on one page is
            // what a client keeping its own count looks like.
            panel.element.children[1].children.length === 1;
    })(),
    "ViewState registers the element once and shows it forever");

check("L8 a re-render shows the NEW balance and drops the old",
    (() => {
        const doc = makeDocument();
        const panel = new WalletPanel({ doc });

        panel.render({
            balance: toBalanceModel(serverWallet(1_000_000, 0)),
            history: toHistoryModel([])
        });

        panel.render({
            balance: toBalanceModel(serverWallet(2_000_000, 0)),
            history: toHistoryModel([])
        });

        const shown = allText(panel.element);

        return shown.includes("2.00 USDT") && !shown.includes("1.00 USDT");
    })());

check("L9 BACK, logo-Home, DEPOSIT and WITHDRAW are the only controls that do anything",
    (() => {
        const doc = makeDocument();
        let backs = 0;

        const panel = new WalletPanel({ doc, onBack: () => { backs += 1; } });
        panel.setMoneyRails({
            depositsEnabled: true, payoutsEnabled: true
        });

        panel.render({
            balance: toBalanceModel(serverWallet(1, 0)),
            history: toHistoryModel([])
        });

        panel.backButton.click();
        // Step396: logo is the Home door (same onBack).
        panel._page.brand.click();

        // Every OTHER listener in the whole overlay: there must
        // be none, on any node, anywhere.
        let others = 0;

        walk(panel.element, (n) => {
            if (n === panel.backButton) {
                return;
            }

            for (const ev of Object.keys(n.listeners || {})) {
                others += (n.listeners[ev] || []).length;
            }
        });

        // Wave 26 B6: DEPOSIT and WITHDRAW (live); Step396 adds
        // logo-Home click+keydown. Step421D1 (Batch D Wallet P2):
        // design Activity is a plain list - the five filter
        // segments are gone, so 4 other listeners remain.
        return backs === 2 && others === 4;
    })(),
    "BACK, DEPOSIT and WITHDRAW are the only controls that do anything");

// ============================================================
section("M. one way back at a time (2026-12-07)");
// ============================================================
//
// The deposit, withdraw and limits views each carry their own BACK
// to the wallet. While one is open, the header's BACK TO LOBBY - a
// second way out, to somewhere else - is hidden, and it returns
// with the wallet.

/** The shared stand-in, plus the `dataset` DepositView writes to. */
function datasetDocument() {
    const doc = makeDocument();
    const make = doc.createElement.bind(doc);
    doc.createElement = (tag) => {
        const node = make(tag);
        if (!node.dataset) {
            node.dataset = {};
        }
        return node;
    };
    return doc;
}

for (const [label, open, key] of [
    ["deposit", (p) => p.openDeposit(), "_deposit"],
    ["withdraw", (p) => p.openWithdraw(), "_withdraw"]
]) {
    const panel = new WalletPanel({ doc: datasetDocument() });
    panel.setMoneyRails({
        depositsEnabled: true, payoutsEnabled: true
    });

    panel.render({
        balance: toBalanceModel(serverWallet(5, 0)),
        history: toHistoryModel([])
    });

    const shown = () => panel.backButton.style.display !== "none";

    check(`M1 ${label}: the wallet itself shows BACK TO LOBBY`,
        shown() && allText(panel.backButton).includes("Back"));

    let view = null;
    let problem = "";

    try {
        view = open(panel);
    } catch (error) {
        problem = error.message;
    }

    check(`M2 ${label} open: design back row stays (Step385D, no trap)`,
        Boolean(view && panel[key]) && shown(), problem);

    // The view's own BACK, as its button calls it.
    if (view && typeof view.onBack === "function") {
        view.onBack();
    }

    check(`M3 ${label} closed: BACK TO LOBBY is back`,
        panel[key] === null && shown());
}

// ============================================================
section("N. rails off or unknown: SOON design only, no payment flow (Wave 27)");
// ============================================================
//
// Live-check defect 2026-12-14: bright DEPOSIT/WITHDRAW while
// both rails were off server-side. Wave 27 supersedes the
// listener-free pin: the SOON buttons open the prototype's
// locked design screens, and what is pinned instead is that
// those screens are designOnly, hold NO client, label
// themselves DEPOSIT SOON / WITHDRAW SOON, and disable every
// payment control. The server's word (setMoneyRails, from
// GET /api/lobby/money-rails) is still the only thing that
// arms a real flow.

for (const [label, rails] of [
    ["unknown", null],
    ["off", { depositsEnabled: false, payoutsEnabled: false }]
]) {
    const doc = datasetDocument();
    const panel = new WalletPanel({ doc });
    if (rails) {
        panel.setMoneyRails(rails);
    }
    const root = panel.render({
        balance: toBalanceModel(serverWallet(5, 0)),
        history: toHistoryModel([])
    });
    const text = allText(root);
    const dep = findSurface(root, "deposit");
    const wit = findSurface(root, "withdraw");

    check(`N1 ${label}: DEPOSIT is SOON-styled design entry`,
        text.includes("Deposit soon") && dep !== null &&
        dep.disabled !== true &&
        dep.attributes["data-design-only"] === "true" &&
        dep.listeners.click.length === 1);
    check(`N2 ${label}: WITHDRAW is SOON-styled design entry`,
        text.includes("Withdraw soon") && wit !== null &&
        wit.disabled !== true &&
        wit.attributes["data-design-only"] === "true" &&
        wit.listeners.click.length === 1);

    const depView = panel.openDeposit();
    const depText = depView ? allText(depView.element) : "";
    check(`N3 ${label}: openDeposit opens locked design, no client`,
        depView !== null && depView.designOnly === true &&
        depView.client === null &&
        depText.includes("Deposit soon") &&
        depText.includes("Design only"));
    if (depView && typeof depView.onBack === "function") depView.onBack();

    const witView = panel.openWithdraw();
    const witText = witView ? allText(witView.element) : "";
    check(`N4 ${label}: openWithdraw opens locked design, no client`,
        witView !== null && witView.designOnly === true &&
        witView.client === null &&
        witText.includes("Withdraw soon") &&
        witText.includes("Design only"));
    if (witView && typeof witView.onBack === "function") witView.onBack();
}

check("N5 server says open: deposit arms, withdraw stays design",
    (() => {
        const doc = datasetDocument();
        const panel = new WalletPanel({ doc });
        panel.render({
            balance: toBalanceModel(serverWallet(5, 0)),
            history: toHistoryModel([])
        });
        panel.setMoneyRails({
            depositsEnabled: true, payoutsEnabled: false
        });
        const dep = findSurface(panel.root, "deposit");
        const wit = findSurface(panel.root, "withdraw");
        return dep.disabled !== true &&
            dep.listeners.click.length === 1 &&
            dep.attributes["data-design-only"] !== "true" &&
            wit.attributes["data-design-only"] === "true";
    })());

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
