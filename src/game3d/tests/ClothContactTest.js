// ============================================================
// CLOTH CONTACT
// ============================================================
//
// Cover for CP29 Phase 1: the planar cloth-contact arithmetic.
//
// This module is not wired into gameplay yet. It is pure
// functions, so these assertions are against the closed form
// rather than against recorded behaviour - every expected value
// below is derived here from the same inputs, not copied from a
// previous run.
//
// ---- why the maths is worth asserting on its own ----
// The contact this describes is one the solver cannot be asked to
// resolve: with Y translation locked the cloth normal lies along
// the one axis a ball cannot move on, and solving it inverts an
// effective mass of zero (measured 3.85e9 against 0.03-8.5 for a
// real ball-to-ball hit). So the cloth is a sensor and this
// arithmetic has to stand in for it. Getting it wrong would not
// produce an obvious failure - it would produce a plausible-
// looking simulation with the wrong physics in it.
//
// ---- the two properties that matter most ----
// FRICTION OPPOSES SLIP, and FRICTION CANNOT OVERSHOOT. The first
// is what makes energy monotonic; the second is what makes
// rolling an attractor instead of something the integrator steps
// over. D and E below assert them directly rather than inferring
// them from a trajectory.
//
// Run: node src/game3d/tests/ClothContactTest.js

import {
    momentOfInertia,
    planarInverseMass,
    contactSlip,
    frictionImpulse,
    applyPlanarImpulse,
    kineticEnergy
} from "../physics/ClothContact.js";

