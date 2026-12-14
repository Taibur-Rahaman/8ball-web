// ============================================================
// NETWORK VISUAL SHOT TEST
// ============================================================
//
// Covers the accepted-shot -> visual -> reconciled loop.
//
// The payloads are NOT hand-written. A real server-side
// PoolMatchState runs the real authoritative simulation, and its
// genuine beginShot()/resolveShot()/toSyncState() output is piped
// into a real client GameplayScene through a real
// PoolNetworkAdapter. The only stand-in is the transport: a pair
// of fake sockets that hand payloads across. Every rule, every
// physics step and every payload shape is the production one.
//
// Two scenes are built - "local" (the shooter) and "remote" (the
// opponent) - so a remote shot is genuinely a second client
// receiving a broadcast, not the same object called twice.
//
// Run: node src/game3d/network/tests/VisualShotTest.js

import * as THREE from "three";

import GameplayScene from "../../gameplay/GameplayScene.js";
import PoolNetworkAdapter from "../PoolNetworkAdapter.js";
import PoolMatchState from "../../../../server/game/PoolMatchState.js";

const noopListeners = () => ({
    addEventListener() {},
    removeEventListener() {}
});

const domElement = {
    ...noopListeners(),
    getBoundingClientRect: () => ({
        left: 0, top: 0, width: 800, height: 600
    })
};

