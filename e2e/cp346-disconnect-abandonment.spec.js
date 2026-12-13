import { test, expect } from "@playwright/test";

import { CP346_PAIR } from "./support/testEnvironment.js";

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
// CP346-B - REAL DISCONNECT ABANDONMENT LIFECYCLE
// ============================================================
//
// ---- THE AUDIT THAT LETS THIS CHECKPOINT PROCEED ----
//
// The brief's STOP condition was: does the in-memory
// PlayerDisconnectGrace path reach terminal settlement on its own
// while the server stays up, or does it delegate to the durable
// sweep (which bootGraceMs would then gate for 150s)?
//
// It settles DIRECTLY. PlayerDisconnectGrace._fire() (:295) ends
// at :411 with
//
//     const outcome = await this.settleMatch(matchId, winnerId);
//
// and server.js:1418 wires settleMatch to
// settlePaidMatch(matchId, winnerId). bootGraceMs belongs to
// MatchAbandonmentService and gates only the durable sweep, which
// this path does not use. So no STOP: the lifecycle is reachable
// with the server alive.
//
// ---- WINNER DERIVATION IS SERVER-ONLY ----
//
// _fire() at :369-378: the loser is the user whose verified
// socket dropped, the winner is the other seat, taken from
// game.userIds. Its own comment: "Nothing here reads a payload, a
// body or a query string, and there is no parameter through which
// a winner could be supplied." The test therefore asserts the
// winner rather than supplying one.
//
// ---- WHAT TERMINAL MEANS, FROM THE SETTLEMENT SOURCE ----
//
//   matches.status      -> 'FINISHED', winner_id set, finished_at
//                          (MatchSettlementService :182-190)
//   escrows.status      -> 'SETTLED'            (:685-687)
//   wallet_transactions -> one INSERT, type MATCH_WIN,
//                          reference_id = matchId (:699-712)
//
// Those are the authoritative rows this spec counts. Balance alone
// is deliberately not trusted as proof.
//
// ---- THE DISCONNECT IS PERMANENT, BY CONSTRUCTION ----
//
// context.close() rather than a reload: there is no page left to
// reconnect, so the grace timer cannot be cancelled by accident.
// CP344 used reload precisely because it wanted the opposite.
//
// ---- REQUIRES THE QA SEAM ----
//
//   POOL_DISCONNECT_GRACE_MS=3000
//
// Without it the real 120s default applies and this spec will time
// out waiting for terminalisation. It asserts the override is
// present rather than silently waiting.

const TEST_NAME = "CP346 real disconnect abandonment lifecycle";

/** Must match what the runner exported. */
const EXPECTED_GRACE_MS = 3_000;

/** How long to wait for terminalisation after grace expiry. */
const TERMINAL_TIMEOUT_MS = 30_000;

