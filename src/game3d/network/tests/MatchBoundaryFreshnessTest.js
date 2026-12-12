// ============================================================
// MATCH BOUNDARY FRESHNESS TEST - CP40
// ============================================================
//
// One GameplayScene, two matches.
//
// ---- WHAT WAS WRONG (CP39 finding F1) ----
//
// CP37 added a freshness guard so a snapshot that crossed a newer
// one in flight could not move the table backwards. It compared
// the server's shotSequence against a high-water mark held on the
// scene.
//
// But shotSequence counts shots inside ONE PoolMatchState and
// restarts at zero in the next, and a single GameplayScene can
// play more than one match: _endPaidMatch() tears down the
// adapter without calling resetGame(), and the tournament "play
// next match" flow goes straight back through initializeNetwork().
//
// So a scene that finished match A on sequence 23 met match B's
// sequence 1, read 1 < 23, and silently refused it - and every
// authoritative state after it until B's count passed 23. The
// board sat on match A's final rack. No error, no warning, no log:
// _admitAuthoritativeSequence returned false and
// _receiveAuthoritativeState returned undefined.
//
// ---- THE TEST THAT MATTERS ----
//
// Section B. It MUST reuse the same scene instance for both
// matches - building a fresh scene for match B would construct a
// null tracker and pass no matter what the production code did.
// Section G is its counterweight: fixing the boundary must not
// make a straggling message from a retired match able to reopen
// its stream.
//
// Run: node src/game3d/network/tests/MatchBoundaryFreshnessTest.js

import * as THREE from "three";

import GameplayScene from "../../gameplay/GameplayScene.js";
import PoolMatchState from "../../../../server/game/PoolMatchState.js";
import { SHOT_STATE } from "../../gameplay/TurnController3D.js";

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
 * The adapter, with the match the client believes it is in.
 * initializeNetwork() sets matchId; _endPaidMatch() clears it via
 * adapter.disconnect(). The test moves it the same way.
 */
function fakeAdapter(matchId) {
    return {
        matchId,
        localPlayerId: "userA",
        currentPlayerId: "userA",
        connected: true,
        shotInProgress: false,
        pendingShot: null,
        lastServerResult: null,
        maxReconciliationError: 0,
        isAuthoritative: () => true,
        canShoot: () => true,

        // The real adapter's teardown, reproduced exactly: it
        // clears matchId, which is what makes isNetworkMatch false
        // and lets initializeNetwork() admit the next match.
        disconnect() {
            this.matchId = null;
        }
    };
}

/** A real authoritative snapshot for a real match. */
async function snapshotFor(matchId, shots = 0) {

    const match = await hush(
        () => PoolMatchState.create(matchId, ["userA", "userB"]));

    for (let i = 0; i < shots; i += 1) {

        const shot = {
            direction: { x: 0, z: -1 },
            power: 0.35,
            clientShotId: `${matchId}-${i}`
        };

        match.validateShot("userA", shot);
        match.beginShot(shot);
        hush(() => match.resolveShot(shot.direction, 0.35));

    }

    const state = match.toSyncState();

    match.simulation.dispose();

    return state;

}

/** Ends a paid match exactly as production does. */
function endMatch(scene) {
    hush(() => scene._endPaidMatch());
}

/** Starts the next match exactly as initializeNetwork would. */
function joinMatch(scene, matchId) {
    scene.net = fakeAdapter(matchId);
}

