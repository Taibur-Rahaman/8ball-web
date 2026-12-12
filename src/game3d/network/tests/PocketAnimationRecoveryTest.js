// ============================================================
// POCKET ANIMATION RECOVERY TEST - CP38
// ============================================================
//
// A drop that is no longer happening.
//
// ---- WHAT WAS WRONG (CP35 finding A3) ----
//
// PocketController.animating is per-frame state with no timer and
// no callback, cleared only when the drop finishes or when the
// whole controller is reset. Authoritative reconciliation cleared
// neither: applyAuthoritativeState() would resurrect a ball the
// server still had in play, and the ball's stale drop record
// survived. When that drop later reached t >= 1, updateAnimation()
// hid the mesh and added the ball to `pocketed` - a ball the
// server says is on the table.
//
// And before it got that far, isAnimating(ball) read true, which
// eight production modules take to mean "skip this ball": the
// rolling model, rest detection, off-table detection, mesh
// syncing, ball-in-hand placement. So the ball was not merely
// drawn wrongly, it was outside the simulation.
//
// ---- WHY IT MATTERS NOW ----
//
// CP37 made it reachable immediately. Recovery from a post-accept
// rejection applies authoritative state DURING a live replay,
// where drops are in flight; before that the only path was
// _abandonStalledReplay, behind a 30-second stall.
//
// ---- THE RULE UNDER TEST ----
//
//   the server has this ball IN PLAY  ->  it has no drop
//   the server has this ball POCKETED ->  its drop is untouched
//
// Section D is the one that would have been missed by the obvious
// narrower rule ("cancel for resurrected balls"), because the
// resurrect branch keys on `!ball.body` and a scratched cue ball
// keeps its body.
//
// Run: node src/game3d/network/tests/PocketAnimationRecoveryTest.js

import * as THREE from "three";

import GameplayScene from "../../gameplay/GameplayScene.js";
import PoolMatchState from "../../../../server/game/PoolMatchState.js";
import { SHOT_STATE } from "../../gameplay/TurnController3D.js";
import { POCKET_DROP } from "../../gameplay/PocketController.js";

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

