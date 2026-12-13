import { test, expect } from "@playwright/test";

import { CP345_PAIR } from "./support/testEnvironment.js";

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
// CP345 - ACTIVE BALL-IN-HAND RECONNECT
// ============================================================
//
// ---- THE TWO STOP-CONDITIONS, AUDITED BEFORE WRITING ----
//
// 1. Does ballInHand survive a reconnect from AUTHORITATIVE state
//    rather than from a stale lastServerResult?
//
//    YES. PoolMatchState.toSyncState():1195 serialises
//    `ballInHand: this.rules.ballInHand`, and the client applies
//    it in GameplayScene._receiveAuthoritativeState - which its
//    own comment at :808 says handles "BOTH pool:shotResult and
//    pool:syncState":
//
//      :1543  if (payload.ballInHand) this.rules.ballInHand = true
//             else this.rules.clearBallInHand()
//      :1553  if (payload.ballInHand && mine) ballInHand.begin()
//      :1559  else if (active) ballInHand.end()
//
//    with `mine` = (nextPlayerId || currentPlayerId) ===
//    net.localPlayerId (:1528-1537). The source comment there is
//    explicit: "The game-state flag follows the server outright.
//    Only the PLACEMENT UI is gated on whose ball it is... not a
//    second ball-in-hand system."
//
// 2. Is there an explicit placement-authority predicate?
//
//    YES. PoolMatchState.validatePlacement(userId, position)
//    :1077, reached from server.js:3061 with socket.data.userId -
//    the verified handshake identity, never anything the client
//    sent. Three gates, in order:
//
//      !isPlayer(userId)            -> NOT_A_PLAYER
//      !rules.ballInHand            -> NOT_BALL_IN_HAND
//      userId !== currentUserId     -> NOT_YOUR_TURN
//
//    That is the predicate this spec tests, and it is server-side,
//    which is why the negative proof below is not a UI check.
//
// ---- AUTHORITY PREDICATES USED HERE ----
//
//   shot authority      GameplayScene.canPlayerShoot() (:2201)
//                       "The single shooting gate... exactly one
//                       place where authority is decided."
//   placement authority PoolMatchState.validatePlacement() :1077
//
// NOT used as authority, per CP344-E/H: TurnController3D.state and
// turn.canAim() are local phase and know nothing about whose turn
// it is (that controller contains zero references to
// currentPlayerId, isMyTurn or localPlayerId).
//
// ---- HOW THE FOUL IS PRODUCED ----
//
// By playing REAL shots until the server reports ball-in-hand. No
// direct mutation of ballInHand, no test-only grant event. Which
// foul occurs is left to the simulation; the loop simply keeps
// taking real shots through takeShotFrom until the authoritative
// result says a player has ball-in-hand, and fails with the shot
// history if it never does.

const TEST_NAME = "CP345 active ball-in-hand reconnect";

/** Real shots to attempt while trying to produce a real foul. */
const MAX_FOUL_ATTEMPTS = 8;

/**
 * Turn/placement/authority state. Read-only.
 *
 * Deliberately records BOTH the authority gates and the local
 * phase, so a failure can distinguish them instead of conflating
 * them the way CP344-F/H did.
 */
