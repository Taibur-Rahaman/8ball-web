// ============================================================
// CUSHION CORNER FILTER
// ============================================================
//
// Cover for physics/CushionCornerFilter.js (2026-12-07).
//
// ---- the bug ----
// A ball rolling along a long rail, past a side pocket, was kicked
// off the rail where the far cushion begins: up to 27.5 degrees, at
// speeds that followed no curve (12 u/s -23.9, 30 u/s 0.0, 42 u/s
// -27.5). Rapier's contact prediction treated the slide past the
// cushion's square corner as a collision with it.
//
// ---- the fix ----
// A contact-pair hook that withholds the solver's impulse for one
// kind of contact only: a ball beside a cushion's CORNER, heading
// toward it, on a line that misses it or clips it by no more than
// CORNER_GRAZE. Everything else is solved exactly as before.
//
// ---- what this suite holds it to ----
//   A  the decision, on its own, in every case that matters
//   B  the outlines it decides with ARE Rapier's colliders
//   C  the rail-hugger now passes, on both rails, both ways
//   D  nothing else moves: ordinary shots and breaks, a ball near
//      another ball, a genuine hit on the corner, the contact graph
//   E  bookkeeping
//
// Run: node src/game3d/tests/CushionCornerFilterTest.js

import * as THREE from "three";

import GameplayScene from "../gameplay/GameplayScene.js";

import {
    CORNER_GRAZE,
    cushionOutline,
    isCornerGraze
} from "../physics/CushionCornerFilter.js";

import { TABLE } from "../table/PoolTable.js";

import { BALL_RADIUS } from "../physics/PhysicsConstants.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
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
const HALF_WIDTH = TABLE.PLAY_WIDTH / 2;

console.log("\nCUSHION CORNER FILTER\n");

// ============================================================
section("A. the decision, on its own");
// ============================================================
//
// A synthetic square-ended cushion: a 0.5 x 2 box whose playing
// face is x = 0 and whose end - the corner a ball meets - is at
// (0, 0). The cushion lies at x > 0, z > 0.

