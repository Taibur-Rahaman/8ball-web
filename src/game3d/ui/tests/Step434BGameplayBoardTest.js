// Step434B cycle8 batch B gameplay/board.
// Base step433 live bf233bf3. Claude At-the-table P390x844/
// L844x390 + iPhone 420x912/912x420, harness step434B-qa
// (19 scenes + probe). Fixes: reconnect Escape opened Leave
// behind alertdialog; phrases focus lost/board tab walk;
// ZOOM toggle no aria-pressed; fine-aim arrows + keyboard
// hold; power slider Home/End/Page keys; spin preset keys
// bubbling into spin nudge/popup toggle + focus drop.
// Deltas kept: money OFF, MODEL labelled, masking
// first3+###, reconnect 120s, preset chat only, small
// cards, target ring off, bot after 2200ms popup.
// Run: node src/game3d/ui/tests/Step434BGameplayBoardTest.js
import { readFileSync } from "node:fs";
import { POCKET_PREVIEW_DEFAULT }
    from "../../gameplay/AimController3D.js";
import { CUE } from "../../gameplay/CueController3D.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name} ${detail}`); }
}
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
console.log("\nSTEP434B GAMEPLAY/BOARD\n");

const fine = read("../FineAim.js");
const power = read("../AimPowerUI.js");
const spin = read("../CueBallEnglishUI.js");
const emote = read("../EmoteBar.js");
const hud = read("../GameplayHUD.js");
const reconnect = read("../ReconnectOverlay.js");
const pocket = read("../PocketCallUI.js");
const ball = read("../../balls/PoolBall.js");
const scene = read("../../gameplay/GameplayScene.js");

// Cycle8 fixes
check("1 reconnect alertdialog aria-modal",
    reconnect.includes('root.setAttribute("aria-modal", "true")'));
check("2 reconnect Escape captured+swallowed while visible",
    reconnect.includes("this._onEscape") &&
    reconnect.includes('event.key === "Escape" && this.visible') &&
    reconnect.includes(
        'doc.addEventListener("keydown", this._onEscape, true)'));
check("3 reconnect focus in on show, back on hide",
    reconnect.includes("this._returnFocusTo") &&
    reconnect.includes("target.focus?.()") &&
    reconnect.includes("back.focus()"));
check("4 phrases open focuses first phrase, close returns",
    emote.includes("this.phraseButtons?.[0]?.focus?.()") &&
    emote.includes("_returnFocus()") &&
    emote.includes("this._opener"));
check("5 phrases Escape + send return focus",
    (emote.match(/_returnFocus\(\)/g) || []).length >= 3);
check("6 HUD phrases menu popup aria + sync",
    hud.includes('aria-haspopup", "menu"') &&
    emote.includes('querySelector?.(".p3d-hud__phrases")'));
check("7 ZOOM aria-pressed initial + synced with --on",
    fine.includes('zoom.setAttribute?.("aria-pressed", "false")') &&
    fine.includes('"aria-pressed", on ? "true" : "false"'));
check("8 fine-aim arrows nudge (Claude spec)",
    fine.includes('event.key === "ArrowLeft"') &&
    fine.includes("this._emit(-1, 1)") &&
    fine.includes("this._emit(1, 1)"));
check("9 fine-aim keyboard hold repeats, zoom no repeat",
    fine.includes("this._emit(sign, 1)") &&
    fine.includes("if (!event.repeat) this.zoom()"));
check("10 power slider Page/Home/End keys",
    power.includes('key === "PageUp" ? 0.25') &&
    power.includes('key === "Home" || key === "End"') &&
    power.includes('this.power = key === "End" ? 1 : 0'));
check("11 spin preset keys stay on preset buttons",
    spin.includes("p3d-english__preset\") ? event.target") &&
    spin.includes("btns[(i + 1) % btns.length]?.focus?.()"));
check("12 spin preset pick/Escape focus back to ball",
    spin.includes("this.presets.contains?.(") &&
    (spin.match(/this\.root\.focus\?\.\(\)/g) || []).length >= 2);

// Kept scope pins
check("13 target indicator off by default",
    POCKET_PREVIEW_DEFAULT === false);
check("14 cue butt clamp constants kept",
    CUE.BUTT_LIMIT_X > 0 && CUE.BUTT_LIMIT_Z > 0);
check("15 CALLED chip + pocket keyboard kept (433B)",
    pocket.includes('attr(marker, "aria-pressed", "false")') &&
    pocket.includes("CALLED"));
check("16 glossy ball clearcoat + number texture",
    ball.includes("clearcoat: qualityClearcoat()") &&
    ball.includes("roughness: 0.045") &&
    ball.includes("getBallTexture(this.number"));
check("17 reconnect 120s kept",
    reconnect.includes("RECONNECT_WINDOW_SECONDS = 120"));
check("18 controls hidden game-over/BIH in scene",
    scene.includes("const controlsVisible = !this.ballInHand.active") &&
    scene.includes("this.shootButton.setVisible(controlsVisible)"));
check("19 preset chat only, no free text",
    emote.includes("Free typing is off during matches") &&
    emote.includes("sendText()"));
check("20 power Escape stopPropagation kept (433B)",
    power.includes("event.stopPropagation?.()"));

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
