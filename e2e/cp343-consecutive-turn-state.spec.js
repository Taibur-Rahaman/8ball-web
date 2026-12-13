import { test, expect } from "@playwright/test";

import { CP343_PAIR } from "./support/testEnvironment.js";

import { scratchPool }
    from "../server/tests/support/scratchDatabase.js";

import {
    BASE_URL,
    ROOM,
    SEARCH,
    watch,
    report,
    signIn,
    gameplaySnapshot,
    enteredGameplay,
    englishSnapshot,
    selectEnglish,
    takeShotFrom,
    newServerResult,
    placeCueBallIfNeeded,
    shotSettled
} from "./support/gameplayHelpers.js";

// ============================================================
// CP343 - CONSECUTIVE AUTHORITATIVE TURN-STATE INTEGRITY
// ============================================================
//
// ---- WHAT THIS ADDS TO CP342 ----
//
// CP342 proved english is isolated across four authoritative
// shots. It did not check the rest of the turn: who the server
// says shoots next, whether both clients agree, whether ball-in-
// hand lands on the right player and only that player, or whether
// the incoming shooter inherits a live input state.
//
// CP343 keeps CP342's english invariant as a REGRESSION check
// rather than re-proving it, and spends its assertions on the
// turn record instead.
//
// ---- WHAT IT REUSES, AND THE ONE THING IT DOES NOT ----
//
// Every heavy mechanic comes from support/gameplayHelpers.js: the
// real mouse stroke, ball-in-hand through the real UI, the
// authoritative echo poll, settlement, sign-in and matchmaking.
// Nothing is reimplemented.
//
// The exception is the input probe. gameplayHelpers exports 24
// names and inputSnapshot is deliberately not one of them, and
// CP343 is not permitted to modify that module. Rather than copy
// its 185 lines, turnInputProbe() below reads only the fields
// step 7 names, from the SAME property paths inputSnapshot uses
// (scene.input.isPowering, scene.turn.state, scene.ballInHand
// .active and so on). It is a focused probe, not a second copy.
//
// ---- SEAT IS SERVER TRUTH, READ FROM THE DATABASE ----
//
// The client adapter exposes localPlayerId and currentPlayerId
// but no seat roster - seat lives on PoolMatchState (seatOf /
// userIdForSeat, :365-374) and reaches the browser only inside
// payloads. So the seat map is read ONCE from match_players at
// match start, which is where the server itself defines it, and
// used as the third opinion the two clients are checked against.
//
// ---- THIS IS QA ----
//
// It changes no production behaviour and asserts nothing about
// money. If it fails, the failure is evidence to be reported, not
// something to patch around.

const TEST_NAME = "CP343 consecutive authoritative turn-state integrity";

/** How many authoritative shots the run must complete. */
const SHOTS = 4;

/**
 * A distinct non-zero english per shot.
 *
 * Not a re-run of CP342's isolation proof - these exist so the
 * step-7 rearm check has something to be non-trivially reset
 * FROM. A turn that begins at {0,0} proves nothing if the
 * previous turn also ended at {0,0}.
 */
const ENGLISH_BY_SHOT = Object.freeze([
    Object.freeze({ ux: 0.0, uy: -0.6, name: "DRAW" }),
    Object.freeze({ ux: 0.0, uy: 0.6, name: "FOLLOW" }),
    Object.freeze({ ux: 0.6, uy: 0.0, name: "SIDE" }),
    Object.freeze({ ux: -0.45, uy: -0.45, name: "DIAGONAL" })
]);

const EPS = 1e-6;

const isZero = (v) =>
    v !== null && v !== undefined &&
    Math.abs(v.x) < EPS && Math.abs(v.y) < EPS;

const show = (v) => v === null || v === undefined
    ? "null"
    : `{x:${v.x}, y:${v.y}}`;

/**
 * The turn-relevant input state, from the same property paths
 * inputSnapshot reads. Read-only: no setter, no dispatch.
 */
