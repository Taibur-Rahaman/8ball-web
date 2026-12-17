// ============================================================
// CP309-B - MOBILE CONTROL SAFETY
// ============================================================
//
// Three presentation defects found by the CP309-A read-only audit,
// each provable without a browser:
//
//   A. the english tip was placed with a hard-coded 50px offset
//      against a widget that is 78px wide at the mobile
//      breakpoint, so a full-magnitude offset drew the dot
//      OUTSIDE the ball;
//   B. `.p3d-hidden` set opacity alone, so a hidden control kept
//      its pointer target and swallowed taps over other screens;
//   C. the tournament button was pinned top-left, inside the band
//      the centred player cards occupy at mobile widths.
//
// ---- WHAT THIS FILE CAN AND CANNOT PROVE ----
//
// Section A runs the REAL CueBallEnglishUI against a DOM shim, so
// it proves the arithmetic the widget actually performs.
//
// Sections B and C read the REAL stylesheet text out of the
// modules and parse it. That proves the rule exists, that it is
// scoped as intended, and - for C - that the declared offsets
// satisfy the clearance arithmetic. It does NOT prove rendered
// pixels: no layout engine runs here, so nothing in this file
// stands in for the browser measurement CP309 still owes.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../../..");

const readSource = (rel) =>
    fs.readFileSync(path.join(ROOT, rel), "utf8");

