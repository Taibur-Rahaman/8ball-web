// Step424C: (1) turn-table/rotate button landscape no-op,
// (2) cue tail past rail/screen edge. Both orientations
// P420x912 + L912x420. Invariants: glossy balls, small player
// cards, target ring off, bot-after-popup kept.
// Step446 re-baseline: I1 glossy pin updated to current
// PoolBall roughness 0.045 (was 0.07, glossier; investigated
// 27 Dec - not a MODEL-string change).
// Run: node src/game3d/ui/tests/Step424CTest.js
import { readFileSync } from "node:fs";
import * as THREE from "three";
import CueController3D, { CUE, cueRailLength }
    from "../../gameplay/CueController3D.js";
import { BALL_RADIUS } from "../../physics/PhysicsConstants.js";
import { POCKET_PREVIEW_DEFAULT }
    from "../../gameplay/AimController3D.js";
import GameplayCamera from "../../camera/GameplayCamera.js";
import { CAMERA_SETTINGS, CameraModes }
    from "../../camera/CameraModes.js";
import { hudSafeArea } from "../../camera/hudSafeArea.js";
import { TABLE } from "../../table/PoolTable.js";
import { aimHoldMs, CALL_PREVIEW_MS, AIM_SWEEP_MS, AIM_HOLD_MS }
    from "../../practice/PracticeMatch.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name} ${detail}`); }
}
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
console.log("\nSTEP424C ROTATE + CUE TAIL\n");

// ---- 1. rotate: toggle from applied, through preferences ----
{
    const hud = read("../GameplayHUD.js");
    const rotateAt = hud.indexOf(
        'this.rotateBtn = el("button", "p3d-hud__rotate")');
    const block = hud.slice(rotateAt,
        hud.indexOf("p3d-hud__phrases", rotateAt));
    check("1a HUD emits bare toggle, no viewport-derived target",
        block.includes('"p3d:rotate", { detail: { toggle: true } }') &&
        !block.includes("window.innerHeight > window.innerWidth"));
    check("1b HUD does not attempt the device lock itself",
        !block.includes("navigator.screen.orientation.lock"));
    const main = read("../../main3d.js");
    const handler = main.slice(
        main.indexOf('addEventListener("p3d:rotate"'));
    check("1c main flips pending/applied, not viewport shape",
        handler.slice(0, 900).includes(
            "pendingOrientation || appliedOrientation") &&
        handler.slice(0, 900).includes(
            'current === "portrait" ? "landscape" : "portrait"'));
    check("1d flip goes through changePreference (persist+apply+lock)",
        handler.slice(0, 900).includes(
            "changePreference({ orientation: target })") &&
        main.includes("applyEffectivePreferences();") &&
        main.includes("attemptOrientationLock(patch.orientation)"));
    // Behavioural: the forced branch the preference drives
    // flips both ways in a landscape viewport (the no-op case).
    const camera = new THREE.PerspectiveCamera(45, 912 / 420, 1, 300);
    const gc = new GameplayCamera(camera);
    gc.setAspect(912 / 420);
    check("1e landscape viewport starts landscape",
        gc.isPortrait === false && camera.up.x === 1);
    gc.setPresentationOrientation("portrait");
    check("1f rotate to portrait presentation in landscape viewport",
        gc.isPortrait === true && camera.up.z === -1);
    gc.setPresentationOrientation("landscape");
    check("1g rotate back to landscape presentation",
        gc.isPortrait === false && camera.up.x === 1);
}

