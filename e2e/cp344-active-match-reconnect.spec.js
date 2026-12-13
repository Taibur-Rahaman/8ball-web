import { test, expect } from "@playwright/test";

import { CP344_PAIR } from "./support/testEnvironment.js";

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
    takeShotFrom,
    newServerResult,
    placeCueBallIfNeeded,
    shotSettled
} from "./support/gameplayHelpers.js";

// ============================================================
// CP344 - ACTIVE MATCH RECONNECT / REHYDRATION
// ============================================================
//
// ---- THE MECHANISM THIS EXERCISES, AND WHY NO OTHER ----
//
// The project already has exactly one reconnect path, and
// server.js:1755-1800 documents it as the fix for the 17.11h-5
// blocker: a browser reload during a PLAYING paid match used to
// drop the player into the lobby with no way back, and
// PLAYING_DISCONNECT_GRACE_MS later they forfeited their stake to
// an opponent who did nothing.
//
// rehydratePlayingMatch() (server.js:1858, called on connection
// at :1990) re-emits `paidGame:started` - the SAME event with the
// SAME payload the client already receives when a match begins -
// and the existing client chain runs untouched:
//
//   paidGame:started -> startNetworkMatch() -> initializeNetwork
//   -> joinMatch() -> requestSync() -> pool:syncState -> board,
//   room, grace cancelled, left_at cleared -> MATCH view
//
// So CP344 invents no protocol and adds no test hook. It performs
// the real scenario the mechanism was built for: a page RELOAD of
// client B mid-match. That is a genuine transport loss plus a
// genuine re-authentication from the session cookie, and it is
// the path the source comment describes.
//
// A socket-level drop would also reach rehydratePlayingMatch, but
// reload is the documented case and exercises more of the chain,
// so it is what this spec does.
//
// ---- THE CLOCK THIS RUNS AGAINST ----
//
// PLAYING_DISCONNECT_GRACE_MS = 120_000 (PlayerDisconnectGrace.js
// :40). B must be back well inside that, and the test asserts the
// match was never forfeited rather than assuming it.
//
// ---- WHAT IS DELIBERATELY NOT ASSERTED ----
//
// Per-ball positions are not exposed to the browser by the
// existing architecture - gameplaySnapshot reports the
// authoritative RESULT (resultCueBall, pocketedBalls,
// firstContactBall) and canvasGeometry reports a projected cue
// ball, but there is no per-ball authoritative array. Client-side
// settlement state is likewise not exposed. Both are recorded
// here as NOT OBSERVABLE and checked against the database
// instead, which is where the server itself keeps them. Nothing
// is approximated.

const TEST_NAME = "CP344 active match reconnect / rehydration";

const EPS = 1e-6;

const isZero = (v) =>
    v !== null && v !== undefined &&
    Math.abs(v.x) < EPS && Math.abs(v.y) < EPS;

const show = (v) => v === null || v === undefined
    ? "null"
    : `{x:${v.x}, y:${v.y}}`;

/**
 * Turn/input state, read from the same property paths
 * inputSnapshot uses. Read-only.
 */