{
    const box = (radius = 0, yaw = 0, at = { x: 0, z: 0 }) => {
        // Built the way cushionOutline() reads a collider, so the
        // frame arithmetic is exercised, not bypassed.
        const local = { x: 0.25, z: 1 };
        const ux = Math.cos(yaw);
        const uz = -Math.sin(yaw);
        const wx = Math.sin(yaw);
        const wz = Math.cos(yaw);
        return {
            x: at.x + local.x * ux + local.z * wx,
            z: at.z + local.x * uz + local.z * wz,
            ux, uz, wx, wz,
            halfX: 0.25 - radius,
            halfZ: 1 - radius,
            radius
        };
    };

    // World position and velocity, for a frame turned by yaw.
    const turn = (yaw, p) => ({
        x: p.x * Math.cos(yaw) + p.z * Math.sin(yaw),
        z: -p.x * Math.sin(yaw) + p.z * Math.cos(yaw)
    });

    const ball = (p, v, yaw = 0) => {
        const q = turn(yaw, p);
        const u = turn(yaw, v);
        return { x: q.x, z: q.z, vx: u.x, vz: u.z };
    };

    const square = box();

    check(
        "A1. beside a FACE it never vetoes - moving into the face, " +
        "along it, or resting on it",
        !isCornerGraze(square, ball({ x: -R, z: 0.5 }, { x: 5, z: 0 }), R) &&
        !isCornerGraze(square, ball({ x: -R, z: 0.5 }, { x: 0, z: 20 }), R) &&
        !isCornerGraze(square, ball({ x: -R, z: 0.5 }, { x: 0, z: 0 }), R)
    );

    check(
        "A2. a rail-hugger sliding up to the corner IS a graze - " +
        "its line passes the corner at exactly one radius",
        isCornerGraze(square, ball({ x: -R, z: -0.02 }, { x: 0, z: 30 }), R)
    );

    check(
        "A3. so is one pressed CORNER_GRAZE/2 into the rail line",
        isCornerGraze(
            square,
            ball({ x: -R + CORNER_GRAZE / 2, z: -0.02 }, { x: 0, z: 30 }),
            R
        )
    );

    check(
        "A4. a ball aimed AT the corner is not a graze - solved",
        !isCornerGraze(
            square,
            ball({ x: -0.1, z: -0.1 }, { x: 10, z: 10 }),
            R
        )
    );

    check(
        "A5. nor is a ball moving away from it, or at rest beside it",
        !isCornerGraze(square, ball({ x: -R, z: -0.02 }, { x: 0, z: -30 }), R) &&
        !isCornerGraze(square, ball({ x: -R, z: -0.02 }, { x: 0, z: 0 }), R)
    );

    // The threshold, from both sides.
    const pressed = (depth) => isCornerGraze(
        square,
        ball({ x: -R + depth, z: -0.05 }, { x: 0, z: 12 }),
        R
    );

    check(
        "A6. the line is drawn at CORNER_GRAZE: just under clips " +
        "are grazes, just over are hits",
        pressed(CORNER_GRAZE - 1e-6) && !pressed(CORNER_GRAZE + 1e-6),
        `under ${pressed(CORNER_GRAZE - 1e-6)}, ` +
        `over ${pressed(CORNER_GRAZE + 1e-6)}`
    );

    // The same five cases in a frame turned 76 degrees, as a side
    // jaw is: the decision must not depend on orientation.
    const yaw = 76 * Math.PI / 180;
    const turned = box(0, yaw);

    const same =
        isCornerGraze(turned, ball({ x: -R, z: -0.02 }, { x: 0, z: 30 }, yaw), R) &&
        !isCornerGraze(turned, ball({ x: -0.1, z: -0.1 }, { x: 10, z: 10 }, yaw), R) &&
        !isCornerGraze(turned, ball({ x: -R, z: 0.5 }, { x: 5, z: 0 }, yaw), R) &&
        !isCornerGraze(turned, ball({ x: -R, z: -0.02 }, { x: 0, z: -30 }, yaw), R);

    check(
        "A7. and it gives the same answers in a frame turned 76 " +
        "degrees",
        same
    );

    // A rounded corner: the surface is the inner corner swept by
    // the border radius, so the ball clears it at R + radius.
    const rounded = box(0.01);

    check(
        "A8. a rounded corner is judged on its rounded surface - " +
        "passing it at one radius plus the fillet is a graze, " +
        "passing its inner corner at one radius is a hit",
        isCornerGraze(
            rounded,
            ball({ x: -(R + 0.01) + 0.01, z: -0.05 }, { x: 0, z: 12 }),
            R
        ) &&
        !isCornerGraze(
            rounded,
            ball({ x: 0.01 - R, z: -0.05 }, { x: 0, z: 12 }),
            R
        )
    );
}

// ============================================================
section("B. the outlines are Rapier's colliders");
// ============================================================
//
// The filter decides with cushionOutline(collider). If that
// disagreed with the shape Rapier solves against, it would veto
// the wrong contacts.
//
// The six straight segments are plain cuboids, and Rapier projects
// a point onto a cuboid exactly, so they are compared point by
// point against Rapier's own projectPoint at the height of a
// ball's centre. The twelve jaws are ROUND cuboids, and Rapier
// projects onto a rounded shape iteratively: measured against the
// exact distance along a corner's diagonal it reads 0.0003 to
// 0.0008 long, and up to 0.0031 elsewhere. So a jaw's outline is
// held exactly to the facing it was built from instead - its
// sharp corner on the anchor, its length along the nose edge, its
// size the jaw's depth and length - and to Rapier only within
// that iteration's tolerance.

