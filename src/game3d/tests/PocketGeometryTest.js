// ============================================================
// POCKET GEOMETRY
// ============================================================
//
// Cover for CP14: the physics cushions have real pocket mouths.
//
// ---- the bug ----
// PhysicsWorld3D._createCushions() built FOUR unbroken cuboids.
// The long walls ran the entire z = -4.8 .. 4.8 and the short
// walls the full outer width, straight through all six mouths,
// so the playing area was a sealed rectangle. The rendered table
// has always shown six openings - the table you could see and
// the table you played on disagreed.
//
// The consequence was a false capture. A wall stops every ball at
// exactly one ball-radius from the face, so a ball merely rolling
// along a long rail sat 0.108 from the side-pocket point, inside
// the old sensor's 0.22047 horizontal reach, and was swallowed.
// Measured before the fix: captured at every gap from 0.00 to
// 0.09 off the rail, over a 101.7mm window, at every speed.
//
// It could not be fixed by resizing the sensor, and CP14 does not
// try. A deliberate pot and a rail-hugger END UP IN THE SAME
// PLACE - both held at dx = 0.108 by the wall - so rejecting one
// needed a reach under 0.108 and potting the other needed 0.108
// or more. No radius satisfies both. The wall was the fault.
//
// ---- the fix ----
// Six cushion segments from the exported cushionSegments(), the
// same function the renderer's _railSegments() now returns, so
// the mouths cannot drift from the visuals. Sensors become boxes
// whose inner face sits one ball-radius beyond the jaw line, so
// capture means "the ball's CENTRE crossed the jaws" - the real
// definition of pocketed.
//
// ---- what runs for real ----
// The production GameplayScene and PhysicsWorld3D. No physics is
// mocked and no geometry is restated: every expected number below
// is derived from cushionSegments()/pocketMouths() or measured
// off the live world.
//
// Run: node src/game3d/tests/PocketGeometryTest.js

import * as THREE from "three";

import GameplayScene from "../gameplay/GameplayScene.js";
import PoolTable from "../table/PoolTable.js";

import {
    TABLE,
    TABLE_VISUAL,
    pocketPositions,
    isCornerPocket,
    cushionSegments,
    pocketMouths
} from "../table/PoolTable.js";

import {
    BALL_RADIUS,
    FIXED_TIMESTEP
} from "../physics/PhysicsConstants.js";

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

const DIAMETER = BALL_RADIUS * 2;

// ------------------------------------------------------------
// Harness
// ------------------------------------------------------------

/**
 * A real scene with the object balls stacked in a tight block
 * near the centre-left, clear of every shot line used below.
 *
 * Parking them on a rail or across a diagonal was the source of
 * two false failures while this suite was being written - a cue
 * ball spawned overlapping a parked ball, and a "rail-hugger"
 * run that was allowed to continue all the way to the far corner
 * and legitimately drop there. Both are harness faults, not
 * physics, and the layout and the bounded runs below exist to
 * stop them recurring.
 */
async function makeScene() {

    const gameplay = await hush(
        () => GameplayScene.create({ scene: new THREE.Scene() })
    );

    let i = 0;

    for (const ball of gameplay.rack.objectBalls) {

        ball.setPosition(
            -0.6 + (i % 5) * 0.26,
            -1.4 + Math.floor(i / 5) * 0.26
        );
        ball.stop();

        i += 1;

    }

    return gameplay;

}

function resetCue(gameplay) {

    const cue = gameplay.rack.cueBall;

    gameplay.pockets.cueBallScratched = false;
    gameplay.pockets.animating.delete(cue);
    cue.mesh.visible = true;

    return cue;

}

/**
 * Fires the cue ball and reports what happened. `stop` lets a
 * caller bound the run so a test about one pocket cannot be
 * answered by a different pocket further down the table.
 */
async function fire(gameplay, from, velocity, options = {}) {

    const { frames = 600, stop = null } = options;

    const cue = resetCue(gameplay);

    cue.setPosition(from.x, from.z);
    cue.stop();
    cue.setVelocity(velocity.x, velocity.z);

    let captured = false;
    let escaped = false;

    for (let frame = 0; frame < frames; frame += 1) {

        await hush(async () => gameplay.step(1 / 60));

        if (gameplay.pockets.cueBallScratched) {
            captured = true;
            break;
        }

        if (!cue.body) {
            break;
        }

        const p = cue.getPosition();

        // Parked after a pot.
        if (Math.abs(p.x) > 100) {
            break;
        }

        // Well outside the cushions with no pocket claiming it.
        if (Math.abs(p.x) > 4.5 || Math.abs(p.z) > 7) {
            escaped = true;
            break;
        }

        if (stop && stop(p)) {
            break;
        }

        if (cue.isResting() && frame > 20) {
            break;
        }

    }

    return { captured, escaped };

}