test.describe("CP346 abandonment", () => {

    test(TEST_NAME, async ({ browser }) => {

        test.slow();

        // ---- THE SEAM MUST ACTUALLY BE SET ----
        const graceRaw = process.env.POOL_DISCONNECT_GRACE_MS;

        expect(
            graceRaw,
            "POOL_DISCONNECT_GRACE_MS is not set. CP346-B needs " +
            "the CP346-A QA seam - without it the real 120s " +
            "production grace applies and this spec would time " +
            "out. Run with POOL_DISCONNECT_GRACE_MS=3000."
        ).toBeTruthy();

        expect(
            Number(graceRaw),
            `POOL_DISCONNECT_GRACE_MS=${graceRaw} but this spec is ` +
            `written for ${EXPECTED_GRACE_MS}ms`
        ).toBe(EXPECTED_GRACE_MS);

        // ---- MONEY SAFETY: LOCAL QA ONLY ----
        expect(
            process.env.NODE_ENV,
            `NODE_ENV=${process.env.NODE_ENV} - CP346 drives a ` +
            "real settlement and must never run against production"
        ).not.toBe("production");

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

            const pageA = await contextA.newPage();
            const pageB = await contextB.newPage();

            const stateA = watch(pageA, "A");
            const stateB = watch(pageB, "B");

            await Promise.all([
                signIn(pageA, CP346_PAIR.a, stateA),
                signIn(pageB, CP346_PAIR.b, stateB)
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
            // AUTHORITATIVE PRE-DISCONNECT STATE
            // ==========================================
            const opening = await gameplaySnapshot(pageA);
            const matchId = opening.adapterMatchId;

            expect(matchId, "no adapter matchId").toBeTruthy();

            const seatRows = await db.query(
                `SELECT mp.user_id, mp.seat_number
                 FROM match_players mp
                 WHERE mp.match_id = $1
                 ORDER BY mp.seat_number`,
                [matchId]);

            expect(seatRows.rows.length,
                "expected two seated players").toBe(2);

            const seatOf = new Map(seatRows.rows.map(
                (r) => [String(r.user_id), Number(r.seat_number)]));

            const idA = (await gameplaySnapshot(pageA)).localPlayerId;
            const idB = (await gameplaySnapshot(pageB)).localPlayerId;

            expect(idA).toBeTruthy();
            expect(idB).toBeTruthy();
            expect(idA).not.toBe(idB);

            const matchRow = await db.query(
                `SELECT status, winner_id, entry_fee, finished_at
                 FROM matches WHERE id = $1`, [matchId]);

            expect(matchRow.rows[0].status,
                "match is not PLAYING at the start").toBe("PLAYING");

            expect(matchRow.rows[0].winner_id,
                "a winner is already set before anything happened")
                .toBeNull();

            const entryFee = String(matchRow.rows[0].entry_fee);

            /** Authoritative money snapshot for this match. */
            const money = async (label) => {

                const wallets = await db.query(
                    `SELECT user_id, available_balance, locked_balance
                     FROM wallets WHERE user_id = ANY($1::uuid[])
                     ORDER BY user_id`,
                    [[idA, idB]]);

                const txns = await db.query(
                    `SELECT id, user_id, type, amount
                     FROM wallet_transactions
                     WHERE reference_id = $1
                     ORDER BY id`, [matchId]);

                const escrows = await db.query(
                    `SELECT id, status FROM escrows
                     WHERE match_id = $1 ORDER BY id`, [matchId]);

                const snap = {
                    label,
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
                    `[CP346 MONEY ${label}] ` +
                    JSON.stringify(snap, null, 2));

                return snap;

            };

            const before = await money("BEFORE");

            console.log(
                `\n[CP346 PRE-DISCONNECT]\n` +
                `  matchId=${matchId}\n` +
                `  A=${idA} seat=${seatOf.get(String(idA))}\n` +
                `  B=${idB} seat=${seatOf.get(String(idB))}\n` +
                `  entry_fee=${entryFee}\n` +
                `  status=${matchRow.rows[0].status}\n` +
                `  winner_id=${matchRow.rows[0].winner_id}\n` +
                `  graceMs=${EXPECTED_GRACE_MS} (QA override)`);

            // ==========================================
            // THE DISCONNECT - PERMANENT
            // ==========================================
            const socketB = await pageB.evaluate(() => {
                const n = window.poolNetwork;
                return n && n.socket ? n.socket.id || null : null;
            });

            const disconnectedAt = Date.now();

            // Closing the context removes the page entirely: there
            // is nothing left that could reconnect and cancel the
            // grace timer.
            await contextB.close();
            contextB = null;

            console.log(
                `\n[CP346 DISCONNECT] B socket=${socketB} ` +
                `closed at t=0 (context destroyed, no reconnect ` +
                `possible)`);

            // ==========================================
            // DURING GRACE - NOTHING MAY HAPPEN YET
            // ==========================================
            await pageA.waitForTimeout(
                Math.floor(EXPECTED_GRACE_MS / 2));

            const during = await db.query(
                `SELECT status, winner_id FROM matches WHERE id = $1`,
                [matchId]);

            const duringMoney = await money("DURING_GRACE");

            console.log(
                `[CP346 DURING GRACE] t=+` +
                `${Date.now() - disconnectedAt}ms ` +
                `status=${during.rows[0].status} ` +
                `winner_id=${during.rows[0].winner_id}`);

            expect(
                during.rows[0].status,
                "the match left PLAYING BEFORE the grace expired - " +
                "a disconnected player was forfeited early"
            ).toBe("PLAYING");

            expect(
                during.rows[0].winner_id,
                "a winner was assigned during the grace window"
            ).toBeNull();

            expect(
                duringMoney.txns.length,
                "a wallet transaction was written during the grace " +
                "window"
            ).toBe(before.txns.length);

            const stillSeated = await db.query(
                `SELECT COUNT(*)::int AS n FROM match_players
                 WHERE match_id = $1`, [matchId]);

            expect(
                stillSeated.rows[0].n,
                "the disconnected player was removed from the match " +
                "during the grace window"
            ).toBe(2);

            // ==========================================
            // EXPIRY - OBSERVE, DO NOT INVOKE
            // ==========================================
            //
            // No private method is called and no status is set by
            // the test. It polls the database until production
            // terminalises the match by itself.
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
                        `${TERMINAL_TIMEOUT_MS}ms of a ` +
                        `${EXPECTED_GRACE_MS}ms grace expiring. ` +
                        `Last: ${JSON.stringify(terminal)}`,
                    timeout: TERMINAL_TIMEOUT_MS
                })
                .toBe(true);

            const terminalAt = Date.now() - disconnectedAt;

            console.log(
                `\n[CP346 TERMINAL] at t=+${terminalAt}ms\n` +
                `  status=${terminal.status}\n` +
                `  winner_id=${terminal.winner_id}\n` +
                `  finished_at=${terminal.finished_at}`);

            // ---- THE DOCUMENTED TERMINAL STATE ----
            expect(
                terminal.status,
                `MatchSettlementService:184 sets 'FINISHED'; the ` +
                `match reached '${terminal.status}' instead`
            ).toBe("FINISHED");

            // ---- THE WINNER IS THE PLAYER WHO STAYED ----
            expect(
                String(terminal.winner_id),
                `the forfeit went to the wrong player. B (${idB}) ` +
                `disconnected, so A (${idA}) must win`
            ).toBe(String(idA));

            expect(
                terminal.finished_at,
                "finished_at was not stamped"
            ).not.toBeNull();

            // It must not have fired BEFORE the grace elapsed.
            expect(
                terminalAt,
                `terminalised after only ${terminalAt}ms, which is ` +
                `less than the ${EXPECTED_GRACE_MS}ms grace`
            ).toBeGreaterThanOrEqual(EXPECTED_GRACE_MS);

            // ==========================================
            // EXACTLY-ONCE MONEY
            // ==========================================
            const after = await money("AFTER_TERMINAL");

            const newTxns = after.txns.filter(
                (t) => !before.txns.some((b) => b.id === t.id));

            console.log(
                `[CP346 LEDGER DELTA] ` +
                `${JSON.stringify(newTxns, null, 2)}`);

            // ---- THE SETTLEMENT LEDGER CONTRACT ----
            //
            // A forfeit writes TWO rows, not one.
            // MatchSettlementService inserts MATCH_WIN at :710 for
            // the winner and MATCH_LOSS at :748 for the loser, the
            // latter with a hard-coded amount of 0 because "the
            // entry fee was already removed when the funds were
            // locked".
            //
            // Selected by TYPE rather than by index, so row
            // ordering is irrelevant.
            const winRows = newTxns.filter(
                (t) => t.type === "MATCH_WIN");

            const lossRows = newTxns.filter(
                (t) => t.type === "MATCH_LOSS");

            // Anything else in the delta is a finding, not noise -
            // named explicitly so an unexpected type cannot hide
            // inside a total-count assertion.
            const unexpected = newTxns.filter(
                (t) => t.type !== "MATCH_WIN" &&
                    t.type !== "MATCH_LOSS");

            expect(
                unexpected,
                `unexpected transaction type(s) in the settlement ` +
                `delta: ${JSON.stringify(unexpected)}`
            ).toEqual([]);

            expect(
                winRows.length,
                `expected exactly one MATCH_WIN, got ` +
                `${winRows.length}: ${JSON.stringify(winRows)}`
            ).toBe(1);

            expect(
                lossRows.length,
                `expected exactly one MATCH_LOSS, got ` +
                `${lossRows.length}: ${JSON.stringify(lossRows)}`
            ).toBe(1);

            expect(
                newTxns.length,
                `expected exactly two settlement ledger rows ` +
                `(one MATCH_WIN, one MATCH_LOSS), got ` +
                `${newTxns.length}: ${JSON.stringify(newTxns)}`
            ).toBe(2);

            expect(
                winRows[0].user,
                "the MATCH_WIN row is not for the server-selected " +
                "winner"
            ).toBe(String(idA));

            expect(
                lossRows[0].user,
                "the MATCH_LOSS row is not for the disconnected " +
                "player"
            ).toBe(String(idB));

            expect(
                lossRows[0].amount,
                `MatchSettlementService:750 writes MATCH_LOSS with ` +
                `amount 0 - the stake left the wallet when it was ` +
                `locked - but this row is ${lossRows[0].amount}`
            ).toBe("0");

            // ---- THE POT, DERIVED TWO INDEPENDENT WAYS ----
            //
            // Not hard-coded. The credited amount must equal both
            // the winner's actual available-balance movement and
            // the two stakes. If a platform fee is ever
            // introduced, the second check fails loudly - which is
            // correct: that would be a real product change and
            // this test should not absorb it silently.
            const availOf = (snap, user) => {
                const row = snap.wallets.find(
                    (w) => w.user === String(user));
                return row ? BigInt(row.available) : null;
            };

            const winnerDelta =
                availOf(after, idA) - availOf(before, idA);

            expect(
                winRows[0].amount,
                `the MATCH_WIN amount ${winRows[0].amount} does ` +
                `not match the winner's actual available-balance ` +
                `movement ${winnerDelta}`
            ).toBe(String(winnerDelta));

            const expectedPot = BigInt(entryFee) * 2n;

            expect(
                winRows[0].amount,
                `the MATCH_WIN amount ${winRows[0].amount} is not ` +
                `the two stakes (${entryFee} x 2 = ${expectedPot}). ` +
                `If a platform fee now applies, this assertion is ` +
                `the intended place to notice it.`
            ).toBe(String(expectedPot));

            // No duplicate credit anywhere in the match's history,
            // not merely in the delta.
            const allWinRows = after.txns.filter(
                (t) => t.type === "MATCH_WIN");

            expect(
                allWinRows.length,
                `the winner was credited ${allWinRows.length} ` +
                `times for one match: ` +
                `${JSON.stringify(allWinRows)}`
            ).toBe(1);

            const loserDelta =
                availOf(after, idB) - availOf(before, idB);

            console.log(
                `[CP346 WALLET DELTA] winner ${idA}: ` +
                `+${winnerDelta} | loser ${idB}: ${loserDelta}`);

            // Escrow resolved once, and to the documented value.
            for (const e of after.escrows) {

                expect(
                    e.status,
                    `escrow ${e.id} is '${e.status}'; ` +
                    `MatchSettlementService:687 sets 'SETTLED'`
                ).toBe("SETTLED");

            }

            expect(
                after.escrows.length,
                "the escrow count changed during settlement"
            ).toBe(before.escrows.length);

            // ==========================================
            // IDEMPOTENCY - NO SECOND MUTATION
            // ==========================================
            //
            // No new endpoint is invoked. The surviving client is
            // ALSO disconnected, which arms a second real grace
            // timer through the same production path; when it
            // expires it meets a match that is already FINISHED.
            // _fire()'s NO_GAME / GAME_OVER guards and the
            // settlement layer's `status <> 'FINISHED'` predicate
            // (MatchSettlementService:186) must both hold.
            console.log(
                `\n[CP346 IDEMPOTENCY] disconnecting the winner ` +
                `too, to drive a second real grace expiry against ` +
                `an already-FINISHED match`);

            await contextA.close();
            contextA = null;

            // Long enough for a second 3s grace to expire, with
            // room to spare.
            await new Promise((r) => setTimeout(r, 12_000));

            const repeat = await db.query(
                `SELECT status, winner_id FROM matches WHERE id = $1`,
                [matchId]);

            const afterRepeat = await money("AFTER_REPEAT");

            console.log(
                `[CP346 AFTER SECOND EXPIRY] ` +
                `status=${repeat.rows[0].status} ` +
                `winner_id=${repeat.rows[0].winner_id}`);

            expect(
                repeat.rows[0].status,
                "the terminal status changed after a second " +
                "abandonment attempt"
            ).toBe("FINISHED");

            expect(
                String(repeat.rows[0].winner_id),
                "the winner was REVERSED by a second abandonment " +
                "attempt"
            ).toBe(String(idA));

            expect(
                afterRepeat.txns.length,
                `a second settlement wrote more ledger rows: ` +
                `${after.txns.length} -> ${afterRepeat.txns.length}`
            ).toBe(after.txns.length);

            expect(
                JSON.stringify(afterRepeat.wallets),
                "a wallet balance moved after the terminal state " +
                "was already reached"
            ).toBe(JSON.stringify(after.wallets));

            expect(
                JSON.stringify(afterRepeat.escrows),
                "an escrow changed after settlement"
            ).toBe(JSON.stringify(after.escrows));

            console.log(
                `\n[CP346 FINAL]\n` +
                `  terminalAt=+${terminalAt}ms\n` +
                `  status=FINISHED winner=${idA} (A)\n` +
                `  ledgerRowsForMatch=${after.txns.length}\n` +
                `  exactlyOnce=PASS\n` +
                `  idempotentRepeat=PASS\n` +
                `  bootGraceMs: NOT involved - the in-memory ` +
                `PlayerDisconnectGrace path settled directly`);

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
