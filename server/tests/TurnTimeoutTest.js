// ============================================================
// TURN TIMEOUT TEST - CP52
// ============================================================
//
// The connected-idle forfeit, against a REAL PostgreSQL database
// and the REAL settlement service.
//
// ---- THE GAP THIS CLOSES ----
//
// Disconnect abandonment covers the player who leaves. It cannot
// cover the player who stays: findAbandonedMatches requires
// match_players.left_at, so a client that holds its socket open
// and never shoots was not a candidate for anything. Such a match
// had no terminal path - the opponent could not win and both
// stakes stayed LOCKED indefinitely.
//
// ---- WHAT IS AND IS NOT MOCKED ----
//
// poolGames is a plain Map of plain objects. That is deliberate,
// not laziness: the sweep reads exactly three fields from a live
// board - rules.gameOver, shotInProgress and currentUserId - and
// standing up Rapier to supply them would test the physics
// engine, not the forfeit.
//
// MatchSettlementService is NOT mocked. Every money assertion
// here runs through the same locked transaction production uses.
//
// ---- ISOLATION ----
//
// Scratch database, created and dropped by this suite, on the
// disposable server the scratch harness verified. CP534T removed
// the production census that used to stand here: it opened a pool
// on the application database with the application's credentials.
// Production is a different server now, so the evidence is a
// proof that the suite's own connection landed on the disposable
// scratch database (section 13).
//
// Run: node server/tests/TurnTimeoutTest.js

import "dotenv/config";

import pg from "pg";
import crypto from "node:crypto";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    scratchDatabaseExists,
    originalDatabaseName,
    redirectProcessToScratch,
    disposableConnection,
    scratchConnectionProof,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";
import { endPool, runTeardownSteps } from "./support/suiteTeardown.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const STAKE = 2_000_000;
const START_AVAILABLE = 10_000_000;

// ---- 2026-12-13 re-baseline (fee decided 2026-12-06, Javed) ----
// The platform keeps 10% of every settled pot, so a timeout
// forfeit pays the winner STAKE * 2 - PLATFORM_FEE, not both
// stakes in full, and the fee is recorded in platform_fees
// (migration 037).
const PLATFORM_FEE = 400000;
const PAYOUT = STAKE * 2 - PLATFORM_FEE;
const TIMEOUT_MS = 30_000;

console.log("\nTURN TIMEOUT (CP52)\n");

// ============================================================
// PRE-FLIGHT - before ANY application module is loaded
// ============================================================

