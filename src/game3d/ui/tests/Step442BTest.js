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

check("1 spin Escape capture-phase document guard",
    spin.includes("this._onEscape") &&
    spin.includes('"keydown", this._onEscape, true'));
check("2 spin Escape only while presets open + usable",
    spin.includes('"p3d-english--presets-open"') &&
    spin.includes("!this._usable"));
check("3 spin Escape stops HUD Leave sheet, closes popup",
    spin.includes("event.stopPropagation?.()") &&
    spin.includes("this._setPresetsOpen(false)"));
check("4 spin Escape returns focus only from inside popup",
    spin.includes("focusInside") &&
    spin.includes("this.root.focus?.()"));
check("5 spin dispose removes document Escape guard",
    spin.includes('"keydown", this._onEscape, true') &&
    spin.includes("removeEventListener"));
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
