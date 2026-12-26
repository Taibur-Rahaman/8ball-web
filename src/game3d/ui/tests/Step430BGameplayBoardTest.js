// Step430B cycle4 batch B gameplay/board/results.
// Base step429-merged (live 30d111b9). Claude At-the-table
// P390x844/L844x390 + iPhone 420x912 side-by-side, harness
// step430B-qa. Fixes: BIH strip clip/cover, result kv
// numbers italic, replay landscape transport below fold.
// Deliberate deltas kept: money OFF, MODEL, masking
// first3+###, reconnect 120s, preset chat, small cards,
// target ring off, bot-after-2200ms-popup, CALLED chip.
// Run: node src/game3d/ui/tests/Step430BGameplayBoardTest.js
import { readFileSync } from "node:fs";
import { maskUsername } from "../../../../shared/identity/maskUsername.js";
import { POCKET_PREVIEW_DEFAULT }
    from "../../gameplay/AimController3D.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name} ${detail}`); }
}
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
console.log("\nSTEP430B GAMEPLAY/BOARD\n");

const arena = read("../arenaTheme.js");
const typo = read("../arenaTypography.js");
const replay = read("../ReplaysView.js");
const pocket = read("../PocketCallUI.js");
const flash = read("../PocketFlash.js");
const practice = read("../../practice/PracticeMatch.js");
const cue = read("../../gameplay/CueController3D.js");
const hud = read("../GameplayHUD.js");
const result = read("../MatchResultView.js");

// Cycle4 fixes
check("1 portrait strip grows, hint on own line (no clip)",
    arena.includes("Step430B cycle4") &&
    arena.includes(".p3d-strip{height:auto;min-height:34px") &&
    arena.includes(".p3d-strip__hint{display:block}"));
check("2 landscape strip hidden by design, status carries BIH",
    arena.includes(".p3d-strip { display: none !important; }"));
check("3 kv settle values straight tabular, not italic .h",
    typo.includes("#app .px .kv .h{font-style:normal!important;") &&
    typo.includes("font-variant-numeric:tabular-nums"));
check("3b b/strong capped at 800, never bolder-to-900",
    typo.includes("#app .px b,#app .px strong{font-weight:800}"));
check("4 replay landscape stage compact, transport in fold",
    replay.includes("height:calc(100dvh - 326px);min-height:84px") &&
    replay.includes(".p3d-replays__playerbar{min-height:40px}"));

// Font system (Step428) in board/results scope
check("5 title italic 28P/24L tokens",
    typo.includes('title: "italic 800 28px') &&
    typo.includes('titleLandscape: "italic 800 24px'));
check("6 names/numbers straight condensed 800 tabular",
    typo.includes('[class*="__name"]') &&
    typo.includes("font-style:normal!important;font-weight:800!important;\n font-variant-numeric:tabular-nums"));
check("7 no 900 weight declaration in board/result sources",
    !/font\s*:\s*(italic\s+)?900\b|font-weight\s*:\s*900\b/
        .test(arena + typo + replay + result + hud));

// Board invariants / Sir list
check("8 CALLED chip 75x22 lime pill beside ring",
    pocket.includes("width:75px;height:22px;border-radius:11px;") &&
    pocket.includes('this.chipEl.textContent = "\\u2713 CALLED";'));
check("9 pocket animation small burst at drop start",
    flash.includes("export const FLASH_MS = 300;") &&
    flash.includes("export const BURST_MS = 450;") &&
    flash.includes("export const BURST_COUNT = 12;"));
check("10 bot/MODEL only after 2200ms call popup",
    practice.includes("export const CALL_PREVIEW_MS = 2200;") &&
    practice.includes("BOT_FIRE_MARGIN_MS") &&
    practice.includes("aimHoldRemainingMs"));
check("11 cue butt clamped inside rail (not cut off screen)",
    cue.includes("BUTT_LIMIT_X: 2.9") &&
    cue.includes("BUTT_LIMIT_Z: 5.3"));
check("12 target/pocket ring off while aiming",
    POCKET_PREVIEW_DEFAULT === false);
check("13 small player cards P68 / L42 kept",
    arena.includes(".p3d-player{height:68px!important") &&
    arena.includes(".p3d-player{height:42px;"));
check("14 masking first3+###", maskUsername("RahimRocks42") === "Rah###");
check("15 reconnect 120s kept (not Claude 90)",
    hud.includes("held for 120 seconds") &&
    result.includes('"120 seconds."'));
check("16 result detail fold + 1v1 small-v kept",
    result.includes('el("details", "p3d-result__detail-fold")') &&
    result.includes("? `${parts[0]} · 1v1`"));

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
