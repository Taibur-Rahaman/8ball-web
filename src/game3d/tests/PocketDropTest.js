// ============================================================
// POCKET DROP - how a caught ball goes into the hole
// ============================================================
//
// 2026-12-07: a player said pocketing did not look right. Frame by
// frame on the real client the old drop had three faults: a fast
// ball braked hard the instant the sensor took it and a slow one
// was yanked forward; a corner ball sank on its sensor point, on
// the inner edge of the drawn hole, half on the rim; and from the
// overhead camera a sinking ball sat full size for about 100ms and
// then vanished in two frames. PocketController's DROP comment has
// the measurements. These checks pin the fix:
//
//   A  timing is untouched - DROP.DURATION, which the server waits
//      for before it ends a shot
//   B  no hitch: the ball enters at the pace it was rolling, and
//      its pace changes smoothly all the way in
//   C  into the hole the table DRAWS, at all six pockets and from
//      awkward lines, without ever cutting into the cloth
//   D  the sink reads from overhead: no hold at full size, a
//      shrink over several frames, gone before the drop ends
//   E  it rolls, about the right axis, by the right amount
//   F  hand-built records (the recovery tests' shape), cancelling
//      and the cue ball's scratch all still work
//
// Everything in B-E runs the production GameplayScene headless -
// the class the server resolves every paid shot with - so the
// ball is caught by the real sensor, mid-frame, as in a game.
//
// Run: node src/game3d/tests/PocketDropTest.js

import * as THREE from "three";

import GameplayScene from "../gameplay/GameplayScene.js";
import PocketController, { POCKET_DROP } from "../gameplay/PocketController.js";
import PoolTable, {
    pocketPositions, visualPocketCircles
} from "../table/PoolTable.js";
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

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const real = { log: console.log, warn: console.warn };

async function hush(fn) {
    console.log = () => {};
    console.warn = () => {};
    try {
        return await fn();
    } finally {
        console.log = real.log;
        console.warn = real.warn;
    }
}

const f = (n, d = 4) => (Number.isFinite(n) ? n.toFixed(d) : "n/a");

const R = BALL_RADIUS;
const DT = 1 / 60;
const HOLES = visualPocketCircles();
const POINTS = pocketPositions();

// ------------------------------------------------------------
// The drawn opening, from the real table
// ------------------------------------------------------------

const table = new PoolTable({ cueRack: false });
table.group.updateMatrixWorld(true);

const openings = [];
table.group.traverse((o) => {
    if (o.name === "PocketHole") {
        const p = new THREE.Vector3();
        o.getWorldPosition(p);
        openings.push({ mesh: o, y: p.y });
    }
});

const HOLE_Y = Math.max(...openings.map((o) => o.y));

/** ((x, z) - centre) / radii, squared: 1 on the drawn edge. */
function holeNorm(hole, x, z) {
    return ((x - hole.x) / hole.rx) ** 2 + ((z - hole.z) / hole.rz) ** 2;
}

/** The furthest a circle reaches, in holeNorm units. */
function circleReach(hole, cx, cz, radius) {
    let worst = 0;
    for (let k = 0; k < 64; k += 1) {
        const a = (k / 64) * Math.PI * 2;
        worst = Math.max(worst, holeNorm(hole,
            cx + radius * Math.cos(a), cz + radius * Math.sin(a)));
    }
    return worst;
}

/**
 * How much of the ball an overhead camera sees, as a share of its
 * full width: all of it while its widest ring is above the black
 * opening, then the slice still above it.
 */
function visibleSlice(y) {
    if (y >= HOLE_Y) {
        return 1;
    }
    const below = HOLE_Y - y;
    return below >= R ? 0 : Math.sqrt(R * R - below * below) / R;
}

// ------------------------------------------------------------
// Harness: a real scene, one ball rolled into one pocket
// ------------------------------------------------------------

