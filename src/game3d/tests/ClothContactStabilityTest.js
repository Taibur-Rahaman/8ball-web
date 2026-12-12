// ============================================================
// CLOTH CONTACT STABILITY
// ============================================================
//
// Regression cover for the cloth / Y-lock solver instability.
//
// ---- the bug ----
// Balls have Y translation locked and gravity is zero, so the
// cloth contact normal (0, 1, 0) lies along the one axis the
// ball cannot move on. Solving that contact inverts an effective
// mass of zero, so the impulse diverges: cloth impulses of 1e10
// to 2.5e11 against 0.03-8.5 for a real ball-to-ball hit. The
// garbage impulse cannot move the ball vertically, so it landed
// in rotation - up to 60,581 rad/s - and later converted back
// into translation, relaunching balls that had already stopped
// at up to 2.5 m/s.
//
// Fix: the cloth collider is a sensor. Present and detected,
// never solved.
//
// ---- what runs for real ----
// The production GameplayScene, driven through
// takeShotInstant() and step() - the same class and the same
// path the server uses to resolve every paid shot. No physics
// is mocked. Impulses are read from Rapier's own narrow phase.
//
// These assertions are behavioural: not one of them is
// satisfied by finding setSensor(true) in the source. Reverting
// the fix fails A, B and C on measured numbers.
//
// Run: node src/game3d/tests/ClothContactStabilityTest.js

import * as THREE from "three";

import GameplayScene from "../gameplay/GameplayScene.js";