/**
 * Is a point inside any straight cushion SEGMENT?
 *
 * Segments only, deliberately. This is an axis-aligned test and
 * CP16b added twelve ROTATED jaw cuboids, for which comparing
 * against halfExtents() would be meaningless - a 45 degree box
 * read as axis-aligned covers ground it does not occupy. The
 * assertion below is about the straight cushion band being open
 * at the mouths, which is a statement about the segments.
 */
function insideAnyCushion(gameplay, x, z) {

    for (const collider of
        gameplay.physicsWorld.colliders.cushionSegments) {

        const t = collider.translation();
        const h = collider.halfExtents();

        if (
            x >= t.x - h.x && x <= t.x + h.x &&
            z >= t.z - h.z && z <= t.z + h.z
        ) {
            return true;
        }

    }

    return false;

}

// ------------------------------------------------------------

console.log("\nPOCKET GEOMETRY\n");

const MOUTHS = pocketMouths();
const SEGMENTS = cushionSegments();

console.log(
    `  ball diameter ${f(DIAMETER)} u, ` +
    `POCKET_MOUTH ${f(TABLE_VISUAL.POCKET_MOUTH)}, ` +
    `SIDE_POCKET_EXTRA ${TABLE_VISUAL.SIDE_POCKET_EXTRA}`
);

// ============================================================
section("A. six real openings exist in the physics geometry");
// ============================================================
//
// MUTATION: restore the four continuous walls and A1, A3 and A4
// all fail.

{
    const gameplay = await makeScene();

    const cushions =
        gameplay.physicsWorld.colliders.cushionSegments;

    check(
        "A1. the physics table is built from SIX cushion " +
        "segments, not four walls",
        cushions.length === 6,
        `${cushions.length} colliders`
    );

    // CP16b hung a mitred jaw on each of the twelve segment ends.
    // They are rebound surfaces too, so they also appear in
    // colliders.cushions - which is what ContactTracker reads.
    check(
        "A1b. plus twelve mitred jaws, all of them rebound " +
        "surfaces",
        gameplay.physicsWorld.colliders.jaws.length === 12 &&
        gameplay.physicsWorld.colliders.cushions.length === 18,
        `${gameplay.physicsWorld.colliders.jaws.length} jaws, ` +
        `${gameplay.physicsWorld.colliders.cushions.length} total`
    );

    check(
        "A2. six pocket sensors, all still sensors",
        gameplay.physicsWorld.colliders.pockets.length === 6 &&
        gameplay.physicsWorld.colliders.pockets
            .every((p) => p.collider.isSensor() === true)
    );

    // Every mouth must be free of cushion material IN THE
    // CUSHION BAND - the strip the rail occupies, from the face
    // plane out to the rail's outer edge. That is precisely the
    // volume a continuous wall fills and an opening does not.
    //
    // Sampling just INSIDE the jaw line instead would prove
    // nothing: the old walls sat entirely outside the playing
    // area, so a point 1mm inside the cloth is clear either way.
    // (Written that way first; the four-wall mutation sailed
    // straight through it.)
    const mouth = TABLE_VISUAL.POCKET_MOUTH;
    const sideMouth = mouth * TABLE_VISUAL.SIDE_POCKET_EXTRA;

    const halfWidth = TABLE.PLAY_WIDTH / 2;
    const halfLength = TABLE.PLAY_LENGTH / 2;

    const bands = [];

    for (const p of pocketPositions()) {

        const sx = Math.sign(p.x);
        const sz = Math.sign(p.z);

        if (!isCornerPocket(p)) {

            // Long-rail band across the whole side opening.
            bands.push({
                name: `side ${sx > 0 ? "+" : "-"}x`,
                alongZ: true,
                from: -sideMouth * 0.9,
                to: sideMouth * 0.9,
                fixed: sx
            });

            continue;

        }

        // Corner: the set-back on the long rail...
        bands.push({
            name: `corner ${sx},${sz} long rail`,
            alongZ: true,
            from: sz * (halfLength - mouth * 0.95),
            to: sz * (halfLength - mouth * 0.05),
            fixed: sx
        });

        // ...and the set-back on the short rail.
        bands.push({
            name: `corner ${sx},${sz} short rail`,
            alongZ: false,
            from: sx * (halfWidth - mouth * 0.95),
            to: sx * (halfWidth - mouth * 0.05),
            fixed: sz
        });

    }

    let blocked = 0;
    let samples = 0;
    const blockedNames = new Set();

    for (const band of bands) {

        for (let k = 0; k <= 4; k += 1) {

            // Across the rail thickness, face to outer edge.
            const depth = 0.1 + (k / 4) * 0.3;

            for (let j = 0; j <= 4; j += 1) {

                const t = band.from +
                    (j / 4) * (band.to - band.from);

                const x = band.alongZ
                    ? band.fixed * (halfWidth + depth)
                    : t;

                const z = band.alongZ
                    ? t
                    : band.fixed * (halfLength + depth);

                samples += 1;

                if (insideAnyCushion(gameplay, x, z)) {
                    blocked += 1;
                    blockedNames.add(band.name);
                }

            }

        }

    }

    check(
        "A3. the cushion band is EMPTY across all six mouths - " +
        "they are real openings",
        blocked === 0,
        `${blocked} of ${samples} samples hit cushion, in: ` +
        `${[...blockedNames].join(", ")}`
    );

    // And the converse - the cushions still exist where they
    // should, so A3 is not passing because the table is empty.
    let solid = 0;

    for (const segment of SEGMENTS) {

        if (insideAnyCushion(gameplay, segment.x, segment.z)) {
            solid += 1;
        }

    }

    check(
        "A3b. and the six segments themselves ARE solid - A3 is " +
        "not an empty table",
        solid === 6,
        `${solid} of 6 segment centres solid`
    );

    // Anti-drift: the physics segments must be the renderer's.
    const table = new PoolTable({});
    const rendered = table._railSegments();

    const same =
        JSON.stringify(rendered) === JSON.stringify(SEGMENTS);

    check(
        "A4. the renderer and the physics build from the SAME " +
        "segment list",
        same,
        same ? "" : "renderer and physics disagree"
    );

    let matched = 0;

    for (const segment of SEGMENTS) {

        const hit = cushions.find((c) => {

            const t = c.translation();
            const h = c.halfExtents();

            return (
                Math.abs(t.x - segment.x) < 1e-6 &&
                Math.abs(t.z - segment.z) < 1e-6 &&
                Math.abs(h.x * 2 - segment.sizeX) < 1e-6 &&
                Math.abs(h.z * 2 - segment.sizeZ) < 1e-6
            );

        });

        if (hit) {
            matched += 1;
        }

    }

    check(
        "A4b. and every collider matches its segment exactly",
        matched === 6,
        `${matched} of 6 matched`
    );

    gameplay.dispose();
}

