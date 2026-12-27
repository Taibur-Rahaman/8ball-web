// Step431B cycle5 batch B gameplay/board.
// Base step430-work (live 940e4d1a). Claude At-the-table
// P390x844/L844x390 + iPhone 420x912/912x420 side-by-side,
// harness step431B-qa (18 scenes). Fixes: BIH tip covered
// fine aim; power meter had no slider role/aria/keyboard.
// Deliberate deltas kept: money OFF, computer/Easy-Medium-Hard
// labelled, no MODEL word (Step446 Sir 27 Dec), never
// human/paid bots, masking first3+###, reconnect 120s,
// preset chat only, SHOOT off-table, small cards, target
// ring off, bot-after-2200ms-popup, CALLED chip, glossy
// ball number rotates with the ball.
// Run: node src/game3d/ui/tests/Step431BGameplayBoardTest.js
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
console.log("\nSTEP431B GAMEPLAY/BOARD\n");

const shared = read("../missingScreensShared.js");
const power = read("../AimPowerUI.js");
const arena = read("../arenaTheme.js");
const typo = read("../arenaTypography.js");
const pocket = read("../PocketCallUI.js");
const flash = read("../PocketFlash.js");
const practice = read("../../practice/PracticeMatch.js");
const hud = read("../GameplayHUD.js");
const result = read("../MatchResultView.js");
const ball = read("../../balls/PoolBall.js");
const emote = read("../EmoteBar.js");
const scene = read("../../gameplay/GameplayScene.js");

// Cycle5 fixes
check("1 fine aim hides while placing (tip covered ZOOM)",
    shared.includes(
        "body.p3d-placing .p3d-fineaim{display:none!important}") &&
    shared.includes(
        "body.p3d-placing .p3d-shoot{display:none!important}"));
check("2 power is a slider: role/label/min/max/now/orientation",
    power.includes('setAttribute?.("role", "slider")') &&
    power.includes('"Power. Pull down, then let go to shoot"') &&
    power.includes('setAttribute?.("aria-valuemin", "0")') &&
    power.includes('setAttribute?.("aria-valuemax", "100")') &&
    power.includes('"aria-orientation", "vertical"') &&
    power.includes("this.root.tabIndex = 0"));
check("3 aria-valuenow follows update() percent",
    power.includes('setAttribute?.("aria-valuenow",') &&
    power.includes("String(Math.round(p * 100))"));
check("4 keyboard: arrows 5, Enter shoots, Escape cancels",
    power.includes('key === "ArrowUp"') &&
    power.includes("? 0.05") &&
    power.includes('key === "Enter" && this.isCharging') &&
    power.includes('key === "Escape" && this.isCharging') &&
    power.includes("power < MIN_SHOT_POWER"));
check("5 keydown listener removed on dispose",
    power.includes('removeEventListener?.("keydown", this._onKey)'));

// Board invariants / Sir list (re-verified cycle5)
check("6 CALLED chip 75x22 lime pill beside ring",
    pocket.includes("width:75px;height:22px;border-radius:11px;") &&
    pocket.includes('this.chipEl.textContent = "\\u2713 CALLED";'));
check("7 pocket animation 300/450/12 at drop start",
    flash.includes("export const FLASH_MS = 300;") &&
    flash.includes("export const BURST_MS = 450;") &&
    flash.includes("export const BURST_COUNT = 12;"));
check("8 bot/computer only after 2200ms call popup",
    practice.includes("export const CALL_PREVIEW_MS = 2200;") &&
    practice.includes("BOT_FIRE_MARGIN_MS") &&
    practice.includes("aimHoldRemainingMs"));
check("9 Step446 COMPUTER + Easy/Medium/Hard, no MODEL, never human",
    computerName("MODEL_MEDIUM") === "COMPUTER" &&
    practiceTag("MODEL_EASY") === "PRACTICE · Easy" &&
    practiceTag("MODEL_MEDIUM") === "PRACTICE · Medium" &&
    practiceTag("MODEL_HARD") === "PRACTICE · Hard" &&
    !/MODEL/.test(computerName("MODEL_MEDIUM") +
        practiceTag("MODEL_EASY") + practiceTag("MODEL_MEDIUM") +
        practiceTag("MODEL_HARD")));