import {
    REST_SPEED,
    FIXED_TIMESTEP,
    BALL_RADIUS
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

const mag = (v) => Math.hypot(v.x, v.y, v.z);
const f = (n, d = 4) => (Number.isFinite(n) ? n.toFixed(d) : "n/a");

const RENDER_DT = 1 / 60;

// A relaunch that matters: the ball had been struck, had come to
// rest, and then gained more than this in a single substep.
const RELAUNCH = 0.10;

// Rolling requires |w| = v/R, so a ball under 0.5 m/s rolls at
// under 4.7 rad/s. The bug produced 376 to 60,581.
const RUNAWAY_SPIN = 500;

// A real ball-to-ball impulse measures single digits. Anything
// above this is the degenerate constraint, not physics.
const SANE_IMPULSE = 100;

/**
 * Runs one shot through the production pipeline and reports what
 * the solver did, per substep.
 *
 * @param {object} shot - direction {x,z}, power, frames
 */
async function simulate(shot) {

    const gameplay = await hush(() => GameplayScene.create({
        scene: new THREE.Scene()
    }));

    const pw = gameplay.physicsWorld;
    const world = pw.world;
    const balls = gameplay.rack.balls;

    // collider handle -> what it is, rebuilt each frame because
    // pocketing removes bodies.
    const identity = new Map();

    function rebuildIdentity() {

        identity.clear();

        for (const ball of balls) {
            if (ball.collider) {
                identity.set(ball.collider.handle,
                    { type: "ball", id: ball.number });
            }
        }

        pw.colliders.cushions.forEach((c, i) => {
            identity.set(c.handle, { type: "cushion", id: i });
        });

        pw.colliders.pockets.forEach((p, i) => {
            identity.set(p.collider.handle,
                { type: "pocket", id: i });
        });

        if (pw.colliders.floor) {
            identity.set(pw.colliders.floor.handle,
                { type: "cloth", id: "cloth" });
        }

    }

    rebuildIdentity();

    const live = (b) =>
        b.body &&
        !gameplay.pockets.isPocketed(b) &&
        !gameplay.pockets.isAnimating(b);

    function contactsFor(ball) {

        const out = [];

        if (!ball.collider) {
            return out;
        }

        const partners = [];

        world.contactPairsWith(ball.collider, (o) => {
            partners.push(o);
        });

        for (const other of partners) {

            world.contactPair(ball.collider, other, (m) => {

                let impulse = 0;

                for (let i = 0; i < m.numContacts(); i += 1) {
                    impulse = Math.max(impulse, m.contactImpulse(i));
                }

                out.push({
                    who: identity.get(other.handle) ??
                        { type: "unknown", id: "?" },
                    impulse
                });

            });

        }

        return out;

    }

    const M = {
        maxSpin: 0,
        maxSpinBall: null,
        maxClothImpulse: 0,
        maxBallImpulse: 0,
        maxCushionImpulse: 0,
        ballContacts: 0,
        cushionContacts: 0,
        clothManifolds: 0,
        relaunches: [],
        maxYDrift: 0,
        maxSpeed: 0,
        settledFrame: -1,
        pocketed: 0,
        movedBalls: 0
    };

    const everMoved = new Set();
    const rested = new Set();

    let capturing = false;
    let frame = 0;

    const origStep = world.step.bind(world);

    // Wraps the ACTUAL Rapier step so every sample is taken
    // immediately before and after the step that produced it,
    // rather than once per rendered frame.
    world.step = function (...args) {

        if (!capturing) {
            return origStep(...args);
        }

        const pre = new Map();

        for (const ball of balls) {
            if (live(ball)) {
                pre.set(ball.number, mag(ball.body.linvel()));
            }
        }

        const result = origStep(...args);

        for (const ball of balls) {

            const before = pre.get(ball.number);

            if (before === undefined || !live(ball)) {
                continue;
            }

            const speed = mag(ball.body.linvel());
            const spin = mag(ball.body.angvel());
            const y = ball.body.translation().y;

            M.maxSpeed = Math.max(M.maxSpeed, speed);
            M.maxYDrift = Math.max(
                M.maxYDrift, Math.abs(y - BALL_RADIUS));

            if (spin > M.maxSpin) {
                M.maxSpin = spin;
                M.maxSpinBall = ball.number;
            }

            if (speed > 0.2) {
                everMoved.add(ball.number);
            }

            if (everMoved.has(ball.number) && speed < REST_SPEED) {
                rested.add(ball.number);
            }

            if (rested.has(ball.number) &&
                before < REST_SPEED &&
                speed - before > RELAUNCH) {

                // ---- ATTRIBUTE THE RELAUNCH ----
                //
                // A speed jump on a resting ball is only evidence
                // of the cloth bug if NOTHING ELSE touched the
                // ball. Being struck by another ball, or by a
                // cushion, is ordinary play.
                //
                // This distinction did not matter when balls were
                // slowed by velocity-proportional damping alone -
                // they coasted so far that they rarely came to
                // rest while a shot was still live. Under
                // CLOTH_ROLLING_DECEL they stop much sooner, so a
                // stopped ball being hit again is now the common
                // case, and every event this detector fired on was
                // one of those. Measured: ball 9 f73 relaunched by
                // ball13 (impulse 0.24), ball 1 f99 by ball0 (1.38)
                // - zero events with only a cloth contact.
                //
                // Recording the partner makes the assertion
                // sharper, not looser: the original bug relaunched
                // balls with NO contact but the cloth, and that
                // still fails here.
                const touching = contactsFor(ball);

                M.relaunches.push({
                    ball: ball.number,
                    frame,
                    from: before,
                    to: speed,
                    explained: touching.some(
                        (c) =>
                            c.who.type === "ball" ||
                            c.who.type === "cushion"
                    ),
                    by: touching
                        .map((c) => `${c.who.type}${c.who.id}`)
                        .join("+") || "nothing"
                });

            }

            for (const c of contactsFor(ball)) {

                if (c.who.type === "cloth") {

                    M.clothManifolds += 1;

                    M.maxClothImpulse = Math.max(
                        M.maxClothImpulse, c.impulse);

                } else if (c.who.type === "ball") {

                    M.maxBallImpulse = Math.max(
                        M.maxBallImpulse, c.impulse);

                    if (c.impulse > 0) {
                        M.ballContacts += 1;
                    }

                } else if (c.who.type === "cushion") {

                    M.maxCushionImpulse = Math.max(
                        M.maxCushionImpulse, c.impulse);

                    if (c.impulse > 0) {
                        M.cushionContacts += 1;
                    }

                }

            }

        }

        return result;

    };

    gameplay.aim.direction
        .set(shot.direction.x, 0, shot.direction.z)
        .normalize();

    gameplay.contacts.reset();

    const record = await hush(
        () => gameplay.takeShotInstant(shot.power));

    if (!record) {
        world.step = origStep;
        gameplay.dispose();
        return null;
    }

    capturing = true;

    for (frame = 0; frame < shot.frames; frame += 1) {

        await hush(() => gameplay.step(RENDER_DT));

        rebuildIdentity();

        if (M.settledFrame < 0) {

            let allRest = true;

            for (const ball of balls) {
                if (live(ball) &&
                    mag(ball.body.linvel()) >= REST_SPEED) {
                    allRest = false;
                    break;
                }
            }

            if (allRest) {
                M.settledFrame = frame;
            }

        }

    }

    capturing = false;

    M.pocketed = gameplay.pockets.pocketed.size;
    M.movedBalls = everMoved.size;

    // Final positions, for the determinism comparison.
    M.fingerprint = balls
        .filter((b) => b.body)
        .map((b) => {
            const p = b.body.translation();
            return `${b.number}:` +
                `${p.x.toFixed(9)},${p.z.toFixed(9)}`;
        })
        .join("|");

    world.step = origStep;
    gameplay.dispose();

    return M;

}

const SHOTS = {
    soft: { direction: { x: 0, z: -1 }, power: 0.15, frames: 700 },
    hard: { direction: { x: 0, z: -1 }, power: 0.85, frames: 700 },
    breakShot: {
        direction: { x: 0, z: -1 }, power: 1.0, frames: 900
    },
    cushion: {
        direction: { x: 0.93, z: -0.37 }, power: 0.8, frames: 700
    }
};

console.log("\nCLOTH CONTACT STABILITY");
console.log(`  REST_SPEED ${REST_SPEED}  ` +
    `FIXED_TIMESTEP ${FIXED_TIMESTEP}  ` +
    `BALL_RADIUS ${BALL_RADIUS}`);

// ------------------------------------------------------------
section("setup: the cloth collider exists and is a sensor");
// ------------------------------------------------------------

{
    const gameplay = await hush(() => GameplayScene.create({
        scene: new THREE.Scene()
    }));

    const floor = gameplay.physicsWorld.colliders.floor;

    // The fix must not have been implemented by deleting the
    // collider - it is still there, still the right shape.
    check("cloth collider still exists", !!floor);
    check("cloth collider is a sensor",
        floor && floor.isSensor() === true);
    check("cloth top is still at y = 0",
        Math.abs(
            floor.parent().translation().y + floor.halfExtents().y
        ) < 1e-9);

    gameplay.dispose();
}

// ------------------------------------------------------------
section("A. cloth contact produces no solver impulse");
// ------------------------------------------------------------

const results = {};

for (const [name, shot] of Object.entries(SHOTS)) {
    results[name] = await simulate(shot);
}

for (const [name, M] of Object.entries(results)) {

    check(`${name}: cloth impulse is zero`,
        M && M.maxClothImpulse === 0,
        M ? `max ${M.maxClothImpulse}` : "no result");

}

// ------------------------------------------------------------
section("B. no runaway angular velocity");
// ------------------------------------------------------------

for (const [name, M] of Object.entries(results)) {

    check(`${name}: |w| stays below ${RUNAWAY_SPIN} rad/s`,
        M && M.maxSpin < RUNAWAY_SPIN,
        M ? `max ${f(M.maxSpin, 1)} on ball ${M.maxSpinBall}` : "");

    // Rolling is |w| = v/R. Allow a wide margin for genuine
    // collision spin, but nothing like the 60,581 measured.
    const rollingBound = (M ? M.maxSpeed : 0) / BALL_RADIUS * 3 + 50;

    check(`${name}: |w| is within reach of rolling`,
        M && M.maxSpin < rollingBound,
        M ? `max ${f(M.maxSpin, 1)} vs bound ` +
            `${f(rollingBound, 1)}` : "");

}

// ------------------------------------------------------------
section("C. a rested ball is never relaunched by the cloth");
// ------------------------------------------------------------

for (const [name, M] of Object.entries(results)) {

    const unexplained = M
        ? M.relaunches.filter((r) => !r.explained)
        : [];

    check(`${name}: no UNEXPLAINED post-rest relaunch`,
        M && unexplained.length === 0,
        unexplained.length
            ? unexplained.map((r) => `ball ${r.ball} f${r.frame} ` +
                `${f(r.from, 5)}->${f(r.to, 5)} by ${r.by}`).join(", ")
            : "");

    // Reported, not asserted: a resting ball being struck is
    // ordinary play, but a sudden change in how often it happens
    // is worth seeing in the log.
    if (M && M.relaunches.length) {

        console.log(
            `        (${M.relaunches.length} explained: ` +
            M.relaunches
                .map((r) => `ball ${r.ball} by ${r.by}`)
                .join(", ") + ")"
        );

    }

}

// ------------------------------------------------------------
section("D. ball-to-ball collision still transfers motion");
// ------------------------------------------------------------

{
    const M = results.breakShot;

    check("break: balls actually collided",
        M && M.ballContacts > 0,
        M ? `${M.ballContacts} impulse-carrying contacts` : "");

    check("break: ball-ball impulse is non-zero",
        M && M.maxBallImpulse > 0.1,
        M ? `max ${f(M.maxBallImpulse, 3)}` : "");

    check("break: ball-ball impulse is physically sane",
        M && M.maxBallImpulse < SANE_IMPULSE,
        M ? `max ${f(M.maxBallImpulse, 3)}` : "");

    // The rack must actually break up, not just get nudged.
    check("break: the whole rack was set in motion",
        M && M.movedBalls >= 10,
        M ? `${M.movedBalls} balls moved` : "");

    check("soft shot: still transfers to object balls",
        results.soft && results.soft.maxBallImpulse > 0,
        results.soft
            ? `max ${f(results.soft.maxBallImpulse, 3)}` : "");

    // Spin must still be produced - the fix must not have made
    // the balls stop rotating.
    check("break: balls still acquire spin",
        M && M.maxSpin > 1, M ? `max |w| ${f(M.maxSpin, 2)}` : "");
}

// ------------------------------------------------------------
section("E. cushion collision still works");
// ------------------------------------------------------------

{
    const M = results.cushion;

    check("cushion shot: cushion contacts occurred",
        M && M.cushionContacts > 0,
        M ? `${M.cushionContacts} impulse-carrying contacts` : "");

    check("cushion shot: cushion impulse is non-zero",
        M && M.maxCushionImpulse > 0.1,
        M ? `max ${f(M.maxCushionImpulse, 3)}` : "");

    check("cushion shot: cushion impulse is sane",
        M && M.maxCushionImpulse < SANE_IMPULSE,
        M ? `max ${f(M.maxCushionImpulse, 3)}` : "");

    check("break: balls rebounded off cushions too",
        results.breakShot &&
        results.breakShot.cushionContacts > 0);
}

// ------------------------------------------------------------
section("F. pocket detection still works");
// ------------------------------------------------------------

{
    // ---- WAS: "break: balls were pocketed" ----
    //
    // The last luck-dependent pot assertion in this section, and
    // it went the same way as the "hard shot" one below: it staked
    // pocket detection on ONE dead-centre break happening to sink
    // something. CP15's per-substep rolling integrates more
    // accurately, the break trajectory changed, and that
    // particular shot now sinks nothing.
    //
    // Measured across aim offsets at full power, CP15 against the
    // old per-frame invocation:
    //
    //   dx  0.00   []             vs [11,8]
    //   dx  0.01   [3,1,15,7,10]  vs [15]
    //   dx -0.01   [12,3,13,2]    vs [12,10,3,1,2]
    //   dx  0.02   [11,3,7]       vs [11,3,7]
    //   dx -0.02   [12,10,15]     vs [12,10,15]
    //
    // Chaotic in BOTH, and a power-0.85 centre break already
    // potted nothing before CP15. The old assertion was passing by
    // coincidence.
    //
    // Not re-aimed until it passes - that would just re-roll the
    // same dice. Three aims now, asserting a full-power break can
    // pot AT ALL, which is what the section is named for and which
    // does not depend on one chaotic trajectory. The deterministic
    // pot further down remains the real proof of detection.
    {
        let potted = 0;

        for (const dx of [0, 0.02, -0.02]) {

            const M = await simulate({
                direction: { x: dx, z: -1 },
                power: 1.0,
                frames: 900
            });

            potted += M ? M.pocketed : 0;

        }

        check("break: a full-power break pots across three aims",
            potted > 0,
            `${potted} potted over 3 breaks`);
    }

    // ---- WAS: "hard shot: balls were pocketed" ----
    //
    // That asserted a power-0.85 break happened to sink something.
    // How many balls a break sinks is luck, and the luck changed
    // when CLOTH_ROLLING_DECEL changed how far balls spread - the
    // hard shot now pots 0 while the full break pots 4. Neither
    // number tells you whether pocket DETECTION works, which is
    // what this section is named for.
    //
    // Replaced with a deterministic pot rather than dropped: a
    // ball placed in front of a pocket and struck straight at it.
    // That is a stronger test of the thing being claimed, and it
    // cannot pass or fail by spread.

    // Pocket sensors must not have been disturbed by the cloth
    // also becoming a sensor.
    const gameplay = await hush(() => GameplayScene.create({
        scene: new THREE.Scene()
    }));

    check("six pocket sensors still present",
        gameplay.physicsWorld.colliders.pockets.length === 6);

    check("pocket colliders are still sensors",
        gameplay.physicsWorld.colliders.pockets
            .every((p) => p.collider.isSensor() === true));

    // ---- deterministic pot ----

    const target = gameplay.rack.objectBalls.find(
        (b) => b.number === 1
    );

    let i = 0;

    for (const ball of gameplay.rack.objectBalls) {

        if (ball.number === 1) {
            continue;
        }

        ball.setPosition(-0.9 + (i % 7) * 0.3, i < 7 ? -3.6 : -3.25);
        ball.stop();

        i += 1;

    }

    const POCKET = { x: 2.4, z: 4.8 };

    const BX = POCKET.x + 0.6 * Math.cos(Math.PI * 1.25);
    const BZ = POCKET.z + 0.6 * Math.sin(Math.PI * 1.25);

    target.setPosition(BX, BZ);
    target.stop();

    const um = Math.hypot(POCKET.x - BX, POCKET.z - BZ);
    const dir = {
        x: (POCKET.x - BX) / um,
        z: (POCKET.z - BZ) / um
    };

    gameplay.rack.cueBall.setPosition(
        BX - 1.2 * dir.x,
        BZ - 1.2 * dir.z
    );
    gameplay.rack.cueBall.stop();

    gameplay.contacts.reset();

    const before = gameplay.rules.lastResult;

    gameplay.aim.direction.set(dir.x, 0, dir.z).normalize();

    await hush(() => gameplay.takeShotInstant(0.3));

    for (let frame = 0; frame < 900; frame += 1) {

        await hush(async () => gameplay.step(1 / 60));

        if (
            gameplay.rules.lastResult &&
            gameplay.rules.lastResult !== before
        ) {
            break;
        }

    }

    check("a ball struck straight at a pocket is detected as " +
        "pocketed",
        gameplay.rules.lastResult.pocketedBalls.includes(1),
        `potted ${JSON.stringify(
            gameplay.rules.lastResult.pocketedBalls
        )}`);

    gameplay.dispose();
}

// ------------------------------------------------------------
section("G. play is still 2D and still deterministic");
// ------------------------------------------------------------

for (const [name, M] of Object.entries(results)) {

    check(`${name}: balls stay in the cloth plane`,
        M && M.maxYDrift < 1e-6,
        M ? `max drift ${M.maxYDrift.toExponential(2)}` : "");

}

{
    const a = await simulate(SHOTS.breakShot);
    const b = await simulate(SHOTS.breakShot);

    check("same shot twice gives identical final positions",
        a && b && a.fingerprint === b.fingerprint);

    check("same shot twice settles on the same frame",
        a && b && a.settledFrame === b.settledFrame,
        a && b ? `${a.settledFrame} vs ${b.settledFrame}` : "");

    check("same shot twice pots the same balls",
        a && b && a.pocketed === b.pocketed);
}

// ------------------------------------------------------------

console.log("\n  measured summary");
console.log("    shot        max|w|   clothImp   ballImp  " +
    "cushImp  relaunch  settle  pot");

for (const [name, M] of Object.entries(results)) {

    if (!M) {
        continue;
    }

    console.log(
        `    ${name.padEnd(11)} ` +
        `${f(M.maxSpin, 1).padStart(7)} ` +
        `${String(M.maxClothImpulse).padStart(9)} ` +
        `${f(M.maxBallImpulse, 3).padStart(9)} ` +
        `${f(M.maxCushionImpulse, 2).padStart(7)} ` +
        `${String(M.relaunches.length).padStart(9)} ` +
        `${String(M.settledFrame).padStart(7)} ` +
        `${String(M.pocketed).padStart(4)}`);

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
