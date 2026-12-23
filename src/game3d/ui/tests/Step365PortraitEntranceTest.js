// Step365: portrait At-the-table player cards still on
// entrance (claude-139 at-the-table spec: "The match
// screen is deliberately still... there's no entrance
// animation"). Mirrors Step361's landscape fix: entrance
// selectors carry :first-child/:last-child, one
// pseudo-class above the Step334 animation:none list, so
// the stilling rules repeat those selectors later in the
// sheet (equal specificity, later wins).
// Run: node src/game3d/ui/tests/Step365PortraitEntranceTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
function check(name, cond) {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
}
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
console.log("\nSTEP 365 PORTRAIT CARD ENTRANCE STILLNESS\n");
const th = read("../arenaTheme.js");
const start = th.indexOf("Step365 portrait card entrance stillness");
const block = th.slice(start, th.indexOf("Step361 board pixel round7"));
check("A1 Step365 block present, portrait-only media",
    start > 0 &&
    block.includes("@media (orientation:portrait) and (max-width:700px)") &&
    !block.includes("orientation:landscape"));
check("A2 both portrait cards animation:none (equal specificity)",
    block.includes(
        "#app .px.p3d-hud .p3d-player:first-child{animation:none}") &&
    block.includes(
        "#app .px.p3d-hud .p3d-player:last-child{animation:none}"));
check("A3 stilling rules come after fm-inl/fm-inr entrance rules",
    start > th.indexOf("animation:fm-inl") &&
    start > th.indexOf("animation:fm-inr"));
check("A4 no geometry in Step365 block (settled boxes untouched)",
    !/\{(width|height|top|left|right|margin|padding|transform):/.test(
        block.slice(block.indexOf("@media"))));
check("B1 landscape cards still still (Step361 intact)",
    th.includes(
        ".p3d-player:first-child{margin-left:0!important;animation:none}") &&
    th.includes(
        ".p3d-player:last-child{margin-right:0!important;animation:none}"));
check("C1 entrance gated to no-preference only",
    th.includes("@media (prefers-reduced-motion:no-preference){\n" +
        " #app .px.p3d-hud .p3d-player:first-child{animation:fm-inl"));
check("C2 reduced-motion kill rule intact",
    th.includes("@media (prefers-reduced-motion:reduce){") &&
    th.includes(
        "#app .px.p3d-hud .p3d-player,#app .px.p3d-english," +
        "#app .px.p3d-power,#app .px.p3d-shoot," +
        "#app .p3d-emote__bubble--on{animation:none!important;" +
        "transition:none!important}"));
check("D1 settled portrait card height pin intact (97px)",
    th.includes(".p3d-player{height:97px!important;row-gap:4px}"));
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
