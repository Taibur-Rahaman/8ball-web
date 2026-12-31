// TablePocketVisualTest - the table a player SEES (ARENA, 2026-12).
//
// The Arena restyle draws the table the way the design board
// (GameplayPortrait) does: big black pockets with a brown rim, the
// rail cut round them, green cushions ending in angled jaws, brass
// hugging the corners, and a straight-overhead view in which every
// edge of the table looks the same. All of it is visual. These
// checks pin the parts that matter for play:
//
//   A  the holes: where a corner ball can vanish, black is drawn;
//      the jaws the physics owns end on the drawn rims.
//   B  the pocket meshes, and the liner never standing where a ball
//      can roll.
//   C  the rail cut and the cushion ends.
//   D  the top-down view: all four edges of the table come out the
//      same thickness on a phone, which a wide lens did not do.
//   E  nothing here touched a physics number.
import * as THREE from "three";

import PoolTable, {
    TABLE, TABLE_VISUAL, VISUAL_POCKET, visualPocketCircles,
    pocketPositions, isCornerPocket, cushionFacings
} from "../PoolTable.js";
import GameplayCamera from "../../camera/GameplayCamera.js";
import { BALL_RADIUS } from "../../physics/PhysicsConstants.js";
import { CAMERA_SETTINGS, CameraModes } from "../../camera/CameraModes.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
}

const INCH = TABLE.PLAY_WIDTH / 50;           // a 9 ft bed is 50 in across
const BALL = BALL_RADIUS;                     // the game ball, 15% over regulation
const pockets = visualPocketCircles();
const points = pocketPositions();
const halfWidth = TABLE.PLAY_WIDTH / 2;
const halfLength = TABLE.PLAY_LENGTH / 2;
const backX = halfWidth + TABLE_VISUAL.CUSHION_DEPTH;
const backZ = halfLength + TABLE_VISUAL.CUSHION_DEPTH;

// Normalised ellipse distance: 1 on the outline, < 1 inside.
const inside = (p, x, z, ex, ez) =>
    ((x - p.x) / ex) ** 2 + ((z - p.z) / ez) ** 2;

// ============================================================
console.log("\n  -- A. the holes --");
// ============================================================

check("A1 one visible pocket per physics pocket, same order",
    pockets.length === 6 &&
    pockets.every((p, i) => p.corner === isCornerPocket(points[i])));

check("A2 every corner hole contains its physics capture circle - a corner ball only vanishes where black is drawn",
    pockets.filter((p) => p.corner).every((p) => {
        const i = pockets.indexOf(p);
        return Math.hypot(p.x - points[i].x, p.z - points[i].z) +
            TABLE.POCKET_RADIUS <= p.rx + 1e-9;
    }),
    pockets.filter((p) => p.corner).map((p) => {
        const i = pockets.indexOf(p);
        return (p.rx - Math.hypot(p.x - points[i].x, p.z - points[i].z) -
            TABLE.POCKET_RADIUS).toFixed(4);
    }).join(" "));

check("A3 a ball dropped at any hole's centre is wholly inside the black",
    pockets.every((p) => p.rx >= BALL && p.rz >= BALL));

check("A4 every hole sits behind its pocket point, never toward the table",
    pockets.every((p, i) =>
        Math.sign(p.x - points[i].x) === Math.sign(points[i].x) &&
        (p.corner
            ? Math.sign(p.z - points[i].z) === Math.sign(points[i].z)
            : p.z === points[i].z)));

check("A5 the rim surrounds the hole on every pocket",
    pockets.every((p) => p.rimX > p.rx && p.rimZ > p.rz));

// The jaws belong to the physics. The drawn pocket was fitted to
// them: both jaw tips of a corner end on the brown rim, and both of
// a side pocket end on the black outline itself.
const tips = cushionFacings().map((f) => ({
    pocket: f.pocket,
    x: f.anchor.x + f.noseDir.x * f.length,
    z: f.anchor.z + f.noseDir.z * f.length
}));

check("A6 every corner jaw tip lands on its pocket's brown rim",
    tips.filter((t) => pockets[t.pocket].corner).every((t) => {
        const p = pockets[t.pocket];
        const r = Math.hypot(t.x - p.x, t.z - p.z);
        return r >= p.rx - 0.01 && r <= p.rimX;
    }),
    tips.filter((t) => pockets[t.pocket].corner)
        .map((t) => Math.hypot(t.x - pockets[t.pocket].x,
            t.z - pockets[t.pocket].z).toFixed(3)).join(" "));

check("A7 every side jaw tip lands on its hole's outline",
    tips.filter((t) => !pockets[t.pocket].corner).every((t) => {
        const p = pockets[t.pocket];
        return Math.abs(inside(p, t.x, t.z, p.rx, p.rz) - 1) < 0.02;
    }),
    tips.filter((t) => !pockets[t.pocket].corner)
        .map((t) => inside(pockets[t.pocket], t.x, t.z,
            pockets[t.pocket].rx, pockets[t.pocket].rz).toFixed(3)).join(" "));

