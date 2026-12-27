// Step432B cycle6 batch B gameplay/board.
// Base step431-work (live 669de367). Claude At-the-table
// P390x844/L844x390 + iPhone 420x912/912x420 side-by-side,
// harness step432B-qa (18 scenes). Fixes: spin disc had no
// role/label/tabindex (focus fell to invisible presets,
// Enter fired FOLLOW unseen); closed presets opacity-0 but
// visibility-visible so still tabbable.
// Deliberate deltas kept: money OFF, computer/Easy-Medium-Hard
// labelled, no MODEL word (Step446 Sir 27 Dec), never
// human/paid bots, masking first3+###, reconnect 120s,
// preset chat only, SHOOT off-table, small cards, target
// ring off, bot-after-2200ms-popup, CALLED chip, glossy
// ball number rotates with the ball.
// Run: node src/game3d/ui/tests/Step432BGameplayBoardTest.js
import { readFileSync } from "node:fs";
import { maskUsername } from "../../../../shared/identity/maskUsername.js";
import { POCKET_PREVIEW_DEFAULT }
    from "../../gameplay/AimController3D.js";
import { cueRailLength, CUE }
    from "../../gameplay/CueController3D.js";
import { hudSafeArea, PORTRAIT_INSETS, LANDSCAPE_COLUMN }
    from "../../camera/hudSafeArea.js";
import { computerName, practiceTag }
    from "../../practice/practiceLevels.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name} ${detail}`); }
}
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
console.log("\nSTEP432B GAMEPLAY/BOARD\n");

const spin = read("../CueBallEnglishUI.js");
const arena = read("../arenaTheme.js");
const power = read("../AimPowerUI.js");
const shared = read("../missingScreensShared.js");
const typo = read("../arenaTypography.js");
const pocket = read("../PocketCallUI.js");
const flash = read("../PocketFlash.js");
const practice = read("../../practice/PracticeMatch.js");
const hud = read("../GameplayHUD.js");
const result = read("../MatchResultView.js");
const ball = read("../../balls/PoolBall.js");
const emote = read("../EmoteBar.js");
const scene = read("../../gameplay/GameplayScene.js");

// Cycle6 fixes
check("1 spin disc is a labelled focusable button",
    spin.includes('setAttribute?.("role", "button")') &&
    spin.includes('setAttribute?.("aria-label", "Cue ball spin")') &&
    spin.includes('setAttribute?.("aria-expanded", "false")') &&
    spin.includes("this.root.tabIndex = 0"));
check("2 spin keyboard: Enter/Space toggle, arrows nudge, " +
    "Escape closes without HUD exit sheet",
    spin.includes('key === "Enter" || key === " "') &&
    spin.includes("ArrowUp: [0, step]") &&
    spin.includes("this.setPreset(this.x + dx, this.y + dy)") &&
    spin.includes('key === "Escape"') &&
    spin.includes("event.stopPropagation?.()"));
check("3 aria-expanded syncs on tap/preset/reset paths",
    spin.includes("_setPresetsOpen(false)") &&
    spin.includes('open ? "true" : "false"') &&
    !spin.includes('classList.toggle("p3d-english--presets-open")') &&
    !spin.includes('classList.remove("p3d-english--presets-open")'));
check("4 closed presets unreachable: visibility hidden, " +
    "open visible (not opacity-only tabbable)",
    arena.includes("opacity:0;visibility:hidden;pointer-events:none") &&
    arena.includes(
        "p3d-english--presets-open .p3d-english__presets{" +
        "opacity:1;visibility:visible;pointer-events:auto"));
check("5 spin keydown listener removed on dispose",
    spin.includes('removeEventListener("keydown", this._onKey)'));

// Board invariants / Sir list (re-verified cycle6)
check("6 power slider role/aria/keyboard kept (cycle5)",
    power.includes('setAttribute?.("role", "slider")') &&
    power.includes('key === "ArrowUp"') &&
    power.includes("power < MIN_SHOT_POWER"));
check("7 power hit area widens past 44px track target",
    power.includes("left: -22px") && power.includes("right: -22px"));
check("8 fine aim + SHOOT hide while placing (BIH)",
    shared.includes(
        "body.p3d-placing .p3d-fineaim{display:none!important}") &&
    shared.includes(
        "body.p3d-placing .p3d-shoot{display:none!important}"));
check("9 CALLED chip 75x22 lime pill beside ring",
    pocket.includes("width:75px;height:22px;border-radius:11px;") &&
    pocket.includes('this.chipEl.textContent = "\\u2713 CALLED";'));
