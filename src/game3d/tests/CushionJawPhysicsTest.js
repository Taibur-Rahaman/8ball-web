// ============================================================
// CUSHION JAW PHYSICS
// ============================================================
//
// Cover for CP16b: the twelve mitred cushion ends are physical.
//
// ---- 2026-12-07: REGULATION SIDE JAWS, AND THE CORNER FILTER ----
//
// The side pockets' jaws are no longer the corners' 45 degrees:
// they are cut at SIDE_FACING_MITRE, 76 degrees from the rail (the
// rule books' 104 degree cut), on a narrower mouth. Every check
// below that used to assume 45 now reads the facing's own angle -
// B4 asserts each jaw against its own pocket's mitre, and the
// reflection sections aim along each facing's own normal.
//
// Cutting the side jaws nearly square also moved their rounded tip
// closer to a rail-hugger's path - 0.00212 clear instead of
// 0.00414 - which put it inside Rapier's prediction band, and the
// solver began pushing rail-huggers off the NEAR jaw as they
// reached the end of the cushion (impulse 0.59 / 0.64 / 0.76 at
// 20 / 30 / 42 u/s). Measuring that exposed an older fault of the
// same kind on the far cushion's own square end, which had been
// kicking rail-huggers off the rail by up to 27.5 degrees all
// along - the jaws-only harness here never looked at it. Both are now stopped
// by CushionCornerFilter (physics/CushionCornerFilter.js, with its
// own suite), and sections F and K below pass on the filter, not
// on clearance.
//
// ---- the bug ----
// The cushion segments stopped square. A square end is an EDGE,
// not a plane, so a ball that clips it penetrates by an amount
// that depends on how fast it arrives and the solver ejects it
// along a different normal each time. Measured on the square
// geometry, a ball travelling in contact with the rail across a
// side mouth:
//
//     6 u/s -> 21.64    12 -> 37.69    20 -> 63.02
//    30 -> 44.21        42 -> 32.15     spread 41.38 deg
//
// A static surface cannot reflect differently at different
// speeds. That is a solver artefact, not cushion behaviour.
//
// ---- the fix ----
// One rotated cuboid per facing, built from cushionFacings() -
// the same definition the renderer draws from, so no coordinate
// or angle is restated here. Boxes, not a trimesh: the facing is
// planar and convex so a box is exact, while Rapier's trimesh has
// no inside (a 42 u/s ball can pass through it) and is the
// slowest narrow-phase pair.
//
// ---- WHAT IS AND IS NOT FIXED ----
//
// This matters more than the headline, so it is stated up front.
//
// FIXED - contact with the 45 degree FACE. Measured oblique
// approach, 6 to 42 u/s: 122.67, 123.49, 124.47, 123.89, 123.89.
// Spread 1.80 deg, against an analytic 120.00. That is the
// speed-independence CP16b set out to get.
//
// NOT FIXED - a ball travelling in EXACT contact with the rail.
// Such a ball never touches the face: the facing recedes at 45
// degrees, so the only thing it can reach is the vertical edge
// where the face meets the rail plane. That edge is still an
// edge. Measured spread by how far the ball runs off the rail:
//
//     gap 0.000   56.85 42.25 41.39 41.14  4.94   spread 51.91
//     gap 0.002   55.92 40.73 40.69 40.44  4.85   spread 51.07
//     gap 0.005   43.66 40.47 39.65 39.39 30.76   spread 12.90
//     gap 0.010    ---- 38.48 36.88 37.78 29.47   spread  9.01
//     gap 0.020    no jaw contact at any speed
//
// So the instability is confined to roughly 1.3mm of near-exact
// tangency, and outside it the jaw is markedly steadier than the
// square edge (9-13 deg against 41). Within that band the 42 u/s
// figure collapses because the graze lasts under one 1/480
// substep - a temporal resolution limit, not a shape problem: a
// rounded jaw tip was tried and tightened 6-30 u/s to a 3.81 deg
// spread while leaving 42 u/s at 6.13.
//
// The assertions below therefore claim speed-independence for
// face contacts, and only a measured improvement over the square
// edge for grazes. The exact-tangency numbers are printed, not
// asserted.
//
// Run: node src/game3d/tests/CushionJawPhysicsTest.js

import * as THREE from "three";

import GameplayScene from "../gameplay/GameplayScene.js";