check("A8 no opening is narrower than the WPA mouth (corner 4.5 in, side 5 in)",
    VISUAL_POCKET.CORNER_RADIUS * 2 >= 4.5 * INCH &&
    VISUAL_POCKET.SIDE_RADIUS_Z * 2 >= 5 * INCH);

// RE-BASELINED 31 Dec: the design board's 18.5/21 units drew the
// corners about 25% wider than the middle pockets, although the
// corner is the tighter one.
check("A9 a corner hole is hardly wider than a middle one, with the same rim",
    VISUAL_POCKET.CORNER_RADIUS === 0.30 &&
    VISUAL_POCKET.CORNER_RADIUS / VISUAL_POCKET.SIDE_RADIUS_Z < 1.12 &&
    Math.abs((VISUAL_POCKET.CORNER_RIM - VISUAL_POCKET.CORNER_RADIUS) -
        (VISUAL_POCKET.SIDE_RIM_Z - VISUAL_POCKET.SIDE_RADIUS_Z)) < 1e-9);

// ============================================================
console.log("\n  -- B. the pocket meshes --");
// ============================================================

const table = new PoolTable({ cueRack: false });
table.group.updateMatrixWorld(true);

const groups = table.group.children.filter(
    (o) => o.name === "CornerPocket" || o.name === "SidePocket");
const parts = (name) => groups.flatMap(
    (g) => g.children.filter((m) => m.name === name));

check("B1 six pocket groups, one on each visible centre",
    groups.length === 6 && groups.every((g) => pockets.some((p) =>
        Math.abs(g.position.x - p.x) < 1e-9 &&
        Math.abs(g.position.z - p.z) < 1e-9)));

check("B2 each has a rim, a liner, an opening, a shaft and a floor",
    ["PocketRim", "PocketLiner", "PocketHole", "PocketShaft", "PocketFloor"]
        .every((name) => parts(name).length === 6),
    ["PocketRim", "PocketLiner", "PocketHole", "PocketShaft", "PocketFloor"]
        .map((n) => `${n}:${parts(n).length}`).join(" "));

check("B3 the opening is unlit, so it stays black under any venue's lamp",
    parts("PocketHole").every((m) => m.material.isMeshBasicMaterial));

check("B4 the opening lies below the cloth, the rim just above it",
    parts("PocketHole").every((m) => m.position.y < 0) &&
    parts("PocketRim").every((m) => m.position.y > 0 && m.position.y < 0.01));

check("B5 rim, liner and opening cannot be picked by aiming",
    ["PocketRim", "PocketLiner", "PocketHole"].every((name) =>
        parts(name).every((m) => m.raycast.length === 0)));

// The liner stands as tall as the rail. Anywhere inside the
// cushions' back line it would be standing where a ball can roll.
const linerInside = parts("PocketLiner").reduce((worst, mesh) => {
    const position = mesh.geometry.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < position.count; i += 1) {
        v.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
        const into = Math.min(backX - Math.abs(v.x), backZ - Math.abs(v.z));
        worst = Math.max(worst, into);
    }
    return worst;
}, -Infinity);

check("B6 no liner reaches inside the cushions' back line",
    linerInside <= 1e-6, linerInside.toExponential(2));

// ============================================================
console.log("\n  -- C. the rail cut and the cushion ends --");
// ============================================================

const path = table._innerRailPath();
const railPoints = path.getPoints(64);
const offRim = railPoints.filter((pt) => {
    const onLine = Math.abs(Math.abs(pt.x) - backX) < 1e-6 ||
        Math.abs(Math.abs(pt.y) - backZ) < 1e-6;
    const onRim = pockets.some((p) =>
        Math.abs(inside(p, pt.x, pt.y, p.rimX, p.rimZ) - 1) < 1e-6 ||
        Math.abs(inside(p, pt.x, -pt.y, p.rimX, p.rimZ) - 1) < 1e-6);
    return !onLine && !onRim;
});

check("C1 the timber starts at the cushions' back line and is cut exactly to each rim",
    offRim.length === 0, `${offRim.length} of ${railPoints.length} points off`);

// A facing is the cushion's own section swung 45 degrees. Its far
// corner used to reach 0.28 behind the nose, into what is now the
// pocket opening. The trim folds it onto the back line.
const facingMeshes = table.group.children.filter((o) => o.name === "CushionFacing");
const defs = cushionFacings();
let deepest = -Infinity;

