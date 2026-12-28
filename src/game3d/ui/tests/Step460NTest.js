// Step460N cycle28 batch N: Profile live narrow/dock overflow.
// Root cause: batch G (Profile wide) + batch B (dock raised
// PLAY/Home clip) were parallel unmerged trees, so live kept
// Step382's centred 560 column + flat/clipped dock. N = G + B
// dock + lower Profile sections full-width + protoTheme
// desktop-portrait dock no longer flattening PLAY.
// Run: node src/game3d/ui/tests/Step460NTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
}
const src = (f) => readFileSync(
    new URL(`../${f}`, import.meta.url), "utf8");
console.log("\nSTEP460N PROFILE FULL-WIDTH + DOCK\n");
const profile = src("ProfileView.js");
check("N1 G wide grid kept (>=900, identity rail + right col)",
    /Step460G/.test(profile) &&
    /grid-template-columns:minmax\(360px,440px\) minmax\(0,1fr\)/
        .test(profile));
check("N2 explicit no-cap full width root/header/body",
    /Step460N/.test(profile) &&
    /\.px\.p3d-profile\{width:100%;max-width:none\}/.test(profile) &&
    /\.px\.p3d-profile \.pt,\.px\.p3d-profile \.pbd\{\s*width:100%;max-width:none/
        .test(profile));
check("N3 lower sections span both columns (no left void)",
    /\.pbd>:not\(\.two\):not\(\[data-profile-section\]\),\s*\.px\.p3d-profile \.pbd>\[data-profile-section="extra-stats"\]\{\s*grid-column:1\/-1/
        .test(profile));
check("N4 logout foot spans both columns, outranks :not rule",
    /\.pbd>\.p3d-profile__foot\{\s*grid-column:1\/-1;width:100%;max-width:none\}/
        .test(profile));
check("N5 badge/avatar grids uncapped at wide",
    /\.p3d-badges__grid,\s*\.px\.p3d-profile \.p3d-avatars__grid\{\s*width:100%;max-width:none\}/
        .test(profile));
check("N6 embedded cues wide two-column again",
    /\.p3d-cues \.b353-cue-cols\{\s*display:grid;grid-template-columns:minmax\(320px,420px\)/
        .test(profile));
check("N7 wide block is >=900 only (phone P/L untouched)",
    profile.indexOf("Step460N") >
        profile.indexOf("@media (min-width:900px){\n .px.p3d-profile{font-size:13px"));
const nav = src("PageNav.js"), home = src("HomeView.js"),
    practice = src("MissingPages223Lazy.js"),
    theme = src("protoTheme.js");
check("N8 dock tokens identical 32/12 PLAY 32/20",
    nav.includes("--dock-icon:32px") &&
    nav.includes("--dock-label:12px") &&
    nav.includes("--dock-play-icon:32px") &&
    nav.includes("--dock-play-font:20px"));
check("N9 PLAY raised centre portrait 70/-20 all copies",
    nav.includes("margin-top: -20px;\n    height: 70px;") &&
    home.includes("margin-top:-20px;\n height:70px;") &&
    practice.includes("margin-top:-20px;\n height:70px;min-height:70px;"));
check("N10 PLAY raised centre floating 64/-16 all copies",
    nav.includes("margin-top: -16px;\n        height: 64px;") &&
    (home.match(/\.fh-tab-play\{margin-top:-16px;height:64px/g) || [])
        .length >= 2 &&
    practice.includes("margin-top:-16px;height:64px;"));
check("N11 protoTheme desktop-portrait dock keeps PLAY raised",
    theme.includes(".p3d-pagenav__item--play{margin-top:-16px!important;") &&
    theme.includes(".mp-practice-nav__item--play{margin-top:-16px!important;") &&
    !/pagenav__item--play\{margin-top:0!important/.test(theme));
check("N12 Home dock tab fixed height, no --u clip floor",
    home.includes(".fh .fh-tab{position:relative;display:flex;min-height:56px;") &&
    !home.includes(".fh-rank,.fh .fh-tab{min-height:max(41px"));
check("N13 dock width capped inside viewport all copies",
    nav.includes("width: min(860px, calc(100% - 24px))") &&
    home.includes("width:min(860px,calc(100% - 24px))") &&
    practice.includes("width:min(860px,calc(100% - 24px))"));
check("N14 Practice dock columns match PageNav/Home (1/1/1.2/1/1)",
    practice.includes(
        "repeat(2,minmax(0,1fr)) minmax(0,1.2fr)"));
check("N15 no dropped flat 48 PLAY anywhere",
    !nav.includes("height: 48px;\n        min-height: 48px;\n        flex-direction: row;") &&
    !home.includes(".fh .fh-tab-play{margin-top:0;height:48px") &&
    !practice.includes("mp-practice-nav__item--play{margin-top:0;height:48px"));
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