{
    const scene = await hush(
        () => GameplayScene.create({ scene: new THREE.Scene() })
    );

    const cushions = scene.physicsWorld.colliders.cushions;

    // An independent signed distance to a rounded rectangle.
    const distance = (o, x, z) => {
        const dx = x - o.x;
        const dz = z - o.z;
        const lx = Math.abs(dx * o.ux + dz * o.uz) - o.halfX;
        const lz = Math.abs(dx * o.wx + dz * o.wz) - o.halfZ;
        const out = Math.hypot(Math.max(lx, 0), Math.max(lz, 0));
        return out + Math.min(Math.max(lx, lz), 0) - o.radius;
    };

    let worst = 0;
    let worstJaw = 0;
    let samples = 0;
    let seed = 7;
    const rand = () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
    };

    for (const c of cushions) {

        const o = cushionOutline(c);
        const reach = Math.max(o.halfX, o.halfZ) + o.radius + 0.3;

        for (let k = 0; k < 60; k += 1) {

            const x = o.x + (rand() * 2 - 1) * reach;
            const z = o.z + (rand() * 2 - 1) * reach;

            const mine = distance(o, x, z);

            // Inside, Rapier's solid projection is the point itself;
            // compare the outside, which is where contacts live.
            if (mine <= 0) {
                continue;
            }

            const pt = { x, y: R, z };
            const proj = c.projectPoint(pt, true);

            const theirs = Math.hypot(
                proj.point.x - x,
                proj.point.y - R,
                proj.point.z - z
            );

            if (o.radius === 0) {
                worst = Math.max(worst, Math.abs(mine - theirs));
                samples += 1;
            } else {
                worstJaw = Math.max(worstJaw, Math.abs(mine - theirs));
            }

        }

    }

    check(
        "B1. one outline per rebound surface - 6 segments, 12 jaws",
        cushions.length === 18 &&
        scene.physicsWorld.cornerFilter.outlines.size === 18,
        `${cushions.length} cushions, ` +
        `${scene.physicsWorld.cornerFilter.outlines.size} outlines`
    );

    check(
        "B2. every segment outline's distance field IS Rapier's " +
        "projection of that collider",
        samples > 200 && worst < 1e-6,
        `${samples} points, worst ${worst.toExponential(2)}`
    );

    // The jaws, against the facings they were built from.
    let worstCorner = 0;
    let worstAxis = 0;
    let worstSize = 0;

    for (const jaw of scene.physicsWorld.colliders.jaws) {

        const o = cushionOutline(jaw.collider);
        const facing = jaw.facing;

        // The outer box's four corners; one must be the anchor.
        const hx = o.halfX + o.radius;
        const hz = o.halfZ + o.radius;
        let nearest = Infinity;

        for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
                const x = o.x + o.ux * hx * sx + o.wx * hz * sz;
                const z = o.z + o.uz * hx * sx + o.wz * hz * sz;
                nearest = Math.min(nearest, Math.hypot(
                    x - facing.anchor.x, z - facing.anchor.z
                ));
            }
        }

        worstCorner = Math.max(worstCorner, nearest);

        worstAxis = Math.max(worstAxis, Math.abs(Math.abs(
            o.wx * facing.noseDir.x + o.wz * facing.noseDir.z
        ) - 1));

        worstSize = Math.max(
            worstSize,
            Math.abs(hx - jaw.depth / 2),
            Math.abs(hz - facing.length / 2)
        );

    }

    check(
        "B3. every jaw outline has its sharp corner on its facing's " +
        "anchor, its length along the nose edge, and the jaw's own " +
        "depth and length",
        worstCorner < 1e-6 && worstAxis < 1e-6 && worstSize < 1e-6,
        `corner ${worstCorner.toExponential(2)}, axis ` +
        `${worstAxis.toExponential(2)}, size ` +
        `${worstSize.toExponential(2)}`
    );

    check(
        "B4. and agrees with Rapier's projection of the jaw within " +
        "that projection's own tolerance",
        worstJaw < 0.004,
        `worst ${worstJaw.toExponential(2)}`
    );

    scene.dispose();
}