// ---- 2. cue tail: rail clamp, tip/aim/power untouched ----
const scene = { add() {}, remove() {} };
function placed(ball, dir, offset = CUE.CUE_STRIKE_DISTANCE) {
    const cue = new CueController3D(scene);
    cue.aimAt({ x: ball[0], y: BALL_RADIUS, z: ball[1] },
        new THREE.Vector3(dir[0], 0, dir[1]).normalize());
    cue.offset = offset;
    cue._applyTransform();
    return cue;
}
{
    check("2a limits are outer rail less inset",
        CUE.BUTT_LIMIT_X === 2.9 && CUE.BUTT_LIMIT_Z === 5.3 &&
        CUE.LENGTH === 3.5);
    // Break: was butt z 6.05 (0.65 past outer rail 5.4).
    const brk = placed([0, 2.4], [0, -1]);
    const bb = brk.getButtPosition();
    console.log("  break butt", bb.x.toFixed(3), bb.z.toFixed(3),
        "visibleLength", brk.visibleLength.toFixed(3));
    check("2b break butt on rail", Math.abs(bb.z - 5.3) < 1e-6 &&
        Math.abs(bb.x) < 1e-9, JSON.stringify(bb));
    // Ball on side cushion aiming straight in: was butt x 5.90.
    const rail = placed([2.25, 0], [-1, 0]);
    const rb = rail.getButtPosition();
    // Step488: rail cap wins over the 0.62 floor (flooring
    // pushed the butt past the outer rail); stub is the
    // ~0.48 the rail leaves, still readable.
    check("2c cushion ball butt on rail, stub still readable",
        Math.abs(rb.x - 2.9) < 1e-6 &&
        rail.visibleLength >= CUE.MIN_STUB_LENGTH &&
        rail.visibleLength < CUE.MIN_VISIBLE_LENGTH,
        JSON.stringify(rb));
    // Centre diagonal: room for the full cue, unchanged.
    const mid = placed([0, 0], [-0.48, -0.88]);
    check("2d full length where it fits",
        mid.visibleLength === CUE.LENGTH &&
        mid.group.scale.y === 1);
    // Sweep: every ball spot incl. cushions/corners, every aim.
    let worstX = 0, worstZ = 0, tipErr = 0, minLen = 99;
    const spots = [[0, 2.4], [0, 0], [2.25, 0], [-2.25, 4.65],
        [2.25, -4.65], [0, -4.65], [-1.5, 3.5]];
    for (const spot of spots) {
        for (let deg = 0; deg < 360; deg += 5) {
            const a = deg * Math.PI / 180;
            const cue = placed(spot, [Math.cos(a), Math.sin(a)]);
            const butt = cue.getButtPosition();
            const tip = cue.getTipPosition();
            worstX = Math.max(worstX, Math.abs(butt.x));
            worstZ = Math.max(worstZ, Math.abs(butt.z));
            minLen = Math.min(minLen, cue.visibleLength);
            const want = BALL_RADIUS + CUE.CUE_STRIKE_DISTANCE;
            tipErr = Math.max(tipErr, Math.abs(
                Math.hypot(tip.x - spot[0], tip.z - spot[1]) - want));
            cue.dispose();
        }
    }
    console.log("  sweep worst |butt.x|", worstX.toFixed(4),
        "|butt.z|", worstZ.toFixed(4),
        "minLen", minLen.toFixed(3), "tipErr", tipErr.toExponential(2));
    check("2e sweep butt never leaves rail rectangle",
        worstX <= CUE.BUTT_LIMIT_X + 1e-6 &&
        worstZ <= CUE.BUTT_LIMIT_Z + 1e-6);
    check("2f tip pinned at ball radius + offset in sweep",
        tipErr < 1e-6, String(tipErr));
    check("2g pure helper agrees at break",
        Math.abs(cueRailLength(
            { x: 0, z: 2.4 + BALL_RADIUS + CUE.CUE_STRIKE_DISTANCE },
            { x: 0, z: -1 }) - brk.visibleLength) < 1e-9);
    // Full-power charge pullback at the break: tip draws back
    // the full offset, butt stays pinned on the rail.
    const charged = placed([0, 2.4], [0, -1],
        CUE.CUE_STRIKE_DISTANCE + CUE.CUE_PULLBACK_DISTANCE);
    const cb = charged.getButtPosition();
    const ct = charged.getTipPosition();
    check("2h full charge: butt pinned, tip gap = full pullback",
        Math.abs(cb.z - 5.3) < 1e-6 &&
        Math.abs((ct.z - 2.4) - (BALL_RADIUS +
            CUE.CUE_STRIKE_DISTANCE +
            CUE.CUE_PULLBACK_DISTANCE)) < 1e-6,
        JSON.stringify({ cb, ct }));
    // Step427A: clip, not squash - no axis scale at all.
    check("2i no squash: group scale 1, clip plane at butt",
        charged.group.scale.x === 1 && charged.group.scale.z === 1 &&
        charged.group.scale.y === 1 &&
        Math.abs(charged.clipPlane.distanceToPoint(
            charged.getButtPosition())) < 1e-9 &&
        charged.clipPlane.distanceToPoint(
            charged.getTipPosition()) > 0);
    // Stroke pullback phase keeps the butt on the rail too.
    const stroke = placed([0, 2.4], [0, -1]);
    stroke.startStroke(1);
    for (let i = 0; i < 40; i += 1) stroke.update(1 / 60);
    const sb = stroke.getButtPosition();
    check("2j stroke pullback butt on rail",
        Math.abs(sb.x) <= CUE.BUTT_LIMIT_X + 1e-6 &&
        Math.abs(sb.z) <= CUE.BUTT_LIMIT_Z + 1e-6,
        JSON.stringify(sb));
}

