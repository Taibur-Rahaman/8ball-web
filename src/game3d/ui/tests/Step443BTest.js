// Step443B cycle14 batch B gameplay/board/results/replay.
// Base step442-work (pushed 243d91f5). P420x912 + L912x420
// harness step443B-qa (23 scenes x2) + board/result
// 390x844/844x390 + probes before/after. Fixes: spectator
// result Escape never handled (stacked Leave "KEEP WATCHING"
// over the aria-modal card, focus inside + backdrop, P+L);
// tournament result trap element-scoped (backdrop click ->
// BODY -> Escape stacked Leave; close left focus on hidden
// OPEN THE BRACKET); replay SPEED/PAUSE-3D label-changing
// re-render missed focus-twin match (focus fell to
// scrubber); win SHARE door hid its own pane (focus BODY).
// Kept: money OFF, MODEL labelled, masking first3+###,
// reconnect 120, preset chat only, CALLED chip, bot after
// 2200ms popup (fire 2232), pocket drop/flash/burst, cue
// clamp, DPR cap 3 live+replay, fullscreen first-tap,
// italic display/straight body+numbers, no 900, small
// cards, iPhone insets inside HUD band.
// Run: node src/game3d/ui/tests/Step443BTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name} ${detail}`); }
}
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
console.log("\nSTEP443B GAMEPLAY/BOARD/RESULTS/REPLAY\n");
const spect = read("../SpectatorResultView.js");
const tres = read("../TournamentResultView.js");
const replay = read("../ReplaysView.js");
const result = read("../MatchResultView.js");
const replay3d = read("../Replay3DPlayer.js");
const pool = read("../../core/Pool3D.js");
const full = read("../fullscreenApp.js");
const hud = read("../GameplayHUD.js");
const call = read("../PocketCallUI.js");
const spin = read("../CueBallEnglishUI.js");

check("1 spectator capture-phase modal key guard",
    spect.includes("Step443B") &&
    spect.includes('"_onModalKey"') === false &&
    spect.includes("this._onModalKey") &&
    spect.includes('"keydown", this._onModalKey, true'));
check("2 spectator Escape = BACK/onClose, stops HUD Leave",
    spect.includes('event.key === "Escape"') &&
    spect.includes("event.stopPropagation?.()") &&
    spect.includes("this.onClose()"));
check("3 spectator Tab stays on BACK, hide blurs hidden focus",
    spect.includes("this.backButton.focus?.()") &&
    spect.includes("active.blur?.()"));
check("4 tournament capture-phase modal key guard",
    tres.includes("Step443B") &&
    tres.includes("this._onModalKey") &&
    tres.includes('"keydown", this._onModalKey, true'));
check("5 tournament Escape closes + Tab cycles card buttons",
    tres.includes("this.close()") &&
    tres.includes("this._cardButtons()"));
check("6 tournament close blurs focus inside hidden card",
    tres.includes("active.blur?.()") &&
    tres.includes("this.element?.contains?.(active)"));
check("7 replay SPEED family twin match",
    replay.includes("/^SPEED /.test(focusKey.text)"));
check("8 replay PAUSE/RESUME 3D twin match",
    replay.includes('"PAUSE 3D"') &&
    replay.includes('"RESUME 3D"'));
check("9 win SHARE door hands focus to selected tab",
    result.includes("focusWasInHiddenPane") &&
    result.includes("this.tabButtons?.[index]?.focus?.()"));
check("10 Step442B spin/result guards kept",
    spin.includes('"keydown", this._onEscape, true') &&
    result.includes("queueMicrotask(restore)"));
check("11 no font-weight 900 in touched files",
    ![spect, tres, replay, result].some(
        (s) => /font-weight:\s*900/.test(s)));
check("12 DPR cap 3 live board + replay",
    pool.includes("Math.min(window.devicePixelRatio || 1, 3)") &&
    replay3d.includes("Math.min(dpr, 3)"));
check("13 fullscreen first-tap guard kept",
    full.includes("requestFullscreen") ||
    full.includes("fullscreenElement"));
check("14 CALLED chip + HUD Escape guards kept",
    call.includes("CALLED") &&
    hud.includes("closeExitSheet"));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
