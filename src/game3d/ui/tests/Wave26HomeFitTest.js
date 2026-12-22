// ============================================================
// WAVE 26 HOME FIT: the prototype home must fit its card
// Run: node src/game3d/ui/tests/Wave26HomeFitTest.js
//
// Live defect 2026-12-17 at 1920x1008: the home clipped
// at the right (coins HUD cut, INVITE a sliver, settings
// off-screen, black beyond). Two causes, both pinned
// here so neither can come back:
//   1. HOME_CSS is concatenated after the lobby sheet and
//      its one-class .p3d-lobby__card width cap
//      (min(1280px, 98vw)) overrode the one-class --proto
//      card width, so the card was narrower than the
//      window fitProto scaled the 80em design for.
//   2. fitProto scaled from the WINDOW, not from the
//      container the design actually lives in.
// ============================================================

import { readFileSync } from "node:fs";
import {
    protoFontSize, isProtoPortrait, fitProto, watchProtoFit
} from "../protoTheme.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
const near = (a, b) => Math.abs(a - b) < 0.01;

console.log("\nWAVE 26 HOME FIT\n");

// ---- A. the pure fit calculation ----
check("A1 1920x1008 scales to the 43em height",
    near(protoFontSize(1920, 1008), 1008 / 43),
    String(protoFontSize(1920, 1008)));
check("A2 1366x768 scales to the 80em width",
    near(protoFontSize(1366, 768), 1366 / 80),
    String(protoFontSize(1366, 768)));
check("A3 1280x720 scales to the 80em width",
    near(protoFontSize(1280, 720), 16),
    String(protoFontSize(1280, 720)));
check("A4 portrait phone uses the portrait scale",
    isProtoPortrait(390, 844) &&
    near(protoFontSize(390, 844), 390 * 0.029),
    String(protoFontSize(390, 844)));
check("A5 huge screens cap at the prototype 24px",
    protoFontSize(3840, 2160) === 24);
check("A6 invalid boxes fit nothing, not NaNpx",
    protoFontSize(0, 720) === null &&
    protoFontSize(1280, 0) === null &&
    protoFontSize(NaN, 720) === null);
for (const [w, h] of [[1920, 1008], [1366, 768],
        [1280, 720], [1024, 600], [2560, 1080]]) {
    check(`A7 design box fits ${w}x${h}`,
        80 * protoFontSize(w, h) <= w &&
        43 * protoFontSize(w, h) <= h,
        `font=${protoFontSize(w, h)}`);
}

// ---- B. fitProto measures the container, not the window ----
const listeners = new Map();
globalThis.window = {
    innerWidth: 1920,
    innerHeight: 1008,
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type) { listeners.delete(type); }
};
function fakeEl(classes, clientWidth, clientHeight) {
    const set = new Set(classes);
    return {
        clientWidth,
        clientHeight,
        style: {},
        classList: {
            contains: (c) => set.has(c),
            toggle: (c, on) => { on ? set.add(c) : set.delete(c); }
        },
        has: (c) => set.has(c)
    };
}

// A stage root in a narrower card than the window: the
// font must scale for the CARD (1280 -> 16px), never for
// the 1920 window (which produced the live clip).
const wrap = fakeEl(["px", "app"], 1280, 720);
fitProto(wrap);
check("B1 stage root fits its container, not the window",
    wrap.style.fontSize === "16px" && !wrap.has("P"),
    wrap.style.fontSize);

// Full-viewport card: container == window, prototype size.
const full = fakeEl(["px", "app"], 1920, 1008);
fitProto(full);
check("B2 full-viewport stage gets the prototype size",
    near(parseFloat(full.style.fontSize), 1008 / 43),
    full.style.fontSize);

// Pre-mount / display:none stage has no box: window fit,
// then watchProtoFit's observer/resize re-fits it sized.
const unmounted = fakeEl(["px", "ly", "pg"], 0, 0);
fitProto(unmounted);
check("B3 unsized stage falls back to the window",
    near(parseFloat(unmounted.style.fontSize), 1008 / 43),
    unmounted.style.fontSize);

// Component roots are em-sized FROM the font; measuring
// one would feed back and shrink it. Window fit stands.
const hud = fakeEl(["px", "hud"], 800, 100);
fitProto(hud);
check("B4 component root keeps the window fit",
    near(parseFloat(hud.style.fontSize), 1008 / 43),
    hud.style.fontSize);

// Portrait stage: P class + portrait scale from its box.
const phone = fakeEl(["px", "app"], 390, 844);
fitProto(phone);
check("B5 portrait stage toggles P and scales by width",
    phone.has("P") &&
    near(parseFloat(phone.style.fontSize), 390 * 0.029),
    phone.style.fontSize);

// watchProtoFit: fits now, re-fits on resize, unwatch
// removes the listener.
const watched = fakeEl(["px", "app"], 1366, 768);
const unwatch = watchProtoFit(watched);
check("B6 watchProtoFit fits immediately",
    near(parseFloat(watched.style.fontSize), 1366 / 80),
    watched.style.fontSize);
watched.clientWidth = 1280;
watched.clientHeight = 720;
listeners.get("resize")();
check("B7 resize re-fits from the new container box",
    watched.style.fontSize === "16px",
    watched.style.fontSize);
unwatch();
check("B8 unwatch removes the resize listener",
    !listeners.has("resize"));

// ---- C. the card CSS cannot be capped back down ----
const lobbySrc = readFileSync(
    new URL("../LobbyView.js", import.meta.url), "utf8");
const protoCard = lobbySrc.match(
    /\.p3d-lobby__card\.p3d-lobby__card--proto \{([^}]*)\}/);
check("C1 proto card rule outranks HOME_CSS (two classes)",
    !!protoCard);
check("C2 proto card is the full viewport, uncapped",
    !!protoCard &&
    /width:\s*100vw/.test(protoCard[1]) &&
    /height:\s*100dvh/.test(protoCard[1]) &&
    !/1792px|896px/.test(lobbySrc));
check("C3 home wrap fills the card with no em cap",
    /\.p3d-lobby__card--proto > \.px\.app \{[^}]*width:\s*100%;[^}]*height:\s*100%;[^}]*max-width:\s*none/.test(lobbySrc));

// ---- D. home rows/tiles shrink instead of overlapping ----
const themeSrc = readFileSync(
    new URL("../protoTheme.js", import.meta.url), "utf8");
// Step 289 (2026-12-22): lob/hrow have no DOM creator
// (selector-only prototype leftovers), so their shrink
// rules were proven dead and removed; HUD shrink stays.
check("D1 HUD children may shrink; dead lob/hrow stay removed",
    themeSrc.includes(".px .hud>*{min-width:0}") &&
    !themeSrc.includes(".lob") &&
    !themeSrc.includes(".hrow"));
// Step 295 (2026-12-22): proto .tile markup is gone
// (Final fh-tile replaced it; markup-class inventory
// proves tile is never assigned), so the containment
// rules were removed as dead, like lob/hrow in D1.
check("D2 dead proto tile rules stay removed",
    !themeSrc.includes(".px .tile"));

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