const quiet = {
    log: console.log,
    warn: console.warn,
    error: console.error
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

function check(name, condition, detail = "") {

    if (condition) {
        passed += 1;
        quiet.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        quiet.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }

}

// ------------------------------------------------------------
// Transport stand-in. Delivery is manual so the test controls
// ordering - which is the whole point of the timing assertions.
// ------------------------------------------------------------

class FakeSocket {

    constructor() {
        this.connected = true;
        this.id = "sock-" + Math.random().toString(36).slice(2, 7);
        this.sent = [];
        this.listeners = {};
    }

    on(event, fn) {
        (this.listeners[event] ||= []).push(fn);
    }

    emit(event, payload) {
        this.sent.push({ event, payload });
    }

    /** Delivers a server event INTO this client. */
    deliver(event, payload) {

        for (const fn of this.listeners[event] || []) {
            fn(payload);
        }

    }

    shots() {
        return this.sent.filter((e) => e.event === "pool:shot");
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

function attach(scene, matchId, localPlayerId) {

    const socket = new FakeSocket();

    const adapter = new PoolNetworkAdapter({ socket });

    hush(() => scene.initializeNetwork(
        matchId, localPlayerId, { socket }
    ));

    return { socket: scene.net.socket, adapter: scene.net };
}

/** Runs frames until the turn machine settles, or the cap. */
function settle(scene, maxFrames = 1200) {

    for (let i = 0; i < maxFrames; i += 1) {

        scene.step(1 / 60);

        if (scene.turn.getState() === "AIMING") {
            return i;
        }

    }

    return -1;

}

function release(scene, power) {
    scene.input.onPowerStart();
    scene.input.onRelease(power);
}

function cueSpeed(scene) {

    const cb = scene.rack.cueBall;

    if (!cb || !cb.body) {
        return 0;
    }

    const v = cb.body.linvel();

    return Math.hypot(v.x, v.y, v.z);

}

// ------------------------------------------------------------

async function run() {

    quiet.log("\nNETWORK VISUAL SHOT\n");

    // ========================================================
    // Real server match + two real clients
    // ========================================================

    const match = await hush(
        () => PoolMatchState.create("match-1", ["userA", "userB"])
    );

    const local = await makeScene();
    const remote = await makeScene();

    const localNet = attach(local, "match-1", "userA");
    const remoteNet = attach(remote, "match-1", "userB");

    // Server says it is userA's turn (seat 1).
    for (const s of [local, remote]) {
        s.net.currentPlayerId = "userA";
    }

    check(
        "setup: local is the shooter, remote is not",
        local.canPlayerShoot() === true &&
        remote.canPlayerShoot() === false
    );

    // ---- N. three rapid releases -> one shot ----
    hush(() => {
        release(local, 0.85);
        release(local, 0.85);
        release(local, 0.85);
    });

    const sentShots = localNet.socket.shots();

    check(
        "N1 three rapid releases produced exactly one pool:shot",
        sentShots.length === 1,
        `sent=${sentShots.length}`
    );

    const shotRequest = sentShots[0].payload;

    check(
        "N2 stroke started optimistically, impulse lands at " +
        "cue contact (2026-12-14: was 'no local impulse before " +
        "the server replied')",
        local.shot.impulseCount === 0 &&
        local.turn.getState() === "SHOOTING"
    );

    // ---- A. the REAL server validates and accepts ----
    const validation = match.validateShot("userA", shotRequest);

    check(
        "A1 server accepted the shot",
        validation.accepted === true,
        `reason=${validation.reason}`
    );

    const accepted = match.beginShot(shotRequest);

    check(
        "A2 accepted payload carries the clientShotId",
        accepted.shotId === shotRequest.clientShotId
    );

    // ---- B/C/D/E. broadcast reaches both clients ----
    hush(() => {
        localNet.socket.deliver("pool:shotAccepted",
            { matchId: "match-1", ...accepted });
    });

    check(
        "B1 accepted shot reached the shooter's scene",
        local.lastShotPayload &&
        local.lastShotPayload.shotId === accepted.shotId
    );

    check(
        "C1 aim direction came from the SERVER payload",
        Math.abs(local.aim.direction.x - accepted.direction.x) < 1e-9 &&
        Math.abs(local.aim.direction.z - accepted.direction.z) < 1e-9,
        `aim=(${local.aim.direction.x},${local.aim.direction.z})`
    );

    check(
        "D1 power came from the SERVER payload",
        local.shot.getPower() === accepted.power,
        `power=${local.shot.getPower()} vs ${accepted.power}`
    );

    check(
        "E1 exactly one visual shot began",
        local.turn.getState() === "SHOOTING",
        `state=${local.turn.getState()}`
    );

    // ---- F. duplicate broadcast ----
    const stateBefore = local.turn.getState();

    hush(() => {
        localNet.socket.deliver("pool:shotAccepted",
            { matchId: "match-1", ...accepted });
    });

    check(
        "F1 duplicate shotAccepted did not restart the shot",
        local.turn.getState() === stateBefore &&
        local.shot.impulseCount === 0,
        `impulses=${local.shot.impulseCount}`
    );

    // ---- G. the OPPONENT plays it with no mouse input ----
    hush(() => {
        remoteNet.socket.deliver("pool:shotAccepted",
            { matchId: "match-1", ...accepted });
    });

    check(
        "G1 remote client started the same shot, no mouse input",
        remote.turn.getState() === "SHOOTING",
        `state=${remote.turn.getState()}`
    );

    check(
        "G2 remote cue aims along the server direction",
        Math.abs(remote.aim.direction.x - accepted.direction.x) < 1e-9 &&
        Math.abs(remote.aim.direction.z - accepted.direction.z) < 1e-9
    );

    // ---- the real server simulates ----
    const result = hush(
        () => match.resolveShot(
            shotRequest.direction, shotRequest.power
        )
    );

    check(
        "A3 server produced an authoritative result",
        !result.error && Array.isArray(result.balls),
        `error=${result.error}`
    );

    // ---- 10. result arrives MID-ANIMATION ----
    // Step only as far as the first frame where the balls are
    // genuinely in motion. The impulse lands when the cue TIP
    // reaches the ball, not when the stroke starts, so a fixed
    // frame count can easily still be in the backswing.
    hush(() => {

        for (let i = 0; i < 300; i += 1) {

            local.step(1 / 60);

            if (cueSpeed(local) > 0) {
                break;
            }

        }

    });

    const movingWhenResultArrived = cueSpeed(local) > 0;

    hush(() => {
        localNet.socket.deliver("pool:shotResult",
            { matchId: "match-1", ...result });
    });

    check(
        "T1 balls were still moving when the result landed",
        movingWhenResultArrived,
        `speed=${cueSpeed(local)}`
    );

    check(
        "T2 result HELD rather than teleporting mid-roll",
        local._pendingServerResult !== null &&
        cueSpeed(local) > 0
    );

    // ---- I / O. reconcile once the visual finishes ----
    const frames = hush(() => settle(local));

    check(
        "E2 the visual shot ran to completion",
        frames > 0,
        `frames=${frames}`
    );

    check(
        "I1 applyAuthoritativeState ran on the held result",
        local.lastReconciliation !== null &&
        local._pendingServerResult === null
    );

    // O: every ball the server reports must now match exactly.
    let worst = 0;

    const byId = new Map();

    if (result.cueBall) {
        byId.set(0, result.cueBall);
    }

    for (const b of result.balls) {
        byId.set(b.id, b);
    }

    for (const ball of local.rack.balls) {

        const server = byId.get(ball.number);

        if (!server || !ball.body) {
            continue;
        }

        const p = ball.getPosition();

        worst = Math.max(worst, Math.hypot(
            p.x - server.x, p.y - server.y, p.z - server.z
        ));

    }

    check(
        "O1 server state wins - client matches it exactly",
        worst <= 0.001,
        `worstError=${worst}`
    );

    check(
        "O2 reconciliation error recorded on the adapter",
        typeof local.net.maxReconciliationError === "number"
    );

    // ---- J. turn changed ----
    hush(() => {
        localNet.socket.deliver("pool:turnChanged", {
            matchId: "match-1",
            currentPlayerId: result.nextPlayerId,
            currentPlayerSeat: result.nextPlayerSeat
        });
    });

    check(
        "J1 server turn stored, not locally decided",
        local.net.currentPlayerId === result.nextPlayerId,
        `turn=${local.net.currentPlayerId}`
    );

    const shouldShoot = result.nextPlayerId === "userA";

    check(
        "J2 shooting permission follows the server's turn",
        local.canPlayerShoot() === shouldShoot ||
        local.rules.ballInHand,
        `canShoot=${local.canPlayerShoot()} turn=${result.nextPlayerId}`
    );

    // ---- K. syncState uses the same path ----
    {
        const scene = await makeScene();

        attach(scene, "match-1", "userA");

        const before = scene.lastReconciliation;

        hush(() => {
            scene.net.socket.deliver(
                "pool:syncState", match.toSyncState()
            );
        });

        check(
            "K1 syncState reconstructed through the same path",
            before === null && scene.lastReconciliation !== null
        );

        check(
            "K2 syncState did not duplicate the rack",
            scene.rack.balls.length === 16,
            `balls=${scene.rack.balls.length}`
        );
    }

    // ---- H. rejected shot ----
    //
    // Re-baselined 2026-12-14 (optimistic stroke): the release
    // now strikes locally before any answer, and this rejection
    // names a DIFFERENT shot ("whatever"), so it must not kill
    // the live stroke. The matching-id rollback has its own
    // suite (OptimisticShotTest).
    {
        const scene = await makeScene();

        attach(scene, "match-2", "userA");

        scene.net.currentPlayerId = "userA";

        hush(() => release(scene, 0.8));

        hush(() => {
            scene.net.socket.deliver("pool:shotRejected", {
                clientShotId: "whatever",
                reason: "NOT_YOUR_TURN"
            });
        });

        let sawMotion = false;

        hush(() => {
            for (let i = 0; i < 120; i += 1) {
                scene.step(1 / 60);
                if (cueSpeed(scene) > 0) {
                    sawMotion = true;
                }
            }
        });

        check(
            "H1 optimistic impulse applied despite the " +
            "unrelated rejection",
            scene.shot.impulseCount === 1,
            `impulses=${scene.shot.impulseCount}`
        );

        check(
            "H2 balls moved",
            sawMotion
        );

        check(
            "H3 rejection reason exposed for the HUD",
            scene.lastRejection &&
            scene.lastRejection.reason === "NOT_YOUR_TURN"
        );

        const frames = hush(() => settle(scene));

        check(
            "H4 shot settles back to AIMING",
            frames > 0 && scene.turn.getState() === "AIMING",
            `frames=${frames} state=${scene.turn.getState()}`
        );
    }

    // ---- L. disconnect ----
    {
        const scene = await makeScene();

        attach(scene, "match-3", "userA");

        scene.net.currentPlayerId = "userA";

        check(
            "L0 can shoot while connected",
            scene.canPlayerShoot() === true
        );

        scene.net.socket.connected = false;

        check(
            "L1 disconnect closes the shooting gate",
            scene.canPlayerShoot() === false
        );

        const sentBefore = scene.net.socket.shots().length;

        hush(() => release(scene, 0.9));

        hush(() => {
            for (let i = 0; i < 60; i += 1) {
                scene.step(1 / 60);
            }
        });

        check(
            "L2 NO shot sent while disconnected",
            scene.net.socket.shots().length === sentBefore
        );

        check(
            "L3 NO local fallback physics",
            scene.shot.impulseCount === 0 && cueSpeed(scene) === 0
        );
    }

    // ---- M. offline regression ----
    {
        const scene = await makeScene();

        check(
            "M0 offline scene has no network",
            scene.isNetworkMatch === false
        );

        hush(() => release(scene, 0.8));

        const frames = hush(() => settle(scene));

        check(
            "M1 offline shot fired locally",
            scene.shot.impulseCount === 1,
            `impulses=${scene.shot.impulseCount}`
        );

        check(
            "M2 offline shot ran to rest",
            frames > 0,
            `frames=${frames}`
        );

        const moved = scene.rack.objectBalls.some((b) => {

            if (!b.body) {
                return true;
            }

            const p = b.getPosition();

            return Math.abs(p.x) + Math.abs(p.z) > 0;

        });

        check("M3 offline balls moved", moved);

        const reset = hush(() => scene.resetGame());

        check("M4 offline reset still works", Boolean(reset));
    }

    // ---- debug API ----
    const info = hush(() => local.debugNetworkGame());

    const requiredKeys = [
        "connected", "authoritative", "matchId", "localPlayerId",
        "serverTurn", "localCanShoot", "pendingShot",
        "lastServerResult", "maxReconciliationError"
    ];

    check(
        "Q1 debugNetworkGame reports every required field",
        requiredKeys.every((k) => k in info),
        requiredKeys.filter((k) => !(k in info)).join(",")
    );

    check(
        "Q2 debugNetworkGame reads through to the adapter",
        info.matchId === "match-1" &&
        info.localPlayerId === "userA"
    );

    quiet.log(`\n${passed} passed, ${failed} failed\n`);

    process.exit(failed === 0 ? 0 : 1);

}

run().catch((error) => {
    console.log = quiet.log;
    console.warn = quiet.warn;
    console.error = quiet.error;
    console.error(error);
    process.exit(1);
});
