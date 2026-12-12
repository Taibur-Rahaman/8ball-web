// ============================================================
// MATCH START WIRING TEST
// ============================================================
//
// Proves the chain that begins a real match:
//
//   paidGame:started
//     -> NetworkManager retains matchId
//        -> initializeNetwork(matchId, userId)
//           -> one adapter on the existing socket
//
// This uses the REAL NetworkManager, including its real
// paidGame:started handler, driven by invoking the listener the
// manager itself registered on the socket.
//
// SCOPE, stated honestly: main3d.js's boot() is NOT executed
// here - it needs a DOM, WebGL and a canvas. What this test
// covers is the manager -> scene contract that boot() relies on.
// The three lines inside boot() that connect them are verified
// by inspection only.
//
// Run: node src/game3d/network/tests/MatchStartWiringTest.js

import * as THREE from "three";

import GameplayScene from "../../gameplay/GameplayScene.js";
import NetworkManager from "../../../network/NetworkManager.js";

// See ShotRoutingTest.js: a lingering partial `window` global
// makes Rapier abort on the first world.step() in Node, so the
// stub only exists across the constructor.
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

async function makeScene(networkManager) {

    globalThis.window = noopListeners();

    try {

        return await GameplayScene.create({
            scene: new THREE.Scene(),
            camera: new THREE.PerspectiveCamera(50, 4 / 3, 0.1, 100),
            domElement,
            networkManager
        });

    } finally {
        delete globalThis.window;
    }

}

/**
 * Fires a server event at the manager by invoking the listener
 * the manager registered - the same function socket.io would
 * call on delivery. Nothing is faked about the handler itself.
 */
function deliver(manager, event, payload) {

    const listeners = manager.socket.listeners(event);

    if (listeners.length === 0) {
        throw new Error(`no listener registered for ${event}`);
    }

    for (const fn of listeners) {
        fn(payload);
    }

    return listeners.length;

}

async function run() {

    quiet.log("\nMATCH START WIRING\n");

    // The real manager. connect() opens a real socket.io client,
    // which will fail to reach a server - that is fine and
    // expected; we never need it to connect, only to have
    // registered its listeners. Its connect_error noise is
    // silenced.
    console.error = () => {};
    console.log = () => {};

    const network = new NetworkManager();

    network.connect("test-token");

    console.log = quiet.log;

    const scene = await makeScene(network);

    // The exact callback main3d.js installs.
    let calls = 0;

    network.onPaidGameStarted = () => {

        calls += 1;

        scene.initializeNetwork(network.matchId, "user-alpha");

    };

    check(
        "B1 NetworkManager registered a paidGame:started listener",
        network.socket.listeners("paidGame:started").length === 1
    );

    check(
        "G1 offline before any match event",
        scene.isNetworkMatch === false && scene.net === null
    );

    // ---- the real event ----
    console.log = () => {};

    deliver(network, "paidGame:started", {
        matchId: "match-77",
        roomCode: "ABCD",
        mode: "1V1",
        players: [
            { userId: "user-alpha" },
            { userId: "user-beta" }
        ]
    });

    console.log = quiet.log;

    check(
        "A1 matchId retained from the payload",
        network.matchId === "match-77",
        `matchId=${network.matchId}`
    );

    check(
        "A2 players retained",
        network.matchPlayers.length === 2
    );

    check(
        "B2 callback reached the gameplay owner",
        calls === 1
    );

    check(
        "C1 initializeNetwork produced exactly one adapter",
        Boolean(scene.net) && scene.isNetworkMatch === true
    );

    check(
        "D1 correct matchId passed through",
        scene.net.matchId === "match-77",
        `adapter.matchId=${scene.net.matchId}`
    );

    check(
        "E1 authenticated identity passed through",
        scene.net.localPlayerId === "user-alpha",
        `localPlayerId=${scene.net.localPlayerId}`
    );

    check(
        "H1 adapter borrowed the manager's socket",
        scene.net.socket === network.socket
    );

    const firstAdapter = scene.net;

    // ---- F. duplicate event ----
    console.log = () => {};

    deliver(network, "paidGame:started", {
        matchId: "match-77",
        players: [
            { userId: "user-alpha" },
            { userId: "user-beta" }
        ]
    });

    console.log = quiet.log;

    check(
        "F1 duplicate event handled twice",
        calls === 2
    );

    check(
        "F2 but NO second adapter was created",
        scene.net === firstAdapter,
        "adapter identity changed"
    );

    check(
        "F3 match unchanged",
        scene.net.matchId === "match-77"
    );

    network.socket.close();

    quiet.log(`\n${passed} passed, ${failed} failed\n`);

    process.exit(failed === 0 ? 0 : 1);

}

run().catch((error) => {
    console.log = quiet.log;
    console.error = quiet.error;
    console.error(error);
    process.exit(1);
});
