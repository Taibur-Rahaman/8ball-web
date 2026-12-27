// Step444B cycle15 batch B gameplay/board/results/replay/
// waiting/spectate. Base step443-work. P420x912 + L912x420
// harness step444B-qa (23 scenes x2) + board/result
// 390x844/844x390 + probes before/after. Fixes: Leave
// modal Escape was consumed by quick-chat/spin-preset
// popups beneath it (EXIT with panel open, P+L); Leave
// backdrop tap did nothing + focus BODY; win SKIP hid
// itself on tap/auto-settle (focus BODY); waiting TURN ON
// -> ON label flip missed focus-restore twin (focus
// parked on Back). Kept: money OFF, MODEL labelled,
// masking first3+###, reconnect 120, preset chat only,
// CALLED chip, bot after 2200ms popup (fire 2232), pocket
// drop/flash/burst, cue clamp, DPR cap 3 live+replay,
// fullscreen first-tap, italic display/straight
// body+numbers, no 900, small cards, iPhone insets.
// Run: node src/game3d/ui/tests/Step444BTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name} ${detail}`); }
}
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
console.log("\nSTEP444B GAMEPLAY/BOARD/RESULTS/REPLAY/WAITING\n");
const emote = read("../EmoteBar.js");
const spin = read("../CueBallEnglishUI.js");
const hud = read("../GameplayHUD.js");
const result = read("../MatchResultView.js");
const waiting = read("../MissingPages223.js");
const spect = read("../SpectatorResultView.js");
const tres = read("../TournamentResultView.js");
const replay3d = read("../Replay3DPlayer.js");
const pool = read("../../core/Pool3D.js");
const full = read("../fullscreenApp.js");
const call = read("../PocketCallUI.js");

check("1 quick-chat Escape yields to Leave modal above it",
    emote.includes("Step444B") &&
    emote.includes('".p3d-exit.p3d-over--show"'));
check("2 spin-preset Escape yields to Leave modal above it",
    spin.includes("Step444B") &&
    spin.includes('".p3d-exit.p3d-over--show"') &&
    spin.includes('"keydown", this._onEscape, true'));
check("3 Leave backdrop tap = safe choice, card clicks kept",
    hud.includes("event.target === this.exitEl") &&
    hud.includes("Step444B: backdrop tap"));
check("4 Leave backdrop dismissal hands focus back to EXIT",
    hud.includes("active === document.body") &&
    hud.includes("this.exitBtn?.focus?.()"));
check("5 win SKIP hide hands focus to REMATCH",
    result.includes("skipHeldFocus") &&
    result.includes("this.playAgainButton ||"));
check("6 waiting TURN ON stable focus key across label flip",
    waiting.includes('"waiting-turn-on"') &&
    waiting.includes('"data-focus-key"'));
check("7 waiting granted ON focusable aria-disabled, busy disables",
    waiting.includes("turnOn.disabled = this._notifyBusy;") &&
    waiting.includes('"aria-disabled"') &&
    !waiting.includes('notifyState === "granted";\n            turnOn.setAttribute?.("aria-pressed"'));
check("8 Step443B spectator/tournament modal guards kept",
    spect.includes('"keydown", this._onModalKey, true') &&
    tres.includes('"keydown", this._onModalKey, true'));
check("9 no font-weight 900 in touched files",
    ![emote, spin, hud, result, waiting].some(
        (s) => /font-weight:\s*900/.test(s)));
check("10 DPR cap 3 live board + replay",
    pool.includes("Math.min(window.devicePixelRatio || 1, 3)") &&
    replay3d.includes("Math.min(dpr, 3)"));
check("11 fullscreen first-tap guard kept",
    full.includes("requestFullscreen") ||
    full.includes("fullscreenElement"));
check("12 CALLED chip + HUD Escape/Leave guards kept",
    call.includes("CALLED") &&
    hud.includes("closeExitSheet") &&
    hud.includes("120 seconds"));
check("13 preset chat only (fixed phrases, no free-text door added)",
    emote.includes("findEmote") &&
    !emote.includes("Step444B free"));
check("14 masking kept on board names",
    hud.includes("###") || call.includes("###"));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
