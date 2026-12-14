// ============================================================
// AUTHORITATIVE RULES TEST - CHECKPOINT 11B
// ============================================================
//
// The server evaluates GameRules on its own simulation and
// broadcasts the verdict. Until now the client ALSO evaluated,
// over the cosmetic local replay, and nothing reconciled the two.
// Measured in a real two-browser run: the server reported
// foul=false while both clients derived FOUL / No ball contact
// from a replay the 30s watchdog had truncated.
//
// This suite covers the authority change:
//
//   network  -> the client does not judge; it applies the
//               server's verdict and rules state
//   offline  -> unchanged, GameRules.evaluate() still decides
//
// The regression baseline for offline behaviour is
// GameRulesCharacterizationTest.js (86 assertions, committed at
// b88c32a). It is NOT modified by this checkpoint - if the
// authority change leaked into offline play, that suite fails.
//
// Run: node src/game3d/network/tests/AuthoritativeRulesTest.js

import * as THREE from "three";

import GameplayScene from "../../gameplay/GameplayScene.js";
import PoolMatchState from "../../../../server/game/PoolMatchState.js";
import { MAX_SIMULATION_STEPS }
    from "../../../../server/game/ServerPoolSimulation.js";
import { GROUP, GAME_STATE, EIGHT_BALL } from "../../game/GameState.js";
import { SHOT_STATE } from "../../gameplay/TurnController3D.js";
import {
    isOutOfBounds,
    LIMIT_X
} from "../../gameplay/OffTableController.js";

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

/** Minimal adapter: enough for isNetworkMatch to be true. */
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
    const real = scene.rules.evaluate.bind(scene.rules);

    scene.rules.evaluate = (...args) => {
        state.calls += 1;
        return real(...args);
    };

    return state;

}

/**
 * Moves object balls out of the way of a staged shot.
 *
 * ---- WHY NOT (900, 900) ANY MORE (CP34B) ----
 *
 * These sections used to park unwanted balls at (900 + n, 900),
 * which is nine hundred units off the table. That was a harmless
 * way of saying "ignore this ball" right up until off-table
 * detection existed, at which point every parked ball became a
 * genuine escape and fouled the shot under test - correctly.
 *
 * So "out of the way" now means out of the way ON the table: two
 * rows against the far rail, spaced wider than a ball diameter so
 * nothing overlaps, as far from every staged shot as the cloth
 * allows. The balls are still inert; they are simply somewhere
 * legal while being inert.
 *
 * @param {GameplayScene} g
 * @param {number[]} [keep] - ball numbers to leave where they are.
 */
function parkAside(g, keep = []) {

    // Comfortably inside |x| <= 2.292 and |z| <= 4.692, the
    // playable area less one ball radius.
    const ROWS = [-4.3, -4.0];
    const FIRST_X = -2.1;
    const STEP = 0.3;          // > one ball diameter (0.2732)
    const PER_ROW = 8;

    let slot = 0;

    for (const ball of g.rack.balls) {

        if (
            ball === g.rack.cueBall ||
            !ball.body ||
            keep.includes(ball.number)
        ) {
            continue;
        }

        const row = Math.floor(slot / PER_ROW);
        const col = slot % PER_ROW;

        ball.stop();

        ball.setPosition(
            FIRST_X + col * STEP,
            ROWS[Math.min(row, ROWS.length - 1)]
        );

        slot += 1;

    }

}

/** Drives the real onShotComplete path with a settled board. */
function completeShot(scene) {

    scene.rules.beginShot();
    scene.turn.state = SHOT_STATE.BALLS_MOVING;
    scene.turn._allBallsResting = () => true;

    // 0.28s of rest satisfies REST_STABLE_TIME and fires
    // _completeShot -> onShotComplete, the real production path.
    hush(() => scene.turn.update(0.3));

}