async function makeScene() {

    const gameplay = await hush(
        () => GameplayScene.create({ scene: new THREE.Scene() }));

    // Everything parked in two rows across the middle of the
    // +z half, clear of every line used below.
    gameplay.rack.balls.forEach((ball, i) => {
        ball.setPosition(-1.2 + (i % 8) * 0.3, 2.0 + Math.floor(i / 8) * 0.35);
        ball.stop();
    });

    return gameplay;

}

/**
 * Rolls `ballNumber` from `from` along `dir` at `speed` (rolling,
 * not sliding) and records every frame until the drop is over.
 */
async function rollIn({ index, from, dir, speed, ballNumber = 3 }) {

    const gameplay = await makeScene();
    const pockets = gameplay.pockets;
    const ball = gameplay.rack.balls.find((b) => b.number === ballNumber);

    const length = Math.hypot(dir.x, dir.z);
    const ux = dir.x / length;
    const uz = dir.z / length;

    ball.setPosition(from.x, from.z);
    ball.stop();
    ball.setVelocity(ux * speed, uz * speed);
    ball.setAngularVelocity(uz * speed / R, 0, -ux * speed / R);

    const frames = [];
    let caught = -1;
    let record = null;
    let pocketIndex = null;

    pockets.onPocket = (event) => { pocketIndex = event.pocketIndex; };

    for (let i = 0; i < 400; i += 1) {

        await hush(async () => gameplay.step(DT));

        const animating = pockets.isAnimating(ball);

        if (animating && caught < 0) {
            caught = i;
            record = pockets.animating.get(ball);
        }

        const m = ball.mesh;

        frames.push({
            x: m.position.x,
            y: m.position.y,
            z: m.position.z,
            q: m.quaternion.clone(),
            visible: m.visible,
            animating,
            done: ball.isCueBall
                ? caught >= 0 && !animating
                : pockets.isPocketed(ball)
        });

        if (caught >= 0 && frames[frames.length - 1].done) {
            break;
        }

    }

    const result = {
        gameplay,
        ball,
        frames,
        caught,
        record,
        pocketIndex,
        hole: HOLES[index],
        bodyAfter: ball.body
            ? { ...ball.body.translation() }
            : null
    };

    gameplay.dispose();

    return result;

}

/** A run's frame-to-frame steps across the cloth. */
function steps(frames) {
    return frames.map((fr, i) => i === 0
        ? 0
        : Math.hypot(fr.x - frames[i - 1].x, fr.z - frames[i - 1].z));
}

/** Straight in: down the bisector of a corner, square into a side. */
function straightIn(index, back = 0.8) {
    const p = POINTS[index];
    const corner = HOLES[index].corner;
    const dir = corner
        ? { x: Math.sign(p.x), z: Math.sign(p.z) }
        : { x: Math.sign(p.x), z: 0 };
    const n = Math.hypot(dir.x, dir.z);
    return {
        index,
        dir,
        from: { x: p.x - dir.x / n * back, z: p.z - dir.z / n * back }
    };
}

// ============================================================
section("A. the timing is untouched");
// ============================================================

check("A1 a drop still lasts 0.30 s - the server waits for it " +
    "before it ends a shot, so it is part of the shot's timing",
    POCKET_DROP.DURATION === 0.30, String(POCKET_DROP.DURATION));

// ============================================================
// The sweep: six pockets, four paces
// ============================================================

const SPEEDS = [1.6, 3, 7, 12];
const runs = [];

for (let index = 0; index < 6; index += 1) {
    for (const speed of SPEEDS) {
        const line = straightIn(index, speed < 2 ? 0.55 : 0.8);
        runs.push({ ...line, speed, run: await rollIn({ ...line, speed }) });
    }
}

const label = (r) =>
    `pocket ${r.index} (${r.run.hole.corner ? "corner" : "side"}) at ${r.speed} u/s`;

