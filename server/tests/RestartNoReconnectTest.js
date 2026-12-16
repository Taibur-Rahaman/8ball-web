// ============================================================
// RESTART, NOBODY RECONNECTS - STRANDED TOURNAMENT (Wave 19)
// ============================================================
//
// 2026-12-16. The coordinator decision this suite pins: there is
// NO boot scan and NO eager boot restore. A match nobody
// reconnects to after a crash resolves through the existing
// sweep arms - abandoned forfeit (left_at stale), both-left void
// / tournament cancel, connected-idle (in-memory only), and the
// stranded arm (no left_at, activity stale past 30 minutes).
//
// The gap Wave 19 closes: a TOURNAMENT bracket PLAYING match in
// that stranded state was discovered by findStrandedMatches, but
// reconcileStrandedMatch routed it to the two-escrow void, which
// a bracket match can never satisfy (entry fees live in the
// tournament pool, P1F-81) - so it refused WRONG_PLAYER_COUNT
// forever, the tournament stayed IN_PROGRESS and every entrant's
// pool escrow stayed LOCKED. It now routes to
// TournamentService.cancelForStrandedMatch: the P1F-81 whole-
// tournament cancellation on the CP63 stranded trigger.
//
// Also pinned here: a gameOver board snapshot is never settled
// from (fail-closed, Wave 18 policy) - the stranded 1v1 voids
// and refunds both, winner_id stays NULL; and the boot grace
// still gates the first sweep after a restart.
//
// Service-level, direct DB fixtures, disposable scratch database
// (createScratchDatabase/migrate/redirect, exit 2 skip if no
// PostgreSQL). Every sweep is scoped through
// __reapOnlyTheseMatchIdsForTests - never unscoped. The one
// reconcilePlayingMatches() call is made with the boot grace
// provably unelapsed, so it returns BOOT_GRACE before any
// discovery query runs.
//
// Run: node server/tests/RestartNoReconnectTest.js
//   exit 0 = passed, 1 = failed, 2 = SKIPPED (no PostgreSQL)

import "dotenv/config";

import crypto from "node:crypto";
import { readFile } from "node:fs/promises";

