// ============================================================
// BALL-BALL FRICTION / THROW (Wave 4, 2026-12-15)
// ============================================================
//
// BALL_FRICTION was 0.18 - three times the published ball-ball
// coefficient (pooltool default 0.05; Alciatore's average 0.06;
// quoted range 0.03-0.08). Cut shots were dragged several
// degrees off the ghost-ball line, and PracticeAI had to aim
// that far the other way to pot. The constant is now 0.06.
//
// Two couplings this suite pins, because both are silent:
//
//  1. Cushion friction. Friction keeps Rapier's Average combine
//     rule, so lowering the ball's friction alone would have
//     dropped effective cushion friction 0.20 -> 0.14 and widened
//     every rail rebound. CUSHION_FRICTION was raised 0.22 ->
//     0.34 in the same change so the average stays 0.20; section
//     D measures the rebound, not just the arithmetic.
//
//  2. The bot planner's throw compensation, re-fit to the new
//     friction (throwCompensationDeg). Section E checks the fit
//     against the throw measured in B/C, so a future friction
//     change that forgets the planner fails here instead of
//     quietly making every bot miss its cuts.
//
// Throw is measured on the real simulation: centre-ball strike,
// object ball at rest, cue ball travelling +z into a cut whose
// line of centres is rotated by the cut angle; the object
// ball's velocity direction in the first frame after contact,
// against that line. "Rolling" = cue ball travelled 2.5u before
// contact (natural roll), "skidding" = 0.5u (still sliding).
// Bands are the 2026-12-15 measurements with margin for solver
// noise, tight enough that the old 0.18 values (rolling
// 2.07/3.37/3.99/4.26°, skidding 1.65/5.24/6.14/6.37° at
// 12 u/s) fail every one of them.
//
// Run: node src/game3d/tests/BallBallFrictionTest.js

import ServerPoolSimulation
    from "../../../server/game/ServerPoolSimulation.js";
import {
    BALL_FRICTION,
    CUSHION_FRICTION,
    BALL_RADIUS as R
} from "../physics/PhysicsConstants.js";
import { throwCompensationDeg }
    from "../practice/PracticeAI.js";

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

const quiet = (fn) => {
    const log = console.log;
    console.log = () => {};
    try { return fn(); } finally { console.log = log; }
};

// Launch speed -> power, inverse of ShotController3D's curve
// (speed = 2 + 40 * p^1.5).
const powerForSpeed = (s) => Math.pow((s - 2) / 40, 2 / 3);

const sim = await ServerPoolSimulation.create();
const g = sim.gameplay;
const put = (ball, x, z) => {
    ball.stop();
    ball.body.setTranslation({ x, y: R, z }, true);
    ball.stop();
};

function parkOthers() {
    let i = 0;
    for (const ball of g.rack.objectBalls) {
        if (ball.number === 3) continue;
        put(ball, -2.1 + (i % 2) * 0.35, -4.3 + Math.floor(i / 2) * 0.34);
        i += 1;
    }
}

/** Measured throw in degrees for one cut/speed/distance. */
function measureThrow({ cutDeg, speed, d1 }) {
    quiet(() => sim.reset());
    parkOthers();
    const obj = g.rack.objectBalls.find((b) => b.number === 3);
    const cut = cutDeg * Math.PI / 180;
    const n = { x: Math.sin(cut), z: Math.cos(cut) };
    put(obj, 0, 0.5);
    put(g.rack.cueBall, -n.x * 2 * R, 0.5 - n.z * 2 * R - d1);
    g.rules.state = "OPEN_TABLE";
    g.contacts.rebuildIndex();
    g.aim.direction.set(0, 0, 1).normalize();
    g.shot.englishX = 0;
    g.shot.englishY = 0;
    g.shot.setCalledPocket(null);
    if (!g.takeShotInstant(powerForSpeed(speed))) return null;
    for (let step = 0; step < 600; step += 1) {
        quiet(() => g.step(1 / 60));
        if (!obj.body) return null;
        const ov = obj.body.linvel();
        if (Math.hypot(ov.x, ov.z) > 0.5) {
            const cross = n.x * ov.z - n.z * ov.x;
            const dot = n.x * ov.x + n.z * ov.z;
            return Math.atan2(cross, dot) * 180 / Math.PI;
        }
    }
    return null;
}

console.log("\nBALL-BALL FRICTION / THROW\n");

// ============================================================
console.log("  -- A. constants and live colliders --");
// ============================================================

check("A1 BALL_FRICTION is the calibrated 0.06",
    BALL_FRICTION === 0.06, String(BALL_FRICTION));
check("A2 effective cushion friction (Average rule) stays 0.20",
    Math.abs((BALL_FRICTION + CUSHION_FRICTION) / 2 - 0.20) < 1e-9,
    `${BALL_FRICTION}/${CUSHION_FRICTION}`);
check("A3 live ball colliders carry 0.06",
    g.rack.balls.every((b) => !b.collider ||
        Math.abs(b.collider.friction() - 0.06) < 1e-6));
check("A4 live cushion/jaw colliders carry the compensating 0.34",
    g.physicsWorld.colliders.cushions.length > 0 &&
    g.physicsWorld.colliders.cushions.every(
        (c) => Math.abs(c.friction() - CUSHION_FRICTION) < 1e-6));

// ============================================================
console.log("  -- B. rolling throw at 12 u/s --");
// ============================================================

