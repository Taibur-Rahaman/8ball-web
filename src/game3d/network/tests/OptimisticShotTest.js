// ============================================================
// OPTIMISTIC SHOT + OPPONENT-REPLAY ENGLISH (P1, 2026-12-14)
// ============================================================
//
// Two game-feel fixes, one suite because they share a harness:
//
// 1. OPTIMISTIC CUE-STROKE. The shooter's stroke used to start
//    only when pool:shotAccepted returned - a full round trip
//    of dead cue, then the stroke theatre on top (physics
//    investigation, issue 2c). Now _fireShot() strikes at
//    release with exactly what was sent, pre-claims the id so
//    the accepted broadcast does not strike twice, and a
//    rejection naming that id rolls the table back to the
//    server's board via turn.reset() + requestSync().
//
// 2. OPPONENT-REPLAY ENGLISH. _startNetworkShot stored the
//    payload english in lastShotEnglish and never applied it,
//    so the opponent replayed every spin shot as centre-ball
//    and teleported at reconcile (issue 3). It now calls
//    shot.setEnglish(); shot.reset() on completion keeps it
//    from becoming the next player's input.
//
// Payloads are genuine: a real PoolMatchState validates,
// accepts and resolves; only the transport is fake.
//
// Run: node src/game3d/network/tests/OptimisticShotTest.js

import * as THREE from "three";

import GameplayScene from "../../gameplay/GameplayScene.js";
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

    deliver(event, payload) {

        for (const fn of this.listeners[event] || []) {
            fn(payload);
        }

    }

    shots() {
        return this.sent.filter((e) => e.event === "pool:shot");
    }

    syncRequests() {
        return this.sent.filter(
            (e) => e.event === "pool:syncState"
        );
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

    hush(() => scene.initializeNetwork(
        matchId, localPlayerId, { socket }
    ));

    return { socket: scene.net.socket, adapter: scene.net };

}