import {
    TABLE,
    FACING_MITRE,
    SIDE_FACING_MITRE,
    cushionFacings,
    cushionSegments,
    pocketPositions,
    isCornerPocket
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
const deg = (v) => Math.atan2(v.z, v.x) * 180 / Math.PI;

/**
 * Difference between two headings, wrapped into (-180, 180].
 *
 * deg() has a branch cut at +/-180, so subtracting two headings
 * that straddle it reports a step of 300-400 degrees for a few
 * degrees of actual turn. Measured 406.29 on a perfectly smooth
 * sweep before this existed.
 */
function angleDelta(a, b) {
    let d = (a - b) % 360;
    if (d > 180) { d -= 360; }
    if (d <= -180) { d += 360; }
    return d;
}

const HALF_WIDTH = TABLE.PLAY_WIDTH / 2;
const HALF_LENGTH = TABLE.PLAY_LENGTH / 2;

/**
 * How far up the table a rail-hugger runs before the measurement
 * has to stop.
 *
 * A ball sent along a long rail from z = -1.2 passes the side
 * pocket at z = 0. Once it is clear of that pocket the question
 * being asked - "does the SIDE jaw it just passed deflect it?" -
 * has been answered, and anything after that is a different
 * experiment: the ball carries on, rebounds off the far cushions,
 * crosses the table and eventually reaches ANOTHER pocket, where
 * a jaw contact is entirely legitimate.
 *
 * Sections H and K already stopped here. Section F did not, and
 * that is what CP27 exposed: with the cushion restitution
 * corrected the return path changed, a 20 u/s hugger reached the
 * OPPOSITE side pocket (SIDE#2, x = -2.4) at frame 42 having
 * crossed the table, and its 2.5478 impulse was scored against
 * the near jaw it had in fact cleared. The bounded harness
 * reports zero at every speed under either combine rule.
 *
 * One constant, used by every rail-hugger measurement, so the
 * three sections cannot drift apart.
 */
const PAST_SIDE_POCKET_Z = 1.2;

// ---- tolerances ----
//
// GEOMETRY: collider placement is arithmetic on table constants,
// so only double-precision rounding separates it from the
// definition. Measured worst 2.0e-8.
const EXACT = 1e-6;
//
// FACE REFLECTION SPREAD: 3 deg. Measured spread across a seven-
// fold speed range is 1.80; the square edge it replaces spanned
// 41.38. 3 leaves room for solver jitter while still failing on
// anything resembling the old behaviour.
const FACE_SPREAD = 3;
//
// ANALYTIC AGREEMENT: 8 deg. v_out = v_in - 2(v_in.n)n assumes a
// perfectly elastic bounce, but CUSHION_RESTITUTION is 0.72, so
// the normal component returns short and the outgoing angle is
// biased away from the mirror direction. Measured offset 2.67 to
// 4.47 deg. 8 covers that with margin and still fails on a wrong
// facing angle - a 10 deg error in the facing rotates the
// reflection by 20.
const ANALYTIC = 8;

// ------------------------------------------------------------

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
 * Fires the cue ball and reports the velocity immediately before
 * and after its first run of JAW contact.
 */
async function jawShot(gameplay, from, velocity, options = {}) {

    const {
        frames = 400,
        jawsOnly = true,
        // Reflection tests stop the moment jaw contact ends, which
        // is what makes vOut meaningful. Pot tests must NOT: with a
        // rounded jaw two of the twenty-four entry shots now graze
        // a facing on their way in, and stopping there reported
        // them as missed pots when running on would have potted
        // them. Measured separately: all 24 capture.
        untilContactEnds = true,
        // Stop once the ball is past this z. Rail-hugger
        // measurements pass PAST_SIDE_POCKET_Z so they end at the
        // same physical boundary sections H and K already use;
        // every other caller leaves it null and is unaffected.
        stopAt = null
    } = options;

    const world = gameplay.physicsWorld.world;

    const handles = new Set(
        (jawsOnly
            ? gameplay.physicsWorld.colliders.jaws.map(
                (j) => j.collider
            )
            : gameplay.physicsWorld.colliders.cushions
        ).map((c) => c.handle)
    );

    const cue = resetCue(gameplay);

    cue.setPosition(from.x, from.z);
    cue.stop();
    cue.setVelocity(velocity.x, velocity.z);

    const origStep = world.step.bind(world);

    let vIn = null;
    let vOut = null;
    let seen = false;
    let maxImpulse = 0;
    // Contact PAIRS, impulse or not. A ball captured on the same
    // substep it reaches a corner facing never develops an
    // impulse, but the pair is real and is what proves the jaw is
    // in its path.
    let touched = false;

    world.step = (...args) => {

        const before = cue.body
            ? { x: cue.getVelocity().x, z: cue.getVelocity().z }
            : null;

        const result = origStep(...args);

        if (cue.body && Math.abs(cue.getPosition().x) < 100) {

            let impulse = 0;

            world.contactPairsWith(cue.collider, (other) => {

                if (!handles.has(other.handle)) {
                    return;
                }

                touched = true;

                world.contactPair(cue.collider, other, (m) => {
                    for (let k = 0; k < m.numContacts(); k += 1) {
                        impulse = Math.max(
                            impulse, m.contactImpulse(k)
                        );
                    }
                });

            });

            maxImpulse = Math.max(maxImpulse, impulse);

            if (impulse > 1e-9 && !seen) {
                seen = true;
                vIn = before;
            }

            if (seen && impulse <= 1e-9 && vOut === null) {
                const v = cue.getVelocity();
                vOut = { x: v.x, z: v.z };
            }

        }

        return result;

    };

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

        if (Math.abs(p.x) > 100) {
            break;
        }

        if (stopAt !== null && p.z > stopAt) {
            break;
        }

        if (Math.abs(p.x) > 4.5 || Math.abs(p.z) > 7) {
            escaped = true;
            break;
        }

        if (vOut && untilContactEnds) {
            break;
        }

        if (cue.isResting() && frame > 20) {
            break;
        }

    }

    world.step = origStep;

    return { vIn, vOut, captured, escaped, maxImpulse, touched };

}

/** Reflection of v in a plane of unit normal n. */
function reflect(v, n) {
    const d = v.x * n.x + v.z * n.z;
    return { x: v.x - 2 * d * n.x, z: v.z - 2 * d * n.z };
}

/**
 * Unit normal of a facing's plane, out of the rubber into the
 * mouth: the nose edge turned a quarter toward the cloth. At the
 * corners' 45 degree mitre this is (toward - outward)/sqrt(2), the
 * expression this file used to write out; a side jaw is cut at its
 * own angle, so the angle is read from the facing.
 */
function facingNormal(def) {
    const m = def.mitre;
    return {
        x: def.toward.x * Math.sin(m) - def.outward.x * Math.cos(m),
        z: def.toward.z * Math.sin(m) - def.outward.z * Math.cos(m)
    };
}

const SCENE = await makeScene();
const JAWS = SCENE.physicsWorld.colliders.jaws;
const DEFS = cushionFacings();

console.log("\nCUSHION JAW PHYSICS\n");

// ============================================================
section("A. collider inventory");
// ============================================================
//
// MUTATION: remove the jaws and A2/A3 fail immediately.

{
    const c = SCENE.physicsWorld.colliders;

    check(
        "A1. the six straight cushion segments are still there",
        c.cushionSegments.length === 6,
        `${c.cushionSegments.length}`
    );

    check(
        "A2. twelve jaw colliders exist - one per facing",
        c.jaws.length === 12 && DEFS.length === 12,
        `${c.jaws.length} jaws, ${DEFS.length} facings`
    );

    check(
        "A3. and every jaw is a rebound surface, so a jaw hit " +
        "counts as a rail contact",
        c.cushions.length === 18 &&
        c.jaws.every((j) => c.cushions.includes(j.collider)),
        `${c.cushions.length} rebound surfaces`
    );

    const perPocket = new Map();

    for (const j of JAWS) {
        perPocket.set(
            j.facing.pocket, (perPocket.get(j.facing.pocket) || 0) + 1
        );
    }

    check(
        "A4. all six pockets have two jaws each",
        perPocket.size === 6 &&
        [...perPocket.values()].every((n) => n === 2),
        [...perPocket.entries()].map(([k, n]) => `${k}:${n}`)
            .join(" ")
    );

    check(
        "A5. corner and side pockets both represented",
        JAWS.filter((j) => j.facing.corner).length === 8 &&
        JAWS.filter((j) => !j.facing.corner).length === 4
    );
}

// ============================================================
section("B. jaw geometry agrees with cushionFacings()");
// ============================================================
//
// MUTATION: rotate a jaw to 35 deg, or move one 0.1u, and these
// fail.

