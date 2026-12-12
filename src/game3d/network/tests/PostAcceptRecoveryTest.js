// ============================================================
// POST-ACCEPT RECOVERY TEST - CP37
// ============================================================
//
// A shot the server ACCEPTED and then failed to simulate.
//
// ---- WHAT WAS WRONG (CP35 finding A2) ----
//
// pool:shotAccepted starts the visual replay on BOTH clients. If
// the authoritative simulation then fails, pool:shotRejected
// arrives while the client is in BALLS_MOVING - and the two
// recovery calls in _onShotRejected are guarded to states it has
// already left:
//
//     turn.cancelPowering()   acts only from POWERING
//     turn.ready()            acts only from WAITING/SHOT_COMPLETE
//
// So both were no-ops, the replay ran to completion on a board the
// server never simulated, and nothing resynced. The player then
// aimed their next shot at phantom positions. The board only
// self-corrected one shot later, when the next successful result
// carried a snapshot.
//
// ---- WHAT CP37 DOES ----
//
// The two POST-ACCEPT rejections now carry the authoritative board,
// and the client recovers with the same two steps
// _abandonStalledReplay has always used: turn.reset() to leave
// BALLS_MOVING WITHOUT _completeShot(), then _applyServerResult().
// No local verdict is ever derived, because evaluate() is only
// reachable through _completeShot().
//
// ---- WHAT IT DOES NOT DO ----
//
// Section K. CP37 does not fix CP35 A3: applying authoritative
// state does not clear pockets.animating. That is CP38, and the
// assertion there records the fact rather than hiding it.
//
// Run: node src/game3d/network/tests/PostAcceptRecoveryTest.js

import * as THREE from "three";

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import GameplayScene from "../../gameplay/GameplayScene.js";
import PoolMatchState from "../../../../server/game/PoolMatchState.js";
import { SHOT_STATE } from "../../gameplay/TurnController3D.js";
import { GROUP } from "../../game/GameState.js";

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

function fakeAdapter(localPlayerId = "userA") {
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
        canShoot: () => true
    };
}

/** Counts GameRules.evaluate() calls without changing behaviour. */
function spyEvaluate(scene) {

    const state = { calls: 0 };
    const realFn = scene.rules.evaluate.bind(scene.rules);

    scene.rules.evaluate = (...args) => {
        state.calls += 1;
        return realFn(...args);
    };

    return state;

}

/** Puts the local turn machine into a live replay. */
function enterReplay(scene, state = SHOT_STATE.BALLS_MOVING) {
    scene.rules.beginShot();
    scene.turn.state = state;
}

/**
 * A REAL authoritative snapshot, taken from a real match after a
 * real break - so the recovery is applied to genuine server
 * positions rather than a hand-built object.
 */
async function realSnapshot(id, shots = 1) {

    const match = await hush(
        () => PoolMatchState.create(id, ["userA", "userB"]));

    for (let i = 0; i < shots; i += 1) {

        const shot = {
            direction: { x: 0, z: -1 },
            power: 0.35,
            clientShotId: `${id}-${i}`
        };

        match.validateShot("userA", shot);
        match.beginShot(shot);
        hush(() => match.resolveShot(shot.direction, 0.35));

    }

    return match;

}