{
    const all = runs.filter((r) => r.run.caught >= 0);
    const right = all.filter((r) => r.run.pocketIndex === r.index);

    check("A2 every ball in the sweep was caught, by the pocket it " +
        "was rolled at",
        all.length === runs.length && right.length === runs.length,
        runs.filter((r) => r.run.caught < 0 || r.run.pocketIndex !== r.index)
            .map(label).join("; "));

    const frameCounts = all.map((r) => r.run.frames.length - 1 - r.run.caught);
    const expected = Math.ceil(POCKET_DROP.DURATION / DT - 1e-9);

    check("A3 and every drop took DURATION, to the frame",
        frameCounts.every((n) => Math.abs(n - expected) <= 1),
        `${frameCounts.join(",")} vs ${expected}`);
}

// ============================================================
section("B. no hitch: in at its own pace, smoothly");
// ============================================================

{
    const entry = [];
    const jerky = [];

    for (const r of runs) {

        const { frames, caught } = r.run;
        const s = steps(frames);

        // The last frame rolled by physics, the first by the drop.
        const before = s[caught - 1];
        const first = s[caught];
        const pace = before / DT;

        if (pace >= 1.5) {
            const ratio = first / before;
            if (!(ratio > 0.75 && ratio < 1.35)) {
                entry.push(`${label(r)}: ${f(before)} -> ${f(first)}`);
            }
        }

        // Every change of pace from two frames before the catch
        // until the ball comes to rest in the hole. A fast ball
        // has to stop inside a third of a unit, so it slows hard,
        // but spread over frames: no frame may change its pace by
        // more than a third of the pace it came in at, plus a
        // little for a slow ball tipping over the lip. The old
        // drop broke this three ways - 62% at its brake, 62% at
        // its stop on the sensor point, 191% at its yank.
        const limit = 0.35 * before + 0.008;

        for (let i = Math.max(2, caught - 1); i < s.length; i += 1) {
            if (Math.abs(s[i] - s[i - 1]) > limit) {
                jerky.push(`${label(r)} frame ${i - caught}: ` +
                    `${f(s[i - 1])} -> ${f(s[i])} (limit ${f(limit)})`);
                break;
            }
        }

    }

    check("B1 the first frame of the drop moves the ball as far as " +
        "rolling on would have (0.75x to 1.35x) - the old drop " +
        "braked a 6.8 u/s ball to a third of that",
        entry.length === 0, entry.join("; "));

    check("B2 and from there its pace changes over frames - never " +
        "by more than a third of its entry pace in one - until it " +
        "comes to rest in the hole",
        jerky.length === 0, jerky.join("; "));
}

{
    // The slowest balls cannot reach the room inside the hole at
    // their own pace within DURATION, so they speed up a little as
    // they tip over the lip - gradually, never in one jump.
    const slow = runs.filter((r) => r.speed === SPEEDS[0]);
    const worst = Math.max(...slow.map((r) => {
        const s = steps(r.run.frames);
        return s[r.run.caught] - s[r.run.caught - 1];
    }));

    check("B3 a slow ball is never yanked: its first drop frame is " +
        "at most 0.008 units further than its last rolled one",
        worst <= 0.008, f(worst));
}

// ============================================================
section("C. into the hole the table draws");
// ============================================================

/** The frame the roll ends on: the last drawn one that still moved. */
function restingFrame(run) {
    const s = steps(run.frames);
    let last = run.caught;
    for (let i = run.caught; i < s.length; i += 1) {
        if (s[i] > 1e-6 && run.frames[i].visible) {
            last = i;
        }
    }
    return run.frames[last];
}

