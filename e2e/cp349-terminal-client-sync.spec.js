import { test, expect } from "@playwright/test";

import { CP349_PAIR } from "./support/testEnvironment.js";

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
    enteredGameplay
} from "./support/gameplayHelpers.js";

// ============================================================
// CP349 - TERMINAL-STATE CLIENT SYNCHRONISATION
// ============================================================
//
// CP346-B proved the DATABASE side of an abandonment forfeit.
// CP346-C proved a player returning AFTER terminal gets no
// recovery. Neither looked at the player who stayed CONNECTED
// through the transition. That is this spec.
//
// ---- PHASE 1 AUDIT: THE TERMINAL PATH, AS SOURCE DEFINES IT ----
//
//   disconnect   contextB.close() -> socket disconnect
//                -> PlayerDisconnectGrace arms a timer
//   grace        PLAYING_DISCONNECT_GRACE_MS, overridden to 3000
//                by the CP346-A QA seam
//   expiry       PlayerDisconnectGrace._fire() :295, ending at
//                :411 with `await this.settleMatch(...)`
//   settlement   server.js:730 settlePaidMatch(matchId, winnerId)
//
//   server event, on success (server.js:835):
//
//     io.to(`match:${matchId}`).emit("pool:gameOver", {
//         matchId, winnerId,
//         settled: true, status: "SETTLED",
//         totalPot, winnerStake, loserStake, progression
//     })
//
//   and on settlement FAILURE (server.js:900):
//     { matchId, winnerId, settled: false, settlementPending: true }
//   and when it was already settled: NOTHING is emitted.
//
// Note it is emitted to the MATCH ROOM, so the connected winner
// receives it only while still joined to `match:${matchId}`.
//
//   client handlers - there are TWO, and they are independent:
//
//     PoolNetworkAdapter:227  on(EVENTS.GAME_OVER, "onGameOver")
//       -> clears shotInProgress, stops the turn clock, and the
//          scene's _onGameOver (:1722) stores `lastGameOver`
//
//     main3d.js:322           network.socket.on("pool:gameOver")
//       -> gate: payload.settled === true || acceptsResult(payload)
//       -> matchResultView.show(payload)
//       -> viewState.show(VIEW.RESULT)      (main3d.js:405)
//
//   visible UI  the RESULT element registered at main3d.js:1512,
//               created with class "p3d-over p3d-over--show
//               p3d-result" (MatchResultView.js:315). ViewState
//               hides by style.display = "none".
//
// ---- THE FOUR LAYERS, KEPT APART ----
//
//   A server/database truth   matches.status / winner_id
//   B socket event            pool:gameOver, recorded on the wire
//   C client state            lastGameOver / matchResult / rules
//   D visible UI              .p3d-result display
//
// They are reported separately because a defect in any one of
// them looks identical from the others. Only A and the money
// invariants are asserted as regressions from CP346-B; B, C and D
// are asserted against the source contract above, and anything
// the source does NOT establish is recorded rather than demanded.

const TEST_NAME = "CP349 terminal-state client synchronisation";

const EXPECTED_GRACE_MS = 3_000;
const TERMINAL_TIMEOUT_MS = 30_000;

/** How long to watch for a SECOND terminal action. */
const QUIET_WINDOW_MS = 12_000;

/**
 * Records the winner's socket traffic across the transition.
 * Installed before the disconnect. Observation only.
 */
async function installEventRecorder(context) {

    await context.addInitScript(() => {

        window.__cp349 = [];

        const t0 = Date.now();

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

            if (typeof socket.onAny !== "function") {
                return;
            }

            socket.onAny((name, payload) => {

                // Terminal-relevant names only, all taken from
                // source rather than guessed.
                const interesting =
                    name === "pool:gameOver" ||
                    name === "pool:matchVoided" ||
                    name === "pool:shotResult" ||
                    name === "pool:syncState" ||
                    name === "paidGame:started";

                if (!interesting) {
                    return;
                }

                const p = payload || {};

                window.__cp349.push({
                    name,
                    atMs: Date.now() - t0,
                    keys: Object.keys(p).sort(),
                    matchId: p.matchId ?? null,
                    winnerId: p.winnerId ?? null,
                    settled: p.settled ?? null,
                    settlementPending: p.settlementPending ?? null,
                    status: p.status ?? null,
                    totalPot: p.totalPot ?? null,
                    winnerStake: p.winnerStake ?? null,
                    loserStake: p.loserStake ?? null
                });

            });

        };

        attach();

    });

}

