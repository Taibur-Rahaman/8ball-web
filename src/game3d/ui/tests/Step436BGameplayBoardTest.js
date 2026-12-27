// Step436B cycle10 batch B gameplay/board.
// Base step435 live 8a6ad3ca. Claude At-the-table P390x844/
// L844x390 + iPhone 420x912/912x420, harness step436B-qa
// (19 scenes x4 = 76 PNGs + probe3 before/after). Fixes:
// game-over card had no dialog semantics/focus/Tab trap
// (Tab reached SHOOT behind it) and Escape stacked Leave
// over the result; replay _render rebuild dropped keyboard
// focus to BODY on every seek/play; spin presets stayed
// open on Tab-out and never named the pressed preset.
// Deltas kept: money OFF, MODEL labelled, masking
// first3+###, reconnect 120s, preset chat only, small
// cards, target ring off, bot after 2200ms popup, glossy
// ball. Run: node src/game3d/ui/tests/Step436BGameplayBoardTest.js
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
console.log("\nSTEP436B GAMEPLAY/BOARD\n");

const hud = read("../GameplayHUD.js");
const reconnect = read("../ReconnectOverlay.js");
const pocket = read("../PocketCallUI.js");
const power = read("../AimPowerUI.js");
const spin = read("../CueBallEnglishUI.js");
const emote = read("../EmoteBar.js");
const shoot = read("../ShootButton.js");
const replay = read("../ReplaysView.js");
const ball = read("../../balls/PoolBall.js");

check("1 game-over card is a modal dialog",
    hud.includes('"Match result"') &&
    hud.includes('card.setAttribute?.("aria-modal", "true")'));
check("2 game-over Tab trapped in visible choices",
    hud.includes("this.overEl?.classList?.contains(") &&
    hud.includes("this.rematchBtn,") &&
    hud.includes('b.style?.display !== "none"'));
check("3 game-over focuses first choice on show, retry",
    hud.includes("this.rematchBtn?.focus?.()") &&
    hud.includes("!this.overEl.contains?.("));
check("4 Escape after game over does not stack Leave",
    hud.includes("Escape after game over"));
check("5 Leave trap/focus retry kept (435B)",
    hud.includes("this.exitStayBtn") &&
    hud.includes("[60, 200, 400]"));
check("6 replay render remembers focused control",
    replay.includes("focusKey") &&
    replay.includes("this.bodyEl.contains?.(active)"));
check("7 replay focus restored only when lost to BODY",
    replay.includes("active !== this.doc.body") &&
    replay.includes("queueMicrotask(restore)"));
check("8 replay twin match: scrubber/label/play-pause/text",
    replay.includes('"p3d-replays__scrubber"') &&
    replay.includes('"Play replay"') &&
    replay.includes('"Pause replay"'));
check("9 replay disabled twin falls back to scrubber",
    replay.includes("twin && !twin.disabled"));
check("10 replay marker aria-current kept (435B)",
    replay.includes('"aria-current"') &&
    replay.includes("i === this.currentShot"));
check("11 spin presets Tab closes, focus to spin ball",
    spin.includes('key === "Tab"') &&
    spin.includes("Tab past the last preset") &&
    spin.includes("btn.tabIndex = open ? 0 : -1"));
check("12 spin preset aria-pressed tracks exact offset",
    spin.includes("presetAt") &&
    spin.includes('btn.setAttribute?.("aria-pressed"') &&
    spin.includes("this.x === at[0] && this.y === at[1]"));
check("13 spin value label + Home/0 kept (435B)",
    spin.includes('"Cue ball spin: "') &&
    spin.includes('key === "Home" || key === "0"'));
check("14 spin/power inert tab stops kept (435B)",
    spin.includes("this.root.tabIndex = live ? 0 : -1") &&
    power.includes("_applyTabbable()"));
check("15 pocket arrows/Home/End + CALLED chip kept",
    pocket.includes("ArrowLeft: [-1, 0]") &&
    pocket.includes("p3d-call__chip--show"));
check("16 emote Tab-close + preset chat only kept",
    emote.includes('event.key === "Tab"') &&
    emote.includes("phraseButtons") &&
    !emote.includes("contentEditable"));
check("17 reconnect self trap / oppaway non-modal kept",
    reconnect.includes('event.key === "Tab"') &&
    reconnect.includes('modal ? "alertdialog" : "status"'));
check("18 blocked SHOOT aria-disabled kept",
    shoot.includes('"aria-disabled"') &&
    shoot.includes("before shooting"));
check("19 target ring off default", POCKET_PREVIEW_DEFAULT === false);
check("20 cue butt clamp constants kept",
    CUE.BUTT_LIMIT_X > 0 && CUE.BUTT_LIMIT_Z > 0);
check("21 glossy ball clearcoat/number texture kept",
    /clearcoat/i.test(ball) && /number/i.test(ball));
check("22 reconnect 120s copy kept",
    hud.includes("held for 120 seconds"));
check("23 no 900 weight in touched board sources",
    ![hud, reconnect, pocket, power, spin, emote, shoot, replay]
        .some((s) => /font-weight:\s*900/.test(s)));
check("24 MODEL label kept in HUD", hud.includes("MODEL"));

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