{
    const outside = [];
    const cut = [];

    for (const r of runs) {

        const { hole, frames, caught } = r.run;
        const rest = restingFrame(r.run);

        const reach = circleReach(hole, rest.x, rest.z, R);

        if (reach > 1) {
            outside.push(`${label(r)}: ${f(reach, 3)}`);
        }

        // Below the cloth, the ball's ring AT the cloth must be
        // inside the opening - anything outside it would be ball
        // inside solid cloth.
        for (let i = caught; i < frames.length; i += 1) {

            const fr = frames[i];

            if (!fr.visible || fr.y >= R - 1e-9) {
                continue;
            }

            const ring = Math.sqrt(Math.max(0, R * R - fr.y * fr.y));
            const reachAt = fr.y <= -R ? 0 : circleReach(hole, fr.x, fr.z, ring);

            if (reachAt > 1.02) {
                cut.push(`${label(r)} frame ${i - caught}: ${f(reachAt, 3)}`);
                break;
            }

        }

    }

    check("C1 at all six pockets and every pace, the ball comes to " +
        "rest wholly inside the drawn opening",
        outside.length === 0, outside.join("; "));

    check("C2 and on its way down it never cuts into the cloth: " +
        "it rolls over the lip, its ring at the cloth inside the " +
        "opening",
        cut.length === 0, cut.join("; "));
}

{
    // The old drop sank a corner ball on its sensor point, on the
    // hole's near edge, 0.198 short of its centre.
    const corners = runs.filter((r) => r.run.hole.corner);
    const shallow = corners.filter((r) => {
        const rest = restingFrame(r.run);
        const p = POINTS[r.index];
        const n = Math.hypot(r.dir.x, r.dir.z);
        const further = ((rest.x - p.x) * r.dir.x + (rest.z - p.z) * r.dir.z) / n;
        return further < 0.1;
    });

    check("C3 a corner ball now goes well in - at least 0.1 further " +
        "along its line than the sensor point it used to sink on",
        shallow.length === 0, shallow.map(label).join("; "));
}

{
    // Along the same line, further in the faster it rolled.
    const order = [];

    for (let index = 0; index < 6; index += 1) {

        const line = runs.filter((r) => r.index === index);
        const h = HOLES[index];
        const depth = line.map((r) => {
            const rest = restingFrame(r.run);
            const dir = r.dir;
            const n = Math.hypot(dir.x, dir.z);
            return ((rest.x - h.x) * dir.x + (rest.z - h.z) * dir.z) / n;
        });

        for (let i = 1; i < depth.length; i += 1) {
            if (depth[i] < depth[i - 1] - 1e-6) {
                order.push(`pocket ${index}: ${depth.map((d) => f(d, 3)).join(" ")}`);
                break;
            }
        }

    }

    check("C4 a fast ball carries further toward the back of the " +
        "pocket than a slow one on the same line",
        order.length === 0, order.join("; "));
}

const rail = await rollIn({
    index: 1,
    from: { x: 2.4 - R - 0.0004, z: -3.4 },
    dir: { x: 0, z: -1 },
    speed: 2.2
});

{
    const rest = restingFrame(rail);

    check("C5 a ball running down the long rail - whose line misses " +
        "the room in the hole - is turned in by the pocket and still " +
        "ends wholly inside",
        rail.caught >= 0 && rail.pocketIndex === 1 &&
        circleReach(rail.hole, rest.x, rest.z, R) <= 1,
        `caught ${rail.caught}, pocket ${rail.pocketIndex}, reach ` +
        f(circleReach(rail.hole, rest.x, rest.z, R), 3));
}

// ---- a hand-built drop, on a stand-in controller ----

function standIn() {
    return new PocketController(
        { world: null, colliders: { pockets: [] } },
        { balls: [], objectBalls: [] });
}

function fakeBall(x, z) {
    const mesh = new THREE.Object3D();
    mesh.position.set(x, R, z);
    return { mesh, radius: R, isCueBall: false, number: 9 };
}

function play(controller, ball, record, dt = DT) {
    controller.animating.set(ball, record);
    const out = [];
    for (let i = 0; i < 200 && controller.animating.has(ball); i += 1) {
        controller.updateAnimation(dt);
        out.push({
            x: ball.mesh.position.x,
            y: ball.mesh.position.y,
            z: ball.mesh.position.z,
            visible: ball.mesh.visible
        });
    }
    return out;
}

