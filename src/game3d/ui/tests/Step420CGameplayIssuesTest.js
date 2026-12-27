// Step420C: Sir gameplay issues 6,7,8,9,10,17 (26 Dec), both
// portrait 420x912 and landscape 912x420. Pins + invariants:
// glossy balls untouched, computer/Easy-Medium-Hard label
// (Step446, Sir 27 Dec: no MODEL word, never human), reconnect 120, masking,
// money OFF (no money code in the changed surfaces).
// Run: node src/game3d/ui/tests/Step420CGameplayIssuesTest.js
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { buildShotMessage } from "../HudModel.js";
import PocketFlash, { FLASH_MS, BURST_MS, BURST_COUNT } from "../PocketFlash.js";
import AimController3D, { POCKET_PREVIEW_DEFAULT } from "../../gameplay/AimController3D.js";
import { aimHoldMs, CALL_PREVIEW_MS, AIM_SWEEP_MS, AIM_HOLD_MS } from "../../practice/PracticeMatch.js";
import { CUE } from "../../gameplay/CueController3D.js";
import GameplayCamera from "../../camera/GameplayCamera.js";
import { CAMERA_SETTINGS, CameraModes } from "../../camera/CameraModes.js";
import { hudSafeArea, PORTRAIT_INSETS, LANDSCAPE_COLUMN, LANDSCAPE_TOP, LANDSCAPE_BOTTOM } from "../../camera/hudSafeArea.js";
import { TABLE } from "../../table/PoolTable.js";
import { RECONNECT_WINDOW_SECONDS } from "../ReconnectOverlay.js";
import { maskUsername } from "../../../../shared/identity/maskUsername.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name} ${detail}`); }
}
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
console.log("\nSTEP420C GAMEPLAY ISSUES 6,7,8,9,10,17\n");

// 6: ordinary pot no banner; big moments callout; burst at pocket
{
    const base = { gameOver: false, foul: false, rerack: false, lastShotLegal: true, lastShotContinues: true };
    check("6a ordinary pot: no big banner", buildShotMessage({ ...base, lastShotPotted: [4] }) === null);
    check("6b multi/bank/run callouts kept",
        buildShotMessage({ ...base, lastShotPotted: [4, 5] }).level === 2 &&
        buildShotMessage({ ...base, lastShotPotted: [4], lastShotKind: "bank" }).title === "BANK SHOT" &&
        buildShotMessage({ ...base, lastShotPotted: [8], breakAndRun: true }).level === 4);
    check("6c small burst timing/count (Step427A: 450ms)", FLASH_MS === 300 && BURST_MS === 450 && BURST_COUNT === 12);
    const scene = { objects: [], add(o) { this.objects.push(o); }, remove(o) { this.objects = this.objects.filter((x) => x !== o); } };
    let cb = null;
    const flash = new PocketFlash({ scene, raf: (fn) => { cb = fn; }, reducedMotion: () => false });
    const hole = flash.holes[0];
    const made = flash.pocket({ number: 3, mesh: { position: { x: hole.x, y: 0.1, z: hole.z } } });
    check("6d burst centred on pocket", made && made.burst &&
        Math.abs(made.mesh.position.x - hole.x) < 1e-9 &&
        Math.abs(made.burst.geometry.attributes.position.getX(0) - hole.x) < 1e-6);
    cb(0); cb(BURST_MS);
    check("6e burst cleans up", scene.objects.length === 0 && flash.active.length === 0);
    check("6f wired in main3d (Step427A drop-start, not impacts)", /gameplay\.pocketFlash =\s*new PocketFlash\(\{ scene: pool\.scene \}\)/.test(read("../../main3d.js")) && !/effects: new PocketFlash/.test(read("../../main3d.js")));
}

// 7: no target ring aiming; called pocket server kept; placing hidden
{
    check("7a pocket preview default off", POCKET_PREVIEW_DEFAULT === false);
    const aim = new AimController3D(new THREE.Scene());
    aim.direction.set(1, 0, 0);
    aim.predict({ x: 0, y: 0, z: 0 }, [{ getPosition: () => ({ x: 2.2, z: 0 }) }]);
    aim.updateGuides({ x: 0, y: 0, z: 0 });
    check("7b ring hidden while aiming/moving cue", aim.pocketRing.visible === false);
    aim.dispose();
    const scene = read("../../gameplay/GameplayScene.js");
    check("7c called pocket kept + placing rings disabled/hidden",
        scene.includes("calledPocket: this.shot.calledPocket") &&
        scene.includes("this.pocketCallUI.setEnabled(!placing && !preview)"));
}

// 8: bot/computer shoots only after 2200ms popup ends
{
    // Step427A: actual sweep elapsed is 512 (33 steps, first
    // immediate), so hold is 1720 and fire is >=2232 (2200+32 margin) for
    // preview AND no-preview shots alike.
    check("8a gate maths: elapsed 512+hold >= 2200", CALL_PREVIEW_MS === 2200 &&
        aimHoldMs(AIM_SWEEP_MS, AIM_HOLD_MS, true) === 1720);
    check("8b no preview: same 2232 floor (Step427A+margin)", aimHoldMs(520, 320, false) === 1720);
    check("8c both bot paths gated",
        read("../../bots/BotMatch.js").includes("aimHoldRemainingMs(aimStartedAt, this.now(),") &&
        read("../../practice/PracticeMatch.js").includes("aimHoldMs(sweepMs,"));
}