{
    let worstAnchor = 0;
    let worstAngle = 0;
    let worstGap = 0;

    const segEnds = [];

    for (const s of cushionSegments()) {
        if (s.axis === "x") {
            segEnds.push({
                x: s.x > 0 ? HALF_WIDTH : -HALF_WIDTH,
                z: s.z - s.sizeZ / 2
            });
            segEnds.push({
                x: s.x > 0 ? HALF_WIDTH : -HALF_WIDTH,
                z: s.z + s.sizeZ / 2
            });
        } else {
            segEnds.push({
                x: s.x - s.sizeX / 2,
                z: s.z > 0 ? HALF_LENGTH : -HALF_LENGTH
            });
            segEnds.push({
                x: s.x + s.sizeX / 2,
                z: s.z > 0 ? HALF_LENGTH : -HALF_LENGTH
            });
        }
    }

    for (const j of JAWS) {

        const t = j.collider.translation();
        const q = j.collider.rotation();
        const inner = j.collider.halfExtents();

        // ---- roundCuboid reports its INNER half-extents ----
        //
        // CP18 filleted the jaw edges. A roundCuboid is the inner
        // box swept by a ball of borderRadius, so halfExtents()
        // returns the box BEFORE that sweep and the real face
        // planes sit one radius further out. Adding it back
        // recovers the virtual sharp corner - the point where the
        // two face planes meet - which is what must land on the
        // anchor. The assertion is unchanged in meaning and still
        // exact; it just has to speak the primitive's language.
        const border = j.collider.shape.borderRadius || 0;

        const h = {
            x: inner.x + border,
            y: inner.y + border,
            z: inner.z + border
        };

        const yaw = 2 * Math.atan2(q.y, q.w);

        // Local axes of the box in world space.
        const ex = { x: Math.cos(yaw), z: -Math.sin(yaw) };
        const ez = { x: Math.sin(yaw), z: Math.cos(yaw) };

        // The corner that should sit on the facing anchor.
        const corners = [];

        for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
                corners.push({
                    x: t.x + ex.x * h.x * sx + ez.x * h.z * sz,
                    z: t.z + ex.z * h.x * sx + ez.z * h.z * sz
                });
            }
        }

        const toAnchor = Math.min(...corners.map((c) => Math.hypot(
            c.x - j.facing.anchor.x, c.z - j.facing.anchor.z
        )));

        worstAnchor = Math.max(worstAnchor, toAnchor);

        // The box's long axis must lie along the nose edge.
        const along = Math.abs(
            ez.x * j.facing.noseDir.x + ez.z * j.facing.noseDir.z
        );

        worstAngle = Math.max(worstAngle, Math.abs(along - 1));

        // The anchor must also be a real segment endpoint - that
        // is what guarantees no seam between cushion and jaw.
        worstGap = Math.max(worstGap, Math.min(
            ...segEnds.map((e) => Math.hypot(
                e.x - j.facing.anchor.x, e.z - j.facing.anchor.z
            ))
        ));

    }

    check(
        "B1. every jaw has a corner exactly on its facing anchor",
        worstAnchor < EXACT,
        `worst ${worstAnchor.toExponential(2)} u`
    );

    check(
        "B2. every jaw's long axis lies along its facing nose edge",
        worstAngle < EXACT,
        `worst |cos-1| ${worstAngle.toExponential(2)}`
    );

    check(
        "B3. no gap: every jaw anchor IS a cushion segment endpoint",
        worstGap < EXACT,
        `worst ${worstGap.toExponential(2)} u`
    );

    // The nose edge must sit at its own pocket's mitre to its
    // rail: FACING_MITRE at a corner, SIDE_FACING_MITRE at a side
    // pocket. Stated per kind, not read back from the facing, so a
    // facing cut at the wrong angle cannot certify itself.
    let worstMitre = 0;

    for (const j of JAWS) {
        const want = j.facing.corner
            ? FACING_MITRE
            : SIDE_FACING_MITRE;
        const cos =
            j.facing.noseDir.x * j.facing.toward.x +
            j.facing.noseDir.z * j.facing.toward.z;
        worstMitre = Math.max(
            worstMitre, Math.abs(Math.acos(cos) - want)
        );
    }

    check(
        `B4. and at its pocket's mitre - corners ` +
        `${f(FACING_MITRE * 180 / Math.PI, 1)} deg, sides ` +
        `${f(SIDE_FACING_MITRE * 180 / Math.PI, 1)} deg`,
        worstMitre < EXACT,
        `worst ${worstMitre.toExponential(2)} rad`
    );

    // No jaw may reach into the playing rectangle.
    let worstIntrusion = -Infinity;

    for (const j of JAWS) {

        const t = j.collider.translation();
        const q = j.collider.rotation();
        const inner = j.collider.halfExtents();
        const border = j.collider.shape.borderRadius || 0;
        const h = {
            x: inner.x + border,
            y: inner.y + border,
            z: inner.z + border
        };
        const yaw = 2 * Math.atan2(q.y, q.w);
        const ex = { x: Math.cos(yaw), z: -Math.sin(yaw) };
        const ez = { x: Math.sin(yaw), z: Math.cos(yaw) };

        for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {

                const x = t.x + ex.x * h.x * sx + ez.x * h.z * sz;
                const z = t.z + ex.z * h.x * sx + ez.z * h.z * sz;

                worstIntrusion = Math.max(
                    worstIntrusion,
                    Math.min(
                        HALF_WIDTH - Math.abs(x),
                        HALF_LENGTH - Math.abs(z)
                    )
                );

            }
        }

    }

    check(
        "B5. no jaw corner reaches inside the playing rectangle",
        worstIntrusion < EXACT,
        `worst ${worstIntrusion.toExponential(2)} u`
    );
}

// ============================================================
section("C/D/E. reflection off the jaw FACE");
// ============================================================
//
// The measurement CP16b exists for. A ball driven onto the face
// obliquely, at seven times the speed range, must leave in the
// same direction every time.
//
// MUTATION: delete the jaws and there is no face to hit; rotate
// them to 35 deg and the analytic comparison fails.