{
    // Caught in the mouth of pocket 1 while bouncing back OUT of
    // it - a jaw rattle the sensor still took.
    const hole = HOLES[1];
    const p = POINTS[1];
    const start = { x: p.x - 0.19, z: p.z + 0.19 };
    const away = { x: -2.5 / Math.SQRT2, z: 2.5 / Math.SQRT2 };

    const controller = standIn();
    const ball = fakeBall(start.x, start.z);
    const out = play(controller, ball, {
        ball, elapsed: 0, fromX: start.x, fromZ: start.z,
        vx: away.x, vz: away.z, toX: p.x, toZ: p.z, index: 1,
        isCueBall: false, plan: null
    });

    const d0 = Math.hypot(start.x - hole.x, start.z - hole.z);
    const furthest = Math.max(...out.map((o) => Math.hypot(o.x - hole.x, o.z - hole.z)));
    const rest = out[out.length - 2];

    check("C6 a ball caught while bouncing back out of the jaws " +
        "still goes in: it never moves out by more than 0.01 and " +
        "ends wholly inside the opening",
        furthest <= d0 + 0.01 && circleReach(hole, rest.x, rest.z, R) <= 1,
        `out ${f(furthest - d0)}, reach ${f(circleReach(hole, rest.x, rest.z, R), 3)}`);
}

// ============================================================
section("D. the sink, as the overhead camera sees it");
// ============================================================

check("D0 the black opening is solid: opaque and depth-writing, " +
    "just below the cloth, so it hides what sinks under it",
    openings.length === 6 &&
    openings.every((o) => !o.mesh.material.transparent &&
        o.mesh.material.depthWrite !== false) &&
    HOLE_Y < 0 && HOLE_Y > -0.05,
    `${openings.length} openings at y ${f(HOLE_Y)}`);

{
    const held = [];
    const popped = [];
    const late = [];

    for (const r of [...runs.map((x) => ({ ...x, label: label(x) })),
        { run: rail, label: "rail" }]) {

        const { frames, caught, hole } = r.run;
        const end = frames.length - 1;

        let fullInside = 0;
        let shrinking = 0;

        for (let i = caught; i < end; i += 1) {

            const fr = frames[i];
            const slice = visibleSlice(fr.y);
            const inside = circleReach(hole, fr.x, fr.z, R) <= 1;

            if (inside && slice >= 0.97) {
                fullInside += 1;
            }

            if (slice > 0.05 && slice < 0.9) {
                shrinking += 1;
            }

        }

        if (fullInside > 2) {
            held.push(`${r.label}: ${fullInside} frames`);
        }

        if (shrinking < 4) {
            popped.push(`${r.label}: ${shrinking} frames`);
        }

        // The last frame the drop is still running.
        if (visibleSlice(frames[end - 1].y) > 0) {
            late.push(`${r.label}: ${f(visibleSlice(frames[end - 1].y), 3)}`);
        }

    }

    check("D1 no hold: once the whole ball is inside the opening it " +
        "starts going down at once - never more than 2 frames at " +
        "full size (the old drop sat there for about 6)",
        held.length === 0, held.join("; "));

    check("D2 no pop: it shrinks away over at least 4 frames at " +
        "60 fps (the old drop vanished in 2)",
        popped.length === 0, popped.join("; "));

    check("D3 and it is gone - below the opening - before the drop " +
        "ends, so hiding the mesh at the end changes nothing on screen",
        late.length === 0, late.join("; "));
}

// ============================================================
section("E. it rolls in");
// ============================================================

