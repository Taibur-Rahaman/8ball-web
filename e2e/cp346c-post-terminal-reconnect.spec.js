import { test, expect } from "@playwright/test";

import { CP346C_PAIR } from "./support/testEnvironment.js";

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
// CP346-C - POST-TERMINAL RECONNECT
// ============================================================
//
// ---- THE EXISTING CONTRACT, TRACED BEFORE ASSERTING ----
//
// rehydratePlayingMatch (server.js:1959) recovers a player into a
// live match. Its lookup is:
//
//     SELECT m.id
//     FROM matches m
//     JOIN match_players mp
//       ON mp.match_id = m.id AND mp.user_id = $1
//     WHERE m.status = 'PLAYING'
//       AND m.started_at < $2::timestamptz
//     ORDER BY m.started_at DESC NULLS LAST
//     LIMIT 1
//
// and the comment above it states the contract outright:
//
//     "status = 'PLAYING' is what makes this a recovery rather
//      than a match lookup: WAITING, FINISHED and CANCELLED all
//      return nothing."
//
// followed by `if (result.rows.length === 0) return null;` - so no
// paidGame:started is emitted for a terminal match.
//
// This is therefore NOT an undefined behaviour to be classified
// factually: the implementation has an explicit post-terminal
// contract, stated in source. CP346-C proves it holds in a real
// browser as well, which is what source alone cannot show.
//
// A second gate exists behind the first - paidGameSessions and
// poolGames must still hold the match - but it is never reached
// here, because the status filter already excludes FINISHED.
//
// ---- WHAT IS ASSERTED, AND WHAT IS MERELY RECORDED ----
//
// Asserted, because they are authoritative and source-backed:
//   FINISHED never becomes PLAYING
//   no paidGame:started for the terminal match
//   no new match for either account
//   no wallet, ledger or escrow movement
//
// Recorded factually, not asserted: which view B lands on. The
// brief is right that "must return to lobby" would be an invented
// UI contract. What the source guarantees is that no recovery is
// offered; where the client then sits is the client's own
// business and is logged rather than demanded.
//
// ---- REQUIRES THE QA SEAM ----
//
//   POOL_DISCONNECT_GRACE_MS=3000

const TEST_NAME = "CP346-C post-terminal reconnect observation";

const EXPECTED_GRACE_MS = 3_000;
const TERMINAL_TIMEOUT_MS = 30_000;

/** Records the events that would prove a recovery was offered. */
async function installEventRecorder(context) {

    await context.addInitScript(() => {

        window.__cp346c = [];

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

            window.__cp346c.push({
                name: "socket:bound", atMs: Date.now() - t0
            });

            if (typeof socket.onAny === "function") {

                socket.onAny((name, payload) => {

                    if (name === "paidGame:started" ||
                        name === "pool:syncState" ||
                        name === "paidMatch:ready" ||
                        name === "matchmaking:joined") {

                        window.__cp346c.push({
                            name,
                            atMs: Date.now() - t0,
                            matchId: payload && payload.matchId
                                ? payload.matchId : null
                        });

                    }

                });

            }

        };

        attach();

    });

}

