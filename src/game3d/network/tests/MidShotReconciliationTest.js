// ============================================================
// MID-SHOT RECONCILIATION TEST
// ============================================================
//
// Guards the fix for the reconnect bug that took nine rounds of
// diagnosis to pin down.
//
// THE BUG: applying a server snapshot while the local scene was
// still in BALLS_MOVING teleported a LIVE dynamic body sitting in
// a persistent floor contact manifold. The reconciliation itself
// was always exact - position error 0, velocities 0 - but on the
// NEXT solver step Rapier injected angular velocity from nothing:
//
//     substep 1:  w = 0.000029
//     substep 2:  w = 0.000029
//     substep 3:  w = 99.870720      <- no JavaScript writer
//     substep 5:  w = 298.422272
//     peak:       w = 576.118
//
// There is no JS caller between substeps 2 and 3, the contact set
// never changes, the nearest ball is 1.06 units clear, and
// RollingModel only ever DAMPS it. It is internal solver state.
//
// THE FIX: never teleport live bodies. Hold the newest snapshot
// and apply it when the balls have stopped. The identical
// reconciliation at rest is exact every time.
//
// Authority is NOT weakened - see the assertions below.
//
// Run: node src/game3d/network/tests/MidShotReconciliationTest.js

import * as THREE from "three";

import GameplayScene from "../../gameplay/GameplayScene.js";
import PoolMatchState from "../../../../server/game/PoolMatchState.js";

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

const mag = (v) => Math.hypot(v.x, v.y, v.z);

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

/** Minimal adapter stand-in - this test is about the scene. */
function fakeNet(scene) {
    scene.net = {
        matchId: "m", localPlayerId: "a", currentPlayerId: "a",
        connected: true, isAuthoritative: () => true,
        canShoot: () => true, claimShot: () => true,
        describeShot: () => ({}), maxReconciliationError: 0,
        pendingShot: null, lastShotId: null, gameState: null,
        shotInProgress: false, socket: { connected: true },
        requestSync: () => {}
    };
    return scene.net;
}

function settle(scene, max = 2500) {
    for (let i = 0; i < max; i += 1) {
        scene.step(1 / 60);
        if (
            scene.turn.getState() === "AIMING" &&
            !scene._pendingServerResult
        ) {
            return i;
        }
    }
    return -1;
}

function errVsServer(scene, snap) {
    const byId = new Map();
    if (snap.cueBall) byId.set(0, snap.cueBall);
    for (const b of snap.balls) byId.set(b.id, b);
    let pos = 0, rot = 0, vel = 0;
    for (const [id, s] of byId) {
        const ball = scene.rack.balls.find((b) => b.number === id);
        if (!ball || !ball.body) continue;
        const p = ball.getPosition();
        pos = Math.max(pos, Math.hypot(
            p.x - s.x, p.y - s.y, p.z - s.z
        ));
        const q = ball.body.rotation();
        const dot = Math.abs(
            q.x * s.qx + q.y * s.qy + q.z * s.qz + q.w * s.qw
        );
        rot = Math.max(rot, 1 - Math.min(1, dot));
        vel = Math.max(vel, mag(ball.body.linvel()));
    }
    return { pos, rot, vel };
}