async function run() {

    quiet.log("\nMATCH BOUNDARY FRESHNESS (CP40)");

    const A = await snapshotFor("match-A", 1);
    const B = await snapshotFor("match-B", 1);

    check("S0 both fixtures carry their own matchId",
        A.matchId === "match-A" && B.matchId === "match-B");

    check("S1 and each names its own sequence",
        Number.isFinite(A.shotSequence) &&
        Number.isFinite(B.shotSequence),
        `A=${A.shotSequence} B=${B.shotSequence}`);

    const at = (state, over) => ({ ...state, ...over });

    // ========================================================
    section("A/B/C. the regression, on ONE scene");
    // ========================================================
    //
    // The whole point: the SAME GameplayScene plays both matches.
    {
        const s = await hush(() => makeScene());

        joinMatch(s, "match-A");

        hush(() => s._receiveAuthoritativeState(
            at(A, { shotSequence: 23 })));

        check("A1 match A establishes its stream at 23",
            s._authoritativeSequence === 23 &&
            s._authoritativeMatchId === "match-A",
            `seq=${s._authoritativeSequence} ` +
            `match=${s._authoritativeMatchId}`);

        const afterA = s.lastReconciliation;

        // Match A ends the way production ends it - which does NOT
        // call resetGame().
        endMatch(s);

        check("A2 the teardown does not clear the tracker",
            s._authoritativeSequence === 23,
            "so the fix cannot be teardown timing");

        joinMatch(s, "match-B");

        hush(() => s._receiveAuthoritativeState(
            at(B, { shotSequence: 1 })));

        check(
            "B1 match B sequence 1 IS ADMITTED on the same scene - " +
            "the assertion that fails without the fix",
            s.lastReconciliation !== afterA,
            "1 < 23 must not be read as stale across matches");

        check("C1 and match B becomes the tracked stream",
            s._authoritativeMatchId === "match-B" &&
            s._authoritativeSequence === 1,
            `match=${s._authoritativeMatchId} ` +
            `seq=${s._authoritativeSequence}`);
    }

    // ========================================================
    section("D/E/F. the guard still works inside match B");
    // ========================================================
    {
        const s = await hush(() => makeScene());

        joinMatch(s, "match-A");
        hush(() => s._receiveAuthoritativeState(
            at(A, { shotSequence: 23 })));

        endMatch(s);
        joinMatch(s, "match-B");

        hush(() => s._receiveAuthoritativeState(
            at(B, { shotSequence: 5 })));

        const afterFive = s.lastReconciliation;

        hush(() => s._receiveAuthoritativeState(
            at(B, { shotSequence: 0 })));

        check("D1 a LOWER sequence within match B is still refused",
            s.lastReconciliation === afterFive &&
            s._authoritativeSequence === 5,
            `seq=${s._authoritativeSequence}`);

        hush(() => s._receiveAuthoritativeState(
            at(B, { shotSequence: 5, _marker: "equal" })));

        check("E1 an EQUAL sequence is still admitted (CP37)",
            s.lastReconciliation !== afterFive &&
            s._authoritativeSequence === 5);

        const afterEqual = s.lastReconciliation;

        hush(() => s._receiveAuthoritativeState(
            at(B, { shotSequence: 9 })));

        check("F1 a GREATER sequence advances",
            s.lastReconciliation !== afterEqual &&
            s._authoritativeSequence === 9);
    }

    // ========================================================
    section("G. a retired match cannot reopen its stream");
    // ========================================================
    //
    // The counterweight to B. If ANY unfamiliar matchId were
    // adopted, a straggling message from match A would switch the
    // stream back and overwrite match B's board.
    {
        const s = await hush(() => makeScene());

        joinMatch(s, "match-A");
        hush(() => s._receiveAuthoritativeState(
            at(A, { shotSequence: 23 })));

        endMatch(s);
        joinMatch(s, "match-B");

        hush(() => s._receiveAuthoritativeState(
            at(B, { shotSequence: 4 })));

        const onB = s.lastReconciliation;

        // A late message from the match that has just ended.
        hush(() => s._receiveAuthoritativeState(
            at(A, { shotSequence: 99, _marker: "straggler" })));

        check("G1 a state from the RETIRED match is refused",
            s.lastReconciliation === onB,
            "even with a higher sequence number");

        check("G2 and the tracked stream is untouched",
            s._authoritativeMatchId === "match-B" &&
            s._authoritativeSequence === 4,
            `match=${s._authoritativeMatchId} ` +
            `seq=${s._authoritativeSequence}`);

        // A match this client has never been in is equally refused.
        hush(() => s._receiveAuthoritativeState(
            at(A, { matchId: "someone-elses", shotSequence: 500 })));

        check("G3 a foreign match is refused too",
            s._authoritativeMatchId === "match-B" &&
            s._authoritativeSequence === 4);
    }

    // ========================================================
    section("H. CP37 behaviour for partial payloads");
    // ========================================================
    {
        const s = await hush(() => makeScene());
        joinMatch(s, "match-A");

        hush(() => s._receiveAuthoritativeState(
            at(A, { shotSequence: 6 })));

        const before = s.lastReconciliation;

        hush(() => s._receiveAuthoritativeState(at(A, {
            shotSequence: undefined, serverShotId: undefined
        })));

        check("H1 a MISSING sequence is still admitted",
            s.lastReconciliation !== before);

        check("H2 and still does not move the tracker",
            s._authoritativeSequence === 6);

        const beforeNaN = s.lastReconciliation;

        hush(() => s._receiveAuthoritativeState(
            at(A, { shotSequence: "nonsense" })));

        check("H3 a NON-NUMERIC sequence is still admitted",
            s.lastReconciliation !== beforeNaN);

        check("H4 and still does not move the tracker",
            s._authoritativeSequence === 6);
    }

    {
        // A payload with no matchId at all stays on the current
        // stream - the protocol has always allowed partials and
        // CP40 does not start requiring the field.
        const s = await hush(() => makeScene());
        joinMatch(s, "match-A");

        hush(() => s._receiveAuthoritativeState(
            at(A, { shotSequence: 6 })));

        hush(() => s._receiveAuthoritativeState({
            balls: [], cueBall: null, shotSequence: 7
        }));

        check("H5 a payload with NO matchId stays on the stream",
            s._authoritativeMatchId === "match-A" &&
            s._authoritativeSequence === 7,
            `match=${s._authoritativeMatchId} ` +
            `seq=${s._authoritativeSequence}`);

        const before = s.lastReconciliation;

        hush(() => s._receiveAuthoritativeState({
            balls: [], cueBall: null, shotSequence: 2
        }));

        check("H6 and is still compared for staleness",
            s.lastReconciliation === before &&
            s._authoritativeSequence === 7);
    }

    // ========================================================
    section("I. recovery works across the boundary");
    // ========================================================
    {
        const s = await hush(() => makeScene());

        joinMatch(s, "match-A");
        hush(() => s._receiveAuthoritativeState(
            at(A, { shotSequence: 23 })));

        endMatch(s);
        joinMatch(s, "match-B");

        // A post-accept failure on match B's very first shot.
        s.rules.beginShot();
        s.turn.state = SHOT_STATE.BALLS_MOVING;

        hush(() => s._onShotRejected({
            clientShotId: "b-1",
            reason: "SIMULATION_FAILED",
            state: at(B, { shotSequence: 1 })
        }));

        check("I1 the replay is abandoned",
            s.turn.getState() === SHOT_STATE.AIMING,
            `state=${s.turn.getState()}`);

        check("I2 match B's board was applied despite 1 < 23",
            s.lastReconciliation !== null);

        check("I3 and match B is the tracked stream",
            s._authoritativeMatchId === "match-B" &&
            s._authoritativeSequence === 1);

        check("I4 the shot record was closed, not judged",
            s.rules.currentShot === null &&
            s.rules.gameOver === false);
    }

    // ========================================================
    section("J. no resetGame() is needed to play on");
    // ========================================================
    //
    // The lifecycle claim: the tournament path never calls
    // resetGame(), and it must not have to.
    {
        const s = await hush(() => makeScene());

        joinMatch(s, "match-A");
        hush(() => s._receiveAuthoritativeState(
            at(A, { shotSequence: 23 })));

        const resetSpy = { calls: 0 };
        const realReset = s.resetGame.bind(s);
        s.resetGame = (...args) => {
            resetSpy.calls += 1;
            return realReset(...args);
        };

        endMatch(s);
        joinMatch(s, "match-B");

        hush(() => s._receiveAuthoritativeState(
            at(B, { shotSequence: 1 })));

        check("J1 match B works with NO resetGame() call",
            resetSpy.calls === 0 &&
            s._authoritativeMatchId === "match-B",
            `resetGame calls=${resetSpy.calls}`);

        hush(() => s._receiveAuthoritativeState(
            at(B, { shotSequence: 2 })));

        check("J2 and the new stream keeps advancing",
            s._authoritativeSequence === 2);
    }

    // ========================================================
    section("K. resetGame() still clears the tracker");
    // ========================================================
    {
        const s = await hush(() => makeScene());

        joinMatch(s, "match-A");
        hush(() => s._receiveAuthoritativeState(
            at(A, { shotSequence: 23 })));

        check("K0 the tracker is set",
            s._authoritativeSequence === 23 &&
            s._authoritativeMatchId === "match-A");

        hush(() => s.resetGame());

        check("K1 resetGame clears BOTH the sequence and the match",
            s._authoritativeSequence === null &&
            s._authoritativeMatchId === null,
            `seq=${s._authoritativeSequence} ` +
            `match=${s._authoritativeMatchId}`);

        // And a fresh stream is then adopted from scratch.
        hush(() => s._receiveAuthoritativeState(
            at(A, { shotSequence: 2 })));

        check("K2 so any match can establish a new stream after it",
            s._authoritativeMatchId === "match-A" &&
            s._authoritativeSequence === 2);
    }

    // ========================================================
    section("L/M. nothing else moved");
    // ========================================================
    {
        const s = await hush(() => makeScene());

        const spy = { calls: 0 };
        const realFn = s.rules.evaluate.bind(s.rules);
        s.rules.evaluate = (...args) => {
            spy.calls += 1;
            return realFn(...args);
        };

        joinMatch(s, "match-A");
        hush(() => s._receiveAuthoritativeState(
            at(A, { shotSequence: 23 })));

        endMatch(s);
        joinMatch(s, "match-B");

        hush(() => s._receiveAuthoritativeState(
            at(B, { shotSequence: 1 })));

        check("L1 no local evaluate() was introduced",
            spy.calls === 0, `calls=${spy.calls}`);

        check("M1 no winner or game over was invented",
            s.rules.winner === null && s.rules.gameOver === false);

        check(
            "M2 turn ownership still comes from the server payload",
            s.rules.currentPlayerId === B.currentPlayerSeat,
            `${s.rules.currentPlayerId} vs ${B.currentPlayerSeat}`);

        check("M3 and the client emitted nothing back",
            s.net.pendingShot === null &&
            s.net.shotInProgress === false);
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
