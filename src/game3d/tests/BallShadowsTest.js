// ============================================================
// BALL SHADOWS - a contact shadow the overhead camera can see
// ============================================================
//
// 2026-12-07: a player reported that the balls had no shadows.
// They did - the lamp's shadow map was on - but a lamp 22 units
// straight up throws each shadow underneath its ball, and the
// camera looks straight down, so every shadow was hidden by its
// own ball. BallShadows adds a soft disc per ball, offset down and
// right on screen. These checks pin what it has to get right:
//
//   A  the disc: dark in the middle, clear at the edge, a dimming
//      rather than a black hole
//   B  it follows each ball's MESH, down-right on screen in both
//      the portrait and the landscape presentation
//   C  a hidden ball has no shadow; a sinking ball's shrinks away
//   D  it is cheap and inert: one instanced draw, no shadow pass,
//      no depth write, culling off
//   E  PoolRack builds it on the first render only, so the
//      server's headless scene never builds one, and dispose
//      takes it out again
//
// Run: node src/game3d/tests/BallShadowsTest.js

import * as THREE from "three";

import BallShadows, {
    BALL_SHADOW, shadowAlphaAt, getShadowTexture
} from "../balls/BallShadows.js";
import { BALL_RADIUS } from "../physics/PhysicsConstants.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

const R = BALL_RADIUS;

/** A stand-in for PoolBall: only the mesh is read. */
function fakeBall(x, z, y = R, visible = true) {
    const mesh = new THREE.Object3D();
    mesh.position.set(x, y, z);
    mesh.visible = visible;
    return { mesh };
}

/** The gameplay camera, straight overhead, in either presentation. */
function overheadCamera(up) {
    const camera = new THREE.PerspectiveCamera(14, 0.5, 1, 200);
    camera.up.copy(up);
    camera.position.set(0, 64, 0);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);
    return camera;
}

const PORTRAIT = overheadCamera(new THREE.Vector3(0, 0, -1));
const LANDSCAPE = overheadCamera(new THREE.Vector3(1, 0, 0));

// Read straight from the matrix: Matrix4.decompose() reports a
// zero-scale (hidden) instance as scale 1, and the instance buffer
// is Float32, so positions are compared to 1e-5, not 1e-12.
const EPS = 1e-5;

function instance(shadows, i) {
    const m = new THREE.Matrix4();
    shadows.mesh.getMatrixAt(i, m);
    const e = m.elements;
    const p = new THREE.Vector3(e[12], e[13], e[14]);
    const s = new THREE.Vector3(
        Math.hypot(e[0], e[1], e[2]),
        Math.hypot(e[4], e[5], e[6]),
        Math.hypot(e[8], e[9], e[10]));
    return { p, s };
}

/** Where a world point lands on screen, in NDC (y up). */
function onScreen(camera, x, z) {
    return new THREE.Vector3(x, 0, z).project(camera);
}

console.log("\nBALL SHADOWS\n");

// ---- A. the disc ----

check("A1 darkest at the centre, at the configured opacity",
    Math.abs(shadowAlphaAt(0) - BALL_SHADOW.OPACITY) < 1e-12,
    String(shadowAlphaAt(0)));

check("A2 a dimming, not a black hole (opacity 0.5 to 0.8)",
    BALL_SHADOW.OPACITY >= 0.5 && BALL_SHADOW.OPACITY <= 0.8);

check("A3 fully clear at its reach, and never negative",
    shadowAlphaAt(BALL_SHADOW.REACH) === 0 &&
    shadowAlphaAt(BALL_SHADOW.REACH * 2) === 0 &&
    shadowAlphaAt(-1) === 0 && shadowAlphaAt(NaN) === 0);

{
    let monotonic = true;
    let last = Infinity;
    for (let d = 0; d <= BALL_SHADOW.REACH; d += 0.01) {
        const a = shadowAlphaAt(d);
        if (a > last + 1e-12) monotonic = false;
        last = a;
    }
    check("A4 it only ever fades outward", monotonic);
}

