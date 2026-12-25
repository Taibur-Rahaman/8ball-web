// Step412 board/phone launch lane: table fills its FinalMatch
// slot exactly (camera margin/distance), callout spec size,
// chip colours = ball colours, avatar disc inset, SHOOT/power
// anchored on short phones, wide HUD stage scale, Offline
// splash (FinalOffline). Geometry through the real camera.
// Run: node src/game3d/ui/tests/Step412BoardPhoneTest.js
import { readFileSync } from "node:fs";
import * as THREE from "three";
import GameplayCamera from "../../camera/GameplayCamera.js";
import { CAMERA_SETTINGS, CameraModes } from "../../camera/CameraModes.js";
import { hudSafeArea } from "../../camera/hudSafeArea.js";
import { TABLE } from "../../table/PoolTable.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name} ${detail}`); }
}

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
        w: Math.max(...xs) - Math.min(...xs),
        h: Math.max(...ys) - Math.min(...ys) };
}
const near = (a, b, tol = 2) => Math.abs(a - b) <= tol;

console.log("\nSTEP412 BOARD/PHONE\n");
// Design P table 10,187,304,560; residual is aspect only
// (outer 6.0x10.8 = 1:1.8 vs design 304x560 = 1:1.842).
const P = frame(390, 844);
check("A1 P table x/w exact design slot", near(P.x, 10) && near(P.w, 304), JSON.stringify(P));
check("A2 P table centred in band, dh aspect-only -12.8",
    near(P.y, 193.4) && near(P.h, 547.2), JSON.stringify(P));
// Design L table 122,56,600,326.
const L = frame(844, 390);
check("A3 L table y/h exact design slot", near(L.y, 56) && near(L.h, 326), JSON.stringify(L));
check("A4 L table centred, dw aspect-only -13.2",
    near(L.x, 128.6) && near(L.w, 586.8), JSON.stringify(L));
const W = frame(1920, 1080);
check("A5 wide table fills insets (was dy-35 dw-57)",
    near(W.y, 72) && near(W.h, 936) && near(W.w, 1684.8), JSON.stringify(W));

const th = readFileSync(new URL("../arenaTheme.js", import.meta.url), "utf8");
const block = th.slice(th.indexOf("Step412 board/phone launch lane"));
check("B1 callout P40 wide70 bars 18.3x6.2",
    block.includes(".p3d-banner__title{font-size:40px}") &&
    block.includes(".p3d-banner__title{font-size:70px}") &&
    block.includes("width:18.3px;height:6.2px"));
check("B2 chip colours = 3D ball colours",
    block.includes("--chip:#F6B81C") && block.includes("--chip:#DF1B2D") &&
    block.includes("--chip:#12B45E"));
check("B3 avatar image disc inset 80%",
    block.includes(".p3d-ava-art>svg{width:80%;height:80%;margin:10%"));
check("B4 P SHOOT bottom-anchored, power shrinks short screens",
    block.includes("bottom:calc(62px + env(safe-area-inset-bottom") &&
    block.includes("height:min(288px,calc(100dvh - 530px))"));
check("B5 wide HUD stage scale >=1600",
    block.includes("@media (min-width:1600px) and (orientation:landscape)") &&
    block.includes("flex-basis:410px;height:72px"));

const mp = readFileSync(new URL("../MissingPages223.js", import.meta.url), "utf8");
const shared = readFileSync(new URL("../missingPages223Shared.js", import.meta.url), "utf8");
check("C1 Offline splash copy + TRY AGAIN 180x46",
    mp.includes("Can't reach the table server") &&
    mp.includes('"TRY AGAIN"') &&
    shared.includes("width:180px;height:46px"));
check("C2 offline/online listeners + show/hideOffline",
    mp.includes('addEventListener("offline"') &&
    mp.includes("showOffline()") && mp.includes("hideOffline()"));
check("C3 deliberate kept: no 90s, money untouched in block",
    !/90 seconds|prizeUnits|winnerPayout/.test(block));

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