// ============================================================
// Shared harness for C and D.
// ============================================================

async function makeScene() {

    const scene = await hush(
        () => GameplayScene.create({ scene: new THREE.Scene() })
    );

    // Object balls parked in a clump at the far end, out of every
    // path used below.
    let i = 0;

    for (const ball of scene.rack.objectBalls) {
        ball.setPosition(
            -0.9 + (i % 7) * 0.3,
            -4.30 + (i < 7 ? 0 : 0.25)
        );
        ball.stop();
        i += 1;
    }

    return scene;

}

function cue(scene) {
    const ball = scene.rack.cueBall;
    scene.pockets.cueBallScratched = false;
    scene.pockets.animating.delete(ball);
    ball.mesh.visible = true;
    if (!ball.body) {
        ball.rebuildBody(0, 0);
    }
    return ball;
}

/**
 * Rolls the cue ball along a long rail past that rail's side
 * pocket and reports how it left.
 *
 * @param side   +1 or -1: which long rail
 * @param dir    +1 or -1: which way along it
 * @param offset how far off the rail line (negative: pressed in)
 */
async function railRun(scene, side, dir, speed, offset) {

    const world = scene.physicsWorld.world;

    const handles = new Set(
        scene.physicsWorld.colliders.cushions.map((c) => c.handle)
    );

    const ball = cue(scene);

    const x0 = side * (HALF_WIDTH - R - offset);

    ball.setPosition(x0, -dir * 1.2);
    ball.stop();
    ball.setVelocity(0, dir * speed);

    const orig = world.step.bind(world);

    let impulse = 0;

    world.step = (...args) => {
        const out = orig(...args);
        if (ball.body && Math.abs(ball.getPosition().z) < 0.6) {
            world.contactPairsWith(ball.collider, (other) => {
                if (!handles.has(other.handle)) {
                    return;
                }
                world.contactPair(ball.collider, other, (m) => {
                    for (let k = 0; k < m.numContacts(); k += 1) {
                        impulse = Math.max(impulse, m.contactImpulse(k));
                    }
                });
            });
        }
        return out;
    };

    let captured = false;

    for (let frame = 0; frame < 300; frame += 1) {
        await hush(async () => scene.step(1 / 60));
        if (scene.pockets.cueBallScratched) {
            captured = true;
            break;
        }
        if (!ball.body || dir * ball.getPosition().z > 1.2) {
            break;
        }
    }

    world.step = orig;

    const v = ball.getVelocity();
    const p = ball.getPosition();

    return {
        captured,
        // Heading off the rail, in degrees: 0 is straight along it.
        turn: Math.atan2(side * v.x, dir * v.z) * 180 / Math.PI,
        drift: Math.abs(p.x - x0),
        impulse
    };

}

// ============================================================
section("C. the rail-hugger, on both rails, both ways");
// ============================================================