facingMeshes.forEach((mesh) => {
    const def = defs.find((f) =>
        Math.abs(f.position.x - mesh.position.x) < 1e-9 &&
        Math.abs(f.position.z - mesh.position.z) < 1e-9 &&
        Math.abs(f.yaw - mesh.rotation.y) < 1e-9);
    if (!def) { deepest = Infinity; return; }
    const position = mesh.geometry.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < position.count; i += 1) {
        v.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
        const depth = (v.x - def.anchor.x) * def.outward.x +
            (v.z - def.anchor.z) * def.outward.z;
        deepest = Math.max(deepest, depth);
    }
});

check("C2 every cushion end stops at the cushion's back line - no rubber shows inside a pocket",
    facingMeshes.length === 12 &&
    deepest <= TABLE_VISUAL.CUSHION_DEPTH + 1e-6,
    `${facingMeshes.length} facings, deepest ${deepest.toFixed(4)}`);

table.dispose();

// ============================================================
console.log("\n  -- D. the top-down view: every edge the same --");
// ============================================================

// The phone case, framed exactly as main3d frames it: portrait
// 390 x 844 with the HUD's reserved edges.
function borders(fov) {

    const camera = new THREE.PerspectiveCamera(fov, 390 / 844, 1, 300);
    const gc = new GameplayCamera(camera);
    gc.setAspect(390 / 844);
    gc.setSafeArea({ top: 150, right: 48, bottom: 70, left: 8 }, 390, 844);

    // Stand in for CAMERA_SETTINGS' fov, so a wide lens can be
    // measured with the same framing for comparison.
    const settings = CAMERA_SETTINGS[CameraModes.TOP_DOWN];
    const distance = gc._fitDistance(fov) * settings.distanceScale;
    camera.fov = fov;
    camera.position.set(0, distance, 0);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);

    const px = (x, y, z) => {
        const p = new THREE.Vector3(x, y, z).project(camera);
        return { x: (p.x + 1) * 195, y: (1 - p.y) * 422 };
    };
    const edgeX = halfWidth + 0.6;
    const edgeZ = halfLength + 0.6;
    const top = TABLE_VISUAL.RAIL_SURFACE_Y;

    // Rail top's outer edge to the cushion nose, on each side; and
    // how much of the timber's inner wall shows at the far end of
    // the table - the lean that made the end pockets look unlike
    // the side ones.
    return {
        left: Math.abs(px(-edgeX, top, 0).x - px(-halfWidth, 0, 0).x),
        right: Math.abs(px(edgeX, top, 0).x - px(halfWidth, 0, 0).x),
        top: Math.abs(px(0, top, -edgeZ).y - px(0, 0, -halfLength).y),
        bottom: Math.abs(px(0, top, edgeZ).y - px(0, 0, halfLength).y),
        lean: Math.abs(px(0, top, -backZ).y - px(0, 0, -backZ).y)
    };

}

const spread = (b) => {
    const v = [b.left, b.right, b.top, b.bottom];
    return Math.max(...v) - Math.min(...v);
};

const shipped = borders(CAMERA_SETTINGS[CameraModes.TOP_DOWN].fov);
const wide = borders(40);

check("D1 the top-down lens is long - a near-flat view, not a wide angle",
    CAMERA_SETTINGS[CameraModes.TOP_DOWN].fov <= 15,
    String(CAMERA_SETTINGS[CameraModes.TOP_DOWN].fov));

check("D2 on a phone all four edges of the table are within 1 px of each other",
    spread(shipped) <= 1,
    JSON.stringify(Object.fromEntries(
        Object.entries(shipped).map(([k, v]) => [k, +v.toFixed(2)]))));

// Step410 board exact-fit camera: lean re-baselined 1.5 -> 1.6
// (measured 1.53px; TableFillTest is the board-lane baseline).
check("D3 the timber's inner wall at the far end shows under 1.6 px, so end and side pockets look alike",
    shipped.lean < 1.6,
    `${shipped.lean.toFixed(2)} px`);

check("D4 the old 40-degree lens showed about three times both",
    wide.lean > 2.5 * shipped.lean && spread(wide) > 2.5 * spread(shipped),
    `lean ${wide.lean.toFixed(2)} px, spread ${spread(wide).toFixed(2)} px ` +
    `(shipped ${shipped.lean.toFixed(2)}, ${spread(shipped).toFixed(2)})`);

check("D5 and the camera stays overhead - tilt 0",
    CAMERA_SETTINGS[CameraModes.TOP_DOWN].tiltDegrees === 0);

// ============================================================
console.log("\n  -- E. no physics number moved --");
// ============================================================

check("E1 the physics pocket is unchanged",
    TABLE.POCKET_RADIUS === 0.1375 &&
    TABLE_VISUAL.POCKET_MOUTH_RADIUS === TABLE.POCKET_RADIUS);

check("E2 the play area and rail width are unchanged",
    TABLE.PLAY_WIDTH === 4.8 && TABLE.PLAY_LENGTH === 9.6 &&
    TABLE.RAIL_WIDTH === 0.5 && TABLE.RAIL_HEIGHT === 0.32);

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;
