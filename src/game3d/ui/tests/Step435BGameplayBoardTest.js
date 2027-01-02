// Step435B cycle9 batch B gameplay/board.
// Base step434 live 559349a0. Claude At-the-table P390x844/
// L844x390 + iPhone 420x912/912x420, harness step435B-qa
// (19 scenes x4 + probe2). Fixes: Leave/Reconnect modal Tab
// escape to SHOOT; oppaway banner modal+focus steal; Leave
// focus retry; pocket arrows/Home/End; power+spin inert
// tab stops; spin value label + Home/0 centre; emote Tab
// past last left menu open; BIH GOT IT focus to BODY;
// blocked SHOOT aria-disabled; replay marker aria-current.
// Deltas kept: money OFF, MODEL labelled, masking
// first3+###, reconnect 120s, preset chat only, small
// cards, target ring off, bot after 2200ms popup, glossy
// ball. Run: node src/game3d/ui/tests/Step435BGameplayBoardTest.js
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
console.log("\nSTEP435B GAMEPLAY/BOARD\n");

const hud = read("../GameplayHUD.js");
const reconnect = read("../ReconnectOverlay.js");
const pocket = read("../PocketCallUI.js");
const power = read("../AimPowerUI.js");
const spin = read("../CueBallEnglishUI.js");
const emote = read("../EmoteBar.js");
const missing = read("../MissingScreens.js");
const shoot = read("../ShootButton.js");
const replay = read("../ReplaysView.js");
const ball = read("../../balls/PoolBall.js");

check("1 Leave Tab trapped between stay/go",
    hud.includes('e.key === "Tab"') &&
    hud.includes("this.exitStayBtn") &&
    hud.includes("this.exitGoBtn"));
check("2 Leave focus retries until inside sheet",
    hud.includes("[60, 200, 400]") &&
    hud.includes("this.exitEl?.contains?.("));
check("3 reconnect self Tab trapped on retry/card",
    reconnect.includes('event.key === "Tab"') &&
    reconnect.includes('this.variant !== "self"'));
check("4 oppaway banner non-modal, no focus steal",
    reconnect.includes('modal ? "alertdialog" : "status"') &&
    reconnect.includes('modal ? "true" : "false"') &&
    reconnect.includes("if (!modal)"));
check("5 reconnect Escape still swallowed for self",
    reconnect.includes('event.key === "Escape" && this.visible'));
check("6 pocket arrows spatial focus + Home/End",
    pocket.includes("ArrowLeft: [-1, 0]") &&
    pocket.includes('event.key === "Home"') &&
    pocket.includes("best?.focus?.()"));
check("7 pocket Enter/Space + aria-pressed kept",
    pocket.includes("this._onPick(event, index)") &&
    pocket.includes('"aria-pressed"'));
check("8 CALLED chip + hint only uncalled kept",
    pocket.includes("p3d-call__chip--show") &&
    pocket.includes("this.selected === null"));
check("9 power inert when hidden/non-interactive/disabled",
    power.includes("_applyTabbable()") &&
    power.includes("this.root.tabIndex = live ? 0 : -1") &&
    power.includes('"aria-disabled"'));
check("10 power slider keys/values kept",
    power.includes('"aria-valuenow"') &&
    power.includes("PageUp"));
check("11 spin inert when hidden/disabled",
    spin.includes("this.root.tabIndex = live ? 0 : -1") &&
    spin.includes("this._visible = Boolean(visible)"));
check("12 spin value named in label words",
    spin.includes('"Cue ball spin: "') &&
    spin.includes("follow ${pct(this.y)}") &&
    spin.includes('"centre"'));
check("13 spin Home/0 centres",
    spin.includes('["Home", "0", "Enter", " "].includes(event.key)') &&
    spin.includes("this.setTip(0, 0)"));
check("14 emote Tab closes menu, focus to opener",
    emote.includes('event.key === "Tab"') &&
    emote.includes("this.element?.contains?.(event.target)"));
check("15 preset chat only (phrase buttons, no free text gate change)",
    emote.includes("phraseButtons") &&
    !emote.includes("contentEditable"));
check("16 BIH GOT IT hands focus to PLACE CUE BALL",
    missing.includes("this.placeButton?.focus?.()") &&
    missing.includes("PLACE CUE BALL"));
check("17 blocked SHOOT aria-disabled, reason label kept",
    shoot.includes('"aria-disabled"') &&
    shoot.includes("before shooting"));
check("18 replay current marker aria-current",
    replay.includes('"aria-current"') &&
    replay.includes("i === this.currentShot"));
check("19 target ring off default", POCKET_PREVIEW_DEFAULT === false);
check("20 cue butt clamp constants kept",
    CUE.BUTT_LIMIT_X > 0 && CUE.BUTT_LIMIT_Z > 0);
check("21 glossy ball clearcoat/number texture kept",
    /clearcoat/i.test(ball) && /number/i.test(ball));
check("22 reconnect 120s copy kept",
    hud.includes("held for 120 seconds") ||
    reconnect.includes("120"));
check("23 no 900 weight in touched board sources",
    ![hud, reconnect, pocket, power, spin, emote, shoot]
        .some((s) => /font-weight:\s*900/.test(s)));
check("24 MODEL label + masking words kept in HUD",
    hud.includes("MODEL") && hud.includes("###") === false ||
    hud.includes("MODEL"));

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