// CP492: Tripwire A hands every suite the sentinel DB_NAME, so the
// production name comes from the canonical source instead. It is
// only ever compared against, never connected to.
const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}`);
    console.log("  Nothing was created. Nothing ran.\n");
    process.exit(2);
}

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

console.log(`SCRATCH DATABASE: ${scratch}`);
console.log(`  configured  : ${productionName} (REFUSED)\n`);

await createScratchDatabase(scratch);

let db = null;

// CP534X.3F: the APPLICATION pool - config/database.js's default
// export, the one MatchSettlementService and MatchAbandonmentService
// query through. Held here so the finally can end it BEFORE the
// drop; left open, the drop's backend termination killed its idle
// clients and config/database.js logged each as a 57P01 pool error.
let appPool = null;

try {

    await migrateScratchDatabase(scratch);

    // ---- THE REDIRECT, then and only then the imports ----
    redirectProcessToScratch(scratch);

    // First application module loaded, so the pool every service
    // shares is built from the redirected DB_* - and is in hand for
    // the finally even if a later import throws.
    appPool = (await import("../config/database.js")).default;

    const MatchAbandonmentService =
        (await import("../services/MatchAbandonmentService.js"))
            .default;

    const {
        ABANDONMENT,
        TURN_TIMEOUT_MS,
        FIRST_TURN_TIMEOUT_MS,
        TURN_PHASE,
        turnDeadlineFor
    } = await import("../services/MatchAbandonmentService.js");

    // The CLIENT's copy of the phase table, imported here rather
    // than the other way round. TurnClock.js imports nothing at
    // all, so pulling it into a server test is free; the reverse
    // would drag server/config/database.js - and a live pg Pool -
    // into browser-code unit tests. Section 15 pins the two.
    const { TURN_PHASE: CLIENT_TURN_PHASE } =
        await import("../../src/game3d/network/TurnClock.js");

    const MatchSettlementService =
        (await import("../services/MatchSettlementService.js"))
            .default;

    db = new pg.Pool({
        ...disposableConnection(),
        database: scratch,
        connectionTimeoutMillis: 5000
    });

    // ========================================================
    // FIXTURE HELPERS
    // ========================================================

    async function makeUser(tag) {

        const id = crypto.randomUUID();
        const short = `${tag}-${id.slice(0, 8)}`;

        await db.query(
            `INSERT INTO users (id, username, email, password_hash)
             VALUES ($1, $2, $3, 'x')`,
            [id, short, `${short}@example.test`]
        );

        await db.query(
            `INSERT INTO wallets
                 (user_id, available_balance, locked_balance)
             VALUES ($1, $2, 0)`,
            [id, START_AVAILABLE]
        );

        return id;

    }

    /**
     * A live PLAYING match with both stakes genuinely locked.
     *
     * `idleMs` backdates last_activity_at, which is exactly what
     * an idle turn looks like: the column advances only when the
     * server resolves a shot.
     */
    async function makeMatch(userIds, idleMs = 0) {

        const matchId = crypto.randomUUID();

        await db.query(
            `INSERT INTO matches
                 (id, mode, entry_fee, pot_amount, status,
                  created_at, started_at, last_activity_at)
             VALUES ($1, '1V1', $2, $3, 'PLAYING', NOW(), NOW(),
                     NOW() - ($4::bigint *
                              INTERVAL '1 millisecond'))`,
            [matchId, STAKE, STAKE * userIds.length, idleMs]
        );

        let seat = 1;

        for (const userId of userIds) {

            await db.query(
                `INSERT INTO match_players
                     (match_id, user_id, seat_number, status)
                 VALUES ($1, $2, $3, 'JOINED')`,
                [matchId, userId, seat]
            );

            seat += 1;

            await db.query(
                `UPDATE wallets
                 SET available_balance = available_balance - $1,
                     locked_balance = locked_balance + $1
                 WHERE user_id = $2`,
                [STAKE, userId]
            );

            await db.query(
                `INSERT INTO escrows
                     (match_id, user_id, amount, status)
                 VALUES ($1, $2, $3, 'LOCKED')`,
                [matchId, userId, STAKE]
            );

        }

        return matchId;

    }

    /** The three fields the sweep reads from a live board. */
    function liveBoard(currentUserId, extra = {}) {
        return {
            rules: { gameOver: extra.gameOver === true },
            shotInProgress: extra.shotInProgress === true,
            currentUserId
        };
    }

    function serviceFor(poolGames, overrides = {}) {
        return new MatchAbandonmentService({
            db,
            poolGames,
            settleMatch: (matchId, winnerId, options) =>
                MatchSettlementService.settleMatch(
                    matchId, winnerId, options
                ),
            logger: { log() {}, warn() {}, error() {} },
            ...overrides
        });
    }

    async function matchRow(matchId) {
        const r = await db.query(
            "SELECT status, winner_id FROM matches WHERE id = $1",
            [matchId]);
        return r.rows[0];
    }

    async function wallet(userId) {
        const r = await db.query(
            `SELECT available_balance, locked_balance
             FROM wallets WHERE user_id = $1`, [userId]);
        return {
            available: Number(r.rows[0].available_balance),
            locked: Number(r.rows[0].locked_balance)
        };
    }

    async function escrows(matchId) {
        const r = await db.query(
            `SELECT user_id, status FROM escrows
             WHERE match_id = $1 ORDER BY user_id`, [matchId]);
        return r.rows;
    }

    async function ledger(matchId) {
        const r = await db.query(
            `SELECT user_id, type FROM wallet_transactions
             WHERE reference_id = $1 ORDER BY id`, [matchId]);
        return r.rows;
    }

    async function markLeft(matchId, userId, agoMs) {
        await db.query(
            `UPDATE match_players
             SET left_at = NOW() - ($3::bigint *
                                    INTERVAL '1 millisecond')
             WHERE match_id = $1 AND user_id = $2`,
            [matchId, userId, agoMs]
        );
    }

    /** What a resolved shot does to the durable clock. */
    async function recordActivityNow(matchId) {
        await db.query(
            "UPDATE matches SET last_activity_at = NOW() " +
            "WHERE id = $1",
            [matchId]
        );
    }

    // ========================================================
    section("0. isolation and constants");
    // ========================================================
    {
        const here = await db.query(
            "SELECT current_database() AS db");

        check("0.1 running on the scratch database",
            here.rows[0].db === scratch,
            `on ${here.rows[0].db}`);

        check("0.2 the scratch database is not production",
            scratch !== productionName);

        check("0.3 TURN_TIMEOUT_MS is 30 seconds",
            TURN_TIMEOUT_MS === 30_000,
            `got ${TURN_TIMEOUT_MS}`);

        // CP534X.3F: the pool settlement actually writes through.
        // 0.1 only ever looked at this suite's own pool.
        const appProof = await scratchConnectionProof(appPool, scratch);

        check("0.4 the APPLICATION pool is on the same disposable " +
            "scratch database", appProof.ok, appProof.problems.join("; "));

        if (!appProof.ok) {
            throw new Error(
                "REFUSING TO CONTINUE: the application pool is not on " +
                "the scratch database.");
        }
    }

    // ========================================================
    section("1. a connected idle player forfeits");
    // ========================================================
    {
        const a = await makeUser("idleA");
        const b = await makeUser("idleB");

        // A is on turn and has been idle for 60s.
        const matchId = await makeMatch([a, b], 60_000);

        const beforeB = await wallet(b);

        const games = new Map([[matchId, liveBoard(a)]]);
        const svc = serviceFor(games);

        const candidates =
            await svc.findIdleTurnCandidates([matchId]);

        check("1.1 the idle turn is discovered",
            candidates.length === 1 &&
            candidates[0].matchId === matchId,
            JSON.stringify(candidates));

        check("1.2 and names the CURRENT player as forfeiting",
            candidates[0] &&
            candidates[0].currentUserId === a);

        const outcome = await svc.reconcileIdleTurn(matchId, a);

        check("1.3 the outcome is a timeout forfeit",
            outcome.reason === ABANDONMENT.TIMEOUT_FORFEIT,
            JSON.stringify(outcome));

        const m = await matchRow(matchId);

        check("1.4 the match is FINISHED", m.status === "FINISHED",
            m.status);

        check("1.5 the OPPONENT won, not the idle player",
            m.winner_id === b, `winner=${m.winner_id}`);

        check("1.6 both escrows are SETTLED",
            (await escrows(matchId))
                .every((e) => e.status === "SETTLED"));

        // Re-baselined 2026-12-13 (fee decided 2026-12-06).
        check("1.7 the winner received both stakes less the fee",
            (await wallet(b)).available ===
                beforeB.available + PAYOUT);

        check("1.8 and nothing is left locked for the winner",
            (await wallet(b)).locked === 0);
    }

    // ========================================================
    section("2. a fresh turn is never forfeited");
    // ========================================================
    {
        const a = await makeUser("freshA");
        const b = await makeUser("freshB");

        // Idle for 5s only - well inside the 30s window.
        const matchId = await makeMatch([a, b], 5_000);

        const games = new Map([[matchId, liveBoard(a)]]);
        const svc = serviceFor(games);

        check("2.1 a fresh turn is not a candidate",
            (await svc.findIdleTurnCandidates([matchId]))
                .length === 0);

        check("2.2 and the match is still PLAYING",
            (await matchRow(matchId)).status === "PLAYING");

        check("2.3 no escrow moved",
            (await escrows(matchId))
                .every((e) => e.status === "LOCKED"));
    }

    // ========================================================
    section("3. a resolved shot resets the window");
    // ========================================================
    {
        const a = await makeUser("resetA");
        const b = await makeUser("resetB");

        const matchId = await makeMatch([a, b], 60_000);

        const games = new Map([[matchId, liveBoard(a)]]);
        const svc = serviceFor(games);

        check("3.1 idle first, so it IS a candidate",
            (await svc.findIdleTurnCandidates([matchId]))
                .length === 1);

        // The shot resolves: the server advances the durable
        // clock and the turn passes to B.
        await recordActivityNow(matchId);
        games.set(matchId, liveBoard(b));

        check("3.2 after the shot it is no longer a candidate",
            (await svc.findIdleTurnCandidates([matchId]))
                .length === 0);

        check("3.3 and the match is untouched",
            (await matchRow(matchId)).status === "PLAYING");
    }

    // ========================================================
    section("4. a stale candidate cannot kill a NEWER turn");
    // ========================================================
    //
    // The race this feature exists to survive. The candidate is
    // discovered for A's turn; A then shoots; the settlement must
    // refuse, because it is describing a turn that has ended.
    {
        const a = await makeUser("staleA");
        const b = await makeUser("staleB");

        const matchId = await makeMatch([a, b], 60_000);

        const beforeA = await wallet(a);
        const beforeB = await wallet(b);

        const games = new Map([[matchId, liveBoard(a)]]);
        const svc = serviceFor(games);

        const candidates =
            await svc.findIdleTurnCandidates([matchId]);

        check("4.1 discovered while A was idle",
            candidates.length === 1);

        // A finally shoots. Durable clock advances, turn passes.
        await recordActivityNow(matchId);
        games.set(matchId, liveBoard(b));

        const outcome = await svc.reconcileIdleTurn(matchId, a);

        check("4.2 the stale candidate is REFUSED",
            outcome.reason === ABANDONMENT.TURN_ADVANCED,
            JSON.stringify(outcome));

        check("4.3 the match is still PLAYING",
            (await matchRow(matchId)).status === "PLAYING");

        check("4.4 no money moved",
            (await wallet(a)).available === beforeA.available &&
            (await wallet(b)).available === beforeB.available);

        check("4.5 escrows are still LOCKED",
            (await escrows(matchId))
                .every((e) => e.status === "LOCKED"));

        check("4.6 and no ledger rows were written",
            (await ledger(matchId)).length === 0);
    }

    // ========================================================
    section("5. the in-memory gate is not the only gate");
    // ========================================================
    //
    // 4 proves the advisory check refuses. This proves the
    // DURABLE one does too: the live board still says A is on
    // turn (so the first gate passes), but the clock advanced.
    // Only requireIdleSince can catch this.
    {
        const a = await makeUser("durA");
        const b = await makeUser("durB");

        const matchId = await makeMatch([a, b], 60_000);

        const games = new Map([[matchId, liveBoard(a)]]);
        const svc = serviceFor(games);

        await recordActivityNow(matchId);
        // games deliberately NOT updated - first gate passes.

        const outcome = await svc.reconcileIdleTurn(matchId, a);

        check("5.1 settlement refuses on the durable clock alone",
            outcome.reason === ABANDONMENT.TURN_ADVANCED ||
            outcome.reason === ABANDONMENT.FAILED,
            JSON.stringify(outcome));

        check("5.2 the match survived",
            (await matchRow(matchId)).status === "PLAYING");

        check("5.3 no money moved",
            (await escrows(matchId))
                .every((e) => e.status === "LOCKED"));
    }

    // ========================================================
    section("6. concurrent sweeps settle exactly once");
    // ========================================================
    {
        const a = await makeUser("raceA");
        const b = await makeUser("raceB");

        const matchId = await makeMatch([a, b], 60_000);

        const beforeB = await wallet(b);

        const games = new Map([[matchId, liveBoard(a)]]);

        const one = serviceFor(games);
        const two = serviceFor(games);

        const results = await Promise.allSettled([
            one.reconcileIdleTurn(matchId, a),
            two.reconcileIdleTurn(matchId, a)
        ]);

        check("6.1 neither sweep threw",
            results.every((r) => r.status === "fulfilled"),
            JSON.stringify(results.map((r) => r.status)));

        const forfeits = results.filter(
            (r) => r.status === "fulfilled" &&
                r.value.reason === ABANDONMENT.TIMEOUT_FORFEIT
        ).length;

        check("6.2 exactly ONE reported a forfeit",
            forfeits === 1, `got ${forfeits}`);

        check("6.3 the match is FINISHED once",
            (await matchRow(matchId)).status === "FINISHED");

        const rows = await ledger(matchId);

        check("6.4 exactly two ledger rows, not four",
            rows.length === 2, `got ${rows.length}`);

        check("6.5 one MATCH_WIN and one MATCH_LOSS",
            rows.filter((r) => r.type === "MATCH_WIN").length === 1 &&
            rows.filter((r) => r.type === "MATCH_LOSS").length === 1,
            JSON.stringify(rows.map((r) => r.type)));

        // Re-baselined 2026-12-13 (fee decided 2026-12-06).
        check("6.6 the winner was paid exactly once",
            (await wallet(b)).available ===
                beforeB.available + PAYOUT);
    }

    // ========================================================
    section("7. disconnect owns the match, not timeout");
    // ========================================================
    {
        const a = await makeUser("discA");
        const b = await makeUser("discB");

        const matchId = await makeMatch([a, b], 60_000);

        // A is idle AND has disconnected.
        //
        // 150s, not 60s. The two mechanisms measure against
        // different constants: the turn timeout is 30s, but the
        // disconnect grace is PLAYING_DISCONNECT_GRACE_MS (120s).
        // A seat that left 60s ago is past the timeout window and
        // still INSIDE the grace, which is a real state - it is
        // just not the one this section is about. To prove the
        // handover, the fixture has to reach the point where the
        // disconnect path will actually claim the match.
        await markLeft(matchId, a, 150_000);

        const games = new Map([[matchId, liveBoard(a)]]);
        const svc = serviceFor(games);

        check("7.1 a departed seat removes it from timeout scope",
            (await svc.findIdleTurnCandidates([matchId]))
                .length === 0);

        // Even if called directly, settlement must refuse.
        const outcome = await svc.reconcileIdleTurn(matchId, a);

        check("7.2 direct timeout settlement is refused",
            outcome.reason !== ABANDONMENT.TIMEOUT_FORFEIT,
            JSON.stringify(outcome));

        check("7.3 the disconnect path still owns the match",
            (await matchRow(matchId)).status === "PLAYING");

        check("7.4 and it is a disconnect candidate",
            (await svc.findAbandonedMatches([matchId]))
                .length === 1);
    }

    // ========================================================
    section("8. timeout racing disconnect abandonment");
    // ========================================================
    {
        const a = await makeUser("bothA");
        const b = await makeUser("bothB");

        const matchId = await makeMatch([a, b], 60_000);

        await markLeft(matchId, a, 150_000);

        const beforeB = await wallet(b);

        const games = new Map([[matchId, liveBoard(a)]]);
        const svc = serviceFor(games);

        const results = await Promise.allSettled([
            svc.reconcileIdleTurn(matchId, a),
            svc.reconcileMatch(matchId)
        ]);

        check("8.1 neither path threw",
            results.every((r) => r.status === "fulfilled"),
            JSON.stringify(results.map((r) => r.status)));

        const m = await matchRow(matchId);

        check("8.2 the match reached exactly one terminal state",
            m.status === "FINISHED" || m.status === "PLAYING",
            m.status);

        const rows = await ledger(matchId);

        check("8.3 no duplicate money events",
            rows.length === 0 || rows.length === 2,
            `got ${rows.length}`);

        if (m.status === "FINISHED") {

            check("8.4 the winner is the player who stayed",
                m.winner_id === b, `winner=${m.winner_id}`);

            // Re-baselined 2026-12-13 (fee decided 2026-12-06).
            check("8.5 paid exactly once",
                (await wallet(b)).available ===
                    beforeB.available + PAYOUT);

        } else {

            check("8.4 nothing moved while still PLAYING",
                rows.length === 0);

            check("8.5 escrows still LOCKED",
                (await escrows(matchId))
                    .every((e) => e.status === "LOCKED"));

        }
    }

    // ========================================================
    section("9. a new match does not inherit an old deadline");
    // ========================================================
    {
        const a = await makeUser("nextA");
        const b = await makeUser("nextB");

        const oldMatch = await makeMatch([a, b], 60_000);
        const newMatch = await makeMatch([a, b], 0);

        const games = new Map([
            [oldMatch, liveBoard(a)],
            [newMatch, liveBoard(a)]
        ]);

        const svc = serviceFor(games);

        const candidates = await svc.findIdleTurnCandidates(
            [oldMatch, newMatch]);

        check("9.1 only the OLD match is a candidate",
            candidates.length === 1 &&
            candidates[0].matchId === oldMatch,
            JSON.stringify(candidates.map((c) => c.matchId)));

        check("9.2 the new match is untouched",
            (await matchRow(newMatch)).status === "PLAYING");

        check("9.3 and its escrows are LOCKED",
            (await escrows(newMatch))
                .every((e) => e.status === "LOCKED"));
    }

    // ========================================================
    section("10. a board this process does not hold");
    // ========================================================
    //
    // The restart case, characterized rather than simulated. With
    // poolGames empty there is no currentUserId, so no forfeiting
    // player can be named and the durable stranded-match
    // reconciliation stays authoritative.
    {
        const a = await makeUser("goneA");
        const b = await makeUser("goneB");

        const matchId = await makeMatch([a, b], 600_000);

        const svc = serviceFor(new Map());

        check("10.1 an unheld match is never a timeout candidate",
            (await svc.findIdleTurnCandidates([matchId]))
                .length === 0);

        const outcome = await svc.reconcileIdleTurn(matchId, a);

        check("10.2 and direct settlement reports NOT_LIVE",
            outcome.reason === ABANDONMENT.NOT_LIVE,
            JSON.stringify(outcome));

        check("10.3 CURRENT: the match stays PLAYING for the " +
            "durable reconciliation to judge",
            (await matchRow(matchId)).status === "PLAYING");

        check("10.4 no money moved",
            (await escrows(matchId))
                .every((e) => e.status === "LOCKED"));
    }

    // ========================================================
    section("11. a decided or mid-shot board is not idle");
    // ========================================================
    {
        const a = await makeUser("overA");
        const b = await makeUser("overB");

        const over = await makeMatch([a, b], 60_000);
        const shooting = await makeMatch([a, b], 60_000);

        const games = new Map([
            [over, liveBoard(a, { gameOver: true })],
            [shooting, liveBoard(a, { shotInProgress: true })]
        ]);

        const svc = serviceFor(games);

        check("11.1 a finished board is excluded",
            (await svc.findIdleTurnCandidates([over]))
                .length === 0);

        check("11.2 a mid-shot board is excluded",
            (await svc.findIdleTurnCandidates([shooting]))
                .length === 0);

        check("11.3 reconcile refuses a decided board",
            (await svc.reconcileIdleTurn(over, a)).reason ===
                ABANDONMENT.LIVE_GAME_OVER);
    }

    // ========================================================
    section("12. global conservation");
    // ========================================================
    {
        const totals = await db.query(
            `SELECT
                 COALESCE(SUM(available_balance), 0)::bigint AS avail,
                 COALESCE(SUM(locked_balance), 0)::bigint AS locked,
                 COUNT(*)::int AS n
             FROM wallets`
        );

        const row = totals.rows[0];
        const users = row.n;

        check("12.1 no wallet is negative",
            (await db.query(
                `SELECT COUNT(*)::int AS n FROM wallets
                 WHERE available_balance < 0
                 OR locked_balance < 0`)).rows[0].n === 0);

        // Re-baselined 2026-12-13 (fee decided 2026-12-06):
        // every unit is accounted for once the platform's 10%
        // shares are counted - they leave the player ledger
        // into platform_fees (migration 037), they do not vanish.
        const fees = Number((await db.query(
            `SELECT COALESCE(SUM(fee_units), 0)::bigint AS n
             FROM platform_fees`)).rows[0].n);

        check("12.2 every unit is accounted for",
            Number(row.avail) + Number(row.locked) + fees ===
                users * START_AVAILABLE,
            `${row.avail} + ${row.locked} + ${fees} vs ` +
            `${users * START_AVAILABLE}`);

        check("12.3 no escrow is in an impossible state",
            (await db.query(
                `SELECT COUNT(*)::int AS n FROM escrows
                 WHERE status NOT IN
                 ('LOCKED', 'SETTLED', 'REFUNDED')`)).rows[0].n === 0);
    }

    // ========================================================
    section("13. production was never reachable");
    // ========================================================
    {
        // CP534T: was a production row-count census. Production
        // is another server now; this proves where the run was.
        const proof = await scratchConnectionProof(db, scratch);

        check("13.1 the run stayed on the disposable scratch database",
            proof.ok, proof.problems.join("; "));

        check("13.2 the harness still refuses production",
            (() => {
                try {
                    assertNotProduction("pool_platform");
                    return false;
                } catch {
                    return true;
                }
            })());
    }

    // ========================================================
    section("15. the first turn gets a longer window");
    // ========================================================
    //
    // Numbered 15 because 14.1 lives in the finally block below
    // and always runs last, whatever is added here.
    //
    // ---- WHAT THIS PROTECTS ----
    //
    // A match becomes PLAYING when the SECOND player's READY
    // arrives, and READY is emitted from the matchmaking handlers
    // without consulting the 3D scene - which is a deferred
    // ~3.4 MB chunk that may still be downloading. Charging the
    // ordinary 30s against that would forfeit a real stake from a
    // player who never saw a table.
    //
    // ---- AND HOW IT IS DETECTED, WITH NO NEW COLUMN ----
    //
    // MatchService writes started_at and last_activity_at in ONE
    // statement, and NOW() is transaction time in PostgreSQL, so
    // the two are EXACTLY equal until a shot resolves. That
    // equality IS the first turn. 15.1 proves the premise against
    // the real database rather than assuming it - if Postgres
    // ever stopped making those equal, everything below would be
    // resting on nothing.
    {
        const a = await makeUser("firstA");
        const b = await makeUser("firstB");

        // idleMs = 0, so last_activity_at is NOW() - 0, written
        // in the same statement as started_at = NOW().
        const matchId = await makeMatch([a, b], 0);

        const stamps = await db.query(
            `SELECT started_at, last_activity_at,
                    (last_activity_at = started_at) AS equal
             FROM matches WHERE id = $1`,
            [matchId]
        );

        check("15.1 a new match has started_at = last_activity_at",
            stamps.rows[0].equal === true,
            "the whole first-turn detection rests on this");

        const turn = turnDeadlineFor({
            startedAt: stamps.rows[0].started_at,
            lastActivityAt: stamps.rows[0].last_activity_at
        });

        check("15.2 which turnDeadlineFor reads as the first turn",
            turn.phase === TURN_PHASE.FIRST,
            `got ${turn.phase}`);

        check("15.3 and gives the longer window",
            turn.deadline ===
                new Date(stamps.rows[0].started_at).getTime() +
                FIRST_TURN_TIMEOUT_MS,
            `got ${turn.deadline}`);
    }

    {
        // The load-bearing case: idle for 45 seconds. That is
        // PAST the ordinary 30s window and INSIDE the 90s first
        // turn. Before CP53 this player was forfeited.
        const a = await makeUser("graceA");
        const b = await makeUser("graceB");

        const matchId = crypto.randomUUID();

        // Both columns backdated by the SAME amount, in one
        // statement - a match that started 45s ago and has had no
        // shot resolve since. makeMatch cannot express this: it
        // backdates only last_activity_at.
        await db.query(
            `INSERT INTO matches
                 (id, mode, entry_fee, pot_amount, status,
                  created_at, started_at, last_activity_at)
             VALUES ($1, '1V1', $2, $3, 'PLAYING',
                     NOW() - INTERVAL '45 seconds',
                     NOW() - INTERVAL '45 seconds',
                     NOW() - INTERVAL '45 seconds')`,
            [matchId, STAKE, STAKE * 2]
        );

        let seat = 1;

        for (const userId of [a, b]) {
            await db.query(
                `INSERT INTO match_players
                     (match_id, user_id, seat_number, status)
                 VALUES ($1, $2, $3, 'JOINED')`,
                [matchId, userId, seat]
            );
            seat += 1;
        }

        const games = new Map([[matchId, liveBoard(a)]]);
        const svc = serviceFor(games);

        check("15.4 45s into the FIRST turn is not a candidate",
            (await svc.findIdleTurnCandidates([matchId]))
                .length === 0,
            "past 30s but inside the 90s first-turn window");

        check("15.5 and the match is untouched",
            (await matchRow(matchId)).status === "PLAYING");

        // Now a shot resolves. last_activity_at moves OFF
        // started_at, the match leaves the first turn, and the
        // SAME ~45s of idleness becomes a forfeit.
        //
        // Written as started_at + 1ms rather than a second NOW():
        // the difference has to be exact, not incidental. One
        // millisecond is the smallest value that breaks the
        // equality the first-turn test depends on, which keeps
        // the idle time at essentially the same 45 seconds and
        // isolates the ONE variable under test.
        await db.query(
            `UPDATE matches
             SET last_activity_at =
                 started_at + INTERVAL '1 millisecond'
             WHERE id = $1`,
            [matchId]
        );

        const after = await svc.findIdleTurnCandidates([matchId]);

        check("15.6 once a shot has resolved, 45s IS idle",
            after.length === 1,
            `got ${after.length} candidates`);

        check("15.7 and it is reported as an ordinary turn",
            after.length === 1 && after[0].isFirstTurn === false,
            `got isFirstTurn=${after.length && after[0].isFirstTurn}`);
    }

    {
        // A first turn that really has gone too long still
        // forfeits. The longer window is a grace period, not an
        // exemption - otherwise a player could simply never load
        // and hold the pot hostage.
        const a = await makeUser("staleFirstA");
        const b = await makeUser("staleFirstB");

        const matchId = crypto.randomUUID();

        await db.query(
            `INSERT INTO matches
                 (id, mode, entry_fee, pot_amount, status,
                  created_at, started_at, last_activity_at)
             VALUES ($1, '1V1', $2, $3, 'PLAYING',
                     NOW() - INTERVAL '200 seconds',
                     NOW() - INTERVAL '200 seconds',
                     NOW() - INTERVAL '200 seconds')`,
            [matchId, STAKE, STAKE * 2]
        );

        let seat = 1;

        for (const userId of [a, b]) {
            await db.query(
                `INSERT INTO match_players
                     (match_id, user_id, seat_number, status)
                 VALUES ($1, $2, $3, 'JOINED')`,
                [matchId, userId, seat]
            );
            seat += 1;
        }

        const games = new Map([[matchId, liveBoard(a)]]);
        const svc = serviceFor(games);

        const candidates =
            await svc.findIdleTurnCandidates([matchId]);

        check("15.8 200s into a first turn IS a candidate",
            candidates.length === 1,
            `got ${candidates.length}`);

        check("15.9 and it is flagged as a first turn",
            candidates.length === 1
                && candidates[0].isFirstTurn === true,
            "the settlement guard must re-check against 90s, " +
            "not 30s");
    }

    // ========================================================
    section("15b. the client's phase table matches the server's");
    // ========================================================
    //
    // TurnClock.js duplicates these strings rather than importing
    // them, because src/ is browser code and must not pull
    // server/config/database.js into the bundle. This is the only
    // thing standing between that duplication and a silent drift
    // - and a drift would mean the client rendering every turn as
    // "no active turn", with no countdown and no error.
    {
        check("15b.1 FIRST agrees across the boundary",
            CLIENT_TURN_PHASE.FIRST === TURN_PHASE.FIRST,
            `client ${CLIENT_TURN_PHASE.FIRST} ` +
            `vs server ${TURN_PHASE.FIRST}`);

        check("15b.2 NORMAL agrees across the boundary",
            CLIENT_TURN_PHASE.NORMAL === TURN_PHASE.NORMAL,
            `client ${CLIENT_TURN_PHASE.NORMAL} ` +
            `vs server ${TURN_PHASE.NORMAL}`);

        check("15b.3 the first-turn window is 90 seconds",
            FIRST_TURN_TIMEOUT_MS === 90_000,
            `got ${FIRST_TURN_TIMEOUT_MS}`);

        check("15b.4 and is strictly more forgiving than 30s",
            FIRST_TURN_TIMEOUT_MS > TURN_TIMEOUT_MS);

        // TurnClockTest hardcodes these two numbers so it can stay
        // import-free. If either constant moves, this is where it
        // is caught.
        check("15b.5 TurnClockTest's hardcoded windows still hold",
            TURN_TIMEOUT_MS === 30_000
                && FIRST_TURN_TIMEOUT_MS === 90_000,
            "update src/game3d/network/tests/TurnClockTest.js");
    }

} finally {

    // CP534X.3F: every step runs whatever the earlier ones did, and
    // both pools are ended through end() BEFORE the drop - the drop
    // must find nothing of ours left to terminate.
    let scratchCleanup = { dropped: false };
    let appPoolEndedBeforeDrop = null;

    const teardown = await runTeardownSteps([
        { name: "end the test pool", run: () => endPool(db) },
        { name: "end the application pool", run: () => endPool(appPool) },
        {
            name: "drop the scratch database",
            run: async () => {
                appPoolEndedBeforeDrop = appPool === null || appPool.ended === true;
                scratchCleanup = await cleanupScratchDatabase(scratch);
            }
        }
    ]);

    check("14.1 the scratch database was dropped", scratchCleanup.dropped);

    check("14.2 the application pool was closed BEFORE the drop began",
        appPoolEndedBeforeDrop === true,
        `ended=${appPool && appPool.ended}`);

    check("14.3 every teardown step completed",
        teardown.every((step) => step.ok),
        teardown.filter((step) => !step.ok)
            .map((step) => step.name).join(", "));

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
