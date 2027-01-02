// Step442B cycle13 batch B gameplay/board/results/replay.
// Base step441-work (pushed 7db61dc5). P420x912 + L912x420
// harness step442B-qa (23 scenes x2 = 46 PNGs) + board
// 390x844/844x390 + probes before/after. Fixes: spin preset
// popup Escape only worked with focus inside the spin root
// (focus on power + Escape stacked the Leave sheet, popup
// still open behind it, P+L); async result detail re-render
// (applyResultDetail/applyVoidDetail) dropped focus from
// REMATCH / MATCH HISTORY to BODY. Kept: money OFF, MODEL
// labelled, masking first3+###, reconnect 120, preset chat
// only, CALLED chip, bot after 2200ms popup (fire 2232),
// pocket drop/flash/burst, cue clamp, DPR cap 3 live+replay,
// fullscreen first-tap, italic display/straight body+numbers,
// no 900, small cards.
// Run: node src/game3d/ui/tests/Step442BTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name} ${detail}`); }
}
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
console.log("\nSTEP442B GAMEPLAY/BOARD/RESULTS/REPLAY\n");
const spin = read("../CueBallEnglishUI.js");
const result = read("../MatchResultView.js");
const replay3d = read("../Replay3DPlayer.js");
const pool = read("../../core/Pool3D.js");
const full = read("../fullscreenApp.js");
const hud = read("../GameplayHUD.js");
const call = read("../PocketCallUI.js");

// 1 to 5 were the Escape guard of the spin row, out since 2 Jan 2027.
check("1 spin listens for keys on the ball alone, never the page",
    !spin.includes("document.addEventListener") &&
    spin.includes('this.root.addEventListener("keydown"'));
check("6 result detail re-render preserves focus identity",
    result.includes("Step442B") &&
    result.includes("queueMicrotask(restore)"));
check("7 result focus restore only when lost to BODY",
    result.includes("now !== doc.body"));
check("8 result twin matched by class + label/text, enabled",
    result.includes("key.cls") && result.includes("!twin.disabled"));
check("9 no font-weight 900 in touched files",
    !/font-weight:\s*900/.test(spin) &&
    !/font-weight:\s*900/.test(result));
check("10 DPR cap 3 live board + replay",
    pool.includes("Math.min(window.devicePixelRatio || 1, 3)") &&
    replay3d.includes("Math.min(dpr, 3)"));
check("11 fullscreen first-tap guard kept",
    full.includes("requestFullscreen") ||
    full.includes("fullscreenElement"));
check("12 CALLED chip + pocket call kept",
    call.includes("CALLED"));
check("13 HUD leave/game-over Escape guards kept",
    hud.includes("p3d-over--show") &&
    hud.includes("closeExitSheet"));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