{
    const wrong = [];

    for (const r of runs) {

        const { frames, caught } = r.run;

        for (let i = caught + 1; i < frames.length; i += 1) {

            const a = frames[i - 1];
            const b = frames[i];
            const dx = b.x - a.x;
            const dz = b.z - a.z;
            const step = Math.hypot(dx, dz);

            if (step < 0.002 || !a.visible || !b.visible) {
                continue;
            }

            // The turn between the two frames, in world space.
            const turn = b.q.clone().multiply(a.q.clone().invert());
            const w = Math.min(1, Math.abs(turn.w));
            const angle = 2 * Math.acos(w);
            const s = Math.sqrt(Math.max(1e-12, 1 - w * w));
            const sign = turn.w < 0 ? -1 : 1;
            const axis = new THREE.Vector3(turn.x, turn.y, turn.z)
                .multiplyScalar(sign / s);
            const want = new THREE.Vector3(dz, 0, -dx).normalize();

            if (Math.abs(angle - step / R) > 0.05 * step / R + 1e-3 ||
                axis.dot(want) < 0.98) {
                wrong.push(`${label(r)} frame ${i - caught}: angle ` +
                    `${f(angle)} vs ${f(step / R)}, axis ${f(axis.dot(want), 3)}`);
                break;
            }

        }

    }

    check("E1 every frame of the drop turns the ball by the distance " +
        "it moved over its radius, about the level axis square to its " +
        "travel - rolling, not spinning on the spot",
        wrong.length === 0, wrong.slice(0, 4).join("; "));
}

// ============================================================
section("F. the other ways in");
// ============================================================

{
    // The shape PocketAnimationRecoveryTest and PostAcceptRecovery
    // build by hand: no velocity, no plan.
    const controller = standIn();
    const ball = fakeBall(0, 0);
    const record = {
        ball, elapsed: 0, fromX: 0, fromZ: 0,
        toX: 2.4, toZ: 4.8, index: 5, isCueBall: false
    };

    controller.animating.set(ball, record);
    controller.updateAnimation(DT);
    const plan = record.plan;
    controller.updateAnimation(DT);

    check("F1 a hand-built record with no velocity is planned on its " +
        "first frame, once",
        plan && record.plan === plan, String(!!plan));

    controller.updateAnimation(POCKET_DROP.DURATION);

    check("F2 and still finishes like any drop: hidden, pocketed, " +
        "no longer animating",
        !ball.mesh.visible && controller.isPocketed(ball) &&
        !controller.isAnimating(ball));
}

{
    const controller = standIn();
    const ball = fakeBall(2.2, -4.6);
    controller.animating.set(ball, {
        ball, elapsed: 0, fromX: 2.2, fromZ: -4.6, vx: 2, vz: -2,
        toX: 2.4, toZ: -4.8, index: 1, isCueBall: false, plan: null
    });

    for (let i = 0; i < 8; i += 1) {
        controller.updateAnimation(DT);
    }

    const cancelled = controller.cancelAnimation(ball);

    check("F3 cancelling mid-drop still hands the ball back: visible, " +
        "not animating, not pocketed",
        cancelled && ball.mesh.visible && !controller.isAnimating(ball) &&
        !controller.isPocketed(ball));
}

{
    const line = straightIn(3, 0.8);
    const scratch = await rollIn({ ...line, speed: 3, ballNumber: 0 });
    const rest = restingFrame(scratch);
    const s = steps(scratch.frames);
    const c = scratch.caught;

    check("F4 the cue ball's scratch drops the same way: in at its " +
        "own pace, wholly inside the opening, hidden at the end, its " +
        "body parked off the table",
        c >= 0 &&
        s[c] / s[c - 1] > 0.75 && s[c] / s[c - 1] < 1.35 &&
        circleReach(scratch.hole, rest.x, rest.z, R) <= 1 &&
        !scratch.frames[scratch.frames.length - 1].visible &&
        scratch.bodyAfter && Math.abs(scratch.bodyAfter.x) > 100,
        `caught ${c}, entry ${f(s[c] / s[c - 1], 3)}, ` +
        `reach ${f(circleReach(scratch.hole, rest.x, rest.z, R), 3)}`);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