import {
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    redirectProcessToScratch,
    scratchDatabaseName,
    scratchPool,
    scratchConnectionProof,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";
import {
    bootstrapCleanup,
    endPool,
    runTeardownSteps
} from "./support/suiteTeardown.js";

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

const ENTRY = 1_000_000;
const START_AVAILABLE = 10_000_000;
// Production stranded threshold is 30 minutes and is NOT
// overridden: 29 and 31 exercise the constant that will run.
const STALE_MINUTES = 31;
const FRESH_MINUTES = 29;
const STALE_MS = 30 * 60 * 1000;

console.log("\nRESTART, NOBODY RECONNECTS - STRANDED TOURNAMENT\n");

// Fixture registry, declared BEFORE the scratch database is
// created (Wave 20, ScratchCleanupAndSweepTest F2): between
// createScratchDatabase and the guarding try/finally only
// harmless declarations may run, and an object literal is not
// one the lifecycle audit can prove harmless. Same shape as
// DoubleAbandonmentTest / MatchAbandonmentReaperTest.
const created = { users: [], matches: [], tournaments: [] };

// ============================================================
// SCRATCH DATABASE FIRST, THEN THE APPLICATION
// ============================================================

let scratch = null;

{
    const permission = await checkCreateDatabasePermission();

    if (!permission.ok) {
        console.log(`  SKIPPED - ${permission.reason}`);
        console.log(
            "  These tests require a live database. They have NOT " +
            "been executed.\n"
        );
        process.exit(2);
    }

    scratch = scratchDatabaseName();

    await createScratchDatabase(scratch);

    try {
        await migrateScratchDatabase(scratch);
        redirectProcessToScratch(scratch);
    } catch (error) {
        await cleanupScratchDatabase(scratch);
        throw error;
    }

    console.log(`  scratch database : ${scratch}`);
    console.log("  production       : REFUSED");
}

let appPool = null;
let pool = null;

const bootstrapFailed = async (error) => {
    await bootstrapCleanup({
        pools: [["the test pool", () => pool],
            ["the application pool", () => appPool]],
        drop: () => cleanupScratchDatabase(scratch)
    });
    throw error;
};

appPool = (await import("../config/database.js")
    .catch(bootstrapFailed)).default;

pool = await (async () => scratchPool(scratch))()
    .catch(bootstrapFailed);

// ---- IMPORTED AFTER THE REDIRECT ----
const { default: MatchAbandonmentService, ABANDONMENT } =
    await import("../services/MatchAbandonmentService.js")
        .catch(bootstrapFailed);

const { default: TournamentService } =
    await import("../services/TournamentService.js")
        .catch(bootstrapFailed);

try {
    await pool.query("SELECT 1");
} catch (error) {
    console.log(
        `  SKIPPED - PostgreSQL unreachable ` +
        `(${error.code || error.message})`
    );
    console.log(
        "  These tests require a live database. They have NOT " +
        "been executed.\n"
    );
    const released = await bootstrapCleanup({
        pools: [["the test pool", () => pool],
            ["the application pool", () => appPool]],
        drop: () => cleanupScratchDatabase(scratch)
    });
    process.exit(released.ok ? 2 : 1);
}

// ------------------------------------------------------------
// UNSCOPED SWEEP TRIPWIRE
// ------------------------------------------------------------
// reapAbandonedMatches is the unscoped production sweep: replaced
// so an accidental call fails loudly instead of sweeping rows
// this suite did not name. reconcilePlayingMatches is NOT
// replaced - section E calls it once with the boot grace
// unelapsed, which returns before any discovery.

let unscopedAttempts = 0;

MatchAbandonmentService.prototype.reapAbandonedMatches = function () {
    unscopedAttempts += 1;
    throw new Error(
        "unscoped reapAbandonedMatches() called from the " +
        "restart-no-reconnect test - refused"
    );
};

// ------------------------------------------------------------
// FIXTURES (direct DB rows; money shapes mirror registration)
// ------------------------------------------------------------

async function makeUser(label) {

    const id = crypto.randomUUID();
    const unique = id.replace(/-/g, "").slice(0, 12);
    const tag = `w19_${String(label).slice(0, 6)}_${unique}`;

    await pool.query(
        `INSERT INTO users (id, username, email, password_hash)
         VALUES ($1, $2, $3, $4)`,
        [id, tag, `${unique}@t.invalid`, "x"]);

    await pool.query(
        `INSERT INTO wallets
             (user_id, available_balance, locked_balance)
         VALUES ($1, $2, 0)`,
        [id, START_AVAILABLE]);

    created.users.push(id);
    return id;

}

async function lockWallet(userId, amount) {
    await pool.query(
        `UPDATE wallets
         SET available_balance = available_balance - $1,
             locked_balance = locked_balance + $1
         WHERE user_id = $2`,
        [amount, userId]);
}

async function addSnapshot(matchId, userIds, gameOver) {
    await pool.query(
        `INSERT INTO match_board_snapshots
             (match_id, snapshot, shot_sequence)
         VALUES ($1, $2::jsonb, 7)`,
        [matchId, JSON.stringify({
            version: 1,
            matchId,
            userIds,
            rules: {
                gameOver,
                winnerId: gameOver ? userIds[0] : null
            }
        })]);
}

/**
 * A 4-entrant IN_PROGRESS tournament, pool escrows LOCKED, one
 * PLAYING bracket match (seats 1-2) with the given activity age
 * and left_at shape, plus a second live bracket match (seats
 * 3-4) so cancellation must terminate more than the trigger.
 */
async function makeTournament({
    label,
    activityMinutes = STALE_MINUTES,
    leftAtSeat = null,
    snapshot = false
}) {

    const users = [];
    for (let i = 1; i <= 4; i += 1) {
        users.push(await makeUser(`${label}${i}`));
    }

    const tournamentId = crypto.randomUUID();

    await pool.query(
        `INSERT INTO tournaments
             (id, name, status, entry_fee, max_players,
              registered_players, prize_pool, bracket, started_at)
         VALUES ($1, $2, 'IN_PROGRESS', $3, 4, 4, $4,
                 '{"fixture":true}'::jsonb,
                 NOW() - INTERVAL '40 minutes')`,
        [tournamentId, `w19 ${label}`, ENTRY, ENTRY * 4]);

    created.tournaments.push(tournamentId);

    for (let i = 0; i < 4; i += 1) {
        await pool.query(
            `INSERT INTO tournament_players
                 (tournament_id, user_id, seed, status)
             VALUES ($1, $2, $3, 'PLAYING')`,
            [tournamentId, users[i], i + 1]);
        await lockWallet(users[i], ENTRY);
        await pool.query(
            `INSERT INTO escrows (tournament_id, user_id, amount, status)
             VALUES ($1, $2, $3, 'LOCKED')`,
            [tournamentId, users[i], ENTRY]);
    }

    const matchId = crypto.randomUUID();
    const otherMatchId = crypto.randomUUID();

    await pool.query(
        `INSERT INTO matches
             (id, mode, entry_fee, pot_amount, status,
              tournament_id, tournament_match_id,
              created_at, started_at, last_activity_at)
         VALUES ($1, 'TOURNAMENT', 0, 0, 'PLAYING', $2, 'SF1',
                 NOW() - INTERVAL '40 minutes',
                 NOW() - INTERVAL '39 minutes',
                 CASE WHEN $3::int IS NULL THEN NULL
                      ELSE NOW() - ($3 || ' minutes')::interval
                 END)`,
        [matchId, tournamentId, activityMinutes]);

    await pool.query(
        `INSERT INTO matches
             (id, mode, entry_fee, pot_amount, status,
              tournament_id, tournament_match_id,
              created_at, started_at, last_activity_at)
         VALUES ($1, 'TOURNAMENT', 0, 0, 'WAITING', $2, 'SF2',
                 NOW() - INTERVAL '40 minutes', NULL, NULL)`,
        [otherMatchId, tournamentId]);

    created.matches.push(matchId, otherMatchId);

    const seats = [
        [matchId, users[0], 1],
        [matchId, users[1], 2],
        [otherMatchId, users[2], 1],
        [otherMatchId, users[3], 2]
    ];

    for (const [mid, uid, seat] of seats) {
        const departed = mid === matchId && seat === leftAtSeat;
        await pool.query(
            `INSERT INTO match_players
                 (match_id, user_id, seat_number, status, left_at)
             VALUES ($1, $2, $3, 'PLAYING',
                     CASE WHEN $4 THEN NOW() - INTERVAL '5 seconds'
                          ELSE NULL END)`,
            [mid, uid, seat, departed]);
    }

    if (snapshot) {
        await addSnapshot(matchId, [users[0], users[1]], true);
    }

    return { tournamentId, users, matchId, otherMatchId };

}

/** A stranded 1v1 with locked match escrows and a snapshot. */
async function makeStrandedOneVOne(label) {

    const a = await makeUser(`${label}a`);
    const b = await makeUser(`${label}b`);
    const matchId = crypto.randomUUID();

    await pool.query(
        `INSERT INTO matches
             (id, mode, entry_fee, pot_amount, status,
              created_at, started_at, last_activity_at)
         VALUES ($1, '1V1', $2, $3, 'PLAYING',
                 NOW() - INTERVAL '40 minutes',
                 NOW() - INTERVAL '39 minutes',
                 NOW() - ($4 || ' minutes')::interval)`,
        [matchId, ENTRY, ENTRY * 2, STALE_MINUTES]);

    created.matches.push(matchId);

    let seat = 1;
    for (const uid of [a, b]) {
        await pool.query(
            `INSERT INTO match_players
                 (match_id, user_id, seat_number, status, left_at)
             VALUES ($1, $2, $3, 'PLAYING', NULL)`,
            [matchId, uid, seat]);
        seat += 1;
        await lockWallet(uid, ENTRY);
        await pool.query(
            `INSERT INTO escrows (match_id, user_id, amount, status)
             VALUES ($1, $2, $3, 'LOCKED')`,
            [matchId, uid, ENTRY]);
    }

    // A decided board on a PLAYING row: interrupted settlement.
    await addSnapshot(matchId, [a, b], true);

    return { a, b, matchId };

}

// ------------------------------------------------------------
// READERS
// ------------------------------------------------------------

async function wallet(userId) {
    const r = await pool.query(
        `SELECT available_balance, locked_balance
         FROM wallets WHERE user_id = $1`, [userId]);
    return {
        available: Number(r.rows[0].available_balance),
        locked: Number(r.rows[0].locked_balance)
    };
}

async function wallets(users) {
    const out = [];
    for (const u of users) out.push(await wallet(u));
    return out;
}

async function tournamentRow(id) {
    const r = await pool.query(
        "SELECT status FROM tournaments WHERE id = $1", [id]);
    return r.rows[0] || null;
}

async function matchRow(id) {
    const r = await pool.query(
        `SELECT status, winner_id FROM matches WHERE id = $1`, [id]);
    return r.rows[0] || null;
}

async function poolEscrows(tournamentId) {
    const r = await pool.query(
        `SELECT user_id, status, amount FROM escrows
         WHERE tournament_id = $1 ORDER BY user_id`, [tournamentId]);
    return r.rows;
}

async function playerStatuses(tournamentId) {
    const r = await pool.query(
        `SELECT status FROM tournament_players
         WHERE tournament_id = $1 ORDER BY seed`, [tournamentId]);
    return r.rows.map((row) => row.status);
}

async function ledgerFor(referenceId) {
    const r = await pool.query(
        `SELECT user_id, type, amount, description
         FROM wallet_transactions
         WHERE reference_id = $1 ORDER BY user_id`, [referenceId]);
    return r.rows;
}

function service(deps = {}) {
    const svc = new MatchAbandonmentService({ db: pool, ...deps });
    svc.bootedAt = Date.now() - 10 * 60 * 1000;
    return svc;
}

const lockedWallets = (n) => Array.from({ length: n }, () => ({
    available: START_AVAILABLE - ENTRY,
    locked: ENTRY
}));

const refundedWallets = (n) => Array.from({ length: n }, () => ({
    available: START_AVAILABLE,
    locked: 0
}));

async function cleanup() {
    for (const t of created.tournaments) {
        await pool.query(
            "DELETE FROM wallet_transactions WHERE reference_id = $1",
            [t]).catch(() => {});
    }
    for (const m of created.matches) {
        await pool.query(
            "DELETE FROM wallet_transactions WHERE reference_id = $1",
            [m]).catch(() => {});
        await pool.query(
            "DELETE FROM match_board_snapshots WHERE match_id = $1",
            [m]).catch(() => {});
    }
    for (const u of created.users) {
        await pool.query(
            "DELETE FROM wallet_transactions WHERE user_id = $1",
            [u]).catch(() => {});
        await pool.query(
            "DELETE FROM escrows WHERE user_id = $1", [u])
            .catch(() => {});
    }
    for (const m of created.matches) {
        await pool.query(
            "DELETE FROM match_players WHERE match_id = $1", [m])
            .catch(() => {});
        await pool.query("DELETE FROM matches WHERE id = $1", [m])
            .catch(() => {});
    }
    for (const t of created.tournaments) {
        await pool.query(
            "DELETE FROM tournament_players WHERE tournament_id = $1",
            [t]).catch(() => {});
        await pool.query("DELETE FROM tournaments WHERE id = $1", [t])
            .catch(() => {});
    }
    for (const u of created.users) {
        await pool.query("DELETE FROM wallets WHERE user_id = $1", [u])
            .catch(() => {});
        await pool.query("DELETE FROM users WHERE id = $1", [u])
            .catch(() => {});
    }
}

try {

    section("0. isolation");

    {
        const testProof = await scratchConnectionProof(pool, scratch);
        check("0a test pool is on the disposable scratch database",
            testProof.ok, testProof.problems.join("; "));

        const appProof = await scratchConnectionProof(appPool, scratch);
        check("0b application pool is on the same scratch database",
            appProof.ok, appProof.problems.join("; "));

        if (!testProof.ok || !appProof.ok) {
            throw new Error(
                "REFUSING TO CONTINUE: a pool is not on the " +
                "scratch database.");
        }
    }

    // ========================================================
    section("A. stranded bracket match cancels the tournament");
    // ========================================================

    {
        const fx = await makeTournament({
            label: "a", snapshot: true
        });

        check("A0 fixture: pool locked, tournament IN_PROGRESS",
            JSON.stringify(await wallets(fx.users)) ===
                JSON.stringify(lockedWallets(4)) &&
            (await tournamentRow(fx.tournamentId)).status ===
                "IN_PROGRESS");

        const notices = [];
        const svc = service({
            onTournamentCancelled: (result) => notices.push(result)
        });

        const summary =
            await svc.__reapOnlyTheseMatchIdsForTests([fx.matchId]);

        check("A1 summary: tournamentCancelled 1, stranded 1, " +
            "voided 0, failed 0",
            summary.tournamentCancelled === 1 &&
            summary.stranded === 1 &&
            summary.voided === 0 &&
            summary.failed === 0,
            JSON.stringify(summary));

        const outcome = summary.outcomes.find(
            (o) => o.matchId === fx.matchId);

        check("A2 outcome TOURNAMENT_CANCELLED / STRANDED_MATCH",
            outcome &&
            outcome.reason === ABANDONMENT.TOURNAMENT_CANCELLED &&
            outcome.cancellationReason === "STRANDED_MATCH" &&
            outcome.tournamentId === fx.tournamentId &&
            outcome.refundedPlayers === 4 &&
            Number(outcome.refundedUnits) === ENTRY * 4,
            JSON.stringify(outcome));

        check("A3 all 4 entrants refunded exactly, nothing locked",
            JSON.stringify(await wallets(fx.users)) ===
                JSON.stringify(refundedWallets(4)),
            JSON.stringify(await wallets(fx.users)));

        const escrows = await poolEscrows(fx.tournamentId);
        check("A4 every pool escrow REFUNDED",
            escrows.length === 4 &&
            escrows.every((e) => e.status === "REFUNDED"));

        const trigger = await matchRow(fx.matchId);
        const other = await matchRow(fx.otherMatchId);
        check("A5 live matches CANCELLED, winner NULL (the " +
            "gameOver snapshot was not settled from)",
            trigger.status === "CANCELLED" &&
            trigger.winner_id === null &&
            other.status === "CANCELLED" &&
            other.winner_id === null,
            JSON.stringify({ trigger, other }));

        check("A6 tournament CANCELLED, players WITHDRAWN",
            (await tournamentRow(fx.tournamentId)).status ===
                "CANCELLED" &&
            (await playerStatuses(fx.tournamentId))
                .every((s) => s === "WITHDRAWN"));

        const ledger = await ledgerFor(fx.tournamentId);
        check("A7 ledger: 4 TOURNAMENT_REFUND of exactly ENTRY, " +
            "stranded/server-restart description, no fee/win rows",
            ledger.length === 4 &&
            ledger.every((r) =>
                r.type === "TOURNAMENT_REFUND" &&
                Number(r.amount) === ENTRY &&
                /stranded after a server restart/.test(
                    r.description)),
            JSON.stringify(ledger));

        check("A8 onTournamentCancelled fired once, stranded reason",
            notices.length === 1 &&
            notices[0].cancellationReason === "STRANDED_MATCH" &&
            notices[0].entrantIds.length === 4);

        // Repeat: discovery no longer selects the CANCELLED match,
        // and a direct reconcile answers already-cancelled. Either
        // way nothing moves twice.
        const again =
            await svc.__reapOnlyTheseMatchIdsForTests([fx.matchId]);
        const direct = await svc.reconcileStrandedMatch(fx.matchId);

        check("A9 repeat sweep + direct reconcile move nothing " +
            "(already-cancelled, idempotent)",
            again.tournamentCancelled === 0 &&
            again.failed === 0 &&
            direct.reason ===
                ABANDONMENT.TOURNAMENT_ALREADY_CANCELLED &&
            JSON.stringify(await wallets(fx.users)) ===
                JSON.stringify(refundedWallets(4)) &&
            (await ledgerFor(fx.tournamentId)).length === 4 &&
            notices.length === 1,
            JSON.stringify({ again, direct }));
    }

    // ========================================================
    section("B. activity 29m: not stranded, nothing happens");
    // ========================================================

    {
        const fx = await makeTournament({
            label: "b", activityMinutes: FRESH_MINUTES
        });

        const summary = await service()
            .__reapOnlyTheseMatchIdsForTests([fx.matchId]);

        check("B1 nothing cancelled, voided or failed",
            summary.tournamentCancelled === 0 &&
            summary.stranded === 0 &&
            summary.voided === 0 &&
            summary.failed === 0,
            JSON.stringify(summary));

        check("B2 still PLAYING / IN_PROGRESS, money locked",
            (await matchRow(fx.matchId)).status === "PLAYING" &&
            (await tournamentRow(fx.tournamentId)).status ===
                "IN_PROGRESS" &&
            JSON.stringify(await wallets(fx.users)) ===
                JSON.stringify(lockedWallets(4)) &&
            (await ledgerFor(fx.tournamentId)).length === 0);
    }

    // ========================================================
    section("C. stale but one left_at set: stranded arm disjoint");
    // ========================================================

    {
        const fx = await makeTournament({
            label: "c", leftAtSeat: 1
        });

        const summary = await service()
            .__reapOnlyTheseMatchIdsForTests([fx.matchId]);

        check("C1 stranded arm does not cancel (fresh left_at is " +
            "inside its grace, so no arm fires)",
            summary.tournamentCancelled === 0 &&
            summary.stranded === 0 &&
            summary.failed === 0,
            JSON.stringify(summary));

        check("C2 still PLAYING / IN_PROGRESS, money locked",
            (await matchRow(fx.matchId)).status === "PLAYING" &&
            (await tournamentRow(fx.tournamentId)).status ===
                "IN_PROGRESS" &&
            JSON.stringify(await wallets(fx.users)) ===
                JSON.stringify(lockedWallets(4)));
    }

    // ========================================================
    section("D. stranded 1v1, gameOver snapshot: void + refund");
    // ========================================================

    {
        const fx = await makeStrandedOneVOne("d");

        const summary = await service()
            .__reapOnlyTheseMatchIdsForTests([fx.matchId]);

        check("D1 summary: stranded void, no tournament cancel",
            summary.stranded === 1 &&
            summary.voided === 1 &&
            summary.tournamentCancelled === 0 &&
            summary.failed === 0,
            JSON.stringify(summary));

        const row = await matchRow(fx.matchId);
        check("D2 match CANCELLED, winner_id NULL - snapshot " +
            "winner NOT paid (fail-closed)",
            row.status === "CANCELLED" && row.winner_id === null,
            JSON.stringify(row));

        check("D3 both stakes refunded exactly",
            JSON.stringify(await wallets([fx.a, fx.b])) ===
                JSON.stringify(refundedWallets(2)));

        const ledger = await ledgerFor(fx.matchId);
        check("D4 ledger: MATCH_REFUND only, no MATCH_WIN / fee",
            ledger.length === 2 &&
            ledger.every((r) =>
                r.type === "MATCH_REFUND" &&
                Number(r.amount) === ENTRY),
            JSON.stringify(ledger));
    }

    // ========================================================
    section("E. boot grace gates the first sweep; no boot scan");
    // ========================================================

    {
        const fx = await makeTournament({ label: "e" });

        // A fresh process: boot grace not elapsed. This call must
        // return BOOT_GRACE before any discovery - that, plus the
        // absence of a boot scan (section G), is the whole
        // restart story for a match nobody reconnects to.
        const fresh = new MatchAbandonmentService({ db: pool });

        check("E0 fresh service is inside its boot grace",
            fresh.bootGraceElapsed() === false);

        const deferred = await fresh.reconcilePlayingMatches();

        check("E1 reconcilePlayingMatches skipped BOOT_GRACE",
            deferred.skipped === true &&
            deferred.reason === "BOOT_GRACE" &&
            deferred.examined === 0,
            JSON.stringify(deferred));

        check("E2 eligible stranded tournament untouched",
            (await matchRow(fx.matchId)).status === "PLAYING" &&
            (await tournamentRow(fx.tournamentId)).status ===
                "IN_PROGRESS" &&
            JSON.stringify(await wallets(fx.users)) ===
                JSON.stringify(lockedWallets(4)));

        fresh.bootedAt = 0;

        const summary =
            await fresh.__reapOnlyTheseMatchIdsForTests([fx.matchId]);

        check("E3 after boot grace, the ordinary scoped sweep " +
            "cancels it - no boot scan needed",
            summary.tournamentCancelled === 1 &&
            (await tournamentRow(fx.tournamentId)).status ===
                "CANCELLED" &&
            JSON.stringify(await wallets(fx.users)) ===
                JSON.stringify(refundedWallets(4)),
            JSON.stringify(summary));
    }

    // ========================================================
    section("F. direct cancelForStrandedMatch refusals");
    // ========================================================

    {
        const fresh = await makeTournament({
            label: "ff", activityMinutes: FRESH_MINUTES
        });
        const rFresh = await TournamentService
            .cancelForStrandedMatch(fresh.matchId,
                { staleMs: STALE_MS, db: pool });

        check("F1 fresh activity refuses NOT_STRANDED",
            rFresh.success === false &&
            rFresh.reason === "NOT_STRANDED" &&
            rFresh.activityStale === false &&
            (await tournamentRow(fresh.tournamentId)).status ===
                "IN_PROGRESS",
            JSON.stringify(rFresh));

        const nullActivity = await makeTournament({
            label: "fn", activityMinutes: null
        });
        const rNull = await TournamentService
            .cancelForStrandedMatch(nullActivity.matchId,
                { staleMs: STALE_MS, db: pool });

        check("F2 NULL activity refuses NOT_STRANDED (legacy row " +
            "cannot be aged safely)",
            rNull.success === false &&
            rNull.reason === "NOT_STRANDED" &&
            (await tournamentRow(nullActivity.tournamentId))
                .status === "IN_PROGRESS",
            JSON.stringify(rNull));

        const departed = await makeTournament({
            label: "fd", leftAtSeat: 2
        });
        const rDeparted = await TournamentService
            .cancelForStrandedMatch(departed.matchId,
                { staleMs: STALE_MS, db: pool });

        check("F3 any left_at set refuses NOT_STRANDED",
            rDeparted.success === false &&
            rDeparted.reason === "NOT_STRANDED" &&
            rDeparted.departed === 1 &&
            (await tournamentRow(departed.tournamentId)).status ===
                "IN_PROGRESS",
            JSON.stringify(rDeparted));

        const oneVOne = await makeStrandedOneVOne("fo");
        const rPlain = await TournamentService
            .cancelForStrandedMatch(oneVOne.matchId,
                { staleMs: STALE_MS, db: pool });

        check("F4 non-tournament match refuses " +
            "NOT_A_TOURNAMENT_MATCH, money untouched",
            rPlain.success === false &&
            rPlain.reason === "NOT_A_TOURNAMENT_MATCH" &&
            (await matchRow(oneVOne.matchId)).status === "PLAYING" &&
            JSON.stringify(await wallets([oneVOne.a, oneVOne.b])) ===
                JSON.stringify(lockedWallets(2)),
            JSON.stringify(rPlain));

        for (const [name, options] of [
            ["missing", {}],
            ["zero", { staleMs: 0 }],
            ["negative", { staleMs: -1 }],
            ["NaN", { staleMs: NaN }]
        ]) {
            let threw = false;
            try {
                await TournamentService.cancelForStrandedMatch(
                    fresh.matchId, { ...options, db: pool });
            } catch {
                threw = true;
            }
            check(`F5 staleMs ${name} throws`, threw);
        }

        check("F6 refusals moved no money anywhere in section F",
            JSON.stringify(await wallets(fresh.users)) ===
                JSON.stringify(lockedWallets(4)) &&
            JSON.stringify(await wallets(nullActivity.users)) ===
                JSON.stringify(lockedWallets(4)) &&
            JSON.stringify(await wallets(departed.users)) ===
                JSON.stringify(lockedWallets(4)));
    }

    // ========================================================
    section("H. live gameOver interlock: no cancellation");
    // ========================================================

    {
        const fx = await makeTournament({ label: "h" });

        const poolGames = new Map([[fx.matchId, {
            rules: { gameOver: true }
        }]]);

        const outcome = await service({ poolGames })
            .reconcileStrandedMatch(fx.matchId);

        check("H1 LIVE_GAME_OVER, tournament untouched",
            outcome.reason === ABANDONMENT.LIVE_GAME_OVER &&
            (await tournamentRow(fx.tournamentId)).status ===
                "IN_PROGRESS" &&
            JSON.stringify(await wallets(fx.users)) ===
                JSON.stringify(lockedWallets(4)),
            JSON.stringify(outcome));
    }

    // ========================================================
    section("G. source pins");
    // ========================================================

    {
        const server = await readFile(
            new URL("../server.js", import.meta.url), "utf8");
        const abandonment = await readFile(
            new URL("../services/MatchAbandonmentService.js",
                import.meta.url), "utf8");
        const tournament = await readFile(
            new URL("../services/TournamentService.js",
                import.meta.url), "utf8");

        // Same pin style as RestartBoardRestoreTest S1/S6: the
        // restore helper has exactly one production call site
        // (rehydrate) and startServer never calls it - no boot
        // scan was added by this wave.
        check("G1 no boot scan: one restore call site, none in " +
            "startServer",
            (server.match(
                /await restorePlayingMatchAfterRestart\(/g) || [])
                .length === 1 &&
            (() => {
                const startAt = server.indexOf(
                    "export function startServer(");
                const boot = startAt > -1
                    ? server.slice(startAt, startAt + 20000) : "";
                return boot.length > 0 &&
                    !boot.includes("restorePlayingMatchAfterRestart") &&
                    !boot.includes("doRestorePlayingMatch");
            })());

        check("G2 stranded routing present in both services",
            abandonment.includes("cancelForStrandedMatch") &&
            abandonment.includes("cancelStrandedTournament") &&
            tournament.includes(
                "static async cancelForStrandedMatch") &&
            tournament.includes('"NOT_STRANDED"') &&
            tournament.includes('"STRANDED_MATCH"'));

        const code = abandonment.split("\n").filter((line) => {
            const s = line.trim();
            return !s.startsWith("//") && !s.startsWith("*") &&
                !s.startsWith("/*");
        }).join("\n");

        check("G3 no money arithmetic added to " +
            "MatchAbandonmentService (orchestration only)",
            !/UPDATE\s+wallets/i.test(code) &&
            !/UPDATE\s+escrows|INSERT\s+INTO\s+escrows/i.test(code) &&
            !/INSERT\s+INTO\s+wallet_transactions/i.test(code) &&
            !/MATCH_WIN|MATCH_LOSS|MATCH_REFUND|MATCH_ENTRY/
                .test(code) &&
            !/\bUPDATE\b|\bINSERT\b|\bDELETE\b/i.test(code));

        const handlerAt = server.indexOf("onTournamentCancelled:");
        const payloadAt = handlerAt > -1
            ? server.indexOf("const payload = {", handlerAt) : -1;
        const payload = payloadAt > -1
            ? server.slice(payloadAt, payloadAt + 600) : "";

        check("G4 tournament:cancelled reason comes from the " +
            "result, identity only (no amounts)",
            payload.includes("result.cancellationReason") &&
            payload.includes('"BOTH_PLAYERS_ABANDONED"') &&
            !/refunded|amount|balance|escrow/i.test(payload),
            payload);

        check("G5 no new timer: still three setInterval sites",
            (server.match(/setInterval\(/g) || []).length === 3,
            String((server.match(/setInterval\(/g) || []).length));
    }

    check("Z1 unscoped sweep was never attempted",
        unscopedAttempts === 0);

} finally {

    let scratchCleanup = { dropped: false };
    let appPoolEndedBeforeDrop = null;

    const teardown = await runTeardownSteps([
        { name: "delete this suite's fixture rows", run: () => cleanup() },
        { name: "end the test pool", run: () => endPool(pool) },
        { name: "end the application pool", run: () => endPool(appPool) },
        {
            name: "drop the scratch database",
            run: async () => {
                appPoolEndedBeforeDrop = appPool.ended === true;
                if (scratch !== null) {
                    scratchCleanup =
                        await cleanupScratchDatabase(scratch);
                }
            }
        }
    ]);

    section("T. teardown");

    check("T1 the scratch database was dropped",
        scratchCleanup.dropped);

    check("T2 the application pool was closed BEFORE the drop",
        appPoolEndedBeforeDrop === true, `ended=${appPool.ended}`);

    check("T3 every teardown step completed",
        teardown.every((step) => step.ok),
        teardown.filter((step) => !step.ok)
            .map((step) => step.name).join(", "));

}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