function section(title) {
    quiet.log(`\n--- ${title} ---`);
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

function fakeAdapter() {
    return {
        matchId: "m1",
        localPlayerId: "userA",
        currentPlayerId: "userA",
        connected: true,
        shotInProgress: false,
        pendingShot: null,
        lastServerResult: null,
        maxReconciliationError: 0,
        isAuthoritative: () => true,
        canShoot: () => true
    };
}

/**
 * The exact record _beginDrop builds, without going through the
 * physics - so a drop can be put in flight for any ball at will.
 */
function stageDrop(scene, ball) {

    scene.pockets.animating.set(ball, {
        ball,
        elapsed: 0,
        fromX: 0,
        fromZ: 0,
        toX: 2.4,
        toZ: 4.8,
        index: 5,
        isCueBall: ball.isCueBall
    });

    return ball;

}

/** Advances animations past the end of a drop. */
function finishDrops(scene) {
    hush(() => scene.pockets.updateAnimation(
        POCKET_DROP.DURATION + 0.1));
}

async function run() {

    quiet.log("\nPOCKET ANIMATION RECOVERY (CP38)");

    // A real authoritative snapshot: every ball in play.
    const match = await hush(
        () => PoolMatchState.create("cp38", ["userA", "userB"]));

    const SNAPSHOT = match.toSyncState();

    check("S0 the fixture has every ball in play",
        SNAPSHOT.balls.length + (SNAPSHOT.cueBall ? 1 : 0) === 16,
        `balls=${SNAPSHOT.balls.length}`);

    // ========================================================
    section("A/B/C/D. a stale drop is cancelled");
    // ========================================================
    {
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        const ball = s.rack.balls.find(
            (b) => !b.isCueBall && b.body);

        stageDrop(s, ball);

        check("A1 the ball has a drop in flight",
            s.pockets.isAnimating(ball) === true);

        check("B1 the authoritative state has it IN PLAY",
            SNAPSHOT.balls.some((b) => b.id === ball.number));

        hush(() => s.applyAuthoritativeState(SNAPSHOT));

        check("C1 applying authoritative state cancels the drop",
            s.pockets.isAnimating(ball) === false);

        check("D1 and does NOT mark it pocketed",
            s.pockets.isPocketed(ball) === false);

        check("D2 the ball is visible and still simulated",
            ball.mesh.visible === true && Boolean(ball.body));
    }

    {
        // THE CONSEQUENCE. Finishing the abandoned drop afterwards
        // must be inert - this is the assertion that describes the
        // actual harm, not just the bookkeeping.
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        const ball = s.rack.balls.find(
            (b) => !b.isCueBall && b.body);

        stageDrop(s, ball);

        hush(() => s.applyAuthoritativeState(SNAPSHOT));

        finishDrops(s);

        check(
            "E1 the abandoned drop cannot pocket the ball later",
            s.pockets.isPocketed(ball) === false);

        check("E2 nor hide it",
            ball.mesh.visible === true);

        check("E3 and it is not animating either",
            s.pockets.isAnimating(ball) === false);
    }

    {
        // ---- THE CUE BALL: what the narrow rule would miss ----
        //
        // A scratched cue ball KEEPS its body - PocketController
        // parks it rather than destroying it - so `!ball.body` is
        // false and a "cancel only what we resurrect" rule would
        // never have touched it.
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        const cue = s.rack.cueBall;

        s.pockets.cueBallScratched = true;
        stageDrop(s, cue);

        check("D3 the cue ball is mid-drop AND still has a body",
            s.pockets.isAnimating(cue) === true &&
            Boolean(cue.body),
            "the resurrect branch would never see it");

        hush(() => s.applyAuthoritativeState(SNAPSHOT));

        check("D4 its stale drop is cancelled too",
            s.pockets.isAnimating(cue) === false);

        finishDrops(s);

        check("D5 and cannot hide the cue ball afterwards",
            cue.mesh.visible === true);
    }

    // ========================================================
    section("F. the ball ends in the authoritative state");
    // ========================================================
    {
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        const ball = s.rack.balls.find(
            (b) => !b.isCueBall && b.body);

        const target = SNAPSHOT.balls.find(
            (b) => b.id === ball.number);

        // Somewhere it definitely is not.
        ball.setPosition(target.x + 1.5, target.z + 1.5);

        stageDrop(s, ball);

        hush(() => s.applyAuthoritativeState(SNAPSHOT));

        const p = ball.getPosition();

        check("F1 the ball is at the authoritative position",
            Math.hypot(p.x - target.x, p.z - target.z) < 1e-6,
            `dx=${p.x - target.x} dz=${p.z - target.z}`);

        check("F2 at rest",
            ball.getSpeed() < 1e-9);

        check("F3 in play, not animating, not pocketed",
            Boolean(ball.body) &&
            s.pockets.isAnimating(ball) === false &&
            s.pockets.isPocketed(ball) === false);

        check("F4 and the collider is indexed for pocket detection",
            s.pockets.ballsByCollider.get(
                ball.collider.handle) === ball);
    }

    // ========================================================
    section("G. a legitimate drop is NOT cancelled");
    // ========================================================
    //
    // Requirement 7. A ball the server still has POCKETED takes the
    // `!server` branch and must be left completely alone, or every
    // real pot would be interrupted by the next reconciliation.
    {
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        const ball = s.rack.balls.find(
            (b) => !b.isCueBall && b.body);

        // The server has potted it: absent from the snapshot.
        const potted = {
            ...SNAPSHOT,
            balls: SNAPSHOT.balls.filter(
                (b) => b.id !== ball.number)
        };

        stageDrop(s, ball);

        hush(() => s.applyAuthoritativeState(potted));

        check(
            "G1 a drop for a still-pocketed ball SURVIVES " +
            "reconciliation",
            s.pockets.isAnimating(ball) === true);

        finishDrops(s);

        check("G2 and completes normally into pocketed",
            s.pockets.isPocketed(ball) === true &&
            s.pockets.isAnimating(ball) === false);

        check("G3 with the mesh hidden, as a real pot",
            ball.mesh.visible === false);
    }

    // ========================================================
    section("H. idempotence and the bare API");
    // ========================================================
    {
        const s = await hush(() => makeScene());

        const ball = s.rack.balls.find(
            (b) => !b.isCueBall && b.body);

        check("H1 cancelling with no drop in flight is a no-op",
            s.pockets.cancelAnimation(ball) === false);

        stageDrop(s, ball);

        check("H2 the first cancel reports that it did something",
            s.pockets.cancelAnimation(ball) === true);

        check("H3 the second reports that it did not",
            s.pockets.cancelAnimation(ball) === false);

        check("H4 and the state is the same either way",
            s.pockets.isAnimating(ball) === false &&
            s.pockets.isPocketed(ball) === false);

        // Applying authoritative state twice must also be safe.
        stageDrop(s, ball);

        hush(() => s.applyAuthoritativeState(SNAPSHOT));
        hush(() => s.applyAuthoritativeState(SNAPSHOT));

        check("H5 applying the same state twice is stable",
            s.pockets.isAnimating(ball) === false &&
            s.pockets.isPocketed(ball) === false &&
            Boolean(ball.body));
    }

    {
        // It must not manufacture a pot event: onPocket reaches
        // GameRules, and a cancelled drop is not a pot.
        const s = await hush(() => makeScene());

        const ball = s.rack.balls.find(
            (b) => !b.isCueBall && b.body);

        let events = 0;
        s.pockets.onPocket = () => { events += 1; };

        stageDrop(s, ball);

        s.pockets.cancelAnimation(ball);

        check("H6 cancelling emits no pocket event",
            events === 0);

        check("H7 and does not touch the per-shot potted list",
            s.pockets.pottedThisShot.length === 0);
    }

    // ========================================================
    section("I. normal pocket behaviour is unchanged");
    // ========================================================
    {
        const s = await hush(() => makeScene());

        const ball = s.rack.balls.find(
            (b) => !b.isCueBall && b.body);

        const pocket = s.physicsWorld.colliders.pockets[5];

        let event = null;
        s.pockets.onPocket = (e) => { event = e; };

        s.pockets.beginShot();

        hush(() => s.pockets._beginDrop(ball, pocket));

        check("I1 a real pot reports the pocket that caught it",
            event && event.number === ball.number &&
            event.pocketIndex === pocket.index);

        check("I2 the ball is animating and its body is gone",
            s.pockets.isAnimating(ball) === true &&
            ball.body === null);

        check("I3 and it is on the per-shot potted list",
            s.pockets.pottedThisShot.includes(ball.number));

        finishDrops(s);

        check("I4 the drop completes into pocketed",
            s.pockets.isPocketed(ball) === true &&
            s.pockets.isAnimating(ball) === false);

        check("I5 with the mesh hidden",
            ball.mesh.visible === false);
    }

    // ========================================================
    section("J. cue-ball scratch is unchanged");
    // ========================================================
    {
        const s = await hush(() => makeScene());

        const cue = s.rack.cueBall;
        const pocket = s.physicsWorld.colliders.pockets[0];

        s.pockets.beginShot();

        check("J0 no scratch yet",
            s.pockets.cueBallScratched === false);

        hush(() => s.pockets._beginDrop(cue, pocket));

        check("J1 the scratch is recorded",
            s.pockets.cueBallScratched === true);

        check("J2 the cue keeps its body and is parked far out",
            Boolean(cue.body) &&
            Math.abs(cue.getPosition().x) > 100);

        check("J3 it is animating",
            s.pockets.isAnimating(cue) === true);

        finishDrops(s);

        check(
            "J4 the drop ends WITHOUT adding the cue to pocketed - " +
            "it comes back",
            s.pockets.isPocketed(cue) === false &&
            s.pockets.isAnimating(cue) === false);

        const summary = s.pockets.completeShot();

        check("J5 completeShot reports the scratch",
            summary.scratched === true);

        check("J6 and respots the cue ball on the table",
            Math.abs(cue.getPosition().x) < 100 &&
            cue.mesh.visible === true);
    }

    // ========================================================
    section("K. through the real recovery path");
    // ========================================================
    //
    // The end-to-end shape CP37 opened: a live replay, a drop in
    // flight, and a post-accept rejection carrying the board.
    {
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        s.rules.beginShot();
        s.turn.state = SHOT_STATE.BALLS_MOVING;

        const ball = s.rack.balls.find(
            (b) => !b.isCueBall && b.body);

        stageDrop(s, ball);

        hush(() => s._onShotRejected({
            clientShotId: "shot-1",
            reason: "SIMULATION_FAILED",
            state: SNAPSHOT
        }));

        check("K1 the replay was abandoned",
            s.turn.getState() === SHOT_STATE.AIMING);

        check("K2 and the stale drop went with it",
            s.pockets.isAnimating(ball) === false);

        finishDrops(s);

        check("K3 which cannot pocket the ball afterwards",
            s.pockets.isPocketed(ball) === false &&
            ball.mesh.visible === true);
    }

    match.simulation.dispose();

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
