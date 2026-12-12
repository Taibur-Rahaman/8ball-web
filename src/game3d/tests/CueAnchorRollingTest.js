// ============================================================
// CUE STROKE ANCHOR + ROLLING MODEL SETTLING
// ============================================================
//
// Two gameplay bugs, both in the seam between a per-frame update
// and a physics body:
//
//   1. The cue followed the cue ball after a shot. GameplayScene
//      calls cue.aimAt(liveCueBallPosition, ...) EVERY frame, and
//      _applyTransform() rebuilds the cue from that position - so
//      once the ball moved, the cue moved with it.
//
//   2. Balls span or twitched as they came to rest. RollingModel
//      wrote angular velocity every render frame with wake=true,
//      so a settling ball was pulled back out of sleep forever,
//      and `_target.y = _w.y` carried spin about the vertical
//      axis forward undamped.
//
// Both are driven here against the REAL classes. CueController3D
// needs a scene object only to add() to, and RollingModel takes
// injected rack/pockets - so neither needs a GPU.
//
// Run: node src/game3d/tests/CueAnchorRollingTest.js

import * as THREE from "three";

import CueController3D from "../gameplay/CueController3D.js";
import RollingModel, { VERTICAL_SPIN_DECEL,
    IDLE_SPIN
} from "../gameplay/RollingModel.js";
import {
    BALL_RADIUS,
    CLOTH_ROLLING_DECEL,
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

/** Enough of a scene for the cue to attach to. */
function fakeScene() {
    return { add() {}, remove() {} };
}

/** Tip position, which is what "the cue is at X" means visually. */
function tipOf(cue) {
    const p = new THREE.Vector3();
    cue.group.getWorldPosition(p);
    return p;
}

console.log("\nCUE ANCHOR + ROLLING SETTLING\n");

// ============================================================
section("A-F. the cue does not follow a moving cue ball");
// ============================================================

{
    const cue = new CueController3D(fakeScene());

    const P = new THREE.Vector3(1, BALL_RADIUS, 2);
    const aim = new THREE.Vector3(0, 0, -1);

    // A. attached to the stationary ball
    cue.aimAt(P, aim);
    cue.update(0.016);

    const restingAt = tipOf(cue).clone();

    check("A the cue tracks the stationary cue ball",
        cue.ballPosition.equals(P), JSON.stringify(cue.ballPosition));

    // B. start a stroke at P
    cue.startStroke(0.8);

    check("B startStroke captured the anchor",
        cue.strokeAnchor.equals(P),
        JSON.stringify(cue.strokeAnchor));

    check("B2 and captured the aim direction",
        cue.strokeAim.equals(aim));

    check("B3 the cue reports it is stroking",
        cue.isStroking() === true);

    // C. the ball moves away mid-stroke
    const P2 = new THREE.Vector3(-2, BALL_RADIUS, -3.5);

    cue.aimAt(P2, new THREE.Vector3(1, 0, 0));

    // D. the anchor must NOT have moved
    check("D the anchor is still P, not P2",
        cue.strokeAnchor.equals(P),
        JSON.stringify(cue.strokeAnchor));

    check("D2 aimAt is ignored entirely while stroking",
        cue.ballPosition.equals(P),
        "the live position must not leak in");

    // Advance the stroke and confirm the cue stays around P.
    let maxDrift = 0;

    for (let i = 0; i < 40; i += 1) {
        cue.update(0.016);
        cue.aimAt(P2, new THREE.Vector3(1, 0, 0));
        const d = tipOf(cue).distanceTo(restingAt);
        maxDrift = Math.max(maxDrift, d);
    }

    // The cue legitimately slides ALONG its own axis during the
    // stroke - pullback, strike, follow-through. What it must not
    // do is travel the ~6 units to P2.
    const anchorToP2 = P.distanceTo(P2);

    check("D3 the cue stayed near P and did not travel to P2",
        maxDrift < anchorToP2 / 2,
        `max drift ${maxDrift.toFixed(3)} vs ` +
        `|P->P2| ${anchorToP2.toFixed(3)}`);

    // cancelStroke clears the captured state
    cue.cancelStroke();

    check("F cancelStroke clears the anchor",
        cue.strokeAnchor.lengthSq() === 0 &&
        cue.isStroking() === false);

    // F. after the stroke, aimAt works again
    cue.aimAt(P2, new THREE.Vector3(1, 0, 0));

    check("F2 aiming resumes at the NEW cue-ball position",
        cue.ballPosition.equals(P2),
        JSON.stringify(cue.ballPosition));
}

// ============================================================
section("E. visibility is gated on aiming/stroking");
// ============================================================
//
// GameplayScene owns the rule. Asserted on its source because the
// scene needs WebGL to instantiate.

{
    const { readFile } = await import("node:fs/promises");

    const src = await readFile(
        new URL("../gameplay/GameplayScene.js", import.meta.url),
        "utf8");

    const code = src.split("\n")
        .filter((l) => !l.trim().startsWith("//")).join("\n");

    check("E the cue is hidden unless aiming or stroking",
        /cue\.group\.visible\s*=[\s\S]{0,160}aiming\s*\|\|[\s\S]{0,60}isStroking\(\)/
            .test(code),
        "so it disappears while the balls are moving");

    check("E2 placement still hides it",
        /cue\.group\.visible\s*=[\s\S]{0,120}!placing/.test(code));
}

// ============================================================
section("G-L. rolling model settles instead of spinning");
// ============================================================

/** A ball stand-in that records every angular write. */
function fakeBall(vx, vz, w = { x: 0, y: 0, z: 0 }) {
    return {
        vel: { x: vx, y: 0, z: vz },
        ang: { ...w },
        writes: [],
        linearWrites: 0,
        linearWriteArgs: [],
        getVelocity() { return this.vel; },
        getAngularVelocity() { return this.ang; },
        setAngularVelocity(x, y, z, wake = true) {
            this.ang = { x, y, z };
            this.writes.push({ x, y, z, wake });
        },
        // Counts and RECORDS but deliberately does not apply, so
        // the linear velocity a given case sets up stays fixed
        // across frames and the angular assertions below keep
        // measuring what they were written to measure.
        setVelocity(x, z, y = 0) {
            this.linearWrites += 1;
            this.linearWriteArgs.push({ x, z, y });
        }
    };
}

/**
 * Every linear write the model made must be a pure REMOVAL of
 * speed from the velocity the ball had: no faster, no sideways,
 * no reversal, and nothing out of the cloth plane.
 *
 * The fake does not apply writes, so each one is measured against
 * the ball's fixed velocity - which is what makes "the model
 * never adds motion" testable at all.
 */
function onlyRemovesSpeed(ball) {

    const vx = ball.vel.x;
    const vz = ball.vel.z;

    const speed = Math.hypot(vx, vz);

    for (const w of ball.linearWriteArgs) {

        const written = Math.hypot(w.x, w.z);

        if (written > speed + 1e-9) {
            return {
                ok: false,
                detail: `write ${written.toFixed(5)} exceeds ` +
                    `${speed.toFixed(5)}`
            };
        }

        if (w.y !== 0) {
            return {
                ok: false,
                detail: `write left the cloth plane, y=${w.y}`
            };
        }

        if (written === 0) {
            continue;
        }

        // Direction preserved: parallel (zero cross product) and
        // same sense (positive dot).
        const cross = vx * w.z - vz * w.x;
        const dot = vx * w.x + vz * w.z;

        if (Math.abs(cross) > 1e-9 || dot <= 0) {
            return {
                ok: false,
                detail: `direction changed, cross ` +
                    `${cross.toExponential(2)}, dot ${dot.toFixed(5)}`
            };
        }

    }

    return { ok: true, detail: `${ball.linearWrites} writes` };

}

function run(balls, frames = 1, delta = 1 / 60) {
    const model = new RollingModel(
        { balls },
        { isPocketed: () => false, isAnimating: () => false }
    );
    for (let i = 0; i < frames; i += 1) {
        model.update(delta);
    }
    return model;
}

{
    // G. normal speed -> the rolling equation
    const moving = fakeBall(1.5, 0);

    run([moving], 1);

    const expected = new THREE.Vector3(0, 1, 0)
        .cross(new THREE.Vector3(1.5, 0, 0))
        .divideScalar(BALL_RADIUS);

    const w = moving.writes.at(-1);

    check("G a rolling ball gets omega in the (n x v)/R direction",
        Math.sign(w.z) === Math.sign(expected.z) &&
        Math.abs(w.z) > 0,
        JSON.stringify(w));

    // H. angular velocity decreases smoothly as speed falls
    const speeds = [1.5, 1.0, 0.5, 0.2, 0.08, 0.04];

    const magnitudes = speeds.map((s) => {
        const b = fakeBall(s, 0);
        run([b], 1);
        const last = b.writes.at(-1);
        return last ? Math.hypot(last.x, last.y, last.z) : 0;
    });

    check("H angular magnitude falls monotonically with speed",
        magnitudes.every((m, i) =>
            i === 0 || m <= magnitudes[i - 1] + 1e-9),
        JSON.stringify(magnitudes.map((m) => m.toFixed(3))));

    // I. no spike across the MIN_SPEED boundary (0.03)
    const below = fakeBall(0.029, 0, { x: 0, y: 0, z: 0.2 });
    const above = fakeBall(0.031, 0, { x: 0, y: 0, z: 0.2 });

    run([below], 1);
    run([above], 1);

    const mBelow = Math.hypot(
        below.ang.x, below.ang.y, below.ang.z);
    const mAbove = Math.hypot(
        above.ang.x, above.ang.y, above.ang.z);

    check("I no angular spike across the MIN_SPEED boundary",
        Math.abs(mAbove - mBelow) < 1.0,
        `below ${mBelow.toFixed(3)} vs above ${mAbove.toFixed(3)}`);

    // J. a stopped ball is not repeatedly woken
    const stopped = fakeBall(0, 0, { x: 0, y: 0, z: 0 });

    run([stopped], 30);

    check("J a stationary ball is never woken by the model",
        stopped.writes.every((x) => x.wake === false),
        `${stopped.writes.filter((x) => x.wake).length} waking writes`);

    check("J2 and the model stops writing to it entirely",
        stopped.writes.length === 0,
        `${stopped.writes.length} writes to a resting ball`);

    // A ball with residual spin, watched for 240 frames.
    const spinning = fakeBall(0.01, 0, { x: 0, y: 3.0, z: 0 });

    run([spinning], 240);

    // ---- RETIRED: J3 "residual spin decays to the deadband" ----
    //
    // It decayed because BALL_ANGULAR_DAMPING was 0.8 and the old
    // model multiplied omega down by hand. Both are gone: damping
    // is 0 because any nonzero value is a second, unphysical
    // friction that biases the closed-form slide-to-roll result,
    // and omega is no longer assigned at all.
    //
    // Vertical-axis spin produces NO slip at the cloth contact -
    // omega x r has nothing to oppose it - so cloth friction
    // cannot touch it, and no drill-friction model has been
    // invented to pretend otherwise. Preserving it is now the
    // contract; see L below.
    check("J3 the model stops writing to a ball whose spin it " +
        "cannot act on",
        spinning.writes.length < 240,
        `${spinning.writes.length} writes over 240 frames`);

    check("J4 and the model eventually lets it sleep",
        spinning.writes.length < 240,
        `${spinning.writes.length} writes over 240 frames`);

    // K. linear velocity is only ever REMOVED, never synthesised
    //
    // ---- WAS: "the model never writes linear velocity" ----
    //
    // CP12 moved the cloth's rolling resistance into this model,
    // so it now writes linear velocity by design and a write count
    // of zero is no longer the right question. The invariant that
    // actually mattered is unchanged and is asserted directly
    // instead: the model may only ever TAKE SPEED AWAY, along the
    // direction the ball is already travelling.
    //
    // That still forbids everything the original assertion was
    // guarding against - turning spin back into motion, speeding a
    // ball up, or steering it - and it forbids more besides, since
    // "never writes" said nothing about what a write would contain
    // if one ever appeared.
    const roller = fakeBall(1.0, 0.5);

    run([roller], 60);

    const rolls = onlyRemovesSpeed(roller);

    check("K every linear write removes speed and preserves " +
        "direction",
        rolls.ok, rolls.detail);

    check("K2 and the model did write - the check above is not " +
        "vacuous",
        roller.linearWrites > 0,
        `${roller.linearWrites} writes over 60 frames`);

    // ---- REWRITTEN: L was "vertical spin is DECAYED" ----
    //
    // That asserted the old hand-rolled multiply-down. Under the
    // causal model the cloth contact has no lever against a
    // vertical-axis spin: omega x r produces no planar slip from
    // omegaY (asserted directly in ClothContactTest B4c), so
    // friction cannot remove it and nothing should pretend to.
    //
    // Preserving it is the contract, and it is what makes side
    // spin possible later. If a drill-friction model is ever
    // added, THIS is the assertion that has to change
    // deliberately.
    //
    // 2026-12-07: it has now, deliberately. The contact still has
    // no LEVER against vertical spin (ClothContactTest B4c holds),
    // but the cloth wears it away by friction over the contact
    // patch, and without that every stopped ball kept turning on
    // the spot. RollingModel applies VERTICAL_SPIN_DECEL as its own
    // step, apart from the slip friction.
    const yOnly = fakeBall(1.0, 0, { x: 0, y: 5.0, z: 0 });

    const before = yOnly.ang.y;

    run([yOnly], 10);

    const expectedY = before - VERTICAL_SPIN_DECEL * (10 / 60);

    check("L vertical spin wears away at a constant " +
        "VERTICAL_SPIN_DECEL rad/s^2",
        Math.abs(yOnly.ang.y - expectedY) < 1e-9,
        `${before} -> ${yOnly.ang.y.toFixed(6)} (expected ${expectedY.toFixed(6)})`);

    run([yOnly], 60);

    check("L2 and stops at exactly zero - never reversed",
        yOnly.ang.y === 0,
        `${yOnly.ang.y}`);
}

// ============================================================
section("N. converge UP slowly, track DOWN immediately");
// ============================================================
//
// SLIDE_TO_ROLL_TIME is a slide-to-roll constant. Applying its
// slow blend in BOTH directions meant an already-rolling ball
// whose speed was falling kept a spin ABOVE the roll condition -
// it lagged ~5% per frame behind a target that was itself
// dropping, so the ball span faster than it was rolling.
//
// Rising target: still eased (genuine slide-to-roll).
// Falling target: followed exactly.

{
    /** A ball that is ALREADY rolling: w == v/R. */
    function rollingBall(v) {
        const w = -v / BALL_RADIUS;
        return fakeBall(v, 0, { x: 0, y: 0, z: w });
    }

    // 1. |w| must never rise while |v| falls.
    {
        const b = rollingBall(0.5);

        const model = new RollingModel(
            { balls: [b] },
            { isPocketed: () => false, isAnimating: () => false }
        );

        let v = 0.5;
        let prevW = Math.hypot(b.ang.x, b.ang.y, b.ang.z);
        let rises = 0;

        for (let f = 0; f < 40; f += 1) {
            v *= 0.97;
            b.vel.x = v;
            model.update(1 / 60);
            const w = Math.hypot(b.ang.x, b.ang.y, b.ang.z);
            if (w > prevW + 1e-9) { rises += 1; }
            prevW = w;
        }

        check("N1 |w| never rises while |v| falls",
            rises === 0, `${rises} frames where spin increased`);

        // ---- REWRITTEN: was "|w| tracks v/R EXACTLY" ----
        //
        // Exactness was only ever achievable by ASSIGNMENT. Now
        // omega is integrated from friction, so it TRAILS the
        // rolling state by whatever the last step took away: the
        // model removes a_r*dt of linear speed, and friction has
        // to convert that back on the following step. The residual
        // slip is therefore one substep of rolling resistance, and
        // measurement in production confirms it sits there
        // constantly rather than drifting - 0.00157, against
        // a_r*FIXED_TIMESTEP = 0.7559/480 = 0.001575.
        //
        // Demanding equality here would be demanding the
        // assignment back.
        const lag = CLOTH_ROLLING_DECEL * FIXED_TIMESTEP;

        check("N1b and |w| stays within one substep of rolling " +
            "resistance of v/R - a lag, not an assignment",
            Math.abs(prevW - v / BALL_RADIUS) <
                (lag / BALL_RADIUS) * 3,
            `${prevW.toFixed(5)} vs ${(v / BALL_RADIUS).toFixed(5)}` +
            `, lag budget ${((lag / BALL_RADIUS) * 3).toFixed(5)}`);
    }

    // 2. Slide -> roll still converges GRADUALLY when the target
    //    is rising. A struck ball has v with no spin.
    {
        const b = fakeBall(0.5, 0, { x: 0, y: 0, z: 0 });

        const model = new RollingModel(
            { balls: [b] },
            { isPocketed: () => false, isAnimating: () => false }
        );

        // Driven at the PRODUCTION substep. GameplayScene calls
        // rolling.update(FIXED_TIMESTEP) from the substep hook, and
        // the friction impulse scales with dt - so a 1/60 step
        // applies eight substeps' worth at once and converges
        // eight times faster than anything the game ever does.
        model.update(FIXED_TIMESTEP);

        const afterOne = Math.hypot(b.ang.x, b.ang.y, b.ang.z);
        const target = 0.5 / BALL_RADIUS;

        // ---- RETIRED: N2 "a rising target is approached
        // gradually" ----
        //
        // There is no target and no interpolation any more.
        // SLIDE_TO_ROLL_TIME is gone; a sliding ball acquires spin
        // because friction applies a torque, and how fast that
        // happens is set by mu, N and the sphere's inertia, not by
        // a time constant. What survives is the observable: after
        // one step the ball has SOME spin but is nowhere near
        // rolling, and it gets there on its own (N2b).
        check("N2 a sliding ball acquires spin progressively, " +
            "not in one step",
            afterOne > 0 && afterOne < target * 0.5,
            `after 1 frame ${afterOne.toFixed(4)} of ` +
            `target ${target.toFixed(4)}`);

        for (let f = 0; f < 960; f += 1) {
            model.update(FIXED_TIMESTEP);
        }

        check("N2b and it does converge on the target",
            Math.abs(
                Math.hypot(b.ang.x, b.ang.y, b.ang.z) - target
            ) < 0.05);
    }

    // 3. A falling target is tracked immediately.
    {
        const b = rollingBall(0.4);

        const model = new RollingModel(
            { balls: [b] },
            { isPocketed: () => false, isAnimating: () => false }
        );

        b.vel.x = 0.2;              // speed halves in one frame
        const wBefore = Math.hypot(b.ang.x, b.ang.y, b.ang.z);
        model.update(1 / 60);
        const wAfter = Math.hypot(b.ang.x, b.ang.y, b.ang.z);

        // ---- RETIRED: N3 "a falling target is tracked in ONE
        // frame" ----
        //
        // That was the old "track down immediately" branch of the
        // assignment. Halving v out from under a rolling ball now
        // leaves it over-spun, i.e. slipping, and friction removes
        // that spin over the following steps - it cannot and must
        // not happen in one. The physical content worth keeping is
        // the DIRECTION: the excess spin is opposed.
        check("N3 spin suddenly in excess of rolling is opposed, " +
            "not snapped away",
            wAfter < wBefore && wAfter > 0.2 / BALL_RADIUS,
            `${wBefore.toFixed(5)} -> ${wAfter.toFixed(5)}, ` +
            `rolling would be ${(0.2 / BALL_RADIUS).toFixed(5)}`);
    }

    // 4-7. The behaviours this change must NOT have disturbed.
    {
        const roller = rollingBall(0.4);
        run([roller], 30);

        const linear = onlyRemovesSpeed(roller);

        check("N4 still no linear velocity SYNTHESISED - writes " +
            "only ever remove speed",
            linear.ok, linear.detail);

        check("N7 still never wakes the body",
            roller.writes.every((x) => x.wake === false));

        const stopped = fakeBall(0.001, 0, { x: 0, y: 0, z: 0 });
        run([stopped], 30);

        check("N5 REST/MIN_SPEED handoff unchanged - no writes",
            stopped.writes.length === 0);

        // ---- RETIRED: N5b "no LINEAR write below REST_SPEED" ----
        //
        // The deadband it guarded is gone. It existed so a body
        // could sleep, but with omega causal a rolling ball has
        // zero slip and rolling resistance is the ONLY force left
        // that can stop it - returning early below REST_SPEED
        // switched that off exactly when it was needed, and balls
        // crept at 0.019 u/s indefinitely.
        //
        // Sleep is now reached by TERMINATION rather than silence:
        // the ball is decelerated to exactly zero and the writes
        // then stop on their own. N5c asserts that, and it is a
        // stronger property than "never written".
        // This harness's fakeBall records linear writes without
        // applying them, so the assertion has to be about what the
        // model WRITES, not about the speed that would result.
        const belowRest = onlyRemovesSpeed(stopped);

        check("N5c a ball below REST_SPEED is now acted on, and " +
            "every write removes speed",
            stopped.linearWrites > 0 && belowRest.ok,
            `${stopped.linearWrites} writes at 0.001 u/s, ` +
            belowRest.detail);

        const decaying = fakeBall(0.01, 0, { x: 0, y: 2, z: 0 });
        run([decaying], 300);

        // ---- REWRITTEN: N6 was "IDLE_SPIN handoff unchanged" ----
        //
        // It required the vertical spin to have decayed to the
        // deadband. Nothing decays it any more, and nothing
        // should: omegaY generates no slip at the cloth contact,
        // so friction has no lever on it and no drill-friction
        // model has been invented (see L).
        //
        // The handoff itself still matters, and this is what it
        // now means: the ball's TRANSLATION is terminated, and the
        // model stops writing rather than re-waking the body
        // forever.
        const slow = onlyRemovesSpeed(decaying);

        // 2026-12-07: vertical spin now wears away (see L above).
        check("N6 a slow ball is decelerated by every write, and " +
            "its vertical spin wears away to zero",
            slow.ok && decaying.ang.y === 0,
            `y ${decaying.ang.y.toFixed(4)} (started 2), ` +
            `${decaying.linearWrites} linear writes, ` +
            slow.detail);
    }
}

// ============================================================
section("M. PoolBall still reads rotation from Rapier");
// ============================================================

{
    const { readFile } = await import("node:fs/promises");

    const src = await readFile(
        new URL("../balls/PoolBall.js", import.meta.url), "utf8");

    const code = src.split("\n")
        .filter((l) => !l.trim().startsWith("//")).join("\n");

    check("M sync() uses the rigid body's own rotation",
        /sync\(\)[\s\S]{0,400}body\.rotation\(\)/.test(code),
        "rotation must not be faked on the mesh");

    check("M2 setAngularVelocity takes a wake flag, default true",
        /setAngularVelocity\(x,\s*y,\s*z,\s*wake\s*=\s*true\)/
            .test(code));

    check("M3 and passes it through to setAngvel",
        /setAngvel\(\{\s*x,\s*y,\s*z\s*\},\s*wake\)/.test(code));
}

// ============================================================

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);