function turnInputProbe(page) {

    return page.evaluate(() => {

        const scene = window.poolGame || null;
        const adapter = scene ? scene.net : null;
        const input = scene ? scene.input : null;
        const ui = scene ? scene.englishUI : null;
        const root = document.querySelector(".p3d-english");

        return {
            present: Boolean(scene),

            // ---- turn ownership ----
            localPlayerId: adapter ? adapter.localPlayerId : null,
            currentPlayerId: adapter
                ? adapter.currentPlayerId : null,
            isMyTurn: adapter ? adapter.isMyTurn : null,
            turnState: scene && scene.turn
                ? scene.turn.state : null,
            turnCanAim: scene && scene.turn
                ? scene.turn.canAim() : null,
            canPlayerShoot: scene && scene.canPlayerShoot
                ? scene.canPlayerShoot() : null,

            // ---- input rearm ----
            inputEnabled: input ? input.enabled : null,
            isPowering: input ? input.isPowering : null,
            touchAiming: input ? input.touchAiming : null,
            touchMode: input ? input.touchMode : null,
            isOrbiting: input ? input.isOrbiting : null,

            // ---- english ----
            english: scene && scene.shot
                ? { x: scene.shot.englishX, y: scene.shot.englishY }
                : null,
            widget: ui ? { x: ui.x, y: ui.y } : null,
            englishDragging: ui ? ui.dragging : null,
            englishClasses: root ? root.className : null,

            // ---- ball in hand ----
            ballInHandActive: scene && scene.ballInHand
                ? Boolean(scene.ballInHand.active) : null,

            // ---- cue ----
            cueVisible: scene && scene.cue
                ? Boolean(scene.cue.visible) : null,

            // ---- duplicate-shot guard ----
            //
            // _startedShots is the adapter's OWN replay guard
            // (PoolNetworkAdapter:99, :524-528): a shot id is added
            // once and a duplicate pool:shotAccepted is refused by
            // the same Set. Its size is therefore the number of
            // distinct shots this client has actually STARTED, and
            // it is read here rather than any counter being added.
            startedShots: adapter && adapter._startedShots
                ? adapter._startedShots.size : null,
            serverShotSequence: adapter
                ? adapter.serverShotSequence : null,
            shotInProgress: adapter
                ? adapter.shotInProgress : null,
            pendingShot: adapter ? adapter.pendingShot : null
        };

    });

}

/** Polls until this page believes it is the shooter. */
async function waitForTurn(client, timeout = 30_000) {

    let last = null;

    await expect
        .poll(async () => {

            last = await gameplaySnapshot(client.page);

            return last.isMyTurn === true;

        }, {
            message:
                `${client.label}: never became the shooter\n` +
                `last: ${JSON.stringify(last)}\n` +
                report(client.state),
            timeout
        })
        .toBe(true);

    return last;

}

/** No page errors, no console errors, on either client. */
function assertClean(clients, when) {

    for (const c of clients) {

        expect(
            c.state.crashed, `${c.label} crashed ${when}`
        ).toBe(false);

        expect(
            c.state.pageErrors,
            `${c.label} page errors ${when}: ` +
            c.state.pageErrors.join("; ")
        ).toEqual([]);

        expect(
            c.state.consoleErrors,
            `${c.label} console errors ${when}: ` +
            c.state.consoleErrors.join("; ")
        ).toEqual([]);

    }

}

