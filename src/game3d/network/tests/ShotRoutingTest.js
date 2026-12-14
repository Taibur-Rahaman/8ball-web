// ============================================================
// SHOT ROUTING TEST
// ============================================================
//
// Covers exactly one thing: where a mouse release goes.
//
//   OFFLINE  release -> takeShot()          -> local physics
//   NETWORK  release -> adapter.sendShot()  -> server, and
//                                              NOTHING locally
//
// The test that matters most is the disconnect case. A real-money
// match must never quietly become client-authoritative because a
// socket dropped, so we assert the negative directly: nothing is
// emitted AND the cue ball does not move.
//
// Run: node src/game3d/network/tests/ShotRoutingTest.js

import * as THREE from "three";

import GameplayScene from "../../gameplay/GameplayScene.js";
import PoolNetworkAdapter from "../PoolNetworkAdapter.js";

// ------------------------------------------------------------
// Minimal DOM so InputController3D can attach. GameplayScene
// only builds this.input when it has BOTH an element and a
// camera, and InputController3D also listens on window.
//
// The window stub is installed for the constructor and removed
// immediately afterwards. That is not tidiness - leaving a
// partial `window` global defined makes Rapier's WASM abort with
// "unreachable" on the very first world.step() in Node. Verified
// by A/B: identical headless scene, 300 steps, crashes at step 0
// with the stub present and runs clean without it. A test-harness
// artifact only; the browser has a real window and a real
// Rapier build, and nothing in src/game3d reads window outside
// Pool3D and InputController3D.
// ------------------------------------------------------------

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

// ------------------------------------------------------------
// Fake socket. Records emits; never talks to anything.
// ------------------------------------------------------------

class FakeSocket {

    constructor(connected = true) {
        this.connected = connected;
        this.id = "fake-socket";
        this.emitted = [];
        this.handlers = {};
    }

    on(event, fn) {
        (this.handlers[event] ||= []).push(fn);
    }

    emit(event, payload) {
        this.emitted.push({ event, payload });
    }

    shotsSent() {
        return this.emitted.filter(e => e.event === "pool:shot");
    }

}

// ------------------------------------------------------------
// Harness
// ------------------------------------------------------------

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {

    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }

}

async function makeScene() {

    globalThis.window = noopListeners();

    let scene;

    try {

        scene = await GameplayScene.create({
            scene: new THREE.Scene(),
            camera: new THREE.PerspectiveCamera(
                50, 4 / 3, 0.1, 100
            ),
            domElement
        });

    } finally {
        delete globalThis.window;
    }

    return scene;

}

/**
 * One complete stroke through the real input controller.
 *
 * onPowerStart() first, exactly as a pointerdown would: the turn
 * machine has to be in POWERING before beginShot() will admit a
 * shot, so calling onRelease() alone would test nothing.
 */
function release(scene, power) {

    scene.input.onPowerStart();
    scene.input.onRelease(power);

}

/**
 * Attaches an adapter over a fake socket, exactly the way
 * initializeNetwork will: reusing a NetworkManager-shaped object
 * rather than creating a connection.
 */
function attachNetwork(scene, socket, opts = {}) {

    const adapter = new PoolNetworkAdapter({ socket });

    adapter.matchId = opts.matchId ?? "match-1";
    adapter.localPlayerId = opts.localPlayerId ?? "player-A";
    adapter.currentPlayerId = opts.currentPlayerId ?? "player-A";

    scene.net = adapter;

    return adapter;

}

function cueSpeed(scene) {

    const v = scene.rack.cueBall.body.linvel();

    return Math.hypot(v.x, v.y, v.z);

}

// ------------------------------------------------------------