{
    const SPEEDS = [6, 12, 20, 30, 42];

    // Every jaw orientation, so both mirror senses and both
    // pocket types are exercised.
    // ---- WHY REFLECTION IS MEASURED ON SIDE JAWS ONLY ----
    //
    // A corner jaw face sits inside the corner pocket's capture
    // volume, so a ball driven at it is potted before it can
    // leave: measured, all four corner orientations register jaw
    // contact and then drop. That is correct - you cannot bounce
    // off a corner facing without going in - but it means no
    // outgoing vector exists to compare. The corner jaws are
    // covered separately below by contact-and-pot.
    const CASES = [
        ["side +x -z", 3, "-z"],
        ["side +x +z", 3, "+z"],
        ["side -x -z", 2, "-z"],
        ["side -x +z", 2, "+z"]
    ];

    const CORNER_CASES = [
        ["corner +x+z long", 5, "long"],
        ["corner +x+z short", 5, "short"],
        ["corner -x-z long", 0, "long"],
        ["corner -x-z short", 0, "short"],
        ["corner -x+z long", 4, "long"],
        ["corner +x-z short", 1, "short"]
    ];

    console.log(
        "\n    jaw                 " +
        SPEEDS.map((s) => String(s).padStart(8)).join("") +
        "   spread  vs analytic"
    );

    let worstSpread = 0;
    let worstAnalytic = 0;
    let covered = 0;

    // ---- THE INCOMING STATE MUST BE HELD CONSTANT ----
    //
    // This sweep fires at 6, 12, 20, 30 and 42 u/s down the SAME
    // 0.9u approach. While omega was assigned from v, every speed
    // therefore arrived at the facing in an identical state and
    // "speed-independent reflection" was a fair test of the
    // GEOMETRY.
    //
    // Under CP29 that is no longer true. The cloth now converts
    // slide into roll at a rate set by friction, so a slow ball
    // has far longer to roll over a fixed distance and arrives in
    // a completely different state. Measured rolling ratio
    // |w|R/|v| at the facing:
    //
    //     6 u/s  0.5523      30 u/s  0.0169
    //    12 u/s  0.1079      42 u/s  0.0083
    //    20 u/s  0.0373
    //
    // The 6 u/s ball arrives 66x more rolled than the 42 u/s ball,
    // its contact patch is moving differently, and cushion
    // friction answers accordingly - 3.42 deg of spread, almost
    // all of it that one endpoint. Attribution, by disabling one
    // mechanism at a time: full model 3.418, cloth spin removed
    // 1.013, cushion friction removed 2.120, BOTH removed 0.000.
    //
    // So the spread is real physics, not a geometry fault - and
    // this assertion was measuring the confound, not the facing.
    // Holding the incoming state fixed restores the experiment it
    // was written to run. The 3 deg limit is UNCHANGED.
    const clothWasEnabled = SCENE.rolling.enabled;

    SCENE.rolling.enabled = false;

    // ---- SIDE JAWS ARE MEASURED WITH CAPTURE SUSPENDED ----
    //
    // A regulation side facing, 76 degrees from the rail, runs
    // almost straight back from the nose, so nearly all of it lies
    // behind the jaw line: a ball touching the middle of it has its
    // centre 0.057 past that line, inside the side pocket's capture
    // volume - the corners' situation (see E below). With capture
    // on, the 20-42 u/s shots were potted before any outgoing
    // vector existed, and D1 found 0 of 4 orientations complete.
    //
    // This section measures the FACE - Rapier's reflection off the
    // collider - so pocket detection is switched off for the side
    // sweep and restored straight after. D2 then fires the same
    // shots WITH capture on and requires the pocket to take them.
    const detect = SCENE.pockets.detect;

    SCENE.pockets.detect = () => {};

    for (const [label, pocket, tag] of CASES) {

        const def = DEFS.find(
            (d) => d.pocket === pocket && d.tag === tag
        );

        const n = facingNormal(def);

        // Aim at the middle of the nose edge, 30 degrees off the
        // face normal so the ball strikes the FACE rather than
        // sliding along it.
        const mid = {
            x: def.anchor.x + def.noseDir.x * def.length / 2,
            z: def.anchor.z + def.noseDir.z * def.length / 2
        };

        // ---- THE INCIDENCE IS FRAME-RELATIVE, ON PURPOSE ----
        //
        // First written as "world angle of -n, plus 30 degrees",
        // which is not mirror-symmetric: adding a fixed world
        // rotation tilts one member of a mirrored pair toward its
        // face and the other away. Two jaws then reflected at 123
        // deg and their mirrors at 38, and four corner jaws were
        // never struck at all.
        //
        // Composed from the jaw's OWN axes instead - into the
        // face, plus a component along the nose edge - so every
        // orientation is hit at the same incidence.
        const INCIDENCE = Math.PI / 6;

        const dir = {
            x: -n.x * Math.cos(INCIDENCE) +
                def.noseDir.x * Math.sin(INCIDENCE),
            z: -n.z * Math.cos(INCIDENCE) +
                def.noseDir.z * Math.sin(INCIDENCE)
        };

        const turns = [];
        const errors = [];
        const cells = [];

        // Back off far enough to settle, but not so far that a
        // corner jaw's start lands outside the cushions.
        let back = 0.9;

        while (back > 0.25) {

            const s0 = {
                x: mid.x - dir.x * back,
                z: mid.z - dir.z * back
            };

            if (
                Math.abs(s0.x) < HALF_WIDTH - BALL_RADIUS &&
                Math.abs(s0.z) < HALF_LENGTH - BALL_RADIUS
            ) {
                break;
            }

            back -= 0.05;

        }

        for (const speed of SPEEDS) {

            const from = {
                x: mid.x - dir.x * back,
                z: mid.z - dir.z * back
            };

            const r = await jawShot(
                SCENE, from,
                { x: speed * dir.x, z: speed * dir.z }
            );

            if (!r.vIn || !r.vOut) {
                cells.push("    ----");
                continue;
            }

            const turn = deg(r.vOut) - deg(r.vIn);
            const analytic =
                deg(reflect(r.vIn, n)) - deg(r.vIn);

            turns.push(turn);
            errors.push(Math.abs(turn - analytic));
            cells.push(f(turn, 2).padStart(8));

        }

        if (turns.length < SPEEDS.length) {
            console.log(
                `    ${label.padEnd(18)} ${cells.join("")}` +
                "   (incomplete)"
            );
            continue;
        }

        covered += 1;

        const spread = Math.max(...turns) - Math.min(...turns);
        const err = Math.max(...errors);

        worstSpread = Math.max(worstSpread, spread);
        worstAnalytic = Math.max(worstAnalytic, err);

        console.log(
            `    ${label.padEnd(18)} ${cells.join("")}` +
            `   ${f(spread, 2).padStart(6)}  ${f(err, 2).padStart(6)}`
        );

        check(
            `C1.${label} - reflection is speed-independent ` +
            `across 6-42 u/s`,
            spread < FACE_SPREAD,
            `spread ${f(spread, 2)} deg, limit ${FACE_SPREAD}`
        );

    }

    SCENE.pockets.detect = detect;

    check(
        "D1. all four SIDE jaw orientations measured - both " +
        "mirror senses, both rails",
        covered === CASES.length,
        `${covered} of ${CASES.length}`
    );

    // D2: the same side-facing shots with capture back on.
    let sidePotted = 0;
    let sideShots = 0;
    const sideCells = [];

    for (const [label, pocket, tag] of CASES) {

        const def = DEFS.find(
            (d) => d.pocket === pocket && d.tag === tag
        );

        const n = facingNormal(def);

        const INCIDENCE = Math.PI / 6;

        const dir = {
            x: -n.x * Math.cos(INCIDENCE) +
                def.noseDir.x * Math.sin(INCIDENCE),
            z: -n.z * Math.cos(INCIDENCE) +
                def.noseDir.z * Math.sin(INCIDENCE)
        };

        const mid = {
            x: def.anchor.x + def.noseDir.x * def.length / 2,
            z: def.anchor.z + def.noseDir.z * def.length / 2
        };

        for (const speed of SPEEDS) {

            const r = await jawShot(
                SCENE,
                { x: mid.x - dir.x * 0.65, z: mid.z - dir.z * 0.65 },
                { x: speed * dir.x, z: speed * dir.z },
                { untilContactEnds: false }
            );

            sideShots += 1;

            if (r.captured) {
                sidePotted += 1;
            }

            sideCells.push(`${label} ${speed}:${r.captured ? "P" : "-"}`);

        }

    }

    check(
        "D2. and with capture on, a ball driven at the middle of a " +
        "side facing is potted - like a corner's, that facing is " +
        "inside the pocket",
        sidePotted === sideShots,
        `${sidePotted} of ${sideShots}; ` +
        sideCells.filter((c) => c.endsWith("-")).join(", ")
    );

    // Corner jaws: contacted, then potted.
    let cornerContacted = 0;
    let cornerPotted = 0;

    for (const [, pocket, tag] of CORNER_CASES) {

        const def = DEFS.find(
            (d) => d.pocket === pocket && d.tag === tag
        );

        const n = facingNormal(def);

        const INCIDENCE = Math.PI / 6;

        const dir = {
            x: -n.x * Math.cos(INCIDENCE) +
                def.noseDir.x * Math.sin(INCIDENCE),
            z: -n.z * Math.cos(INCIDENCE) +
                def.noseDir.z * Math.sin(INCIDENCE)
        };

        const mid = {
            x: def.anchor.x + def.noseDir.x * def.length / 2,
            z: def.anchor.z + def.noseDir.z * def.length / 2
        };

        const r = await jawShot(
            SCENE,
            { x: mid.x - dir.x * 0.65, z: mid.z - dir.z * 0.65 },
            { x: 12 * dir.x, z: 12 * dir.z }
        );

        if (r.touched) {
            cornerContacted += 1;
        }

        if (r.captured) {
            cornerPotted += 1;
        }

    }

    check(
        "E1. all six sampled CORNER jaw orientations lie in the " +
        "ball's path (contact pair registered)",
        cornerContacted === CORNER_CASES.length,
        `${cornerContacted} of ${CORNER_CASES.length}`
    );

    check(
        "E2. and a ball driven at a corner facing is potted, not " +
        "reflected - the facing is inside the capture volume",
        cornerPotted === CORNER_CASES.length,
        `${cornerPotted} of ${CORNER_CASES.length}`
    );

    SCENE.rolling.enabled = clothWasEnabled;

    check(
        "C2. worst face-reflection spread is far below the " +
        "square edge's 41.38 deg",
        worstSpread < FACE_SPREAD,
        `${f(worstSpread, 2)} deg`
    );

    check(
        "C3. and every reflection matches v - 2(v.n)n within " +
        "the restitution offset",
        worstAnalytic < ANALYTIC,
        `worst ${f(worstAnalytic, 2)} deg, limit ${ANALYTIC}`
    );
}

