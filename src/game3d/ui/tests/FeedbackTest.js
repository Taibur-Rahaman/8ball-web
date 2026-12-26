// ============================================================
// FEEDBACK + DESIGN TOKENS TEST
// ============================================================
//
// Two foundations, one suite, because they ship together and the
// second cannot render without the first.
//
// The assertions that matter most here are the NEGATIVE ones.
// This layer exists to be the single voice of everything that
// goes wrong on a real-money product, so the interesting
// questions are not "does it show text" but:
//
//   - can a caller get a blank screen out of it?          (D3)
//   - can a server string reach a player?                 (D5)
//   - can it name a figure it does not have?              (E2)
//   - can it invent a success nothing reported?           (C5)
//   - can adopting the tokens re-tune the product?        (A4)
//
// Run: node src/game3d/ui/tests/FeedbackTest.js

import { formatUsdt } from "../../../shared/money.js";

import {
    ensureStyle,
    ensureTokens,
    TOKENS_CSS,
    TOKEN_STYLE_ID
} from "../designTokens.js";

import Feedback, {
    FEEDBACK,
    TONE,
    insufficientBalanceText
} from "../Feedback.js";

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

function section(t) {
    console.log(`\n  -- ${t} --`);
}

console.log("\nFEEDBACK + DESIGN TOKENS\n");

// ------------------------------------------------------------
// A minimal DOM. Deliberately hand-rolled, matching the house
// style in LobbyViewTest and ViewStateTest - no jsdom dependency
// for a module that touches nine DOM methods.
//
// It carries classList and setAttribute, which the existing fakes
// do not, because Feedback uses both and a fake that quietly
// swallowed them would make every tone assertion below vacuous.
// ------------------------------------------------------------

function makeNode(tag) {

    const classes = new Set();

    return {
        tagName: String(tag).toUpperCase(),
        textContent: "",
        children: [],
        attrs: {},
        get className() {
            return [...classes].join(" ");
        },
        set className(v) {
            classes.clear();
            for (const c of String(v).split(/\s+/)) {
                if (c) { classes.add(c); }
            }
        },
        classList: {
            add: (...c) => c.forEach((x) => classes.add(x)),
            remove: (...c) => c.forEach((x) => classes.delete(x)),
            contains: (c) => classes.has(c)
        },
        setAttribute(k, v) { this.attrs[k] = String(v); },
        getAttribute(k) {
            return Object.prototype.hasOwnProperty.call(this.attrs, k)
                ? this.attrs[k]
                : null;
        },
        appendChild(c) {
            this.children.push(c);
            c.parentNode = this;
            return c;
        },
        removeChild(c) {
            this.children = this.children.filter((x) => x !== c);
            c.parentNode = null;
            return c;
        },
        parentNode: null
    };

}

function makeDocument() {

    const head = makeNode("head");

    return {
        head,
        byId: new Map(),
        createElement: (tag) => makeNode(tag),
        getElementById(id) { return this.byId.get(id) || null; },
        register(el) { this.byId.set(el.id, el); }
    };

}

/**
 * ensureStyle sets `style.id` and appends to head; this fake has
 * no live id index, so mirror it the way the real DOM would.
 */
function docWithStyleIndex() {

    const doc = makeDocument();
    const append = doc.head.appendChild.bind(doc.head);

    doc.head.appendChild = (el) => {
        const out = append(el);
        if (el.id) { doc.byId.set(el.id, el); }
        return out;
    };

    return doc;

}

const make = () => new Feedback({ document: docWithStyleIndex() });

// ============================================================
section("A. tokens");
// ============================================================

{
    const doc = docWithStyleIndex();

    check("A1 ensureStyle injects once and says so",
        ensureStyle(doc, "t-a1", ".x{}") === true &&
        doc.head.children.length === 1);

    check("A2 and is idempotent by id",
        ensureStyle(doc, "t-a1", ".x{}") === false &&
        doc.head.children.length === 1,
        String(doc.head.children.length));

    check("A3 a different id is a different sheet",
        ensureStyle(doc, "t-a3", ".y{}") === true &&
        doc.head.children.length === 2);
}

// ---- A4: THE VALUES ARE AN EXTRACTION, NOT A REDESIGN ----
//
// The whole safety claim of designTokens.js is that adopting it
// cannot change a pixel, because every literal was read out of a
// view that already ships it. If someone "improves" one of these
// hexes, the first view to adopt the tokens silently becomes a
// redesign. These are the values currently hard-coded across
// LobbyView, ProfileView, MatchResultView and six more.
for (const [name, value] of [
    ["--p3d-gold", "#e9c877"],
    ["--p3d-gold-bright", "#f0d79a"],
    ["--p3d-gold-deep", "#bf9a4e"],
    ["--p3d-prize", "#8fe3a8"]
]) {

    check(`A4 ${name} still equals the shipped ${value}`,
        new RegExp(`${name}:\\s*${value};`).test(TOKENS_CSS),
        "a token drifted from the value the views already render");

}

