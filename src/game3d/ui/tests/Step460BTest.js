// Step460B cycle28 batch B: dock one fixed size every page
// (Home dock must match PageNav/Practice), PC upright/no
// clipping, native press/indicator, ball sharpness floor.
// Run: node src/game3d/ui/tests/Step460BTest.js
import fs from "node:fs";
let passed = 0, failed = 0;
const check = (n, c) => { c ? passed++ : failed++;
    console.log(`  ${c ? "PASS" : "FAIL"}  ${n}`); };
const read = (r) => fs.readFileSync(new URL(r, import.meta.url), "utf8");
const nav = read("../PageNav.js"), home = read("../HomeView.js"),
    practice = read("../MissingPages223Lazy.js"),
    ladder = read("../../core/qualityLadder.js"),
    tex = read("../../balls/BallTextures.js"),
    ball = read("../../balls/PoolBall.js");
console.log("\nSTEP460B DOCK/NATIVE/BALL\n");
check("A1 dock tokens fixed 30/12 PLAY 25/20",
    nav.includes("--dock-icon:30px") &&
    nav.includes("--dock-label:12px") &&
    nav.includes("--dock-play-icon:25px") &&
    nav.includes("--dock-play-font:20px"));
check("A2 all three dock copies use the tokens",
    home.includes("width:var(--dock-icon)") &&
    home.includes("font-size:var(--dock-play-font)") &&
    practice.includes("width:var(--dock-icon)") &&
    practice.includes("800 var(--dock-play-font)/1") &&
    nav.includes("width: var(--dock-icon)"));
check("B1 Home tab height fixed 56 portrait, not --u",
    home.includes(".fh .fh-tab{position:relative;display:flex;min-height:56px;") &&
    !home.includes(".fh-rank,.fh .fh-tab{min-height:max(41px"));
check("B2 Home tab/PLAY line-height 1 like PageNav",
    home.includes("font-size:var(--dock-label);line-height:1;") &&
    home.includes("font-size:var(--dock-play-font);line-height:1;"));
check("B3 Home landscape/wide tab fixed 48 row",
    (home.match(/\.fh \.fh-tab\{flex-direction:row;gap:7px;height:48px;min-height:48px/g) || []).length >= 2);
check("B4 Home floating pill at min-width:1000 like PageNav",
    home.includes("@media (min-width:1000px){") &&
    home.includes("width:min(860px,calc(100% - 24px));") &&
    nav.includes("(orientation: landscape), (min-width: 1000px)"));
check("B5 Home PLAY art margin reset in row dock",
    (home.match(/\.fh \.fh-tab-play \.fh-tabimg\{margin-top:0\}/g) || []).length >= 2);
check("B6 PLAY raised centre portrait (70, margin -20) all copies",
    nav.includes("margin-top: -20px;\n    height: 70px;") &&
    home.includes(".fh .fh-tab-play{position:relative;z-index:2;align-self:end;margin-top:-20px;\n height:70px;") &&
    practice.includes("margin-top:-20px;\n height:70px;min-height:70px;"));
check("B7 PLAY raised centre floating dock (64, margin -16) all copies",
    nav.includes("margin-top: -16px;\n        height: 64px;") &&
    (home.match(/\.fh \.fh-tab-play\{margin-top:-16px;height:64px;flex-direction:row;/g) || []).length >= 2 &&
    practice.includes("margin-top:-16px;height:64px;"));
check("B8 no dropped 48px row PLAY left in any dock copy",
    !nav.includes("height: 48px;\n        min-height: 48px;\n        flex-direction: row;") &&
    !home.includes(".fh .fh-tab-play{margin-top:0;height:48px") &&
    !practice.includes("mp-practice-nav__item--play{margin-top:0;height:48px"));
check("C1 native press + sliding indicator + reduced motion",
    nav.includes(".p3d-pagenav__item:active { transform: scale(.96)") &&
    nav.includes("p3d-pagenav__indicator") &&
    nav.includes("prefers-reduced-motion: reduce") &&
    home.includes(".fh .fh-tab:active .fh-tabimg{transform:scale(.88)}"));
check("D1 ball rung0 DPR cap3 aniso16 clearcoat1",
    /anisotropy: 16,\s*\n\s*pixelRatioCap: 3,/.test(ladder) &&
    ladder.includes("clearcoat: 1,"));
check("D2 ball floor DPR cap2, clearcoat every rung",
    ladder.includes("pixelRatioCap: 2,") &&
    (ladder.match(/clearcoat: 1,/g) || []).length >= 4);
check("D3 ball texture 1280 aniso16, material clearcoat",
    tex.includes("const WIDTH = 1280") &&
    tex.includes("texture.anisotropy = 16") &&
    ball.includes("clearcoat: qualityClearcoat()"));
console.log(`\nStep460B: ${passed} pass / ${failed} fail`);
process.exit(failed ? 1 : 0);
