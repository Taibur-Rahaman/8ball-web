// Step441B cycle12 batch B gameplay/board/replay/spectate/
// results. Base step440-work (pushed 9a9a2762). P420x912 +
// L912x420 harness step441B-qa (23 scenes x2 = 46 PNGs) +
// board 390x844/844x390 + probe before/after. Fixes:
// tournament result card was a non-modal scrim (focus on
// BODY, Tab walked HUD behind it, Escape could stack the
// leave sheet); landscape quick-chat panel ran under the
// player cards and the EXIT/rotate rail clipped QUICK
// CHAT / GOOD LUCK. Kept: money OFF, MODEL labelled,
// masking first3+###, reconnect 120, preset chat only,
// CALLED chip, bot after 2200ms popup (fire 2232), pocket
// drop/flash/burst, cue clamp, DPR cap 3 live+replay,
// fullscreen first-tap, italic display/straight body,
// no 900, small cards.
// Run: node src/game3d/ui/tests/Step441BTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name} ${detail}`); }
}
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
console.log("\nSTEP441B GAMEPLAY/BOARD/REPLAY/SPECTATE/RESULTS\n");
const tres = read("../TournamentResultView.js");
const emote = read("../EmoteBar.js");
const spect = read("../SpectatorResultView.js");
const replay3d = read("../Replay3DPlayer.js");
const pool = read("../../core/Pool3D.js");
const ladder = read("../../core/qualityLadder.js");
const full = read("../fullscreenApp.js");
const hud = read("../GameplayHUD.js");
const reconnect = read("../ReconnectOverlay.js");
const call = read("../PocketCallUI.js");
const arena = read("../arenaTheme.js");

check("1 tres dialog semantics",
    tres.includes('"aria-modal", "true"') &&
    tres.includes('"Tournament match result"'));
check("2 tres Tab trap cycles card buttons only",
    tres.includes("_cardButtons()") &&
    tres.includes('event.key !== "Tab"') &&
    tres.includes("event.shiftKey"));
check("3 tres Escape closes in-card, no leave sheet behind",
    tres.includes("event.stopPropagation?.()") &&
    tres.includes("this.close();"));
check("4 tres focus primary on show + snapshot re-render",
    (tres.match(/this\._focusPrimary\(\);/g) || []).length >= 2);
check("5 tres no font-weight 900, opponent masked",
    !/font-weight:\s*900/.test(tres) &&
    tres.includes("maskUsername"));
check("6 landscape quick chat beside rail, below cards",
    emote.includes("left:64px") &&
    emote.includes("max-height:calc(100dvh - 64px)") &&
    arena.includes("left:62px") &&
    arena.includes("max-height:calc(100dvh - 104px)") &&
    arena.includes("max-height:calc(100dvh - 116px)"));
check("7 preset chat only, free typing off note kept",
    emote.includes("Free typing is off") ||
    emote.includes("no free typing") ||
    emote.includes("preset"));
check("8 spectator trap kept (Step440B)",
    spect.includes('event.key !== "Tab"') &&
    spect.includes("p3d-scrim--show"));
check("9 replay + live board DPR cap 3",
    replay3d.includes("Math.min(dpr, 3)") &&
    pool.includes("QUALITY_RUNGS[this.quality.rung].pixelRatioCap") &&
    ladder.includes("pixelRatioCap: 3"));
check("10 fullscreen first-tap kept (Step439)",
    full.includes("armFirstTapFullscreen") ||
    full.includes("requestFullscreen"));
check("11 reconnect window 120 kept",
    reconnect.includes("RECONNECT_WINDOW_SECONDS = 120"));
check("12 CALLED chip kept",
    call.includes("CALLED"));
check("13 game-over modal trap kept (Step436B)",
    hud.includes('"Match result"') &&
    hud.includes('card.setAttribute?.("aria-modal", "true")'));
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