function authorityProbe(page) {

    return page.evaluate(() => {

        const scene = window.poolGame || null;
        const adapter = scene ? scene.net : null;
        const input = scene ? scene.input : null;
        const ui = scene ? scene.englishUI : null;
        const network = window.poolNetwork || null;

        return {
            scenePresent: Boolean(scene),
            turnPresent: Boolean(scene && scene.turn),

            socketConnected: network && network.socket
                ? Boolean(network.socket.connected) : null,
            socketId: network && network.socket
                ? network.socket.id || null : null,

            matchId: adapter ? adapter.matchId : null,
            localPlayerId: adapter ? adapter.localPlayerId : null,
            currentPlayerId: adapter
                ? adapter.currentPlayerId : null,
            isMyTurn: adapter ? adapter.isMyTurn : null,

            // ---- THE AUTHORITY GATES ----
            canPlayerShoot: scene && scene.canPlayerShoot
                ? scene.canPlayerShoot() : null,

            // Client-side placement ownership: the controller is
            // only begun when the snapshot says ballInHand AND the
            // holder is this client (GameplayScene :1553).
            ballInHandActive: scene && scene.ballInHand
                ? Boolean(scene.ballInHand.active) : null,

            // The game-state flag, which follows the server
            // outright for BOTH clients (:1543).
            rulesBallInHand: scene && scene.rules
                ? Boolean(scene.rules.ballInHand) : null,

            // ---- LOCAL PHASE - DIAGNOSTIC ONLY ----
            turnState: scene && scene.turn
                ? scene.turn.state : null,
            turnCanAim: scene && scene.turn &&
                typeof scene.turn.canAim === "function"
                ? scene.turn.canAim() : null,

            // ---- cursor / identity ----
            serverShotSequence: adapter
                ? adapter.serverShotSequence : null,
            gameState: adapter ? adapter.gameState : null,
            shotInProgress: adapter
                ? adapter.shotInProgress : null,
            pendingShot: adapter ? adapter.pendingShot : null,
            startedShots: adapter && adapter._startedShots
                ? adapter._startedShots.size : null,

            // ---- transient input ----
            isPowering: input ? input.isPowering : null,
            englishDragging: ui ? ui.dragging : null,

            // ---- reconnect event ordering (diagnostic) ----
            events: window.__cp345events
                ? window.__cp345events.slice(0, 40) : null,
            sawPaidGameStarted: window.__cp345events
                ? window.__cp345events.some(
                    (e) => e.name === "paidGame:started") : null,
            sawSyncState: window.__cp345events
                ? window.__cp345events.some(
                    (e) => e.name === "pool:syncState") : null
        };

    });

}

/**
 * Records socket event order across the reload. Diagnostic only -
 * it observes through socket.onAny and emits nothing.
 */
async function installEventRecorder(context) {

    await context.addInitScript(() => {

        window.__cp345events = [];

        const t0 = Date.now();

        const record = (name, extra) => {

            if (window.__cp345events.length < 200) {
                window.__cp345events.push({
                    name, atMs: Date.now() - t0, ...(extra || {})
                });
            }

        };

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
                        name === "pool:shotAccepted" ||
                        name === "pool:shotRejected" ||
                        name === "pool:cueBallPlaced" ||
                        name === "pool:turnChanged" ||
                        name === "pool:ballInHand") {

                        record(name);

                    }

                });

            }

        };

        attach();

    });

}

/**
 * THE NEGATIVE PROOF.
 *
 * Emits the REAL production placement event on the opponent's REAL
 * socket - the same event name and payload shape the adapter sends
 * at PoolNetworkAdapter:471 - and returns whether the authoritative
 * state moved.
 *
 * This tests PoolMatchState.validatePlacement() itself, not the
 * presence of a UI element: the server decides from
 * socket.data.userId, so a client that "shouldn't be able to" is
 * exactly the client this proves cannot.
 */
