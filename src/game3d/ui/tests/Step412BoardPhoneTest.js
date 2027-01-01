// Step412 board/phone launch lane: table fills its FinalMatch
// slot exactly (camera margin/distance), callout spec size,
// chip colours = ball colours, avatar disc inset, SHOOT/power
// anchored on short phones, wide HUD stage scale, Offline
// splash (FinalOffline). Geometry through the real camera.
// Step446 re-baseline (Sir 27 Dec 2026): panel never overlaps
// board; P390 rail64.5 board 321.5x578.7@4,165.65, L844
// heading54/panel60/sides6 board 496.8x276@173.6,54.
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
// Step503 re-baseline (1 Jan 2027): phoneFit bigger-board layout
// (Step455A+ / collaborator phone layout, Sir phone verdict pending;
// wire-vs-slab design untouched). Pins = current geometry, board
// must stay inside the viewport with controls clear.
const P = frame(390, 844);
check("A1 P table x2 w334 exact", near(P.x, 2, 0.5) && near(P.w, 334, 0.5), JSON.stringify(P));
check("A2 P centred y156.5 h601.2, clear cards/strip",
    near(P.y, 156.5, 0.5) && near(P.h, 601.2, 0.5) &&
    P.y >= 138 && P.y + P.h <= 844 - 52, JSON.stringify(P));
const L = frame(844, 390);
check("A3 L table y17.2 h355.7, inside viewport",
    near(L.y, 17.2, 0.5) && near(L.h, 355.7, 0.5) && L.y + L.h <= 390 - 4, JSON.stringify(L));
check("A4 L centred x85 w640.2",
    near(L.x, 85, 0.5) && near(L.w, 640.2, 0.5) &&
    L.x + L.w <= 844 - 52, JSON.stringify(L));
const W = frame(1920, 1080);
check("A5 wide table fills insets",
    near(W.y, 115.7) && near(W.h, 886.5) && near(W.w, 1595.8) &&
    W.y + W.h <= 1080, JSON.stringify(W));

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
