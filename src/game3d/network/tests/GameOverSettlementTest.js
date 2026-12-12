// ============================================================
// GAME OVER / SETTLEMENT STATE TEST
// ============================================================
//
// The client receives pool:gameOver TWICE - once when the server
// resolves the game, once when the money has actually moved.
// These assert that the second one transitions the SAME result
// state rather than creating a parallel one, that the winner is
// taken from the server payload and never from local GameRules,
// and that a confirmed settlement tears the match down.
//
// No database, no live money, no use of the existing locked
// escrows. Pure client-state assertions.
//
// Run: node src/game3d/network/tests/GameOverSettlementTest.js

import * as THREE from "three";

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import GameplayScene from "../../gameplay/GameplayScene.js";
import GameRules from "../../game/GameRules.js";

// CP313.4C: to put the turn into BALLS_MOVING, so the terminal
// result is held by the REAL mechanism rather than by assigning
// _pendingServerResult directly.
import { SHOT_STATE }
    from "../../gameplay/TurnController3D.js";
import { EIGHT_BALL } from "../../game/GameState.js";
import { formatUsdt, netGain } from "../../../shared/money.js";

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

/**
 * Strips comments so documentation cannot satisfy a check.
 *
 * ---- WHY (CP42) ----
 * R8 below asserts that the settlement call sits inside the
 * gameOver branch. It read the file RAW, so deleting the real
 * `settlePaidMatch(matchId, result.winnerId)` and leaving behind
 * a comment that merely mentions the name kept the assertion
 * green. A source assertion about production code must not be
 * satisfiable by prose about production code.
 */
const strip = (src) => src
    .split("\n")
    .filter((l) => {
        const t = l.trim();
        return !(t.startsWith("//") || t.startsWith("*") ||
            t.startsWith("/*"));
    })
    .join("\n");

/**
 * The balanced `{ ... }` block beginning at the first brace at or
 * after `from`, or "" if there is none.
 *
 * Returns "" for a negative `from` deliberately: callers pass an
 * indexOf() result directly, and -1 means the anchor is missing,
 * which must collapse the scope rather than widen it to the whole
 * file. String-aware; assumes comments already stripped.
 */