function reconnectProbe(page) {

    return page.evaluate(() => {

        const scene = window.poolGame || null;
        const adapter = scene ? scene.net : null;
        const input = scene ? scene.input : null;
        const ui = scene ? scene.englishUI : null;
        const network = window.poolNetwork || null;

        return {
            scenePresent: Boolean(scene),

            // ---- transport ----
            socketConnected: network && network.socket
                ? Boolean(network.socket.connected) : null,
            socketId: network && network.socket
                ? network.socket.id || null : null,

            // ---- identity / match ----
            matchId: adapter ? adapter.matchId : null,
            localPlayerId: adapter ? adapter.localPlayerId : null,
            currentPlayerId: adapter
                ? adapter.currentPlayerId : null,
            isMyTurn: adapter ? adapter.isMyTurn : null,

            // ---- liveness, snapshot-backed ----
            //
            // adapter.gameState is assigned from p.gameState in
            // onSyncState (:246), so unlike gameOver it genuinely
            // survives a reconnect. It is the client-side
            // observable for "is this match still live"; the
            // database's matches.status is the authority.
            gameState: adapter ? adapter.gameState : null,

            // ---- turn ----
            //
            // CP344-G: scenePresent/turnPresent are recorded
            // separately because `turnState: null` is ambiguous on
            // its own - it is the else-branch for BOTH "no scene
            // yet" and "scene exists but turn does not", and those
            // are different findings.
            scenePresent2: Boolean(scene),
            turnPresent: Boolean(scene && scene.turn),

            turnState: scene && scene.turn
                ? scene.turn.state : null,

            // CP344-G: THIS WAS MISSING. CP344-F polled
            // `turnCanAim === true` and asserted the observer's
            // `turnCanAim !== true`, but the probe never produced
            // the field - so the poll compared undefined === true
            // (never satisfiable) and the observer assertion
            // passed vacuously.
            turnCanAim: scene && scene.turn &&
                typeof scene.turn.canAim === "function"
                ? scene.turn.canAim() : null,

            canPlayerShoot: scene && scene.canPlayerShoot
                ? scene.canPlayerShoot() : null,

            // ---- input rearm ----
            inputEnabled: input ? input.enabled : null,
            isPowering: input ? input.isPowering : null,
            touchAiming: input ? input.touchAiming : null,
            isOrbiting: input ? input.isOrbiting : null,
            englishDragging: ui ? ui.dragging : null,

            english: scene && scene.shot
                ? { x: scene.shot.englishX, y: scene.shot.englishY }
                : null,
            widget: ui ? { x: ui.x, y: ui.y } : null,

            ballInHandActive: scene && scene.ballInHand
                ? Boolean(scene.ballInHand.active) : null,

            // ---- authoritative shot identity ----
            //
            // TWO DIFFERENT THINGS, KEPT APART ON PURPOSE:
            //
            //   serverShotSequence  the authoritative match
            //                       CURSOR. PoolMatchState
            //                       .shotSequence, serialised by
            //                       toSyncState() as
            //                       `shotSequence` and restored by
            //                       onSyncState (adapter :253-255).
            //                       This is what survives a
            //                       reconnect.
            //
            //   lastServerResult    a received SHOT_RESULT EVENT
            //                       (adapter :187, its only
            //                       writer). Never written by
            //                       syncState. A client that was
            //                       away for a result legitimately
            //                       has none.
            serverShotSequence: adapter
                ? adapter.serverShotSequence : null,

            // Observable form of lastServerResult, so the contract
            // above can be asserted rather than assumed.
            hasLastServerResult: adapter
                ? adapter.lastServerResult !== null &&
                  adapter.lastServerResult !== undefined
                : null,
            historicalServerShotId:
                adapter && adapter.lastServerResult
                    ? adapter.lastServerResult.serverShotId
                    : null,

            lastShotId: adapter ? adapter.lastShotId : null,
            shotInProgress: adapter
                ? adapter.shotInProgress : null,
            pendingShot: adapter ? adapter.pendingShot : null,

            // PoolNetworkAdapter's OWN replay guard (:99, :524-528)
            startedShots: adapter && adapter._startedShots
                ? adapter._startedShots.size : null,

            // ---- CP344-G: RECONNECT EVENT ORDERING ----
            //
            // Recorded by the init script installed on B's context
            // BEFORE the reload, so it survives it. Test-only
            // observation via socket.onAny - no production
            // instrumentation was added.
            events: window.__cp344events
                ? window.__cp344events.slice(0, 40) : null,
            sawPaidGameStarted: window.__cp344events
                ? window.__cp344events.some(
                    (e) => e.name === "paidGame:started")
                : null,
            sawSyncState: window.__cp344events
                ? window.__cp344events.some(
                    (e) => e.name === "pool:syncState")
                : null,
            sawShotResult: window.__cp344events
                ? window.__cp344events.some(
                    (e) => e.name === "pool:shotResult")
                : null
        };

    });

}

/**
 * CP344-G: records socket event ORDER and timing on a context, so
 * a reconnect can be diagnosed from what actually arrived rather
 * than from the final state alone.
 *
 * Installed as an init script so it survives the page reload that
 * performs the disconnect. It attaches to the real socket once
 * NetworkManager publishes it on window.poolNetwork - the same
 * handle the probe already reads - using socket.onAny. Nothing is
 * emitted, nothing is intercepted, and no production file is
 * touched.
 */
async function installEventRecorder(context) {

    await context.addInitScript(() => {

        window.__cp344events = [];

        const t0 = Date.now();

        const record = (name, extra) => {

            if (window.__cp344events.length < 200) {

                window.__cp344events.push({
                    name,
                    atMs: Date.now() - t0,
                    ...(extra || {})
                });

            }

        };

        // The socket does not exist at document-start, so wait for
        // NetworkManager to publish it. Bounded, and it stops as
        // soon as it binds.
        let tries = 0;

        const attach = () => {

            const net = window.poolNetwork || null;
            const socket = net ? net.socket : null;

            if (!socket) {

                tries += 1;

                if (tries < 600) {
                    setTimeout(attach, 50);
                }

                return;

            }

            record("socket:bound", { id: socket.id || null });

            socket.on("connect", () =>
                record("socket:connect", { id: socket.id || null }));

            socket.on("disconnect", (reason) =>
                record("socket:disconnect", { reason }));

            if (typeof socket.onAny === "function") {

                socket.onAny((name) => {

                    if (name === "paidGame:started" ||
                        name === "pool:syncState" ||
                        name === "pool:shotResult" ||
                        name === "pool:turnChanged" ||
                        name === "pool:shotAccepted") {

                        record(name);

                    }

                });

            }

        };

        attach();

    });

}