// ============================================================
section("B. mouth widths, corner and side");
// ============================================================

{
    const mouth = TABLE_VISUAL.POCKET_MOUTH;

    const sideMouth = mouth * TABLE_VISUAL.SIDE_POCKET_EXTRA;

    // Measured off the built segments rather than restated.
    const longSegments = SEGMENTS.filter((s) => s.axis === "x");
    const shortSegments = SEGMENTS.filter((s) => s.axis === "z");

    const positiveLong = longSegments
        .filter((s) => s.sign > 0)
        .map((s) => [s.z - s.sizeZ / 2, s.z + s.sizeZ / 2])
        .sort((a, b) => a[0] - b[0]);

    const sideGap = positiveLong[1][0] - positiveLong[0][1];

    const cornerSetback =
        TABLE.PLAY_LENGTH / 2 - positiveLong[1][1];

    const cornerGap = cornerSetback * Math.SQRT2;

    console.log(
        `\n    side mouth   ${f(sideGap)} u = ` +
        `${f(sideGap / DIAMETER, 2)} ball diameters`
    );
    console.log(
        `    corner mouth ${f(cornerGap)} u = ` +
        `${f(cornerGap / DIAMETER, 2)} ball diameters ` +
        `(set-back ${f(cornerSetback)} per rail)`
    );

    check(
        "B1. the side mouth is the full sideMouth gap either " +
        "side of the pocket",
        Math.abs(sideGap - sideMouth * 2) < 1e-9,
        `${f(sideGap, 6)} vs ${f(sideMouth * 2, 6)}`
    );

    check(
        "B2. each long cushion stops POCKET_MOUTH short of the " +
        "corner",
        Math.abs(cornerSetback - mouth) < 1e-9,
        `${f(cornerSetback, 6)} vs ${f(mouth, 6)}`
    );

    const shortSpan = shortSegments[0].sizeX;

    check(
        "B3. the short cushions stop POCKET_MOUTH short of both " +
        "corners",
        Math.abs(
            (TABLE.PLAY_WIDTH - shortSpan) / 2 - mouth
        ) < 1e-9,
        `${f((TABLE.PLAY_WIDTH - shortSpan) / 2, 6)} vs ` +
        `${f(mouth, 6)}`
    );

    check(
        "B4. a ball fits through the corner mouth with clearance",
        cornerGap > DIAMETER * 1.5,
        `${f(cornerGap)} vs diameter ${f(DIAMETER)}`
    );

    check(
        "B5. a ball fits through the side mouth with clearance",
        sideGap > DIAMETER * 1.5,
        `${f(sideGap)} vs diameter ${f(DIAMETER)}`
    );

    check(
        "B6. the side mouth is wider than the corner mouth, as " +
        "on a real table",
        sideGap > cornerGap,
        `${f(sideGap)} vs ${f(cornerGap)}`
    );

    // pocketMouths() must agree with the segments it claims to
    // describe, or the sensors sit in the wrong place.
    const side = MOUTHS.find((m) => !m.corner);
    const corner = MOUTHS.find((m) => m.corner);

    check(
        "B7. pocketMouths() side halfWidth matches the segment " +
        "gap",
        Math.abs(side.halfWidth * 2 - sideGap) < 1e-9,
        `${f(side.halfWidth * 2, 6)} vs ${f(sideGap, 6)}`
    );

    check(
        "B8. pocketMouths() corner halfWidth matches the " +
        "diagonal opening",
        Math.abs(corner.halfWidth * 2 - cornerGap) < 1e-9,
        `${f(corner.halfWidth * 2, 6)} vs ${f(cornerGap, 6)}`
    );

    check(
        "B9. the corner jaw line sits INSIDE the corner point",
        corner.jawOffset < 0 &&
        Math.abs(corner.jawOffset + corner.halfWidth) < 1e-9,
        `jawOffset ${f(corner.jawOffset, 6)}`
    );

    check(
        "B10. a side pocket's jaw line passes through the " +
        "pocket point",
        side.jawOffset === 0
    );
}