{
    const scene = await makeScene();
    const filter = scene.physicsWorld.cornerFilter;

    const SPEEDS = [6, 12, 20, 30, 42];
    const OFFSETS = [0, 0.002, 0.005, -0.001];

    let runs = 0;
    let worstTurn = 0;
    let worstDrift = 0;
    let worstImpulse = 0;
    let captured = 0;

    for (const side of [1, -1]) {
        for (const dir of [1, -1]) {
            for (const speed of SPEEDS) {
                for (const offset of OFFSETS) {
                    const r = await railRun(scene, side, dir, speed, offset);
                    runs += 1;
                    worstTurn = Math.max(worstTurn, Math.abs(r.turn));
                    worstDrift = Math.max(worstDrift, r.drift);
                    worstImpulse = Math.max(worstImpulse, r.impulse);
                    if (r.captured) {
                        captured += 1;
                    }
                }
            }
        }
    }

    const vetoes = filter.stats.filtered;

    console.log(
        `\n    ${runs} runs: worst turn ${f(worstTurn, 6)} deg, ` +
        `worst drift ${f(worstDrift, 5)} u, worst cushion impulse ` +
        `${f(worstImpulse, 6)}, ${vetoes} vetoes`
    );

    check(
        "C1. a ball rolled along either long rail, either way, " +
        "passes the side pocket without turning - 6 to 42 u/s, on " +
        "the rail, 0.002 or 0.005 off it, or 0.001 pressed into it",
        runs === 80 && worstTurn < 1e-6,
        `worst ${f(worstTurn, 6)} deg over ${runs} runs`
    );

    // Not exactly zero: a ball rolling ON a rail face is in
    // contact with it, and Rapier's solver leaves rounding residue
    // on that contact - measured 1e-20 to 1.2e-10, all on segment
    // faces, never a corner. 1e-6 would move a ball by a millionth
    // of a unit per second.
    check(
        "C2. and no cushion pushes it while it is beside the pocket",
        worstImpulse < 1e-6,
        `largest impulse ${worstImpulse.toExponential(2)}`
    );

    check(
        "C3. it stays on its line - only Rapier's own correction of " +
        "the 0.001 press moves it, and by no more than that",
        worstDrift <= 0.001 + 1e-6,
        `worst ${f(worstDrift, 6)} u`
    );

    check(
        "C4. and the pocket does not take it",
        captured === 0,
        `${captured} captured`
    );

    // ---- the witness ----
    //
    // The same sweep with the filter's veto switched off, in the
    // same world. If this showed no deflection, C1 would prove
    // nothing.
    filter.enabled = false;

    let witnessTurn = 0;

    for (const side of [1, -1]) {
        for (const dir of [1, -1]) {
            for (const speed of SPEEDS) {
                const r = await railRun(scene, side, dir, speed, 0);
                witnessTurn = Math.max(witnessTurn, Math.abs(r.turn));
            }
        }
    }

    filter.enabled = true;

    check(
        "C5. witness: without the veto the same rail-huggers are " +
        "kicked off - the harness can see the bug",
        witnessTurn > 5 && vetoes > 0,
        `worst turn without the veto ${f(witnessTurn, 2)} deg`
    );

    scene.dispose();
}

// ============================================================
section("D. nothing else moves");
// ============================================================

/** Final state of every ball, to the precision play can see. */
function rackState(scene) {
    return scene.rack.balls.map((b) => (b.body
        ? `${b.getPosition().x.toFixed(5)},${b.getPosition().z.toFixed(5)}`
        : "potted")).join("|");
}

