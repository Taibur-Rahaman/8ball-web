// ============================================================
// CUE-BALL PLACEMENT NETWORK TEST - CP64
// ============================================================
//
// The client placed the cue ball and never told the server.
//
// ---- WHAT WAS WRONG ----
//
// Every piece of the path existed except the line joining them:
//
//   BallInHandController.place()      fired onCueBallPlaced
//   PoolNetworkAdapter                had sendCueBallPlacement()
//   server.js                         handled pool:cueBallPlaced
//   GameplayScene                     assigned the hook  <-- MISSING
//
// So in a NETWORK match a player granted ball-in-hand moved their
// cue ball, cleared ball-in-hand LOCALLY, and aimed. The server
// still held rules.ballInHand === true, and PoolMatchState
// .validateShot refuses outright while that is live - so every
// shot they sent came back NOT_BALL_IN_HAND, forever. Nothing
// recovered it: only ServerPoolSimulation.placeCueBall() clears
// the flag, and it is reached only from applyPlacement(), which
// is reached only from the message that was never sent.
//
// The player could not play. The 30s turn clock then ran out and
// forfeited their stake for a shot the client would not let them
// take. That is section F, and it is why this is a P1.
//
// ---- WHAT CP64 DOES ----
//
// Three things, no more:
//
//   1. GameplayScene assigns ballInHand.onCueBallPlaced and
//      forwards it, network-only (sections A, B).
//   2. That hook ignores placements it is only APPLYING, because
//      the inbound broadcast reaches place() through the same
//      path and would echo the server's own message back to it
//      (sections D, E).
//   3. A refused placement now carries the authoritative board,
//      so the client cannot be left believing ball-in-hand is
//      cleared when the server says otherwise (sections G, H).
//
// Run: node src/game3d/network/tests/CueBallPlacementNetworkTest.js

import * as THREE from "three";

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import GameplayScene from "../../gameplay/GameplayScene.js";
import PoolMatchState, {
    SHOT_REJECT
} from "../../../../server/game/PoolMatchState.js";

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..", "..", "..", ".."
);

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

/**
 * An adapter that RECORDS what the scene sends, rather than a
 * spy wrapped around the real one - the question every section
 * asks is "did a message leave", and this answers exactly that.
 */
function recordingAdapter(localPlayerId = "userA") {

    const sent = [];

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

        sent,

        sendCueBallPlacement(x, z) {
            sent.push({ x, z });
            return true;
        }
    };

}

/** A legal spot on an untouched table, well clear of the rack. */
const SPOT = { x: 0, z: 1.2 };