function settle(scene, maxFrames = 1800) {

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

function boardPositions(scene) {

    const out = new Map();

    for (const ball of scene.rack.balls) {

        if (ball.body) {
            const p = ball.getPosition();
            out.set(ball.number, { x: p.x, z: p.z });
        }

    }

    return out;

}

function worstDrift(scene, before) {

    let worst = 0;

    for (const ball of scene.rack.balls) {

        const was = before.get(ball.number);

        if (!was || !ball.body) {
            continue;
        }

        const p = ball.getPosition();

        worst = Math.max(worst, Math.hypot(
            p.x - was.x, p.z - was.z
        ));

    }

    return worst;

}

// ------------------------------------------------------------

async function run() {

    quiet.log("\nOPTIMISTIC SHOT + OPPONENT ENGLISH\n");

    // ========================================================
    // A. optimistic strike, accepted broadcast does not
    //    double-strike, result reconciles
    // ========================================================
    {
        const match = await hush(
            () => PoolMatchState.create("match-a", ["userA", "userB"])
        );

        const local = await makeScene();
        const net = attach(local, "match-a", "userA");
        local.net.currentPlayerId = "userA";

        hush(() => release(local, 0.85));

        check(
            "A1 stroke starts at release, before any server reply",
            local.turn.getState() === "SHOOTING",
            `state=${local.turn.getState()}`
        );

        check(
            "A2 exactly one pool:shot sent",
            net.socket.shots().length === 1
        );

        const request = net.socket.shots()[0].payload;

        check(
            "A3 optimistic id recorded",
            local._optimisticShotId === request.clientShotId
        );

        // Balls move with no server answer at all.
        let moved = false;

        hush(() => {

            for (let i = 0; i < 120; i += 1) {
                local.step(1 / 60);
                if (cueSpeed(local) > 0) {
                    moved = true;
                    break;
                }
            }

        });

        check(
            "A4 cue ball struck before acceptance arrived",
            moved && local.shot.impulseCount === 1,
            `impulses=${local.shot.impulseCount}`
        );

        // The real server accepts and broadcasts.
        const validation = match.validateShot("userA", request);
        const accepted = match.beginShot({
            ...request,
            englishX: validation.english.x,
            englishY: validation.english.y
        });

        hush(() => {
            net.socket.deliver("pool:shotAccepted",
                { matchId: "match-a", ...accepted });
        });

        check(
            "A5 accepted broadcast did not strike a second time",
            local.shot.impulseCount === 1,
            `impulses=${local.shot.impulseCount}`
        );

        const result = hush(
            () => match.resolveShot(
                request.direction, request.power,
                validation.english.x, validation.english.y
            )
        );

        hush(() => {
            net.socket.deliver("pool:shotResult",
                { matchId: "match-a", ...result });
        });

        check(
            "A6 result cleared the optimistic flag",
            local._optimisticShotId === null
        );

        const frames = hush(() => settle(local));

        check(
            "A7 shot settles and reconciles",
            frames > 0 &&
            local._pendingServerResult === null &&
            local.lastReconciliation !== null,
            `frames=${frames}`
        );
    }

    // ========================================================
    // B. matching rejection rolls back to the server board
    // ========================================================
    {
        const match = await hush(
            () => PoolMatchState.create("match-b", ["userA", "userB"])
        );

        const local = await makeScene();
        const net = attach(local, "match-b", "userA");
        local.net.currentPlayerId = "userA";

        const before = boardPositions(local);

        hush(() => release(local, 0.85));

        const request = net.socket.shots()[0].payload;

        // Let the optimistic shot genuinely disturb the table.
        hush(() => {

            for (let i = 0; i < 180; i += 1) {
                local.step(1 / 60);
            }

        });

        check(
            "B1 optimistic shot disturbed the table",
            worstDrift(local, before) > 0.1,
            `drift=${worstDrift(local, before)}`
        );

        const syncsBefore = net.socket.syncRequests().length;

        hush(() => {
            net.socket.deliver("pool:shotRejected", {
                clientShotId: request.clientShotId,
                reason: "STALE_TURN"
            });
        });

        check(
            "B2 refusal banner shown",
            local._shotNotice !== null &&
            local._shotNotice.title === "SHOT REFUSED"
        );

        check(
            "B3 rollback requested a sync",
            net.socket.syncRequests().length === syncsBefore + 1
        );

        check(
            "B4 optimistic flag cleared",
            local._optimisticShotId === null
        );

        // The server answers with the pre-shot board.
        hush(() => {
            net.socket.deliver(
                "pool:syncState", match.toSyncState()
            );
        });

        check(
            "B5 board restored to the pre-shot positions",
            worstDrift(local, before) <= 0.001,
            `drift=${worstDrift(local, before)}`
        );

        check(
            "B6 aiming restored after rollback",
            local.turn.getState() === "AIMING",
            `state=${local.turn.getState()}`
        );

        check(
            "B7 no ball left moving",
            cueSpeed(local) === 0
        );
    }

    // ========================================================
    // C. opponent replay applies english
    // ========================================================
    {
        const match = await hush(
            () => PoolMatchState.create("match-c", ["userA", "userB"])
        );

        // A draw shot from userA, genuinely validated/accepted.
        const request = {
            direction: { x: 0, z: 1 },
            power: 0.55,
            englishX: 0,
            englishY: -0.8,
            calledPocket: null,
            clientShotId: "english-shot-1"
        };

        const validation = match.validateShot("userA", request);

        check(
            "C0 server accepted the draw shot",
            validation.accepted === true,
            `reason=${validation.reason}`
        );

        const accepted = match.beginShot({
            ...request,
            englishX: validation.english.x,
            englishY: validation.english.y
        });

        const remote = await makeScene();
        const net = attach(remote, "match-c", "userB");
        remote.net.currentPlayerId = "userA";

        // The opponent's controller starts centre-ball; only the
        // broadcast can put english on it.
        check(
            "C1 opponent starts centre-ball",
            remote.shot.englishY === 0
        );

        hush(() => {
            net.socket.deliver("pool:shotAccepted",
                { matchId: "match-c", ...accepted });
        });

        check(
            "C2 broadcast english applied to the replay",
            Math.abs(remote.shot.englishY - (-0.8)) < 1e-9,
            `englishY=${remote.shot.englishY}`
        );

        // Step to just after cue contact: draw means strong
        // backspin about the lateral axis. Centre-ball would
        // read ~0 here.
        let spinAtContact = null;

        hush(() => {

            for (let i = 0; i < 180; i += 1) {

                remote.step(1 / 60);

                if (cueSpeed(remote) > 0) {
                    const w = remote.rack.cueBall
                        .getAngularVelocity();
                    spinAtContact = Math.hypot(w.x, w.z);
                    break;
                }

            }

        });

        check(
            "C3 replay struck with real spin, not centre-ball",
            spinAtContact !== null && spinAtContact > 20,
            `spin=${spinAtContact}`
        );

        const frames = hush(() => settle(remote));

        check(
            "C4 english cleared after the shot (not sticky)",
            frames > 0 &&
            remote.shot.englishX === 0 &&
            remote.shot.englishY === 0,
            `english=(${remote.shot.englishX},` +
            `${remote.shot.englishY})`
        );
    }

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