// ============================================================
section("F. grazing the jaw tip - measured, and honestly bounded");
// ============================================================
//
// A ball running in EXACT contact with the rail never reaches the
// face; the facing recedes from it and only the tip edge is in
// range.
//
// ---- CP23-R: WHAT THE GRAZE ACTUALLY WAS ----
//
// The true ball-surface-to-jaw separation along this path was
// computed directly from the collider transforms, without asking
// Rapier anything:
//
//     gap 0.000   +0.004142   ( = r(sqrt2 - 1) )
//     gap 0.002   +0.006142
//     gap 0.005   +0.009142
//     gap 0.007   +0.011142
//     gap 0.010   +0.014142
//     gap 0.020   +0.024142
//
// Separation is 0.004142 + gap. It INCREASES as the ball moves
// off the rail, because the facing recedes faster than the ball
// approaches. So no ball on any of these paths ever touches the
// jaw - not at one speed, not at any.
//
// Every impulse this section used to measure was therefore a
// SPECULATIVE contact: Rapier generating and solving a contact
// inside its prediction band for a collision that geometry says
// never happens. With lengthUnit at its default 1, that band was
// 0.02 - wider than the separation at every gap up to 0.020,
// which is exactly the set of gaps that showed a graze.
//
// Setting lengthUnit to the ball diameter puts the band at
// 0.00432, below the separation at every gap, and the graze
// disappears. F1 and F4 below therefore no longer bound the
// SHAPE of that deflection - they assert it does not occur. That
// is a stronger claim than the ones they replace, not a weaker
// one: the old bounds certified the smoothness of an artifact.
//
// The old assertions, for the record:
//   F1  spread at gap 0.005 < 20 deg   (square edge: 41.38)
//   F4  largest adjacent step < 3 deg over >= 20 comparisons
//
// ---- 2026-12-07: THE NUMBERS ABOVE ARE THE 45 DEGREE JAW'S ----
//
// The table above is the 45 degree side jaw with the 0.216 ball.
// Since then the ball grew (band now 0.02 x 0.27324 = 0.00546)
// and the side jaw is cut at 76 degrees, which brings its rounded
// tip within 0.00212 + gap of a rail-hugger - inside the band at
// gap 0. Geometry still says the ball never touches the jaw, but
// the band alone no longer keeps the solver off it: measured
// without the filter, 0.59 / 0.64 / 0.76 impulse at 20 / 30 / 42
// u/s. CushionCornerFilter is what holds F1-F4 at zero now: a
// ball beside a jaw's corner, on a line that misses it, is not
// solved against it.
//
// This section also now runs on its own scene. It previously
// shared SCENE with sections C/D/E, whose leftover ball positions
// could put an object ball in the rail path - the same harness
// fault found in CP16b and CP18.

