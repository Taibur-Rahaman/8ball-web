// Step440B cycle11 batch B gameplay/board/results/replay.
// Base step439-fullscreen-work live 6b3bdad7. P420x912 +
// L912x420 harness step440B-qa (20 scenes x2) + probe4
// before/after. Fixes: spectator result card invisible
// (missing p3d-scrim--show: opacity 0, pointer-events
// none, Tab walked HUD behind it, BACK clipped 41px);
// replay 3D canvas still DPR-capped 1.5 after Step438
// raised the live board to 3 (blurry replay on phone);
// win landscape SKIP floated over the payout amount.
// Kept: money OFF, MODEL labelled, masking, 120s, small
// cards, target ring off, bot after popup, fullscreen
// first-tap, italic display / straight body, no 900.
// Run: node src/game3d/ui/tests/Step440BTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name} ${detail}`); }
}
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
console.log("\nSTEP440B GAMEPLAY/BOARD/RESULTS/REPLAY\n");
const spect = read("../SpectatorResultView.js");
const replay3d = read("../Replay3DPlayer.js");
const result = read("../MatchResultView.js");
const pool = read("../../core/Pool3D.js");
const ladder = read("../../core/qualityLadder.js");
const full = read("../fullscreenApp.js");
const hud = read("../GameplayHUD.js");

check("1 spectator show adds p3d-scrim--show (opacity/pointer)",
    spect.includes('"px p3d-scrim p3d-scrim--show p3d-watchresult "'));
check("2 spectator dialog semantics kept",
    spect.includes('"aria-modal", "true"') &&
    spect.includes("Result of the match you were watching"));
check("3 spectator focuses BACK on show",
    spect.includes("this.backButton.focus?.()"));
check("4 spectator Tab trapped on BACK",
    spect.includes('event.key !== "Tab"') &&
    spect.includes("event.preventDefault?.()"));
check("5 spectator BACK not clipped (min-width)",
    spect.includes("min-width: 148px"));
check("6 spectator title italic display, no 900",
    spect.includes("font: italic 800") &&
    !/font-weight:\s*900/.test(spect));
check("7 replay canvas DPR cap 3, not 1.5",
    replay3d.includes("Math.min(dpr, 3)") &&
    !replay3d.includes("Math.min(dpr, 1.5)"));
check("8 live board DPR cap 3 kept (Step438)",
    pool.includes("QUALITY_RUNGS[this.quality.rung].pixelRatioCap") &&
    ladder.includes("pixelRatioCap: 3"));
check("9 win SKIP reserve keeps payout amount clear",
    result.includes(
        ".px.p3d-result .p3d-result__youget-head{padding-right:64px}"));
check("10 result no font-weight 900",
    !/font-weight:\s*900/.test(result));
check("11 fullscreen first-tap kept (Step439)",
    full.includes("armFirstTapFullscreen") ||
    full.includes("requestFullscreen"));
check("12 game-over modal trap kept (Step436B)",
    hud.includes('"Match result"') &&
    hud.includes('card.setAttribute?.("aria-modal", "true")'));
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
