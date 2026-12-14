// ============================================================
// SETTLE SNAP-STOP + CREEP TIER (P1, 2026-12-14)
// ============================================================
//
// Settle used to have one tier - every ball below REST_SPEED
// for REST_STABLE_TIME, or the 30s watchdog force-completing
// on a moving table - and _completeShot() zeroed nothing, so
// residual velocity/spin survived settle and diverged between
// server and clients (physics investigation, issue 5). The
// rest timer also reset for the whole pocket-drop animation,
// adding up to ~0.58s of dead time after the balls stopped.
//
// Now: a creep tier (every ball below CREEP_SPEED sustained
// CREEP_TIME settles), snap-stop of every in-play ball inside
// _completeShot() before the callback, and the rest timer
// accumulates during the drop animation (the animation gates
// only the settle itself).
//
// Run: node src/game3d/tests/SettleSnapStopTest.js

import TurnController3D, {
    SHOT_STATE,
    REST_STABLE_TIME,
    CREEP_SPEED,
    CREEP_TIME,
    MAX_SHOT_TIME
} from "../gameplay/TurnController3D.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
        return;
    }
    failed += 1;
    console.log(`  FAIL  ${name}${detail ? `  ${detail}` : ""}`);
}

function fakeBall(number, speed) {

    return {
        number,
        speed,
        spin: { x: 3, y: 40, z: -2 },
        stopped: 0,
        getSpeed() { return this.speed; },
        isResting() { return this.speed < 0.02; },
        getAngularVelocity() { return this.spin; },
        stop() {
            this.stopped += 1;
            this.speed = 0;
            this.spin = { x: 0, y: 0, z: 0 };
        }
    };

}

function makeTurn(balls, pockets = {}) {

    const turn = new TurnController3D(
        { balls },
        {
            beginShot() {},
            isPocketed: () => false,
            isAnimating: () => false,
            hasPendingAnimation: () => false,
            completeShot: () => ({ potted: [], scratched: false }),
            ...pockets
        }
    );

    turn.ready();
    turn.beginPowering();
    turn.beginShot();
    turn.ballsStruck();

    return turn;

}

console.log("\nSETTLE SNAP-STOP + CREEP TIER\n");

// A. Creep tier: sustained near-stillness above REST_SPEED
// settles at CREEP_TIME instead of holding to the watchdog,
// and the residue is snap-stopped.
{
    const ball = fakeBall(7, 0.03);
    const turn = makeTurn([ball]);

    turn.update(CREEP_TIME - 0.01);

    check("A1 creep does not settle early",
        turn.getState() === SHOT_STATE.BALLS_MOVING);

    turn.update(0.02);

    check("A2 creep settles at CREEP_TIME",
        turn.getState() === SHOT_STATE.AIMING &&
        turn.lastSummary !== null,
        `state=${turn.getState()}`);

    check("A3 creep residue snap-stopped (velocity + spin zero)",
        ball.stopped === 1 &&
        ball.speed === 0 &&
        ball.spin.y === 0);
}

// B. Above the creep tier nothing settles early.
{
    const ball = fakeBall(3, CREEP_SPEED + 0.05);
    const turn = makeTurn([ball]);

    turn.update(CREEP_TIME + 1);

    check("B1 motion above CREEP_SPEED does not creep-settle",
        turn.getState() === SHOT_STATE.BALLS_MOVING &&
        ball.stopped === 0);
}

// C. Rest timer accumulates during the drop animation: balls
// still for longer than REST_STABLE_TIME while a drop plays
// settle the moment the animation clears, with no second
// stability window stacked behind it.
{
    let animationPending = true;
    const ball = fakeBall(0, 0);
    const turn = makeTurn([ball], {
        hasPendingAnimation: () => animationPending
    });

    turn.update(REST_STABLE_TIME + 0.3);

    check("C1 drop animation still gates the settle itself",
        turn.getState() === SHOT_STATE.BALLS_MOVING);

    animationPending = false;
    turn.update(1 / 60);

    check("C2 settles immediately once the drop clears",
        turn.getState() === SHOT_STATE.AIMING,
        `state=${turn.getState()}`);
}

// D. Normal rest settle snap-stops spin too - settle used to
// ignore spin entirely, leaving balls turning in place.
{
    const ball = fakeBall(9, 0.01);
    const turn = makeTurn([ball]);

    turn.update(REST_STABLE_TIME + 0.01);

    check("D1 rest settle snap-stops residual spin",
        turn.getState() === SHOT_STATE.AIMING &&
        ball.stopped === 1 &&
        ball.spin.x === 0 && ball.spin.y === 0 &&
        ball.spin.z === 0);
}

// E. Force-complete also snap-stops: the next shot must never
// be taken into moving balls.
{
    const ball = fakeBall(1, 0.5);
    const turn = makeTurn([ball]);

    const warn = console.warn;
    console.warn = () => {};
    turn.update(MAX_SHOT_TIME + 0.01);
    console.warn = warn;

    check("E1 watchdog force-complete snap-stops the table",
        turn.getState() === SHOT_STATE.AIMING &&
        ball.stopped === 1 &&
        ball.speed === 0);
}

// F. Pocketed/animating balls are not snap-stopped (they have
// no body to stop) and do not hold the creep tier open.
{
    const live = fakeBall(2, 0.03);
    const gone = fakeBall(8, 5);
    const turn = makeTurn([live, gone], {
        isPocketed: (b) => b.number === 8
    });

    turn.update(CREEP_TIME + 0.01);

    check("F1 pocketed ball neither blocks creep nor is stopped",
        turn.getState() === SHOT_STATE.AIMING &&
        live.stopped === 1 &&
        gone.stopped === 0);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