{
    const doc = docWithStyleIndex();

    ensureTokens(doc);

    check("A5 ensureTokens uses the shared id",
        doc.getElementById(TOKEN_STYLE_ID) !== null);

    check("A6 the sheet targets :root, so a view inherits without "
        + "opting in",
        /:root\s*\{/.test(TOKENS_CSS));

    check("A7 a second call is free",
        ensureTokens(doc) === false &&
        doc.head.children.length === 1);
}

check("A8 ensureStyle survives a document that cannot answer",
    ensureStyle(null, "x", ".a{}") === false &&
    ensureStyle({}, "x", ".a{}") === false,
    "a missing document must be inert, not a throw");

// ============================================================
section("B. the catalogue is complete");
// ============================================================

const REQUIRED = [
    "CONNECTING", "RECONNECTING", "OFFLINE",
    "WAITING_RESULT", "OPPONENT_DISCONNECTED", "MATCH_ABANDONED",
    "INSUFFICIENT_BALANCE", "BALANCE_UNAVAILABLE",
    "ROOM_UNAVAILABLE", "TOURNAMENT_FULL", "TOURNAMENT_CLOSED",
    "AUTO_MATCH_OFF", "BOT_FILL_ONLY", "MONEY_NOT_OPEN",
    "MAINTENANCE", "SERVER_ERROR"
];

for (const key of REQUIRED) {

    const entry = FEEDBACK[key];

    check(`B1 ${key} exists, with a tone and real copy`,
        Boolean(entry) &&
        Object.values(TONE).includes(entry.tone) &&
        typeof entry.text === "string" &&
        entry.text.trim().length > 0,
        JSON.stringify(entry));

}

check("B2 the catalogue is frozen - copy cannot be patched at "
    + "runtime from a response handler",
    Object.isFrozen(FEEDBACK) && Object.isFrozen(TONE));

// ============================================================
section("C. money and uncertainty persist");
// ============================================================

// A message about money that fades after four seconds is a
// message the player can miss, and "we do not know yet" must not
// quietly become "everything is fine".
for (const key of [
    "INSUFFICIENT_BALANCE", "BALANCE_UNAVAILABLE",
    "WAITING_RESULT", "OPPONENT_DISCONNECTED", "MATCH_ABANDONED",
    "RECONNECTING", "OFFLINE", "SERVER_ERROR"
]) {

    check(`C1 ${key} persists until something replaces it`,
        FEEDBACK[key].persist === true);

}

check("C2 WAITING_RESULT is BUSY, not OK - it claims no outcome",
    FEEDBACK.WAITING_RESULT.tone === TONE.BUSY);

check("C3 CONNECTING is BUSY, not an error - normal waiting must "
    + "not be coloured like a fault",
    FEEDBACK.CONNECTING.tone === TONE.BUSY);

check("C4 MAINTENANCE and SERVER_ERROR stayed separate - one "
    + "means come back, the other means try again",
    FEEDBACK.MAINTENANCE.text !== FEEDBACK.SERVER_ERROR.text);

// ---- C5: NO INVENTED SUCCESS ----
//
// Every catalogued state describes a problem or a wait. A generic
// "done" entry would be a success the client could show without
// the server having reported one, on a product where the server
// is authoritative for every shot and every settlement.
check("C5 not one catalogue entry is a success state",
    Object.values(FEEDBACK)
        .every((e) => e.tone !== TONE.OK),
    JSON.stringify(Object.entries(FEEDBACK)
        .filter(([, e]) => e.tone === TONE.OK)
        .map(([k]) => k)));

check("C6 MATCH_ABANDONED names no amount - where the money went "
    + "is the wallet's statement, from the server's record",
    !/\d/.test(FEEDBACK.MATCH_ABANDONED.text),
    FEEDBACK.MATCH_ABANDONED.text);

// ============================================================
section("D. rendering");
// ============================================================

{
    const fb = make();

    check("D0 it mounts nothing and shows nothing until told",
        fb.isVisible() === false && fb.currentKey() === null);

    fb.show("RECONNECTING");

    check("D1 show() renders the catalogue copy",
        fb.textEl.textContent === FEEDBACK.RECONNECTING.text,
        fb.textEl.textContent);

    check("D1b and marks it visible with the right tone",
        fb.isVisible() &&
        fb.el.classList.contains("p3d-feedback--warn") &&
        fb.currentKey() === "RECONNECTING");

    fb.show("OFFLINE");

    check("D2 a second state replaces the first tone, not adds to "
        + "it",
        fb.el.classList.contains("p3d-feedback--error") &&
        !fb.el.classList.contains("p3d-feedback--warn"),
        fb.el.className);
}

// ---- D3: AN UNKNOWN KEY IS NEVER A BLANK SCREEN ----
{
    const fb = make();

    fb.show("NOT_A_REAL_KEY");

    check("D3 an unknown key falls back to SERVER_ERROR",
        fb.currentKey() === "SERVER_ERROR" &&
        fb.textEl.textContent === FEEDBACK.SERVER_ERROR.text,
        fb.textEl.textContent);

    check("D3b and never renders the key itself",
        !fb.textEl.textContent.includes("NOT_A_REAL_KEY"));
}

{
    const fb = make();

    fb.show("CONNECTING");
    fb.clear();

    check("D4 clear() hides and forgets",
        fb.isVisible() === false &&
        fb.currentKey() === null &&
        fb.textEl.textContent === "");
}

// ---- D5: THE OVERRIDE IS NARROW ON PURPOSE ----
//
// show() takes a key, not a sentence, so a raw server message
// cannot reach a player. The one override path is opt-in and is
// there for parameterised copy (the shortfall), not for piping
// through an API body.
{
    const fb = make();

    fb.show("INSUFFICIENT_BALANCE", { text: "  " });

    check("D5 a blank override falls back to catalogue copy",
        fb.textEl.textContent ===
            FEEDBACK.INSUFFICIENT_BALANCE.text);

    fb.showMessage("");

    check("D5b showMessage('') clears rather than showing an "
        + "empty banner",
        fb.isVisible() === false);

    fb.showMessage("STARTER table", TONE.INFO);

    check("D5c showMessage renders product-owned text with no "
        + "catalogue key",
        fb.textEl.textContent === "STARTER table" &&
        fb.currentKey() === null);
}

{
    const fb = make();

    check("D6 it announces itself to assistive tech",
        fb.element.getAttribute("role") === "status" &&
        fb.element.getAttribute("aria-live") === "polite");

    check("D6b and the decorative dot is hidden from it",
        fb.dot.getAttribute("aria-hidden") === "true");
}

{
    const fb = make();

    fb.show("OFFLINE");
    fb.destroy();

    check("D7 destroy() detaches nothing it never mounted, and "
        + "does not throw",
        fb.element.parentNode === null);
}

// ============================================================
section("E. the shortfall is never invented");
// ============================================================

// StakeConfig.canAfford() answers yes, no, or CANNOT SAY, and
// StakeConfigTest C8 pins that third answer for exactly these
// shapes. A wallet whose balance failed to load is "cannot say",
// not zero - so none of these may produce a figure.
for (const unknown of [
    null, undefined, NaN, "48", 1.5, 0, -1, Infinity
]) {

    check(`E1 shortfall ${String(unknown)} names no figure`,
        insufficientBalanceText(unknown) ===
            FEEDBACK.INSUFFICIENT_BALANCE.text,
        insufficientBalanceText(unknown));

}

{
    const short = 2 * 1_000_000;
    const text = insufficientBalanceText(short);

    check("E2 a real shortfall IS named, in the lobby's own "
        + "format",
        text.includes(formatUsdt(short)) &&
        text !== FEEDBACK.INSUFFICIENT_BALANCE.text,
        text);

    check("E2b non-vacuity - the formatter produced something to "
        + "look for",
        formatUsdt(short).length > 0 &&
        formatUsdt(short) !== "—",
        formatUsdt(short));
}

// ============================================================
section("F. the fake DOM is not lying");
// ============================================================
//
// Every tone assertion above reads classList through this fake.
// If the fake accepted classes and reported nothing, section D
// would pass against a component that renders nothing at all.

{
    const n = makeNode("div");

    n.classList.add("a", "b");

    check("F1 the fake records classes",
        n.classList.contains("a") && n.classList.contains("b"));

    n.classList.remove("a");

    check("F2 and removes them",
        !n.classList.contains("a") && n.classList.contains("b"));

    n.setAttribute("role", "status");

    check("F3 and round-trips attributes",
        n.getAttribute("role") === "status" &&
        n.getAttribute("missing") === null);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