/** A's client state and visible UI. Read-only. */
function clientState(page) {

    return page.evaluate(() => {

        const scene = window.poolGame || null;
        const adapter = scene ? scene.net : null;

        const result = document.querySelector(".p3d-result");
        const match = document.querySelector(".p3d-hud");

        const vis = (el) => {

            if (!el) {
                return null;
            }

            const cs = getComputedStyle(el);

            return {
                display: cs.display,
                inlineDisplay: el.style.display || null,
                rects: el.getClientRects().length,
                classes: el.className
            };

        };

        return {
            // ---- C: client state ----
            adapterMatchId: adapter ? adapter.matchId : null,
            adapterGameState: adapter ? adapter.gameState : null,
            shotInProgress: adapter ? adapter.shotInProgress : null,
            pendingShot: adapter ? adapter.pendingShot : null,
            serverShotSequence: adapter
                ? adapter.serverShotSequence : null,

            lastGameOver: scene && scene.lastGameOver
                ? {
                    keys: Object.keys(scene.lastGameOver).sort(),
                    matchId: scene.lastGameOver.matchId ?? null,
                    winnerId: scene.lastGameOver.winnerId ?? null,
                    settled: scene.lastGameOver.settled ?? null,
                    status: scene.lastGameOver.status ?? null
                }
                : null,

            matchResult: scene && scene.matchResult
                ? Object.keys(scene.matchResult).sort() : null,

            rulesGameOver: scene && scene.rules
                ? Boolean(scene.rules.gameOver) : null,
            rulesWinner: scene && scene.rules
                ? (scene.rules.winner ?? null) : null,

            // ---- PHASE 9: the shot-authority gate ----
            //
            // GameplayScene.canPlayerShoot() :2201 - "The single
            // shooting gate... exactly one place where authority
            // is decided." Observed, never exercised: taking a
            // real shot here could create an authoritative
            // mutation, which this checkpoint must not do.
            canPlayerShoot: scene && scene.canPlayerShoot
                ? scene.canPlayerShoot() : null,
            netIsAuthoritative: adapter && adapter.isAuthoritative
                ? adapter.isAuthoritative() : null,
            netCanShoot: adapter && adapter.canShoot
                ? adapter.canShoot() : null,

            // ---- D: visible UI ----
            resultView: vis(result),
            hud: vis(match),

            events: window.__cp349 || []
        };

    });

}