test.describe("CP343 turn state", () => {

    test(TEST_NAME, async ({ browser }) => {

        test.slow();

        const scratchName = process.env.E2E_SCRATCH_DB;

        expect(
            scratchName,
            "globalSetup did not publish E2E_SCRATCH_DB"
        ).toBeTruthy();

        const db = scratchPool(scratchName);

        let contextA = null;
        let contextB = null;

        const turns = [];

        try {

            contextA = await browser.newContext({ baseURL: BASE_URL });
            contextB = await browser.newContext({ baseURL: BASE_URL });

            const pageA = await contextA.newPage();
            const pageB = await contextB.newPage();

            const stateA = watch(pageA, "A");
            const stateB = watch(pageB, "B");

            const A = { page: pageA, state: stateA, label: "A" };
            const B = { page: pageB, state: stateB, label: "B" };

            const clients = [A, B];

            await Promise.all([
                signIn(pageA, CP343_PAIR.a, stateA),
                signIn(pageB, CP343_PAIR.b, stateB)
            ]);

            const proA = pageA.locator(ROOM);
            const proB = pageB.locator(ROOM);

            await Promise.all([
                expect(proA, report(stateA))
                    .toBeEnabled({ timeout: 15_000 }),
                expect(proB, report(stateB))
                    .toBeEnabled({ timeout: 15_000 })
            ]);

            await proA.click();

            await expect(
                pageA.locator(`${SEARCH} .p3d-lobby__status`),
                `A never received a committed acknowledgement\n` +
                report(stateA)
            ).toHaveText("Waiting for an opponent…",
                { timeout: 20_000 });

            await proB.click();

            await enteredGameplay(pageA, stateA);
            await enteredGameplay(pageB, stateB);

            assertClean(clients, "after the gameplay handoff");

            // ==========================================
            // SEAT MAP - server truth, read once
            // ==========================================
            const opening = await gameplaySnapshot(pageA);

            expect(
                opening.adapterMatchId,
                "A has no adapter matchId after the handoff\n" +
                report(stateA)
            ).toBeTruthy();

            const seatRows = await db.query(
                `SELECT mp.user_id, mp.seat_number
                 FROM match_players mp
                 WHERE mp.match_id = $1
                 ORDER BY mp.seat_number`,
                [opening.adapterMatchId]
            );

            expect(
                seatRows.rows.length,
                `expected two seated players, got ` +
                `${seatRows.rows.length}`
            ).toBe(2);

            const seatOf = new Map(
                seatRows.rows.map(
                    (r) => [String(r.user_id), Number(r.seat_number)]));

            const labelOf = new Map();

            {
                const idA = (await turnInputProbe(pageA)).localPlayerId;
                const idB = (await turnInputProbe(pageB)).localPlayerId;

                expect(
                    idA, "A has no localPlayerId").toBeTruthy();
                expect(
                    idB, "B has no localPlayerId").toBeTruthy();

                expect(
                    idA,
                    "both clients report the SAME localPlayerId - " +
                    "they are not two distinct players"
                ).not.toBe(idB);

                labelOf.set(String(idA), "A");
                labelOf.set(String(idB), "B");

                for (const id of [idA, idB]) {

                    expect(
                        seatOf.has(String(id)),
                        `client player ${id} is not seated in ` +
                        `match_players - client and server disagree ` +
                        `on who is in this match`
                    ).toBe(true);

                }

                console.log(
                    `[CP343 SEATS] A=${idA} seat=` +
                    `${seatOf.get(String(idA))}  B=${idB} seat=` +
                    `${seatOf.get(String(idB))}`);
            }

            const clientFor = (playerId) =>
                labelOf.get(String(playerId)) === "A" ? A : B;

            // ==========================================
            // The run
            // ==========================================

            let previousServerShotId = null;
            let previousEnglish = null;
            let previousShooterLabel = null;

            for (let n = 1; n <= SHOTS; n += 1) {

                // ---- WHO IS UP, ACCORDING TO BOTH CLIENTS ----
                const [beforeA, beforeB] = await Promise.all([
                    gameplaySnapshot(pageA),
                    gameplaySnapshot(pageB)
                ]);

                expect(
                    String(beforeA.currentPlayerId),
                    `the clients disagree on who is shooting ` +
                    `before shot ${n}: A says ` +
                    `${beforeA.currentPlayerId}, B says ` +
                    `${beforeB.currentPlayerId}`
                ).toBe(String(beforeB.currentPlayerId));

                expect(
                    beforeA.isMyTurn === beforeB.isMyTurn,
                    `both clients claim isMyTurn=` +
                    `${beforeA.isMyTurn} before shot ${n} - exactly ` +
                    `one of them must be the shooter`
                ).toBe(false);

                const shooter = clientFor(beforeA.currentPlayerId);
                const other = shooter === A ? B : A;

                await waitForTurn(shooter);

                // ---- TURN-START STATE, BEFORE ANY INPUT ----
                const startShooter = await turnInputProbe(shooter.page);
                const startOther = await turnInputProbe(other.page);

                console.log(
                    `\n[CP343 TURN ${n} START] shooter=` +
                    `${shooter.label} seat=` +
                    `${seatOf.get(String(beforeA.currentPlayerId))}\n` +
                    `  english=${show(startShooter.english)} ` +
                    `widget=${show(startShooter.widget)}\n` +
                    `  isPowering=${startShooter.isPowering} ` +
                    `touchAiming=${startShooter.touchAiming} ` +
                    `isOrbiting=${startShooter.isOrbiting} ` +
                    `englishDragging=${startShooter.englishDragging}\n` +
                    `  turnState=${startShooter.turnState} ` +
                    `canPlayerShoot=${startShooter.canPlayerShoot} ` +
                    `ballInHand=${startShooter.ballInHandActive}`);

                // ---- CP342's INVARIANT, KEPT AS A REGRESSION ----
                expect(
                    isZero(startShooter.english),
                    `${shooter.label} began turn ${n} with stale ` +
                    `english ${show(startShooter.english)}` +
                    (previousShooterLabel
                        ? ` (previous shooter ` +
                          `${previousShooterLabel} used ` +
                          `${show(previousEnglish)})`
                        : "") + `\n` + report(shooter.state)
                ).toBe(true);

                expect(
                    isZero(startShooter.widget),
                    `${shooter.label}'s english WIDGET did not ` +
                    `reset for turn ${n}: ` +
                    `${show(startShooter.widget)}`
                ).toBe(true);

                // ---- STEP 7: NO STALE ACTIVE INPUT ----
                expect(
                    startShooter.isPowering,
                    `${shooter.label} began turn ${n} already ` +
                    `powering - the previous stroke was not released`
                ).toBe(false);

                expect(
                    startShooter.englishDragging,
                    `${shooter.label} began turn ${n} with an ` +
                    `english drag still active`
                ).toBe(false);

                if (startShooter.touchAiming !== null) {

                    expect(
                        startShooter.touchAiming,
                        `${shooter.label} began turn ${n} still ` +
                        `touch-aiming`
                    ).toBe(false);

                }

                if (startShooter.isOrbiting !== null) {

                    expect(
                        startShooter.isOrbiting,
                        `${shooter.label} began turn ${n} still ` +
                        `orbiting`
                    ).toBe(false);

                }

                expect(
                    startShooter.shotInProgress,
                    `${shooter.label} began turn ${n} with a shot ` +
                    `still in progress`
                ).not.toBe(true);

                expect(
                    startShooter.pendingShot,
                    `${shooter.label} began turn ${n} with an ` +
                    `unresolved pendingShot`
                ).toBeNull();

                // The non-shooter must not think it can shoot.
                expect(
                    startOther.canPlayerShoot,
                    `${other.label} believes it can shoot during ` +
                    `${shooter.label}'s turn ${n}`
                ).not.toBe(true);

                // ---- BALL IN HAND: THE RIGHT PLAYER, ONLY ----
                const bihShooter = startShooter.ballInHandActive;
                const bihOther = startOther.ballInHandActive;

                expect(
                    bihOther,
                    `${other.label} has ball-in-hand active while ` +
                    `${shooter.label} is the shooter - placement ` +
                    `authority leaked to the wrong client`
                ).not.toBe(true);

                if (bihShooter === true) {

                    console.log(
                        `[CP343 TURN ${n} BALL-IN-HAND] ` +
                        `${shooter.label} must place the cue ball`);

                    const placed = await placeCueBallIfNeeded(
                        shooter.page, shooter.state, shooter.label);

                    expect(
                        placed,
                        `${shooter.label} had ball-in-hand but the ` +
                        `placement helper performed none`
                    ).toBe(true);

                    const afterPlace =
                        await turnInputProbe(shooter.page);

                    expect(
                        afterPlace.ballInHandActive,
                        `${shooter.label}: ball-in-hand is still ` +
                        `active after an accepted placement`
                    ).toBe(false);

                } else {

                    // Not owed a placement, but settle anyway so
                    // the english gate is open - CP342-D.
                    await placeCueBallIfNeeded(
                        shooter.page, shooter.state, shooter.label);

                }

                // ---- SELECT ENGLISH ----
                //
                // So the NEXT turn's reset assertion has something
                // non-zero to be reset from.
                const english = ENGLISH_BY_SHOT[
                    (n - 1) % ENGLISH_BY_SHOT.length];

                await selectEnglish(
                    shooter.page, english.ux, english.uy,
                    shooter.state);

                const armed = await turnInputProbe(shooter.page);

                expect(
                    isZero(armed.english),
                    `${shooter.label}: selecting ${english.name} ` +
                    `left english at zero (classes=` +
                    `${armed.englishClasses}) - the gesture did ` +
                    `not take\n${report(shooter.state)}`
                ).toBe(false);

                const startedBefore = armed.startedShots;

                // ---- SHOOT ----
                await takeShotFrom(
                    shooter.page, shooter.state, shooter.label);

                await newServerResult(
                    shooter.page, shooter.state, shooter.label,
                    previousServerShotId);

                await newServerResult(
                    other.page, other.state, other.label,
                    previousServerShotId);

                await shotSettled(
                    shooter.page, shooter.state, shooter.label);

                // ---- THE AUTHORITATIVE RECORD, READ TWICE ----
                const [resA, resB, engA, engB, probeShooter] =
                    await Promise.all([
                        gameplaySnapshot(pageA),
                        gameplaySnapshot(pageB),
                        englishSnapshot(pageA),
                        englishSnapshot(pageB),
                        turnInputProbe(shooter.page)
                    ]);

                const authoritative = shooter === A ? resA : resB;

                // ---- STEP 8: ONE SUBMISSION PER SHOT ----
                expect(
                    probeShooter.startedShots,
                    `${shooter.label}: the adapter started ` +
                    `${probeShooter.startedShots - startedBefore} ` +
                    `shots for one stroke - a duplicate ` +
                    `pool:shotAccepted was not refused`
                ).toBe(startedBefore + 1);

                expect(
                    probeShooter.pendingShot,
                    `${shooter.label}: pendingShot survived the ` +
                    `server reply - the result may not be ` +
                    `authoritative`
                ).toBeNull();

                // ---- STEP 9: CROSS-CLIENT AGREEMENT ----
                const agree = (field, a, b) => {

                    expect(
                        JSON.stringify(a),
                        `shot ${n}: clients disagree on ${field} - ` +
                        `A=${JSON.stringify(a)} B=${JSON.stringify(b)}`
                    ).toBe(JSON.stringify(b));

                };

                agree("serverShotId", resA.serverShotId,
                    resB.serverShotId);
                agree("nextPlayerId", resA.nextPlayerId,
                    resB.nextPlayerId);
                agree("foul", resA.foul, resB.foul);
                agree("foulReason", resA.foulReason, resB.foulReason);
                agree("pocketedBalls", resA.pocketedBalls,
                    resB.pocketedBalls);
                agree("firstContactBall", resA.firstContactBall,
                    resB.firstContactBall);
                agree("resultBallInHand", resA.resultBallInHand,
                    resB.resultBallInHand);
                agree("englishX",
                    engA.broadcast ? engA.broadcast.englishX : null,
                    engB.broadcast ? engB.broadcast.englishX : null);
                agree("englishY",
                    engA.broadcast ? engA.broadcast.englishY : null,
                    engB.broadcast ? engB.broadcast.englishY : null);

                // ---- STEP 3: STRICTLY INCREASING ----
                expect(
                    typeof authoritative.serverShotId,
                    `shot ${n}: serverShotId is not a number`
                ).toBe("number");

                if (previousServerShotId !== null) {

                    expect(
                        authoritative.serverShotId,
                        `serverShotId did not increase: was ` +
                        `${previousServerShotId}, now ` +
                        `${authoritative.serverShotId}`
                    ).toBeGreaterThan(previousServerShotId);

                }

                // ---- STEP 4: NEXT SHOOTER ----
                expect(
                    authoritative.nextPlayerId,
                    `shot ${n}: the server named no next shooter`
                ).toBeTruthy();

                const nextLabel =
                    labelOf.get(String(authoritative.nextPlayerId));

                expect(
                    nextLabel,
                    `shot ${n}: nextPlayerId ` +
                    `${authoritative.nextPlayerId} is neither ` +
                    `client - the server named a player not in ` +
                    `this match`
                ).toBeTruthy();

                const record = {
                    shotId: authoritative.serverShotId,
                    shooter: shooter.label,
                    shooterSeat: seatOf.get(
                        String(beforeA.currentPlayerId)) ?? null,
                    nextShooter: nextLabel,
                    foul: authoritative.foul,
                    foulReason: authoritative.foulReason,
                    ballInHand: authoritative.resultBallInHand,
                    firstBall: authoritative.firstContactBall,
                    potted: authoritative.pocketedBalls,
                    english: engA.broadcast
                        ? {
                            x: engA.broadcast.englishX,
                            y: engA.broadcast.englishY
                        }
                        : null
                };

                turns.push(record);

                console.log(
                    `\n[CP343 TURN]\n` +
                    `  shotId=${record.shotId}\n` +
                    `  shooter=${record.shooter} seat=` +
                    `${record.shooterSeat}\n` +
                    `  nextShooter=${record.nextShooter}\n` +
                    `  clientA=${resA.nextPlayerId}\n` +
                    `  clientB=${resB.nextPlayerId}\n` +
                    `  foul=${record.foul} reason=` +
                    `${record.foulReason} ballInHand=` +
                    `${record.ballInHand}\n` +
                    `  firstBall=${record.firstBall} potted=` +
                    `${JSON.stringify(record.potted)}\n` +
                    `  english=${show(record.english)}`);

                assertClean(clients, `after shot ${n}`);

                previousServerShotId = authoritative.serverShotId;
                previousEnglish = record.english;
                previousShooterLabel = shooter.label;

                // Let the turn actually transfer before the next
                // iteration reads currentPlayerId.
                if (n < SHOTS) {

                    const nextClient =
                        nextLabel === "A" ? A : B;

                    await waitForTurn(nextClient);

                }

            }

            // ==========================================
            // Closing evidence
            // ==========================================

            const ids = turns.map((t) => t.shotId);

            for (let i = 1; i < ids.length; i += 1) {

                expect(
                    ids[i],
                    `serverShotId is not strictly increasing: ` +
                    `${JSON.stringify(ids)}`
                ).toBeGreaterThan(ids[i - 1]);

            }

            expect(
                turns.length,
                `expected ${SHOTS} authoritative shots`
            ).toBe(SHOTS);

            console.log(
                `\n[CP343 SHOT TABLE]\n` +
                `shotId | shooter | next | foul | reason | ` +
                `ballInHand | english`);

            for (const t of turns) {

                console.log(
                    `  ${t.shotId} | ${t.shooter}(seat ` +
                    `${t.shooterSeat}) | ${t.nextShooter} | ` +
                    `${t.foul} | ${t.foulReason} | ${t.ballInHand} ` +
                    `| ${show(t.english)}`);

            }

            console.log(
                `\n[CP343 FINAL]\n` +
                `shotIds=${ids.join(",")}\n` +
                `turnStateIntegrity=PASS`);

            assertClean(clients, "at the end of the run");

        } finally {

            await db.end().catch(() => {});

            if (contextA) {
                await contextA.close().catch(() => {});
            }

            if (contextB) {
                await contextB.close().catch(() => {});
            }

        }

    });

});
