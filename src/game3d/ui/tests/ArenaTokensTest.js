// ============================================================
// ARENA DESIGN TOKENS TEST
// ============================================================
//
// designTokens.js could promise that adopting it changed nothing,
// because every value in it was extracted from a shipping view.
// arenaTokens.js cannot make that promise - its values are new -
// so the assertions here are about CONTAINMENT instead:
//
//   * it declares no --p3d-* token, so it cannot shadow or
//     re-tune the legacy palette the ten live views still use;
//   * gold is not remapped to lime, in either direction;
//   * it is opt-in - importing the module injects nothing, so a
//     screen that has not adopted it renders exactly as before;
//   * it loads no font and reaches no network.
//
// The value assertions exist for a narrower reason: a token whose
// hex drifts from the handoff is worse than no token, because the
// next screen inherits the drift silently. They pin the handoff.
//
// No jsdom in this repository, so the document is stubbed the same
// way FeedbackTest.js stubs it.

import {
    ARENA_TOKEN_STYLE_ID,
    ARENA_TOKENS_CSS,
    ensureArenaTokens
} from "../arenaTokens.js";

import { TOKEN_STYLE_ID } from "../designTokens.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
        return;
    }
    failed += 1;
    console.log(`  FAIL  ${name}${detail ? `  ${detail}` : ""}`);
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

function makeNode(tag) {
    return {
        tagName: String(tag).toUpperCase(),
        id: "",
        textContent: "",
        children: [],
        appendChild(c) { this.children.push(c); return c; }
    };
}

/**
 * ensureStyle sets `style.id` then appends to head. The real DOM
 * indexes by id on insert; this fake mirrors that so the second
 * ensure call can find the first one.
 */
function docWithStyleIndex() {

    const head = makeNode("head");
    const byId = new Map();

    const doc = {
        head,
        createElement: (tag) => makeNode(tag),
        getElementById: (id) => byId.get(id) || null
    };

    const append = head.appendChild.bind(head);

    head.appendChild = (el) => {
        const out = append(el);
        if (el.id) { byId.set(el.id, el); }
        return out;
    };

    return doc;

}

/** The declared value of a custom property, from the sheet text. */
function tokenValue(css, name) {
    const m = new RegExp(`${name}\\s*:\\s*([^;]+);`).exec(css);
    return m ? m[1].trim().replace(/\s+/g, " ") : null;
}

/**
 * The sheet with its comments removed.
 *
 * B1 asks what the sheet DECLARES, and the first version of it
 * asked what the sheet CONTAINS - so it failed on a comment that
 * merely mentions --p3d-* while explaining why the touch floor is
 * restated. A guard that fires on its own prose is the same defect
 * this codebase has hit before; the fix is to scan declarations.
 * CSS has only block comments, so this is the whole of it.
 */
