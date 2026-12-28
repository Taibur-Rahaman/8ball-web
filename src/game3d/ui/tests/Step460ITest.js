// Step460I cycle28 batch I: PLAY placement + identical
// dock text size on EVERY page (Home/Profile/Shop/Badges/
// Avatar/Clubs/Ranks/Practice/Season). Root causes pinned:
// Practice label span was restyled by arenaTypography
// #app [class*="__label"], Home dock was in-flow with no
// safe-area (sat 34px lower), current-tab weight bump,
// per-copy font stack/tracking literals, Practice PLAY
// gap 4 vs 1, indicator pill 58px/4px low.
// Run: node src/game3d/ui/tests/Step460ITest.js
import fs from "node:fs";
let passed = 0, failed = 0;
const check = (n, c) => { c ? passed++ : failed++;
    console.log(`  ${c ? "PASS" : "FAIL"}  ${n}`); };
const read = (r) => fs.readFileSync(new URL(r, import.meta.url), "utf8");
const nav = read("../PageNav.js"), home = read("../HomeView.js"),
    practice = read("../MissingPages223Lazy.js"),
    typo = read("../arenaTypography.js");
console.log("\nSTEP460I PLAY PLACEMENT + IDENTICAL DOCK TEXT\n");
check("A1 one token set: icon/label/PLAY + font + tracking",
    nav.includes("--dock-icon:32px") &&
    nav.includes("--dock-label:12px") &&
    nav.includes("--dock-play-icon:32px") &&
    nav.includes("--dock-play-font:20px") &&
    nav.includes("--dock-font:") &&
    nav.includes("--dock-label-spacing:.72px") &&
    nav.includes("--dock-play-spacing:.4px"));
check("A2 all three copies use font+tracking tokens, no literals",
    [nav, home, practice].every((s) =>
        s.includes("var(--dock-font)") &&
        s.includes("var(--dock-label-spacing)") &&
        s.includes("var(--dock-play-spacing)")) &&
    !home.includes("font-family:'Barlow Condensed',sans-serif;font-weight:700") &&
    !practice.includes('letter-spacing:.06em') &&
    !nav.includes("letter-spacing: 0.06em"));
check("B1 Practice label renamed off __label (typography trap)",
    typo.includes('#app [class*="__label"]') &&
    practice.includes('"mp-practice-nav__txt"') &&
    !practice.includes('"mp-practice-nav__label"'));
check("B2 label text itself carries dock tokens, all copies",
    practice.includes(".mp-practice-nav__txt{font:700 var(--dock-label)/1 var(--dock-font)") &&
    practice.includes(".mp-practice-nav__item--play .mp-practice-nav__txt{") &&
    home.includes(".fh .fh-tabtxt{font:700 var(--dock-label)/1 var(--dock-font)") &&
    home.includes(".fh .fh-tab-play .fh-tabtxt{font:italic 800 var(--dock-play-font)/1") &&
    (home.match(/"fh-tabtxt"/g) || []).length >= 3 &&
    nav.includes(".p3d-pagenav__item--play .p3d-pagenav__label {\n    font: italic 800 var(--dock-play-font)/1") &&
    nav.includes("#app .p3d-pagenav .p3d-pagenav__label {") &&
    nav.includes("#app .p3d-pagenav .p3d-pagenav__item--play .p3d-pagenav__label {"));
check("B3 no current-tab weight bump (colour+pill only)",
    !nav.includes(".p3d-pagenav__item--current .p3d-pagenav__label { font-weight: 800; }"));
check("C1 Home dock fixed + safe-area like PageNav/Practice",
    home.includes(".fh .fh-tabs{position:fixed;left:0;right:0;bottom:0;z-index:40;") &&
    home.includes("height:calc(70px + env(safe-area-inset-bottom,0px))") &&
    home.includes("padding:0 6px calc(8px + env(safe-area-inset-bottom,0px))") &&
    nav.includes("height: calc(70px + env(safe-area-inset-bottom, 0px))") &&
    practice.includes("height:calc(70px + env(safe-area-inset-bottom,0px))"));
check("C2 Home reserves dock room in flow (70 portrait/64 float + safe)",
    home.includes("padding-bottom:calc(70px + env(safe-area-inset-bottom,0px))") &&
    (home.match(/\.fh\{padding-bottom:calc\(64px \+ env\(safe-area-inset-bottom,0px\)\)\}/g) || []).length >= 2);
check("C3 floating dock identical anchor all copies (50%/-50%/8+safe/860)",
    (home.match(/left:50%;right:auto;transform:translateX\(-50%\);\n bottom:calc\(8px \+ env\(safe-area-inset-bottom,0px\)\);/g) || []).length >= 2 &&
    nav.includes("transform: translateX(-50%)") &&
    practice.includes("transform:translateX(-50%)") &&
    [nav, home, practice].every((s) =>
        s.includes("min(860px,") || s.includes("min(860px, ")));
check("D1 PLAY raised centre portrait 70/-20 + gap1, all copies",
    nav.includes("margin-top: -20px;\n    height: 70px;") &&
    home.includes("margin-top:-20px;\n height:70px;") &&
    practice.includes("margin-top:-20px;\n height:70px;min-height:70px;border-radius:16px 16px 12px 12px;gap:1px;"));
check("D2 PLAY raised centre floating 64/-16 row gap8, all copies",
    nav.includes("margin-top: -16px;\n        height: 64px;") &&
    (home.match(/\.fh \.fh-tab-play\{margin-top:-16px;height:64px;flex-direction:row;/g) || []).length >= 2 &&
    practice.includes("margin-top:-16px;height:64px;"));
check("D3 same columns 1/1/1.2/1/1 + tab heights 56/48, all copies",
    [nav, home, practice].every((s) =>
        s.includes("minmax(0, 1.2fr)") || s.includes("minmax(0,1.2fr)")) &&
    home.includes("min-height:56px") &&
    practice.includes("min-height:56px") &&
    nav.includes("min-height: 56px"));
check("E1 text-size-adjust pinned 100% on all dock containers",
    [nav, home, practice].every((s) =>
        s.includes("text-size-adjust:100%") ||
        s.includes("text-size-adjust: 100%")));
check("E2 indicator pill exactly over 56px tab (8+safe bottom)",
    nav.includes("bottom: calc(8px + env(safe-area-inset-bottom, 0px));\n    width: 1px; height: 56px;"));
check("E3 no --u in any dock sizing rule",
    !/(font-size|width|height|min-height|letter-spacing):[^;}]*var\(--u\)/.test(
        home.slice(home.indexOf(".fh .fh-tabs{"),
            home.indexOf(".fh .fh-hidden"))) &&
    !nav.includes("var(--u)") &&
    !practice.includes("var(--u)"));
console.log(`\nStep460I: ${passed} pass / ${failed} fail`);
process.exit(failed ? 1 : 0);