const rolling = {};
for (const cut of [15, 30, 45, 60]) {
    rolling[cut] = measureThrow({ cutDeg: cut, speed: 12, d1: 2.5 });
}
check("B1 rolling throw is ~1 degree, not the old 2-4.3",
    [15, 30, 45, 60].every((c) =>
        rolling[c] !== null && rolling[c] > 0.1 && rolling[c] < 1.4),
    JSON.stringify(rolling));
check("B2 rolling throw grows with the cut then levels",
    rolling[30] > rolling[15] && rolling[60] >= rolling[45] - 0.2,
    JSON.stringify(rolling));

// ============================================================
console.log("  -- C. skidding throw at 12 u/s --");
// ============================================================

const skidding = {};
for (const cut of [15, 30, 45, 60]) {
    skidding[cut] = measureThrow({ cutDeg: cut, speed: 12, d1: 0.5 });
}
check("C1 skidding throw is 2-3 degrees at 30-60 cut, not 5-6.4",
    [30, 45, 60].every((c) =>
        skidding[c] !== null && skidding[c] > 1.8 && skidding[c] < 3.3),
    JSON.stringify(skidding));
check("C2 skidding throws more than rolling at the same cut",
    [30, 45, 60].every((c) => skidding[c] > rolling[c] + 0.8),
    `skid ${JSON.stringify(skidding)} roll ${JSON.stringify(rolling)}`);
check("C3 skidding throw stays under the arctan(mu) sliding cap",
    [15, 30, 45, 60].every((c) =>
        skidding[c] < Math.atan(BALL_FRICTION) * 180 / Math.PI + 0.3),
    JSON.stringify(skidding));

// ============================================================
console.log("  -- D. cushion rebound unchanged by the compensation --");
// ============================================================

function measureCushion(speed, angleDeg) {
    quiet(() => sim.reset());
    let i = 0;
    for (const ball of g.rack.objectBalls) {
        put(ball, -2.1 + (i % 2) * 0.35, -4.3 + Math.floor(i / 2) * 0.34);
        i += 1;
    }
    const cue = g.rack.cueBall;
    put(cue, 0, 0);
    const a = angleDeg * Math.PI / 180;
    const vx = speed * Math.cos(a);
    const vz = speed * Math.sin(a);
    cue.body.setLinvel({ x: vx, y: 0, z: vz }, true);
    cue.body.setAngvel({ x: vz / R, y: 0, z: -vx / R }, true);
    g.rules.state = "OPEN_TABLE";
    let prev = { x: vx, z: vz };
    for (let s = 0; s < 300; s += 1) {
        quiet(() => g.step(1 / 60));
        const v = cue.body.linvel();
        if (prev.x > 0 && v.x < 0) {
            return {
                normalRetain: Math.abs(v.x / prev.x),
                tangRetain: v.z / prev.z
            };
        }
        if (Math.hypot(v.x, v.z) > 0.1) prev = { x: v.x, z: v.z };
    }
    return null;
}

// Tangential retention measured before the change (0.18/0.22)
// and reproduced exactly by 0.06/0.34; uncompensated 0.06/0.22
// gave 0.909/0.939/0.919 - outside these bands.
const cushionCases = [
    [8, 30, 0.869], [8, 60, 0.913], [16, 45, 0.884], [4, 45, 0.888]
];
for (const [speed, angle, expected] of cushionCases) {
    const m = measureCushion(speed, angle);
    check(`D cushion ${speed} u/s at ${angle}° keeps tangential ` +
        `retention ${expected}`,
        m !== null && Math.abs(m.tangRetain - expected) < 0.02,
        m && m.tangRetain.toFixed(3));
}

// ============================================================
console.log("  -- E. planner fit tracks the measured throw --");
// ============================================================

const DEG = Math.PI / 180;
// The planner's own launch speeds are mostly 3-6 u/s (median
// ~3.4 on random layouts after the P1 cloth/power recalibration),
// where throw is larger than at 12 u/s - the fit is checked at
// the speeds it will actually be used at, not only at B's.
const rollingBotSpeed = {};
for (const cut of [15, 30, 45, 60]) {
    rollingBotSpeed[cut] =
        measureThrow({ cutDeg: cut, speed: 6, d1: 2.5 });
}
check("E1 rolling fit within 0.6° of measured at planner speed",
    [15, 30, 45, 60].every((c) =>
        Math.abs(throwCompensationDeg(c * DEG, 2.5) -
            rollingBotSpeed[c]) < 0.6),
    [15, 30, 45, 60].map((c) =>
        `${c}:${throwCompensationDeg(c * DEG, 2.5).toFixed(2)}/${rollingBotSpeed[c]?.toFixed(2)}`
    ).join(" "));
check("E2 skidding fit within 0.7° of measured at 15-60 cut",
    [15, 30, 45, 60].every((c) =>
        Math.abs(throwCompensationDeg(c * DEG, 0.5) - skidding[c]) < 0.7),
    [15, 30, 45, 60].map((c) =>
        `${c}:${throwCompensationDeg(c * DEG, 0.5).toFixed(2)}/${skidding[c]?.toFixed(2)}`
    ).join(" "));
check("E3 fit is capped and zero on a straight shot",
    throwCompensationDeg(0, 0.5) === 0 &&
    throwCompensationDeg(80 * DEG, 0.5) <= 2.6);

sim.dispose();
console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