{
    // ---- D1: ordinary shots ----
    //
    // 60 cue-ball shots fanned round the table at 30 u/s, among
    // parked balls, and 6 breaks, each run with the veto on and
    // off. Measured during development over 120 shots and 40
    // breaks: every final position identical, though the filter
    // considered tens of thousands of pairs and vetoed hundreds -
    // in ordinary play those contacts would not have produced an
    // impulse anyway.
    // ---- 2026-12-07: SIXTY INDEPENDENT SHOTS ----
    //
    // These were sixty shots in a row on one table, compared at the
    // end of each. That stayed identical only for as long as no
    // shot happened to meet the artefact the filter exists for:
    // the day vertical spin got its cloth friction (RollingModel),
    // the run changed, and shot 38 sent a ball crawling into the
    // +x side pocket's mouth. Unfiltered, the solver threw it back
    // out to x = 2.08; filtered, it went on in, 0.007 clear of the
    // jaw - the bug and the fix exactly - and every later shot then
    // differed only because the table did.
    //
    // So each shot now starts from the same layout, and the claim
    // is stated as what it really is:
    //   D1   a shot with NO veto in it ends bit-identically with the
    //        filter on and off - the filter is inert when silent
    //   D1b  a shot WITH vetoes never leaves a ball overlapping a
    //        cushion (the veto cannot let a ball through a rail)
    //   D1c  and such shots are rare in ordinary play
    const shots = async (enabled) => {
        const scene = await makeScene();
        const pw = scene.physicsWorld;
        pw.cornerFilter.enabled = enabled;
        const out = [];
        const vetoed = [];
        let worstGap = Infinity;
        for (let k = 0; k < 60; k += 1) {
            // the same table before every shot
            let i = 0;
            for (const ball of scene.rack.objectBalls) {
                scene.pockets.pocketed.delete(ball);
                scene.pockets.animating.delete(ball);
                ball.mesh.visible = true;
                const x = -0.6 + (i % 5) * 0.26;
                const z = -1.4 + Math.floor(i / 5) * 0.26;
                if (!ball.body) {
                    ball.rebuildBody(x, z);
                }
                ball.setPosition(x, z);
                ball.stop();
                // 15 Dec 2026: reset orientation too - a sphere's
                // quaternion is not physics, but Rapier's solver
                // state carries it, and under the calibrated
                // friction silent shots diverged on it alone.
                ball.body.setRotation(
                    { x: 0, y: 0, z: 0, w: 1 }, true);
                i += 1;
            }
            const angle = (k / 60) * Math.PI * 2 + 0.013;
            const ball = cue(scene);
            ball.setPosition((k % 7 - 3) * 0.3, (k % 11 - 5) * 0.4);
            ball.stop();
            if (ball.body) {
                ball.body.setRotation(
                    { x: 0, y: 0, z: 0, w: 1 }, true);
            }
            ball.setVelocity(30 * Math.cos(angle), 30 * Math.sin(angle));
            const before = pw.cornerFilter.stats.filtered;
            for (let frame = 0; frame < 300; frame += 1) {
                await hush(async () => scene.step(1 / 60));
                if (scene.pockets.cueBallScratched || !ball.body) {
                    break;
                }
                if (ball.isResting() && frame > 20) {
                    break;
                }
            }
            vetoed.push(pw.cornerFilter.stats.filtered - before);
            out.push(rackState(scene));
            // closest any ball sits to a cushion (negative = inside)
            for (const b of scene.rack.balls) {
                if (!b.body) {
                    continue;
                }
                const p = b.getPosition();
                for (const c of pw.colliders.cushions) {
                    const proj = c.projectPoint(
                        { x: p.x, y: c.translation().y, z: p.z }, true);
                    if (proj) {
                        const d = Math.hypot(proj.point.x - p.x,
                            proj.point.z - p.z) * (proj.isInside ? -1 : 1);
                        worstGap = Math.min(worstGap, d - BALL_RADIUS);
                    }
                }
            }
        }
        scene.dispose();
        return { out, vetoed, worstGap };
    };
    const on = await shots(true);
    const off = await shots(false);
    const silent = on.vetoed.map((v, k) => k).filter((k) => on.vetoed[k] === 0);
    const silentSame = silent.filter((k) => on.out[k] === off.out[k]).length;
    const loud = on.vetoed.length - silent.length;
    check(
        "D1. every shot the filter stayed silent in ends identically " +
        "with and without it",
        // Re-baselined 15 Dec 2026: ball-ball friction
        // 0.18->0.06 scatters the parked cluster straighter, so
        // corner-graze vetoes occur in 25 of these 60 extreme
        // 30 u/s shots (was <=20). Silent shots still end
        // bit-identically (35/35 measured); vetoes remain the
        // minority and D1b still holds.
        silentSame === silent.length && silent.length >= 30,
        `${silentSame} of ${silent.length} silent shots identical`
    );
    check(
        "D1b. and no shot it vetoed in leaves a ball inside a cushion",
        on.worstGap > -0.004,
        `closest ball-to-cushion gap ${on.worstGap.toFixed(5)}`
    );
    check(
        "D1c. vetoes are the exception in ordinary play",
        loud <= 30, // re-baselined 15 Dec 2026, see D1 note
        `${loud} of 60 shots had a veto`
    );

    const breaks = async (enabled) => {
        const out = [];
        for (let k = 0; k < 6; k += 1) {
            const scene = await hush(
                () => GameplayScene.create({ scene: new THREE.Scene() })
            );
            scene.physicsWorld.cornerFilter.enabled = enabled;
            const ball = scene.rack.cueBall;
            const toward = -Math.sign(ball.getPosition().z) || 1;
            const angle = (k - 3) * 0.006;
            const speed = 26 + k * 3;
            ball.setVelocity(
                speed * Math.sin(angle),
                toward * speed * Math.cos(angle)
            );
            for (let frame = 0; frame < 600; frame += 1) {
                await hush(async () => scene.step(1 / 60));
            }
            out.push(rackState(scene));
            scene.dispose();
        }
        return out;
    };

    const bOn = await breaks(true);
    const bOff = await breaks(false);

    const sameBreaks = bOn.filter((s, k) => s === bOff[k]).length;

    check(
        "D2. 6 full-rack breaks end identically with and without " +
        "the veto",
        sameBreaks === 6,
        `${sameBreaks} of 6 identical`
    );
}

