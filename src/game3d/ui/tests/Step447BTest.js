// Step447B cycle16 batch B board/gameplay HUD + practice.
// Base step446-work (live 0e1f7fe0). Re-verifies Sir queue
// 8-17 (step446-fix-queue.md) at P420x912/P390x844/P360x740/
// P320x568 + L912x420/L844x390/L740x360/L568x320, harness
// step447B-qa (fixtures, NOT Sir's phone). Fixes: short-
// portrait rail compression (power~fine overlap 320x568),
// small-landscape heading/sound/card2 overlaps (740/568),
// landscape heading box ends before sound, small-landscape
// power meter clear of SHOOT (568). Kept: money OFF,
// reconnect 120s, masking, preset chat only, CALLED chip,
// bot fire 2232ms, pocket burst, cue clamp, DPR cap 3,
// glossy clearcoat ball w/ rotating number texture,
// fullscreen first-tap, font rule, practice 30/50/70.
// Run: node src/game3d/ui/tests/Step447BTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name} ${detail}`); }
}
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
console.log("\nSTEP447B BOARD/HUD/PRACTICE\n");
const hud = read("../GameplayHUD.js");
const power = read("../AimPowerUI.js");
const spin = read("../CueBallEnglishUI.js");
const fine = read("../FineAim.js");
const shoot = read("../ShootButton.js");
const arena = read("../arenaTheme.js");
const levels = read("../../practice/practiceLevels.js");
const practiceAi = read("../../practice/PracticeAI.js");
const emotes = read("../../../../shared/constants/Emotes.js");
const emoteBar = read("../EmoteBar.js");
const call = read("../PocketCallUI.js");
const pool = read("../../core/Pool3D.js");
const ball = read("../../balls/PoolBall.js");
const full = read("../fullscreenApp.js");
const safe = read("../../camera/hudSafeArea.js");
const practicePage = read("../MissingPages223Lazy.js");

// Queue 8-12 practice
check("8 caption exact Practice vs the computer",
    levels.includes('PRACTICE_CAPTION = "Practice vs the computer"'));
check("9 Easy/Medium/Hard labels, no MODEL label",
    /label:\s*"Easy"/.test(levels) && /label:\s*"Medium"/.test(levels) &&
    /label:\s*"Hard"/.test(levels) && !/label:\s*"MODEL/.test(levels));
check("10 Pro hidden, code kept",
    levels.includes("ALL_PRACTICE_LEVELS") && /hidden:\s*true/.test(levels) &&
    practiceAi.includes("planShotPro"));
check("11 AI win targets 30/50/70",
    levels.includes("MODEL_EASY]: 0.30") &&
    levels.includes("MODEL_MEDIUM]: 0.50") &&
    levels.includes("MODEL_HARD]: 0.70"));
check("12 practice navbar in page",
    practicePage.includes("mp-practice-nav") ||
    practicePage.includes("PAGE_NAV_ITEMS"));

// Queue 13-16 panel/board/heading + Step447B small-size fixes
check("13 portrait rail + landscape horizontal panel",
    hud.includes("--s446-rail") &&
    hud.includes("@media (orientation:landscape) and (max-height:700px)"));
check("13b short portrait rail compresses (447B)",
    hud.includes("Step447B short portrait") &&
    spin.includes("top:242px") &&
    power.includes("height:calc(100dvh - 502px)"));
check("14 landscape panel items horizontal row",
    fine.includes("flex-direction:row") && power.includes("left:396px") &&
    shoot.includes("right:8px"));
check("14b small landscape power clear of SHOOT (447B)",
    power.includes("max-width:640px") &&
    power.includes("width:calc(100dvw - 484px)"));
check("15 board reserve matches panel (hudSafeArea)",
    // Step450 merge: 450B slim columns 56 -> 52.
    safe.includes("Step448") && safe.includes("LANDSCAPE_COLUMN = 52"));
check("15b small landscape cards shrink + heading slot (447B)",
    hud.includes("max-width:210px") && hud.includes("left:224px;right:264px") &&
    arena.includes("Step447B: sound sits"));
check("16 whose-move heading at very top",
    hud.includes("p3d-hud__match-line{position:absolute;top:4px") &&
    hud.includes("top:5px;left:272px;right:316px"));
check("16b heading box ends before sound (447B)",
    !hud.includes("left:272px;right:272px"));

// Queue 17 chat presets + emoji, no typing
const sirPresets = ["Nice play", "Excellent shot", "Good luck",
    "Nice shot", "Unlucky", "Oops", "Thanks", "Good game"];
check("17 Sir presets in order + emoji, shared list",
    sirPresets.every((t) => emotes.includes(`"${t}"`)) &&
    emotes.indexOf("Nice play") < emotes.indexOf("Excellent shot") &&
    emotes.includes("👏") && emotes.includes("🎱"));
check("17b no custom typing in match chat",
    emotes.includes("return false") &&
    !/<input|<textarea/.test(emoteBar));

// Extras kept
check("bot-after-popup fire 2232ms path kept",
    read("../../practice/PracticeMatch.js").includes("2232"));
check("CALLED chip kept", call.includes("✓ CALLED") ||
    call.includes("\\u2713 CALLED"));
check("cue tip clamp kept", spin.includes("normaliseTipOffset"));
check("DPR cap 3", pool.includes("Math.min(window.devicePixelRatio || 1, 3)"));
check("glossy ball clearcoat + number texture",
    ball.includes("clearcoat") && ball.includes("getBallTexture"));
check("fullscreen first-tap kept",
    full.includes("first") && /pointerdown|touchend|click/.test(full));
check("font rule italic 800 display, no 900 in HUD css",
    hud.includes('italic 800 17px') && !/font:[^;]*\b900\b/.test(hud));
check("masking on board names", hud.includes("maskUsername"));
check("money OFF: no deposit/payout wiring in HUD",
    !/deposit|payout/i.test(hud.split("Step446D")[1] || ""));

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