function blockAt(src, from) {

    if (typeof src !== "string" || from < 0) {
        return "";
    }

    const open = src.indexOf("{", from);

    if (open < 0) {
        return "";
    }

    let depth = 0;
    let quote = null;

    for (let i = open; i < src.length; i += 1) {

        const c = src[i];

        if (quote) {

            if (c === "\\") {
                i += 1;
            } else if (c === quote) {
                quote = null;
            }

            continue;

        }

        if (c === "\"" || c === "'" || c === "`") {
            quote = c;
        } else if (c === "{") {
            depth += 1;
        } else if (c === "}") {

            depth -= 1;

            if (depth === 0) {
                return src.slice(open, i + 1);
            }

        }

    }

    return "";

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

function section(t) {
    quiet.log(`\n  -- ${t} --`);
}

async function makeScene(manager, walletClient = null) {
    globalThis.window = noopListeners();
    try {
        return await GameplayScene.create({
            scene: new THREE.Scene(),
            camera: new THREE.PerspectiveCamera(50, 4 / 3, 0.1, 100),
            domElement,
            networkManager: manager,
            walletClient
        });
    } finally {
        delete globalThis.window;
    }
}

/** Records what the server was asked for; never computes money. */
function fakeWallet(result) {
    return {
        calls: 0,
        async getMyWallet() {
            this.calls += 1;
            return result;
        }
    };
}

const SETTLED_WIN = {
    matchId: "m1", winnerId: "userA", settled: true,
    status: "SETTLED", totalPot: 4000000,
    winnerStake: 2000000, loserStake: 2000000
};

const SETTLED_LOSS = { ...SETTLED_WIN, winnerId: "userB" };

/** Records HUD calls without needing a DOM. */
function fakeHud() {
    return {
        calls: [],
        // CP313.3A removed setSettlementState from this double.
        // CP313.3C removed disableMatchActions and the `disabled`
        // counter for the same reason: GameplayHUD implements
        // neither, production guarded both behind `&& this.hud.X`
        // and so never called either, and a double that answered
        // was manufacturing a product behaviour that does not
        // exist. The remark left here by CP313.3A - that
        // disableMatchActions was "still genuinely observable" -
        // was wrong: it was observable only on the double.
        //
        // What actually stops the post-game buttons is
        // hud.setActive(false), driven by syncEngineToView() when
        // the view leaves VIEW.MATCH; .p3d-hud--inactive is
        // display:none. That is main3d/GameplayHUD behaviour and
        // is not reachable from this DOM-free scene test, so it
        // is documented rather than faked here.
        render() {}
    };
}

function attach(scene, manager) {
    let disconnected = 0;
    scene.net = {
        matchId: "m1",
        localPlayerId: "userA",
        currentPlayerId: "userA",
        connected: true,
        network: manager,
        isAuthoritative() { return Boolean(this.matchId); },
        canShoot() { return Boolean(this.matchId); },
        claimShot: () => true,
        describeShot: () => ({}),
        maxReconciliationError: 0,
        pendingShot: { clientShotId: "s1" },
        shotInProgress: true,
        lastShotId: "s1",
        gameState: null,
        socket: { connected: true },
        requestSync() {},
        disconnect() { disconnected += 1; this.matchId = null; }
    };
    return () => disconnected;
}

async function run() {

    quiet.log("\nGAME OVER / SETTLEMENT STATE\n");

    // ---- 1. first event = pending ----
    section("1. immediate gameOver creates PENDING state");
    {
        const manager = { matchId: "m1", matchPlayers: [1, 2] };
        const scene = await makeScene(manager);
        scene.hud = fakeHud();
        attach(scene, manager);

        hush(() => scene._onGameOver({
            matchId: "m1", winnerId: "userA"
        }));

        check("1a result recorded", Boolean(scene.matchResult));

        check(
            "1b NOT marked settled",
            scene.matchResult.settled === false &&
            scene.matchResult.settlementPending === false
        );

        // CP313.3A: this asserted scene.hud.calls.length === 1,
        // counting calls into a test double's
        // setSettlementState - a method GameplayHUD has never
        // implemented. The double was the only thing that made
        // the assertion pass, so it proved the double worked, not
        // the product. Retargeted onto the real artifact: exactly
        // one result object exists, and it is the one the server
        // event produced.
        check(
            "1c exactly one result object, from this event",
            scene.matchResult !== null &&
            typeof scene.matchResult === "object" &&
            scene.matchResult.winnerId === "userA"
        );

        check(
            "1d match NOT torn down while pending",
            scene.net.matchId === "m1" &&
            manager.matchId === "m1"
        );

        check(
            "1e shooting still permitted while pending",
            scene.isNetworkMatch === true
        );
    }

    // ---- 4. authoritative winner, not local rules ----
    section("4. winner comes from payload, not GameRules");
    {
        const manager = { matchId: "m1", matchPlayers: [] };
        const scene = await makeScene(manager);
        scene.hud = fakeHud();
        attach(scene, manager);

        // Local rules deliberately claim the OPPOSITE.
        scene.rules.gameOver = true;
        scene.rules.winner = 1;

        hush(() => scene._onGameOver({
            matchId: "m1", winnerId: "userB"   // opponent won
        }));

        check(
            "4a local player marked as LOSER per server",
            scene.matchResult.won === false,
            `won=${scene.matchResult.won}`
        );

        check(
            "4b winnerId taken verbatim from payload",
            scene.matchResult.winnerId === "userB"
        );

        hush(() => scene._onGameOver({
            matchId: "m1", winnerId: "userA"
        }));

        check(
            "4c local player marked WINNER when server says so",
            scene.matchResult.won === true
        );
    }

    // ---- 2/5/6/7. settled:true ----
    section("2/5/6/7. settled:true finalises and tears down");
    {
        const manager = { matchId: "m1", matchPlayers: [1, 2] };
        const scene = await makeScene(manager);
        scene.hud = fakeHud();
        const disconnects = attach(scene, manager);

        scene._pendingServerResult = { stale: true };
        scene.lastShotPayload = { shotId: "s1" };

        hush(() => scene._onGameOver({
            matchId: "m1", winnerId: "userA"
        }));

        // CP313.3A: captured here so "one object, updated in
        // place" can be asserted against the real production
        // object rather than against two entries in a test
        // double's call log. The reference proves identity; the
        // snapshotted value proves the transition.
        const firstResult = scene.matchResult;
        const settledAfterFirst = scene.matchResult.settled;

        hush(() => scene._onGameOver({
            matchId: "m1", winnerId: "userA",
            settled: true, status: "SETTLED",
            totalPot: 4000000, winnerStake: 2000000,
            loserStake: 2000000
        }));

        check(
            "2a transitioned to settled",
            scene.matchResult.settled === true &&
            scene.matchResult.totalPot === 4000000
        );

        // CP313.3A: same claim, asserted on production state.
        // Object identity is the "one object" half; the snapshot
        // taken between the two events is the "updated in place"
        // half.
        // CP313.3A: the original counted two HUD calls with
        // settled false then true. Retargeted onto production
        // state via a snapshot taken between the two events.
        //
        // Deliberately NOT asserting object identity: _onGameOver
        // ASSIGNS a fresh object each time
        // (GameplayScene.js:1746), so "updated in place" was
        // never true of matchResult - it described the single
        // result CARD being updated rather than stacked. Only one
        // current result exists at a time, and it transitions.
        check(
            "5a one current result, transitioning pending -> settled",
            settledAfterFirst === false &&
            scene.matchResult.settled === true &&
            scene.matchResult !== firstResult
        );

        check(
            "6a shooting disabled after settlement",
            scene.canPlayerShoot() === false &&
            scene.isNetworkMatch === false
        );

        check(
            "7a adapter torn down via its own disconnect()",
            disconnects() === 1 && scene.net.matchId === null
        );

        check(
            "7b NetworkManager match state cleared",
            manager.matchId === null &&
            manager.matchPlayers.length === 0
        );

        check(
            "7c pending server result and shot payload cleared",
            scene._pendingServerResult === null &&
            scene.lastShotPayload === null
        );

        // CP313.3C: this counted the phantom
        // hud.disableMatchActions and was named for a behaviour
        // production never performed. Retargeted onto the real
        // adapter state _endPaidMatch() clears, which 7a and 7c
        // do not already cover - the in-flight shot the torn-down
        // match must not leave armed.
        check(
            "8a the in-flight shot state was cleared",
            scene.net.pendingShot === null &&
            scene.net.shotInProgress === false
        );
    }

    // ---- 3. settled:false stays pending ----
    section("3. settled:false keeps settlement pending");
    {
        const manager = { matchId: "m1", matchPlayers: [1, 2] };
        const scene = await makeScene(manager);
        scene.hud = fakeHud();
        const disconnects = attach(scene, manager);

        hush(() => scene._onGameOver({
            matchId: "m1", winnerId: "userA"
        }));

        hush(() => scene._onGameOver({
            matchId: "m1", winnerId: "userA",
            settled: false, settlementPending: true
        }));

        check(
            "3a marked settlement-pending, NOT settled",
            scene.matchResult.settled === false &&
            scene.matchResult.settlementPending === true
        );

        check(
            "3b match NOT torn down on failed settlement",
            disconnects() === 0 && manager.matchId === "m1"
        );

        check(
            "3c no payout figure claimed",
            scene.matchResult.totalPot === undefined
        );
    }

    // ---- offline unaffected ----
    section("offline regression");
    {
        const scene = await makeScene(null);

        check(
            "O1 offline scene ignores a stray gameOver safely",
            (() => {
                hush(() => scene._onGameOver({ winnerId: "x" }));
                return scene.isNetworkMatch === false;
            })()
        );

        check("O2 null payload is a no-op", (() => {
            const before = scene.matchResult;
            hush(() => scene._onGameOver(null));
            return scene.matchResult === before;
        })());
    }

    // ---- PHASE 17.5: payout + balance ----
    section("P1-P5. payout figures are stake-aware");
    {
        const scene = await makeScene({ matchId: "m1" });
        scene.hud = fakeHud();
        attach(scene, { matchId: "m1" });

        hush(() => scene._onGameOver(SETTLED_WIN));

        const r = scene.matchResult;

        check("P1 winner identified from server winnerId",
            r.won === true);

        check("P3a pot kept separate from net",
            r.totalPot === 4000000 && r.net === 2000000,
            `pot=${r.totalPot} net=${r.net}`);

        check("P4 winner net = pot - own stake",
            r.net === netGain(4000000, 2000000) &&
            r.ownStake === 2000000);

        check("P3b net is NOT the pot (no +4 USDT profit)",
            r.net !== r.totalPot);
    }

    {
        const scene = await makeScene({ matchId: "m1" });
        scene.hud = fakeHud();
        attach(scene, { matchId: "m1" });

        hush(() => scene._onGameOver(SETTLED_LOSS));

        const r = scene.matchResult;

        check("P2 loser identified from server winnerId",
            r.won === false);

        check("P5 loser's loss is their OWN stake, negative",
            r.ownStake === 2000000 && r.net === -2000000,
            `stake=${r.ownStake} net=${r.net}`);
    }

    section("P6-P9. balance is fetched, never computed");
    {
        const wallet = fakeWallet({
            ok: true,
            // A deliberately "impossible" figure: no combination
            // of pot, stake or prior balance in this test can
            // produce it, so if the client ever computed the
            // balance instead of reading it, this would not match.
            wallet: { availableBalance: 17777777,
                lockedBalance: 0, currency: "USDT" }
        });

        const scene = await makeScene({ matchId: "m1" }, wallet);
        scene.hud = fakeHud();
        attach(scene, { matchId: "m1" });

        hush(() => scene._onGameOver(SETTLED_WIN));
        await scene._refreshBalance(wallet);

        check("P6 wallet endpoint was called",
            wallet.calls >= 1);

        check("P7a balance is verbatim from the server",
            scene.matchResult.balance === 17777777,
            String(scene.matchResult.balance));

        check("P7b balance is not any locally derivable figure",
            ![4000000, 2000000, 20000000, 18000000]
                .includes(scene.matchResult.balance));

        check("P7c balanceUnavailable cleared on success",
            scene.matchResult.balanceUnavailable === false);
    }

    {
        const wallet = fakeWallet({
            ok: false, reason: "UNAUTHENTICATED"
        });

        const scene = await makeScene({ matchId: "m1" }, wallet);
        scene.hud = fakeHud();
        attach(scene, { matchId: "m1" });

        hush(() => scene._onGameOver(SETTLED_WIN));
        await scene._refreshBalance(wallet);

        check("P9a failed read shows NO balance",
            scene.matchResult.balance === undefined);

        check("P9b fallback flag set instead",
            scene.matchResult.balanceUnavailable === true);

        check("P9c settlement itself still reported as settled",
            scene.matchResult.settled === true);
    }

    section("P10. formatting is integer-exact");
    {
        check("P10a 2000000 → 2 USDT",
            formatUsdt(2000000) === "2 USDT",
            formatUsdt(2000000));

        check("P10b 2500000 → 2.5 USDT",
            formatUsdt(2500000) === "2.5 USDT",
            formatUsdt(2500000));

        check("P10c negative renders with a minus",
            formatUsdt(-2000000) === "-2 USDT",
            formatUsdt(-2000000));

        check("P10d signed gain renders with a plus",
            formatUsdt(2000000, { sign: true }) === "+2 USDT",
            formatUsdt(2000000, { sign: true }));

        check("P10e 1 unit does not round away",
            formatUsdt(1) === "0.000001 USDT",
            formatUsdt(1));
    }

    // ========================================================
    section("R. a re-rack never settles (CP34A)");
    // ========================================================
    //
    // The 8 on the break re-racks instead of losing. The whole
    // safety of that change rests on one thing: settlement is
    // reached only through `if (result.gameOver)` in server.js,
    // and a re-rack leaves gameOver false. If a re-rack ever set
    // it, the server would pay out a pot on a rack that is about
    // to be played again.
    //
    // Asserted from both ends - the rule that produces the flag,
    // and the handler that consumes it.
    {
        // ---- the rule end ----
        const rules = new GameRules();

        const result = rules.beginShot() && (() => {
            rules.recordFirstContact(1);
            rules.recordRailContact();
            rules.recordPocketed(EIGHT_BALL, false, 4);
            return rules.evaluate();
        })();

        check("R1 the 8 on the break re-racks",
            result.rerack === true);

        check(
            "R2 and leaves gameOver FALSE - the only thing " +
            "standing between a re-rack and a payout",
            result.gameOver === false,
            `gameOver=${result.gameOver}`);

        check("R3 with no winner to pay",
            result.winner === null);

        check("R4 the instance is not over either",
            rules.gameOver === false && rules.winner === null);
    }

    {
        // ---- the client end ----
        const manager = { socket: { connected: true } };
        const scene = await hush(() => makeScene(manager));
        attach(scene, manager);

        const before = scene.lastGameOver;

        hush(() => scene._applyServerResult({
            balls: [], cueBall: null,
            players: [
                { userId: "userA", seat: 1, group: "NONE" },
                { userId: "userB", seat: 2, group: "NONE" }
            ],
            playerId: "userA",
            nextPlayerSeat: 1,
            openTable: true,
            pottedBalls: [],
            foul: false, foulReason: null, legal: true,
            continuesTurn: false,
            firstContactBall: 1,
            pocketedBalls: [EIGHT_BALL],
            scratch: false, railContact: true,
            assignedGroup: null,
            ballInHand: false,
            gameOver: false, winnerId: null,
            rerack: true
        }));

        check("R5 no terminal game-over state is entered",
            scene.lastGameOver === before,
            `lastGameOver=${JSON.stringify(scene.lastGameOver)}`);

        check("R6 local rules stay live",
            scene.rules.gameOver === false &&
            scene.rules.winner === null);

        check("R7 and the client is set up for a fresh break",
            scene.rules.state === "BREAK",
            `state=${scene.rules.state}`);
    }

    {
        // ---- the handler end, at source ----
        //
        // Pinning the SHAPE of the settlement guard, not just its
        // current outcome: settlePaidMatch must stay inside the
        // gameOver branch. A future edit that moved it out - to
        // "record every shot", say - would settle re-racks without
        // any rule changing.
        // Comment-stripped: see strip()'s header. Raw source let
        // a comment naming settlePaidMatch stand in for the call.
        const server = strip(await readFile(
            path.join(REPO_ROOT, "server", "server.js"), "utf8"));

        // Scoped to the pool:shot handler on purpose. The file
        // has other legitimate callers - the function's own
        // declaration, and the disconnect-grace timer that settles
        // a forfeit - and counting them would pin unrelated code.
        //
        // ---- SCOPED FROM ITS OWN BLOCK (CP42) ----
        //
        // This used to slice from the pool:shot handler to the
        // pool:cueBallPlaced handler, which made the test depend
        // on the ORDER of two unrelated socket registrations:
        // moving cueBallPlaced above shot made indexOf return the
        // smaller index, the slice came back empty, and the suite
        // failed on a refactor that changed no behaviour at all.
        const shotHandler = blockAt(server,
            server.indexOf("socket.on(\"pool:shot\""));

        check("R8a the pool:shot handler was located",
            shotHandler.length > 0);

        const gameOverBranch = blockAt(shotHandler,
            shotHandler.indexOf("if (result.gameOver)"));

        check(
            "R8 settlePaidMatch is reached only inside " +
            "`if (result.gameOver)`",
            gameOverBranch.includes("settlePaidMatch("),
            "the gameOver branch, or the settlement inside it, " +
            "is missing");

        const inHandler = (shotHandler.match(/settlePaidMatch\(/g) ||
            []).length;

        const inBranch = (gameOverBranch.match(/settlePaidMatch\(/g) ||
            []).length;

        check("R9 and exactly once inside the pool:shot handler",
            inHandler === 1,
            `calls=${inHandler} in ${shotHandler.length} chars`);

        // ---- WAS A NEGATIVE PROXIMITY WINDOW (CP42) ----
        //
        // The old form asserted that "rerack" never appeared
        // within 200 characters of settlePaidMatch. Absence
        // within N characters is not absence: a genuine
        // rerack-keyed settlement placed 387 characters away
        // satisfied it completely. Distance was never the
        // invariant - CONTAINMENT is. Every settlement the
        // handler can reach must sit inside the authoritative
        // gameOver branch, so there is no room left for a second
        // one keyed on anything else, at any distance.
        check(
            "R10 every settlement in the handler is inside the " +
            "gameOver branch - no path keys on rerack",
            inHandler > 0 && inHandler === inBranch,
            `${inBranch} of ${inHandler} settlement call(s) are ` +
            "inside `if (result.gameOver)`");
    }

    // ========================================================
    section("S. CP313.4C authoritative terminal reconciliation");
    // ========================================================
    //
    // The defect this section exists for was found by a real
    // two-browser run, not by reasoning:
    //
    //   server: terminal shot resolved, potted=[8], foul=true,
    //           settled, winnerId=<userA's uuid>
    //   client: matchResult {settled:true, won:true, winnerId ok}
    //           rulesState "NEXT_TURN"
    //           rulesGameOver false
    //           rulesWinnerSeat null
    //
    // The result card was right and GameRules still believed the
    // game was in progress.
    //
    // Cause: pool:shotResult (terminal) arrives while the visual
    // replay is running, so _receiveAuthoritativeState HOLDS it
    // in _pendingServerResult. The settled pool:gameOver then
    // lands, _endPaidMatch() nulls that slot and disconnects the
    // adapter, and the held terminal payload - the only one
    // carrying gameOver, winnerId and the seat roster - is
    // discarded before _drainServerResult() can apply it.
    //
    // The hold is produced HERE by the real mechanism, not by
    // assigning _pendingServerResult: the turn state is put into
    // BALLS_MOVING so _isVisualShotActive() is genuinely true.

    /** A terminal pool:shotResult, in the server's real shape. */
    const terminalResult = (scene, winnerId) => {

        const balls = [];
        let cueBall = null;

        for (const ball of scene.rack.balls) {

            const p = ball.getPosition();

            const entry = {
                id: ball.number, x: p.x, y: p.y, z: p.z,
                qx: 0, qy: 0, qz: 0, qw: 1
            };

            if (ball === scene.rack.cueBall) {
                cueBall = entry;
            } else if (ball.number !== 8) {
                balls.push(entry);
            }

        }

        return {
            matchId: "m1",
            shotId: "s1",
            serverShotId: 2,
            playerId: "userA",
            balls,
            cueBall,

            // The roster _reconcileRules maps winnerId through.
            // Seats, not usernames.
            players: [
                { userId: "userA", seat: 1, group: "SOLIDS" },
                { userId: "userB", seat: 2, group: "STRIPES" }
            ],

            openTable: false,
            pottedBalls: [8],
            pocketedBalls: [8],
            gameOver: true,
            winnerId,
            rerack: false,
            foul: true,
            foulReason: "EIGHT_BALL_EARLY",
            legal: false,
            continuesTurn: false,
            nextPlayerSeat: 2,
            simulationSteps: 1,
            simulationMs: 1
        };

    };

    /** Drives the real hold path, then the settled game over. */
    const raceTerminalThenSettle = async (winnerId, settledEvent) => {

        const manager = { matchId: "m1", matchPlayers: [1, 2] };
        const scene = await makeScene(manager);

        scene.hud = fakeHud();

        const disconnects = attach(scene, manager);

        // The replay really is in flight, so
        // _receiveAuthoritativeState takes the HOLD branch.
        scene.turn.state = SHOT_STATE.BALLS_MOVING;

        const held = scene._receiveAuthoritativeState(
            terminalResult(scene, winnerId));

        return {
            scene, disconnects,
            heldReturn: held,
            wasHeld: scene._pendingServerResult !== null,
            settle: () => scene._onGameOver(settledEvent)
        };

    };

    {
        const run = await raceTerminalThenSettle(
            "userA", SETTLED_WIN);

        check("S1 a terminal result IS held during the replay",
            run.wasHeld === true &&
            run.heldReturn === undefined);

        check("S2 and rules are NOT yet terminal while held",
            run.scene.rules.gameOver === false);

        run.settle();

        // ---- A. the central proof ----
        check("S3 A: the settled gameOver reconciles rules",
            run.scene.rules.gameOver === true,
            `rules.gameOver=${run.scene.rules.gameOver} ` +
            `state=${run.scene.rules.state}`);

        // ---- B. winner -> seat ----
        check("S4 B: winnerId userA resolves to seat 1",
            run.scene.rules.winner === 1,
            `winner=${run.scene.rules.winner}`);

        check("S5 the held result was consumed, not leaked",
            run.scene._pendingServerResult === null);

        check("S6 the authoritative pots were applied",
            Array.isArray(run.scene.rules.pottedBalls) &&
            run.scene.rules.pottedBalls.includes(8));

        check("S7 the table is no longer open",
            run.scene.rules.openTable === false);

        // The teardown the drain must NOT have skipped.
        check("S8 the match was still torn down",
            run.disconnects() === 1 &&
            run.scene.net.matchId === null);

        // CP313.3B/3A: the result record is unchanged.
        check("S9 D: the settled result record is intact",
            run.scene.matchResult !== null &&
            run.scene.matchResult.settled === true &&
            run.scene.matchResult.winnerId === "userA" &&
            run.scene.matchResult.won === true);
    }

    {
        // ---- C. the loser resolves to the opposite seat ----
        const run = await raceTerminalThenSettle(
            "userB", SETTLED_LOSS);

        run.settle();

        check("S10 C: winnerId userB resolves to seat 2",
            run.scene.rules.winner === 2,
            `winner=${run.scene.rules.winner}`);

        check("S11 C: rules are terminal for the loser too",
            run.scene.rules.gameOver === true);

        check("S12 C: the local player is recorded as the loser",
            run.scene.matchResult.won === false &&
            run.scene.matchResult.winnerId === "userB");
    }

    {
        // ---- E. unsettled settlement is UNCHANGED ----
        //
        // CP313.3B: settled:false + settlementPending:true is
        // terminal but unsettled. _onGameOver does NOT tear the
        // match down for it, so nothing is drained and rules
        // stay exactly as they were. Proving this is what stops
        // the fix leaking into the forfeit/pending path.
        const manager = { matchId: "m1", matchPlayers: [1, 2] };
        const scene = await makeScene(manager);

        scene.hud = fakeHud();

        const disconnects = attach(scene, manager);

        scene.turn.state = SHOT_STATE.BALLS_MOVING;

        scene._receiveAuthoritativeState(
            terminalResult(scene, "userA"));

        scene._onGameOver({
            matchId: "m1", winnerId: "userA",
            settled: false, settlementPending: true
        });

        check("S13 E: a pending settlement does not tear down",
            disconnects() === 0 &&
            scene.net.matchId === "m1");

        check("S14 E: and therefore drains nothing",
            scene._pendingServerResult !== null);

        check("S15 E: the pending result record is unchanged",
            scene.matchResult.settled === false &&
            scene.matchResult.settlementPending === true);
    }

    {
        // ---- F. offline is untouched ----
        //
        // An offline scene has no adapter, so _endPaidMatch is
        // never reached and _applyServerResult is unreachable:
        // GameRules decides an offline game over by itself. The
        // drain must not have created a second path into it.
        const scene = await makeScene(null);

        check("S16 F: an offline scene holds no server result",
            scene._pendingServerResult === null &&
            scene.isNetworkMatch === false);

        check("S17 F: offline rules start non-terminal",
            scene.rules.gameOver === false);

        // Draining on an offline scene must be a silent no-op,
        // not a throw and not a state change.
        let threw = null;

        try {
            scene._drainServerResult();
        } catch (error) {
            threw = error;
        }

        check("S18 F: draining offline is a harmless no-op",
            threw === null &&
            scene.rules.gameOver === false,
            threw ? threw.message : "");
    }

    {
        // ---- the fix is where it claims to be ----
        //
        // Guards the ORDER, which is the whole fix: draining
        // after net.disconnect() would reproduce the defect
        // exactly, and would still pass every behavioural check
        // above only by accident of the fake adapter.
        const source = await readFile(
            new URL(
                "../../gameplay/GameplayScene.js",
                import.meta.url),
            "utf8");

        const body = source.slice(
            source.indexOf("_endPaidMatch() {"),
            source.indexOf("debugNetworkGame()"));

        const drainAt = body.indexOf("this._drainServerResult();");
        const disconnectAt = body.indexOf("this.net.disconnect();");
        const clearAt = body.indexOf(
            "this._pendingServerResult = null;");

        check("S19 the drain is inside _endPaidMatch",
            drainAt > -1);

        check("S20 it runs BEFORE the adapter is disconnected",
            drainAt > -1 && disconnectAt > drainAt,
            `drain=${drainAt} disconnect=${disconnectAt}`);

        check("S21 and BEFORE the held result is cleared",
            drainAt > -1 && clearAt > drainAt,
            `drain=${drainAt} clear=${clearAt}`);

        // GameplayScene has exactly ONE writer of
        // rules.gameOver, and it is the assignment inside
        // _reconcileRules. CP313.4C must not have added a
        // second - that would be the "second independent
        // game-over state machine" the checkpoint forbids.
        //
        // The first draft of this assertion demanded ZERO
        // writers and failed on the legitimate one. Counting
        // and locating is the real invariant.
        const writers =
            source.match(/this\.rules\.gameOver\s*=[^=]/g) || [];

        const reconcileBody = source.slice(
            source.indexOf("_reconcileRules(payload) {"),
            source.indexOf("_applyTurnTransition"));

        check("S22 exactly one writer of rules.gameOver remains",
            writers.length === 1,
            `found ${writers.length}`);

        check("S23 and it is the one inside _reconcileRules",
            /this\.rules\.gameOver\s*=\s*payload\.gameOver;/
                .test(reconcileBody));

        check("S24 _endPaidMatch itself assigns no rules state",
            !/this\.rules\./.test(body.replace(/\/\/[^\n]*/g, "")));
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