// Real ball values, so the numbers below are the ones production
// would actually see. Imported rather than restated.
import {
    BALL_RADIUS,
    BALL_MASS,
    FIXED_TIMESTEP,
    METRES_PER_UNIT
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

const f = (n, d = 6) => (Number.isFinite(n) ? n.toFixed(d) : "n/a");

const R = BALL_RADIUS;
const M = BALL_MASS;
const DT = FIXED_TIMESTEP;

// Gravity is zero in this simulation, so a normal load has to be
// supplied. One g, converted through the project's own scale.
const GRAVITY_SI = 9.81;
const G = GRAVITY_SI / METRES_PER_UNIT;
const N = M * G;

// A probe coefficient. Deliberately NOT a production constant -
// nothing is being calibrated here.
const MU = 0.2;

const near = (a, b, tol = 1e-12) => Math.abs(a - b) <= tol;

console.log("\nCLOTH CONTACT\n");

console.log(
    `  R ${f(R, 4)}   m ${M}   dt 1/${Math.round(1 / DT)}   ` +
    `mu ${MU} (probe)   N ${f(N, 4)}`
);

// ============================================================
section("A. inertia and the effective inverse mass");
// ============================================================

{
    // 12. solid-sphere inertia
    check(
        "A1. moment of inertia is 2/5 m R^2",
        near(momentOfInertia(M, R), 0.4 * M * R * R),
        `${momentOfInertia(M, R)}`
    );

    // K = 1/m + R^2/I collapses to 3.5/m for a solid sphere. That
    // identity is the whole reason a sliding ball rolls at 5/7 of
    // its speed, so it is asserted rather than assumed.
    check(
        "A2. planar inverse mass reduces to 3.5/m for a solid " +
        "sphere",
        near(planarInverseMass(M, R), 3.5 / M, 1e-12),
        `${planarInverseMass(M, R)} vs ${3.5 / M}`
    );

    check(
        "A3. and is independent of radius",
        near(planarInverseMass(M, R), planarInverseMass(M, R * 7)),
        `${planarInverseMass(M, R)} vs ${planarInverseMass(M, R * 7)}`
    );
}

// ============================================================
section("B. slip in the seven states");
// ============================================================

{
    const V = 8;
    const rollingOmega = V / R;

    // 1. at rest
    check(
        "B1. a ball at rest with no spin has zero slip",
        (() => {
            const s = contactSlip(
                { x: 0, z: 0 }, { x: 0, y: 0, z: 0 }, R
            );
            return s.x === 0 && s.z === 0;
        })()
    );

    // 2. pure rolling
    {
        const s = contactSlip(
            { x: 0, z: V },
            { x: rollingOmega, y: 0, z: 0 },
            R
        );

        check(
            "B2. pure rolling has zero slip - the contact point " +
            "is stationary",
            near(s.x, 0) && near(s.z, 0),
            `slip (${f(s.x)}, ${f(s.z)})`
        );
    }

    // 3. pure sliding / 7. stun - the same state
    {
        const s = contactSlip(
            { x: 0, z: V }, { x: 0, y: 0, z: 0 }, R
        );

        check(
            "B3. pure sliding slips at the full ball speed",
            near(s.z, V) && near(s.x, 0),
            `slip.z ${f(s.z)} vs ${V}`
        );

        check(
            "B7. stun is that same state - no spin, full slip",
            near(s.z, V),
            `slip.z ${f(s.z)}`
        );
    }

    // 4. pure spin about X, no translation
    {
        const s = contactSlip(
            { x: 0, z: 0 }, { x: 100, y: 0, z: 0 }, R
        );

        check(
            "B4a. spin about X drags the contact point along -Z",
            near(s.z, -100 * R) && near(s.x, 0),
            `slip.z ${f(s.z)} vs ${f(-100 * R)}`
        );

        const sz = contactSlip(
            { x: 0, z: 0 }, { x: 0, y: 0, z: 100 }, R
        );

        check(
            "B4b. spin about Z drags it along +X",
            near(sz.x, 100 * R) && near(sz.z, 0),
            `slip.x ${f(sz.x)} vs ${f(100 * R)}`
        );

        // A vertical-axis spin has no lever against a vertical
        // normal, so it cannot slip. This is why side spin needs
        // a different mechanism from draw and follow.
        const sy = contactSlip(
            { x: 0, z: 0 }, { x: 0, y: 500, z: 0 }, R
        );

        check(
            "B4c. spin about Y produces no planar slip at all",
            sy.x === 0 && sy.z === 0,
            `slip (${f(sy.x)}, ${f(sy.z)})`
        );
    }

    // 5 / 6. draw and follow, either side of rolling
    {
        const draw = contactSlip(
            { x: 0, z: V },
            { x: -rollingOmega, y: 0, z: 0 },
            R
        );

        const follow = contactSlip(
            { x: 0, z: V },
            { x: 2 * rollingOmega, y: 0, z: 0 },
            R
        );

        check(
            "B5. draw (backspin) slips FORWARD, and harder than a " +
            "pure slide",
            draw.z > 0 && draw.z > V,
            `slip.z ${f(draw.z)} vs slide ${V}`
        );

        check(
            "B6. follow beyond rolling slips BACKWARD - opposite " +
            "sign to draw",
            follow.z < 0 && Math.sign(follow.z) !== Math.sign(draw.z),
            `follow ${f(follow.z)} vs draw ${f(draw.z)}`
        );
    }

    // 17. combined XZ
    {
        const s = contactSlip(
            { x: 3, z: 4 }, { x: 10, y: 0, z: 20 }, R
        );

        check(
            "B8. combined XZ slip composes the two axes " +
            "independently",
            near(s.x, 3 + 20 * R) && near(s.z, 4 - 10 * R),
            `(${f(s.x)}, ${f(s.z)})`
        );
    }
}

// ============================================================
section("C. the impulse changes state by the stated equations");
// ============================================================

{
    const J = { x: 0.03, z: -0.05 };

    const v0 = { x: 1.5, z: -2.5 };
    const w0 = { x: 7, y: 11, z: -13 };

    const out = applyPlanarImpulse({
        velocity: v0,
        angularVelocity: w0,
        impulse: J,
        mass: M,
        radius: R
    });

    // 13. dv = J/m
    check(
        "C1. dv is exactly J/m",
        near(out.velocity.x - v0.x, J.x / M) &&
        near(out.velocity.z - v0.z, J.z / M),
        `dv (${f(out.velocity.x - v0.x)}, ` +
        `${f(out.velocity.z - v0.z)})`
    );

    // 14. domega = (r x J)/I with r = (0,-R,0)
    {
        const I = momentOfInertia(M, R);

        check(
            "C2. domega is exactly (r x J)/I",
            near(out.angularVelocity.x - w0.x, -R * J.z / I) &&
            near(out.angularVelocity.z - w0.z, R * J.x / I),
            `dw (${f(out.angularVelocity.x - w0.x)}, ` +
            `${f(out.angularVelocity.z - w0.z)})`
        );
    }

    check(
        "C3. and omegaY is untouched - a vertical spin has no " +
        "lever against this contact",
        out.angularVelocity.y === w0.y,
        `${out.angularVelocity.y} vs ${w0.y}`
    );
}

// ============================================================
section("D. friction opposes slip and never overshoots");
// ============================================================

// A spread wide enough to exercise both branches of the cap:
// tiny slips where J_kill binds, large ones where Coulomb binds.
const SLIPS = [
    { x: 0, z: 1e-9 },
    { x: 0, z: 0.001 },
    { x: 0, z: 0.05 },
    { x: 0, z: 8 },
    { x: 8, z: 0 },
    { x: -8, z: 0 },
    { x: 0, z: -8 },
    { x: 3, z: -4 },
    { x: -5, z: -12 },
    { x: 40, z: 25 }
];

{
    const K = planarInverseMass(M, R);
    const available = MU * N * DT;

    let opposes = true;
    let underCoulomb = true;
    let underKill = true;
    let movesToward = true;
    let noSignFlipX = true;
    let noSignFlipZ = true;

    const rows = [];

    for (const slip of SLIPS) {

        const J = frictionImpulse({
            slip,
            mass: M,
            radius: R,
            friction: MU,
            normalForce: N,
            dt: DT
        });

        const mag = Math.hypot(slip.x, slip.z);
        const jMag = Math.hypot(J.x, J.z);

        // 8. anti-parallel: the dot product must be <= 0, and for
        // a nonzero slip strictly negative.
        const dot = J.x * slip.x + J.z * slip.z;

        if (!(dot <= 1e-18)) {
            opposes = false;
        }

        // 9 / 10. both caps
        if (jMag > available + 1e-15) {
            underCoulomb = false;
        }

        if (jMag > mag / K + 1e-15) {
            underKill = false;
        }

        // 15 / 16. the slip after the impulse must be smaller and
        // must not have crossed zero on either axis.
        const after = applyPlanarImpulse({
            velocity: { x: slip.x, z: slip.z },
            angularVelocity: { x: 0, y: 0, z: 0 },
            impulse: J,
            mass: M,
            radius: R
        });

        const newSlip = contactSlip(
            after.velocity, after.angularVelocity, R
        );

        const newMag = Math.hypot(newSlip.x, newSlip.z);

        if (newMag > mag + 1e-12) {
            movesToward = false;
        }

        if (slip.x !== 0 &&
            Math.sign(newSlip.x) === -Math.sign(slip.x) &&
            Math.abs(newSlip.x) > 1e-12) {
            noSignFlipX = false;
        }

        if (slip.z !== 0 &&
            Math.sign(newSlip.z) === -Math.sign(slip.z) &&
            Math.abs(newSlip.z) > 1e-12) {
            noSignFlipZ = false;
        }

        rows.push({ mag, jMag, newMag, bound: jMag >= available - 1e-15
            ? "coulomb" : "kill" });

    }

    console.log(
        `\n    Coulomb impulse available this step: ${f(available)}`
    );
    console.log("    |slip|        |J|        |slip| after   bound by");

    for (const r of rows) {
        console.log(
            `    ${f(r.mag, 9).padStart(12)}  ${f(r.jMag, 9).padStart(11)}  ` +
            `${f(r.newMag, 9).padStart(12)}   ${r.bound}`
        );
    }

    check(
        "D1. the impulse always opposes the slip",
        opposes
    );

    check(
        "D2. and never exceeds the Coulomb limit mu*N*dt",
        underCoulomb,
        `limit ${f(available)}`
    );

    check(
        "D3. and never exceeds J_kill = |slip| / K",
        underKill
    );

    check(
        "D4. slip always moves toward zero",
        movesToward
    );

    check(
        "D5. NO OVERSHOOT: slip never crosses zero on X",
        noSignFlipX
    );

    check(
        "D6. NO OVERSHOOT: slip never crosses zero on Z",
        noSignFlipZ
    );

    // 11. exact zero slip
    {
        const J = frictionImpulse({
            slip: { x: 0, z: 0 },
            mass: M,
            radius: R,
            friction: MU,
            normalForce: N,
            dt: DT
        });

        check(
            "D7. an exactly zero slip produces an exactly zero " +
            "impulse",
            J.x === 0 && J.z === 0,
            `(${J.x}, ${J.z})`
        );
    }

    // The cap has to actually bind somewhere, or D3 and D5/D6 are
    // vacuous - a huge mu makes J_kill the binding constraint.
    {
        const slip = { x: 0, z: 0.001 };

        const J = frictionImpulse({
            slip,
            mass: M,
            radius: R,
            friction: 1e6,
            normalForce: N,
            dt: DT
        });

        const exactly = Math.hypot(slip.x, slip.z) / K;

        const after = applyPlanarImpulse({
            velocity: { x: slip.x, z: slip.z },
            angularVelocity: { x: 0, y: 0, z: 0 },
            impulse: J,
            mass: M,
            radius: R
        });

        const newSlip = contactSlip(
            after.velocity, after.angularVelocity, R
        );

        check(
            "D8. with an absurd mu the cap binds and lands the " +
            "slip exactly on zero, not past it",
            near(Math.hypot(J.x, J.z), exactly, 1e-15) &&
            near(Math.hypot(newSlip.x, newSlip.z), 0, 1e-12),
            `|J| ${f(Math.hypot(J.x, J.z), 9)} vs ${f(exactly, 9)}, ` +
            `slip after ${f(Math.hypot(newSlip.x, newSlip.z), 12)}`
        );
    }
}

// ============================================================
section("E. energy and symmetry");
// ============================================================

{
    // 18. friction must not create energy
    let energyOk = true;
    let worst = -Infinity;

    for (const slip of SLIPS) {

        const v = { x: slip.x, z: slip.z };
        const w = { x: 0, y: 3, z: 0 };

        const before = kineticEnergy(v, w, M, R);

        const J = frictionImpulse({
            slip,
            mass: M,
            radius: R,
            friction: MU,
            normalForce: N,
            dt: DT
        });

        const after = applyPlanarImpulse({
            velocity: v,
            angularVelocity: w,
            impulse: J,
            mass: M,
            radius: R
        });

        const e = kineticEnergy(
            after.velocity, after.angularVelocity, M, R
        );

        worst = Math.max(worst, e - before);

        if (e > before + 1e-12) {
            energyOk = false;
        }

    }

    check(
        "E1. a friction impulse never increases kinetic energy",
        energyOk,
        `worst increase ${worst.toExponential(3)}`
    );

    // 19. +slip / -slip symmetry
    {
        const a = frictionImpulse({
            slip: { x: 2, z: 5 },
            mass: M, radius: R, friction: MU,
            normalForce: N, dt: DT
        });

        const b = frictionImpulse({
            slip: { x: -2, z: -5 },
            mass: M, radius: R, friction: MU,
            normalForce: N, dt: DT
        });

        check(
            "E2. reversing the slip exactly reverses the impulse",
            near(a.x, -b.x) && near(a.z, -b.z),
            `(${f(a.x)}, ${f(a.z)}) vs (${f(b.x)}, ${f(b.z)})`
        );
    }

    // 20. X / Z symmetry
    {
        const alongX = frictionImpulse({
            slip: { x: 6, z: 0 },
            mass: M, radius: R, friction: MU,
            normalForce: N, dt: DT
        });

        const alongZ = frictionImpulse({
            slip: { x: 0, z: 6 },
            mass: M, radius: R, friction: MU,
            normalForce: N, dt: DT
        });

        check(
            "E3. the two planar axes behave identically",
            near(alongX.x, alongZ.z) && alongX.z === 0 &&
            alongZ.x === 0,
            `x-axis ${f(alongX.x)} vs z-axis ${f(alongZ.z)}`
        );
    }

    // The closed form this whole module exists to reproduce: a
    // pure slide reaches rolling at 5/7 of its starting speed.
    // Integrated here in the module's own arithmetic, with no
    // engine involved.
    {
        const v0 = 8;

        let v = { x: 0, z: v0 };
        let w = { x: 0, y: 0, z: 0 };

        for (let k = 0; k < 20000; k += 1) {

            const slip = contactSlip(v, w, R);

            if (Math.hypot(slip.x, slip.z) < 1e-12) {
                break;
            }

            const J = frictionImpulse({
                slip,
                mass: M,
                radius: R,
                friction: MU,
                normalForce: N,
                dt: DT
            });

            const next = applyPlanarImpulse({
                velocity: v,
                angularVelocity: w,
                impulse: J,
                mass: M,
                radius: R
            });

            v = next.velocity;
            w = next.angularVelocity;

        }

        console.log(
            `\n    slide ${v0} u/s integrated to rolling: ` +
            `v = ${f(v.z)} , predicted 5/7 v0 = ${f(5 / 7 * v0)}`
        );

        check(
            "E4. integrating the model takes a pure slide to " +
            "rolling at exactly 5/7 of its speed",
            near(v.z, 5 / 7 * v0, 1e-9),
            `${f(v.z, 9)} vs ${f(5 / 7 * v0, 9)}`
        );

        check(
            "E5. and the ball is genuinely rolling there",
            near(v.z - w.x * R, 0, 1e-9),
            `residual slip ${f(v.z - w.x * R, 12)}`
        );
    }
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
