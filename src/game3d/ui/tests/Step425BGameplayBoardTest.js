// Step425B cycle2 batch B gameplay/board: Claude P+L
// (390x844 / 844x390) side-by-side fixes. DOM harness
// step425B-qa. Deliberate deltas kept: money OFF,
// reconnect 120s (not Claude 90), preset chat, masking
// first3+###, MODEL practice, glossy balls, small cards,
// target ring off, bot-after-popup.
// Run: node src/game3d/ui/tests/Step425BGameplayBoardTest.js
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
console.log("\nSTEP425B GAMEPLAY/BOARD\n");

const hud = read("../GameplayHUD.js");
const arena = read("../arenaTheme.js");
const emote = read("../EmoteBar.js");
const result = read("../MatchResultView.js");
const bih = read("../missingScreensShared.js");
const waiting = read("../missingPages223Shared.js");
const practice = read("../../practice/PracticeMatch.js");
const ball = read("../../balls/PoolBall.js");
const flash = read("../PocketFlash.js");

// Fixes
check("1 chat bubble name space not collapsed (nbsp)",
    emote.includes("who.textContent = `${name}:\\u00a0`;"));
check("2 EXIT plain label, no arrow glyph",
    hud.includes('"p3d-btn p3d-hud__exit", "EXIT"') &&
    hud.includes('? "LEAVE" : "EXIT";') &&
    !hud.includes("\\u21aa EXIT"));
check("3 portrait strip below chat bubble row (top126)",
    arena.includes(".p3d-strip{top:calc(126px"));
// Step427A: row bottom 3 (card h42), chip rack shown,
// fine-aim left follows budgeted safe-area (env0 = 20px).
check("4 landscape card group label + chips visible",
    arena.includes(".p3d-player__row{display:flex;position:absolute;right:10px;bottom:3px}") &&
    arena.includes(".p3d-player__chips{display:flex!important"));
check("5 landscape fine-aim clear of phrases (bottom74)",
    arena.includes(".p3d-fineaim{left:calc(20px + min(env(safe-area-inset-left,0px),30px));bottom:74px;height:88px}"));
check("6 watching portrait cards match small-card height 68",
    arena.includes("#app.p3d-watching .px.p3d-hud .p3d-player{height:68px!important}") &&
    !arena.includes("p3d-watching .px.p3d-hud .p3d-player{height:92px"));
check("7 watching rotate hidden both orientations",
    (arena.match(/p3d-watching \.px\.p3d-hud \.p3d-hud__rotate\{display:none!important\}/g) || []).length === 2);
check("8 watching landscape spectator centred, LEAVE left",
    arena.includes(".p3d-spectator{top:62px;left:50%;transform:translateX(-50%)}") &&
    arena.includes("button.p3d-btn.p3d-hud__exit{top:110px!important;left:10px!important;right:auto;width:98px}"));
check("9 BIH tip compact + landscape bottom-right",
    bih.includes(".ms-bih__tip p{margin:4px 0 8px;font-size:13.5px") &&
    bih.includes(".ms-bih__tip{left:auto;right:76px") &&
    bih.includes("width:min(220px,32vw)"));
check("10 Waiting landscape leave note inside fold rules",
    waiting.includes("Step425B (FinalWaitingL)") &&
    waiting.includes(".mp-waiting-leave{margin-top:0;font-size:11.5px"));
check("11 Win/Loss venue pill gains 1v1 when venue only",
    result.includes('? `${parts[0]} · 1v1`'));
check("12 Void Fee None when entry returned in full",
    result.includes("// Entry returned in full: no fee was taken.") &&
    result.includes('kv("Fee", "None");'));
check("13 Void portrait actions pinned to foot",
    result.includes(".p3d-result__body--void .p3d-result__actions{margin-top:auto}"));
check("14 Loss REMATCH dark (existing) + venue loss pill",
    result.includes(".px.p3d-result--loss .p3d-result__again{") &&
    result.includes("p3d-result__venue--loss"));

// Invariants / deliberate deltas
check("15 reconnect 120s in leave + void copy",
    hud.includes("held for 120 seconds") &&
    result.includes('"120 seconds."') &&
    !result.includes("90 seconds"));
check("16 masking first3+###",
    maskUsername("RahimRocks42") === "Rah###" &&
    maskUsername("Raf###") === "Raf###");
check("17 preset chat only (typed send refuses)",
    emote.includes("sendText()") && emote.includes("return false;"));
check("18 MODEL practice label + bot-after-popup kept",
    practice.includes("MODEL must not shoot before that popup ends"));
check("19 target/pocket ring off by default",
    POCKET_PREVIEW_DEFAULT === false);
check("20 glossy balls clearcoat low roughness",
    ball.includes("MeshPhysicalMaterial") &&
    ball.includes("roughness: 0.045") &&
    ball.includes("clearcoatRoughness: 0.03"));
check("21 pocket flash ring+burst present",
    flash.length > 500 && /ring|burst|particle/i.test(flash));
check("22 small portrait cards kept (68, not Claude 97)",
    arena.includes(".p3d-player{height:68px!important"));

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