test.describe("CP346-C post-terminal reconnect", () => {

    test(TEST_NAME, async ({ browser }) => {

        test.slow();

        const graceRaw = process.env.POOL_DISCONNECT_GRACE_MS;

        expect(
            Number(graceRaw),
            `POOL_DISCONNECT_GRACE_MS=${graceRaw}; CP346-C needs ` +
            `the CP346-A QA seam at ${EXPECTED_GRACE_MS}ms`
        ).toBe(EXPECTED_GRACE_MS);

        expect(
            process.env.NODE_ENV,
            "CP346-C drives a real settlement and must never run " +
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

            const pageA = await contextA.newPage();
            const pageB = await contextB.newPage();

            const stateA = watch(pageA, "A");
            const stateB = watch(pageB, "B");

            await Promise.all([
                signIn(pageA, CP346C_PAIR.a, stateA),
                signIn(pageB, CP346C_PAIR.b, stateB)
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
            // STEP 3: A CLEAN, LIVE, PAID MATCH
            // ==========================================
            const opening = await gameplaySnapshot(pageA);
            const matchId = opening.adapterMatchId;

            expect(matchId, "no adapter matchId").toBeTruthy();

            const idA = (await gameplaySnapshot(pageA)).localPlayerId;
            const idB = (await gameplaySnapshot(pageB)).localPlayerId;

            expect(idA).toBeTruthy();
            expect(idB).toBeTruthy();
            expect(idA).not.toBe(idB);

            const openRow = await db.query(
                `SELECT status, winner_id, entry_fee
                 FROM matches WHERE id = $1`, [matchId]);

            expect(openRow.rows[0].status,
                "match is not PLAYING at the start").toBe("PLAYING");

            const openEscrows = await db.query(
                `SELECT id, status FROM escrows
                 WHERE match_id = $1 ORDER BY id`, [matchId]);

            for (const e of openEscrows.rows) {

                expect(
                    e.status,
                    `escrow ${e.id} is '${e.status}', expected ` +
                    `LOCKED before settlement`
                ).toBe("LOCKED");

            }

            const openEntries = await db.query(
                `SELECT id, user_id FROM wallet_transactions
                 WHERE reference_id = $1 AND type = 'MATCH_ENTRY'
                 ORDER BY id`, [matchId]);

            expect(
                openEntries.rows.length,
                `expected exactly two MATCH_ENTRY rows, got ` +
                `${openEntries.rows.length}`
            ).toBe(2);

            /** Authoritative money snapshot. */
            const money = async (label) => {

                const wallets = await db.query(
                    `SELECT user_id, available_balance, locked_balance
                     FROM wallets WHERE user_id = ANY($1::uuid[])
                     ORDER BY user_id`, [[idA, idB]]);

                const txns = await db.query(
                    `SELECT id, user_id, type, amount
                     FROM wallet_transactions
                     WHERE reference_id = $1 ORDER BY id`,
                    [matchId]);

                const escrows = await db.query(
                    `SELECT id, status FROM escrows
                     WHERE match_id = $1 ORDER BY id`, [matchId]);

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

                console.log(
                    `[CP346C MONEY ${label}] ` +
                    JSON.stringify(snap, null, 2));

                return snap;

            };

            console.log(
                `\n[CP346C MATCH] matchId=${matchId} A=${idA} ` +
                `B=${idB} entry_fee=${openRow.rows[0].entry_fee} ` +
                `escrows=${openEscrows.rows.length} LOCKED ` +
                `MATCH_ENTRY=2`);

            // ==========================================
            // STEPS 4-6: REAL DISCONNECT -> NATURAL EXPIRY
            // ==========================================
            const disconnectedAt = Date.now();

            await contextB.close();
            contextB = null;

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

            expect(terminal.status,
                "terminal status is not FINISHED").toBe("FINISHED");

            expect(String(terminal.winner_id),
                "the winner is not A").toBe(String(idA));

            console.log(
                `\n[CP346C TERMINAL] at t=+` +
                `${Date.now() - disconnectedAt}ms status=` +
                `${terminal.status} winner=${terminal.winner_id} ` +
                `finished_at=${terminal.finished_at}`);

            // ==========================================
            // STEP 7: POST-SETTLEMENT BASELINE
            // ==========================================
            const settled = await money("AFTER_SETTLEMENT");

            const finishedAt = String(terminal.finished_at);

            // ==========================================
            // STEPS 8-11: B RETURNS, AFTER TERMINAL
            // ==========================================
            contextBReturn = await browser.newContext(
                { baseURL: BASE_URL });

            await installEventRecorder(contextBReturn);

            const pageBReturn = await contextBReturn.newPage();
            const stateBReturn = watch(pageBReturn, "B-return");

            const returnedAt = Date.now();

            // Signs in through the normal path. If the server DID
            // offer a recovery, signIn's own lobby assertion is
            // what would notice - the lobby would never appear.
            await signIn(
                pageBReturn, CP346C_PAIR.b, stateBReturn);

            // Give any recovery emit a generous window to arrive.
            await pageBReturn.waitForTimeout(5_000);

            const observed = await pageBReturn.evaluate(() => {

                const lobby = document.querySelector(".p3d-lobby");
                const overlay = document.querySelector(".p3d-overlay");
                const adapter = window.poolGame && window.poolGame.net
                    ? window.poolGame.net : null;

                return {
                    events: window.__cp346c || [],
                    lobbyPresent: Boolean(lobby),
                    lobbyDisplay: lobby
                        ? getComputedStyle(lobby).display : null,
                    overlayDisplay: overlay
                        ? getComputedStyle(overlay).display : null,
                    adapterMatchId: adapter
                        ? adapter.matchId : null,
                    adapterCurrentPlayer: adapter
                        ? adapter.currentPlayerId : null
                };

            });

            const recoveryEvents = observed.events.filter(
                (e) => e.name === "paidGame:started");

            const syncEvents = observed.events.filter(
                (e) => e.name === "pool:syncState");

            console.log(
                `\n[CP346C POST-TERMINAL RECONNECT] ` +
                `t=+${returnedAt - disconnectedAt}ms after the ` +
                `disconnect\n` +
                `  events            = ` +
                `${JSON.stringify(observed.events)}\n` +
                `  paidGame:started  = ${recoveryEvents.length}\n` +
                `  pool:syncState    = ${syncEvents.length}\n` +
                `  lobbyPresent      = ${observed.lobbyPresent}\n` +
                `  lobbyDisplay      = ${observed.lobbyDisplay}\n` +
                `  overlayDisplay    = ${observed.overlayDisplay}\n` +
                `  adapter.matchId   = ${observed.adapterMatchId}\n` +
                `  (view placement is RECORDED, not asserted - ` +
                `the source guarantees no recovery is offered, ` +
                `not where the client sits)`);

            // ---- THE SOURCE-BACKED ASSERTION ----
            //
            // server.js:1971 - "WAITING, FINISHED and CANCELLED
            // all return nothing" - so no recovery may be offered
            // for this match.
            const recoveredOld = recoveryEvents.filter(
                (e) => e.matchId === null ||
                    String(e.matchId) === String(matchId));

            expect(
                recoveredOld,
                `the server offered a recovery into the FINISHED ` +
                `match: ${JSON.stringify(recoveredOld)}. ` +
                `rehydratePlayingMatch filters WHERE ` +
                `m.status = 'PLAYING' (server.js:1996), so a ` +
                `FINISHED match must return no rows.`
            ).toEqual([]);

            expect(
                observed.adapterMatchId,
                `B's adapter bound to match ` +
                `${observed.adapterMatchId} after returning to a ` +
                `FINISHED match`
            ).not.toBe(matchId);

            // ==========================================
            // STEP 16: NOTHING MOVED
            // ==========================================
            const afterReturn = await money("AFTER_RETURN");

            const finalRow = await db.query(
                `SELECT status, winner_id, finished_at
                 FROM matches WHERE id = $1`, [matchId]);

            expect(
                finalRow.rows[0].status,
                `the FINISHED match was resurrected to ` +
                `'${finalRow.rows[0].status}'`
            ).toBe("FINISHED");

            expect(
                String(finalRow.rows[0].winner_id),
                "the winner changed after B returned"
            ).toBe(String(idA));

            expect(
                String(finalRow.rows[0].finished_at),
                "finished_at was rewritten after B returned"
            ).toBe(finishedAt);

            const wins = afterReturn.txns.filter(
                (t) => t.type === "MATCH_WIN");

            const losses = afterReturn.txns.filter(
                (t) => t.type === "MATCH_LOSS");

            const entries = afterReturn.txns.filter(
                (t) => t.type === "MATCH_ENTRY");

            expect(wins.length,
                `expected exactly one MATCH_WIN, got ` +
                `${wins.length}`).toBe(1);

            expect(losses.length,
                `expected exactly one MATCH_LOSS, got ` +
                `${losses.length}`).toBe(1);

            expect(entries.length,
                `expected exactly two MATCH_ENTRY rows, got ` +
                `${entries.length}`).toBe(2);

            expect(
                JSON.stringify(afterReturn.txns),
                "the ledger changed after B returned to a " +
                "FINISHED match"
            ).toBe(JSON.stringify(settled.txns));

            expect(
                afterReturn.escrows.length,
                "the escrow count changed after B returned"
            ).toBe(settled.escrows.length);

            for (const e of afterReturn.escrows) {

                expect(
                    e.status,
                    `escrow ${e.id} is '${e.status}' after B ` +
                    `returned; it must remain SETTLED`
                ).toBe("SETTLED");

            }

            expect(
                JSON.stringify(afterReturn.wallets),
                "a wallet balance moved after B returned to a " +
                "FINISHED match"
            ).toBe(JSON.stringify(settled.wallets));

            // ---- NO SECOND MATCH FOR EITHER ACCOUNT ----
            const allMatches = await db.query(
                `SELECT DISTINCT m.id, m.status
                 FROM matches m
                 JOIN match_players mp ON mp.match_id = m.id
                 WHERE mp.user_id = ANY($1::uuid[])`,
                [[idA, idB]]);

            console.log(
                `[CP346C MATCHES FOR THE PAIR] ` +
                `${JSON.stringify(allMatches.rows)}`);

            expect(
                allMatches.rows.length,
                `a second match exists for the CP346-C accounts: ` +
                `${JSON.stringify(allMatches.rows)}`
            ).toBe(1);

            expect(String(allMatches.rows[0].id),
                "the single match is not the original").toBe(
                String(matchId));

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
                `\n[CP346C FINAL]\n` +
                `  rehydration gate  = WHERE m.status = 'PLAYING'\n` +
                `  FINISHED excluded = yes (source + observed)\n` +
                `  paidGame:started  = ${recoveryEvents.length}\n` +
                `  new match created = no\n` +
                `  money moved       = no\n` +
                `  postTerminalReconnect=PASS`);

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