async function attemptIllegalPlacement(client, matchId) {

    const sent = await client.page.evaluate((id) => {

        const net = window.poolNetwork || null;
        const socket = net ? net.socket : null;

        if (!socket || !socket.connected) {
            return { ok: false, reason: "no connected socket" };
        }

        // Centre-ish of the table: a position that is geometrically
        // plausible, so a rejection can only come from AUTHORITY
        // rather than from the position being nonsense.
        socket.emit("pool:cueBallPlaced", {
            matchId: id, x: 0, z: 1.2
        });

        return { ok: true };

    }, matchId);

    expect(
        sent.ok,
        `${client.label}: could not emit the illegal placement: ` +
        `${sent.reason}`
    ).toBe(true);

    // Let the server answer before anything is read back.
    await client.page.waitForTimeout(750);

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

const describeClient = (label, p) =>
    `  ${label}\n` +
    `    localPlayerId      = ${p.localPlayerId}\n` +
    `    currentPlayerId    = ${p.currentPlayerId}\n` +
    `    isMyTurn           = ${p.isMyTurn}\n` +
    `    canPlayerShoot     = ${p.canPlayerShoot}   (AUTHORITY)\n` +
    `    ballInHandActive   = ${p.ballInHandActive} (PLACEMENT UI)\n` +
    `    rulesBallInHand    = ${p.rulesBallInHand}  (SERVER FLAG)\n` +
    `    serverShotSequence = ${p.serverShotSequence}\n` +
    `    turnState          = ${p.turnState}   (local phase only)\n` +
    `    turnCanAim         = ${p.turnCanAim}  (local phase only)\n` +
    `    socketId           = ${p.socketId}`;

test.describe("CP345 ball-in-hand reconnect", () => {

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
                signIn(pageA, CP345_PAIR.a, stateA),
                signIn(pageB, CP345_PAIR.b, stateB)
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
            // Identity + seats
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

            expect(seatRows.rows.length,
                "expected two seated players").toBe(2);

            const seatOf = new Map(seatRows.rows.map(
                (r) => [String(r.user_id), Number(r.seat_number)]));

            const idA = (await authorityProbe(pageA)).localPlayerId;
            const idB = (await authorityProbe(pageB)).localPlayerId;

            expect(idA, "A has no localPlayerId").toBeTruthy();
            expect(idB, "B has no localPlayerId").toBeTruthy();
            expect(idA, "both clients are the same player")
                .not.toBe(idB);

            const labelOf = new Map([
                [String(idA), "A"], [String(idB), "B"]]);

            const clientFor = (pid) =>
                labelOf.get(String(pid)) === "A" ? A : B;

            console.log(
                `[CP345 MATCH] matchId=${matchId} ` +
                `A=${idA} seat=${seatOf.get(String(idA))} ` +
                `B=${idB} seat=${seatOf.get(String(idB))}`);

            // ==========================================
            // A REAL FOUL, THROUGH THE REAL SHOT PATH
            // ==========================================
            let previousShotId = null;
            let holder = null;
            const shotLog = [];

            for (let n = 1; n <= MAX_FOUL_ATTEMPTS; n += 1) {

                const before = await gameplaySnapshot(pageA);
                const shooter = clientFor(before.currentPlayerId);
                const other = shooter === A ? B : A;

                await waitForTurn(shooter);

                await placeCueBallIfNeeded(
                    shooter.page, shooter.state, shooter.label);

                await takeShotFrom(
                    shooter.page, shooter.state, shooter.label);

                await newServerResult(
                    shooter.page, shooter.state, shooter.label,
                    previousShotId);

                await newServerResult(
                    other.page, other.state, other.label,
                    previousShotId);

                await shotSettled(
                    shooter.page, shooter.state, shooter.label);

                const result = await gameplaySnapshot(shooter.page);

                previousShotId = result.serverShotId;

                shotLog.push({
                    n,
                    shooter: shooter.label,
                    serverShotId: result.serverShotId,
                    foul: result.foul,
                    foulReason: result.foulReason,
                    ballInHand: result.resultBallInHand,
                    nextPlayer: labelOf.get(
                        String(result.nextPlayerId))
                });

                console.log(
                    `[CP345 SHOT ${n}] shooter=${shooter.label} ` +
                    `serverShotId=${result.serverShotId} ` +
                    `foul=${result.foul} ` +
                    `reason=${result.foulReason} ` +
                    `ballInHand=${result.resultBallInHand} ` +
                    `next=${labelOf.get(String(result.nextPlayerId))}`);

                if (result.resultBallInHand === true) {

                    holder = clientFor(result.nextPlayerId);
                    break;

                }

            }

            expect(
                holder,
                `no real foul produced ball-in-hand in ` +
                `${MAX_FOUL_ATTEMPTS} real shots. CP345 needs a ` +
                `genuine ball-in-hand and will not fabricate one.\n` +
                `shot history:\n` +
                JSON.stringify(shotLog, null, 2)
            ).not.toBeNull();

            const opponent = holder === A ? B : A;

            console.log(
                `\n[CP345 BALL-IN-HAND GRANTED] holder=` +
                `${holder.label} opponent=${opponent.label}`);

            // ==========================================
            // PRE-DISCONNECT STATE
            // ==========================================
            await waitForTurn(holder);

            const preHolder = await authorityProbe(holder.page);
            const preOpponent = await authorityProbe(opponent.page);

            console.log(
                `\n[CP345 BEFORE DISCONNECT]\n` +
                describeClient(`HOLDER   ${holder.label}`, preHolder) +
                `\n` +
                describeClient(`OPPONENT ${opponent.label}`,
                    preOpponent));

            expect(
                preHolder.ballInHandActive,
                `${holder.label} was granted ball-in-hand but the ` +
                `placement controller is not active`
            ).toBe(true);

            expect(
                preHolder.canPlayerShoot,
                `${holder.label} may shoot while a placement is ` +
                `still pending - canPlayerShoot must refuse while ` +
                `ballInHand.active (GameplayScene :2203)`
            ).toBe(false);

            expect(
                preOpponent.ballInHandActive,
                `${opponent.label} has the placement controller ` +
                `active - placement authority leaked to the ` +
                `non-holder`
            ).not.toBe(true);

            expect(
                preOpponent.canPlayerShoot,
                `${opponent.label} may shoot during ` +
                `${holder.label}'s placement`
            ).not.toBe(true);

            const baselineSequence = preHolder.serverShotSequence;

            expect(
                typeof baselineSequence,
                "no authoritative cursor before the disconnect"
            ).toBe("number");

            // ---- NEGATIVE PROOF #1, BEFORE THE RECONNECT ----
            await attemptIllegalPlacement(opponent, matchId);

            const afterIllegal1Holder =
                await authorityProbe(holder.page);
            const afterIllegal1Opp =
                await authorityProbe(opponent.page);

            expect(
                afterIllegal1Holder.ballInHandActive,
                `${opponent.label}'s illegal pool:cueBallPlaced ` +
                `cancelled ${holder.label}'s ball-in-hand - ` +
                `validatePlacement did not refuse it`
            ).toBe(true);

            expect(
                afterIllegal1Opp.ballInHandActive,
                `${opponent.label} acquired the placement ` +
                `controller by emitting pool:cueBallPlaced`
            ).not.toBe(true);

            expect(
                afterIllegal1Holder.serverShotSequence,
                "an illegal placement advanced the authoritative " +
                "cursor"
            ).toBe(baselineSequence);

            console.log(
                `[CP345 NEGATIVE PROOF 1] ${opponent.label} ` +
                `emitted pool:cueBallPlaced -> holder ballInHand ` +
                `still ${afterIllegal1Holder.ballInHandActive}, ` +
                `cursor still ` +
                `${afterIllegal1Holder.serverShotSequence}`);

            const matchBefore = await db.query(
                `SELECT status FROM matches WHERE id = $1`,
                [matchId]);

            expect(matchBefore.rows[0].status,
                "match not PLAYING before the disconnect")
                .toBe("PLAYING");

            // ==========================================
            // DISCONNECT THE BALL-IN-HAND PLAYER
            // ==========================================
            const oldSocketId = preHolder.socketId;

            await holder.page.reload(
                { waitUntil: "domcontentloaded" });

            const oppDuring = await authorityProbe(opponent.page);

            expect(
                oppDuring.socketConnected,
                `${opponent.label} lost its socket when ` +
                `${holder.label} reloaded`
            ).toBe(true);

            const matchDuring = await db.query(
                `SELECT status FROM matches WHERE id = $1`,
                [matchId]);

            expect(
                matchDuring.rows[0].status,
                `match left PLAYING while ${holder.label} was away`
            ).toBe("PLAYING");

            console.log(
                `\n[CP345 DURING DISCONNECT] ${holder.label} ` +
                `reloaded, ${opponent.label} still connected, ` +
                `match=${matchDuring.rows[0].status}`);

            // ==========================================
            // REHYDRATION
            // ==========================================
            await enteredGameplay(holder.page, holder.state);

            const postHolder = await authorityProbe(holder.page);
            const postOpponent = await authorityProbe(opponent.page);

            console.log(
                `\n[CP345 AFTER RECONNECT]\n` +
                describeClient(`HOLDER   ${holder.label}`,
                    postHolder) + `\n` +
                describeClient(`OPPONENT ${opponent.label}`,
                    postOpponent) + `\n` +
                `  events=${JSON.stringify(postHolder.events)}\n` +
                `  sawPaidGameStarted=` +
                `${postHolder.sawPaidGameStarted} ` +
                `sawSyncState=${postHolder.sawSyncState}`);

            expect(
                postHolder.socketId,
                "the holder's socket id did not change - the " +
                "transport was never dropped"
            ).not.toBe(oldSocketId);

            expect(postHolder.matchId,
                "the holder rehydrated into a different match")
                .toBe(matchId);

            expect(
                seatOf.get(String(postHolder.localPlayerId)),
                "the holder's seat changed across the reconnect"
            ).toBe(seatOf.get(String(preHolder.localPlayerId)));

            expect(
                postHolder.serverShotSequence,
                `the authoritative cursor was not restored: ` +
                `${postHolder.serverShotSequence} vs ` +
                `${baselineSequence}`
            ).toBe(baselineSequence);

            // ---- THE POINT OF CP345 ----
            expect(
                postHolder.rulesBallInHand,
                `the server's ball-in-hand flag did not survive ` +
                `the reconnect for ${holder.label}`
            ).toBe(true);

            expect(
                postHolder.ballInHandActive,
                `${holder.label} reconnected but the PLACEMENT ` +
                `controller was not restored - ball-in-hand ` +
                `ownership was lost across rehydration`
            ).toBe(true);

            expect(
                postHolder.canPlayerShoot,
                `${holder.label} may shoot after reconnecting ` +
                `while the placement is still owed`
            ).toBe(false);

            expect(
                String(postHolder.currentPlayerId),
                "the current player changed across the reconnect"
            ).toBe(String(preHolder.currentPlayerId));

            expect(
                postOpponent.ballInHandActive,
                `${opponent.label} acquired the placement ` +
                `controller while ${holder.label} was away`
            ).not.toBe(true);

            expect(
                postOpponent.canPlayerShoot,
                `${opponent.label} may shoot after ` +
                `${holder.label}'s reconnect`
            ).not.toBe(true);

            // ---- NEGATIVE PROOF #2, AFTER THE RECONNECT ----
            await attemptIllegalPlacement(opponent, matchId);

            const afterIllegal2Holder =
                await authorityProbe(holder.page);
            const afterIllegal2Opp =
                await authorityProbe(opponent.page);

            expect(
                afterIllegal2Holder.ballInHandActive,
                `after the reconnect, ${opponent.label}'s illegal ` +
                `placement cancelled ${holder.label}'s ball-in-hand`
            ).toBe(true);

            expect(
                afterIllegal2Opp.ballInHandActive,
                `after the reconnect, ${opponent.label} acquired ` +
                `the placement controller by emitting ` +
                `pool:cueBallPlaced`
            ).not.toBe(true);

            console.log(
                `[CP345 NEGATIVE PROOF 2] after reconnect, ` +
                `${opponent.label} still cannot place`);

            assertClean(clients, "after the reconnect");

            // ==========================================
            // REAL PLACEMENT THROUGH THE PRODUCTION PATH
            // ==========================================
            const placed = await placeCueBallIfNeeded(
                holder.page, holder.state, holder.label);

            expect(
                placed,
                `${holder.label} had ball-in-hand after the ` +
                `reconnect but no placement was performed`
            ).toBe(true);

            const afterPlaceHolder =
                await authorityProbe(holder.page);
            const afterPlaceOpp =
                await authorityProbe(opponent.page);

            expect(
                afterPlaceHolder.ballInHandActive,
                "the placement controller is still active after " +
                "an accepted placement"
            ).toBe(false);

            expect(
                afterPlaceHolder.rulesBallInHand,
                "the server's ball-in-hand flag survived an " +
                "accepted placement on the holder"
            ).toBe(false);

            expect(
                afterPlaceOpp.rulesBallInHand,
                "the opponent still sees ball-in-hand after an " +
                "accepted placement"
            ).toBe(false);

            expect(
                afterPlaceHolder.serverShotSequence,
                "a placement advanced the shot cursor - placement " +
                "is not a shot"
            ).toBe(baselineSequence);

            const matchAfterPlace = await db.query(
                `SELECT status FROM matches WHERE id = $1`,
                [matchId]);

            expect(matchAfterPlace.rows[0].status,
                "the placement changed the match status")
                .toBe("PLAYING");

            console.log(
                `\n[CP345 PLACEMENT ACCEPTED] ballInHand now ` +
                `${afterPlaceHolder.ballInHandActive}, cursor ` +
                `still ${afterPlaceHolder.serverShotSequence}, ` +
                `match=${matchAfterPlace.rows[0].status}`);

            // ==========================================
            // A REAL SHOT FROM THE RECONNECTED PLAYER
            // ==========================================
            await waitForTurn(holder);

            const preShotProbe = await authorityProbe(holder.page);

            expect(
                preShotProbe.canPlayerShoot,
                `${holder.label} is not authorised to shoot after ` +
                `completing its own placement\n` +
                report(holder.state)
            ).toBe(true);

            const startedBefore = preShotProbe.startedShots;

            await takeShotFrom(
                holder.page, holder.state, holder.label);

            await newServerResult(
                holder.page, holder.state, holder.label,
                previousShotId);

            await newServerResult(
                opponent.page, opponent.state, opponent.label,
                previousShotId);

            await shotSettled(
                holder.page, holder.state, holder.label);

            const finalHolder = await authorityProbe(holder.page);
            const finalOpp = await authorityProbe(opponent.page);

            const finalA = await gameplaySnapshot(pageA);
            const finalB = await gameplaySnapshot(pageB);

            expect(
                finalHolder.serverShotSequence,
                `the cursor did not advance by exactly one: ` +
                `${baselineSequence} -> ` +
                `${finalHolder.serverShotSequence}`
            ).toBe(baselineSequence + 1);

            expect(
                finalOpp.serverShotSequence,
                `the clients disagree on the cursor after the ` +
                `post-reconnect shot: holder=` +
                `${finalHolder.serverShotSequence} opponent=` +
                `${finalOpp.serverShotSequence}`
            ).toBe(finalHolder.serverShotSequence);

            expect(
                finalHolder.startedShots,
                `${holder.label} started ` +
                `${finalHolder.startedShots - startedBefore} shots ` +
                `for one stroke - the replay guard did not hold`
            ).toBe(startedBefore + 1);

            expect(
                String(finalA.currentPlayerId),
                `the clients disagree on the current player after ` +
                `the post-reconnect shot`
            ).toBe(String(finalB.currentPlayerId));

            const matchFinal = await db.query(
                `SELECT status FROM matches WHERE id = $1`,
                [matchId]);

            expect(matchFinal.rows[0].status,
                "the match did not remain PLAYING")
                .toBe("PLAYING");

            console.log(
                `\n[CP345 FINAL]\n` +
                `  baselineSequence=${baselineSequence}\n` +
                `  postShotSequence=` +
                `${finalHolder.serverShotSequence}\n` +
                `  oldSocket=${oldSocketId}\n` +
                `  newSocket=${postHolder.socketId}\n` +
                `  match=${matchFinal.rows[0].status}\n` +
                `  ballInHandReconnect=PASS`);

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