check("A5 it reaches past the ball's own edge, which is the only " +
    "part an overhead camera sees",
    BALL_SHADOW.REACH > 1.2 && shadowAlphaAt(1.0) > 0.2,
    `reach ${BALL_SHADOW.REACH}, alpha at the edge ${shadowAlphaAt(1).toFixed(3)}`);

{
    const texture = getShadowTexture();
    const size = BALL_SHADOW.TEXTURE_SIZE;
    const data = texture.image.data;
    const alpha = (x, y) => data[(y * size + x) * 4 + 3];
    const rgbBlack = (() => {
        for (let i = 0; i < data.length; i += 4) {
            if (data[i] || data[i + 1] || data[i + 2]) return false;
        }
        return true;
    })();

    check("A6 the texture is black, its darkness in alpha",
        texture.isDataTexture === true && rgbBlack &&
        texture.image.width === size && texture.image.height === size);

    check("A7 dark in the middle, clear in the corners",
        alpha(size / 2, size / 2) > 150 && alpha(0, 0) === 0 &&
        alpha(size - 1, size - 1) === 0,
        `${alpha(size / 2, size / 2)} / ${alpha(0, 0)}`);

    check("A8 smooth: linear filtering, no mipmaps to blur it away",
        texture.magFilter === THREE.LinearFilter &&
        texture.minFilter === THREE.LinearFilter &&
        texture.generateMipmaps === false);

    check("A9 one texture shared by every rack",
        getShadowTexture() === texture);
}

// ---- B. it follows the ball, down-right on screen ----

{
    const balls = [fakeBall(1.2, -3.1), fakeBall(-0.7, 2.4)];
    const shadows = new BallShadows(balls);

    for (const [label, camera] of [["portrait", PORTRAIT],
        ["landscape", LANDSCAPE]]) {

        shadows.update(camera);

        const ball = balls[0].mesh.position;
        const { p, s } = instance(shadows, 0);
        const from = onScreen(camera, ball.x, ball.z);
        const to = onScreen(camera, p.x, p.z);

        check(`B1 ${label}: the shadow sits right of and below its ball`,
            to.x > from.x && to.y < from.y,
            `ball (${from.x.toFixed(4)}, ${from.y.toFixed(4)}) shadow ` +
            `(${to.x.toFixed(4)}, ${to.y.toFixed(4)})`);

        const offset = Math.hypot(p.x - ball.x, p.z - ball.z);
        const expected = Math.hypot(BALL_SHADOW.RIGHT, BALL_SHADOW.DOWN) * R;

        check(`B2 ${label}: by a fraction of a ball, not beside it`,
            Math.abs(offset - expected) < EPS && offset < R,
            `${offset.toFixed(5)} vs ${expected.toFixed(5)}`);

        check(`B3 ${label}: lying on the cloth at full size`,
            Math.abs(p.y - BALL_SHADOW.LIFT) < EPS &&
            Math.abs(s.x - 1) < EPS && Math.abs(s.z - 1) < EPS);
    }

    // The ball moves; the shadow moves with it on the next frame.
    balls[1].mesh.position.set(0.3, R, 0.9);
    shadows.update(PORTRAIT);
    const moved = instance(shadows, 1).p;

    check("B4 the shadow follows the mesh it belongs to",
        Math.abs(moved.x - (0.3 + BALL_SHADOW.RIGHT * R)) < EPS &&
        Math.abs(moved.z - (0.9 + BALL_SHADOW.DOWN * R)) < EPS,
        `${moved.x.toFixed(4)}, ${moved.z.toFixed(4)}`);

    shadows.dispose();
}

// ---- C. hidden and sinking balls ----