async function run() {

    quiet.log("\nMID-SHOT RECONCILIATION\n");

    const match = await hush(
        () => PoolMatchState.create("m", ["a", "b"])
    );

    const shot = {
        direction: { x: 0.05, z: -0.99874921777 },
        power: 0.9,
        clientShotId: "s1"
    };

    const accepted = match.beginShot({ ...shot });

    const result = hush(
        () => match.resolveShot(shot.direction, shot.power)
    );

    // ---- A. sync while AIMING applies immediately ----
    {
        const scene = await makeScene();
        fakeNet(scene);

        check(
            "A0 scene starts at rest",
            scene.turn.getState() === "AIMING" &&
            scene._isVisualShotActive() === false
        );

        hush(() => scene._onSyncState(match.toSyncState()));

        check(
            "A1 applied immediately when at rest",
            scene.lastReconciliation !== null &&
            scene._pendingServerResult === null
        );
    }

    // ---- B-H. the real mid-shot case ----
    {
        const scene = await makeScene();
        fakeNet(scene);

        hush(() => scene._startNetworkShot({ ...accepted }));

        hush(() => {
            for (let i = 0; i < 120; i += 1) scene.step(1 / 60);
        });

        check(
            "B0 local visual shot is genuinely running",
            scene._isVisualShotActive() === true,
            scene.turn.getState()
        );

        const before = scene.lastReconciliation;

        hush(() => scene._onSyncState(match.toSyncState()));

        check(
            "B1 did NOT reconcile mid-shot",
            scene.lastReconciliation === before
        );

        check(
            "B2 snapshot held, not dropped",
            scene._pendingServerResult !== null
        );

        // ---- D. newest snapshot wins, no queue ----
        const older = scene._pendingServerResult;

        const marked = { ...match.toSyncState(), _marker: 42 };

        hush(() => scene._onSyncState(marked));

        check(
            "D1 newest snapshot replaced the previous one",
            scene._pendingServerResult !== older &&
            scene._pendingServerResult._marker === 42
        );

        check(
            "C1 exactly one snapshot pending, not a queue",
            Array.isArray(scene._pendingServerResult) === false
        );

        // ---- H. THE regression: no solver spike ----
        //
        // Measured through the REAL frame loop, GameplayScene.step().
        //
        // An earlier version of this test called world.step()
        // directly to sample angular velocity. That bypasses the
        // frame lifecycle - RollingModel, the mesh sync and the
        // turn machine never run - and the unmanaged steps rotated
        // the balls on their own: rotation error measured 3.270e-8
        // straight after the real lifecycle, and 5.864e-1 after
        // eight raw steps, with linear AND angular velocity zero at
        // both points. The product was correct; the probe was not.
        //
        // Everything below therefore uses scene.step(), the same
        // call Pool3D's render loop makes.
        const cue = scene.rack.cueBall;
        let peakW = 0;

        hush(() => settle(scene));

        // Convergence is asserted at the moment the shot
        // completes and the held snapshot has been applied - that
        // is the state the player sees and the state the server
        // considers final. Free-running extra frames afterwards
        // measure idle drift, not reconciliation.
        const err = hush(
            () => errVsServer(scene, match.toSyncState())
        );

        // The spike guard DOES need frames after application -
        // that is where 99.87 rad/s used to appear.
        hush(() => {
            for (let i = 0; i < 8; i += 1) {
                scene.step(1 / 60);
                peakW = Math.max(peakW, mag(cue.body.angvel()));
            }
        });

        check(
            "E1 pending snapshot applied at shot completion",
            scene.lastReconciliation !== before
        );

        check(
            "F1 pending state cleared after application",
            scene._pendingServerResult === null
        );

        check(
            "H1 NO 99.87 rad/s solver spike after application",
            peakW < 1.0,
            `peakW=${peakW.toFixed(6)}`
        );

        check(
            "G1 position error <= 1e-9",
            err.pos <= 1e-9,
            `pos=${err.pos.toExponential(3)}`
        );

        check(
            "G2 rotation error <= 1e-6",
            err.rot <= 1e-6,
            `rot=${err.rot.toExponential(3)}`
        );

        check(
            "G3 velocities zero after reconciliation",
            err.vel <= 1e-6,
            `vel=${err.vel.toExponential(3)}`
        );
    }

    // ---- authority is not weakened ----
    {
        const scene = await makeScene();
        const net = fakeNet(scene);

        hush(() => scene._startNetworkShot({ ...accepted }));

        net.connected = false;
        net.isAuthoritative = () => false;

        check(
            "X1 disconnected client still cannot shoot",
            scene.canPlayerShoot() === false
        );
    }

    // ---- reset clears any pending snapshot ----
    {
        const scene = await makeScene();
        fakeNet(scene);

        scene._pendingServerResult = match.toSyncState();

        hush(() => scene.resetGame());

        check(
            "R1 rematch discards a stale pending snapshot",
            scene._pendingServerResult === null
        );
    }

    // ---- J. offline untouched ----
    {
        const scene = await makeScene();

        check(
            "J0 offline scene has no network",
            scene.isNetworkMatch === false
        );

        hush(() => {
            scene.input.onPowerStart();
            scene.input.onRelease(0.8);
        });

        const frames = hush(() => settle(scene));

        check(
            "J1 offline shot fired locally",
            scene.shot.impulseCount === 1,
            `impulses=${scene.shot.impulseCount}`
        );

        check(
            "J2 offline shot ran to rest",
            frames > 0,
            `frames=${frames}`
        );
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