async function run() {

    console.log("\nSHOT ROUTING\n");

    // ---- A. offline shot still works ----
    {
        const scene = await makeScene();

        check(
            "A1 offline scene is not a network match",
            scene.isNetworkMatch === false
        );

        const before = cueSpeed(scene);

        release(scene, 0.8);

        // takeShot() starts the cue stroke; the impulse lands when
        // the tip reaches the ball, so step the stroke out.
        for (let i = 0; i < 120; i += 1) {
            scene.step(1 / 60);
        }

        check(
            "A2 offline release moves the cue ball",
            before === 0 && cueSpeed(scene) > 0,
            `speed=${cueSpeed(scene).toFixed(4)}`
        );

        check(
            "A3 offline applied exactly one impulse",
            scene.shot.impulseCount === 1,
            `impulseCount=${scene.shot.impulseCount}`
        );
    }

    // ---- B/C. network match sends, does not shoot locally ----
    {
        const scene = await makeScene();
        const socket = new FakeSocket(true);

        attachNetwork(scene, socket);

        check(
            "B1 scene reports a network match",
            scene.isNetworkMatch === true
        );

        check(
            "B2 canPlayerShoot true when connected and my turn",
            scene.canPlayerShoot() === true
        );

        release(scene, 0.8);

        const shots = socket.shotsSent();

        check(
            "B3 release emitted pool:shot",
            shots.length === 1,
            `emitted=${shots.length}`
        );

        const payload = shots[0] ? shots[0].payload : {};

        // ---- THE KEY SET IS PINNED ON PURPOSE ----
        //
        // It gained `calledPocket` in CP31 Phase 4 - the 8-ball
        // nomination - and that is the ONLY key added. This
        // assertion failing is the intended signal that the
        // protocol changed; it must be updated deliberately and
        // never loosened to a subset match, or a field could be
        // added to a money game's shot payload unnoticed.
        check(
            "B4 payload carries input only",
            JSON.stringify(Object.keys(payload).sort()) ===
            JSON.stringify([
                "calledPocket", "clientShotId", "direction",
                "englishX", "englishY", "matchId", "power"
            ]),
            Object.keys(payload).sort().join(",")
        );

        check(
            "B5 a centre-ball shot sends exactly zero english",
            payload.englishX === 0 && payload.englishY === 0,
            `(${payload.englishX}, ${payload.englishY})`
        );

        // ---- THE SELECTED OFFSET, NOT A PLACEHOLDER ----
        //
        // B4 pins the KEYS, and passed while both were hard-coded
        // zero for three phases. Only a value assertion can tell
        // "the player's english was sent" from "a zero was sent".
        {
            // The adapter locks itself after a send and only
            // unlocks when the server answers. Clearing the lock
            // is what a shotAccepted would have done; the send
            // path under test is untouched by it.
            scene.net.shotInProgress = false;
            scene.net.pendingShot = null;

            scene.shot.reset();

            scene.shot.setEnglish(0.6, -0.8);

            release(scene, 0.8);

            const second = socket.shotsSent()[1];

            check(
                "B6 the SELECTED english reaches the payload",
                second &&
                second.payload.englishX === 0.6 &&
                second.payload.englishY === -0.8,
                second
                    ? `(${second.payload.englishX}, ` +
                      `${second.payload.englishY})`
                    : "no second shot emitted"
            );

            check(
                "B7 and the payload keys are still input-only",
                second &&
                JSON.stringify(
                    Object.keys(second.payload).sort()) ===
                JSON.stringify([
                    "calledPocket", "clientShotId", "direction",
                    "englishX", "englishY", "matchId", "power"
                ]),
                second
                    ? Object.keys(second.payload).sort().join(",")
                    : "-"
            );

            check(
                "B8 no raw angular velocity rode along with it",
                second &&
                !/omega|angularVelocity|spin/i.test(
                    JSON.stringify(second.payload)),
                second ? JSON.stringify(second.payload) : "-"
            );
        }

        // Re-baselined 2026-12-14 (optimistic stroke): C1/C2
        // used to pin "no local impulse, cue never moved" - the
        // shooter waited for pool:shotAccepted. The stroke now
        // strikes at release; what must still hold is that the
        // payload stayed input-only (B7/B8) and exactly one
        // impulse is applied locally.
        check(
            "C1 optimistic stroke started at release",
            scene.turn.getState() === "SHOOTING" ||
            scene.turn.getState() === "BALLS_MOVING",
            `state=${scene.turn.getState()}`
        );

        for (let i = 0; i < 120; i += 1) {
            scene.step(1 / 60);
        }

        check(
            "C2 cue ball struck locally, exactly one impulse",
            cueSpeed(scene) > 0 &&
            scene.shot.impulseCount === 1,
            `speed=${cueSpeed(scene)} ` +
            `impulses=${scene.shot.impulseCount}`
        );
    }

    // ---- D/E. MANDATORY: disconnected must do nothing ----
    {
        const scene = await makeScene();
        const socket = new FakeSocket(false); // socket is down

        const adapter = attachNetwork(scene, socket);

        check(
            "D1 adapter is not authoritative while disconnected",
            adapter.isAuthoritative() === false
        );

        check(
            "D2 canPlayerShoot false while disconnected",
            scene.canPlayerShoot() === false
        );

        release(scene, 0.9);

        check(
            "D3 NO shot was sent",
            socket.shotsSent().length === 0,
            `emitted=${socket.shotsSent().length}`
        );

        check(
            "E1 NO local impulse",
            scene.shot.impulseCount === 0,
            `impulseCount=${scene.shot.impulseCount}`
        );

        for (let i = 0; i < 120; i += 1) {
            scene.step(1 / 60);
        }

        check(
            "E2 NO physics outcome - cue ball at rest",
            cueSpeed(scene) === 0,
            `speed=${cueSpeed(scene)}`
        );

        check(
            "E3 did not silently fall back to local authority",
            scene.turn.isShooting !== true &&
            scene.shot.hasFired === false
        );
    }

    // ---- F. one release, at most one shot ----
    {
        const scene = await makeScene();
        const socket = new FakeSocket(true);

        attachNetwork(scene, socket);

        release(scene, 0.5);
        release(scene, 0.5);
        release(scene, 0.5);

        check(
            "F1 repeated releases emit only one shot",
            socket.shotsSent().length === 1,
            `emitted=${socket.shotsSent().length}`
        );

        check(
            "F2 still no local impulse",
            scene.shot.impulseCount === 0
        );
    }

    // ---- G. not my turn ----
    {
        const scene = await makeScene();
        const socket = new FakeSocket(true);

        attachNetwork(scene, socket, {
            localPlayerId: "player-A",
            currentPlayerId: "player-B"
        });

        check(
            "G1 canPlayerShoot false when not my turn",
            scene.canPlayerShoot() === false
        );

        release(scene, 0.7);

        check(
            "G2 no shot sent out of turn",
            socket.shotsSent().length === 0
        );

        check(
            "G3 no local impulse out of turn",
            scene.shot.impulseCount === 0
        );
    }

    console.log(
        `\n${passed} passed, ${failed} failed\n`
    );

    process.exit(failed === 0 ? 0 : 1);

}

run().catch((error) => {
    console.error(error);
    process.exit(1);
});