// ---- 2k. projected butt inside table + screen, P and L ----
function project(width, height, ball, dir) {
    const camera = new THREE.PerspectiveCamera(
        45, width / height, 1, 300);
    const gc = new GameplayCamera(camera);
    gc.setAspect(width / height);
    gc.setSafeArea(hudSafeArea(width, height), width, height);
    const s = CAMERA_SETTINGS[CameraModes.TOP_DOWN];
    camera.fov = s.fov;
    camera.position.set(0,
        gc._fitDistance(s.fov) * s.distanceScale, 0);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    const px = (v) => {
        const p = v.clone().project(camera);
        return { x: (p.x + 1) / 2 * width, y: (1 - p.y) / 2 * height };
    };
    const hw = TABLE.PLAY_WIDTH / 2 + TABLE.RAIL_WIDTH + 0.1;
    const hl = TABLE.PLAY_LENGTH / 2 + TABLE.RAIL_WIDTH + 0.1;
    const corners = [[-hw, -hl], [hw, -hl], [-hw, hl], [hw, hl]]
        .map(([x, z]) => px(new THREE.Vector3(x, 0, z)));
    const table = {
        x: Math.min(...corners.map((c) => c.x)),
        y: Math.min(...corners.map((c) => c.y)),
        right: Math.max(...corners.map((c) => c.x)),
        bottom: Math.max(...corners.map((c) => c.y))
    };
    const cue = placed(ball, dir);
    return { table, butt: px(cue.getButtPosition()),
        tip: px(cue.getTipPosition()), len: cue.visibleLength };
}
for (const [label, w, h] of [["P420x912", 420, 912],
    ["L912x420", 912, 420]]) {
    for (const [sceneName, ball, dir] of [
        ["break", [0, 2.4], [0, -1]],
        ["rail-in", [2.25, 0], [-1, 0]],
        ["diag", [0, 0], [-0.48, -0.88]]]) {
        const r = project(w, h, ball, dir);
        console.log(`  ${label} ${sceneName} butt`,
            r.butt.x.toFixed(1), r.butt.y.toFixed(1),
            "table", r.table.x.toFixed(1), r.table.y.toFixed(1),
            r.table.right.toFixed(1), r.table.bottom.toFixed(1),
            "len", r.len.toFixed(2));
        check(`2k ${label} ${sceneName} butt inside table+screen`,
            r.butt.x >= r.table.x - 1 && r.butt.x <= r.table.right + 1 &&
            r.butt.y >= r.table.y - 1 && r.butt.y <= r.table.bottom + 1 &&
            r.butt.x >= 0 && r.butt.x <= w &&
            r.butt.y >= 0 && r.butt.y <= h,
            JSON.stringify(r));
    }
}

// ---- invariants kept ----
{
    const ball = read("../../balls/PoolBall.js");
    check("I1 glossy balls kept (Step446 pin: roughness 0.045)",
        ball.includes("roughness: 0.045") &&
        ball.includes("clearcoat: qualityClearcoat()") &&
        ball.includes("clearcoatRoughness: 0.03"));
    const theme = read("../arenaTheme.js");
    const block = theme.slice(theme.indexOf("Step420C gameplay issues"));
    check("I2 player cards small kept (P68/L42 Step427A, avatar32)",
        block.includes("height:68px!important") &&
        block.includes("height:42px") &&
        block.includes(".p3d-player__avatar{width:32px;height:32px"));
    check("I3 target ring off kept", POCKET_PREVIEW_DEFAULT === false);
    check("I4 bot-after-popup kept (2200ms gate)",
        CALL_PREVIEW_MS === 2200 &&
        AIM_SWEEP_MS + aimHoldMs(AIM_SWEEP_MS, AIM_HOLD_MS, true) >= 2200);
}
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