async function waitForTurn(client, timeout = 30_000) {

    let last = null;

    await expect
        .poll(async () => {
            last = await gameplaySnapshot(client.page);
            return last.isMyTurn === true;
        }, {
            message: `${client.label}: never became the shooter\n` +
                `last: ${JSON.stringify(last)}\n` +
                report(client.state),
            timeout
        })
        .toBe(true);

    return last;

}

function assertClean(clients, when) {

    for (const c of clients) {

        expect(c.state.crashed,
            `${c.label} crashed ${when}`).toBe(false);

        expect(c.state.pageErrors,
            `${c.label} page errors ${when}: ` +
            c.state.pageErrors.join("; ")).toEqual([]);

        expect(c.state.consoleErrors,
            `${c.label} console errors ${when}: ` +
            c.state.consoleErrors.join("; ")).toEqual([]);

    }

}

test.describe("CP344 reconnect", () => {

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

        try {

            contextA = await browser.newContext({ baseURL: BASE_URL });
            contextB = await browser.newContext({ baseURL: BASE_URL });

            // CP344-G: installed before any navigation so it
            // survives B's reload, which is the disconnect.
            await installEventRecorder(contextA);
            await installEventRecorder(contextB);

            const pageA = await contextA.newPage();
            const pageB = await contextB.newPage();

            const stateA = watch(pageA, "A");
            const stateB = watch(pageB, "B");

            const A = { page: pageA, state: stateA, label: "A" };
            const B = { page: pageB, state: stateB, label: "B" };

            const clients = [A, B];

            await Promise.all([
                signIn(pageA, CP344_PAIR.a, stateA),
                signIn(pageB, CP344_PAIR.b, stateB)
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
            // STEP 3: BASELINE
            // ==========================================
            const opening = await gameplaySnapshot(pageA);

            const matchId = opening.adapterMatchId;

            expect(matchId, "no adapter matchId").toBeTruthy();

            const seatRows = await db.query(
                `SELECT mp.user_id, mp.seat_number
                 FROM match_players mp
                 WHERE mp.match_id = $1
                 ORDER BY mp.seat_number`,
                [matchId]
            );

            expect(
                seatRows.rows.length,
                "expected two seated players"
            ).toBe(2);

            const seatOf = new Map(seatRows.rows.map(
                (r) => [String(r.user_id), Number(r.seat_number)]));

            const probeA0 = await reconnectProbe(pageA);
            const probeB0 = await reconnectProbe(pageB);

            const idA = probeA0.localPlayerId;
            const idB = probeB0.localPlayerId;

            expect(idA, "A has no localPlayerId").toBeTruthy();
            expect(idB, "B has no localPlayerId").toBeTruthy();
            expect(idA, "both clients are the same player")
                .not.toBe(idB);

            const labelOf = new Map([
                [String(idA), "A"], [String(idB), "B"]]);

            console.log(
                `[CP344 MATCH] matchId=${matchId}\n` +
                `  A=${idA} seat=${seatOf.get(String(idA))}\n` +
                `  B=${idB} seat=${seatOf.get(String(idB))}`);

            // ==========================================
            // STEP 4: A KNOWN ACTIVE STATE - one real shot
            // ==========================================
            const firstShooter =
                labelOf.get(String(opening.currentPlayerId)) === "A"
                    ? A : B;

            const firstOther = firstShooter === A ? B : A;

            await waitForTurn(firstShooter);

            await placeCueBallIfNeeded(
                firstShooter.page, firstShooter.state,
                firstShooter.label);

            await takeShotFrom(
                firstShooter.page, firstShooter.state,
                firstShooter.label);

            await newServerResult(
                firstShooter.page, firstShooter.state,
                firstShooter.label, null);

            await newServerResult(
                firstOther.page, firstOther.state,
                firstOther.label, null);

            await shotSettled(
                firstShooter.page, firstShooter.state,
                firstShooter.label);

            const beforeA = await gameplaySnapshot(pageA);
            const beforeProbeA = await reconnectProbe(pageA);
            const beforeProbeB = await reconnectProbe(pageB);

            expect(
                beforeA.shotInProgress,
                "a shot is still in flight before the disconnect"
            ).not.toBe(true);

            // ---- THE AUTHORITATIVE CURSOR ----
            const baselineSequence = beforeProbeA.serverShotSequence;

            expect(
                typeof baselineSequence,
                "no authoritative serverShotSequence before the " +
                "disconnect - the completed shot did not advance " +
                "the cursor"
            ).toBe("number");

            expect(
                beforeProbeB.serverShotSequence,
                `the connected clients disagree on the ` +
                `authoritative cursor BEFORE the disconnect: ` +
                `A=${beforeProbeA.serverShotSequence} ` +
                `B=${beforeProbeB.serverShotSequence}`
            ).toBe(baselineSequence);

            // Historical event identity, kept only as evidence -
            // never as the reconnect identity assertion.
            const baselineHistoricalShotId = beforeA.serverShotId;

            console.log(
                `\n[CP344 BEFORE DISCONNECT]\n` +
                `  serverShotSequence=${baselineSequence}\n` +
                `  historical serverShotId=` +
                `${baselineHistoricalShotId}\n` +
                `  shooter=${labelOf.get(
                    String(beforeA.currentPlayerId))}\n` +
                `  seat=` +
                `${seatOf.get(String(beforeA.currentPlayerId))}\n` +
                `  turnState=${beforeProbeB.turnState}\n` +
                `  English=${show(beforeProbeB.english)}\n` +
                `  B socketId=${beforeProbeB.socketId}\n` +
                `  ballInHand=${beforeProbeB.ballInHandActive}\n` +
                `  resultCueBall=` +
                `${JSON.stringify(beforeA.resultCueBall)}\n` +
                `  per-ball positions: NOT OBSERVABLE (no ` +
                `authoritative per-ball array is exposed)\n` +
                `  client settlement state: NOT OBSERVABLE (the ` +
                `database is the authority)`);

            // ==========================================
            // STEP 5: DISCONNECT B ONLY
            // ==========================================
            //
            // A page reload: real transport loss plus real
            // re-authentication from the session cookie. The
            // scenario rehydratePlayingMatch exists for.
            const matchBefore = await db.query(
                `SELECT status FROM matches WHERE id = $1`,
                [matchId]);

            expect(
                matchBefore.rows[0].status,
                "the match was not PLAYING before the disconnect"
            ).toBe("PLAYING");

            await pageB.reload({ waitUntil: "domcontentloaded" });

            // A must be unaffected and the match must survive.
            const aDuring = await reconnectProbe(pageA);

            expect(
                aDuring.socketConnected,
                "A lost its socket when B disconnected\n" +
                report(stateA)
            ).toBe(true);

            expect(
                aDuring.matchId,
                "A lost its matchId when B disconnected"
            ).toBe(matchId);

            const matchDuring = await db.query(
                `SELECT status FROM matches WHERE id = $1`,
                [matchId]);

            expect(
                matchDuring.rows.length,
                "the match row disappeared while B was away"
            ).toBe(1);

            expect(
                matchDuring.rows[0].status,
                `the match left PLAYING while B was away: ` +
                `${matchDuring.rows[0].status} - B was gone for far ` +
                `less than PLAYING_DISCONNECT_GRACE_MS (120s)`
            ).toBe("PLAYING");

            console.log(
                `\n[CP344 DURING DISCONNECT]\n` +
                `  B reloaded\n` +
                `  A socketConnected=${aDuring.socketConnected}\n` +
                `  A matchId preserved=${aDuring.matchId === matchId}\n` +
                `  match status=${matchDuring.rows[0].status}\n` +
                `  grace window=120000ms ` +
                `(PLAYING_DISCONNECT_GRACE_MS)`);

            // ==========================================
            // STEP 6: REHYDRATION
            // ==========================================
            //
            // No test hook: B's fresh page signs in from its own
            // cookie, the server sees the connection and calls
            // rehydratePlayingMatch, which re-emits
            // paidGame:started and the normal chain restores the
            // MATCH view.
            await enteredGameplay(pageB, stateB);

            const afterB = await gameplaySnapshot(pageB);
            const afterA = await gameplaySnapshot(pageA);
            const probeB = await reconnectProbe(pageB);
            const probeA = await reconnectProbe(pageA);

            expect(
                probeB.socketConnected,
                "B did not reconnect its socket\n" + report(stateB)
            ).toBe(true);

            expect(
                probeB.socketId,
                "B's socket id is unchanged after a reload - the " +
                "transport was never actually dropped, so this " +
                "test did not exercise reconnection"
            ).not.toBe(beforeProbeB.socketId);

            // ==========================================
            // STEP 7: STATE AGREEMENT
            // ==========================================
            expect(
                probeB.matchId,
                "B rehydrated into a DIFFERENT match"
            ).toBe(matchId);

            expect(
                String(probeB.localPlayerId),
                "B's identity changed across the reconnect"
            ).toBe(String(idB));

            expect(
                seatOf.get(String(probeB.localPlayerId)),
                "B's seat changed across the reconnect"
            ).toBe(seatOf.get(String(idB)));

            const agree = (field, a, b) => {

                expect(
                    JSON.stringify(a),
                    `after reconnect the clients disagree on ` +
                    `${field}: A=${JSON.stringify(a)} ` +
                    `B=${JSON.stringify(b)}`
                ).toBe(JSON.stringify(b));

            };

            // ---- SNAPSHOT-BACKED FIELDS ONLY ----
            //
            // Everything compared here is restored by
            // pool:syncState. Event-history fields - gameOver,
            // serverShotId, resultCueBall, foul, foulReason,
            // pocketedBalls, firstContactBall - are deliberately
            // NOT compared: they all read through
            // adapter.lastServerResult, which a client that was
            // away for the event legitimately does not have. They
            // are logged below as diagnostics instead.
            // Only fields with BOTH a live-event writer and a sync
            // writer, or which each client re-derives from the same
            // snapshot, are compared. currentPlayerId qualifies
            // (adapter :220 TURN_CHANGED and :245 syncState);
            // gameState does not (:246 is its ONLY writer, so an
            // already-connected client keeps whatever its last sync
            // said); turnState does not (a local TurnController3D
            // phase that is SUPPOSED to differ between shooter and
            // observer). Both are asserted per client below and
            // logged as diagnostics instead.
            agree("currentPlayerId", afterA.currentPlayerId,
                afterB.currentPlayerId);

            agree("shotInProgress", probeA.shotInProgress,
                probeB.shotInProgress);

            agree("ballInHandActive", probeA.ballInHandActive,
                probeB.ballInHandActive);

            // ---- PER-CLIENT: B's SNAPSHOT IS THE FRESH ONE ----
            //
            // B just re-synced, so its mirror must be populated and
            // must reflect a match whose break has been consumed.
            // Derived from the cursor rather than hard-coded: a
            // match at shotSequence >= 1 has had its break taken,
            // so the fresh snapshot cannot still read BREAK.
            //
            // A is NOT asserted: its gameState was last written at
            // its own initial sync and is stale by design.
            expect(
                probeB.gameState,
                "B's gameState mirror is empty after rehydration - " +
                "the sync snapshot did not populate it\n" +
                report(stateB)
            ).toBeTruthy();

            expect(
                probeB.gameState,
                `B rehydrated with gameState=${probeB.gameState} ` +
                `at serverShotSequence=${probeB.serverShotSequence}` +
                ` - the break has been taken, so a FRESH snapshot ` +
                `must not still report BREAK`
            ).not.toBe("BREAK");

            // ---- PER-CLIENT TURN PHASE ----
            //
            // TurnController3D.canAim() is true only in AIMING or
            // POWERING (:92-97). Asserted through that existing
            // predicate rather than by comparing raw SHOT_STATE
            // names, because the exact phase a client sits in
            // settles asynchronously while the role does not.
            //
            // The observer's half is the invariant that matters and
            // it is checked immediately: a non-shooter must never
            // be able to aim. The shooter's half is POLLED rather
            // than sampled once - the phase settles a frame or two
            // after rehydration, and polling inspects that rather
            // than lowering the bar.
            const reconnectShooter =
                labelOf.get(String(afterA.currentPlayerId)) === "A"
                    ? A : B;

            const reconnectObserver =
                reconnectShooter === A ? B : A;

            const observerProbe =
                reconnectShooter === A ? probeB : probeA;

            // ---- CP344-H: PRINT BEFORE ASSERTING ----
            const describeClient = (label, p) =>
                `  ${label}\n` +
                `    localPlayerId      = ${p.localPlayerId}\n` +
                `    currentPlayerId    = ${p.currentPlayerId}\n` +
                `    isMyTurn           = ${p.isMyTurn}\n` +
                `    turnState          = ${p.turnState}\n` +
                `    turnCanAim         = ${p.turnCanAim}` +
                `   (LOCAL PHASE ONLY)\n` +
                `    canPlayerShoot     = ${p.canPlayerShoot}` +
                `   (THE AUTHORITY GATE)\n` +
                `    shotInProgress     = ${p.shotInProgress}\n` +
                `    ballInHandActive   = ${p.ballInHandActive}\n` +
                `    serverShotSequence = ${p.serverShotSequence}\n` +
                `    gameState          = ${p.gameState}\n` +
                `    scenePresent       = ${p.scenePresent2}\n` +
                `    turnPresent        = ${p.turnPresent}`;

            console.log(
                `\n[CP344-H AIM AUTHORITY]\n` +
                describeClient(
                    `OBSERVER ${reconnectObserver.label}`,
                    observerProbe) + `\n` +
                describeClient(
                    `SHOOTER  ${reconnectShooter.label}`,
                    reconnectShooter === A ? probeA : probeB));

            // ---- WHY canPlayerShoot AND NOT turnCanAim ----
            //
            // CP344-H was briefed to use turnCanAim as the aim-
            // authority predicate. Source says it is not one.
            //
            // TurnController3D contains ZERO references to
            // currentPlayerId, isMyTurn or localPlayerId, and
            // canAim() (:90-97) is purely
            //
            //     state === AIMING || state === POWERING
            //
            // a LOCAL PHASE test. An observer's controller sits in
            // AIMING quite legitimately - nothing resets that phase
            // on turn ownership - so turnCanAim===true on the
            // observer is not evidence of anything.
            //
            // GameplayScene.canPlayerShoot() (:2201) is the real
            // gate, and its own docstring says so: "The single
            // shooting gate. Every shot decision goes through here
            // so there is exactly one place where authority is
            // decided." For a network match it returns
            // net.isAuthoritative() && net.canShoot() - server
            // agreement - and refuses outright while ball-in-hand
            // is pending.
            //
            // So the authority assertion uses that gate. turnState
            // and turnCanAim stay as diagnostics above.
            expect(
                observerProbe.canPlayerShoot,
                `${reconnectObserver.label} is AUTHORISED to shoot ` +
                `while ${reconnectShooter.label} is the shooter ` +
                `after the reconnect - canPlayerShoot=` +
                `${observerProbe.canPlayerShoot}, isMyTurn=` +
                `${observerProbe.isMyTurn}, currentPlayerId=` +
                `${observerProbe.currentPlayerId}\n` +
                report(reconnectObserver.state)
            ).not.toBe(true);

            let shooterPhase = null;

            await expect
                .poll(async () => {

                    shooterPhase =
                        await reconnectProbe(reconnectShooter.page);

                    // Same gate as the observer assertion, for the
                    // same reason: canAim() is a local phase, and
                    // canPlayerShoot() is where authority lives.
                    return shooterPhase.canPlayerShoot === true;

                }, {
                    message:
                        `${reconnectShooter.label} never became ` +
                        `AUTHORISED to shoot after the reconnect ` +
                        `(canPlayerShoot never became true).\n` +
                        `FULL RECONNECT DIAGNOSTIC:\n` +
                        JSON.stringify(shooterPhase, null, 2) +
                        `\n` + report(reconnectShooter.state),
                    timeout: 20_000
                })
                .toBe(true);

            console.log(
                `\n[CP344-G RECONNECT EVENT ORDER] B\n` +
                `  sawPaidGameStarted=${probeB.sawPaidGameStarted}\n` +
                `  sawSyncState=${probeB.sawSyncState}\n` +
                `  sawShotResult=${probeB.sawShotResult}\n` +
                `  scenePresent=${probeB.scenePresent2} ` +
                `turnPresent=${probeB.turnPresent}\n` +
                `  events=${JSON.stringify(probeB.events)}`);

            console.log(
                `[CP344 AIM AUTHORITY SETTLED] shooter=` +
                `${reconnectShooter.label} canPlayerShoot=` +
                `${shooterPhase.canPlayerShoot} turnState=` +
                `${shooterPhase.turnState} turnCanAim=` +
                `${shooterPhase.turnCanAim} | observer=` +
                `${reconnectObserver.label} canPlayerShoot=` +
                `${observerProbe.canPlayerShoot} turnState=` +
                `${observerProbe.turnState} turnCanAim=` +
                `${observerProbe.turnCanAim}`);

            // ==========================================
            // THE AUTHORITATIVE IDENTITY ASSERTION
            // ==========================================
            //
            // ---- WHY serverShotSequence AND NOT serverShotId ----
            //
            // pool:syncState restores the match CURSOR:
            // PoolMatchState.shotSequence -> toSyncState()
            // `shotSequence` -> adapter.serverShotSequence
            // (:253-255, the CP216 reconnect path).
            //
            // lastServerResult - which is what
            // gameplaySnapshot().serverShotId reads - is a
            // received SHOT_RESULT EVENT, written only at adapter
            // :187 and never by syncState. A client that was
            // disconnected when a result was broadcast
            // legitimately has none, and must not fabricate one.
            //
            // So the cursor is asserted strictly, and the absent
            // event is asserted as the contract it is.
            expect(
                probeB.serverShotSequence,
                `B rehydrated with authoritative cursor ` +
                `${probeB.serverShotSequence} but the match had ` +
                `reached ${baselineSequence} - the authoritative ` +
                `shot cursor was not restored by pool:syncState\n` +
                report(stateB)
            ).toBe(baselineSequence);

            expect(
                probeA.serverShotSequence,
                `A's authoritative cursor changed across B's ` +
                `reconnect: ${probeA.serverShotSequence} vs ` +
                `${baselineSequence}`
            ).toBe(baselineSequence);

            expect(
                probeA.serverShotSequence,
                `the clients disagree on the authoritative cursor ` +
                `after rehydration: A=${probeA.serverShotSequence} ` +
                `B=${probeB.serverShotSequence}`
            ).toBe(probeB.serverShotSequence);

            // ---- THE MISSED-EVENT CONTRACT ----
            //
            // A reconnecting client restores authoritative snapshot
            // state and sequence from pool:syncState; it does not
            // fabricate a historical SHOT_RESULT event that
            // occurred while it was disconnected.
            //
            // So B's gameOver, serverShotId, foul and resultCueBall
            // all reading null after the reconnect are CONSEQUENCES
            // of this one contract, not four separate faults.
            expect(
                probeB.hasLastServerResult,
                `B fabricated a historical shot result after ` +
                `reconnecting (serverShotId=` +
                `${probeB.historicalServerShotId}). A reconnecting ` +
                `client must take the cursor from the snapshot, ` +
                `not invent the event it missed.`
            ).toBe(false);

            // Liveness is asserted on A's event record (A was
            // present, so its value is meaningful) and on the
            // snapshot-backed gameState above. B's gameOver is
            // null by the contract and asserting it would prove
            // nothing either way.
            expect(
                afterA.gameOver,
                "the match reported gameOver after a reconnect"
            ).not.toBe(true);

            console.log(
                `\n[CP344 AFTER RECONNECT]\n` +
                `  A serverShotSequence=` +
                `${probeA.serverShotSequence}\n` +
                `  B serverShotSequence=` +
                `${probeB.serverShotSequence}\n` +
                `  A historical serverShotId=` +
                `${probeA.historicalServerShotId}\n` +
                `  B historical serverShotId=` +
                `${probeB.historicalServerShotId} ` +
                `(null is the CONTRACT, not a fault)\n` +
                `  B hasLastServerResult=` +
                `${probeB.hasLastServerResult}\n` +
                `  B socketChanged=` +
                `${probeB.socketId !== beforeProbeB.socketId}\n` +
                `  match status=${matchDuring.rows[0].status}\n` +
                `  matchId=${probeB.matchId}\n` +
                `  seat=${seatOf.get(String(probeB.localPlayerId))}\n` +
                `  currentPlayer A=${afterA.currentPlayerId} ` +
                `B=${afterB.currentPlayerId}\n` +
                `  gameState A=${probeA.gameState} ` +
                `B=${probeB.gameState}\n` +
                `    NOTE: gameState is a snapshot mirror ` +
                `refreshed only on sync; cross-client equality is ` +
                `not a reconnect invariant.\n` +
                `  turnState A=${probeA.turnState} ` +
                `B=${probeB.turnState}\n` +
                `    NOTE: turnState is a local TurnController3D ` +
                `phase; shooter and observer differ by design.\n` +
                `  turnCanAim A=${probeA.turnCanAim} ` +
                `B=${probeB.turnCanAim}\n` +
                `  shotInProgress A=${probeA.shotInProgress} ` +
                `B=${probeB.shotInProgress}\n` +
                `  ballInHand A=${probeA.ballInHandActive} ` +
                `B=${probeB.ballInHandActive}\n` +
                `  English=${show(probeB.english)}\n` +
                `\n  -- EVENT HISTORY, DIAGNOSTIC ONLY, NOT ` +
                `ASSERTED --\n` +
                `  gameOver A=${afterA.gameOver} ` +
                `B=${afterB.gameOver}\n` +
                `  resultCueBall A=` +
                `${JSON.stringify(afterA.resultCueBall)} ` +
                `B=${JSON.stringify(afterB.resultCueBall)}\n` +
                `  foul A=${afterA.foul} B=${afterB.foul}`);

            // ==========================================
            // STEP 8: INPUT REARM
            // ==========================================
            expect(probeB.isPowering,
                "B rehydrated already powering").toBe(false);

            expect(probeB.englishDragging,
                "B rehydrated with an english drag active")
                .toBe(false);

            if (probeB.touchAiming !== null) {
                expect(probeB.touchAiming,
                    "B rehydrated still touch-aiming").toBe(false);
            }

            if (probeB.isOrbiting !== null) {
                expect(probeB.isOrbiting,
                    "B rehydrated still orbiting").toBe(false);
            }

            expect(probeB.pendingShot,
                "B rehydrated with an unresolved pendingShot")
                .toBeNull();

            expect(probeB.shotInProgress,
                "B rehydrated with a shot in progress")
                .not.toBe(true);

            expect(
                isZero(probeB.english),
                `B rehydrated with non-zero english ` +
                `${show(probeB.english)} - historical shot english ` +
                `must not be restored as live input`
            ).toBe(true);

            expect(
                isZero(probeB.widget),
                `B's english widget rehydrated non-zero: ` +
                `${show(probeB.widget)}`
            ).toBe(true);

            assertClean(clients, "after the reconnect");

            // ==========================================
            // STEP 9: CONTINUE GAMEPLAY
            // ==========================================
            const shooterLabel =
                labelOf.get(String(afterA.currentPlayerId));

            const shooter = shooterLabel === "A" ? A : B;
            const other = shooter === A ? B : A;

            console.log(
                `\n[CP344 POST-RECONNECT SHOT] shooter=` +
                `${shooterLabel}` +
                (shooterLabel === "A"
                    ? " (A shoots first; B's turn is verified " +
                      "after it)"
                    : ""));

            await waitForTurn(shooter);

            // The non-shooter must not believe it can shoot.
            const otherProbe = await reconnectProbe(other.page);

            expect(
                otherProbe.canPlayerShoot,
                `${other.label} believes it can shoot during ` +
                `${shooter.label}'s turn after the reconnect`
            ).not.toBe(true);

            await placeCueBallIfNeeded(
                shooter.page, shooter.state, shooter.label);

            const preProbe = await reconnectProbe(shooter.page);

            const startedBefore = preProbe.startedShots;
            const preShotSequence = preProbe.serverShotSequence;

            expect(
                preShotSequence,
                "the shooter's cursor drifted between rehydration " +
                "and the continuation shot"
            ).toBe(baselineSequence);

            await takeShotFrom(
                shooter.page, shooter.state, shooter.label);

            // Both clients wait for a result NEWER than the
            // historical one. B's is null after the reconnect,
            // which the helper's predicate handles: it waits for a
            // non-null id that differs from the previous.
            await newServerResult(
                shooter.page, shooter.state, shooter.label,
                baselineHistoricalShotId);

            await newServerResult(
                other.page, other.state, other.label,
                baselineHistoricalShotId);

            await shotSettled(
                shooter.page, shooter.state, shooter.label);

            const postA = await gameplaySnapshot(pageA);
            const postB = await gameplaySnapshot(pageB);
            const postProbe = await reconnectProbe(shooter.page);

            // ---- THE CURSOR ADVANCED EXACTLY ONCE ----
            const postProbeA = await reconnectProbe(pageA);
            const postProbeB = await reconnectProbe(pageB);

            const postShotSequence = postProbe.serverShotSequence;

            expect(
                postShotSequence,
                `the authoritative cursor did not advance by ` +
                `exactly one across the continuation shot: ` +
                `pre=${preShotSequence} post=${postShotSequence}`
            ).toBe(preShotSequence + 1);

            expect(
                postProbeA.serverShotSequence,
                `after the continuation shot the clients disagree ` +
                `on the cursor: A=${postProbeA.serverShotSequence} ` +
                `B=${postProbeB.serverShotSequence}`
            ).toBe(postProbeB.serverShotSequence);

            // B, present for THIS result, now legitimately holds a
            // historical event id - the mirror of the contract
            // asserted after the reconnect.
            expect(
                postProbeB.hasLastServerResult,
                "B did not receive the continuation shot result " +
                "as a live event after rehydrating"
            ).toBe(true);

            agree("post serverShotId", postA.serverShotId,
                postB.serverShotId);
            agree("post nextPlayerId", postA.nextPlayerId,
                postB.nextPlayerId);
            agree("post foul", postA.foul, postB.foul);
            agree("post foulReason", postA.foulReason,
                postB.foulReason);

            expect(
                postProbe.startedShots,
                `${shooter.label} started ` +
                `${postProbe.startedShots - startedBefore} shots ` +
                `for one stroke after the reconnect - the replay ` +
                `guard did not hold`
            ).toBe(startedBefore + 1);

            const postNext =
                labelOf.get(String(postA.nextPlayerId));

            expect(
                postNext,
                `nextPlayerId ${postA.nextPlayerId} is neither client`
            ).toBeTruthy();

            // If A shot first, B's own turn is the thing CP344
            // actually needs to prove works after rehydration.
            if (shooterLabel === "A" && postNext === "B") {

                await waitForTurn(B);

                const bTurn = await reconnectProbe(pageB);

                expect(
                    bTurn.canPlayerShoot,
                    "B cannot shoot on its own turn after " +
                    "rehydration\n" + report(stateB)
                ).toBe(true);

                expect(
                    isZero(bTurn.english),
                    `B's turn after rehydration began with stale ` +
                    `english ${show(bTurn.english)}`
                ).toBe(true);

                console.log(
                    `[CP344 B TURN AFTER REHYDRATION] ` +
                    `canPlayerShoot=${bTurn.canPlayerShoot} ` +
                    `english=${show(bTurn.english)} ` +
                    `turnState=${bTurn.turnState}`);

            }

            // ==========================================
            // STEP 10: LIFECYCLE UNHARMED
            // ==========================================
            const matchAfter = await db.query(
                `SELECT status FROM matches WHERE id = $1`,
                [matchId]);

            expect(
                matchAfter.rows.length,
                "the match row was deleted by the reconnect"
            ).toBe(1);

            expect(
                matchAfter.rows[0].status,
                `the reconnect changed the match status to ` +
                `${matchAfter.rows[0].status}`
            ).toBe("PLAYING");

            const seatsAfter = await db.query(
                `SELECT user_id, seat_number FROM match_players
                 WHERE match_id = $1 ORDER BY seat_number`,
                [matchId]);

            expect(
                seatsAfter.rows.length,
                "a seat was lost across the reconnect"
            ).toBe(2);

            for (const row of seatsAfter.rows) {

                expect(
                    seatOf.get(String(row.user_id)),
                    `seat changed for ${row.user_id}`
                ).toBe(Number(row.seat_number));

            }

            console.log(
                `\n[CP344 LIFECYCLE]\n` +
                `  match status=${matchAfter.rows[0].status}\n` +
                `  seats intact=${seatsAfter.rows.length === 2}\n` +
                `  gameOver=${postA.gameOver}\n` +
                `  settlement/refund/abandonment: none - status ` +
                `never left PLAYING`);

            console.log(
                `\n[CP344 FINAL]\n` +
                `  baselineSequence=${baselineSequence}\n` +
                `  preShotSequence=${preShotSequence}\n` +
                `  postShotSequence=${postShotSequence}\n` +
                `  historical serverShotId before=` +
                `${baselineHistoricalShotId} after=` +
                `${postA.serverShotId}\n` +
                `  reconnect=PASS`);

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