async function run() {

    quiet.log("\nAUTHORITATIVE RULES");

    // ========================================================
    section("A. network does not locally evaluate");
    // ========================================================
    {
        const s = await hush(() => makeScene());

        s.net = fakeAdapter();

        const spy = spyEvaluate(s);

        completeShot(s);

        check("A1 rules.evaluate() is NOT called in a network match",
            spy.calls === 0, `calls=${spy.calls}`);

        check("A2 and no local verdict was produced",
            s.rules.lastResult === null,
            `lastResult=${JSON.stringify(s.rules.lastResult)}`);
    }

    // ========================================================
    section("B. offline still evaluates");
    // ========================================================
    {
        const s = await hush(() => makeScene());

        // net stays null => isNetworkMatch is false.
        const spy = spyEvaluate(s);

        completeShot(s);

        check("B1 rules.evaluate() IS called offline",
            spy.calls === 1, `calls=${spy.calls}`);

        check("B2 and a local verdict exists",
            s.rules.lastResult !== null);

        check(
            "B3 offline verdict matches the characterization " +
            "baseline: no contact is a NO_CONTACT foul",
            s.rules.lastResult.foul === true &&
            s.rules.lastResult.foulReason === "NO_CONTACT",
            `reason=${s.rules.lastResult.foulReason}`);

        check("B4 and it gave the opponent ball in hand",
            s.rules.ballInHand === true);
    }

    // ========================================================
    section("C. group reconciliation");
    // ========================================================
    {
        const s = await hush(() => makeScene());

        s.net = fakeAdapter();

        // Deliberately wrong local state.
        s.rules.players[0].group = GROUP.STRIPES;
        s.rules.players[1].group = GROUP.SOLIDS;

        s._reconcileRules({
            players: [
                { userId: "userA", seat: 1, group: GROUP.SOLIDS },
                { userId: "userB", seat: 2, group: GROUP.STRIPES }
            ]
        });

        check("C1 seat 1 is corrected",
            s.rules.players[0].group === GROUP.SOLIDS,
            `group=${s.rules.players[0].group}`);

        check("C2 seat 2 is corrected",
            s.rules.players[1].group === GROUP.STRIPES,
            `group=${s.rules.players[1].group}`);
    }

    {
        const s = await hush(() => makeScene());

        s.net = fakeAdapter();
        s.rules.players[0].group = GROUP.SOLIDS;

        // GROUP.NONE is a legitimate authoritative value and must
        // not be skipped by a truthiness test.
        s._reconcileRules({
            players: [{ userId: "userA", seat: 1, group: GROUP.NONE }]
        });

        check("C3 GROUP.NONE overwrites an assigned group",
            s.rules.players[0].group === GROUP.NONE,
            `group=${s.rules.players[0].group}`);
    }

    // ========================================================
    section("D. openTable reconciliation, both directions");
    // ========================================================
    {
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        s.rules.openTable = true;
        s._reconcileRules({ openTable: false });

        check("D1 false overwrites true",
            s.rules.openTable === false);

        s._reconcileRules({ openTable: true });

        check("D2 true overwrites false",
            s.rules.openTable === true);
    }

    // ========================================================
    section("E. cumulative pottedBalls");
    // ========================================================
    {
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        s.rules.pottedBalls = [1, 2, 3];

        s._reconcileRules({ pottedBalls: [4, 5] });

        check("E1 the authoritative list replaces the local one",
            JSON.stringify(s.rules.pottedBalls) === "[4,5]",
            `potted=${JSON.stringify(s.rules.pottedBalls)}`);

        s._reconcileRules({ pottedBalls: [] });

        check("E2 an EMPTY authoritative list still overwrites",
            Array.isArray(s.rules.pottedBalls) &&
            s.rules.pottedBalls.length === 0,
            `potted=${JSON.stringify(s.rules.pottedBalls)}`);

        // The list is copied, not aliased.
        const source = [7, 8];
        s._reconcileRules({ pottedBalls: source });
        source.push(9);

        check("E3 the list is copied, not aliased to the payload",
            s.rules.pottedBalls.length === 2,
            `potted=${JSON.stringify(s.rules.pottedBalls)}`);
    }

    // ========================================================
    section("F. authoritative verdict overwrites local");
    // ========================================================
    {
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        // A wrong local verdict, exactly as a truncated replay
        // produced in the real run.
        s.rules.lastResult = {
            player: 1, playerGroup: GROUP.NONE, openTable: true,
            isBreak: false, firstContactBall: null,
            pocketedBalls: [], cueBallScratch: false,
            railContact: false,
            foul: true, foulReason: "NO_CONTACT",
            legal: false, continuesTurn: false,
            assignedGroup: null, winner: null, gameOver: false
        };

        s._reconcileRules({
            foul: false,
            foulReason: null,
            legal: true,
            continuesTurn: true,
            firstContactBall: 1,
            pocketedBalls: [1, 2],
            scratch: false,
            railContact: true,
            assignedGroup: GROUP.SOLIDS
        });

        const v = s.rules.lastResult;

        check("F1 foul=false overwrites a local foul=true",
            v.foul === false, `foul=${v.foul}`);

        check("F2 foulReason is cleared to null",
            v.foulReason === null, `reason=${v.foulReason}`);

        check("F3 legal=true overwrites local legal=false",
            v.legal === true);

        check("F4 continuesTurn reconciles",
            v.continuesTurn === true);

        check("F5 firstContactBall reconciles",
            v.firstContactBall === 1);

        check("F6 pocketedBalls reconciles",
            JSON.stringify(v.pocketedBalls) === "[1,2]");

        check("F7 railContact reconciles",
            v.railContact === true);

        check("F8 assignedGroup reconciles",
            v.assignedGroup === GROUP.SOLIDS);

        check(
            "F9 the wire's `scratch` maps onto cueBallScratch",
            v.cueBallScratch === false);

        check("F10 lastShotResult points at the same verdict",
            s.lastShotResult === v);
    }

    {
        // scratch=true must map across too, not just false.
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        s._reconcileRules({ scratch: true });

        check("F11 scratch=true maps onto cueBallScratch",
            s.rules.lastResult.cueBallScratch === true);
    }

    // ========================================================
    section("G. partial payloads");
    // ========================================================
    {
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        s.rules.openTable = false;
        s.rules.pottedBalls = [1, 2];
        s.rules.players[0].group = GROUP.SOLIDS;

        // A payload carrying NONE of those keys.
        s._reconcileRules({ foul: true });

        check("G1 an omitted openTable is not erased",
            s.rules.openTable === false);

        check("G2 an omitted pottedBalls is not erased",
            JSON.stringify(s.rules.pottedBalls) === "[1,2]");

        check("G3 an omitted group is not erased",
            s.rules.players[0].group === GROUP.SOLIDS);

        check("G4 the field that WAS present applied",
            s.rules.lastResult.foul === true);
    }

    {
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        s.rules.gameOver = false;

        // Explicit false must still be applied, and explicit
        // undefined-as-a-key must not be confused with absent.
        s._reconcileRules({ gameOver: true });

        check("G5 gameOver=true applies",
            s.rules.gameOver === true);

        check(
            "G6 and blocks a new shot - beginShot() returns null",
            s.rules.beginShot() === null);

        s._reconcileRules({ gameOver: false });

        check("G7 gameOver=false applies",
            s.rules.gameOver === false);
    }

    {
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        s.rules.lastResult = null;

        // No verdict keys at all: nothing must be fabricated.
        s._reconcileRules({
            openTable: true,
            pottedBalls: [],
            players: [
                { userId: "userA", seat: 1, group: GROUP.NONE }
            ]
        });

        check(
            "G8 a payload with no verdict does NOT invent one",
            s.rules.lastResult === null,
            `lastResult=${JSON.stringify(s.rules.lastResult)}`);
    }

    // ========================================================
    section("H. reconnect via pool:syncState");
    // ========================================================
    {
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        // Wrong local state, as a reconnecting client would hold.
        s.rules.openTable = true;
        s.rules.pottedBalls = [];
        s.rules.players[0].group = GROUP.NONE;
        s.rules.players[1].group = GROUP.NONE;
        s.rules.lastResult = null;

        // The real toSyncState() shape - no shot verdict in it.
        s._reconcileRules({
            matchId: "m1",
            matchStatus: "PLAYING",
            players: [
                { userId: "userA", seat: 1, group: GROUP.SOLIDS,
                    connected: true },
                { userId: "userB", seat: 2, group: GROUP.STRIPES,
                    connected: true }
            ],
            currentPlayerId: "userB",
            currentPlayerSeat: 2,
            gameState: GAME_STATE.NEXT_TURN,
            openTable: false,
            pottedBalls: [1, 2, 3],
            ballInHand: false,
            shotSequence: 3,
            gameOver: false,
            winnerId: null
        });

        check("H1 groups are restored from syncState",
            s.rules.players[0].group === GROUP.SOLIDS &&
            s.rules.players[1].group === GROUP.STRIPES);

        check("H2 openTable is restored",
            s.rules.openTable === false);

        check("H3 cumulative pottedBalls are restored",
            JSON.stringify(s.rules.pottedBalls) === "[1,2,3]");

        check("H4 the current seat is restored",
            s.rules.currentPlayerId === 2,
            `seat=${s.rules.currentPlayerId}`);

        check(
            "H5 NO shot verdict is fabricated from a syncState",
            s.rules.lastResult === null,
            `lastResult=${JSON.stringify(s.rules.lastResult)}`);

        // The payload carried gameState: NEXT_TURN. The local
        // state machine has not run a shot, so it is still BREAK
        // and must stay there - GAME_STATE is the client's own
        // shot lifecycle, not server data.
        check(
            "H6 rules.state is NOT overwritten by payload.gameState",
            s.rules.state === GAME_STATE.BREAK,
            `state=${s.rules.state} (payload said NEXT_TURN)`);
    }

    {
        // winnerId maps back to a seat using the payload roster.
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        s._reconcileRules({
            players: [
                { userId: "userA", seat: 1, group: GROUP.SOLIDS },
                { userId: "userB", seat: 2, group: GROUP.STRIPES }
            ],
            gameOver: true,
            winnerId: "userB"
        });

        check("H7 winnerId is mapped to the correct seat",
            s.rules.winner === 2, `winner=${s.rules.winner}`);

        s._reconcileRules({ winnerId: null });

        check("H8 a null winnerId clears the local winner",
            s.rules.winner === null);
    }

    // ========================================================
    section("I. offline is not reconciled");
    // ========================================================
    {
        const s = await hush(() => makeScene());

        // net stays null.
        s.rules.openTable = true;

        hush(() => s._applyServerResult({
            openTable: false,
            balls: [],
            cueBall: null
        }));

        check(
            "I1 _applyServerResult does not touch rules offline",
            s.rules.openTable === true,
            `openTable=${s.rules.openTable}`);
    }

    // ========================================================
    section("J. the REAL resolveShot() payload");
    // ========================================================
    //
    // Every section above drives _reconcileRules() with a
    // hand-built payload, which cannot see what the SERVER
    // actually puts on the wire. This one runs the real path:
    //
    //   GameRules.evaluate()
    //     -> PoolMatchState.resolveShot()
    //       -> the authoritative post-shot payload
    //
    // ---- WHY IT EXISTS ----
    // A mutation audit found that changing
    //
    //     openTable: this.rules.openTable      (post-shot)
    // to
    //     openTable: result.openTable          (PRE-shot snapshot)
    //
    // left the ENTIRE suite green - 99 suites, 4829 assertions.
    // The two differ on exactly one shot in a game: the one that
    // pots a ball on an open table and assigns groups. That is
    // the shot staged below, so the mutation now fails here.
    {
        const st = await hush(
            () => PoolMatchState.create("m1", ["userA", "userB"]));

        const g = st.simulation.gameplay;

        // A real break, so the next shot is not a break - groups
        // are never assigned on the break.
        st.beginShot({
            direction: { x: 0, z: -1 },
            // 0.7 since the balls grew to x1.32825 (2026-12-07):
            // a 0.6 break now sends too few balls to a rail - an
            // ILLEGAL_BREAK, ball in hand - and the staged shot
            // after it was refused. 0.7 is legal and pots nothing,
            // which is what 0.6 did with the smaller balls.
            // 0.6 since 2026-12-14: the P1 recalibration (p^1.5
            // curve, halved cloth decel, livelier cushions) made
            // 0.7 pot a ball, and N11 needs all 15 on the board.
            power: 0.6,
            clientShotId: "break"
        });

        hush(() => st.resolveShot({ x: 0, z: -1 }, 0.6));

        check("J0 the table is still open after the break",
            st.rules.openTable === true);

        // Clear the table down to one object ball, so the shot
        // below is unambiguous. Physics, contact detection, rules
        // evaluation and the payload are all still the real path -
        // only the LAYOUT is staged.
        parkAside(g);

        const target = g.rack.balls.find((b) => b.number === 1);

        check("J0b ball 1 survived the break and can be staged",
            Boolean(target && target.body));

        const BX = 0;
        const BZ = 4.0;

        target.stop();
        target.setPosition(BX, BZ);

        // Ghost-ball geometry, computed rather than guessed: the
        // cue must arrive along the ball->pocket line, contacting
        // one diameter short of the ball. Cutting it this way
        // sends the cue ball off the tangent and NOT into the
        // pocket, which is what keeps the shot legal - every
        // straight-on attempt scratched.
        const POCKET = { x: 2.4, z: 4.8 };

        const ux = POCKET.x - BX;
        const uz = POCKET.z - BZ;
        const um = Math.hypot(ux, uz);

        const dir = { x: ux / um, z: uz / um };

        const ghostX = BX - 2 * target.radius * dir.x;
        const ghostZ = BZ - 2 * target.radius * dir.z;

        const BACK = 1.5;

        g.rack.cueBall.stop();
        g.rack.cueBall.setPosition(
            ghostX - BACK * dir.x,
            ghostZ - BACK * dir.z
        );

        // ---- POWER WAS 0.45, NOW 0.20 (CP12) ----
        //
        // Only the power changed; the geometry, the assertions and
        // what this section proves are all untouched.
        //
        // Under the old velocity-proportional damping a ball
        // coasted v/k. Under CLOTH_ROLLING_DECEL it coasts
        // v^2/2a, which at 0.45 (11.3 u/s) is roughly four times
        // further - the cue ball potted ball 1 exactly as before
        // and then careered on around the table until it fell in a
        // pocket, turning a legal pot into a SCRATCH and taking
        // J1, J2, J4, J5, J9 and J10 with it.
        //
        // 0.20 pots ball 1 cleanly and leaves the cue ball dead.
        // The margin is wide, not lucky: every power from 0.05 to
        // 0.30 was measured and all six give
        // foul=false potted=[1] assigned=SOLIDS openTable=false.
        const POWER = 0.20;

        st.beginShot({
            direction: dir, power: POWER, clientShotId: "pot"
        });

        // call-shot (2026-12-08): POCKET above is pocket 5, and it is named
        const resolved = hush(() => st.resolveShot(dir, POWER, 0, 0, 5));

        // ---- the shot did what the test needs ----
        check("J1 the shot legally potted ball 1",
            resolved.foul === false &&
            resolved.pocketedBalls.includes(1),
            `foul=${resolved.foul} ` +
            `potted=${JSON.stringify(resolved.pocketedBalls)} ` +
            `reason=${resolved.foulReason}`);

        check("J2 which assigned a group",
            resolved.assignedGroup === GROUP.SOLIDS,
            `assigned=${resolved.assignedGroup}`);

        // ---- PRE-shot state, from the shot record ----
        //
        // rules.lastResult IS the shot record createShotResult()
        // built at beginShot(), so its openTable is the snapshot
        // taken BEFORE the shot ran.
        check("J3 the PRE-shot snapshot recorded openTable = true",
            st.rules.lastResult.openTable === true,
            `result.openTable=${st.rules.lastResult.openTable}`);

        // ---- POST-shot authoritative state ----
        check(
            "J4 the payload reports openTable = FALSE - the " +
            "post-shot truth, not the pre-shot snapshot",
            resolved.openTable === false,
            `payload.openTable=${resolved.openTable}`);

        // The assertion that kills the mutation: the two values
        // genuinely differ on this shot, so sending the wrong one
        // cannot pass by coincidence.
        check(
            "J5 payload.openTable differs from result.openTable " +
            "on this shot, so the source is proven",
            resolved.openTable !== st.rules.lastResult.openTable,
            `payload=${resolved.openTable} ` +
            `record=${st.rules.lastResult.openTable}`);

        check("J6 rules.openTable agrees with the payload",
            st.rules.openTable === resolved.openTable);

        // ---- authoritative groups on the wire ----
        check("J7 the payload carries per-player groups",
            Array.isArray(resolved.players) &&
            resolved.players.length === 2);

        check("J8 with seats and user ids",
            resolved.players[0].seat === 1 &&
            resolved.players[0].userId === "userA" &&
            resolved.players[1].seat === 2 &&
            resolved.players[1].userId === "userB");

        check(
            "J9 and complementary groups, matching the server rules",
            resolved.players[0].group ===
                st.rules.players[0].group &&
            resolved.players[1].group ===
                st.rules.players[1].group &&
            resolved.players[0].group !== GROUP.NONE &&
            resolved.players[1].group !== GROUP.NONE,
            `groups=${JSON.stringify(
                resolved.players.map((p) => p.group))}`);

        // ---- cumulative, not per-shot ----
        check("J10 pottedBalls is the CUMULATIVE list",
            Array.isArray(resolved.pottedBalls) &&
            resolved.pottedBalls.includes(1),
            `potted=${JSON.stringify(resolved.pottedBalls)}`);

        check("J11 and matches the server's own running list",
            JSON.stringify(resolved.pottedBalls) ===
                JSON.stringify(st.rules.pottedBalls));
    }

    // ========================================================
    section("K. the shot record does not outlive its shot");
    // ========================================================
    //
    // ---- WHAT WAS WRONG (CP32 findings D1 and D2) ----
    //
    // _reconcileRules reused rules.lastResult when one existed and
    // mutated it in place, so ONE object served the entire match.
    // The nine verdict fields were overwritten every shot, but
    // every other field - player, playerGroup, openTable, isBreak,
    // calledPocket, pocketedIn, winner, gameOver - kept the values
    // it was born with and went on describing the opening shot.
    //
    // Separately, beginShot() opened a shot record on this client
    // when the impulse landed, and evaluate() was the only thing
    // that ever closed one. Since evaluate() must never run on an
    // authoritative client, the record stayed open for the whole
    // match and GAME_STATE never left SHOT_IN_PROGRESS.
    //
    // The fix must not smuggle a second verdict in: K6 is the
    // assertion that keeps this honest.

    /** A complete, realistic pool:shotResult payload. */
    const shotResult = (over) => ({
        playerId: "userA",
        players: [
            { userId: "userA", seat: 1, group: GROUP.SOLIDS },
            { userId: "userB", seat: 2, group: GROUP.STRIPES }
        ],
        nextPlayerSeat: 2,
        foul: false,
        foulReason: null,
        legal: true,
        continuesTurn: false,
        firstContactBall: 1,
        pocketedBalls: [1],
        scratch: false,
        railContact: true,
        assignedGroup: null,
        ballInHand: false,
        gameOver: false,
        ...over
    });

    {
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        s._reconcileRules(shotResult());

        const first = s.rules.lastResult;

        // A field no payload carries. If the object were reused,
        // this would still be here after the next shot.
        first.pocketedIn[8] = 4;

        s._reconcileRules(shotResult({
            pocketedBalls: [2], firstContactBall: 2
        }));

        const second = s.rules.lastResult;

        check("K1 each shot gets a NEW result object",
            second !== first);

        check(
            "K2 a field the wire does not carry cannot survive " +
            "from the previous shot",
            Object.keys(second.pocketedIn).length === 0,
            `pocketedIn=${JSON.stringify(second.pocketedIn)}`);

        check("K3 while the verdict itself did reconcile",
            JSON.stringify(second.pocketedBalls) === "[2]" &&
            second.firstContactBall === 2);
    }

    {
        // The shooter, not the player who is up next. The payload
        // deliberately makes the two DIFFERENT, so naming the wrong
        // one cannot pass by coincidence.
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        s._reconcileRules(shotResult());

        check("K4 the record names the seat that SHOT",
            s.rules.lastResult.player === 1,
            `player=${s.rules.lastResult.player}`);

        check("K5 which is not the seat that is up next",
            s.rules.currentPlayerId === 2 &&
            s.rules.lastResult.player !== s.rules.currentPlayerId,
            `next=${s.rules.currentPlayerId}`);
    }

    {
        // THE GUARD. Closing the shot must not become a second
        // verdict path: nothing below is allowed to judge anything.
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        const spy = spyEvaluate(s);

        s.rules.beginShot();

        const before = {
            potted: JSON.stringify(s.rules.pottedBalls),
            shots: s.rules.shotCount,
            seat: s.rules.currentPlayerId,
            bih: s.rules.ballInHand
        };

        s._reconcileRules(shotResult());

        check("K6 evaluate() is STILL never called on this path",
            spy.calls === 0, `calls=${spy.calls}`);

        check("K7 the open shot record is closed",
            s.rules.currentShot === null);

        check("K8 pottedBalls is not touched by closing the shot",
            JSON.stringify(s.rules.pottedBalls) === before.potted);

        check("K9 shotCount is not advanced locally",
            s.rules.shotCount === before.shots,
            `shotCount=${s.rules.shotCount}`);

        check(
            "K10 no foul is invented and no turn is switched by " +
            "the close itself",
            s.rules.lastResult.foul === false &&
            s.rules.ballInHand === before.bih);
    }

    {
        // The state name follows the authoritative booleans, in
        // GameRules' own order of precedence.
        const cases = [
            ["K11 a finished game -> GAME_OVER",
                { gameOver: true, ballInHand: true,
                    continuesTurn: true },
                GAME_STATE.GAME_OVER],

            ["K12 a foul handover -> BALL_IN_HAND",
                { ballInHand: true, continuesTurn: false },
                GAME_STATE.BALL_IN_HAND],

            ["K13 a continued turn -> PLAYER_TURN",
                { continuesTurn: true },
                GAME_STATE.PLAYER_TURN],

            ["K14 a legal miss -> NEXT_TURN",
                { continuesTurn: false },
                GAME_STATE.NEXT_TURN]
        ];

        for (const [name, over, expected] of cases) {

            const s = await hush(() => makeScene());
            s.net = fakeAdapter();

            s.rules.beginShot();

            check(
                `${name} (was SHOT_IN_PROGRESS)`,
                s.rules.state === GAME_STATE.SHOT_IN_PROGRESS,
                `pre=${s.rules.state}`);

            s._reconcileRules(shotResult(over));

            check(name, s.rules.state === expected,
                `state=${s.rules.state} expected=${expected}`);

        }
    }

    {
        // A syncState still must not move the machine - H6's rule,
        // re-checked now that a shot result does move it.
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        s.rules.beginShot();

        s._reconcileRules({
            players: [
                { userId: "userA", seat: 1, group: GROUP.SOLIDS },
                { userId: "userB", seat: 2, group: GROUP.STRIPES }
            ],
            openTable: false,
            gameState: GAME_STATE.NEXT_TURN
        });

        check(
            "K15 a syncState carries no verdict, so it still does " +
            "NOT move the state machine",
            s.rules.state === GAME_STATE.SHOT_IN_PROGRESS,
            `state=${s.rules.state}`);
    }

    {
        // A partial payload must not throw when the roster the
        // shooter is looked up in is absent. F11 already sends one.
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        s._reconcileRules({ scratch: true });

        check("K16 a payload with no roster falls back to the seat",
            s.rules.lastResult.player === s.rules.currentPlayerId,
            `player=${s.rules.lastResult.player}`);
    }

    {
        // GameRules in isolation: the method reaches no verdict of
        // its own, whoever calls it.
        const s = await hush(() => makeScene());

        s.rules.beginShot();
        s.rules.recordPocketed(1, false, 3);

        s.rules.closeUnjudgedShot(GAME_STATE.NEXT_TURN);

        check("K17 closeUnjudgedShot discards the record",
            s.rules.currentShot === null);

        check("K18 and produces NO verdict",
            s.rules.lastResult === null,
            `lastResult=${JSON.stringify(s.rules.lastResult)}`);

        check("K19 and does not bank the pot it discarded",
            s.rules.pottedBalls.length === 0,
            `potted=${JSON.stringify(s.rules.pottedBalls)}`);

        check("K20 with no argument it leaves the state alone",
            (() => {
                s.rules.beginShot();
                const at = s.rules.state;
                s.rules.closeUnjudgedShot();
                return s.rules.state === at;
            })());
    }

    // ========================================================
    section("L. the 8 on the break re-racks (CP34A)");
    // ========================================================
    {
        // Reconciliation half: a rerack payload must leave the
        // client at a fresh break, not at a game over.
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        s.rules.beginShot();

        s._reconcileRules({
            playerId: "userA",
            players: [
                { userId: "userA", seat: 1, group: GROUP.NONE },
                { userId: "userB", seat: 2, group: GROUP.NONE }
            ],
            nextPlayerSeat: 1,
            openTable: true,
            pottedBalls: [],
            foul: false,
            foulReason: null,
            legal: true,
            continuesTurn: false,
            firstContactBall: 1,
            pocketedBalls: [EIGHT_BALL],
            scratch: false,
            railContact: true,
            assignedGroup: null,
            ballInHand: false,
            gameOver: false,
            winnerId: null,
            rerack: true
        });

        check("L1 the client state machine returns to BREAK",
            s.rules.state === GAME_STATE.BREAK,
            `state=${s.rules.state}`);

        check("L2 the match is NOT over",
            s.rules.gameOver === false);

        check("L3 and has no winner",
            s.rules.winner === null);

        check("L4 rerack is carried onto the shot record",
            s.rules.lastResult.rerack === true);

        check("L5 the table reconciles back to open and empty",
            s.rules.openTable === true &&
            s.rules.pottedBalls.length === 0);

        check("L6 the shot record is still closed (CP33)",
            s.rules.currentShot === null);
    }

    {
        // rerack must not leak into an ordinary result.
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        s._reconcileRules({ foul: true, gameOver: false });

        check("L7 a payload with no rerack key leaves it false",
            s.rules.lastResult.rerack === false,
            `rerack=${s.rules.lastResult.rerack}`);

        check("L8 and does not send the client to BREAK",
            s.rules.state !== GAME_STATE.BREAK ||
            s.rules.lastResult.rerack === true);
    }

    {
        // GAME_OVER must still win when it is the real answer -
        // rerack is checked first, so this proves the ordering has
        // not swallowed the terminal case.
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        s.rules.beginShot();

        s._reconcileRules({
            foul: true, legal: false, continuesTurn: false,
            gameOver: true, rerack: false
        });

        check("L9 a genuine game over still reaches GAME_OVER",
            s.rules.state === GAME_STATE.GAME_OVER &&
            s.rules.gameOver === true,
            `state=${s.rules.state}`);
    }

    {
        // Still no local judging on this path.
        const s = await hush(() => makeScene());
        s.net = fakeAdapter();

        const spy = spyEvaluate(s);

        s.rules.beginShot();

        s._reconcileRules({
            pocketedBalls: [EIGHT_BALL], foul: false,
            gameOver: false, rerack: true
        });

        check("L10 evaluate() is still never called for a rerack",
            spy.calls === 0, `calls=${spy.calls}`);
    }

    // ========================================================
    section("M. the REAL 8-on-break through the simulation");
    // ========================================================
    //
    // ---- THE F2 INVARIANT ----
    //
    // ServerPoolSimulation.executeShot leaves its stepping loop by
    // comparing rules.lastResult BY IDENTITY against the value it
    // held before the shot. GameRules.rerack() therefore must not
    // clear lastResult, and must run only after evaluate() has
    // assigned it.
    //
    // Get that wrong - by re-racking through reset(), or by
    // re-racking before the assignment - and nothing produces a
    // wrong ANSWER. The loop simply never sees a new result, burns
    // all MAX_SIMULATION_STEPS, and the shot comes back
    // SIMULATION_TIMEOUT with the match wedged. No unit test of
    // GameRules alone can see that, because GameRules is perfectly
    // happy either way. This section is the only place it shows.
    //
    // The layout is staged, exactly as section J stages one; the
    // physics, pocket sensors, rules evaluation, re-rack and
    // payload are all the real path.
    {
        const st = await hush(
            () => PoolMatchState.create("m2", ["userA", "userB"]));

        const g = st.simulation.gameplay;

        check("M0 the match starts at a BREAK",
            st.rules.state === GAME_STATE.BREAK,
            `state=${st.rules.state}`);

        // Park every object ball except the 8 well off the table,
        // so the only thing that can drop is the 8.
        parkAside(g, [EIGHT_BALL]);

        const eight = g.rack.balls.find(
            (b) => b.number === EIGHT_BALL);

        const BX = 0;
        const BZ = 4.0;

        eight.stop();
        eight.setPosition(BX, BZ);

        // Same ghost-ball geometry as section J: cut the 8 into
        // the corner along the ball->pocket line, contacting one
        // diameter short, which sends the cue ball off the tangent
        // rather than following it in.
        const POCKET = { x: 2.4, z: 4.8 };

        const ux = POCKET.x - BX;
        const uz = POCKET.z - BZ;
        const um = Math.hypot(ux, uz);

        const dir = { x: ux / um, z: uz / um };

        const ghostX = BX - 2 * eight.radius * dir.x;
        const ghostZ = BZ - 2 * eight.radius * dir.z;

        const BACK = 1.5;

        g.rack.cueBall.stop();
        g.rack.cueBall.setPosition(
            ghostX - BACK * dir.x,
            ghostZ - BACK * dir.z
        );

        st.beginShot({
            direction: dir,
            power: 0.20,
            clientShotId: "break-eight"
        });

        const resolved = hush(
            () => st.resolveShot(dir, 0.20));

        // ---- the shot resolved at all ----
        check("M1 the shot did NOT error",
            !resolved.error,
            `error=${resolved.error}`);

        check("M2 the simulation reported settled",
            st.lastSimulationStats &&
            st.lastSimulationStats.settled === true,
            `stats=${JSON.stringify(st.lastSimulationStats)}`);

        check(
            "M3 and nowhere near MAX_SIMULATION_STEPS - the " +
            "assertion that fails if rerack() nulls lastResult",
            resolved.simulationSteps < MAX_SIMULATION_STEPS,
            `steps=${resolved.simulationSteps} ` +
            `max=${MAX_SIMULATION_STEPS}`);

        // ---- it was the 8, on the break ----
        check("M4 the 8 went down",
            Array.isArray(resolved.pocketedBalls) &&
            resolved.pocketedBalls.includes(EIGHT_BALL),
            `potted=${JSON.stringify(resolved.pocketedBalls)}`);

        check("M5 the payload says rerack",
            resolved.rerack === true,
            `rerack=${resolved.rerack}`);

        check("M6 with gameOver FALSE",
            resolved.gameOver === false);

        check("M7 and no winner",
            resolved.winnerId === null,
            `winner=${resolved.winnerId}`);

        // ---- the board came back whole ----
        check(
            "M8 the snapshot carries all 15 object balls - the 8 " +
            "was restored, not left potted",
            Array.isArray(resolved.balls) &&
            resolved.balls.length === 15,
            `balls=${resolved.balls && resolved.balls.length}`);

        check("M9 plus the cue ball, making 16",
            Boolean(resolved.cueBall));

        check("M10 the 8 is among them",
            resolved.balls.some((b) => b.id === EIGHT_BALL));

        check("M11 the cumulative potted list was cleared",
            Array.isArray(resolved.pottedBalls) &&
            resolved.pottedBalls.length === 0,
            `potted=${JSON.stringify(resolved.pottedBalls)}`);

        check("M12 the table is open with no groups",
            resolved.openTable === true &&
            resolved.players.every(
                (p) => p.group === GROUP.NONE));

        check("M13 nobody has ball in hand",
            resolved.ballInHand === false);

        // ---- the match is still playable ----
        check("M14 the same seat still has the break",
            st.rules.currentPlayerId === 1 &&
            resolved.nextPlayerSeat === 1,
            `seat=${st.rules.currentPlayerId}`);

        check("M15 the rules are back at BREAK",
            st.rules.state === GAME_STATE.BREAK);

        check(
            "M16 and the NEXT break is accepted by the " +
            "authoritative validator",
            st.validateShot("userA", {
                direction: { x: 0, z: -1 },
                power: 0.5,
                clientShotId: "break-two"
            }).accepted === true,
            JSON.stringify(st.validateShot("userA", {
                direction: { x: 0, z: -1 },
                power: 0.5,
                clientShotId: "break-two"
            })));

        // ---- THE REPLAY GUARD SURVIVED (F3) ----
        //
        // PoolMatchState.rematch() clears seenShotIds, which
        // re-opens shot replay - the 17.11h-8 vulnerability. A
        // re-rack must never take that path, and the way to prove
        // it is to show the guard is still holding the shot id
        // that has already been played.
        check(
            "M17 seenShotIds still holds the break - the re-rack " +
            "did NOT go through rematch()",
            st.seenShotIds.has("break-eight"),
            `seen=${JSON.stringify([...st.seenShotIds])}`);

        check("M18 so replaying that shot id is still refused",
            st.validateShot("userA", {
                direction: { x: 0, z: -1 },
                power: 0.5,
                clientShotId: "break-eight"
            }).reason === "DUPLICATE_SHOT");

        check("M19 the shot sequence was not rewound",
            st.shotSequence === 1,
            `sequence=${st.shotSequence}`);

        st.simulation.dispose();
    }

    // ========================================================
    section("N. off-table balls through the real simulation");
    // ========================================================
    //
    // The unit coverage for the detector is OffTableRulesTest,
    // which fakes the rack so it can pin the boundary exactly.
    // This runs the REAL path instead - real substep loop, real
    // pocket detection ahead of the off-table check, real rules,
    // real restoration, real snapshot - because three of the
    // things that can go wrong are invisible to a unit test:
    //
    //   the detector running BEFORE pockets.detect(), which would
    //   report every potted ball as an escape;
    //
    //   restoration running AFTER snapshot(), which would
    //   broadcast a board with the ball still outside the rails;
    //
    //   a rebuilt body that never gets re-indexed, which would
    //   leave the ball unable to be potted for the rest of the
    //   match.
    //
    // Only the ball's STARTING position is staged, exactly as
    // sections J and M stage a layout.
    {
        const st = await hush(
            () => PoolMatchState.create("m3", ["userA", "userB"]));

        const g = st.simulation.gameplay;

        // A real break first, so the shot under test is an
        // ordinary one - a break absorbs every foul (CP34A).
        st.beginShot({
            direction: { x: 0, z: -1 },
            // 0.7 since the balls grew to x1.32825 (2026-12-07):
            // a 0.6 break now sends too few balls to a rail - an
            // ILLEGAL_BREAK, ball in hand - and the staged shot
            // after it was refused. 0.7 is legal and pots nothing,
            // which is what 0.6 did with the smaller balls.
            // 0.6 since 2026-12-14: the P1 recalibration (p^1.5
            // curve, halved cloth decel, livelier cushions) made
            // 0.7 pot a ball, and N11 needs all 15 on the board.
            power: 0.6,
            clientShotId: "n-break"
        });

        hush(() => st.resolveShot({ x: 0, z: -1 }, 0.6));

        check("N0 the break resolved and the table is open",
            st.rules.openTable === true &&
            st.rules.gameOver === false);

        // Put a ball outside the rails. Reaching that state by
        // real tunnelling is not reproducible on demand; where the
        // ball STARTS is staged, and everything the detector,
        // rules and restoration then do is the production path.
        // A legal break (0.6) scatters the rack further than the
        // old 0.35 one did, so park everything else aside first:
        // the shot under test must reach ball 9, not the 8.
        parkAside(g, [9]);

        const stray = g.rack.balls.find(
            (b) => b.number === 9 && b.body);

        check("N0b ball 9 survived the break and can be staged",
            Boolean(stray));

        stray.stop();
        stray.setPosition(LIMIT_X + 1.0, 0);

        check("N0c and is genuinely out of bounds to start with",
            isOutOfBounds(
                stray.getPosition().x,
                stray.getPosition().z) === true);

        st.beginShot({
            direction: { x: 0, z: -1 },
            power: 0.25,
            clientShotId: "n-stray"
        });

        const resolved = hush(
            () => st.resolveShot({ x: 0, z: -1 }, 0.25));

        // ---- it resolved normally ----
        check("N1 the shot did not error",
            !resolved.error, `error=${resolved.error}`);

        check("N2 the simulation settled",
            st.lastSimulationStats.settled === true);

        check("N3 well inside the step ceiling",
            resolved.simulationSteps < MAX_SIMULATION_STEPS,
            `steps=${resolved.simulationSteps}`);

        // ---- the escape was seen ----
        check("N4 the payload carries offTableBalls",
            Array.isArray(resolved.offTableBalls),
            JSON.stringify(resolved.offTableBalls));

        check("N5 with the exact ball number, once",
            JSON.stringify(resolved.offTableBalls) === "[9]",
            JSON.stringify(resolved.offTableBalls));

        check("N6 it fouled the shot",
            resolved.foul === true);

        check("N7 as OBJECT_BALL_OFF_TABLE",
            resolved.foulReason === "OBJECT_BALL_OFF_TABLE",
            `reason=${resolved.foulReason}`);

        check("N8 and handed over ball in hand",
            resolved.ballInHand === true);

        // ---- and the ball came back ----
        const restored = resolved.balls.find((b) => b.id === 9);

        check(
            "N9 ball 9 is in the authoritative snapshot - it was " +
            "restored BEFORE the snapshot was taken",
            Boolean(restored),
            `ids=${JSON.stringify(resolved.balls.map((b) => b.id))}`);

        check("N10 back inside the playing area",
            restored &&
            isOutOfBounds(restored.x, restored.z) === false,
            restored ? `x=${restored.x} z=${restored.z}` : "missing");

        check("N11 the board still has all 15 object balls",
            resolved.balls.length === 15,
            `count=${resolved.balls.length}`);

        check("N12 and the ball has a live body again",
            Boolean(stray.body && stray.collider));

        check(
            "N13 its new collider is re-indexed, so it can be " +
            "potted again",
            g.pockets.ballsByCollider.get(
                stray.collider.handle) === stray);

        check("N14 the latch was cleared for the next shot",
            g.offTable.hasAny() === false);

        st.simulation.dispose();
    }

    {
        // ---- THE SCRATCH REGRESSION ----
        //
        // PocketController parks a scratched cue ball at
        // (1000, 1000), which is wildly out of bounds. If the
        // detector's scratch exclusion were removed, every scratch
        // in the game would come back as CUE_BALL_OFF_TABLE.
        const st = await hush(
            () => PoolMatchState.create("m4", ["userA", "userB"]));

        const g = st.simulation.gameplay;

        // Clear the table so nothing interferes, then drive the
        // cue ball straight into a corner pocket.
        parkAside(g);

        const POCKET = { x: 2.4, z: 4.8 };

        const START = { x: 1.2, z: 2.4 };

        const ux = POCKET.x - START.x;
        const uz = POCKET.z - START.z;
        const um = Math.hypot(ux, uz);

        const dir = { x: ux / um, z: uz / um };

        g.rack.cueBall.stop();
        g.rack.cueBall.setPosition(START.x, START.z);

        st.beginShot({
            direction: dir, power: 0.30, clientShotId: "n-scratch"
        });

        const scratched = hush(
            () => st.resolveShot(dir, 0.30));

        check("N15 the cue ball scratched",
            scratched.scratch === true,
            `scratch=${scratched.scratch}`);

        check(
            "N16 and is reported as SCRATCH, NOT as the cue ball " +
            "leaving the table",
            scratched.foulReason === "SCRATCH",
            `reason=${scratched.foulReason}`);

        check("N17 with no off-table balls recorded at all",
            Array.isArray(scratched.offTableBalls) &&
            scratched.offTableBalls.length === 0,
            JSON.stringify(scratched.offTableBalls));

        check("N18 the parked cue ball was never latched",
            g.offTable.cueBallOffTable === false);

        st.simulation.dispose();
    }

    {
        // A legitimately POTTED ball must not be reported as an
        // escape. The pocket sensors sit outside the play area, so
        // this only holds because detection runs after
        // pockets.detect() on the same substep.
        const st = await hush(
            () => PoolMatchState.create("m5", ["userA", "userB"]));

        const g = st.simulation.gameplay;

        st.beginShot({
            direction: { x: 0, z: -1 },
            // 0.7 since the balls grew to x1.32825 (2026-12-07):
            // a 0.6 break now sends too few balls to a rail - an
            // ILLEGAL_BREAK, ball in hand - and the staged shot
            // after it was refused. 0.7 is legal and pots nothing,
            // which is what 0.6 did with the smaller balls.
            // 0.6 since 2026-12-14: the P1 recalibration (p^1.5
            // curve, halved cloth decel, livelier cushions) made
            // 0.7 pot a ball, and N11 needs all 15 on the board.
            power: 0.6,
            clientShotId: "n-pot-break"
        });

        hush(() => st.resolveShot({ x: 0, z: -1 }, 0.6));

        parkAside(g);

        const target = g.rack.balls.find(
            (b) => b.number === 1 && b.body);

        check("N19 ball 1 is available to pot",
            Boolean(target));

        const BX = 0;
        const BZ = 4.0;

        target.stop();
        target.setPosition(BX, BZ);

        const POCKET = { x: 2.4, z: 4.8 };

        const ux = POCKET.x - BX;
        const uz = POCKET.z - BZ;
        const um = Math.hypot(ux, uz);

        const dir = { x: ux / um, z: uz / um };

        const ghostX = BX - 2 * target.radius * dir.x;
        const ghostZ = BZ - 2 * target.radius * dir.z;

        g.rack.cueBall.stop();
        g.rack.cueBall.setPosition(
            ghostX - 1.5 * dir.x,
            ghostZ - 1.5 * dir.z
        );

        st.beginShot({
            direction: dir, power: 0.20, clientShotId: "n-pot"
        });

        const potted = hush(() => st.resolveShot(dir, 0.20, 0, 0, 5));

        check("N20 ball 1 was potted",
            potted.pocketedBalls.includes(1),
            JSON.stringify(potted.pocketedBalls));

        check(
            "N21 and was NOT reported as leaving the table - a " +
            "pot travels past the bounds by design",
            potted.offTableBalls.length === 0,
            JSON.stringify(potted.offTableBalls));

        check("N22 so the shot is legal",
            potted.foul === false,
            `reason=${potted.foulReason}`);

        st.simulation.dispose();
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