check("10 pocket animation 300/450/12 at drop start",
    flash.includes("export const FLASH_MS = 300;") &&
    flash.includes("export const BURST_MS = 450;") &&
    flash.includes("export const BURST_COUNT = 12;"));
check("11 bot/computer only after 2200ms call popup",
    practice.includes("export const CALL_PREVIEW_MS = 2200;") &&
    practice.includes("BOT_FIRE_MARGIN_MS") &&
    practice.includes("aimHoldRemainingMs"));
check("12 Step446 COMPUTER + Easy/Medium/Hard, no MODEL, never human",
    computerName("MODEL_MEDIUM") === "COMPUTER" &&
    practiceTag("MODEL_EASY") === "PRACTICE · Easy" &&
    practiceTag("MODEL_MEDIUM") === "PRACTICE · Medium" &&
    practiceTag("MODEL_HARD") === "PRACTICE · Hard" &&
    !/MODEL/.test(computerName("MODEL_MEDIUM") +
        practiceTag("MODEL_EASY") + practiceTag("MODEL_MEDIUM") +
        practiceTag("MODEL_HARD")));
check("13 cue butt clipped at rail, true-scale, tip unmoved",
    CUE.BUTT_LIMIT_X === 2.9 && CUE.BUTT_LIMIT_Z === 5.3 &&
    cueRailLength({ x: 0, z: 4.6 }, { x: 0, z: -1 }) <
        CUE.LENGTH &&
    cueRailLength({ x: 0, z: 0 }, { x: 0, z: 1 }) ===
        CUE.LENGTH);
check("14 target/pocket ring off while aiming",
    POCKET_PREVIEW_DEFAULT === false);
check("15 small player cards P68 / L42 kept",
    arena.includes(".p3d-player{height:68px!important") &&
    arena.includes(".p3d-player{height:42px;"));
check("16 masking first3+###",
    maskUsername("RahimRocks42") === "Rah###");
check("17 reconnect 120s kept (not Claude 90)",
    hud.includes("held for 120 seconds") &&
    result.includes('"120 seconds."'));
check("18 preset chat only, no free-text input",
    emote.includes("sendText()") &&
    !emote.includes('createElement("input")') &&
    !emote.includes('createElement("textarea")'));
check("19 SHOOT gated off-table aiming+canShootInput",
    scene.includes("const controlsVisible = !this.ballInHand.active") &&
    scene.includes("this.shootButton.setEnabled(aiming && canShootInput({"));
check("20 glossy ball clearcoat, number rotates with body",
    ball.includes("MeshPhysicalMaterial") &&
    ball.includes("clearcoat: qualityClearcoat()") &&
    ball.includes("this.mesh.quaternion.set(r.x, r.y, r.z, r.w)"));
check("21 Step449B iPhone insets exact budgeted inside reserves",
    PORTRAIT_INSETS.top === 138 && PORTRAIT_INSETS.right === 56 &&
    PORTRAIT_INSETS.bottom === 52 && PORTRAIT_INSETS.left === 6 &&
    LANDSCAPE_COLUMN === 56 &&
    hudSafeArea(420, 912, { top: 59, bottom: 34 }).top === 152 &&
    hudSafeArea(420, 912, { top: 59, bottom: 34 }).bottom === 60 &&
    hudSafeArea(420, 912, { top: 59, bottom: 34 }).right === 56 &&
    hudSafeArea(912, 420, { left: 59, right: 59, bottom: 21 }).top === 52 &&
    hudSafeArea(912, 420, { left: 59, right: 59, bottom: 21 }).bottom === 4 &&
    hudSafeArea(912, 420, { left: 59, right: 59, bottom: 21 }).left === 86 &&
    hudSafeArea(912, 420, { left: 59, right: 59, bottom: 21 }).right === 86);
check("22 fonts italic titles, straight names/numbers",
    typo.includes('title: "italic 800 28px') &&
    typo.includes('titleLandscape: "italic 800 24px') &&
    typo.includes('[class*="__name"]') &&
    typo.includes("font-style:normal!important;font-weight:800!important;"));
check("23 FreeResult practice, no money/rating move",
    hud.includes("FREE PRACTICE · ") &&
    hud.includes('["USDT", "None in, none out"]') &&
    hud.includes('["Rating", "No change"]'));
check("24 watching hides shoot/power/spin/fineaim",
    arena.includes("#app.p3d-watching .p3d-fineaim") &&
    arena.includes("#app.p3d-watching .p3d-shoot"));
check("25 ball rows role=img with N left label",
    hud.includes('panel.chips.setAttribute("role", "img")') &&
    hud.includes("`${remaining} left`"));

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
