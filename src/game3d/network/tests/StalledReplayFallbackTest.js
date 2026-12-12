// ============================================================
// STALLED REPLAY FALLBACK TEST - CHECKPOINT 10
// ============================================================
//
// The second half of the clock-domain fix.
//
// Feeding TurnController simulated time stops it force-completing
// a shot that has barely started - but it also removes the only
// thing that bounded a replay in REAL time. On a device that
// cannot simulate fast enough, an 8-second break would take
// minutes to play out, with the authoritative answer already sat
// in _pendingServerResult the whole time.
//
// _abandonStalledReplay() closes that: in a NETWORK match, once a
// held server result has been waiting MAX_SHOT_TIME of real time,
// the cosmetic replay is abandoned and the authoritative result
// applied.
//
// The property that matters is what it does NOT do. It must not
// route through TurnController._completeShot(), because that
// fires onShotComplete, which calls rules.evaluate() - and
// evaluating a truncated replay is exactly what produced fouls
// the server never reported.
//
// Run: node src/game3d/network/tests/StalledReplayFallbackTest.js

import * as THREE from "three";

import GameplayScene, { REPLAY_LAG_GRACE_MS } from "../../gameplay/GameplayScene.js";
import { TurnClock } from "../TurnClock.js";
import { SHOT_STATE, MAX_SHOT_TIME } from "../../gameplay/TurnController3D.js";

const noopListeners = () => ({
    addEventListener() {}, removeEventListener() {}
});

const domElement = {
    ...noopListeners(),
    getBoundingClientRect: () => ({
        left: 0, top: 0, width: 800, height: 600
    })
};

const quiet = {
    log: console.log, warn: console.warn, error: console.error
};

function hush(fn) {
    console.log = () => {};
    console.warn = () => {};
    console.error = () => {};
    try {
        return fn();
    } finally {
        console.log = quiet.log;
        console.warn = quiet.warn;
        console.error = quiet.error;
    }
}

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        quiet.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        quiet.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

async function makeScene() {
    globalThis.window = noopListeners();
    try {
        return await GameplayScene.create({
            scene: new THREE.Scene(),
            camera: new THREE.PerspectiveCamera(50, 4 / 3, 0.1, 100),
            domElement
        });
    } finally {
        delete globalThis.window;
    }
}

/**
 * A minimal stand-in for PoolNetworkAdapter - enough that
 * isNetworkMatch is true and localPlayerId resolves. No socket,
 * no protocol; this test never sends anything.
 */
function fakeAdapter(localPlayerId = "userA") {
    return {
        matchId: "m1",
        localPlayerId,
        currentPlayerId: localPlayerId,
        connected: true,
        shotInProgress: false,
        pendingShot: null,
        lastServerResult: null,
        maxReconciliationError: 0,
        isAuthoritative: () => true,
        canShoot: () => true,
        emitted: []
    };
}

/** An authoritative result the server would have sent. */
function serverResult(scene, overrides = {}) {

    const balls = [];
    let cueBall = null;

    for (const ball of scene.rack.balls) {

        if (!ball.body) {
            continue;
        }

        const p = ball.getPosition();
        const q = ball.body.rotation();

        const row = {
            id: ball.number,
            x: p.x, y: p.y, z: p.z,
            qx: q.x, qy: q.y, qz: q.z, qw: q.w
        };

        if (ball === scene.rack.cueBall) {
            cueBall = row;
        } else {
            balls.push(row);
        }

    }

    return {
        serverShotId: 1,
        balls,
        cueBall,
        pocketedBalls: [],
        foul: false,
        legal: true,
        gameOver: false,
        ballInHand: false,
        nextPlayerId: "userB",
        ...overrides
    };

}