// ============================================================
section("C. a rail-hugging ball is NOT captured by a side pocket");
// ============================================================
//
// The defect CP14 exists to remove. Runs are bounded at z = 1.2:
// a ball allowed to continue would reach the far CORNER, where
// dropping is correct pool, and would answer a different
// question.
//
// MUTATION: restore the continuous walls and every row captures.

{
    const gameplay = await makeScene();

    let falseCaptures = 0;
    let cases = 0;

    console.log("\n    gap from rail   speed   captured");

    for (const gap of [0, 0.02, 0.05, 0.09]) {

        for (const speed of [6, 12, 20, 30, 42]) {

            const r = await fire(
                gameplay,
                { x: TABLE.PLAY_WIDTH / 2 - BALL_RADIUS - gap, z: -1.2 },
                { x: 0, z: speed },
                { stop: (p) => p.z > 1.2 }
            );

            cases += 1;

            if (r.captured) {
                falseCaptures += 1;
                console.log(
                    `      ${f(gap, 2)}          ${String(speed)
                        .padStart(2)}      CAPTURED`
                );
            }

        }

    }

    check(
        `C1. no false capture in ${cases} rail-hugging passes ` +
        "(4 gaps x 5 speeds)",
        falseCaptures === 0,
        `${falseCaptures} false captures`
    );

    // The measured number that makes the fix concrete: capture
    // now begins exactly as the ball's CENTRE crosses the jaw
    // plane. It used to begin 0.22047 inside the playing area.
    const cue = gameplay.rack.cueBall;

    const overlaps = (dx) => {

        resetCue(gameplay);
        cue.setPosition(TABLE.PLAY_WIDTH / 2 - dx, 0);
        cue.stop();

        gameplay.physicsWorld.world.step();
        gameplay.pockets.detect();

        const hit = gameplay.pockets.cueBallScratched;

        resetCue(gameplay);

        return hit;

    };

    let lo = -0.4;
    let hi = 0.6;

    for (let k = 0; k < 44; k += 1) {

        const mid = (lo + hi) / 2;

        if (overlaps(mid)) {
            lo = mid;
        } else {
            hi = mid;
        }

    }

    console.log(
        `\n    capture begins at dx = ${f(lo, 5)} from the ` +
        `cushion face (was 0.22047 inside the cloth)`
    );

    check(
        "C2. capture begins exactly as the ball CENTRE crosses " +
        "the jaw plane",
        Math.abs(lo) < 2e-3,
        `dx = ${f(lo, 5)}, want 0`
    );

    check(
        "C3. so a ball on the rail is a full ball-radius short " +
        "of being captured",
        BALL_RADIUS - lo > BALL_RADIUS * 0.9,
        `rail sits at dx = ${f(BALL_RADIUS, 5)}`
    );

    gameplay.dispose();
}