test.describe("CP349 terminal client sync", () => {

    test(TEST_NAME, async ({ browser }) => {

        test.slow();

        expect(
            Number(process.env.POOL_DISCONNECT_GRACE_MS),
            `POOL_DISCONNECT_GRACE_MS=` +
            `${process.env.POOL_DISCONNECT_GRACE_MS}; CP349 needs ` +
            `the CP346-A QA seam at ${EXPECTED_GRACE_MS}ms`
        ).toBe(EXPECTED_GRACE_MS);

        expect(
            process.env.NODE_ENV,
            "CP349 drives a real settlement and must never run " +
            "against production"
        ).not.toBe("production");

        const scratchName = process.env.E2E_SCRATCH_DB;

        expect(scratchName,
            "globalSetup did not publish E2E_SCRATCH_DB")
            .toBeTruthy();

        const db = scratchPool(scratchName);

        let contextA = null;
        let contextB = null;

        try {

            contextA = await browser.newContext({ baseURL: BASE_URL });
            contextB = await browser.newContext({ baseURL: BASE_URL });

            // PHASE 6: on A, before anything happens.
            await installEventRecorder(contextA);

            const pageA = await contextA.newPage();
            const pageB = await contextB.newPage();

            const stateA = watch(pageA, "A");
            const stateB = watch(pageB, "B");

            await Promise.all([
                signIn(pageA, CP349_PAIR.a, stateA),
                signIn(pageB, CP349_PAIR.b, stateB)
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

            // ==========================================
            // PHASE 3: PRE-ABANDONMENT
            // ==========================================
            const opening = await gameplaySnapshot(pageA);
            const matchId = opening.adapterMatchId;

            expect(matchId, "no adapter matchId").toBeTruthy();

            const idA = opening.localPlayerId;
            const idB = (await gameplaySnapshot(pageB)).localPlayerId;

            expect(idA).toBeTruthy();
            expect(idB).toBeTruthy();
            expect(idA).not.toBe(idB);

            const seatRows = await db.query(
                `SELECT user_id, seat_number FROM match_players
                 WHERE match_id = $1 ORDER BY seat_number`,
                [matchId]);

            expect(seatRows.rows.length,
                "expected two seated players").toBe(2);

            const openMatch = await db.query(
                `SELECT status, winner_id, entry_fee
                 FROM matches WHERE id = $1`, [matchId]);

            expect(openMatch.rows[0].status,
                "match is not PLAYING").toBe("PLAYING");

            expect(openMatch.rows[0].winner_id,
                "a winner exists before anything happened")
                .toBeNull();

            const entryFee = String(openMatch.rows[0].entry_fee);

            const openEscrows = await db.query(
                `SELECT id, status FROM escrows WHERE match_id = $1
                 ORDER BY id`, [matchId]);

            for (const e of openEscrows.rows) {

                expect(e.status,
                    `escrow ${e.id} is '${e.status}', expected LOCKED`)
                    .toBe("LOCKED");

            }

            const money = async (label) => {

                const wallets = await db.query(
                    `SELECT user_id, available_balance, locked_balance
                     FROM wallets WHERE user_id = ANY($1::uuid[])
                     ORDER BY user_id`, [[idA, idB]]);

                const txns = await db.query(
                    `SELECT id, user_id, type, amount
                     FROM wallet_transactions WHERE reference_id = $1
                     ORDER BY id`, [matchId]);

                const escrows = await db.query(
                    `SELECT id, status FROM escrows WHERE match_id = $1
                     ORDER BY id`, [matchId]);

                const snap = {
                    wallets: wallets.rows.map((r) => ({
                        user: String(r.user_id),
                        available: String(r.available_balance),
                        locked: String(r.locked_balance)
                    })),
                    txns: txns.rows.map((r) => ({
                        id: String(r.id), user: String(r.user_id),
                        type: r.type, amount: String(r.amount)
                    })),
                    escrows: escrows.rows.map((r) => ({
                        id: String(r.id), status: r.status
                    }))
                };

                console.log(`[CP349 MONEY ${label}] ` +
                    JSON.stringify(snap, null, 2));

                return snap;

            };

            const before = await money("BEFORE");

            const entries = before.txns.filter(
                (t) => t.type === "MATCH_ENTRY");

            expect(entries.length,
                `expected exactly two MATCH_ENTRY rows, got ` +
                `${entries.length}`).toBe(2);

            // No terminal UI yet.
            const preState = await clientState(pageA);

            expect(
                preState.resultView === null ||
                preState.resultView.display === "none",
                `A already shows a terminal result before the ` +
                `match ended: ${JSON.stringify(preState.resultView)}`
            ).toBe(true);

            console.log(
                `\n[CP349 PRE] matchId=${matchId} A=${idA} B=${idB} ` +
                `entry_fee=${entryFee} escrows=` +
                `${openEscrows.rows.length} LOCKED MATCH_ENTRY=2 ` +
                `resultViewVisible=false`);

            // ==========================================
            // PHASE 4: REAL DISCONNECT
            // ==========================================
            const disconnectedAt = Date.now();

            await contextB.close();
            contextB = null;

            await pageA.waitForTimeout(
                Math.floor(EXPECTED_GRACE_MS / 2));

            const during = await db.query(
                `SELECT status, winner_id FROM matches WHERE id = $1`,
                [matchId]);

            const duringMoney = await money("DURING_GRACE");
            const duringState = await clientState(pageA);

            expect(during.rows[0].status,
                "the match left PLAYING before the grace expired")
                .toBe("PLAYING");

            expect(during.rows[0].winner_id,
                "a winner was assigned during the grace window")
                .toBeNull();

            expect(
                JSON.stringify(duringMoney.txns),
                "the ledger moved during the grace window"
            ).toBe(JSON.stringify(before.txns));

            for (const e of duringMoney.escrows) {

                expect(e.status,
                    `escrow ${e.id} left LOCKED during the grace`)
                    .toBe("LOCKED");

            }

            expect(
                duringState.adapterMatchId,
                "A lost its match during the grace window"
            ).toBe(matchId);

            console.log(
                `[CP349 DURING GRACE] t=+` +
                `${Date.now() - disconnectedAt}ms status=` +
                `${during.rows[0].status} A.matchId=` +
                `${duringState.adapterMatchId} ` +
                `A.resultViewVisible=` +
                `${duringState.resultView
                    ? duringState.resultView.display !== "none"
                    : false}`);

            // ==========================================
            // PHASE 5: NATURAL TERMINAL TRANSITION
            // ==========================================
            let terminal = null;

            await expect
                .poll(async () => {

                    const r = await db.query(
                        `SELECT status, winner_id, finished_at
                         FROM matches WHERE id = $1`, [matchId]);

                    terminal = r.rows[0];

                    return terminal.status !== "PLAYING";

                }, {
                    message:
                        `the match never left PLAYING within ` +
                        `${TERMINAL_TIMEOUT_MS}ms. Last: ` +
                        `${JSON.stringify(terminal)}`,
                    timeout: TERMINAL_TIMEOUT_MS
                })
                .toBe(true);

            const terminalAt = Date.now() - disconnectedAt;

            expect(terminal.status,
                "terminal status is not FINISHED").toBe("FINISHED");

            expect(String(terminal.winner_id),
                "the winner is not A").toBe(String(idA));

            expect(terminal.finished_at,
                "finished_at was not stamped").not.toBeNull();

            expect(
                terminalAt,
                `terminalised after ${terminalAt}ms, sooner than ` +
                `the ${EXPECTED_GRACE_MS}ms grace`
            ).toBeGreaterThanOrEqual(EXPECTED_GRACE_MS);

            const settledMoney = await money("AFTER_TERMINAL");

            // ---- CP346-B REGRESSIONS ----
            const newTxns = settledMoney.txns.filter(
                (t) => !before.txns.some((b) => b.id === t.id));

            const wins = newTxns.filter((t) => t.type === "MATCH_WIN");
            const losses = newTxns.filter(
                (t) => t.type === "MATCH_LOSS");
            const unexpected = newTxns.filter(
                (t) => t.type !== "MATCH_WIN" &&
                    t.type !== "MATCH_LOSS");

            expect(unexpected,
                `unexpected settlement transaction type(s): ` +
                `${JSON.stringify(unexpected)}`).toEqual([]);

            expect(wins.length,
                `expected exactly one MATCH_WIN, got ${wins.length}`)
                .toBe(1);

            expect(losses.length,
                `expected exactly one MATCH_LOSS, got ` +
                `${losses.length}`).toBe(1);

            expect(wins[0].user,
                "the MATCH_WIN is not for A").toBe(String(idA));

            expect(losses[0].user,
                "the MATCH_LOSS is not for B").toBe(String(idB));

            expect(losses[0].amount,
                "MATCH_LOSS should be 0").toBe("0");

            expect(
                wins[0].amount,
                `the MATCH_WIN amount ${wins[0].amount} is not the ` +
                `two stakes (${entryFee} x 2)`
            ).toBe(String(BigInt(entryFee) * 2n));

            for (const e of settledMoney.escrows) {

                expect(e.status,
                    `escrow ${e.id} is '${e.status}', expected SETTLED`)
                    .toBe("SETTLED");

            }

            console.log(
                `\n[CP349 TERMINAL] at t=+${terminalAt}ms ` +
                `status=${terminal.status} winner=${terminal.winner_id}`);

            // ==========================================
            // PHASES 6+7: WHAT A RECEIVED, AND ITS STATE
            // ==========================================
            //
            // Give the emit time to land. The DB transaction
            // commits before the broadcast, so observing the row
            // first does not mean the socket event has arrived.
            let post = null;

            await expect
                .poll(async () => {

                    post = await clientState(pageA);

                    return post.events.some(
                        (e) => e.name === "pool:gameOver");

                }, {
                    message:
                        `A never received pool:gameOver after the ` +
                        `match reached FINISHED. server.js:835 ` +
                        `emits it to room match:${matchId}; A must ` +
                        `still be joined to that room.\n` +
                        `events: ${JSON.stringify(
                            post ? post.events : null)}\n` +
                        report(stateA),
                    timeout: 20_000
                })
                .toBe(true);

            const gameOvers = post.events.filter(
                (e) => e.name === "pool:gameOver");

            console.log(
                `\n[CP349 B: SOCKET EVENTS RECEIVED BY A]\n` +
                JSON.stringify(post.events, null, 2));

            console.log(
                `\n[CP349 C: A CLIENT STATE]\n` +
                `  adapterMatchId     = ${post.adapterMatchId}\n` +
                `  adapterGameState   = ${post.adapterGameState}\n` +
                `  shotInProgress     = ${post.shotInProgress}\n` +
                `  serverShotSequence = ${post.serverShotSequence}\n` +
                `  lastGameOver       = ` +
                `${JSON.stringify(post.lastGameOver)}\n` +
                `  matchResult keys   = ` +
                `${JSON.stringify(post.matchResult)}\n` +
                `  rules.gameOver     = ${post.rulesGameOver}\n` +
                `  rules.winner       = ${post.rulesWinner}\n` +
                `  canPlayerShoot     = ${post.canPlayerShoot}\n` +
                `  net.isAuthoritative= ${post.netIsAuthoritative}\n` +
                `  net.canShoot       = ${post.netCanShoot}`);

            console.log(
                `\n[CP349 D: VISIBLE UI]\n` +
                `  .p3d-result = ` +
                `${JSON.stringify(post.resultView)}\n` +
                `  .p3d-hud    = ${JSON.stringify(post.hud)}`);

            // ---- ASSERTED AGAINST THE SOURCE CONTRACT ----
            expect(
                gameOvers.length,
                `A received ${gameOvers.length} pool:gameOver ` +
                `events. The abandonment path calls settlePaidMatch ` +
                `once, which emits once (server.js:835).`
            ).toBe(1);

            const go = gameOvers[0];

            expect(String(go.matchId),
                "pool:gameOver carried the wrong matchId")
                .toBe(String(matchId));

            expect(String(go.winnerId),
                "pool:gameOver named the wrong winner")
                .toBe(String(idA));

            expect(
                go.settled,
                `pool:gameOver arrived with settled=${go.settled}. ` +
                `A settlement that reached FINISHED with both ` +
                `escrows SETTLED must report settled:true ` +
                `(server.js:836); settled:false means the ` +
                `settlementPending branch at :900 fired instead.`
            ).toBe(true);

            expect(go.status,
                `expected status SETTLED, got ${go.status}`)
                .toBe("SETTLED");

            expect(
                String(go.totalPot),
                `pool:gameOver totalPot ${go.totalPot} does not ` +
                `match the settled pot`
            ).toBe(String(BigInt(entryFee) * 2n));

            // C: the scene stored it.
            expect(
                post.lastGameOver,
                "A's scene did not store the terminal payload " +
                "(GameplayScene._onGameOver :1722)"
            ).not.toBeNull();

            expect(String(post.lastGameOver.winnerId),
                "A's stored terminal payload names the wrong winner")
                .toBe(String(idA));

            // D: the RESULT view is the documented presentation.
            expect(
                post.resultView,
                "the .p3d-result element does not exist, so " +
                "MatchResultView never rendered (main3d.js:401-405)"
            ).not.toBeNull();

            expect(
                post.resultView.display,
                `.p3d-result is display:${post.resultView.display}. ` +
                `main3d.js:405 calls viewState.show(VIEW.RESULT) ` +
                `once acceptsResult() admits the payload, and a ` +
                `settled payload is admitted.`
            ).not.toBe("none");

            expect(
                post.resultView.rects,
                ".p3d-result is in the DOM and not display:none " +
                "but occupies no box - the winner sees nothing"
            ).toBeGreaterThan(0);

            // ==========================================
            // PHASE 8: NO SECOND TERMINAL ACTION
            // ==========================================
            await pageA.waitForTimeout(QUIET_WINDOW_MS);

            const quietMoney = await money("AFTER_QUIET");
            const quietState = await clientState(pageA);

            const quietRow = await db.query(
                `SELECT status, winner_id, finished_at
                 FROM matches WHERE id = $1`, [matchId]);

            expect(quietRow.rows[0].status,
                "the terminal status changed after settling")
                .toBe("FINISHED");

            expect(String(quietRow.rows[0].winner_id),
                "the winner changed after settling")
                .toBe(String(idA));

            expect(String(quietRow.rows[0].finished_at),
                "finished_at was rewritten")
                .toBe(String(terminal.finished_at));

            expect(
                JSON.stringify(quietMoney.txns),
                "the ledger changed after the terminal state"
            ).toBe(JSON.stringify(settledMoney.txns));

            expect(
                JSON.stringify(quietMoney.wallets),
                "a wallet moved after the terminal state"
            ).toBe(JSON.stringify(settledMoney.wallets));

            expect(
                JSON.stringify(quietMoney.escrows),
                "an escrow changed after the terminal state"
            ).toBe(JSON.stringify(settledMoney.escrows));

            const quietGameOvers = quietState.events.filter(
                (e) => e.name === "pool:gameOver");

            expect(
                quietGameOvers.length,
                `A received ${quietGameOvers.length} pool:gameOver ` +
                `events after a further ${QUIET_WINDOW_MS}ms - a ` +
                `second terminal broadcast occurred`
            ).toBe(1);

            const allMatches = await db.query(
                `SELECT DISTINCT m.id FROM matches m
                 JOIN match_players mp ON mp.match_id = m.id
                 WHERE mp.user_id = ANY($1::uuid[])`,
                [[idA, idB]]);

            expect(
                allMatches.rows.length,
                `a second match exists for the CP349 accounts: ` +
                `${JSON.stringify(allMatches.rows)}`
            ).toBe(1);

            // ==========================================
            // PHASE 9: SHOT AUTHORITY AFTER TERMINAL
            // ==========================================
            //
            // OBSERVED, NOT EXERCISED. Taking a real shot could
            // produce an authoritative mutation against a settled
            // match, which this checkpoint must not risk. The gate
            // is GameplayScene.canPlayerShoot() :2201, which for a
            // network match returns
            //     net.isAuthoritative() && net.canShoot()
            console.log(
                `\n[CP349 PHASE 9: SHOT AUTHORITY AFTER FINISHED]\n` +
                `  canPlayerShoot      = ` +
                `${quietState.canPlayerShoot}\n` +
                `  net.isAuthoritative = ` +
                `${quietState.netIsAuthoritative}\n` +
                `  net.canShoot        = ` +
                `${quietState.netCanShoot}\n` +
                `  gate                = ` +
                `GameplayScene.canPlayerShoot() :2201\n` +
                `  NOTE: observed only. No shot was attempted.`);

            expect(
                quietState.canPlayerShoot,
                `A is still AUTHORISED to shoot after the match ` +
                `reached FINISHED (canPlayerShoot=` +
                `${quietState.canPlayerShoot}, isAuthoritative=` +
                `${quietState.netIsAuthoritative}, canShoot=` +
                `${quietState.netCanShoot}). FINISHED must not ` +
                `permit another authoritative paid-game shot.`
            ).not.toBe(true);

            for (const c of [{ state: stateA, label: "A" }]) {

                expect(c.state.crashed,
                    `${c.label} crashed`).toBe(false);

                expect(c.state.pageErrors,
                    `${c.label} page errors: ` +
                    c.state.pageErrors.join("; ")).toEqual([]);

            }

            console.log(
                `\n[CP349 FINAL]\n` +
                `  terminalAt        = +${terminalAt}ms\n` +
                `  pool:gameOver     = 1 (settled=true, SETTLED)\n` +
                `  A resultView      = visible\n` +
                `  canPlayerShoot    = ${quietState.canPlayerShoot}\n` +
                `  duplicate action  = none\n` +
                `  terminalClientSync=PASS`);

        } finally {

            await db.end().catch(() => {});

            for (const c of [contextA, contextB]) {

                if (c) {
                    await c.close().catch(() => {});
                }

            }

        }

    });

});