{
    const SPEEDS = [6, 12, 20, 30, 42];

    const SCENE = await makeScene();

    // ---- REPARKED BEFORE EVERY SHOT, NOT ONCE ----
    //
    // Parking at the start of the section is not enough. Several
    // of the shots below end with the cue ricocheting or being
    // pocketed, which scatters the parked balls back into the
    // rail path for the shots that follow. Measured: with a
    // single park, the sweep reported a 1.99 impulse at 20 u/s
    // that an isolated scene does not reproduce at any gap.
    // Same fault CP18 hit, same fix.
    const repark = () => {
        let i = 0;
        for (const ball of SCENE.rack.objectBalls) {
            // A ball pocketed by an earlier shot has no body.
            // That it can happen at all is the contamination.
            if (ball.body) {
                ball.setPosition(
                    -0.9 + (i % 7) * 0.3,
                    -4.30 + (i < 7 ? 0 : 0.25)
                );
                ball.stop();
            }
            i += 1;
        }
    };

    console.log(
        "\n    gap off rail  " +
        SPEEDS.map((s) => String(s).padStart(8)).join("") +
        "   spread"
    );

    const spreads = {};

    for (const gap of [0, 0.005, 0.010, 0.020]) {

        const turns = [];
        const cells = [];
        let worstImpulse = 0;

        for (const speed of SPEEDS) {

            repark();

            const r = await jawShot(
                SCENE,
                { x: HALF_WIDTH - BALL_RADIUS - gap, z: -1.2 },
                { x: 0, z: speed },
                { stopAt: PAST_SIDE_POCKET_Z }
            );

            worstImpulse = Math.max(worstImpulse, r.maxImpulse);

            if (!r.vIn || !r.vOut) {
                cells.push("    ----");
                continue;
            }

            const turn = deg(r.vOut) - deg(r.vIn);
            turns.push(turn);
            cells.push(f(turn, 2).padStart(8));

        }

        const spread = turns.length > 1
            ? Math.max(...turns) - Math.min(...turns)
            : NaN;

        spreads[gap] = {
            spread,
            count: turns.length,
            worstImpulse
        };

        console.log(
            `    ${f(gap, 3).padStart(9)}     ${cells.join("")}` +
            `   ${Number.isFinite(spread) ? f(spread, 2) : "-"}`
        );

    }

    // Geometry says the separation at gap 0.005 is +0.009142, so
    // the correct number of impulses is zero - not a small spread.
    check(
        "F1. a ball 5mm off the rail develops NO jaw impulse at " +
        "any speed - geometry says it never touches",
        spreads[0.005].worstImpulse === 0 &&
        spreads[0.005].count === 0,
        `worst impulse ${f(spreads[0.005].worstImpulse, 6)}, ` +
        `${spreads[0.005].count} deflections`
    );

    // The rail-hugger itself: separation +0.004142, the tightest
    // of any path here and the one the prediction band came
    // closest to. Also zero.
    check(
        "F1b. and neither does a ball in exact contact with the " +
        "rail",
        spreads[0].worstImpulse === 0 && spreads[0].count === 0,
        `worst impulse ${f(spreads[0].worstImpulse, 6)}, ` +
        `${spreads[0].count} deflections`
    );

    // ---- WAS: "at 10mm off the rail, steadier still" ----
    //
    // That measured a spread at gap 0.010, which the sharp edge
    // still contacted (spread 9.01). The fillet removes material
    // at the corner, so the contact band narrows and 0.010 now
    // clears entirely - there is no spread left to measure. The
    // assertion is replaced by the fact that produced it, not
    // dropped.
    check(
        "F2. the fillet narrows the contact band - 10mm off the " +
        "rail now clears the jaw entirely",
        spreads[0.01].count === 0,
        `${spreads[0.01].count} contacts at gap 0.010`
    );

    check(
        "F3. a ball 20mm off the rail clears the jaw entirely",
        spreads[0.02].count === 0,
        `${spreads[0.02].count} jaw contacts`
    );

    // ---- F4: THE CP18 RESULT ----
    //
    // The sharp edge's failure was a DISCONTINUITY - the contact
    // switching between two features of the box, so the outgoing
    // angle jumped between neighbouring approach offsets. At the
    // PRODUCTION timestep, sweeping gap 0 to 0.007 in 0.0005
    // steps, the sharp edge stepped:
    //
    //     speed  6   30.67 deg   (53.0 -> 22.3, and 22.2 -> 43.7)
    //     speed 12    1.20
    //     speed 20    0.24
    //     speed 30    0.21
    //     speed 42   26.03 deg   ( 4.7 -> 30.8)
    //
    // A fillet is tangent-continuous, so there is no feature to
    // switch to and the normal rotates at a rate the radius
    // bounds.
    //
    // Only genuinely ADJACENT contacting samples are compared. The
    // band edge - where contact stops happening at all - is a
    // separate phenomenon, reported below rather than asserted,
    // and comparing across it would measure that instead of
    // continuity.
    {
        let worstStep = 0;
        let worstSpeed = null;
        let compared = 0;
        let sweepImpulse = 0;
        let sweepImpulseAt = null;

        // ---- 6 TO 30, AND WHY NOT 42 ----
        //
        // The fillet conditions the graze over 6-30 u/s. It does
        // NOT at 42, where the contact still lasts a single 1/480
        // substep and the band is too sparse to be continuous -
        // measured largest step 46.29 deg there, against 0.83 over
        // 6-30. That is the CP18 experiment's negative result and
        // it is reported below rather than absorbed by a looser
        // bound, which would only hide it.
        for (const speed of [6, 12, 20, 30]) {

            let previous = null;

            for (let k = 0; k <= 14; k += 1) {

                repark();

                const r = await jawShot(
                    SCENE,
                    {
                        x: HALF_WIDTH - BALL_RADIUS - k * 0.0005,
                        z: -1.2
                    },
                    { x: 0, z: speed },
                    { stopAt: PAST_SIDE_POCKET_Z }
                );

                if (r.maxImpulse > sweepImpulse) {
                    sweepImpulse = r.maxImpulse;
                    sweepImpulseAt =
                        `${speed} u/s, gap ${f(k * 0.0005, 4)}`;
                }

                if (!r.vIn || !r.vOut) {
                    previous = null;
                    continue;
                }

                const turn = deg(r.vOut) - deg(r.vIn);

                if (previous !== null) {

                    compared += 1;

                    const step = Math.abs(
                        angleDelta(turn, previous)
                    );

                    if (step > worstStep) {
                        worstStep = step;
                        worstSpeed = speed;
                    }

                }

                previous = turn;

            }

        }

        console.log(
            `\n    sweep gap 0 -> 0.007 at 6/12/20/30 u/s: ` +
            `largest jaw impulse ${f(sweepImpulse, 6)}` +
            (sweepImpulseAt ? ` at ${sweepImpulseAt}` : "") +
            `\n    (${compared} deflections to compare; largest ` +
            `adjacent step ${f(worstStep, 2)} deg` +
            (worstSpeed ? ` at ${worstSpeed} u/s` : "") + ")"
        );

        // ---- WAS: "the outgoing angle is a SMOOTH function of
        // approach offset - no discontinuity", compared >= 20 and
        // worstStep < 3 ----
        //
        // That bounded how smoothly a deflection varied across the
        // sweep. The separation table above says the deflection
        // should not exist: every offset in this sweep clears the
        // jaw by 0.004142 or more. So the assertion is replaced by
        // the stronger fact - no impulse anywhere in the sweep -
        // rather than dropped or loosened.
        //
        // Its `compared >= 20` guard is what caught this: with the
        // false contacts gone the sweep had 1 sample left, and the
        // guard correctly refused to certify smoothness from it.
        check(
            "F4. across the whole gap 0 -> 0.007 sweep at 6-30 " +
            "u/s, no approach develops any jaw impulse",
            sweepImpulse === 0,
            `largest impulse ${f(sweepImpulse, 6)}` +
            (sweepImpulseAt ? ` at ${sweepImpulseAt}` : "")
        );

    }

    console.log(
        "\n    SUPERSEDED BY CP23-R: two known issues were recorded\n" +
        "    here - that the fillet did not condition the graze at\n" +
        "    42 u/s (largest adjacent step 46.29 deg), and that at\n" +
        "    gap 0.000-0.002 the graze was speed-dependent (spread\n" +
        "    ~51 deg). Both described the behaviour of a contact\n" +
        "    that geometry says never occurs. Neither was a shape\n" +
        "    problem or a temporal resolution limit; both were the\n" +
        "    prediction band reaching past the jaw. With the band\n" +
        "    at 0.00432 there is no graze at any speed or gap, so\n" +
        "    there is nothing left for the fillet to condition."
    );
}