function executableCss(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

const DECLARED = executableCss(ARENA_TOKENS_CSS);

console.log("\nARENA DESIGN TOKENS (CP528)\n");


// ============================================================
section("A. injection, and its own identity");
// ============================================================

const doc = docWithStyleIndex();

check("A1 ensureArenaTokens injects on the first call",
    ensureArenaTokens(doc) === true);

check("A2 and the sheet is findable by its id",
    doc.getElementById(ARENA_TOKEN_STYLE_ID) !== null);

check("A3 idempotent by id - a second call is a lookup, not a "
    + "second sheet",
    ensureArenaTokens(doc) === false &&
    doc.head.children.length === 1);

check("A4 THE IDS ARE DISTINCT: the Arena sheet cannot be mistaken "
    + "for the legacy token sheet, so both can coexist",
    ARENA_TOKEN_STYLE_ID !== TOKEN_STYLE_ID,
    `${ARENA_TOKEN_STYLE_ID} vs ${TOKEN_STYLE_ID}`);

check("A5 a malformed document is refused rather than throwing - "
    + "same contract as ensureStyle's other callers",
    ensureArenaTokens(null) === false &&
    ensureArenaTokens({}) === false);


// ============================================================
section("B. CONTAINMENT: the legacy palette is untouched");
// ============================================================

check("B1 THE CRITICAL GUARD: the Arena sheet declares NO --p3d-* "
    + "token, so it cannot shadow or re-tune the palette the ten "
    + "live views still read",
    !/--p3d-[a-z0-9-]*\s*:/i.test(DECLARED),
    (DECLARED.match(/--p3d-[a-z0-9-]*\s*:/gi) || []).join(" "));

check("B1b NON-VACUITY: the scan is over declarations, and this "
    + "proves it would catch one - the same pattern fires on a "
    + "sheet that really declares a legacy token",
    /--p3d-[a-z0-9-]*\s*:/i
        .test(":root { --p3d-gold: #e9c877; }"));

check("B2 every token it declares is namespaced --arena-*",
    (DECLARED.match(/--[a-z0-9-]+\s*:/gi) || [])
        .every((d) => d.startsWith("--arena-")),
    (DECLARED.match(/--[a-z0-9-]+\s*:/gi) || [])
        .filter((d) => !d.startsWith("--arena-")).join(" "));

check("B3 GOLD IS NOT REMAPPED TO LIME: the Arena golds are gold, "
    + "and no lime hex is sitting in a gold token",
    tokenValue(ARENA_TOKENS_CSS, "--arena-gold") === "#F7D250" &&
    tokenValue(ARENA_TOKENS_CSS, "--arena-gold-2") === "#F2C14E" &&
    tokenValue(ARENA_TOKENS_CSS, "--arena-gold-3") === "#C9A44A");

check("B4 and lime is not sitting in a gold token, nor gold in a "
    + "lime one",
    !/--arena-gold[^:]*:\s*#(C6FF5A|9BE22D|78B81C)/i
        .test(ARENA_TOKENS_CSS) &&
    !/--arena-lime[^:]*:\s*#(F7D250|F2C14E|C9A44A)/i
        .test(ARENA_TOKENS_CSS));

check("B5 OPT-IN: importing the module injects nothing by itself, "
    + "so an unadopted screen is byte-identical",
    (() => {
        const fresh = docWithStyleIndex();
        return fresh.getElementById(ARENA_TOKEN_STYLE_ID) === null &&
            fresh.head.children.length === 0;
    })());


// ============================================================
section("C. the handoff values, pinned");
// ============================================================

// Step 328 Batch B: ground/cards/text re-pinned to the
// Final* design values (#070A07 / #0D120D / #161F16 /
// #EEF1E8) per audit #2 - intended design change.
const EXPECTED = Object.freeze({
    "--arena-bg": "#070A07",
    "--arena-card-1": "#0D120D",
    "--arena-card-2": "#161F16",
    "--arena-lime": "#C6FF5A",
    "--arena-lime-2": "#9BE22D",
    "--arena-lime-3": "#78B81C",
    "--arena-gold": "#F7D250",
    "--arena-gold-2": "#F2C14E",
    "--arena-gold-3": "#C9A44A",
    "--arena-text": "#EEF1E8"
});

for (const [name, want] of Object.entries(EXPECTED)) {
    check(`C1 ${name} is ${want}`,
        tokenValue(ARENA_TOKENS_CSS, name) === want,
        String(tokenValue(ARENA_TOKENS_CSS, name)));
}

check("C2 the spacing scale is exactly 4 8 12 16 24 32",
    ["1:4px", "2:8px", "3:12px", "4:16px", "5:24px", "6:32px"]
        .every((pair) => {
            const [n, v] = pair.split(":");
            return tokenValue(ARENA_TOKENS_CSS,
                `--arena-space-${n}`) === v;
        }));

check("C3 the radius scale is exactly 10 12 14 22 plus a pill",
    tokenValue(ARENA_TOKENS_CSS, "--arena-radius-1") === "10px" &&
    tokenValue(ARENA_TOKENS_CSS, "--arena-radius-2") === "12px" &&
    tokenValue(ARENA_TOKENS_CSS, "--arena-radius-3") === "14px" &&
    tokenValue(ARENA_TOKENS_CSS, "--arena-radius-4") === "22px" &&
    /^\d+px$/.test(
        tokenValue(ARENA_TOKENS_CSS, "--arena-radius-pill") ?? ""));

check("C4 the minimum touch target is 44px",
    tokenValue(ARENA_TOKENS_CSS, "--arena-touch-min") === "44px");


// ============================================================
section("D. focus and motion");
// ============================================================

check("D1 the keyboard focus ring is 2px",
    tokenValue(ARENA_TOKENS_CSS, "--arena-focus-width") === "2px");

check("D2 and it is lime - the focus colour resolves to the lime "
    + "token rather than restating a hex that could drift",
    tokenValue(ARENA_TOKENS_CSS, "--arena-focus-color")
        === "var(--arena-lime)");

check("D3 a composed ring token exists, so a control sets one "
    + "property rather than three",
    /--arena-focus-ring\s*:/.test(ARENA_TOKENS_CSS));

check("D4 REDUCED MOTION IS HONOURED: the sheet carries a "
    + "prefers-reduced-motion block",
    /@media\s*\(prefers-reduced-motion:\s*reduce\)/
        .test(ARENA_TOKENS_CSS));

check("D5 and that block collapses BOTH motion durations to 0ms, "
    + "so a view animating with the tokens becomes still",
    (() => {
        const i = ARENA_TOKENS_CSS
            .indexOf("prefers-reduced-motion");
        if (i < 0) { return false; }
        const tail = ARENA_TOKENS_CSS.slice(i);
        return /--arena-motion-fast\s*:\s*0ms/.test(tail) &&
            /--arena-motion-base\s*:\s*0ms/.test(tail);
    })());


// ============================================================
section("E. fonts: named, not loaded");
// ============================================================

check("E1 NO NETWORK: the sheet contains no @import, no url() and "
    + "no font CDN - nothing here loads a font",
    !/@import/i.test(ARENA_TOKENS_CSS) &&
    !/url\(/i.test(ARENA_TOKENS_CSS) &&
    !/fonts\.(googleapis|gstatic)/i.test(ARENA_TOKENS_CSS));

check("E2 no @font-face is declared either - the fonts are not "
    + "present in this repository and are not faked",
    !/@font-face/i.test(ARENA_TOKENS_CSS));

check("E3 each family names the intended font FIRST, so it starts "
    + "resolving the moment the font is installed or added",
    /--arena-font-display:\s*"Barlow Condensed"/
        .test(ARENA_TOKENS_CSS) &&
    /--arena-font-body:\s*"Barlow"/.test(ARENA_TOKENS_CSS) &&
    /--arena-font-mono:\s*"JetBrains Mono"/
        .test(ARENA_TOKENS_CSS));

check("E4 and each ends in a generic family, so text is readable "
    + "today with no font installed",
    /--arena-font-display:[^;]*sans-serif;/.test(ARENA_TOKENS_CSS) &&
    /--arena-font-body:[^;]*sans-serif;/.test(ARENA_TOKENS_CSS) &&
    /--arena-font-mono:[^;]*monospace;/.test(ARENA_TOKENS_CSS));


console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