// 9+17 CSS + geometry both orientations
function frame(width, height) {
    const camera = new THREE.PerspectiveCamera(45, width / height, 1, 300);
    const gc = new GameplayCamera(camera);
    gc.setAspect(width / height);
    gc.setSafeArea(hudSafeArea(width, height), width, height);
    const s = CAMERA_SETTINGS[CameraModes.TOP_DOWN];
    camera.fov = s.fov;
    camera.position.set(0, gc._fitDistance(s.fov) * s.distanceScale, 0);
    if (height > width) camera.up.set(0, 0, -1);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
    const hw = TABLE.PLAY_WIDTH / 2 + TABLE.RAIL_WIDTH + 0.1;
    const hl = TABLE.PLAY_LENGTH / 2 + TABLE.RAIL_WIDTH + 0.1;
    const xs = [], ys = [];
    for (const x of [-hw, hw]) for (const z of [-hl, hl]) {
        const p = new THREE.Vector3(x, 0, z).project(camera);
        xs.push((p.x + 1) / 2 * width); ys.push((1 - p.y) / 2 * height);
    }
    return { x: Math.min(...xs), y: Math.min(...ys),
        w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys),
        right: Math.max(...xs), bottom: Math.max(...ys) };
}
{
    const theme = read("../arenaTheme.js");
    const block = theme.slice(theme.indexOf("Step420C gameplay issues"));
    check("9a portrait card 68 avatar32 chip15",
        block.includes("height:68px!important") &&
        block.includes(".p3d-player__avatar{width:32px;height:32px") &&
        block.includes(".p3d-chip{width:15px;height:15px;flex:0 0 15px"));
    check("9b landscape avatar32 chip15 compact card (Step427A h42)",
        block.includes("height:42px") &&
        (block.match(/width:32px;height:32px/g) || []).length >= 2);
    // Step446: P top108/right69@420/bottom42/left4; L heading54/panel60/sides6.
    check("17a Step446 insets P/L exact", PORTRAIT_INSETS.top === 108 && PORTRAIT_INSETS.right === 69 &&
        PORTRAIT_INSETS.bottom === 42 && PORTRAIT_INSETS.left === 4 &&
        LANDSCAPE_COLUMN === 6 && LANDSCAPE_TOP === 54 && LANDSCAPE_BOTTOM === 60 &&
        hudSafeArea(420, 912).right === 69 && hudSafeArea(390, 844).right === 64.5 &&
        hudSafeArea(360, 800).right === 60);
    const P = frame(420, 912), L = frame(912, 420), W = frame(1920, 1080);
    console.log("  P420x912", JSON.stringify(P));
    console.log("  L912x420", JSON.stringify(L));
    console.log("  W1920x1080", JSON.stringify(W));
    check("17b Step446 P max board 347x624.6@4,176.7, rail gap69, zero overlap",
        Math.abs(P.w - 347) < 0.5 && Math.abs(P.h - 624.6) < 0.5 &&
        Math.abs(P.x - 4) < 0.5 && Math.abs(P.y - 176.7) < 0.5 &&
        Math.abs(420 - P.right - 69) < 0.5 && Math.abs(P.bottom - 801.3) < 0.5, JSON.stringify(P));
    check("17c Step446 L max board 550.8x306@180.6,54, above panel60",
        Math.abs(L.w - 550.8) < 0.5 && Math.abs(L.h - 306) < 0.5 &&
        Math.abs(L.y - 54) < 0.5 && Math.abs(L.x - 180.6) < 0.5 &&
        Math.abs(L.right - 731.4) < 0.5 && Math.abs(L.bottom - 360) < 0.5, JSON.stringify(L));
    check("17d W unchanged fills insets", Math.abs(W.h - 936) < 2 && Math.abs(W.w - 1684.8) < 2);
}

// 10 cue shorter, pullback smaller, butt fade
{
    check("10a cue 3.5 pullback 0.65", CUE.LENGTH === 3.5 && CUE.CUE_PULLBACK_DISTANCE === 0.65);
    check("10b butt fade ramp in skin", read("../CueSkin.js").includes("alphaMap") &&
        read("../CueSkin.js").includes("0.35 + 0.65"));
}

// invariants
{
    // Step446: caption + Easy/Medium/Hard only, no MODEL label, never human.
    const levels = read("../../practice/practiceLevels.js");
    check("I1 Step446 computer/Easy-Medium-Hard labelling, no MODEL word",
        levels.includes('PRACTICE_CAPTION = "Practice vs the computer"') &&
        levels.includes('label: "Easy"') && levels.includes('label: "Medium"') &&
        levels.includes('label: "Hard"') && !levels.includes('label: "MODEL') &&
        levels.includes('return "COMPUTER"'));
    check("I2 reconnect 120 kept", RECONNECT_WINDOW_SECONDS === 120);
    check("I3 masking kept", maskUsername("Rakibul") !== "Rakibul");
    const changed = ["../HudModel.js", "../PocketFlash.js", "../../camera/hudSafeArea.js"]
        .map(read).join("");
    check("I4 money untouched in changed surfaces",
        !/prizeUnits|winnerPayout|depositsEnabled\s*[:=]\s*true|payoutsEnabled\s*[:=]\s*true/.test(changed));
}
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