// ============================================================
section("G/H/I/J. pots, rail-huggers, high speed, no escape");
// ============================================================

{
    // ---- A FRESH SCENE, DELIBERATELY ----
    //
    // These sections used the shared SCENE, which by this point
    // has absorbed every shot from C, D, E and F. Measured at the
    // start of G: five object balls already pocketed and ten
    // alive, several knocked well off their parked positions.
    // The 4 u/s corner pot then stopped at (1.632, 4.443) with
    // speed 0.0195 - blocked by a stray object ball, not by a jaw,
    // and reported as "the jaws blocked a pot".
    //
    // It passed before CP18 only because the sharp jaw happened to
    // scatter the earlier shots differently. That is contamination,
    // not physics, so the pot/rail-hugger/escape sections get
    // clean cloth.
    const POTS = await makeScene();

    // G: a genuine pot must still drop, at every pocket.
    const targets = [
        ["side +x", { x: 0.8, z: 0 }, { x: 1, z: 0 }],
        ["side -x", { x: -0.8, z: 0 }, { x: -1, z: 0 }],
        ["corner +x+z", { x: 1.2, z: 3.6 }, { x: 1, z: 1 }],
        ["corner +x-z", { x: 1.2, z: -3.6 }, { x: 1, z: -1 }],
        ["corner -x+z", { x: -1.2, z: 3.6 }, { x: -1, z: 1 }],
        ["corner -x-z", { x: -1.2, z: -3.6 }, { x: -1, z: -1 }]
    ];

    let missed = 0;
    let escapes = 0;

    for (const [, from, dir] of targets) {
        for (const speed of [4, 12, 28, 42]) {

            const m = Math.hypot(dir.x, dir.z);

            const r = await jawShot(
                POTS, from,
                { x: speed * dir.x / m, z: speed * dir.z / m },
                { frames: 600, untilContactEnds: false }
            );

            if (!r.captured) {
                missed += 1;
            }

            if (r.escaped) {
                escapes += 1;
            }

        }
    }

    check(
        "G1/I1. all six pockets still capture a centred shot at " +
        "4, 12, 28 and 42 u/s - the jaws do not block a pot",
        missed === 0,
        `${missed} of ${targets.length * 4} missed`
    );

    check(
        "I2. and none of those escaped",
        escapes === 0,
        `${escapes}`
    );

    // H: a rail-hugger must still not be falsely pocketed.
    let falseCaptures = 0;

    for (const gap of [0, 0.02, 0.05, 0.09]) {
        for (const speed of [6, 12, 20, 30, 42]) {

            const cue = resetCue(POTS);

            cue.setPosition(
                HALF_WIDTH - BALL_RADIUS - gap, -1.2
            );
            cue.stop();
            cue.setVelocity(0, speed);

            let captured = false;

            for (let frame = 0; frame < 400; frame += 1) {

                await hush(async () => POTS.step(1 / 60));

                if (POTS.pockets.cueBallScratched) {
                    captured = true;
                    break;
                }

                if (!cue.body) {
                    break;
                }

                const p = cue.getPosition();

                if (Math.abs(p.x) > 100 ||
                    p.z > PAST_SIDE_POCKET_Z) {
                    break;
                }

            }

            if (captured) {
                falseCaptures += 1;
            }

        }
    }

    check(
        "H1. no rail-hugger is falsely pocketed by a side pocket " +
        "(4 gaps x 5 speeds) - CP14 preserved",
        falseCaptures === 0,
        `${falseCaptures} false captures`
    );

    // J: nothing may leave the table.
    let escaped = 0;
    let potted = 0;

    const SHOTS = 120;

    for (let k = 0; k < SHOTS; k += 1) {

        const angle = (k / SHOTS) * Math.PI * 2 + 0.013;

        const r = await jawShot(
            POTS,
            { x: (k % 7 - 3) * 0.3, z: (k % 11 - 5) * 0.4 },
            { x: 30 * Math.cos(angle), z: 30 * Math.sin(angle) },
            { frames: 300 }
        );

        if (r.escaped) {
            escaped += 1;
        }

        if (r.captured) {
            potted += 1;
        }

    }

    console.log(
        `\n    ${SHOTS} swept shots: ${potted} pocketed, ` +
        `${escaped} escaped`
    );

    check(
        `J1. no ball escapes across ${SHOTS} randomised 30 u/s ` +
        "shots",
        escaped === 0,
        `${escaped} escaped`
    );

    check(
        "J2. and the sweep genuinely exercised the pockets",
        potted > SHOTS * 0.2,
        `${potted} pocketed`
    );
}

