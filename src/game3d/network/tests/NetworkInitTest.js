// ============================================================
// NETWORK INITIALIZATION TEST
// ============================================================
//
// Covers initializeNetwork() only - creating and binding the
// adapter. Gameplay callbacks are not wired yet, so nothing here
// asserts anything about shot results.
//
// The properties that matter:
//   - offline stays offline unless explicitly initialised
//   - the EXISTING socket is reused, never a new connection
//   - initialising twice cannot stack adapters
//   - a different matchId cannot silently hijack a live match
//
// Run: node src/game3d/network/tests/NetworkInitTest.js

import * as THREE from "three";

import GameplayScene from "../../gameplay/GameplayScene.js";

// See ShotRoutingTest.js for why the window stub is installed
// only across the constructor - a lingering partial `window`
// global makes Rapier abort on the first world.step() in Node.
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
// A NetworkManager-shaped stub. It counts how many sockets are
// ever handed out, which is how test H proves no second
// connection was opened.
// ------------------------------------------------------------

let socketsCreated = 0;

class FakeSocket {

    constructor() {
        socketsCreated += 1;
        this.connected = true;
        this.id = "fake-socket";
        this.emitted = [];
        this.listeners = {};
    }

    on(event, fn) {
        (this.listeners[event] ||= []).push(fn);
    }

    emit(event, payload) {
        this.emitted.push({ event, payload });
    }

}

function fakeManager() {

    return {
        socket: new FakeSocket(),
        matchId: null,
        matchPlayers: []
    };

}

// ------------------------------------------------------------

let passed = 0;
let failed = 0;
const quiet = { log: console.log, warn: console.warn, error: console.error };

function check(name, condition, detail = "") {

    if (condition) {
        passed += 1;
        quiet.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        quiet.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }

}

/** Silences expected warnings so a refusal does not look like a crash. */
function expectingWarnings(fn) {

    console.warn = () => {};
    console.error = () => {};

    try {
        return fn();
    } finally {
        console.warn = quiet.warn;
        console.error = quiet.error;
    }

}

async function makeScene(networkManager = null) {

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

function release(scene, power) {
    scene.input.onPowerStart();
    scene.input.onRelease(power);
}

// ------------------------------------------------------------

async function run() {

    quiet.log("\nNETWORK INITIALIZATION\n");

    // ---- A. no matchId -> offline ----
    {
        const scene = await makeScene(fakeManager());

        check(
            "A1 constructed offline",
            scene.isNetworkMatch === false && scene.net === null
        );

        const result = expectingWarnings(
            () => scene.initializeNetwork(null)
        );

        check(
            "A2 initializeNetwork(null) refused",
            result === null
        );

        check(
            "A3 still offline after refusal",
            scene.isNetworkMatch === false && scene.net === null
        );
    }

    // ---- B. initialize -> adapter exists, socket reused ----
    {
        socketsCreated = 0;

        const manager = fakeManager();

        check(
            "H1 one socket exists before init",
            socketsCreated === 1
        );

        const scene = await makeScene(manager);

        const adapter = scene.initializeNetwork(
            "match-1", "player-A"
        );

        check(
            "B1 adapter returned",
            Boolean(adapter) && scene.net === adapter
        );

        check(
            "B2 scene is now a network match",
            scene.isNetworkMatch === true
        );

        check(
            "B3 matchId bound",
            adapter.matchId === "match-1"
        );

        check(
            "B4 authenticated identity bound",
            adapter.localPlayerId === "player-A"
        );

        check(
            "H2 NO second socket was created",
            socketsCreated === 1,
            `socketsCreated=${socketsCreated}`
        );

        check(
            "H3 adapter borrowed the existing socket",
            adapter.socket === manager.socket
        );

        // ---- C/D. re-initialising the same match ----
        const again = scene.initializeNetwork(
            "match-1", "player-A"
        );

        check(
            "D1 same matchId accepted",
            again === adapter
        );

        check(
            "C1 no duplicate adapter",
            scene.net === adapter
        );

        check(
            "C2 still no extra socket",
            socketsCreated === 1
        );

        // ---- E. different matchId while active ----
        const hijack = expectingWarnings(
            () => scene.initializeNetwork("match-2", "player-A")
        );

        check(
            "E1 different matchId refused",
            hijack === null
        );

        check(
            "E2 original match untouched",
            scene.net === adapter &&
            adapter.matchId === "match-1",
            `matchId=${adapter.matchId}`
        );

        // ---- G. shooting gate still behaves ----
        check(
            "G1 gate closed - server has not said whose turn",
            scene.canPlayerShoot() === false
        );

        adapter.currentPlayerId = "player-A";

        check(
            "G2 gate opens once it is our turn",
            scene.canPlayerShoot() === true
        );

        // ---- debug helper ----
        const info = scene.debugNetworkInit();

        check(
            "I1 debugNetworkInit reports initialised",
            info.initialized === true &&
            info.matchId === "match-1" &&
            info.localPlayerId === "player-A" &&
            info.adapterExists === true &&
            info.socketConnected === true,
            JSON.stringify(info)
        );
    }

    // ---- F. offline shooting is untouched ----
    {
        const scene = await makeScene(fakeManager());

        release(scene, 0.8);

        for (let i = 0; i < 120; i += 1) {
            scene.step(1 / 60);
        }

        const v = scene.rack.cueBall.body.linvel();

        check(
            "F1 offline release still shoots",
            Math.hypot(v.x, v.y, v.z) > 0 &&
            scene.shot.impulseCount === 1,
            `impulseCount=${scene.shot.impulseCount}`
        );
    }

    // ---- no manager at all ----
    {
        const scene = await makeScene(null);

        const result = expectingWarnings(
            () => scene.initializeNetwork("match-9", "player-A")
        );

        check(
            "J1 refuses without an authenticated socket",
            result === null && scene.isNetworkMatch === false
        );
    }

    quiet.log(`\n${passed} passed, ${failed} failed\n`);

    process.exit(failed === 0 ? 0 : 1);

}

run().catch((error) => {
    quiet.error(error);
    process.exit(1);
});
