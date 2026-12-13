import { test, expect } from "@playwright/test";

import { CP350_PAIR } from "./support/testEnvironment.js";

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
// CP350 - TERMINAL LIFECYCLE MATRIX
// ============================================================
//
// One real paid match walked end to end:
//
//   LOCKED escrows -> PLAYING -> B disconnects -> grace ->
//   natural expiry -> real settlement -> FINISHED -> exact money
//   -> terminal client state -> authority closed -> B reconnects
//   -> no rehydration -> no further money
//
// ---- PHASE 2: THE REAL pool:gameOver PROTOCOL ----
//
// server.js has FIVE pool:gameOver emitters, and they do NOT all
// belong to one path. Asserting a global "exactly one" would be
// false. Enumerated from source:
//
//   :815   settlePaidMatch, TOURNAMENT_ADVANCE branch
//          { settled:true, status:"TOURNAMENT_ADVANCE", pot 0 }
//   :841   settlePaidMatch, normal success           <-- THIS PATH
//          { settled:true, status:"SETTLED", totalPot,
//            winnerStake, loserStake, progression }
//   :907   settlePaidMatch, catch branch
//          { settled:false, settlementPending:true }
//   :1655  MatchAbandonmentService.onMatchSettled (durable sweep)
//   :1834  reportTerminalOutcome(socket, matchId), single socket,
//          reached only from the pool:syncState handler (:3270)
//
// And the NORMAL WIN path emits TWO:
//
//   :2925  bare { matchId, winnerId } - emitted FIRST, before the
//          database round trip, "so players see the result
//          immediately"
//   then   settlePaidMatch -> :841 settled payload
//
// So:
//
//   normal gameplay win        -> 2 events (bare, then settled)
//   disconnect-grace forfeit   -> 1 event  (settled only)
//
// The forfeit path never produces the bare announce, because
// PlayerDisconnectGrace._fire() (:411) calls settlePaidMatch
// directly with no preceding shot result. CP350 exercises the
// FORFEIT path, so exactly one is correct HERE and is asserted
// with that reason attached - not as a global rule.
//
// "exactly one SETTLED terminal event" and "exactly one
// pool:gameOver overall" happen to coincide on this path. They are
// asserted separately anyway, so a future change that adds a
// pre-announce to the forfeit path fails the second assertion
// while the first still documents the real invariant.
//
// ---- WHAT IS DELIBERATELY NOT ASSERTED ----
//
// rules.gameOver. CP349 established it stays false on this
// presentation path: the forfeit never runs GameRules, so the
// client's rules object is untouched. The terminal truth lives in
// lastGameOver / matchResult and in the database. Asserting
// rules.gameOver would encode a contract the source does not make.
//
// ---- HELPERS ----
//
// e2e/support/testEnvironment.js exports ACCOUNT FIXTURES ONLY -
// no seedPair, openAuthenticatedPair, waitForPaidMatch, readMatch,
// readWallets, readTransactions, readEscrows, disconnectContext or
// reconnectContext exist. This spec therefore uses the same proven
// pattern as CP349 and CP346-C: gameplayHelpers for sign-in and
// gameplay, and direct scratchPool queries for authoritative state.

const TEST_NAME = "CP350 terminal lifecycle matrix";

const EXPECTED_GRACE_MS = 3_000;
const TERMINAL_TIMEOUT_MS = 30_000;
const QUIET_WINDOW_MS = 5_000;

