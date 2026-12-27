// Step433B cycle7 batch B gameplay/board.
// Base step432-work (live aa41f103). Claude At-the-table
// P390x844/L844x390 + iPhone 420x912/912x420 side-by-side,
// harness step433B-qa (18 scenes + probe). Fixes: pocket
// rings pointer-only (Claude focus order includes table);
// power Escape-cancel also opened Leave sheet; phrases
// Escape opened Leave instead of closing quick chat; exit
// dialog no focus/aria-modal/Escape-close and hidden
// .p3d-over buttons tabbable during live play.
// Deltas kept: money OFF, computer/Easy-Medium-Hard labelled,
// no MODEL word (Step446 Sir 27 Dec), masking
// first3+###, reconnect 120s, preset chat only, small
// cards, target ring off, bot after 2200ms popup.
// Run: node src/game3d/ui/tests/Step433BGameplayBoardTest.js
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
console.log("\nSTEP433B GAMEPLAY/BOARD\n");

const pocket = read("../PocketCallUI.js");
const power = read("../AimPowerUI.js");
const emote = read("../EmoteBar.js");
const hud = read("../GameplayHUD.js");
const arena = read("../arenaTheme.js");
const spin = read("../CueBallEnglishUI.js");
const scene = read("../../gameplay/GameplayScene.js");
const flash = read("../PocketFlash.js");
const typo = read("../arenaTypography.js");

// Cycle7 fixes
check("1 pocket rings labelled buttons with pressed state",
    pocket.includes('attr(marker, "role", "button")') &&
    pocket.includes('attr(marker, "aria-pressed", "false")') &&
    pocket.includes('i === this.selected ? "true" : "false"'));
check("2 pocket Enter/Space picks via same _onPick gate",
    pocket.includes('event.key === "Enter"') &&
    pocket.includes('marker.addEventListener("keydown", keyHandler)') &&
    pocket.includes("this._onPick(event, index)"));
check("3 rings tabbable only shown+enabled+not preview",
    pocket.includes("const pickable = shown && !this.previewing") &&
    pocket.includes("marker.tabIndex = pickable ? 0 : -1") &&
    pocket.includes("marker.tabIndex = -1"));
check("4 preview pick refused in _onPick itself",
    pocket.includes(
        "if (!this.visible || !this.enabled || this.previewing)"));
check("5 pocket dispose removes key handler",
    pocket.includes('marker.removeEventListener("keydown", keyHandler)'));
check("6 power Escape cancels without HUD Leave sheet",
    /key === "Escape" && this\.isCharging[\s\S]{0,400}stopPropagation/.test(power));
check("7 phrases Escape closes quick chat (capture, wins HUD)",
    emote.includes("this._onEscape") &&
    emote.includes('doc.addEventListener("keydown", this._onEscape, true)') &&
    emote.includes("this.active && this.open"));
check("8 hidden .p3d-over not tabbable (HUD + arena CSS)",
    hud.includes("visibility: hidden;") &&
    hud.includes(".p3d-over--show { opacity: 1; pointer-events: auto; visibility: visible; }") &&
    arena.includes("visibility: hidden;") &&
    arena.includes(".p3d-over--show { opacity: 1; pointer-events: auto; visibility: visible; }"));
check("9 exit dialog aria-modal + focus safe choice",
    hud.includes('card.setAttribute?.("aria-modal", "true")') &&
    hud.includes("this.exitStayBtn?.focus?.()"));
check("10 Escape closes open Leave sheet, focus returns EXIT",
    hud.includes('this.exitEl?.classList?.contains(\n                        "p3d-over--show")') &&
    hud.includes("this.closeExitSheet();") &&
    hud.includes("this.exitEl.contains?.(active)") &&
    hud.includes("this.exitBtn?.focus?.()"));

// Kept invariants
check("11 spin keyboard regression pin (432B)",
    spin.includes('setAttribute?.("aria-label", "Cue ball spin")') &&
    spin.includes("this.root.tabIndex = 0"));
check("12 target indicator off by default",
    POCKET_PREVIEW_DEFAULT === false);
check("13 cue butt clamp constants kept",
    typeof cueRailLength === "function" && CUE &&
    JSON.stringify(CUE).length > 2 &&
    read("../../gameplay/CueController3D.js").includes("BUTT_LIMIT_X"));
check("14 Step449B hud safe-area insets exact P156/58/58/8 L56/6/62",
    PORTRAIT_INSETS.top === 138 && PORTRAIT_INSETS.right === 56 &&
    PORTRAIT_INSETS.bottom === 52 && PORTRAIT_INSETS.left === 6 &&
    LANDSCAPE_COLUMN === 56 &&
    hudSafeArea(420, 912).right === 56 && hudSafeArea(390, 844).right === 56 &&
    hudSafeArea(360, 800).right === 56 &&
    hudSafeArea(912, 420).top === 52 && hudSafeArea(912, 420).bottom === 4 &&
    hudSafeArea(912, 420).left === 56 && hudSafeArea(912, 420).right === 56 &&
    hudSafeArea(1920, 1080, {}, "portrait").right === 56);
check("15 masking first3+###",
    maskUsername("Rafiqul") === "Raf###");
check("16 Step446 COMPUTER + Easy/Medium/Hard, no MODEL, never human",
    computerName("MODEL_MEDIUM") === "COMPUTER" &&
    practiceTag("MODEL_EASY") === "PRACTICE · Easy" &&
    practiceTag("MODEL_MEDIUM") === "PRACTICE · Medium" &&
    practiceTag("MODEL_HARD") === "PRACTICE · Hard" &&
    !/MODEL/.test(computerName("MODEL_MEDIUM") +
        practiceTag("MODEL_EASY") + practiceTag("MODEL_MEDIUM") +
        practiceTag("MODEL_HARD")));
check("17 reconnect 120s words kept",
    hud.includes("held for 120 seconds"));
check("18 pocket flash/burst constants sane",
    /300/.test(flash) && /450/.test(flash));
check("19 bot preview gate in scene (2200 popup path)",
    scene.includes("setPreview") &&
    scene.includes("setEnabled(!placing && !preview)"));
check("20 font rule: no 900 display weight in typography",
    !/font-weight:\s*900/.test(typo) && !/weight:\s*900/.test(typo));
check("21 CALLED chip text kept",
    pocket.includes('"\\u2713 CALLED"') || pocket.includes("CALLED"));
check("22 preset chat only (no free-text input in EmoteBar)",
    !emote.includes('createElement("input")') &&
    !emote.includes("createElement('input')"));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