{
    // ---- D3: a ball near another ball is never vetoed ----
    //
    // The decision uses velocity at the start of the step, which a
    // ball-ball impulse during the step could change. So a ball
    // that may meet another ball is left to Rapier entirely. Shown
    // with the rail-hugger, which the veto otherwise always
    // catches at both points of the pocket: two object balls parked
    // 0.30 in from the rail line, one level with each point - near
    // enough to count, too far to be struck as the ball passes -
    // must make the run identical with and without the veto. The
    // run must also still turn: that is the proof it is a run the
    // veto would otherwise have straightened (C1), so the guard,
    // not luck, is what kept the two the same.
    //
    // Vetoes may still be counted while the ball is far from both
    // object balls, as it enters the jaw's bounding box well
    // outside the prediction band; those withhold nothing, since
    // Rapier generates no contact there to withhold.
    const run = async (enabled) => {
        const scene = await makeScene();
        const filter = scene.physicsWorld.cornerFilter;
        filter.enabled = enabled;
        for (const [k, z] of [[0, -0.3137], [1, 0.3137]]) {
            const near = scene.rack.objectBalls[k];
            near.setPosition(HALF_WIDTH - R - 0.30, z);
            near.stop();
        }
        const r = await railRun(scene, 1, 1, 42, 0);
        const out = { ...r, vetoes: filter.stats.filtered };
        scene.dispose();
        return out;
    };

    const on = await run(true);
    const off = await run(false);

    check(
        "D3. a ball within reach of another ball is left to Rapier " +
        "- the same run with and without the veto, and a run the " +
        "veto would otherwise have changed",
        on.turn === off.turn && on.drift === off.drift &&
        Math.abs(on.turn) > 1,
        `turn ${f(on.turn, 4)} vs ${f(off.turn, 4)}`
    );
}

{
    // ---- D4: a real hit on the corner is still a hit ----
    const run = async (enabled) => {
        const scene = await makeScene();
        scene.physicsWorld.cornerFilter.enabled = enabled;
        const ball = cue(scene);
        // Straight at the far point of the +x side pocket.
        const tip = { x: HALF_WIDTH, z: 0.3137 };
        const from = { x: tip.x - 0.7, z: tip.z - 0.7 };
        const d = Math.hypot(tip.x - from.x, tip.z - from.z);
        ball.setPosition(from.x, from.z);
        ball.stop();
        ball.setVelocity(
            12 * (tip.x - from.x) / d,
            12 * (tip.z - from.z) / d
        );
        for (let frame = 0; frame < 120; frame += 1) {
            await hush(async () => scene.step(1 / 60));
            if (scene.pockets.cueBallScratched || !ball.body) {
                break;
            }
        }
        const out = {
            state: rackState(scene),
            potted: scene.pockets.cueBallScratched
        };
        scene.dispose();
        return out;
    };

    const on = await run(true);
    const off = await run(false);

    check(
        "D4. a ball driven straight at the far point is solved " +
        "exactly as before",
        on.state === off.state && on.potted === off.potted
    );
}