const ENGLISH_SRC = "src/game3d/ui/CueBallEnglishUI.js";
const POWER_SRC = "src/game3d/ui/AimPowerUI.js";
const HUD_SRC = "src/game3d/ui/GameplayHUD.js";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.error(`  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
    }
}

// ------------------------------------------------------------
// DOM shim
// ------------------------------------------------------------
//
// Hand-rolled and tiny, matching the approach TouchAimTest
// already uses, so the suite keeps its no-jsdom property. Only
// the surface CueBallEnglishUI touches is implemented.

function makeElement(rect) {

    const classes = new Set();

    const el = {
        style: {},
        children: [],
        listeners: {},
        _rect: rect || {
            left: 0, top: 0, width: 0, height: 0,
            right: 0, bottom: 0
        },
        classList: {
            add: (c) => classes.add(c),
            remove: (c) => classes.delete(c),
            contains: (c) => classes.has(c),
            toggle: (c, on) => {
                const want = on === undefined ? !classes.has(c) : !!on;
                if (want) {
                    classes.add(c);
                } else {
                    classes.delete(c);
                }
                return want;
            }
        },
        appendChild(child) {
            el.children.push(child);
            return child;
        },
        addEventListener(type, fn) {
            el.listeners[type] = fn;
        },
        removeEventListener() {},
        setAttribute() {},
        setPointerCapture() {},
        releasePointerCapture() {},
        getBoundingClientRect: () => el._rect
    };

    Object.defineProperty(el, "className", {
        get: () => [...classes].join(" "),
        set: (v) => {
            classes.clear();
            String(v).split(/\s+/).filter(Boolean)
                .forEach((c) => classes.add(c));
        }
    });

    return el;

}

const previousGlobals = {
    window: globalThis.window,
    document: globalThis.document
};

globalThis.window = makeElement();
globalThis.document = {
    head: makeElement(),
    // Non-null so ensureStyle() treats the sheet as injected and
    // does not need a real <head>.
    getElementById: () => ({}),
    createElement: () => makeElement(),
    addEventListener() {},
    removeEventListener() {}
};

// Imported AFTER the globals exist: the module captures
// `typeof document` at construction time.
const { default: CueBallEnglishUI } =
    await import("../CueBallEnglishUI.js");

/** Builds the real widget with `size` x `size` layout. */
function buildWidget(size) {

    const ui = new CueBallEnglishUI(makeElement());

    ui.root._rect = {
        left: 0, top: 0, width: size, height: size,
        right: size, bottom: size
    };

    return ui;

}

/** "translate(12px, -3px)" -> { x: 12, y: -3 } */
function parseTranslate(transform) {

    const m = /translate\(\s*(-?[\d.]+)px\s*,\s*(-?[\d.]+)px\s*\)/
        .exec(String(transform));

    return m ? { x: Number(m[1]), y: Number(m[2]) } : null;

}

/**
 * The body of the first rule matching `selector` at or after
 * `from`. Lets a test look inside the mobile media query by
 * passing its index.
 */
function ruleBlock(css, selector, from = 0) {

    const at = css.indexOf(selector, from);

    if (at < 0) {
        return null;
    }

    const open = css.indexOf("{", at);
    const close = css.indexOf("}", open);

    return open < 0 || close < 0 ? null : css.slice(open + 1, close);

}

console.log("\nMOBILE CONTROL SAFETY (CP309-B)\n");


// ============================================================
console.log("  -- A. mobile english geometry --");
// ============================================================

{
    check("A0 the widget constructs against the DOM shim",
        buildWidget(78).available === true);

    const mobile = buildWidget(78);

    mobile.x = 1;
    mobile.y = 0;
    mobile._render();

    const m = parseTranslate(mobile.tip.style.transform);

    check("A1 full right english translates by the MOBILE radius "
        + "(39px), not the old hard-coded 50px",
        m !== null && m.x === 39,
        JSON.stringify(mobile.tip.style.transform));

    const desktop = buildWidget(96);

    desktop.x = 1;
    desktop.y = 0;
    desktop._render();

    const d = parseTranslate(desktop.tip.style.transform);

    check("A2 full right english translates by the DESKTOP radius "
        + "(48px), preserving desktop geometry to within the 2px "
        + "overhang the old constant produced",
        d !== null && d.x === 48,
        JSON.stringify(desktop.tip.style.transform));

    check("A3 the two breakpoints no longer share one constant",
        m !== null && d !== null && m.x !== d.x);
}

{
    // The property that failed before: 50 > 39.
    let allInside = true;
    let worst = "";

    for (const size of [78, 96, 64, 120]) {

        const ui = buildWidget(size);
        const radius = size / 2;

        const cases = [
            [1, 0], [-1, 0], [0, 1], [0, -1],
            [Math.SQRT1_2, Math.SQRT1_2],
            [-Math.SQRT1_2, Math.SQRT1_2],
            [Math.SQRT1_2, -Math.SQRT1_2],
            [-Math.SQRT1_2, -Math.SQRT1_2],
            [0, 0]
        ];

        for (const [x, y] of cases) {

            ui.x = x;
            ui.y = y;
            ui._render();

            const p = parseTranslate(ui.tip.style.transform);
            const dist = p ? Math.hypot(p.x, p.y) : Infinity;

            if (!(dist <= radius + 1e-6)) {
                allInside = false;
                worst = `size ${size} offset (${x},${y}) -> `
                    + `|${dist.toFixed(2)}| > r${radius}`;
            }

        }

    }

    check("A4 at every widget size, a full-magnitude offset in "
        + "any of eight directions keeps the tip centre inside "
        + "the drawn ball",
        allInside, worst);
}

{
    const size = 78;
    const ui = buildWidget(size);
    const radius = size / 2;

    // _offsetAt divides by this same radius, so a pointer at a
    // known distance from centre must render back to it.
    const offset = ui._offsetAt(size / 2 + 20, size / 2);

    ui.x = offset.x;
    ui.y = offset.y;
    ui._render();

    const p = parseTranslate(ui.tip.style.transform);

    check("A5 rendering is the exact inverse of the input "
        + "mapping: a pointer 20px from centre renders back at 20px",
        p !== null && Math.abs(p.x - 20) < 1e-6,
        p ? String(p.x) : "unparseable");

    check("A6 the normalised value itself is unchanged by this fix",
        Math.abs(offset.x - 20 / radius) < 1e-9);
}

{
    const ui = buildWidget(78);

    ui.x = 0.5;
    ui.y = -0.25;
    ui._render();

    check("A7 _render does not write back into the SEMANTIC "
        + "english values - the server payload is built from these",
        ui.x === 0.5 && ui.y === -0.25);

    ui.reset();

    check("A8 reset still centres both axes",
        ui.x === 0 && ui.y === 0);
}

{
    // width/height 0 is what a headless construction reports.
    const ui = buildWidget(0);

    ui.x = 1;
    ui.y = 0;
    ui._render();

    const p = parseTranslate(ui.tip.style.transform);

    check("A9 with no layout to measure it falls back to the "
        + "desktop radius rather than collapsing onto the centre",
        p !== null && p.x === 48,
        p ? String(p.x) : "unparseable");
}

{
    const src = readSource(ENGLISH_SRC);

    check("A10 the hard-coded `this.x * 50` is gone",
        !/const\s+px\s*=\s*this\.x\s*\*\s*50\b/.test(src));

    check("A11 the hard-coded `-this.y * 50` is gone",
        !/const\s+py\s*=\s*-this\.y\s*\*\s*50\b/.test(src));

    check("A12 the translate is built from a measured radius",
        /this\.x\s*\*\s*radius/.test(src)
        && /-this\.y\s*\*\s*radius/.test(src));

    // The METHOD body, located by its definition (four-space
    // indent + brace), not by the first call site.
    // Comments stripped: the explanatory note inside _render
    // names normaliseTipOffset, and matching prose instead of
    // code is how the first version of this assertion failed.
    const renderBody = src.slice(src.indexOf("\n    _render() {"))
        .split("\n    }")[0]
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");

    check("A13 normaliseTipOffset still owns the clamp",
        /normaliseTipOffset/.test(src)
        && /normaliseTipOffset/.test(
            src.slice(src.indexOf("\n    _offsetAt("))
                .split("\n    }")[0]));

    check("A14 the renderer does no clamping of its own - the "
        + "range logic did not migrate into presentation",
        !/Math\.(min|max)\s*\(/.test(renderBody)
        && !/normaliseTipOffset/.test(renderBody),
        renderBody.replace(/\s+/g, " ").slice(0, 100));
}


// ============================================================
console.log("\n  -- B. hidden controls must not capture pointers --");
// ============================================================

{
    const css = readSource(ENGLISH_SRC);
    const block = ruleBlock(css, ".p3d-english.p3d-hidden");

    check("B1 a compound `.p3d-english.p3d-hidden` rule exists",
        block !== null);

    check("B2 it sets pointer-events: none",
        block !== null && /pointer-events\s*:\s*none/.test(block));

    check("B3 it still sets opacity: 0, so nothing became visible",
        block !== null && /opacity\s*:\s*0/.test(block));

    const interactive = ruleBlock(css, ".p3d-english--interactive {");

    check("B4 the interactive rule still grants pointer-events: "
        + "auto - the fix did not disable the control",
        interactive !== null
        && /pointer-events\s*:\s*auto/.test(interactive));

    // (0,2,0) beats (0,1,0) wherever it is declared, so the
    // outcome no longer depends on source order.
    check("B5 the bare single-class `.p3d-hidden { opacity: 0 }` "
        + "form is gone, so the win is by SPECIFICITY not order",
        !/\.p3d-hidden\s*\{\s*opacity:\s*0;?\s*\}/.test(css));
}

{
    const css = readSource(POWER_SRC);
    const block = ruleBlock(css, ".p3d-power.p3d-hidden");

    check("B6 the power meter carries the same compound rule",
        block !== null);

    check("B7 it sets pointer-events: none",
        block !== null && /pointer-events\s*:\s*none/.test(block));

    // setVisible() toggles .p3d-hidden onto the meter AND the
    // label, which are separate siblings in the container.
    check("B8 the LABEL is covered by the same rule - scoping to "
        + "the meter alone would leave the label visible",
        css.includes(".p3d-power__label.p3d-hidden"));

    check("B9 and setVisible really does toggle the class onto "
        + "the label, which is why the rule must name it",
        /label\.classList\.toggle\(\s*"p3d-hidden"/.test(css));

    check("B10 the power meter's interactive rule is intact",
        /\.p3d-power--interactive\s*\{[^}]*pointer-events\s*:\s*auto/
            .test(css));
}

{
    const ui = buildWidget(78);

    ui.setVisible(false);
    const hid = ui.root.classList.contains("p3d-hidden");

    ui.setVisible(true);
    const shown = !ui.root.classList.contains("p3d-hidden");

    check("B11 setVisible(false) still applies p3d-hidden", hid);
    check("B12 setVisible(true) still removes it", shown);

    check("B13 an enabled widget keeps its interactive class - "
        + "interactivity is still decided by the existing gates",
        ui.root.classList.contains("p3d-english--interactive"));
}


// ============================================================
console.log("\n  -- C. tournament button mobile placement --");
// ============================================================

const HUD = readSource(HUD_SRC);
const MQ = HUD.indexOf("@media (max-width: 900px)");

{
    const base = ruleBlock(HUD, ".p3d-hud__tournament {");

    check("C1 the desktop rule still anchors top: var(--pad)",
        base !== null && /top:\s*var\(--pad\)/.test(base));

    check("C2 the desktop rule still anchors left: var(--pad)",
        base !== null && /left:\s*var\(--pad\)/.test(base));

    check("C3 the desktop z-index is unchanged",
        base !== null && /z-index:\s*5/.test(base));
}

{
    check("C4 the <=900px block exists", MQ > 0);

    const block = ruleBlock(HUD, ".p3d-hud__tournament", MQ);

    check("C5 the mobile block re-anchors the tournament button",
        block !== null);

    check("C6 the top anchor is released",
        block !== null && /top:\s*auto/.test(block));

    check("C7 the button is anchored to the bottom edge",
        block !== null && /bottom:\s*calc\(/.test(block));

    check("C8 the offset respects the bottom safe area",
        block !== null
        && /env\(safe-area-inset-bottom\)/.test(block));
}

{
    const block = ruleBlock(HUD, ".p3d-hud__tournament", MQ);

    const english = readSource(ENGLISH_SRC);
    const emq = english.indexOf("@media (max-width: 900px)");
    const eBlock = ruleBlock(english, ".p3d-english", emq);

    // The english widget's own mobile geometry, read from ITS
    // stylesheet rather than assumed here, so the two cannot
    // drift apart silently.
    const eHeight = Number(/height:\s*(\d+)px/.exec(eBlock)?.[1]);
    const eBottom = Number(
        /bottom:\s*max\((\d+)px/.exec(eBlock)?.[1]);

    // Scoped to the `bottom:` declaration. A bare /max\(/ would
    // match `left: max(10px, ...)` first and compare the wrong
    // axis - which is exactly what it did on the first run.
    const bottomDecl = /bottom:\s*calc\(([\s\S]*?)\)\s*;/
        .exec(block)?.[1] ?? "";

    const tBottom = Number(/max\((\d+)px/.exec(bottomDecl)?.[1]);
    const stacked = Number(/\+\s*(\d+)px/.exec(bottomDecl)?.[1]);

    check("C9 the english widget is 78px tall at this breakpoint",
        eHeight === 78, String(eHeight));

    check("C10 the button's offset stacks exactly the english "
        + "widget's declared height",
        stacked === eHeight, `${stacked} vs ${eHeight}`);

    check("C11 the button's base offset is at least the english "
        + "widget's",
        tBottom >= eBottom, `${tBottom} vs ${eBottom}`);

    const buttonBottomEdge = tBottom + eHeight + 8;
    const englishTopEdge = eBottom + eHeight;

    check("C12 the button's bottom edge clears the english "
        + "widget's top edge, using only declared numbers",
        buttonBottomEdge > englishTopEdge,
        `${buttonBottomEdge} vs ${englishTopEdge}`);
}

{
    const players = ruleBlock(HUD, ".p3d-hud__players", MQ);
    const button = ruleBlock(HUD, ".p3d-hud__tournament", MQ);

    check("C13 the card container is anchored to the TOP",
        players !== null && /top:\s*max\(/.test(players));

    check("C14 the card container declares no bottom anchor",
        players !== null && !/bottom:/.test(players));

    check("C15 the button is anchored to the BOTTOM only",
        button !== null && /bottom:\s*calc\(/.test(button)
        && /top:\s*auto/.test(button));

    // Opposite anchors: they can only meet if a card is taller
    // than the gap between them. 667 is the shortest target
    // viewport; 144 is the button's reserved band (100px offset
    // plus the 44px touch floor).
    const headroom = 667 - (100 + 44);

    check("C16 non-overlap therefore holds for any card height "
        + `below ${headroom}px at 375x667 - measured card heights `
        + "are an order of magnitude below that",
        headroom > 400, String(headroom));
}

{
    const block = ruleBlock(HUD, ".p3d-hud__tournament", MQ);

    check("C17 the mobile rule does not hide the button",
        block !== null && !/display:\s*none/.test(block));

    check("C18 nor make it invisible",
        block !== null && !/visibility:\s*hidden/.test(block));

    check("C19 nor disable clicking",
        block !== null && !/pointer-events:\s*none/.test(block));

    check("C20 the 44px touch floor still exists",
        /min-height:\s*44px/.test(HUD));

    check("C21 the availability API is untouched",
        HUD.includes("setTournamentAvailable"));

    check("C22 the button is still built",
        HUD.includes("p3d-hud__tournament"));
}


// ============================================================
console.log("\n  -- D. CP310 F3: hidden game-over controls --");
// ============================================================

{
    const over = ruleBlock(HUD, ".p3d-over {");
    const show = ruleBlock(HUD, ".p3d-over--show");
    const inert = ruleBlock(HUD, ".p3d-over:not(.p3d-over--show) .p3d-btn");

    // Line-anchored: the compound rule above also ENDS in
    // ".p3d-btn {" and is declared earlier, so a bare indexOf
    // finds it instead of the shared button rule. That is how the
    // first version of D4 and D8 failed.
    const btnAt = HUD.search(/^\.p3d-btn \{/m);
    const btn = btnAt < 0 ? null : ruleBlock(HUD, ".p3d-btn {", btnAt);

    check("D1 a rule exists that makes buttons inert while the "
        + "game-over card is NOT shown",
        inert !== null);

    check("D2 it sets pointer-events: none",
        inert !== null && /pointer-events\s*:\s*none/.test(inert));

    // (0,3,0) vs .p3d-btn's (0,1,0): the win is by specificity,
    // so it does not depend on rule order, and no !important.
    check("D3 it does not resort to !important",
        inert !== null && !/!important/.test(inert));

    check("D4 the shared .p3d-btn rule still grants "
        + "pointer-events: auto - the button class is used by the "
        + "lobby, login and tournament controls too",
        btn !== null && /pointer-events\s*:\s*auto/.test(btn));

    check("D5 the shown game-over card still takes pointer input, "
        + "so REMATCH/RESET work when gameOver is true",
        show !== null && /pointer-events\s*:\s*auto/.test(show));

    check("D6 the hidden card itself is still pointer-events: none",
        over !== null && /pointer-events\s*:\s*none/.test(over));

    check("D7 the selector is scoped to the NOT-shown state, so it "
        + "stops applying the moment --show lands",
        HUD.includes(".p3d-over:not(.p3d-over--show) .p3d-btn"));

    // Line-anchored for the same reason as D4.
    check("D8 the fix did not disable .p3d-btn globally",
        btn !== null && !/pointer-events\s*:\s*none/.test(btn));

    check("D9 the game-over card is still built with both buttons",
        /REMATCH/.test(HUD) && /RESET/.test(HUD));
}


// ============================================================
console.log("\n  -- E. CP310 F1: the card row clears the clock --");
// ============================================================

{
    const players = ruleBlock(HUD, ".p3d-hud__players", MQ);
    const clock = ruleBlock(HUD, ".p3d-turnclock", MQ);

    check("E1 the mobile card row reserves the clock's band",
        players !== null && /--clock-reserve/.test(players));

    check("E2 the reserve is subtracted from BOTH sides, because "
        + "the row is centred",
        players !== null && /2\s*\*\s*var\(--clock-reserve\)/
            .test(players));

    check("E3 the row width is still bounded by the old limits too",
        players !== null && /min\(\s*72vw/.test(players)
        && /430px/.test(players));

    check("E4 the reserve accounts for the clock's safe-area inset",
        players !== null
        && /env\(safe-area-inset-right\)/.test(players));

    check("E5 the clock is NOT hidden at mobile",
        clock !== null && !/display\s*:\s*none/.test(clock));

    check("E6 the clock is still anchored to the right edge",
        clock !== null && /right\s*:\s*max\(/.test(clock));

    // The arithmetic, evaluated the way the browser would. The
    // row is centred, so its right edge is (vw + width)/2, and
    // the clock's left edge is vw - inset - clockWidth.
    const RESERVE_PX = 56;      // declared in the rule
    const INSET = 6;            // max(6px, env(...)) with no inset
    const CLOCK_W = 49;         // measured in the CP309-E audit

    let allClear = true;
    const rows = [];

    for (const vw of [375, 390, 430]) {

        const width = Math.min(
            0.72 * vw, 430, vw - 2 * (RESERVE_PX + INSET));

        const rowRight = (vw + width) / 2;
        const clockX = vw - INSET - CLOCK_W;

        rows.push(`${vw}: width ${width.toFixed(1)} `
            + `right ${rowRight.toFixed(1)} <= clock.x ${clockX}`);

        if (!(rowRight <= clockX)) {
            allClear = false;
        }

    }

    check("E7 players.right <= turnclock.x at 375, 390 and 430 "
        + `(${rows.join("; ")})`,
        allClear);

    check("E8 the reserve constant in the CSS is the one this "
        + "arithmetic assumes",
        players !== null && players.includes(`${RESERVE_PX}px`));

    // Desktop must not inherit the mobile narrowing.
    const desktopPlayers = ruleBlock(HUD, ".p3d-hud__players {");

    check("E9 the desktop row is unchanged - no clock reserve",
        desktopPlayers !== null
        && !/--clock-reserve/.test(desktopPlayers));
}


// ============================================================
console.log("\n  -- F. CP310 F2: name and turn label --");
// ============================================================

{
    const top = ruleBlock(HUD, ".p3d-player__top", MQ);
    const name = ruleBlock(HUD, ".p3d-player__name", MQ);
    const turn = ruleBlock(HUD, ".p3d-player__turn", MQ);

    check("F1a the mobile card row is allowed to wrap",
        top !== null && /flex-wrap\s*:\s*wrap/.test(top));

    check("F1b the turn label takes a full line of its own",
        turn !== null && /flex\s*:\s*0\s+0\s+100%/.test(turn));

    check("F1c the base `margin-left: auto` is reset, so the label "
        + "is not stranded on its own line",
        turn !== null && /margin-left\s*:\s*0/.test(turn));

    check("F1d the name may grow into the line it no longer shares",
        name !== null && /flex\s*:\s*1\s+1\s+auto/.test(name));

    check("F2a the turn label is NOT deleted or hidden at mobile",
        turn !== null && !/display\s*:\s*none/.test(turn));

    check("F2b both wordings are still produced by the HUD",
        /"YOUR TURN"/.test(HUD) && /"THEIR TURN"/.test(HUD));

    check("F2c the active-card rule that reveals the label is "
        + "untouched",
        /\.p3d-player--active\s+\.p3d-player__turn\s*\{[^}]*opacity\s*:\s*1/
            .test(HUD));

    check("F2d the ellipsis rule is kept for genuinely long names",
        /text-overflow\s*:\s*ellipsis/.test(HUD));

    check("F2e neither player's name is hard-coded in the CSS",
        !/content\s*:\s*"Player/.test(HUD));

    check("F2f both cards are still built from the same [1, 2] "
        + "map, so card identity is unchanged",
        /\[1,\s*2\]\.map/.test(HUD));

    // Width available to the name on line 1, after F1's narrowing:
    // card content width minus the avatar and one gap.
    const AVATAR = 22;
    const GAP = 8;
    const PAD_X = 7;        // .p3d-player padding at mobile
    const BORDER = 1;
    const ROW_GAP = 6;      // .p3d-hud__players gap at mobile
    const NEEDED = 37;      // measured "Player 1" scrollWidth

    let allFit = true;
    const fits = [];

    for (const vw of [375, 390, 430]) {

        const rowWidth = Math.min(0.72 * vw, 430, vw - 2 * 62);
        const card = (rowWidth - ROW_GAP) / 2;
        const content = card - 2 * PAD_X - 2 * BORDER;
        const forName = content - AVATAR - GAP;

        fits.push(`${vw}: ${forName.toFixed(1)}px`);

        if (!(forName >= NEEDED)) {
            allFit = false;
        }

    }

    check(`F3 the name has room on line 1 at every target width, `
        + `against the ${NEEDED}px it measured (${fits.join("; ")})`,
        allFit);
}


// ============================================================
console.log("\n  -- G. stylesheet integrity --");
// ============================================================

{
    // Every one of these stylesheets is a template literal. A
    // backtick inside a CSS comment silently CLOSES the string
    // and the rest of the sheet is parsed as JavaScript - which
    // stays syntactically valid, so `node --check` passes and the
    // failure only appears when something imports the module.
    // That happened four times while writing CP309-B and CP310.
    for (const [label, rel] of [
        ["GameplayHUD", HUD_SRC],
        ["AimPowerUI", POWER_SRC],
        ["CueBallEnglishUI", ENGLISH_SRC]
    ]) {

        const src = readSource(rel);
        const open = src.indexOf("const CSS = ");

        if (open < 0) {
            check(`G-${label} has a CSS template`, false);
            continue;
        }

        const css = src.slice(open + 13, src.indexOf("\n`;", open));

        check(`G-${label}: the CSS template contains no stray `
            + "backtick, so the stylesheet is not truncated",
            !css.includes("`"),
            `${(css.match(/`/g) || []).length} found`);

        check(`G-${label}: the stylesheet is non-trivial `
            + `(${css.length} chars)`,
            css.length > 500);

    }
}


// ============================================================
console.log("\n  -- H. CP312 touch release/cancel contract --");
// ============================================================

{
    const INPUT_SRC = "src/game3d/gameplay/InputController3D.js";
    const input = readSource(INPUT_SRC);
    const css = readSource("src/style.css");

    // ---- THE DEFECT ----
    //
    // The Pointer Events spec: once a pointer is CANCELLED,
    // pointerup is never dispatched for it. InputController3D
    // cleared touchAiming only in _onPointerUp, so a cancelled
    // aim left the flag latched forever - CP311 measured exactly
    // that at all three mobile viewports.

    check("H1 a pointercancel listener exists",
        /addEventListener\(\s*\n?\s*"pointercancel"/.test(input));

    check("H2 it is routed to the SAME handler as pointerup, so "
        + "the gesture keeps one authoritative cleanup path",
        /"pointercancel",\s*this\._onPointerUp/.test(input));

    check("H3 the pointerup listener is still registered",
        /"pointerup",\s*this\._onPointerUp/.test(input));

    check("H4 the pointercancel listener is removed in dispose, "
        + "paired with its registration",
        /removeEventListener\([\s\S]{0,40}"pointercancel",\s*this\._onPointerUp/
            .test(input));

    // The handler itself is unchanged - the fix is the wiring.
    check("H5 the touchAiming branch still clears both flags",
        /this\.touchAiming\s*=\s*false;[\s\S]{0,80}this\.touchPointerId\s*=\s*null/
            .test(input));

    check("H6 a cancelled or released AIM still takes no shot - "
        + "the touchAiming branch returns before any onRelease",
        /if\s*\(this\.touchAiming\)\s*\{[\s\S]{0,200}?return;/
            .test(input));

    // ---- THE CAUSE ----
    //
    // Default touch-action lets the compositor claim a drag as a
    // pan/pinch and cancel the pointer. Every other drag surface
    // already opted out; the canvas did not.
    const canvasRule = ruleBlock(css, "canvas {");

    check("H7 the canvas declares touch-action: none, so the "
        + "browser cannot steal the aim drag",
        canvasRule !== null
        && /touch-action\s*:\s*none/.test(canvasRule));

    check("H8 the canvas rule still sets display: block",
        canvasRule !== null && /display\s*:\s*block/.test(canvasRule));

    // Line-anchored: these selector names also appear inside the
    // explanatory comments added by CP309-B, and a bare indexOf
    // finds the prose first. That is how the first version of
    // H9-power failed.
    for (const [label, rel, sel] of [
        ["power", POWER_SRC, ".p3d-power--interactive {"],
        ["english", ENGLISH_SRC, ".p3d-english {"]
    ]) {

        const src = readSource(rel);
        const at = src.search(
            new RegExp("^" + sel.replace(/[.\-{]/g, "\\$&"), "m"));

        const block = at < 0 ? null : ruleBlock(src, sel, at);

        check(`H9-${label} the existing drag surface still opts `
            + "out of browser gestures (the convention the canvas "
            + "now follows)",
            block !== null && /touch-action\s*:\s*none/.test(block));

    }

    // ---- THE POWER METER HAS ITS OWN CANCEL NOW (2026-12-07) ----
    //
    // CP312 left AimPowerUI alone for want of evidence. The power
    // fix of 2026-12-07 supplied the reason: a cancelled pointer
    // never fires pointerup, so a latched charge was released by
    // the NEXT finger to lift anywhere - and that fired the shot.
    // The meter binds pointercancel to the same handler, which
    // treats a cancel as a cancel.
    const power = readSource(POWER_SRC);

    check("H10 AimPowerUI binds pointercancel to its release "
        + "handler, and unbinds it in dispose",
        /addEventListener\(\s*"pointercancel",\s*this\._onUp\)/.test(power)
        && /removeEventListener\(\s*"pointercancel",\s*this\._onUp\)/.test(power));

    check("H11 a cancelled charge on the meter never shoots - "
        + "pointercancel takes the cancel branch",
        /event\.type\s*===\s*"pointercancel"/.test(power));
}


// ============================================================
console.log("\n  -- I. CP313.4D: terminal surface containment --");
// ============================================================
//
// CP313.4C made authoritative network reconciliation work, so
// rules.gameOver now genuinely becomes true on a settled paid
// match. model.gameOver reads straight from it (HudModel:217),
// which means the HUD's own game-over overlay gains
// `p3d-over--show` on a PAID match too - not just an offline
// one.
//
// A real two-browser run then failed a CP313.4B assertion that
// demanded that class be absent. The assertion was wrong: it
// measured a class name and called it "shown".
//
// The invariant that actually matters is CONTAINMENT. The
// overlay lives inside the HUD root, and CP313.3C hides that
// whole root when the view leaves VIEW.MATCH. So one surface is
// visible at a time - MatchResultView for a settled paid match,
// the HUD overlay for an offline game over - and the two can
// never be on screen together, whatever classes are set.
//
// That is a structural property of where the element is mounted
// and one CSS rule. Both are asserted here, because if either
// moved, a paid match really could show two terminal cards.
{
    check("I1 the game-over overlay is mounted INSIDE the HUD "
        + "root, so hiding the root hides it too",
        /this\.root\.appendChild\(this\.overEl\)/.test(HUD));

    const inactive = ruleBlock(HUD, ".p3d-hud.p3d-hud--inactive");

    check("I2 an inactive HUD is display:none, not merely "
        + "transparent - a descendant then generates no box at "
        + "all and cannot be seen or clicked",
        inactive !== null &&
        /display\s*:\s*none/.test(inactive));

    check("I3 setActive is what applies it",
        /p3d-hud--inactive"?,\s*active !== true/.test(HUD));

    // The offline contract CP313.1 proved, and which this
    // checkpoint must not break: gameOver true DOES show the
    // in-game overlay. The class is correct; only the CP313.4B
    // assertion about it was not.
    check("I4 the overlay is still driven by model.gameOver, so "
        + "an offline game over still renders it (CP313.1)",
        /_set\("over",\s*model\.gameOver/.test(HUD));

    // MatchResultView is a sibling of the HUD, mounted on the
    // app container by main3d - NOT inside .p3d-hud. If it were
    // inside, hiding the HUD would hide the settled result card
    // and CP313.3B's presentation would vanish.
    const RESULT = readSource(
        "src/game3d/ui/MatchResultView.js");

    check("I5 MatchResultView is NOT built inside the HUD, so "
        + "hiding the HUD cannot hide the settled result",
        !/p3d-hud/.test(RESULT));

    check("I6 and it carries its own overlay classes",
        /"px p3d-over p3d-over--show p3d-result"/.test(RESULT));
}

globalThis.window = previousGlobals.window;
globalThis.document = previousGlobals.document;

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