// ============================================================
section("K. the rail-hugger, against independent geometry");
// ============================================================
//
// The case CP23 exists for, stated as its own assertion rather
// than inferred from an angle.
//
// A ball rolling in exact contact with the long rail past a side
// pocket must not be deflected. Rapier is not asked whether the
// jaw is in the way - the separation is computed directly from
// the collider transforms, and the engine's answer is checked
// against it.
//
// Two independent failure modes are separated:
//   - a contact PAIR inside the prediction band is fine, and is
//     expected here: the band is 0.00546 and the separation 0.00212
//     (it was 0.00432 and 0.004142 before the ball grew and the
//     side jaw was squared up), so the pair legitimately exists.
//     CushionCornerFilter vetoes impulses only, never the pair,
//     which is why K2 still sees it;
//   - a nonzero SOLVER IMPULSE is not, because it accelerates a
//     ball that nothing is touching.
//
// Jaw identity is checked too. An unbounded rail shot runs on to
// the far CORNER jaw and deflects there legitimately, which is
// what made earlier versions of this measurement unreliable, so
// the run stops once the ball is past the side pocket.

{
    const RAIL = await makeScene();

    {
        let i = 0;
        for (const ball of RAIL.rack.objectBalls) {
            ball.setPosition(
                -0.9 + (i % 7) * 0.3,
                -4.30 + (i < 7 ? 0 : 0.25)
            );
            ball.stop();
            i += 1;
        }
    }

    const world = RAIL.physicsWorld.world;
    const pockets = pocketPositions();

    // Label every jaw by the pocket it belongs to, so a corner
    // hit can never be reported as a side-pocket hit.
    const jawInfo = new Map();

    for (const jaw of RAIL.physicsWorld.colliders.jaws) {

        const t = jaw.collider.translation();

        let best = 0;
        let bestDist = Infinity;

        pockets.forEach((p, idx) => {
            const d = Math.hypot(p.x - t.x, p.z - t.z);
            if (d < bestDist) {
                bestDist = d;
                best = idx;
            }
        });

        jawInfo.set(jaw.collider.handle, {
            pocket: best,
            corner: isCornerPocket(pockets[best])
        });

    }

    // The side pocket this shot passes: x = +HALF_WIDTH, z = 0.
    const SIDE = pockets.findIndex(
        (p) => !isCornerPocket(p) && p.x > 0
    );

    const SPEEDS = [6, 12, 20, 30, 42];

    const rows = [];

    for (const speed of SPEEDS) {

        const cue = resetCue(RAIL);

        cue.setPosition(HALF_WIDTH - BALL_RADIUS, -1.2);
        cue.stop();
        cue.setVelocity(0, speed);

        const origStep = world.step.bind(world);

        let maxImpulse = 0;
        const touched = new Set();
        const impulsive = new Set();

        world.step = (...args) => {

            const result = origStep(...args);

            if (cue.body && Math.abs(cue.getPosition().x) < 100) {

                world.contactPairsWith(cue.collider, (other) => {

                    if (!jawInfo.has(other.handle)) {
                        return;
                    }

                    touched.add(other.handle);

                    world.contactPair(cue.collider, other, (m) => {
                        for (
                            let k = 0; k < m.numContacts(); k += 1
                        ) {
                            const ci = m.contactImpulse(k);
                            if (ci > 1e-9) {
                                impulsive.add(other.handle);
                            }
                            maxImpulse = Math.max(maxImpulse, ci);
                        }
                    });

                });

            }

            return result;

        };

        for (let frame = 0; frame < 400; frame += 1) {

            await hush(async () => RAIL.step(1 / 60));

            if (!cue.body) {
                break;
            }

            // Stop once past the side pocket, BEFORE the far
            // corner jaw comes into range.
            if (cue.getPosition().z > PAST_SIDE_POCKET_Z) {
                break;
            }

        }

        world.step = origStep;

        const pocketsTouched = [...touched].map(
            (h) => jawInfo.get(h)
        );

        rows.push({
            speed,
            maxImpulse,
            pairs: touched.size,
            impulsive: impulsive.size,
            allSide: pocketsTouched.every(
                (i) => !i.corner && i.pocket === SIDE
            )
        });

    }

    console.log(
        "\n    speed   contact pairs   impulse-bearing   " +
        "max impulse"
    );

    for (const r of rows) {
        console.log(
            `    ${String(r.speed).padStart(3)}     ` +
            `${String(r.pairs).padStart(9)}   ` +
            `${String(r.impulsive).padStart(15)}   ` +
            `${f(r.maxImpulse, 6).padStart(11)}`
        );
    }

    const worst = Math.max(...rows.map((r) => r.maxImpulse));

    check(
        "K1. a rail-hugger develops ZERO jaw impulse at 6, 12, " +
        "20, 30 and 42 u/s",
        rows.every((r) => r.maxImpulse === 0),
        `largest impulse ${f(worst, 6)} at ` +
        `${rows.find((r) => r.maxImpulse === worst)?.speed} u/s`
    );

    // Guards against the measurement passing because the ball
    // never went near the jaw at all.
    check(
        "K2. and the measurement is real - the jaw pair IS " +
        "reported at every speed",
        rows.every((r) => r.pairs > 0),
        rows.map((r) => `${r.speed}:${r.pairs}`).join(" ")
    );

    check(
        "K3. and every jaw involved belongs to the SIDE pocket, " +
        "not a corner",
        rows.every((r) => r.allSide),
        rows.filter((r) => !r.allSide)
            .map((r) => `${r.speed} u/s`).join(" ")
    );
}

// ============================================================
section("CP13 / CP14 / CP15 preserved");
// ============================================================

{
    const gameplay = await makeScene();

    const origDetect =
        gameplay.pockets.detect.bind(gameplay.pockets);

    const origRolling =
        gameplay.rolling.update.bind(gameplay.rolling);

    let detections = 0;
    const rollingDeltas = [];

    gameplay.pockets.detect = () => {
        detections += 1;
        return origDetect();
    };

    gameplay.rolling.update = (dt) => {
        rollingDeltas.push(dt);
        return origRolling(dt);
    };

    await hush(async () => gameplay.step(8 * FIXED_TIMESTEP));

    check(
        "CP13. pocket detection still runs once per physics " +
        "substep",
        detections === 8,
        `${detections} for 8 substeps`
    );

    check(
        "CP15. the rolling model still runs once per substep at " +
        "FIXED_TIMESTEP",
        rollingDeltas.length === 8 &&
        rollingDeltas.every((d) => d === FIXED_TIMESTEP),
        `${rollingDeltas.length} updates`
    );

    check(
        "CP14. the six pocket sensors are untouched - still " +
        "sensors, still recessed",
        gameplay.physicsWorld.colliders.pockets.length === 6 &&
        gameplay.physicsWorld.colliders.pockets.every(
            (p) => p.collider.isSensor() === true
        )
    );

    gameplay.pockets.detect = origDetect;
    gameplay.rolling.update = origRolling;

    gameplay.dispose();
}

SCENE.dispose();

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