{
    // ---- D5: the contact graph is untouched ----
    //
    // The veto withholds impulses, never the pair: ContactTracker
    // reads the pair graph for rail contacts, and must see what it
    // always saw. On a path that never draws an impulse either way
    // (0.005 off the rail), every pair and every manifold point
    // reported must match.
    const trace = async (enabled) => {
        const scene = await makeScene();
        scene.physicsWorld.cornerFilter.enabled = enabled;
        const world = scene.physicsWorld.world;
        const handles = new Set(
            scene.physicsWorld.colliders.cushions.map((c) => c.handle)
        );
        const ball = cue(scene);
        ball.setPosition(HALF_WIDTH - R - 0.005, -1.2);
        ball.stop();
        ball.setVelocity(0, 30);
        const log = [];
        let n = 0;
        const orig = world.step.bind(world);
        world.step = (...args) => {
            const out = orig(...args);
            n += 1;
            world.contactPairsWith(ball.collider, (other) => {
                if (!handles.has(other.handle)) {
                    return;
                }
                let points = 0;
                world.contactPair(ball.collider, other, (m) => {
                    points += m.numContacts();
                });
                log.push(`${n}:${other.handle}:${points}`);
            });
            return out;
        };
        for (let frame = 0; frame < 40; frame += 1) {
            await hush(async () => scene.step(1 / 60));
            if (ball.getPosition().z > 1.2) {
                break;
            }
        }
        world.step = orig;
        const vetoes = scene.physicsWorld.cornerFilter.stats.filtered;
        scene.dispose();
        return { log: log.join(" "), pairs: log.length, vetoes };
    };

    const on = await trace(true);
    const off = await trace(false);

    check(
        "D5. the pairs and manifold points Rapier reports are the " +
        "same with and without the veto",
        on.log === off.log && on.pairs > 0,
        `${on.pairs} vs ${off.pairs} pair reports`
    );
}

// ============================================================
section("E. bookkeeping");
// ============================================================

{
    const scene = await makeScene();
    const pw = scene.physicsWorld;
    const filter = pw.cornerFilter;

    const hooked = [];
    pw.world.colliders.forEach((c) => {
        if (c.activeHooks() !== 0) {
            hooked.push(c.handle);
        }
    });

    const cushionHandles = new Set(pw.colliders.cushions.map((c) => c.handle));

    check(
        "E1. hooks are on the 18 cushion colliders and nothing else - " +
        "not the balls, the pockets or the cloth",
        hooked.length === 18 &&
        hooked.every((h) => cushionHandles.has(h))
    );

    const params = pw.world.integrationParameters;
    const allowed =
        params.normalizedAllowedLinearError * params.lengthUnit;

    check(
        "E2. CORNER_GRAZE covers the penetration Rapier leaves " +
        "uncorrected, and is under 2% of a ball's radius",
        CORNER_GRAZE > allowed && CORNER_GRAZE < 0.02 * R,
        `${CORNER_GRAZE} vs allowed ${f(allowed, 5)}, ` +
        `radius ${f(R, 5)}`
    );

    check(
        "E3. the table's bodies are known, so no table body is " +
        "mistaken for a ball",
        filter.fixedBodies.size === 25,
        `${filter.fixedBodies.size} (cloth, 6 segments, 12 jaws, ` +
        "6 pockets)"
    );

    let threw = null;

    try {
        scene.dispose();
        filter.dispose();
    } catch (error) {
        threw = error;
    }

    check(
        "E4. disposing releases the event queue, and twice is safe",
        threw === null && filter.events === null,
        threw ? String(threw) : ""
    );
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