{
    const hidden = fakeBall(0, 0, R, false);
    const sinking = fakeBall(1, 1, R / 2);
    const gone = fakeBall(1, 1, -R);
    const shadows = new BallShadows([hidden, sinking, gone]);

    shadows.update(PORTRAIT);

    check("C1 a hidden ball (potted, or off the table) has no shadow",
        instance(shadows, 0).s.x === 0 && instance(shadows, 0).s.z === 0);

    const half = instance(shadows, 1).s;

    check("C2 a ball half sunk into a pocket has half a shadow",
        Math.abs(half.x - 0.5) < EPS && Math.abs(half.z - 0.5) < EPS,
        `${half.x}`);

    check("C3 and one below the cloth has none",
        instance(shadows, 2).s.x === 0);

    hidden.mesh.visible = true;
    shadows.update(PORTRAIT);

    check("C4 a ball put back on the table gets its shadow back",
        Math.abs(instance(shadows, 0).s.x - 1) < EPS);

    shadows.dispose();
}

// ---- D. cheap and inert ----

{
    const shadows = new BallShadows(
        Array.from({ length: 16 }, (_, i) => fakeBall(i * 0.1, 0)));
    const m = shadows.material;

    check("D1 one InstancedMesh with an instance per ball",
        shadows.mesh.isInstancedMesh === true && shadows.mesh.count === 16);

    check("D2 casts no shadow and takes none - not part of the " +
        "shadow pass",
        shadows.mesh.castShadow === false &&
        shadows.mesh.receiveShadow === false);

    check("D3 see-through, writes no depth, pulled toward the camera " +
        "so it never fights the cloth",
        m.transparent === true && m.depthWrite === false &&
        m.depthTest === true && m.polygonOffset === true &&
        m.polygonOffsetFactor < 0);

    check("D4 never culled by a stale bounding sphere",
        shadows.mesh.frustumCulled === false);

    check("D5 drawn before the other see-through things on the cloth",
        shadows.mesh.renderOrder < 0);

    check("D6 the instances are marked for upload every update",
        (() => {
            const before = shadows.mesh.instanceMatrix.version;
            shadows.update(PORTRAIT);
            return shadows.mesh.instanceMatrix.version > before;
        })());

    shadows.dispose();
}

// ---- E. PoolRack: built on the first render, and only then ----

{
    const RAPIER = (await import("@dimforge/rapier3d-compat")).default;
    await RAPIER.init();

    const { default: PoolRack } = await import("../balls/PoolRack.js");

    const world = { world: new RAPIER.World({ x: 0, y: 0, z: 0 }) };

    const find = (scene) =>
        scene.children.filter((c) => c.name === "BallShadows");

    const scene = new THREE.Scene();
    const existing = [];
    scene.onBeforeRender = () => existing.push("called");

    const rack = new PoolRack(world, scene);

    check("E1 nothing is built while the scene has not been drawn - " +
        "the server's headless scene never is",
        rack.shadows === null && find(scene).length === 0);

    // What WebGLRenderer.render() does before deciding what to draw.
    scene.onBeforeRender(null, scene, PORTRAIT, null);

    check("E2 the first render builds one, for all sixteen balls",
        rack.shadows !== null && find(scene).length === 1 &&
        rack.shadows.mesh.count === 16);

    check("E3 a hook the scene already had still runs",
        existing.length === 1);

    scene.onBeforeRender(null, scene, PORTRAIT, null);

    check("E4 later renders reuse it",
        find(scene).length === 1 && existing.length === 2);

    const cue = rack.cueBall.mesh.position;
    const { p } = instance(rack.shadows, 0);

    check("E5 the cue ball's shadow is under the cue ball",
        Math.hypot(p.x - cue.x, p.z - cue.z) < R);

    rack.dispose();

    check("E6 dispose removes the shadows and restores the scene's hook",
        rack.shadows === null && find(scene).length === 0 &&
        (() => {
            scene.onBeforeRender(null, scene, PORTRAIT, null);
            return existing.length === 3 && find(scene).length === 0;
        })());

    const headless = new PoolRack(
        { world: new RAPIER.World({ x: 0, y: 0, z: 0 }) }, null);

    check("E7 a rack with no scene has no hook and no shadows",
        headless.shadows === null && headless._shadowHook === null);

    headless.dispose();
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