check("10 cue butt clipped at rail, true-scale, tip unmoved",
    CUE.BUTT_LIMIT_X === 2.9 && CUE.BUTT_LIMIT_Z === 5.3 &&
    cueRailLength({ x: 0, z: 4.6 }, { x: 0, z: -1 }) <
        CUE.LENGTH &&
    cueRailLength({ x: 0, z: 4.6 }, { x: 0, z: -1 }) >=
        CUE.MIN_VISIBLE_LENGTH &&
    cueRailLength({ x: 0, z: 0 }, { x: 0, z: 1 }) ===
        CUE.LENGTH);
check("11 target/pocket ring off while aiming",
    POCKET_PREVIEW_DEFAULT === false);
check("12 small player cards P68 / L42 kept",
    arena.includes(".p3d-player{height:68px!important") &&
    arena.includes(".p3d-player{height:42px;"));
check("13 masking first3+###",
    maskUsername("RahimRocks42") === "Rah###");
check("14 reconnect 120s kept (not Claude 90)",
    hud.includes("held for 120 seconds") &&
    result.includes('"120 seconds."'));
check("15 preset chat only, no free-text input",
    emote.includes("sendText()") &&
    !emote.includes('createElement("input")') &&
    !emote.includes('createElement("textarea")'));
check("16 SHOOT gated off-table: hidden BIH/game-over, " +
    "enabled only aiming+canShootInput",
    scene.includes("const controlsVisible = !this.ballInHand.active") &&
    scene.includes("this.shootButton.setEnabled(aiming && canShootInput({"));
check("17 glossy ball: clearcoat physical material, " +
    "mesh quaternion follows physics body (number rotates)",
    ball.includes("MeshPhysicalMaterial") &&
    ball.includes("clearcoat: qualityClearcoat()") &&
    ball.includes("this.mesh.quaternion.set(r.x, r.y, r.z, r.w)"));
check("18 Step446 iPhone insets exact: P108/69/42/4 notch122/50, L54/60/36 budgeted",
    PORTRAIT_INSETS.top === 108 && PORTRAIT_INSETS.right === 69 &&
    PORTRAIT_INSETS.bottom === 42 && PORTRAIT_INSETS.left === 4 &&
    LANDSCAPE_COLUMN === 6 &&
    hudSafeArea(420, 912, { top: 59, bottom: 34 }).top === 122 &&
    hudSafeArea(420, 912, { top: 59, bottom: 34 }).bottom === 50 &&
    hudSafeArea(420, 912, { top: 59, bottom: 34 }).right === 69 &&
    hudSafeArea(912, 420, { left: 59, right: 59, bottom: 21 }).top === 54 &&
    hudSafeArea(912, 420, { left: 59, right: 59, bottom: 21 }).bottom === 60 &&
    hudSafeArea(912, 420, { left: 59, right: 59, bottom: 21 }).left === 36 &&
    hudSafeArea(912, 420, { left: 59, right: 59, bottom: 21 }).right === 36);
check("19 fonts: title italic tokens, names/numbers straight",
    typo.includes('title: "italic 800 28px') &&
    typo.includes('titleLandscape: "italic 800 24px') &&
    typo.includes('[class*="__name"]') &&
    typo.includes("font-style:normal!important;font-weight:800!important;"));
check("20 FreeResult: practice eyebrow, no money/rating move",
    hud.includes("FREE PRACTICE · ") &&
    hud.includes('["USDT", "None in, none out"]') &&
    hud.includes('["Rating", "No change"]'));
check("21 watching hides shoot/power/spin/fineaim",
    arena.includes("#app.p3d-watching .p3d-fineaim") &&
    arena.includes("#app.p3d-watching .p3d-shoot"));

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