// ============================================================
section("D/E/G. every pocket captures a real shot, at any speed");
// ============================================================

{
    const gameplay = await makeScene();

    const targets = [
        ["side +x", { x: 0.8, z: 0 }, { x: 1, z: 0 }],
        ["side -x", { x: -0.8, z: 0 }, { x: -1, z: 0 }],
        ["corner +x+z", { x: 1.2, z: 3.6 }, { x: 1, z: 1 }],
        ["corner +x-z", { x: 1.2, z: -3.6 }, { x: 1, z: -1 }],
        ["corner -x+z", { x: -1.2, z: 3.6 }, { x: -1, z: 1 }],
        ["corner -x-z", { x: -1.2, z: -3.6 }, { x: -1, z: -1 }]
    ];

    const SPEEDS = [4, 6, 12, 20, 28, 36, 42];

    console.log("\n    pocket         " +
        SPEEDS.map((s) => String(s).padStart(3)).join(" "));

    let misses = 0;
    let escapes = 0;

    for (const [name, from, dir] of targets) {

        const row = [];

        for (const speed of SPEEDS) {

            const m = Math.hypot(dir.x, dir.z);

            const r = await fire(
                gameplay,
                from,
                { x: speed * dir.x / m, z: speed * dir.z / m }
            );

            if (!r.captured) {
                misses += 1;
            }

            if (r.escaped) {
                escapes += 1;
            }

            row.push(r.captured ? "  Y" : "  N");

        }

        console.log(
            `    ${name.padEnd(14)} ${row.join(" ")}`
        );

    }

    check(
        `D1/E1/G1. all 6 pockets capture a centred shot at all ` +
        `${SPEEDS.length} speeds (4 to 42 u/s)`,
        misses === 0,
        `${misses} of ${targets.length * SPEEDS.length} missed`
    );

    check(
        "E2. and none of those shots escaped the table",
        escapes === 0,
        `${escapes} escapes`
    );

    gameplay.dispose();
}

// ============================================================
section("F. balls that miss the mouth stay on the table");
// ============================================================
//
// Openings mean a ball CAN now leave the playing area. Anything
// that crosses the jaws is captured on the substep it crosses;
// anything else must be turned back by a cushion.

{
    const gameplay = await makeScene();

    // A ball aimed at the cushion just outside a side mouth.
    const outside = await fire(
        gameplay,
        { x: 0.8, z: 1.4 },
        { x: 12, z: 0 },
        { frames: 400 }
    );

    check(
        "F1. a ball striking the rail clear of the mouth is not " +
        "pocketed",
        outside.captured === false && outside.escaped === false,
        `captured=${outside.captured} escaped=${outside.escaped}`
    );

    // And a broad sweep: nothing may ever leave the table
    // unclaimed.
    let escaped = 0;
    let captured = 0;

    const SHOTS = 120;

    for (let k = 0; k < SHOTS; k += 1) {

        const angle = (k / SHOTS) * Math.PI * 2 + 0.013;

        const r = await fire(
            gameplay,
            { x: (k % 7 - 3) * 0.3, z: (k % 11 - 5) * 0.4 },
            { x: 30 * Math.cos(angle), z: 30 * Math.sin(angle) },
            { frames: 300 }
        );

        if (r.escaped) {
            escaped += 1;
        }

        if (r.captured) {
            captured += 1;
        }

    }

    console.log(
        `\n    ${SHOTS} swept shots: ${captured} pocketed, ` +
        `${escaped} escaped`
    );

    check(
        `F2. no ball escapes the table across ${SHOTS} ` +
        "randomised 30 u/s shots",
        escaped === 0,
        `${escaped} escaped`
    );

    check(
        "F3. and the sweep genuinely exercised the pockets",
        captured > SHOTS * 0.2,
        `${captured} pocketed`
    );

    gameplay.dispose();
}

// ============================================================
section("CP13 is preserved");
// ============================================================

{
    const gameplay = await makeScene();

    const origDetect =
        gameplay.pockets.detect.bind(gameplay.pockets);

    let detections = 0;

    gameplay.pockets.detect = () => {
        detections += 1;
        return origDetect();
    };

    await hush(async () => gameplay.step(8 * FIXED_TIMESTEP));

    check(
        "CP13a. detection still runs once per physics substep",
        detections === 8,
        `${detections} detections for 8 substeps`
    );

    check(
        "CP13b. the render-time animation entry point is intact",
        typeof gameplay.pockets.updateAnimation === "function" &&
        gameplay.pockets.update === undefined
    );

    gameplay.pockets.detect = origDetect;

    gameplay.dispose();
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