async function run() {

    quiet.log("\nSTALLED REPLAY FALLBACK\n");

    // ========================================================
    // A. offline is untouched
    // ========================================================
    {
        const scene = await hush(() => makeScene());
        const s = await scene;

        s.turn.state = SHOT_STATE.BALLS_MOVING;
        s._pendingServerResult = serverResult(s);

        // net is null => isNetworkMatch false.
        let abandoned = false;

        hush(() => {
            abandoned = s._abandonStalledReplay(MAX_SHOT_TIME * 2);
        });

        check(
            "A1 offline never abandons a replay",
            abandoned === false,
            `abandoned=${abandoned}`
        );

        check(
            "A2 and the held result is left alone",
            s._pendingServerResult !== null
        );
    }

    // ========================================================
    // B. network, but not yet past the bound
    // ========================================================
    {
        const s = await hush(() => makeScene());

        s.net = fakeAdapter();
        s.turn.state = SHOT_STATE.BALLS_MOVING;
        s._pendingServerResult = serverResult(s);

        let abandoned = false;

        hush(() => {
            abandoned = s._abandonStalledReplay(MAX_SHOT_TIME / 2);
        });

        check(
            "B1 does not fire before MAX_SHOT_TIME of real time",
            abandoned === false,
            `abandoned=${abandoned}`
        );

        check(
            "B2 the replay is still running",
            s.turn.state === SHOT_STATE.BALLS_MOVING
        );

        check(
            "B3 and the result is still held",
            s._pendingServerResult !== null
        );
    }

    // ========================================================
    // C. no held result means nothing to fall back to
    // ========================================================
    {
        const s = await hush(() => makeScene());

        s.net = fakeAdapter();
        s.turn.state = SHOT_STATE.BALLS_MOVING;
        s._pendingServerResult = null;

        let abandoned = false;

        hush(() => {
            abandoned = s._abandonStalledReplay(MAX_SHOT_TIME * 2);
        });

        check(
            "C1 never fires without an authoritative result",
            abandoned === false
        );

        check(
            "C2 and the wall clock does not accumulate",
            s._heldResultWallClock === 0,
            `held=${s._heldResultWallClock}`
        );
    }

    // ========================================================
    // D. THE FALLBACK - and what it must not do
    // ========================================================
    {
        const s = await hush(() => makeScene());

        s.net = fakeAdapter();

        // The tell-tale: if the fallback ever routes through
        // _completeShot(), this fires and the shot gets re-judged
        // from a truncated board.
        let onShotCompleteCalls = 0;
        const realOnShotComplete = s.turn.onShotComplete;

        s.turn.onShotComplete = (summary) => {
            onShotCompleteCalls += 1;
            if (realOnShotComplete) {
                realOnShotComplete(summary);
            }
        };

        let evaluateCalls = 0;
        const realEvaluate = s.rules.evaluate.bind(s.rules);

        s.rules.evaluate = (...args) => {
            evaluateCalls += 1;
            return realEvaluate(...args);
        };

        s.turn.state = SHOT_STATE.BALLS_MOVING;
        s.rules.beginShot();

        const result = serverResult(s);

        s._pendingServerResult = result;

        let abandoned = false;

        hush(() => {
            abandoned = s._abandonStalledReplay(MAX_SHOT_TIME + 1);
        });

        check(
            "D1 the replay is abandoned",
            abandoned === true
        );

        check(
            "D2 rules.evaluate() was NOT called",
            evaluateCalls === 0,
            `calls=${evaluateCalls}`
        );

        check(
            "D3 onShotComplete was NOT fired",
            onShotCompleteCalls === 0,
            `calls=${onShotCompleteCalls}`
        );

        check(
            "D4 the authoritative result was applied",
            s.lastServerResult === result ||
                s.lastReconciliation !== null,
            `lastReconciliation=${JSON.stringify(
                s.lastReconciliation)}`
        );

        check(
            "D5 the held result was consumed",
            s._pendingServerResult === null
        );

        check(
            "D6 the wall clock was reset",
            s._heldResultWallClock === 0
        );

        check(
            "D7 the visual shot is over",
            s.turn.state !== SHOT_STATE.BALLS_MOVING &&
                s.turn.state !== SHOT_STATE.SHOOTING,
            `state=${s.turn.state}`
        );

        check(
            "D8 the turn is ready for the authoritative next shot",
            s.turn.state === SHOT_STATE.AIMING,
            `state=${s.turn.state}`
        );

        check(
            "D9 no shot was emitted",
            s.net.emitted.length === 0 &&
                s.net.pendingShot === null,
            `emitted=${s.net.emitted.length}`
        );
    }

    // ========================================================
    // E. ballInHand follows the server, both ways
    // ========================================================
    {
        const s = await hush(() => makeScene());

        s.net = fakeAdapter("userA");
        s.turn.state = SHOT_STATE.BALLS_MOVING;

        // A locally-derived foul, as a truncated replay produces.
        s.rules.ballInHand = true;
        s.ballInHand.begin();

        check(
            "E0 precondition: local placement is active",
            s.ballInHand.active === true
        );

        s._pendingServerResult = serverResult(s, {
            ballInHand: false,
            foul: false,
            nextPlayerId: "userA"
        });

        hush(() => s._abandonStalledReplay(MAX_SHOT_TIME + 1));

        check(
            "E1 server says no ball-in-hand, so placement ends",
            s.ballInHand.active === false
        );

        check(
            "E2 and the local rules flag follows",
            s.rules.ballInHand === false
        );
    }

    {
        const s = await hush(() => makeScene());

        s.net = fakeAdapter("userA");
        s.turn.state = SHOT_STATE.BALLS_MOVING;

        s._pendingServerResult = serverResult(s, {
            ballInHand: true,
            foul: true,
            nextPlayerId: "userA"      // it is MY ball in hand
        });

        hush(() => s._abandonStalledReplay(MAX_SHOT_TIME + 1));

        check(
            "E3 server says ball-in-hand for me, so placement begins",
            s.ballInHand.active === true
        );

        check(
            "E4 and the local rules flag follows",
            s.rules.ballInHand === true
        );
    }

    {
        const s = await hush(() => makeScene());

        s.net = fakeAdapter("userA");
        s.turn.state = SHOT_STATE.BALLS_MOVING;

        s._pendingServerResult = serverResult(s, {
            ballInHand: true,
            foul: true,
            nextPlayerId: "userB"      // the OPPONENT's ball in hand
        });

        hush(() => s._abandonStalledReplay(MAX_SHOT_TIME + 1));

        check(
            "E5 the opponent's ball-in-hand does not open MY placement",
            s.ballInHand.active === false
        );
    }

    // ========================================================
    // F. the local verdict is never re-derived
    // ========================================================
    {
        const s = await hush(() => makeScene());

        s.net = fakeAdapter();
        s.turn.state = SHOT_STATE.BALLS_MOVING;
        s.rules.beginShot();

        // The direct guard: evaluate() must never run on this
        // path. D2 above asserts the same thing for the plain
        // fallback; here it protects the verdict specifically.
        let evaluateCalls = 0;
        const realEvaluate = s.rules.evaluate.bind(s.rules);

        s.rules.evaluate = (...args) => {
            evaluateCalls += 1;
            return realEvaluate(...args);
        };

        // Delivered through the REAL entry point rather than by
        // poking _pendingServerResult, because this section is
        // about what the client ends up holding.
        // _onServerShotResult records lastServerResult and then
        // defers into _pendingServerResult because the visual
        // shot is active - which is exactly the production
        // sequence the fallback exists to finish.
        const result = serverResult(s, { foul: false, legal: true });

        hush(() => s._onServerShotResult(result));

        check(
            "F0 precondition: the result was held, not applied",
            s._pendingServerResult === result,
            `pending=${s._pendingServerResult === result}`
        );

        hush(() => s._abandonStalledReplay(MAX_SHOT_TIME + 1));

        check(
            "F1 no local verdict was produced from the truncated " +
            "replay - rules.evaluate() never ran",
            evaluateCalls === 0,
            `evaluateCalls=${evaluateCalls}`
        );

        // ---- UPDATED BY CHECKPOINT 11B ----
        //
        // This used to assert rules.lastResult was left untouched,
        // which held only because nothing populated it on this
        // path. 11B made the server authoritative for the rules
        // state, so _applyServerResult now fills lastResult FROM
        // THE PAYLOAD.
        //
        // The claim being tested is unchanged - the verdict must
        // not come from the truncated local board - but it is now
        // checked positively rather than by absence, which is the
        // stronger form: it proves where the verdict came from,
        // not merely that one place did not produce it.
        check(
            "F1b the verdict the client holds came from the SERVER",
            s.rules.lastResult !== null &&
                s.rules.lastResult.foul === false &&
                s.rules.lastResult.legal === true,
            `lastResult=${JSON.stringify(s.rules.lastResult)}`
        );

        check(
            "F2 the server's verdict is what the client holds",
            s.lastServerResult &&
                s.lastServerResult.foul === false &&
                s.lastServerResult.legal === true
        );
    }

    // ========================================================
    // G. the next turn's clock is running (2026-12-07)
    // ========================================================
    //
    // The server starts the next turn when ITS run of the shot
    // ends. A device replaying in slow motion must not spend that
    // turn watching: once the next turn's clock has run past
    // REPLAY_LAG_GRACE_MS, the replay is skipped - well before the
    // 30-second backstop.
    {
        let now = 1_000_000;
        const clockNow = () => now;

        const held = async (clockAt, remainingWithinTurn) => {
            const s = await hush(() => makeScene());
            s.net = fakeAdapter();
            s.net.turnClock = new TurnClock({ now: clockNow });
            s.turn.state = SHOT_STATE.BALLS_MOVING;
            // The result arrives and is held (the replay runs on).
            now = 1_000_000;
            const realNow = Date.now;
            Date.now = () => now;
            try {
                s._receiveAuthoritativeState(serverResult(s, { serverShotSequence: 1 }));
            } finally {
                Date.now = realNow;
            }
            // The turn change, with the next turn's 30 seconds plus
            // the replay allowance, received at `clockAt`.
            now = clockAt;
            s.net.turnClock.apply({ turnDeadline: 50_000 + 30_000 + 4_000, serverNow: 50_000, turnWindowMs: 30_000 });
            // Time passes on this device.
            now = clockAt + 4_000 + (30_000 - remainingWithinTurn);
            return s;
        };

        const lagging = await held(1_000_000, 30_000 - REPLAY_LAG_GRACE_MS - 500);
        check("G0 the held result exists and the clock is the next turn's",
            lagging._pendingServerResult !== null && lagging.net.turnClock.isRunning());

        let abandoned = false;
        hush(() => { abandoned = lagging._abandonStalledReplay(1 / 60); });

        check("G1 a replay still running 2 s into the next turn is skipped",
            abandoned === true && lagging._pendingServerResult === null,
            `abandoned=${abandoned}`);

        const keeping = await held(1_000_000, 30_000 - REPLAY_LAG_GRACE_MS + 500);
        abandoned = false;
        hush(() => { abandoned = keeping._abandonStalledReplay(1 / 60); });

        check("G2 but not inside the grace - a device that keeps up is untouched",
            abandoned === false && keeping._pendingServerResult !== null);

        // A clock from BEFORE the result: the shooter's own turn,
        // with a few seconds left. It says nothing about the next.
        const stale = await held(999_000, 5_000);
        abandoned = false;
        hush(() => { abandoned = stale._abandonStalledReplay(1 / 60); });

        check("G3 the shooter's old clock never skips a replay",
            abandoned === false && stale._pendingServerResult !== null);

        // No clock at all (offline-like adapters, older servers).
        const none = await hush(() => makeScene());
        none.net = fakeAdapter();
        none.turn.state = SHOT_STATE.BALLS_MOVING;
        none._pendingServerResult = serverResult(none);
        abandoned = false;
        hush(() => { abandoned = none._abandonStalledReplay(1 / 60); });

        check("G4 without a turn clock only the 30-second backstop applies",
            abandoned === false);
    }

    quiet.log(`\n${passed} passed, ${failed} failed\n`);

    process.exit(failed === 0 ? 0 : 1);

}

run().catch((e) => {
    console.log = quiet.log;
    console.warn = quiet.warn;
    console.error = quiet.error;
    console.error(e);
    process.exit(1);
});
