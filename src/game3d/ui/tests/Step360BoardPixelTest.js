// Step360 pixel round6: At-the-table P/L vs Claude spec
// geometry (claude-139 at-the-table json). Geometry:
// step360-qa before/after (fixtures, not live).
// Run: node src/game3d/ui/tests/Step360BoardPixelTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
function check(name, cond) {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
}
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
console.log("\nSTEP 360 BOARD PIXEL ROUND6\n");
const hud = read("../GameplayHUD.js");
// Step460A deliberate: per-side tray supersedes ghost row -
// pocketed glossy on own card, remaining dim numbered.
check("A1 per-side pocketed+remaining renders",
    hud.includes("sideBallsFor") &&
    hud.includes("side.pocketed") &&
    hud.includes("side.remaining"));
check("A2 pocketed ring, remaining dim",
    hud.includes("p3d-chip--in") &&
    hud.includes("p3d-chip--left"));
check("A3 ball row role img + pocketed/left label",
    hud.includes('setAttribute("role", "img")') &&
    hud.includes("Pocketed: ${side.pocketed"));
check("A4 avatar clock var + urgent class from seconds",
    hud.includes('setProperty(\n                    "--clock"') &&
    hud.includes("p3d-player__avatar--urgent"));
const th = read("../arenaTheme.js");
check("B1 portrait bubble spec box 196x34@y117",
    th.includes("top:calc(117px + env(safe-area-inset-top,0px));left:88px;right:106px;height:34px"));
check("B2 landscape bubble 30px@y14, cards top7",
    th.includes(".p3d-emote__bubble{top:14px;height:30px") &&
    th.includes(".p3d-hud__players{top:7px;left:10px;right:10px;padding:0!important}"));
check("B3 avatar conic shot-clock ring, red urgent",
    th.includes("conic-gradient(#C6FF5A var(--clock,100%)") &&
    th.includes("conic-gradient(#D8412F var(--clock,100%)"));
check("C1 spin ring still, avatar beat urgent-only 1.1s",
    th.includes("#app .px.p3d-english .p3d-english__ring{animation:none}") &&
    th.includes(".p3d-player__avatar--urgent{animation:fm-beat 1.1s ease-in-out infinite}"));
check("C2 callout delay 200ms per spec",
    th.includes(".p3d-banner--show .p3d-banner__title{animation-delay:.2s}"));
check("C3 reduced-motion kills avatar/spin animation",
    th.includes("@media (prefers-reduced-motion:reduce){\n #app .px.p3d-hud .p3d-player__avatar"));
check("D1 deliberate kept: SHOOT + spin presets + ZOOM rules intact",
    th.includes(".p3d-shoot") && th.includes("p3d-english__preset") &&
    th.includes("p3d-fineaim__btn--zoom"));
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
