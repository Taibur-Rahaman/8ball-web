// ============================================================
// SHOOTING WATCHDOG (P0 deadlock fix 4a)
// ============================================================
//
// SHOOTING is entered by beginShot() and left only when cue
// contact calls ballsStruck(). If contact never lands -
// executeShot() returned null because power was overwritten
// mid-stroke, a rejection reset the shot, hasFired was already
// true - update() used to watch only BALLS_MOVING and ready()
// promotes only from WAITING / SHOT_COMPLETE, so the machine
// stayed in SHOOTING forever and canAim() stayed false: a
// deadlock short of leaving the game.
//
// The watchdog recovers SHOOTING to AIMING after
// MAX_SHOOTING_TIME of simulated time and fires the optional
// onShootingTimeout scene hook (shot.reset()). A normal stroke
// (~0.435s) must never trip it, and the BALLS_MOVING watchdog
// (MAX_SHOT_TIME) must behave exactly as before.
//
// Run: node src/game3d/tests/ShootingWatchdogTest.js

import TurnController3D, {
    SHOT_STATE,
    MAX_SHOOTING_TIME,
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

function makeTurn() {

    const turn = new TurnController3D(
        { balls: [] },
        {
            beginShot() {},
            isPocketed: () => false,
            isAnimating: () => false,
            hasPendingAnimation: () => false,
            completeShot: () => ({ potted: [], scratched: false })
        }
    );

    turn.ready();
    turn.beginPowering();

    return turn;

}

console.log("\nSHOOTING WATCHDOG\n");

// A normal stroke never trips it, and contact still wins.
{
    const turn = makeTurn();
    let timeouts = 0;
    turn.onShootingTimeout = () => { timeouts += 1; };

    check("A1 beginShot enters SHOOTING",
        turn.beginShot() === true &&
        turn.getState() === SHOT_STATE.SHOOTING);

    // The full ~0.435s stroke, in frame-sized steps.
    for (let t = 0; t < 0.435; t += 1 / 60) {
        turn.update(1 / 60);
    }

    check("A2 a normal stroke does not trip the watchdog",
        turn.getState() === SHOT_STATE.SHOOTING && timeouts === 0,
        `state=${turn.getState()}`);

    turn.ballsStruck();

    check("A3 cue contact still moves to BALLS_MOVING",
        turn.getState() === SHOT_STATE.BALLS_MOVING);

    // Well past MAX_SHOOTING_TIME in BALLS_MOVING: the shooting
    // watchdog must not fire there (balls are resting here, so
    // the shot settles via REST_STABLE_TIME instead).
    turn.update(MAX_SHOOTING_TIME + 1);

    check("A4 no shooting timeout once balls are moving",
        timeouts === 0 &&
        turn.getState() === SHOT_STATE.AIMING,
        `state=${turn.getState()}`);
}

// The stranded stroke recovers.
{
    const turn = makeTurn();
    const seen = [];
    turn.onStateChange = (next) => seen.push(next);
    let timeouts = 0;
    let stateAtCallback = null;
    turn.onShootingTimeout = () => {
        timeouts += 1;
        stateAtCallback = turn.getState();
    };

    turn.beginShot();

    // Just short of the bound: still SHOOTING.
    turn.update(MAX_SHOOTING_TIME - 0.01);

    check("B1 still SHOOTING just inside the bound",
        turn.getState() === SHOT_STATE.SHOOTING &&
        turn.canAim() === false);

    turn.update(0.02);

    check("B2 watchdog recovers to AIMING past the bound",
        turn.getState() === SHOT_STATE.AIMING &&
        turn.canAim() === true,
        `state=${turn.getState()}`);

    check("B3 onShootingTimeout fired once, state already AIMING",
        timeouts === 1 &&
        stateAtCallback === SHOT_STATE.AIMING);

    check("B4 recovery is a real state change",
        seen[seen.length - 1] === SHOT_STATE.AIMING);

    check("B5 no shot was counted or completed",
        turn.shotCount === 0 && turn.lastSummary === null);

    // And the machine is playable again end to end.
    turn.beginPowering();
    check("B6 a fresh stroke can start after recovery",
        turn.beginShot() === true &&
        turn.getState() === SHOT_STATE.SHOOTING);

    turn.ballsStruck();
    check("B7 and can be struck",
        turn.getState() === SHOT_STATE.BALLS_MOVING &&
        turn.shotCount === 1);
}

// Recovery works with no scene hook installed (safe default),
// and a throwing hook cannot re-strand the machine.
{
    const turn = makeTurn();
    turn.beginShot();
    turn.update(MAX_SHOOTING_TIME + 0.1);

    check("C1 recovers with onShootingTimeout null",
        turn.getState() === SHOT_STATE.AIMING);

    const turn2 = makeTurn();
    turn2.onShootingTimeout = () => {
        throw new Error("scene hook blew up");
    };
    turn2.beginShot();

    let threw = false;
    try {
        turn2.update(MAX_SHOOTING_TIME + 0.1);
    } catch {
        threw = true;
    }

    check("C2 a throwing hook still leaves AIMING",
        threw === true &&
        turn2.getState() === SHOT_STATE.AIMING &&
        turn2.canAim() === true);
}

// reset() clears the shooting timer: a later stroke gets the
// full bound, not the leftover.
{
    const turn = makeTurn();
    turn.beginShot();
    turn.update(MAX_SHOOTING_TIME - 0.01);
    turn.reset();
    turn.ready();
    turn.beginPowering();
    turn.beginShot();
    turn.update(MAX_SHOOTING_TIME - 0.01);

    check("D1 reset() gives the next stroke the full bound",
        turn.getState() === SHOT_STATE.SHOOTING);
}

// BALLS_MOVING watchdog unchanged: force-complete at
// MAX_SHOT_TIME when balls never rest.
//
// Re-baselined 2026-12-14 (P1 settle): the empty fake rack now
// also satisfies the creep tier (fastest speed 0 < CREEP_SPEED),
// so it settles on the first update instead of reaching the
// watchdog. Stub _fastestBall above the creep tier so this
// section still exercises the watchdog itself; the creep exit
// has its own suite (SettleSnapStopTest).
{
    const turn = makeTurn();
    turn._allBallsResting = () => false;
    turn._fastestBall = () => ({ ball: null, speed: 1 });
    turn.beginShot();
    turn.ballsStruck();

    turn.update(MAX_SHOT_TIME - 0.01);
    const before = turn.getState();
    turn.update(0.02);

    check("E1 BALLS_MOVING still force-completes at MAX_SHOT_TIME",
        before === SHOT_STATE.BALLS_MOVING &&
        turn.getState() === SHOT_STATE.AIMING &&
        turn.lastSummary !== null,
        `before=${before} after=${turn.getState()}`);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