async function run() {

    quiet.log("\nPOST-ACCEPT RECOVERY (CP37)");

    const match = await realSnapshot("cp37-src", 1);
    const SNAPSHOT = match.toSyncState();

    check("S0 the fixture snapshot carries a shotSequence",
        Number.isFinite(SNAPSHOT.shotSequence) &&
        SNAPSHOT.shotSequence >= 1,
        `seq=${SNAPSHOT.shotSequence}`);

    check("S1 and a full authoritative board",
        Array.isArray(SNAPSHOT.balls) &&
        SNAPSHOT.balls.length > 0 &&
        SNAPSHOT.balls[0].qw !== undefined,
        "positions and orientations");

    const rejection = (over = {}) => ({
        clientShotId: "shot-1",
        reason: "SIMULATION_FAILED",
        state: { ...SNAPSHOT, ...over }
    });

    // ========================================================
    section("A. rejection during BALLS_MOVING");
    // ========================================================
    {
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        const spy = spyEvaluate(s);

        enterReplay(s);

        check("A0 the client really is mid-replay",
            s.turn.getState() === SHOT_STATE.BALLS_MOVING &&
            s._isVisualShotActive() === true);

        hush(() => s._onShotRejected(rejection()));

        check(
            "A1 the replay was abandoned - the turn machine is no " +
            "longer in a visual shot",
            s._isVisualShotActive() === false,
            `state=${s.turn.getState()}`);

        check("A2 and ends re-armed at AIMING",
            s.turn.getState() === SHOT_STATE.AIMING,
            `state=${s.turn.getState()}`);

        check("A3 the authoritative board was applied",
            s.lastReconciliation !== null &&
            typeof s.lastReconciliation.maxPositionError ===
                "number");

        check("A4 the open shot record was closed (CP33)",
            s.rules.currentShot === null);

        check(
            "A5 evaluate() was NEVER called - no local verdict " +
            "from a shot that did not happen",
            spy.calls === 0, `calls=${spy.calls}`);

        check("A6 the rejection was recorded for diagnostics",
            s.lastRejection.reason === "SIMULATION_FAILED" &&
            s.lastRejection.shotId === "shot-1");
    }

    // ========================================================
    section("B. rejection during SHOOTING");
    // ========================================================
    {
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        const spy = spyEvaluate(s);

        enterReplay(s, SHOT_STATE.SHOOTING);

        check("B0 the stroke is playing",
            s._isVisualShotActive() === true);

        hush(() => s._onShotRejected(rejection()));

        check("B1 recovery leaves SHOOTING too",
            s.turn.getState() === SHOT_STATE.AIMING,
            `state=${s.turn.getState()}`);

        check("B2 with no local verdict",
            spy.calls === 0);
    }

    // ========================================================
    section("C. rejection after the replay has settled");
    // ========================================================
    //
    // turn.reset() is unconditional, so AIMING -> WAITING ->
    // (turn.ready in _applyServerResult) -> AIMING. Proven harmless
    // rather than assumed.
    {
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        const spy = spyEvaluate(s);

        s.turn.ready();

        check("C0 the client is idle at AIMING",
            s.turn.getState() === SHOT_STATE.AIMING &&
            s._isVisualShotActive() === false);

        hush(() => s._onShotRejected(rejection()));

        check("C1 it is still AIMING afterwards - reset is harmless",
            s.turn.getState() === SHOT_STATE.AIMING,
            `state=${s.turn.getState()}`);

        check("C2 the board was still reconciled",
            s.lastReconciliation !== null);

        check("C3 and no verdict was derived",
            spy.calls === 0);
    }

    // ========================================================
    section("D. a rejection with NO state is unchanged");
    // ========================================================
    {
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        enterReplay(s);

        const before = s.lastReconciliation;

        hush(() => s._onShotRejected({
            clientShotId: "shot-2",
            reason: "NOT_YOUR_TURN"
        }));

        check(
            "D1 no reconciliation happened - a pre-accept refusal " +
            "moved nothing, so there is nothing to put back",
            s.lastReconciliation === before);

        check(
            "D2 and the replay is NOT abandoned - existing " +
            "behaviour preserved exactly",
            s.turn.getState() === SHOT_STATE.BALLS_MOVING,
            `state=${s.turn.getState()}`);

        check("D3 the reason was still recorded",
            s.lastRejection.reason === "NOT_YOUR_TURN");
    }

    {
        // The ordinary pre-accept case: refused while POWERING.
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        s.turn.ready();
        s.turn.beginPowering();

        check("D4 the client is charging a shot",
            s.turn.getState() === SHOT_STATE.POWERING);

        hush(() => s._onShotRejected({ reason: "INVALID_POWER" }));

        check("D5 the charge is unwound to AIMING, as before",
            s.turn.getState() === SHOT_STATE.AIMING);
    }

    // ========================================================
    section("E. no stale pending state survives");
    // ========================================================
    {
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        enterReplay(s);

        // A result for the shot that is about to be abandoned,
        // deferred because the replay is live.
        const stale = { ...SNAPSHOT, _marker: "stale" };

        hush(() => s._receiveAuthoritativeState(stale));

        check("E0 it was deferred, not applied",
            s._pendingServerResult === stale);

        hush(() => s._onShotRejected(rejection({
            shotSequence: SNAPSHOT.shotSequence + 1,
            _marker: "recovery"
        })));

        check("E1 the pending slot was cleared by the recovery",
            s._pendingServerResult === null,
            JSON.stringify(s._pendingServerResult));

        // And it cannot come back: draining happens from
        // _completeShot, which turn.reset() bypasses entirely.
        hush(() => s._drainServerResult());

        check("E2 draining afterwards is a no-op",
            s._pendingServerResult === null);

        check("E3 the recovered state is the one that stands",
            s.lastServerResult === null ||
            s.lastServerResult._marker !== "stale");
    }

    // ========================================================
    section("F. recovery produces no local verdict");
    // ========================================================
    {
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        const spy = spyEvaluate(s);

        enterReplay(s);

        const before = {
            over: s.rules.gameOver,
            winner: s.rules.winner,
            shots: s.rules.shotCount,
            last: s.rules.lastResult
        };

        hush(() => s._onShotRejected(rejection()));

        check("F1 evaluate() not called", spy.calls === 0);

        check("F2 no game over invented",
            s.rules.gameOver === false && before.over === false);

        check("F3 no winner invented",
            s.rules.winner === null);

        check("F4 shotCount not advanced locally",
            s.rules.shotCount === before.shots,
            `${before.shots} -> ${s.rules.shotCount}`);

        check(
            "F5 no shot verdict fabricated - a syncState carries " +
            "no foul/legal/continuesTurn, so none is invented",
            s.rules.lastResult === before.last);

        check("F6 no foul on the HUD-facing record",
            s.rules.lastResult === null ||
            s.rules.lastResult.foul === false);
    }

    // ========================================================
    section("G. both clients recover");
    // ========================================================
    //
    // pool:shotRejected is room-scoped because pool:shotAccepted
    // was: BOTH clients started the replay. Recovery must not be
    // shooter-only, and must not assume a particular local state.
    {
        const shooter = await hush(() => makeScene());
        shooter.net = fakeAdapter("userA");

        const opponent = await hush(() => makeScene());
        opponent.net = fakeAdapter("userB");
        opponent.net.currentPlayerId = "userA";

        enterReplay(shooter);
        enterReplay(opponent);

        hush(() => shooter._onShotRejected(rejection()));
        hush(() => opponent._onShotRejected(rejection()));

        check("G1 the shooter recovered",
            shooter.turn.getState() === SHOT_STATE.AIMING &&
            shooter.lastReconciliation !== null);

        check("G2 the opponent recovered identically",
            opponent.turn.getState() === SHOT_STATE.AIMING &&
            opponent.lastReconciliation !== null);

        check(
            "G3 both hold the same authoritative seat",
            shooter.rules.currentPlayerId ===
                opponent.rules.currentPlayerId,
            `${shooter.rules.currentPlayerId} vs ` +
            `${opponent.rules.currentPlayerId}`);

        check("G4 and the same open-table state",
            shooter.rules.openTable === opponent.rules.openTable);
    }

    {
        // The opponent need not be mid-replay at all.
        const s = await hush(() => makeScene());
        s.net = fakeAdapter("userB");
        s.net.currentPlayerId = "userA";

        s.turn.ready();

        hush(() => s._onShotRejected(rejection()));

        check("G5 an idle opponent recovers without error",
            s.turn.getState() === SHOT_STATE.AIMING &&
            s.lastReconciliation !== null);
    }

    // ========================================================
    section("H. shotSequence freshness");
    // ========================================================
    {
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        check("H0 nothing tracked before the first state",
            s._authoritativeSequence === null);

        hush(() => s._receiveAuthoritativeState({
            ...SNAPSHOT, shotSequence: 5
        }));

        check("H1 the FIRST state is admitted",
            s._authoritativeSequence === 5,
            `seq=${s._authoritativeSequence}`);

        const afterFive = s.lastReconciliation;

        hush(() => s._receiveAuthoritativeState({
            ...SNAPSHOT, shotSequence: 4, _marker: "stale"
        }));

        check("H2 a LOWER sequence is refused",
            s._authoritativeSequence === 5 &&
            s.lastReconciliation === afterFive,
            `seq=${s._authoritativeSequence}`);

        hush(() => s._receiveAuthoritativeState({
            ...SNAPSHOT, shotSequence: 5, _marker: "equal"
        }));

        check(
            "H3 an EQUAL sequence is ADMITTED - a result and a " +
            "later sync for the same shot share one sequence",
            s._authoritativeSequence === 5 &&
            s.lastReconciliation !== afterFive);

        const afterEqual = s.lastReconciliation;

        hush(() => s._receiveAuthoritativeState({
            ...SNAPSHOT, shotSequence: 9
        }));

        check("H4 a GREATER sequence is admitted and remembered",
            s._authoritativeSequence === 9 &&
            s.lastReconciliation !== afterEqual);
    }

    {
        // The other wire name for the same token.
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        hush(() => s._receiveAuthoritativeState({
            ...SNAPSHOT, shotSequence: undefined, serverShotId: 7
        }));

        check(
            "H5 serverShotId is read too - shot results name the " +
            "sequence differently from syncState",
            s._authoritativeSequence === 7,
            `seq=${s._authoritativeSequence}`);
    }

    {
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        hush(() => s._receiveAuthoritativeState({
            ...SNAPSHOT, shotSequence: 6
        }));

        const before = s.lastReconciliation;

        // Absent, then non-numeric. Both are admitted and neither
        // moves the tracker: it is a freshness hint, not a
        // validation field, and dropping a payload for lacking it
        // would be a new failure mode.
        hush(() => s._receiveAuthoritativeState({
            ...SNAPSHOT, shotSequence: undefined,
            serverShotId: undefined
        }));

        check("H6 a MISSING sequence is admitted",
            s.lastReconciliation !== before);

        check("H7 and does not move the tracker",
            s._authoritativeSequence === 6,
            `seq=${s._authoritativeSequence}`);

        const beforeNaN = s.lastReconciliation;

        hush(() => s._receiveAuthoritativeState({
            ...SNAPSHOT, shotSequence: "nonsense"
        }));

        check("H8 a NON-NUMERIC sequence is admitted",
            s.lastReconciliation !== beforeNaN);

        check("H9 and also does not move the tracker",
            s._authoritativeSequence === 6);
    }

    {
        // The guard applies to the deferred path too, so an older
        // snapshot cannot displace a newer one in the pending slot.
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        enterReplay(s);

        hush(() => s._receiveAuthoritativeState({
            ...SNAPSHOT, shotSequence: 8, _marker: "newer"
        }));

        check("H10 the newer state is pending",
            s._pendingServerResult._marker === "newer");

        hush(() => s._receiveAuthoritativeState({
            ...SNAPSHOT, shotSequence: 3, _marker: "older"
        }));

        check(
            "H11 an older one does NOT displace it while deferred",
            s._pendingServerResult._marker === "newer");
    }

    {
        // A stale rejection cannot undo a newer result either.
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        hush(() => s._receiveAuthoritativeState({
            ...SNAPSHOT, shotSequence: 12
        }));

        const before = s.lastReconciliation;

        enterReplay(s);

        hush(() => s._onShotRejected(rejection({ shotSequence: 2 })));

        check(
            "H12 a rejection carrying STALE state is ignored - the " +
            "replay is not abandoned on it",
            s.lastReconciliation === before &&
            s.turn.getState() === SHOT_STATE.BALLS_MOVING,
            `state=${s.turn.getState()}`);
    }

    // ========================================================
    section("I. the server payload");
    // ========================================================
    {
        const strip = (src) => src
            .split("\n")
            .filter((l) => {
                const t = l.trim();
                return !(t.startsWith("//") || t.startsWith("*") ||
                    t.startsWith("/*"));
            })
            .join("\n");

        /**
         * The balanced `{ ... }` block beginning at the first
         * brace at or after `from`, or "" if there is none.
         *
         * Returns "" for a negative `from` deliberately: callers
         * pass an indexOf() result straight in, and -1 means the
         * anchor is missing, which must collapse the scope rather
         * than widen it. String-aware; comments already stripped.
         */
        const blockAt = (src, from) => {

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

        };

        const source = strip(await readFile(
            path.join(REPO_ROOT, "server", "server.js"), "utf8"));

        // ---- THE HANDLER'S OWN BLOCK, NOT A NEIGHBOUR (CP43) ----
        //
        // Was sliced from `socket.on("pool:shot"` to
        // `socket.on("pool:cueBallPlaced"` - an unrelated
        // registration that happened to sit next in the file. That
        // failed in both directions:
        //
        //   - Register cueBallPlaced ABOVE pool:shot and the end
        //     index falls below the start, slice() returns "", and
        //     I0/I2/I3 go red on production that never changed.
        //
        //   - Rename cueBallPlaced and indexOf returns -1, so
        //     slice(start, -1) runs to the end of the file: the
        //     "handler" grew from 4,493 bytes to 26,694, swallowing
        //     seven other socket handlers - and every assertion in
        //     this section stayed GREEN. The suite believed it was
        //     reading one handler while reading a third of the
        //     file.
        //
        // The balanced callback block is the handler and nothing
        // else, so neither the order nor the name of any other
        // registration can move this boundary.
        const handler = blockAt(source,
            source.indexOf("socket.on(\"pool:shot\""));

        check("I0 the handler was located", handler.length > 0);

        // Everything before setImmediate is pre-accept.
        const preAccept = handler.slice(
            0, handler.indexOf("setImmediate"));

        const postAccept = handler.slice(
            handler.indexOf("setImmediate"));

        check(
            "I1 pre-accept rejections carry NO state",
            !/state:/.test(preAccept),
            "validation refusals moved nothing");

        // Three since the shot clock (2026-12-06): no live match,
        // the clock refusing (opponent not at the table yet, or a
        // third timeout being settled), and validation.
        check("I2 there are pre-accept rejections to speak of",
            (preAccept.match(/pool:shotRejected/g) || [])
                .length === 3);

        check(
            "I3 BOTH post-accept rejections carry state",
            (postAccept.match(/state: authoritativeState\(\)/g) ||
                []).length === 2,
            `${(postAccept.match(/state: authoritativeState\(\)/g) ||
                []).length} of 2`);

        check(
            "I4 the snapshot is taken defensively - a throw while " +
            "snapshotting must not undo CP36's containment",
            /authoritativeState = \(\) => \{[\s\S]{0,400}?try \{[\s\S]{0,200}?toSyncState\(\)[\s\S]{0,300}?catch/
                .test(source));

        // ---- SCOPED TO THE CATCH BLOCK ITSELF (CP42) ----
        //
        // Was `catch \(error\) \{[\s\S]{0,300}?return undefined;`,
        // running at 229 of its 300 characters - roughly one line
        // of slack. Adding a second line to the error log would
        // have failed the build while the containment it guards
        // stayed perfectly correct. Worse, the window started at
        // the FIRST `catch (error) {` in the file, so it was only
        // incidentally looking at the snapshot helper at all.
        //
        // Now scoped to the snapshot helper, then to its own catch
        // block: the refusal has to be in the handler that owns
        // it, and the block can grow without limit.
        const snapshot = blockAt(source,
            source.indexOf("authoritativeState = () =>"));

        check("I5a the snapshot helper was located",
            snapshot.length > 0);

        check("I5 and degrades to a stateless rejection",
            blockAt(snapshot, snapshot.indexOf("catch (error)"))
                .includes("return undefined;"),
            "the catch, or its stateless return, is missing from " +
            "authoritativeState");

        check("I6 no new socket event was introduced",
            !/pool:(recover|resync|shotFailed)/.test(source));
    }

    {
        // The real payload, from a real failed simulation.
        const st = await hush(
            () => PoolMatchState.create("cp37-i", ["userA", "userB"]));

        const shot = {
            direction: { x: 0, z: -1 }, power: 0.5,
            clientShotId: "cp37-fail"
        };

        st.validateShot("userA", shot);
        st.beginShot(shot);

        const original = st.simulation.executeShot;
        st.simulation.executeShot = () => {
            throw new Error("injected");
        };

        let threw = false;

        try {
            hush(() => st.resolveShot(shot.direction, 0.5));
        } catch {
            threw = true;
        }

        st.simulation.executeShot = original;

        check("I7 the simulation failed as arranged", threw);

        const state = st.toSyncState();

        check(
            "I8 the snapshot taken after the failure reports the " +
            "lock RELEASED - the board to recover onto",
            state.shotInProgress === false);

        check("I9 and carries the full board",
            state.balls.length + (state.cueBall ? 1 : 0) === 16,
            `balls=${state.balls.length}`);

        check("I10 with the sequence the failed shot consumed",
            state.shotSequence === 1,
            `seq=${state.shotSequence}`);

        check("I11 and no settlement or verdict fields",
            !("foul" in state) &&
            !("legal" in state) &&
            !("continuesTurn" in state) &&
            !("settled" in state));

        st.simulation.dispose();
    }

    // ========================================================
    section("J. the match remains playable afterwards");
    // ========================================================
    {
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        enterReplay(s);

        hush(() => s._onShotRejected(rejection()));

        check("J1 the client can aim again",
            s.turn.canAim() === true);

        check("J2 the shot controller was re-armed",
            s.shot.hasFired === false &&
            s.shot.power === 0 &&
            s.shot.calledPocket === null);

        check("J3 english did not survive the failed shot",
            s.shot.englishX === 0 && s.shot.englishY === 0);

        // A newer authoritative result still applies normally.
        const newer = { ...SNAPSHOT,
            shotSequence: SNAPSHOT.shotSequence + 5 };

        hush(() => s._receiveAuthoritativeState(newer));

        check("J4 a later authoritative result is still accepted",
            s._authoritativeSequence === SNAPSHOT.shotSequence + 5);

        check("J5 the client did not emit anything back",
            s.net.pendingShot === null &&
            s.net.shotInProgress === false);
    }

    // ========================================================
    section("K. a drop in flight during recovery (CP38)");
    // ========================================================
    //
    // This section was written by CP37 to CHARACTERISE the bug it
    // deliberately left alone: recovery applied authoritative state
    // without clearing pockets.animating, so a ball the server said
    // was in play kept a stale drop and was hidden and marked
    // pocketed when that drop finished.
    //
    // CP37 made it reachable immediately rather than only through
    // the 30-second stall, and said so. CP38 fixed it, which is
    // what turned the old K1 red - the signal it was written to
    // give. It now asserts the fix from the recovery end; the
    // cancellation itself is covered in depth by
    // PocketAnimationRecoveryTest.
    {
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        enterReplay(s);

        const ball = s.rack.balls.find(
            (b) => !b.isCueBall && b.body);

        // Exactly the production mid-drop shape.
        s.pockets.animating.set(ball, {
            ball, elapsed: 0, fromX: 0, fromZ: 0,
            toX: 0, toZ: 0, index: 0, isCueBall: false
        });

        check("K0 a ball is mid-drop",
            s.pockets.isAnimating(ball) === true);

        hush(() => s._onShotRejected(rejection()));

        check(
            "K1 recovery CANCELS the stale drop for a ball the " +
            "server has in play (CP38)",
            s.pockets.isAnimating(ball) === false);

        check("K2 the recovery itself still completed",
            s.turn.getState() === SHOT_STATE.AIMING &&
            s.lastReconciliation !== null);

        // The consequence that mattered: finishing the old drop
        // must no longer be able to pocket or hide it.
        hush(() => s.pockets.updateAnimation(1));

        check("K3 and the abandoned drop can no longer pocket it",
            s.pockets.isPocketed(ball) === false &&
            ball.mesh.visible === true);
    }

    match.simulation.dispose();

    void GROUP;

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