async function run() {

    quiet.log("\nCUE-BALL PLACEMENT OVER THE NETWORK (CP64)");

    // ========================================================
    section("A. a local placement reaches the server");
    // ========================================================
    {
        const s = await hush(() => makeScene());
        s.net = recordingAdapter();

        check("A0 the scene is in a network match",
            s.isNetworkMatch === true);

        // The grant, by the same route the server uses.
        hush(() => s._onBallInHand({ playerId: "userA" }));

        check("A1 ball-in-hand is live locally",
            s.ballInHand.active === true);

        check("A2 and the placement hook is WIRED - the defect " +
            "was that this was null",
            typeof s.ballInHand.onCueBallPlaced === "function");

        const result = hush(() => s.placeCueBall(SPOT));

        check("A3 the placement succeeded locally",
            result.placed === true, JSON.stringify(result));

        check("A4 EXACTLY ONE placement message was sent",
            s.net.sent.length === 1,
            `sent=${JSON.stringify(s.net.sent)}`);

        check("A5 carrying the placed coordinates",
            s.net.sent.length === 1 &&
            s.net.sent[0].x === SPOT.x &&
            s.net.sent[0].z === SPOT.z,
            JSON.stringify(s.net.sent[0]));

        check("A6 and ball-in-hand is now clear locally",
            s.ballInHand.active === false &&
            s.rules.ballInHand === false);
    }

    // ========================================================
    section("B. offline play sends nothing");
    // ========================================================
    {
        const s = await hush(() => makeScene());

        check("B0 no adapter, so not a network match",
            s.net === null && s.isNetworkMatch === false);

        hush(() => s.ballInHand.begin());

        const result = hush(() => s.placeCueBall(SPOT));

        check("B1 the placement still works offline",
            result.placed === true, JSON.stringify(result));

        check("B2 and ball-in-hand still clears",
            s.ballInHand.active === false &&
            s.rules.ballInHand === false);

        // Nothing to assert a send against - the point is that
        // reaching the hook with no adapter must not throw.
        check("B3 reaching the hook with no adapter did not throw",
            true);
    }

    // ========================================================
    section("C. an ILLEGAL placement sends nothing");
    // ========================================================
    {
        const s = await hush(() => makeScene());
        s.net = recordingAdapter();

        hush(() => s._onBallInHand({ playerId: "userA" }));

        // Far outside the cloth.
        const result = hush(() => s.placeCueBall({ x: 99, z: 99 }));

        check("C1 the placement was refused locally",
            result.placed === false, JSON.stringify(result));

        check("C2 so NOTHING was sent - place() fires the hook " +
            "only after it has actually moved the ball",
            s.net.sent.length === 0,
            JSON.stringify(s.net.sent));

        check("C3 and ball-in-hand is still live",
            s.ballInHand.active === true);
    }

    // ========================================================
    section("D. the server's own broadcast is not echoed back");
    // ========================================================
    {
        // THE OPPONENT: never had ball-in-hand locally, so
        // _onCueBallPlaced arms it before applying - which
        // reaches place(), and therefore the hook.
        const s = await hush(() => makeScene());
        s.net = recordingAdapter("userB");

        check("D0 the opponent has no ball-in-hand of their own",
            s.ballInHand.active === false);

        hush(() => s._onCueBallPlaced({
            matchId: "m1", x: SPOT.x, z: SPOT.z
        }));

        check("D1 the opponent's board followed the broadcast",
            s.ballInHand.active === false &&
            s.rules.ballInHand === false);

        check("D2 and the opponent sent NOTHING - they placed " +
            "nothing, and must not answer the server with the " +
            "server's own message",
            s.net.sent.length === 0,
            JSON.stringify(s.net.sent));
    }
    {
        // THE PLACER: their own broadcast comes back to them.
        const s = await hush(() => makeScene());
        s.net = recordingAdapter();

        hush(() => s._onBallInHand({ playerId: "userA" }));
        hush(() => s.placeCueBall(SPOT));

        check("D3 one message so far", s.net.sent.length === 1);

        hush(() => s._onCueBallPlaced({
            matchId: "m1", x: SPOT.x, z: SPOT.z
        }));

        check("D4 applying their OWN echo sends no second message",
            s.net.sent.length === 1,
            `sent=${JSON.stringify(s.net.sent)}`);
    }

    // ========================================================
    section("E. the echo guard is released, always");
    // ========================================================
    {
        const s = await hush(() => makeScene());
        s.net = recordingAdapter();

        check("E0 the guard starts down",
            s._applyingRemotePlacement === false);

        hush(() => s._onCueBallPlaced({
            matchId: "m1", x: SPOT.x, z: SPOT.z
        }));

        check("E1 and is down again afterwards",
            s._applyingRemotePlacement === false);

        // A LATER placement this player really does make must
        // still be sent - a stuck guard would recreate the exact
        // defect this checkpoint removes, permanently.
        hush(() => s._onBallInHand({ playerId: "userA" }));
        hush(() => s.placeCueBall({ x: 0, z: 1.0 }));

        check("E2 a later real placement still reaches the server",
            s.net.sent.length === 1,
            JSON.stringify(s.net.sent));
    }
    {
        // The throwing case, which is why it is try/finally.
        const s = await hush(() => makeScene());
        s.net = recordingAdapter();

        const boom = new Error("physics exploded");

        s.ballInHand.place = () => { throw boom; };
        s.ballInHand.active = true;

        let caught = null;

        try {
            hush(() => s._onCueBallPlaced({
                matchId: "m1", x: SPOT.x, z: SPOT.z
            }));
        } catch (error) {
            caught = error;
        }

        check("E3 the throw propagated (it is not swallowed)",
            caught === boom);

        check("E4 but the guard was still released",
            s._applyingRemotePlacement === false,
            "try/finally, not a plain assignment pair");
    }

    // ========================================================
    section("F. THE DEFECT: a real server, end to end");
    // ========================================================
    {
        const match = await hush(
            () => PoolMatchState.create("cp64", ["userA", "userB"]));

        // A foul leaves the shooter in hand. The one field set
        // directly, and a state the rules produce normally - the
        // same fixture PlayAuthorityTest H-inv4 uses.
        match.rules.ballInHand = true;

        const GOOD_SHOT = () => ({
            direction: { x: 0, z: -1 },
            power: 0.5,
            clientShotId: `cp64-${Math.random()}`
        });

        check("F1 the server refuses every shot while in hand",
            match.validateShot("userA", GOOD_SHOT()).reason ===
                SHOT_REJECT.NOT_BALL_IN_HAND,
            "this is the state the player was stuck in");

        // ---- what the client now sends, and only now ----
        const s = await hush(() => makeScene());
        s.net = recordingAdapter();

        hush(() => s._onBallInHand({ playerId: "userA" }));
        hush(() => s.placeCueBall(SPOT));

        check("F2 the client emitted a placement",
            s.net.sent.length === 1);

        const message = s.net.sent[0];

        const verdict = match.validatePlacement("userA", message);

        check("F3 the server accepts it",
            verdict.valid === true, JSON.stringify(verdict));

        hush(() => match.applyPlacement(message));

        check("F4 and placing clears ball-in-hand ON THE SERVER",
            match.rules.ballInHand === false,
            "ServerPoolSimulation.placeCueBall -> clearBallInHand");

        check("F5 SO THE PLAYER CAN SHOOT AGAIN - the whole point",
            match.validateShot("userA", GOOD_SHOT()).accepted === true);
    }
    {
        // The counter-proof: without the message, nothing changes.
        // This is the pre-CP64 behaviour, pinned so the fix cannot
        // be quietly reverted.
        const match = await hush(
            () => PoolMatchState.create("cp64b", ["userA", "userB"]));

        match.rules.ballInHand = true;

        const s = await hush(() => makeScene());
        s.net = recordingAdapter();

        // Placement happens on the client and is NOT forwarded.
        s.ballInHand.onCueBallPlaced = null;

        hush(() => s._onBallInHand({ playerId: "userA" }));
        hush(() => s.placeCueBall(SPOT));

        check("F6 the client believes it may shoot",
            s.rules.ballInHand === false &&
            s.ballInHand.active === false);

        check("F7 but the server still holds ball-in-hand",
            match.rules.ballInHand === true);

        check("F8 and refuses the shot - the stuck state, exactly",
            match.validateShot("userA", {
                direction: { x: 0, z: -1 },
                power: 0.5,
                clientShotId: "cp64b-1"
            }).reason === SHOT_REJECT.NOT_BALL_IN_HAND,
            "unwired hook => unplayable turn => forfeit");
    }

    // ========================================================
    section("G. a REFUSED placement restores the client");
    // ========================================================
    {
        // The board the server would send with the refusal.
        const match = await hush(
            () => PoolMatchState.create("cp64c", ["userA", "userB"]));

        match.rules.ballInHand = true;

        const board = match.toSyncState();

        check("G0 the snapshot says ball-in-hand is still live",
            board.ballInHand === true &&
            board.currentPlayerId === "userA",
            JSON.stringify({
                ballInHand: board.ballInHand,
                currentPlayerId: board.currentPlayerId
            }));

        const s = await hush(() => makeScene());
        s.net = recordingAdapter();
        s.net.matchId = board.matchId;

        hush(() => s._onBallInHand({ playerId: "userA" }));
        hush(() => s.placeCueBall(SPOT));

        check("G1 the client has ALREADY cleared ball-in-hand - " +
            "placement acts locally and then reports",
            s.rules.ballInHand === false &&
            s.ballInHand.active === false);

        // The refusal, carrying the board (CP64 server change).
        hush(() => s._onShotRejected({
            reason: SHOT_REJECT.ILLEGAL_PLACEMENT,
            state: board
        }));

        check("G2 ball-in-hand is restored from the server's board",
            s.rules.ballInHand === true,
            "the client no longer disagrees with the server");

        check("G3 and the placement UI is live again, so the " +
            "player can retry",
            s.ballInHand.active === true);

        check("G4 the refusal was recorded",
            s.lastRejection.reason === SHOT_REJECT.ILLEGAL_PLACEMENT);
    }
    {
        // A refusal with NO board still behaves as it always did.
        const s = await hush(() => makeScene());
        s.net = recordingAdapter();

        hush(() => s._onBallInHand({ playerId: "userA" }));
        hush(() => s.placeCueBall(SPOT));

        hush(() => s._onShotRejected({
            reason: SHOT_REJECT.ILLEGAL_PLACEMENT,
            state: null
        }));

        check("G5 a boardless refusal does not throw and does not " +
            "invent a ball-in-hand the server never sent",
            s.rules.ballInHand === false);
    }

    // ========================================================
    section("H. the production sources say so");
    // ========================================================
    {
        const sceneSrc = await readFile(
            path.join(REPO_ROOT,
                "src/game3d/gameplay/GameplayScene.js"),
            "utf8");

        check("H1 GameplayScene assigns the placement hook",
            /ballInHand\.onCueBallPlaced\s*=/.test(sceneSrc));

        check("H2 and forwards it through the adapter",
            /sendCueBallPlacement\s*\(/.test(sceneSrc));

        check("H3 the inbound path raises the echo guard",
            /_applyingRemotePlacement\s*=\s*true/.test(sceneSrc));

        check("H4 and releases it in a finally",
            /finally\s*\{[^}]*_applyingRemotePlacement\s*=\s*false/
                .test(sceneSrc));

        const serverSrc = await readFile(
            path.join(REPO_ROOT, "server/server.js"), "utf8");

        // The handler, isolated between its own `socket.on(` and
        // the NEXT one, so the assertion cannot be satisfied by
        // the shot rejections elsewhere in the file - and cannot
        // silently stop covering anything as the handler grows.
        const start = serverSrc.indexOf(
            'socket.on("pool:cueBallPlaced"');

        check("H5 the placement handler was found",
            start > -1);

        const after = serverSrc.indexOf("socket.on(", start + 10);

        const handler = serverSrc.slice(
            start, after > -1 ? after : serverSrc.length);

        check("H5b and isolated from the next handler",
            after > start && handler.length < 6000,
            `len=${handler.length}`);

        // Sliced from the emit itself, so the surrounding comment
        // - which necessarily discusses `state` - cannot satisfy
        // this on its own.
        const emitAt = handler.indexOf(
            'socket.emit("pool:shotRejected"');

        check("H6 the refusal is emitted", emitAt > -1);

        check("H7 and carries the authoritative board",
            /^socket\.emit\([\s\S]{0,160}\bstate\b/
                .test(handler.slice(emitAt)),
            "otherwise the client stays wrong after a refusal");

        check("H8 taken from toSyncState()",
            /toSyncState\(\)/.test(handler));

        check("H9 and withheld from a non-participant - the board " +
            "is only sent to someone who could be stuck",
            /isPlayer\(\s*socket\.data\.userId\s*\)/.test(handler),
            "otherwise a guessed matchId reads a paid match");
    }

    // ========================================================
    section("I. the board is not leaked to a stranger");
    // ========================================================
    {
        // Driven through the real PoolMatchState, so the refusal
        // and the gate are the production ones.
        const match = await hush(
            () => PoolMatchState.create("cp64d", ["userA", "userB"]));

        match.rules.ballInHand = true;

        check("I1 a stranger is not a player",
            match.isPlayer("mallory") === false);

        const verdict = match.validatePlacement("mallory", SPOT);

        check("I2 and their placement is refused as NOT_A_PLAYER",
            verdict.valid === false &&
            verdict.reason === SHOT_REJECT.NOT_A_PLAYER,
            JSON.stringify(verdict));

        check("I3 while a participant IS a player, so the same " +
            "handler still hands THEM the board",
            match.isPlayer("userA") === true);
    }

    // ========================================================
    quiet.log(
        `\n${passed} passed, ${failed} failed\n`);

    if (failed > 0) {
        process.exitCode = 1;
    }

}

run().catch((error) => {
    quiet.error(error);
    process.exitCode = 1;
});