/** Socket observation, installed before the transition. */
async function installEventRecorder(context, key) {

    await context.addInitScript((k) => {

        window[k] = [];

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

                if (name !== "pool:gameOver" &&
                    name !== "pool:matchVoided" &&
                    name !== "pool:syncState" &&
                    name !== "pool:shotResult" &&
                    name !== "paidGame:started") {

                    return;

                }

                const p = payload || {};

                window[k].push({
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

    }, key);

}

/** Client state + visible UI. Read-only. */
function clientState(page, key) {

    return page.evaluate((k) => {

        const scene = window.poolGame || null;
        const adapter = scene ? scene.net : null;

        const vis = (sel) => {

            const el = document.querySelector(sel);

            if (!el) {
                return null;
            }

            const cs = getComputedStyle(el);

            return {
                display: cs.display,
                rects: el.getClientRects().length,
                classes: el.className
            };

        };

        return {
            adapterMatchId: adapter ? adapter.matchId : null,
            adapterGameState: adapter ? adapter.gameState : null,
            shotInProgress: adapter ? adapter.shotInProgress : null,

            lastGameOver: scene && scene.lastGameOver
                ? {
                    matchId: scene.lastGameOver.matchId ?? null,
                    winnerId: scene.lastGameOver.winnerId ?? null,
                    settled: scene.lastGameOver.settled ?? null,
                    status: scene.lastGameOver.status ?? null
                }
                : null,

            matchResult: scene && scene.matchResult
                ? {
                    keys: Object.keys(scene.matchResult).sort(),
                    matchId: scene.matchResult.matchId ?? null,
                    winnerId: scene.matchResult.winnerId ?? null,
                    settled: scene.matchResult.settled ?? null
                }
                : null,

            // Recorded, NOT asserted - see the header note.
            rulesGameOver: scene && scene.rules
                ? Boolean(scene.rules.gameOver) : null,

            // ---- authority, via the real callable gates ----
            canPlayerShoot: scene && scene.canPlayerShoot
                ? scene.canPlayerShoot() : null,
            isAuthoritative: adapter && adapter.isAuthoritative
                ? adapter.isAuthoritative() : null,
            canShoot: adapter && adapter.canShoot
                ? adapter.canShoot() : null,

            resultView: vis(".p3d-result"),
            hud: vis(".p3d-hud"),

            events: window[k] || []
        };

    }, key);

}

test.describe("CP350 terminal lifecycle", () => {

    test(TEST_NAME, async ({ browser }) => {

        test.slow();

        expect(
            Number(process.env.POOL_DISCONNECT_GRACE_MS),
            `POOL_DISCONNECT_GRACE_MS=` +
            `${process.env.POOL_DISCONNECT_GRACE_MS}; CP350 needs ` +
            `the CP346-A QA seam at ${EXPECTED_GRACE_MS}ms`
        ).toBe(EXPECTED_GRACE_MS);

        expect(
            process.env.NODE_ENV,
            "CP350 drives a real settlement and must never run " +
            "against production"
        ).not.toBe("production");

        const scratchName = process.env.E2E_SCRATCH_DB;

        expect(scratchName,
            "globalSetup did not publish E2E_SCRATCH_DB")
            .toBeTruthy();

        const db = scratchPool(scratchName);

        let contextA = null;
        let contextB = null;
        let contextBReturn = null;

        try {

            contextA = await browser.newContext({ baseURL: BASE_URL });
            contextB = await browser.newContext({ baseURL: BASE_URL });

            await installEventRecorder(contextA, "__cp350a");

            const pageA = await contextA.newPage();
            const pageB = await contextB.newPage();

            const stateA = watch(pageA, "A");
            const stateB = watch(pageB, "B");

            await Promise.all([
                signIn(pageA, CP350_PAIR.a, stateA),
                signIn(pageB, CP350_PAIR.b, stateB)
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

            const opening = await gameplaySnapshot(pageA);
            const matchId = opening.adapterMatchId;

            expect(matchId, "no adapter matchId").toBeTruthy();

            const idA = opening.localPlayerId;
            const idB = (await gameplaySnapshot(pageB)).localPlayerId;

            expect(idA).toBeTruthy();
            expect(idB).toBeTruthy();
            expect(idA).not.toBe(idB);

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

                console.log(`[CP350 MONEY ${label}] ` +
                    JSON.stringify(snap, null, 2));

                return snap;

            };

            // ==========================================
            // A. BEFORE TERMINAL
            // ==========================================
            const openMatch = await db.query(
                `SELECT status, winner_id, entry_fee
                 FROM matches WHERE id = $1`, [matchId]);

            expect(openMatch.rows[0].status,
                "match is not PLAYING").toBe("PLAYING");

            expect(openMatch.rows[0].winner_id,
                "a winner exists before the match ended").toBeNull();

            const entryFee = String(openMatch.rows[0].entry_fee);
            const pot = String(BigInt(entryFee) * 2n);

            const before = await money("BEFORE");

            const entriesBefore = before.txns.filter(
                (t) => t.type === "MATCH_ENTRY");

            expect(entriesBefore.length,
                `expected exactly two MATCH_ENTRY rows, got ` +
                `${entriesBefore.length}`).toBe(2);

            expect(before.escrows.length,
                `expected exactly two escrows, got ` +
                `${before.escrows.length}`).toBe(2);

            for (const e of before.escrows) {

                expect(e.status,
                    `escrow ${e.id} is '${e.status}', expected LOCKED`)
                    .toBe("LOCKED");

            }

            // Each player's stake is locked, not spent.
            for (const w of before.wallets) {

                expect(w.locked,
                    `wallet ${w.user} locked=${w.locked}, expected ` +
                    `the ${entryFee} stake`).toBe(entryFee);

            }

            console.log(
                `\n[CP350 A: BEFORE] matchId=${matchId} ` +
                `A=${idA} B=${idB} entry_fee=${entryFee} pot=${pot} ` +
                `escrows=2 LOCKED MATCH_ENTRY=2`);

            // ==========================================
            // B. DURING GRACE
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

            expect(during.rows[0].status,
                "the match left PLAYING before the grace expired")
                .toBe("PLAYING");

            expect(during.rows[0].winner_id,
                "a winner was assigned during the grace window")
                .toBeNull();

            expect(JSON.stringify(duringMoney.wallets),
                "a wallet moved during the grace window")
                .toBe(JSON.stringify(before.wallets));

            for (const e of duringMoney.escrows) {

                expect(e.status,
                    `escrow ${e.id} left LOCKED during the grace`)
                    .toBe("LOCKED");

            }

            for (const t of ["MATCH_WIN", "MATCH_LOSS",
                "MATCH_REFUND"]) {

                expect(
                    duringMoney.txns.filter((x) => x.type === t),
                    `a ${t} row was written during the grace window`
                ).toEqual([]);

            }

            console.log(
                `[CP350 B: DURING GRACE] t=+` +
                `${Date.now() - disconnectedAt}ms status=PLAYING ` +
                `escrows LOCKED no settlement rows`);

            // ==========================================
            // C. AFTER NATURAL GRACE EXPIRY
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
                "the winner is not the remaining connected player")
                .toBe(String(idA));

            expect(terminal.finished_at,
                "finished_at was not stamped").not.toBeNull();

            expect(terminalAt,
                `terminalised after ${terminalAt}ms, sooner than ` +
                `the ${EXPECTED_GRACE_MS}ms grace`)
                .toBeGreaterThanOrEqual(EXPECTED_GRACE_MS);

            const settled = await money("AFTER_TERMINAL");

            const newTxns = settled.txns.filter(
                (t) => !before.txns.some((b) => b.id === t.id));

            const wins = newTxns.filter((t) => t.type === "MATCH_WIN");
            const losses = newTxns.filter(
                (t) => t.type === "MATCH_LOSS");
            const other = newTxns.filter(
                (t) => t.type !== "MATCH_WIN" &&
                    t.type !== "MATCH_LOSS");

            expect(other,
                `unexpected settlement transaction type(s): ` +
                `${JSON.stringify(other)}`).toEqual([]);

            expect(wins.length,
                `expected exactly one MATCH_WIN, got ${wins.length}`)
                .toBe(1);

            expect(losses.length,
                `expected exactly one MATCH_LOSS, got ` +
                `${losses.length}`).toBe(1);

            expect(wins[0].user,
                "the MATCH_WIN is not for the winner")
                .toBe(String(idA));

            expect(wins[0].amount,
                `the MATCH_WIN amount ${wins[0].amount} is not the ` +
                `full pot ${pot}`).toBe(pot);

            expect(losses[0].user,
                "the MATCH_LOSS is not for the loser")
                .toBe(String(idB));

            expect(losses[0].amount,
                "MATCH_LOSS should be 0").toBe("0");

            expect(settled.escrows.length,
                "the escrow count changed").toBe(2);

            for (const e of settled.escrows) {

                expect(e.status,
                    `escrow ${e.id} is '${e.status}', expected SETTLED`)
                    .toBe("SETTLED");

            }

            console.log(
                `\n[CP350 C: TERMINAL] at t=+${terminalAt}ms ` +
                `FINISHED winner=${idA} MATCH_WIN=${pot} ` +
                `MATCH_LOSS=0 escrows SETTLED`);

            // ==========================================
            // D. TERMINAL EVENT CONTRACT
            // ==========================================
            let post = null;

            await expect
                .poll(async () => {

                    post = await clientState(pageA, "__cp350a");

                    return post.events.some(
                        (e) => e.name === "pool:gameOver" &&
                            e.settled === true);

                }, {
                    message:
                        `A never received a settled pool:gameOver. ` +
                        `server.js:841 emits it to room ` +
                        `match:${matchId}.\nevents: ` +
                        `${JSON.stringify(
                            post ? post.events : null)}\n` +
                        report(stateA),
                    timeout: 20_000
                })
                .toBe(true);

            const gameOvers = post.events.filter(
                (e) => e.name === "pool:gameOver");

            // CP350-C: SETTLED-SHAPED means BOTH fields, not just
            // `settled`. server.js:815 also sends settled:true but
            // with status "TOURNAMENT_ADVANCE" and a zero pot, so a
            // filter on `settled` alone would accept the tournament
            // event as a money settlement. Verified against source:
            //   :841  settled:true, status:"SETTLED"
            //   :815  settled:true, status:"TOURNAMENT_ADVANCE"
            const settledEvents = gameOvers.filter(
                (e) => e.settled === true && e.status === "SETTLED");

            const tournamentEvents = gameOvers.filter(
                (e) => e.status === "TOURNAMENT_ADVANCE");

            const pendingEvents = gameOvers.filter(
                (e) => e.settlementPending === true);

            console.log(
                `\n[CP350 D: EVENTS RECEIVED BY A]\n` +
                JSON.stringify(post.events, null, 2));

            // The invariant that holds on EVERY settled path.
            expect(settledEvents.length,
                `expected exactly one SETTLED terminal event, got ` +
                `${settledEvents.length}`).toBe(1);

            // And the count that is specific to THIS path: the
            // forfeit route calls settlePaidMatch directly, with no
            // preceding bare announce (that belongs to the
            // shot-driven win at server.js:2925).
            expect(
                gameOvers.length,
                `expected exactly one pool:gameOver on the ` +
                `DISCONNECT-FORFEIT path, got ${gameOvers.length}. ` +
                `The bare pre-announce at server.js:2925 belongs to ` +
                `the shot-driven win path, which this test does not ` +
                `exercise.`
            ).toBe(1);

            expect(pendingEvents.length,
                `a settlementPending event was emitted (` +
                `server.js:907 is the settlement-FAILURE branch)`)
                .toBe(0);

            // A 1v1 paid match must never take the bracket route.
            expect(tournamentEvents.length,
                `a TOURNAMENT_ADVANCE terminal event (server.js:815) ` +
                `was emitted for a plain 1v1 disconnect forfeit; ` +
                `that path reports a zero pot and would hide a ` +
                `missing settlement`).toBe(0);

            const fin = settledEvents[0];

            expect(String(fin.matchId),
                "the terminal event carried the wrong matchId")
                .toBe(String(matchId));

            expect(String(fin.winnerId),
                "the terminal event named the wrong winner")
                .toBe(String(idA));

            expect(fin.settled,
                "the terminal event is not settled").toBe(true);

            expect(fin.status,
                `expected status SETTLED, got ${fin.status}`)
                .toBe("SETTLED");

            expect(String(fin.totalPot),
                `totalPot ${fin.totalPot} != ${pot}`).toBe(pot);

            expect(String(fin.winnerStake),
                `winnerStake ${fin.winnerStake} != ${entryFee}`)
                .toBe(entryFee);

            expect(String(fin.loserStake),
                `loserStake ${fin.loserStake} != ${entryFee}`)
                .toBe(entryFee);

            // ==========================================
            // E. CLIENT TERMINAL STATE
            // ==========================================
            console.log(
                `\n[CP350 E: A CLIENT STATE]\n` +
                `  lastGameOver   = ` +
                `${JSON.stringify(post.lastGameOver)}\n` +
                `  matchResult    = ` +
                `${JSON.stringify(post.matchResult)}\n` +
                `  rules.gameOver = ${post.rulesGameOver} ` +
                `(RECORDED, not asserted - CP349 contract)\n` +
                `  resultView     = ` +
                `${JSON.stringify(post.resultView)}\n` +
                `  hud            = ${JSON.stringify(post.hud)}`);

            expect(post.lastGameOver,
                "A's scene did not store the terminal payload")
                .not.toBeNull();

            expect(String(post.lastGameOver.matchId),
                "lastGameOver is for a different match")
                .toBe(String(matchId));

            expect(String(post.lastGameOver.winnerId),
                "lastGameOver names the wrong winner")
                .toBe(String(idA));

            expect(post.lastGameOver.settled,
                "lastGameOver is not the settled payload").toBe(true);

            expect(post.resultView,
                "the .p3d-result element does not exist - " +
                "MatchResultView never rendered (main3d.js:401-405)")
                .not.toBeNull();

            expect(post.resultView.display,
                `.p3d-result is display:${post.resultView.display}`)
                .not.toBe("none");

            expect(post.resultView.rects,
                ".p3d-result occupies no box - the winner sees " +
                "nothing").toBeGreaterThan(0);

            // HUD inactive, per the CP313.3C mechanism:
            // .p3d-hud--inactive { display: none }.
            expect(
                post.hud === null ||
                post.hud.display === "none" ||
                /p3d-hud--inactive/.test(post.hud.classes),
                `the gameplay HUD is still active after terminal: ` +
                `${JSON.stringify(post.hud)}`
            ).toBe(true);

            // ==========================================
            // F. SHOT AUTHORITY
            // ==========================================
            //
            // Real callable gates. No shot is attempted: the
            // authority methods establish the contract, and firing
            // one could mutate a settled match.
            console.log(
                `\n[CP350 F: AUTHORITY]\n` +
                `  canPlayerShoot  = ${post.canPlayerShoot}\n` +
                `  isAuthoritative = ${post.isAuthoritative}\n` +
                `  canShoot        = ${post.canShoot}\n` +
                `  adapter.matchId = ${post.adapterMatchId}`);

            expect(post.canPlayerShoot,
                "GameplayScene.canPlayerShoot() is still true after " +
                "FINISHED").toBe(false);

            expect(post.isAuthoritative,
                "the adapter is still authoritative after FINISHED")
                .toBe(false);

            expect(post.canShoot,
                "the adapter still reports canShoot after FINISHED")
                .toBe(false);

            // ==========================================
            // G. QUIET PERIOD / IDEMPOTENCY
            // ==========================================
            await pageA.waitForTimeout(QUIET_WINDOW_MS);

            const quiet = await money("AFTER_QUIET");

            const quietRow = await db.query(
                `SELECT status, winner_id, finished_at
                 FROM matches WHERE id = $1`, [matchId]);

            expect(quietRow.rows[0].status,
                "the terminal status changed").toBe("FINISHED");

            expect(String(quietRow.rows[0].winner_id),
                "the winner changed").toBe(String(idA));

            expect(JSON.stringify(quiet.wallets),
                "a wallet moved after settlement")
                .toBe(JSON.stringify(settled.wallets));

            expect(quiet.txns.filter((t) => t.type === "MATCH_WIN")
                .length, "MATCH_WIN count changed").toBe(1);

            expect(quiet.txns.filter((t) => t.type === "MATCH_LOSS")
                .length, "MATCH_LOSS count changed").toBe(1);

            expect(JSON.stringify(quiet.escrows),
                "an escrow changed after settlement")
                .toBe(JSON.stringify(settled.escrows));

            // ==========================================
            // H. POST-TERMINAL RECONNECT
            // ==========================================
            contextBReturn = await browser.newContext(
                { baseURL: BASE_URL });

            await installEventRecorder(contextBReturn, "__cp350b");

            const pageBReturn = await contextBReturn.newPage();
            const stateBReturn = watch(pageBReturn, "B-return");

            await signIn(pageBReturn, CP350_PAIR.b, stateBReturn);

            await pageBReturn.waitForTimeout(5_000);

            const back = await clientState(pageBReturn, "__cp350b");

            console.log(
                `\n[CP350 H: B AFTER TERMINAL]\n` +
                `  events          = ` +
                `${JSON.stringify(back.events)}\n` +
                `  adapter.matchId = ${back.adapterMatchId}`);

            const rehydrated = back.events.filter(
                (e) => e.name === "paidGame:started" &&
                    (e.matchId === null ||
                        String(e.matchId) === String(matchId)));

            expect(rehydrated,
                `the server offered a recovery into the FINISHED ` +
                `match: ${JSON.stringify(rehydrated)}. ` +
                `rehydratePlayingMatch filters WHERE ` +
                `m.status = 'PLAYING' (server.js:1996).`)
                .toEqual([]);

            const syncedOld = back.events.filter(
                (e) => e.name === "pool:syncState" &&
                    String(e.matchId) === String(matchId));

            expect(syncedOld,
                `B received pool:syncState for the FINISHED match: ` +
                `${JSON.stringify(syncedOld)}`).toEqual([]);

            expect(back.adapterMatchId,
                `B's adapter bound to ${back.adapterMatchId} after ` +
                `returning to a FINISHED match`).toBeNull();

            const finalMoney = await money("AFTER_RECONNECT");

            expect(JSON.stringify(finalMoney.wallets),
                "a wallet moved after B returned")
                .toBe(JSON.stringify(settled.wallets));

            expect(JSON.stringify(finalMoney.txns),
                "the ledger changed after B returned")
                .toBe(JSON.stringify(settled.txns));

            expect(JSON.stringify(finalMoney.escrows),
                "an escrow changed after B returned")
                .toBe(JSON.stringify(settled.escrows));

            const finalRow = await db.query(
                `SELECT status, winner_id FROM matches WHERE id = $1`,
                [matchId]);

            expect(finalRow.rows[0].status,
                "the FINISHED match was resurrected").toBe("FINISHED");

            expect(String(finalRow.rows[0].winner_id),
                "the winner changed after B returned")
                .toBe(String(idA));

            const allMatches = await db.query(
                `SELECT DISTINCT m.id FROM matches m
                 JOIN match_players mp ON mp.match_id = m.id
                 WHERE mp.user_id = ANY($1::uuid[])`,
                [[idA, idB]]);

            expect(allMatches.rows.length,
                `a second match exists: ` +
                `${JSON.stringify(allMatches.rows)}`).toBe(1);

            for (const c of [
                { state: stateA, label: "A" },
                { state: stateBReturn, label: "B-return" }
            ]) {

                expect(c.state.crashed,
                    `${c.label} crashed`).toBe(false);

                expect(c.state.pageErrors,
                    `${c.label} page errors: ` +
                    c.state.pageErrors.join("; ")).toEqual([]);

            }

            console.log(
                `\n[CP350 FINAL]\n` +
                `  terminalAt      = +${terminalAt}ms\n` +
                `  pool:gameOver   = ${gameOvers.length} ` +
                `(settled=${settledEvents.length}, ` +
                `pending=${pendingEvents.length})\n` +
                `  pot=${pot} MATCH_WIN=1 MATCH_LOSS=1 ` +
                `escrows=SETTLED\n` +
                `  authority closed, no rehydration, no new match\n` +
                `  terminalLifecycleMatrix=PASS`);

        } finally {

            await db.end().catch(() => {});

            for (const c of [contextA, contextB, contextBReturn]) {

                if (c) {
                    await c.close().catch(() => {});
                }

            }

        }

    });

});
