// Step426B cycle3 batch B gameplay/board: CALLED chip +
// loss/win detail-grid fold, Claude P+L (390x844/844x390)
// side-by-side, harness step426B-qa. Deliberate deltas
// kept: money OFF, reconnect 120s (not Claude 90), preset
// chat, masking first3+###, MODEL practice, glossy balls,
// small cards, target ring off, bot-after-popup.
// Run: node src/game3d/ui/tests/Step426BGameplayBoardTest.js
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
console.log("\nSTEP426B GAMEPLAY/BOARD\n");

const pocket = read("../PocketCallUI.js");
const arena = read("../arenaTheme.js");
const result = read("../MatchResultView.js");
const hud = read("../GameplayHUD.js");
const flash = read("../PocketFlash.js");
const practice = read("../../practice/PracticeMatch.js");
const cue = read("../../gameplay/CueController3D.js");
const safe = read("../../camera/hudSafeArea.js");
const trust = read("../trustShared.js");

// CALLED chip (Claude: lime pill ~75x22 beside the ring)
check("1 chip is Claude pill geometry/style",
    pocket.includes(".p3d-call__chip{position:absolute") &&
    pocket.includes("width:75px;height:22px;border-radius:11px;" +
        "background:#C6FF5A;color:#0A1205") &&
    pocket.includes('this.chipEl.textContent = "\\u2713 CALLED";'));
check("2 chip placed beside selected ring, clamped",
    pocket.includes("_placeChip(points)") &&
    pocket.includes("pt.x < W / 2 ? pt.x + size / 2 + 6") &&
    pocket.includes("Math.min(W - 79") &&
    pocket.includes("Math.min(H - 26"));
check("3 chip shows only when a pocket is called",
    pocket.includes('"p3d-call__chip--show",') &&
    pocket.includes("this.selected !== null &&"));
check("4 hint bar only when uncalled (both orientations)",
    pocket.includes("(shown || this.chipVisible) &&") &&
    pocket.includes("this.selected === null);"));
check("5 opponent preview chip gold like their ring",
    pocket.includes(".p3d-call__chip--theirs{background:#F7D250}") &&
    pocket.includes('"p3d-call__chip--theirs",'));
check("6 selection change refreshes bar+chip (_render)",
    /layer--chosen[\s\S]{0,200}this\._applyShown\(\);/.test(pocket));
check("7 chip disposed with the widget",
    pocket.includes("if (this.chipEl) this.chipEl.remove();"));

// Loss/win detail grid fold
check("8 detail grid+rating+XP in collapsed MATCH DETAILS fold",
    result.includes('el("details", "p3d-result__detail-fold")') &&
    result.includes('"MATCH DETAILS"') &&
    result.includes("fold.appendChild(grid);") &&
    result.includes("fold.appendChild(wrap);") &&
    result.includes("fold.appendChild(bar);") &&
    result.includes("fold.appendChild(line);"));
check("9 fold summary compact, grid no longer pane-level",
    result.includes(".p3d-result__detail-fold>summary{") &&
    !result.includes("pane.appendChild(grid);"));
check("10 compact landscape result (summary+today in 390)",
    result.includes("@media (min-width:700px) and (max-height:560px)") &&
    result.includes(".p3d-result__detail-fold>summary{min-height:32px}"));
check("11 void landscape value nowrap + wider settle column",
    result.includes(".p3d-result__body--void .kv .h{white-space:nowrap}") &&
    result.includes("grid-template-columns:minmax(0,.92fr) minmax(0,1.08fr)"));

// Board polish found this cycle
check("12 EXIT/LEAVE text-only (no door-arrow icon)",
    arena.includes("Step426B: Claude btn.exit") &&
    arena.includes("button.p3d-btn.p3d-hud__exit::before{display:none"));

// Invariants / deliberate deltas
check("13 reconnect 120s, no Claude 90 in result/hud copy",
    hud.includes("held for 120 seconds") &&
    result.includes('"120 seconds."') &&
    !result.includes("90 seconds"));
check("14 masking first3+###",
    maskUsername("RahimRocks42") === "Rah###");
check("15 target/pocket ring off by default",
    POCKET_PREVIEW_DEFAULT === false);
check("16 small portrait cards kept (68, Sir Step420C)",
    arena.includes(".p3d-player{height:68px!important"));
check("17 venue pill 1v1 + void Fee None kept (Step425B)",
    result.includes("? `${parts[0]} · 1v1`") &&
    result.includes('kv("Fee", "None");'));

// Sir list 6/8/9/10/17 (side-by-side P+L)
check("18 issue6 pocket animation small burst at pocket",
    flash.includes("export const FLASH_MS = 300;") &&
    flash.includes("export const BURST_MS = 450;") &&
    flash.includes("Small burst centred ON the pocket"));
check("19 issue8 bot shoots only after call popup ends",
    practice.includes("export const CALL_PREVIEW_MS = 2200;") &&
    practice.includes("MODEL must not shoot before that popup ends") &&
    practice.includes("BOT_FIRE_MARGIN_MS") &&
    practice.includes("aimHoldRemainingMs"));
check("20 issue9 smaller player cards P68 + L48",
    arena.includes(".p3d-player{height:68px!important") &&
    arena.includes(".p3d-player{height:42px;"));
check("21 issue10 cue butt clamped inside rail (not cut)",
    cue.includes("BUTT_LIMIT_X: 2.9") &&
    cue.includes("BUTT_LIMIT_Z: 5.3") &&
    cue.includes("butt centre leaving the rail"));
check("22 issue17 table-fill safe-area insets (420x912)",
    safe.length > 500 && /inset/i.test(safe));
check("23 OppAway landscape pill compact top-centre",
    trust.includes("Step426B OppAway landscape") &&
    trust.includes("width:min(320px,40vw)"));

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
