import { readFile } from "node:fs/promises";

import * as THREE from "three";

import GameplayScene from "../../gameplay/GameplayScene.js";
import PoolNetworkAdapter from "../PoolNetworkAdapter.js";

// ============================================================
// EXIT & FORFEIT, END TO END ON THE CLIENT (2026-12-07)
// ============================================================
//
// The exit dialog promised "Leaving now forfeits the match", and the
// server has settled pool:forfeit since the button was added. But the
// adapter had no sendForfeit, so GameplayScene fell through to a local
// resetGame(): the dialog closed and the match went on. Found in a
// staging walk-through, where the player who pressed it then lost on
// three timeouts instead.
//
// Pinned here: the adapter sends the event the server listens for,
// the scene uses it, and a live table is never reset locally.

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

function section(t) {
    quiet.log(`\n  -- ${t} --`);
}

function fakeSocket(connected = true) {
    return {
        connected,
        emitted: [],
        emit(event, payload) { this.emitted.push([event, payload]); },
        on() {},
        off() {}
    };
}

async function makeScene() {
    globalThis.window = noopListeners();
    const log = console.log, warn = console.warn;
    console.log = () => {};
    console.warn = () => {};
    try {
        return await GameplayScene.create({
            scene: new THREE.Scene(),
            camera: new THREE.PerspectiveCamera(50, 4 / 3, 0.1, 100),
            domElement
        });
    } finally {
        console.log = log;
        console.warn = warn;
        delete globalThis.window;
    }
}

async function run() {

    quiet.log("\nForfeitExitTest\n");

    // ========================================================
    section("A. the adapter sends the forfeit");
    // ========================================================

    {
        const socket = fakeSocket(true);
        const adapter = new PoolNetworkAdapter({ socket });
        adapter.matchId = "m-1";

        check("A1 a live match sends pool:forfeit and says so",
            adapter.sendForfeit() === true &&
            socket.emitted.length === 1 &&
            socket.emitted[0][0] === "pool:forfeit",
            JSON.stringify(socket.emitted));

        check("A2 it names the match and nothing else",
            JSON.stringify(socket.emitted[0][1]) ===
                JSON.stringify({ matchId: "m-1" }));

        const offline = fakeSocket(false);
        const down = new PoolNetworkAdapter({ socket: offline });
        down.matchId = "m-1";

        check("A3 with the connection down it sends nothing",
            down.sendForfeit() === false && offline.emitted.length === 0);

        const idle = fakeSocket(true);
        const noMatch = new PoolNetworkAdapter({ socket: idle });

        check("A4 with no match it sends nothing",
            noMatch.sendForfeit() === false && idle.emitted.length === 0);

        check("A5 with no network at all it sends nothing",
            new PoolNetworkAdapter().sendForfeit() === false);
    }

    // ========================================================
    section("B. the scene uses it, and never resets a live table");
    // ========================================================

    {
        const scene = await makeScene();
        let resets = 0;
        scene.resetGame = () => { resets += 1; };

        let sent = 0;
        scene.net = { matchId: "m-1", sendForfeit: () => { sent += 1; return true; } };

        check("B1 online, EXIT & FORFEIT sends the forfeit",
            scene.requestExit() === "forfeit" && sent === 1 && resets === 0);

        scene.net = { matchId: "m-1", sendForfeit: () => false };

        check("B2 online with the forfeit unsent, the table is not reset",
            scene.requestExit() === "unsent" && resets === 0);

        scene.net = { matchId: "m-1" };

        check("B3 an adapter without sendForfeit does not reset a live table",
            scene.requestExit() === "unsent" && resets === 0);

        scene.net = null;

        check("B4 offline practice still resets",
            scene.requestExit() === "reset" && resets === 1);

        let delegated = 0;
        scene.onExitRequested = () => { delegated += 1; };
        scene.net = { matchId: "m-1", sendForfeit: () => { sent += 1; return true; } };

        check("B5 a host that takes the exit over gets it, and only it",
            scene.requestExit() === "delegated" && delegated === 1 &&
            sent === 1 && resets === 1);

        scene.onExitRequested = null;
    }

    // ========================================================
    section("C. client and server agree on the event");
    // ========================================================

    {
        const server = await readFile(
            new URL("../../../../server/server.js", import.meta.url), "utf8");
        const adapter = await readFile(
            new URL("../PoolNetworkAdapter.js", import.meta.url), "utf8");
        const scene = await readFile(
            new URL("../../gameplay/GameplayScene.js", import.meta.url), "utf8");

        check("C1 the server listens for pool:forfeit",
            /socket\.on\("pool:forfeit"/.test(server));

        check("C2 the adapter sends exactly that name",
            /FORFEIT:\s*"pool:forfeit"/.test(adapter) &&
            /emit\(EVENTS\.FORFEIT/.test(adapter));

        check("C3 the HUD's EXIT & FORFEIT goes through requestExit",
            /onExit:\s*\(\)\s*=>\s*\{\s*this\.requestExit\(\);/.test(scene));
    }

    quiet.log(`\n  ${passed} passed, ${failed} failed`);

    process.exit(failed > 0 ? 1 : 0);

}

run().catch((error) => {
    quiet.error(error);
    process.exit(1);
});
