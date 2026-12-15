// ============================================================
// DURABLE PLAYING ABANDONMENT - POSTGRESQL INTEGRATION TEST
// ============================================================
//
// Exercises the REAL MatchAbandonmentService and the REAL
// MatchSettlementService against a REAL PostgreSQL database. The
// forfeit guard, the row locks and the concurrency assertions are
// only meaningful against genuine transactions, so nothing here
// is mocked except the clock-free bits noted below.
//
// ---- FIXTURE SAFETY ----
// This sweep MOVES MONEY. Every sweep below therefore goes
// through __reapOnlyTheseMatchIdsForTests(), which applies the
// SAME status + staleness predicate intersected with an explicit
// list of ids this run created. The scope can only remove
// candidates, never add them.
//
// The unscoped production sweeps are replaced by tripwires for
// the duration of this file: if any code path reaches them, the
// test fails instead of quietly forfeiting the developer's live
// matches.
//
// Pre-existing LOCKED escrows, the foreign match census, foreign
// wallet totals, foreign ledger rows and foreign left_at values
// are all snapshotted before the first fixture exists and
// compared afterwards.
//
// ---- staleness ----
// Fixtures backdate left_at rather than waiting 120 seconds, which
// is the only practical way to test a time-based sweep.
//
// ---- restart is MODELLED, not performed ----
// "poolGames is empty" is expressed by constructing the service
// with an empty Map. Actually restarting a server would touch
// live rows and bind a port; the injected dependency is exactly
// the state a restart produces.
//
// Run: node server/tests/MatchAbandonmentReaperTest.js

import "dotenv/config";

// ---- CP401: the scratch-database helper ----
//
// The services that reach server/config/database.js are NOT
// imported here. That module builds the shared pool at module
// load from the DB_NAME environment variable, so importing them
// before the redirect would bind that pool to whatever .env
// names - the production database. They are imported after the
// redirect, at the pool construction below.
import {
    checkCreateDatabasePermission,
    createScratchDatabase,
    dropScratchDatabase,
    migrateScratchDatabase,
    redirectProcessToScratch,
    scratchDatabaseName,
    scratchPool,
    scratchConnectionProof,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";
import { endPool, runTeardownSteps } from "./support/suiteTeardown.js";
import crypto from "node:crypto";

// Imported, not hard-coded: the terminal status a void writes is
// the implementation's to define, and asserting a literal here
// would let the two drift apart silently.
import { PLAYING_DISCONNECT_GRACE_MS }
    from "../net/PlayerDisconnectGrace.js";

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

const STAKE = 2000000;
const START_AVAILABLE = 10000000;
const POT = STAKE * 2;

// ---- 2026-12-13 re-baseline (fee decided 2026-12-06, Javed) ----
// The platform keeps 10% of every settled pot
// (shared/constants/PlatformFee.js: PLATFORM_FEE_BPS = 1000), so
// a forfeit pays the winner POT - PLATFORM_FEE, not the whole
// pot, and the fee is recorded in platform_fees (migration 037:
// player balances + platform_fees + escrows still equals every
// deposit). The old pins below asserted the whole pot and
// player-only conservation; both predate the fee.
const PLATFORM_FEE = 400000;
const PAYOUT = POT - PLATFORM_FEE;

const created = { users: [], matches: [] };

// ============================================================
// CP401: SCRATCH DATABASE FIRST, THEN THE APPLICATION
// ============================================================
//
// This suite used to build its pool from the DB_NAME environment
// variable directly. .env names the production database, and this
// suite WRITES. CP399's Tripwire A made that harmless by giving
// every suite a DB_NAME that is not a real database, but it also
// left this suite unable to reach a usable database at all.
//
// It now follows the pattern CP399 proved on
// MoneyIngressProviderDispatchTest: create a scratch database,
// redirect, and only THEN import the services that reach the
// shared pool. The pool is built for the scratch database BY
// NAME, so the environment variable is not read here any more.
//
// Every assertion, fixture and cleanup step below is unchanged.
// The reachability gate that follows is kept too - it now proves
// the SCRATCH database is reachable.

let scratch = null;

{
    const permission = await checkCreateDatabasePermission();

    if (!permission.ok) {
        console.log("\nDURABLE PLAYING ABANDONMENT\n");
        console.log(`  SKIPPED - ${permission.reason}`);
        console.log(
            "  These tests require a live database. They have NOT "
            + "been executed.\n"
        );
        process.exit(2);
    }

    scratch = scratchDatabaseName();

    await createScratchDatabase(scratch);

    // ---- CP402: DO NOT ORPHAN THE SCRATCH DATABASE ----
    //
    // The main run below is already wrapped in try/finally, so a
    // failing assertion always drops the scratch database. The
    // BOOTSTRAP was not: a migration or redirect failure between
    // CREATE and that try would have left an
    // 8ball_integration_<pid>_<ts> database behind on every
    // attempt.
    //
    // PaymentEventIngestionTest guards exactly this window, and
    // this now matches it.
    try {

        await migrateScratchDatabase(scratch);

        // Only now may DB_NAME name a usable database.
        redirectProcessToScratch(scratch);

    } catch (error) {

        await cleanupScratchDatabase(scratch);
        throw error;

    }

    console.log(`  scratch database : ${scratch}`);
    console.log("  production       : REFUSED");
}

// CP534V: from here to the main try a throw or an exit would
// orphan the scratch database, so every step cleans it up first.
const bootstrapFailed = async (error) => {
    await cleanupScratchDatabase(scratch);
    throw error;
};

// CP534X.5: the APPLICATION pool - config/database.js's default
// export. service() below builds MatchAbandonmentService with no db,
// so it falls back to this pool, and MatchSettlementService.settleMatch
// connects through it too. Taken first, right after the redirect, so
// it is built from the redirected DB_* and is in hand for the finally;
// left open, the drop's backend termination would kill its idle
// clients (57P01), as CP534X.3 saw in TurnTimeoutTest.
const appPool = (await import("../config/database.js")
    .catch(bootstrapFailed)).default;

const pool = await (async () => scratchPool(scratch))()
    .catch(bootstrapFailed);

// ---- IMPORTED AFTER THE REDIRECT ----
const {
    default: MatchAbandonmentService,
    ABANDONMENT,
    PLAYING_RECONCILIATION_BOOT_GRACE_MS
} = await import("../services/MatchAbandonmentService.js").catch(bootstrapFailed);

const { default: MatchSettlementService } =
    await import("../services/MatchSettlementService.js").catch(bootstrapFailed);

// Imported, not hard-coded: the terminal status a void writes
// is the implementation's to define, and asserting a literal
// here would let the two drift apart silently.
// VOID_RESULT for the same reason: the refusal reason a void
// returns is the implementation's to name, and 26V2 below compares
// against that constant rather than a literal.
const { VOID_STATUS, VOID_RESULT } =
    await import("../services/MatchVoidService.js").catch(bootstrapFailed);


try {
    await pool.query("SELECT 1");
} catch (error) {
    console.log("\nDURABLE PLAYING ABANDONMENT\n");
    console.log(
        "  SKIPPED - PostgreSQL unreachable " +
        `(${error.code || error.message})`
    );
    console.log(
        "  These tests require a live database. They have NOT " +
        "been executed.\n"
    );
    await pool.end().catch(() => {});
    await cleanupScratchDatabase(scratch);
    process.exit(2);
}

// ------------------------------------------------------------
// UNSCOPED SWEEP TRIPWIRES
// ------------------------------------------------------------

let unscopedAttempts = 0;

function tripwire(name) {
    return function () {
        unscopedAttempts += 1;
        throw new Error(
            `unscoped ${name}() called from the isolated ` +
            "abandonment test - refused"
        );
    };
}

MatchAbandonmentService.prototype.reapAbandonedMatches =
    tripwire("reapAbandonedMatches");

MatchAbandonmentService.prototype.reconcilePlayingMatches =
    tripwire("reconcilePlayingMatches");

// ------------------------------------------------------------

/**
 * users.username is varchar(30). Short-tag scheme, identical to
 * the corrected WaitingMatchReaperTest.
 *   "a11c_" (5) + label (<=6) + "_" (1) + 12 = <= 24 chars
 */
async function makeUser(label) {

    const id = crypto.randomUUID();

    const shortLabel = String(label).slice(0, 6);
    const unique = id.replace(/-/g, "").slice(0, 12);

    const tag = `a11c_${shortLabel}_${unique}`;
    const email = `${unique}@t.invalid`;

    if (tag.length > 30 || email.length > 30) {
        throw new Error(
            `fixture tag too long: "${tag}" (${tag.length}) / ` +
            `"${email}" (${email.length})`
        );
    }

    await pool.query(
        `INSERT INTO users (id, username, email, password_hash)
         VALUES ($1, $2, $3, $4)`,
        [id, tag, email, "x"]
    );

    await pool.query(
        `INSERT INTO wallets
             (user_id, available_balance, locked_balance)
         VALUES ($1, $2, 0)`,
        [id, START_AVAILABLE]
    );

    created.users.push(id);

    return id;

}

/**
 * A two-player paid match with real locked stakes and LOCKED
 * escrows.
 *
 * @param {object[]} seats - [{userId, leftAtMinutesAgo|null}]
 */
async function makeMatch(status, seats) {

    const matchId = crypto.randomUUID();

    await pool.query(
        `INSERT INTO matches
             (id, mode, entry_fee, pot_amount, status,
              created_at, started_at)
         VALUES ($1, '1V1', $2, $3, $4,
                 NOW() - INTERVAL '20 minutes',
                 NOW() - INTERVAL '15 minutes')`,
        [matchId, STAKE, STAKE * seats.length, status]
    );

    created.matches.push(matchId);

    let seat = 1;

    for (const s of seats) {

        await pool.query(
            `INSERT INTO match_players
                 (match_id, user_id, seat_number, status, left_at)
             VALUES ($1, $2, $3, 'PLAYING',
                     CASE WHEN $4::text IS NULL THEN NULL
                          ELSE NOW() - ($4 || ' seconds')::interval
                     END)`,
            [
                matchId, s.userId, seat,
                s.leftSecondsAgo === undefined ||
                s.leftSecondsAgo === null
                    ? null
                    : String(s.leftSecondsAgo)
            ]
        );

        seat += 1;

        await pool.query(
            `UPDATE wallets
             SET available_balance = available_balance - $1,
                 locked_balance = locked_balance + $1
             WHERE user_id = $2`,
            [STAKE, s.userId]
        );

        await pool.query(
            `INSERT INTO escrows (match_id, user_id, amount, status)
             VALUES ($1, $2, $3, 'LOCKED')`,
            [matchId, s.userId, STAKE]
        );

    }

    return matchId;

}

/** Comfortably past the 90 second grace. */
const STALE_SECONDS = (PLAYING_DISCONNECT_GRACE_MS / 1000) + 60;
const FRESH_SECONDS = 5;

async function wallet(userId) {
    const r = await pool.query(
        `SELECT available_balance, locked_balance
         FROM wallets WHERE user_id = $1`, [userId]);
    return {
        available: Number(r.rows[0].available_balance),
        locked: Number(r.rows[0].locked_balance)
    };
}

async function matchRow(id) {
    const r = await pool.query(
        `SELECT status, winner_id, finished_at
         FROM matches WHERE id = $1`, [id]);
    return r.rows[0] || null;
}

async function escrows(id) {
    const r = await pool.query(
        `SELECT user_id, status FROM escrows
         WHERE match_id = $1 ORDER BY user_id`, [id]);
    return r.rows;
}

async function ledger(matchId) {
    const r = await pool.query(
        `SELECT user_id, type, amount FROM wallet_transactions
         WHERE reference_id = $1 ORDER BY type, user_id`,
        [matchId]);
    return r.rows;
}

// The platform's share of one settled match, from the audit
// table the settlement writes (MatchSettlementService, migration
// 037). 0 when the match was voided/refunded rather than settled.
async function platformFeeFor(matchId) {
    const r = await pool.query(
        `SELECT COALESCE(SUM(fee_units), 0)::bigint AS n
         FROM platform_fees
         WHERE source_kind = 'MATCH' AND source_id = $1`,
        [matchId]);
    return BigInt(r.rows[0].n);
}

async function leftAt(matchId, userId) {
    const r = await pool.query(
        `SELECT left_at FROM match_players
         WHERE match_id = $1 AND user_id = $2`,
        [matchId, userId]);
    return r.rows.length ? r.rows[0].left_at : undefined;
}

const others = () =>
    created.matches.length ? created.matches : [crypto.randomUUID()];

const otherUsers = () =>
    created.users.length ? created.users : [crypto.randomUUID()];

async function foreignLocked() {
    const r = await pool.query(
        `SELECT COUNT(*)::int AS n,
                COALESCE(SUM(amount),0)::bigint AS total
         FROM escrows
         WHERE status = 'LOCKED' AND match_id <> ALL($1::uuid[])`,
        [others()]);
    return `${r.rows[0].n}/${r.rows[0].total}`;
}

async function foreignCensus() {
    const r = await pool.query(
        `SELECT status, COUNT(*)::int AS n FROM matches
         WHERE id <> ALL($1::uuid[])
         GROUP BY status ORDER BY status`, [others()]);
    return JSON.stringify(r.rows);
}

async function foreignWallets() {
    const r = await pool.query(
        `SELECT COALESCE(SUM(available_balance),0)::bigint AS a,
                COALESCE(SUM(locked_balance),0)::bigint AS l
         FROM wallets WHERE user_id <> ALL($1::uuid[])`,
        [otherUsers()]);
    return `${r.rows[0].a}/${r.rows[0].l}`;
}

async function foreignLedger() {
    const r = await pool.query(
        `SELECT COUNT(*)::int AS n FROM wallet_transactions
         WHERE reference_id <> ALL($1::uuid[])`, [others()]);
    return r.rows[0].n;
}

async function foreignLeftAt() {
    const r = await pool.query(
        `SELECT COUNT(*)::int AS n FROM match_players
         WHERE left_at IS NOT NULL
         AND match_id <> ALL($1::uuid[])`, [others()]);
    return r.rows[0].n;
}

async function negativeLocked() {
    const r = await pool.query(
        "SELECT COUNT(*)::int AS n FROM wallets " +
        "WHERE locked_balance < 0");
    return r.rows[0].n;
}

/**
 * A service instance with an EMPTY poolGames - i.e. exactly the
 * state a process restart produces.
 */
function service({
    poolGames = new Map(),
    bootedAgo = PLAYING_RECONCILIATION_BOOT_GRACE_MS + 1000,
    settleMatch
} = {}) {

    const now = Date.now();

    const svc = new MatchAbandonmentService({
        poolGames,
        ...(settleMatch ? { settleMatch } : {})
    });

    svc.bootedAt = now - bootedAgo;

    return svc;

}

const reap = (svc, ids) =>
    svc.__reapOnlyTheseMatchIdsForTests(ids);

async function cleanup() {
    for (const m of created.matches) {
        await pool.query(
            "DELETE FROM wallet_transactions WHERE reference_id=$1",
            [m]).catch(() => {});
        await pool.query(
            "DELETE FROM escrows WHERE match_id = $1", [m])
            .catch(() => {});
        await pool.query(
            "DELETE FROM match_players WHERE match_id = $1", [m])
            .catch(() => {});
        await pool.query("DELETE FROM matches WHERE id = $1", [m])
            .catch(() => {});
    }
    for (const u of created.users) {
        await pool.query(
            "DELETE FROM wallet_transactions WHERE user_id = $1",
            [u]).catch(() => {});
        await pool.query("DELETE FROM wallets WHERE user_id=$1", [u])
            .catch(() => {});
        await pool.query("DELETE FROM users WHERE id = $1", [u])
            .catch(() => {});
    }
}

console.log("\nDURABLE PLAYING ABANDONMENT (PostgreSQL)\n");

const snap = {
    locked: await foreignLocked().catch(bootstrapFailed),
    census: await foreignCensus().catch(bootstrapFailed),
    wallets: await foreignWallets().catch(bootstrapFailed),
    ledger: await foreignLedger().catch(bootstrapFailed),
    leftAt: await foreignLeftAt().catch(bootstrapFailed)
};

console.log(
    `  (pre-existing LOCKED escrows: ${snap.locked}, ` +
    `foreign left_at rows: ${snap.leftAt})\n`
);

try {

    // ========================================================
    section("0. both pools are on the scratch database");
    // ========================================================
    //
    // CP534X.5: before any behaviour. The reachability gate above
    // only ever asked the TEST pool; the services and settlement
    // write through the application pool.
    {
        const testProof = await scratchConnectionProof(pool, scratch);

        check("0a this test's pool is on the disposable scratch database",
            testProof.ok, testProof.problems.join("; "));

        const appProof = await scratchConnectionProof(appPool, scratch);

        check("0b the APPLICATION pool is on the same disposable " +
            "scratch database", appProof.ok, appProof.problems.join("; "));

        if (!testProof.ok || !appProof.ok) {
            throw new Error(
                "REFUSING TO CONTINUE: a pool is not on the scratch database.");
        }
    }

    // ========================================================
    section("1-9. a stale abandonment is forfeited");
    // ========================================================

    {
        const a = await makeUser("gone");
        const b = await makeUser("stayed");

        const matchId = await makeMatch("PLAYING", [
            { userId: a, leftSecondsAgo: STALE_SECONDS },
            { userId: b }
        ]);

        const beforeA = await wallet(a);
        const beforeB = await wallet(b);

        const summary = await reap(service(), [matchId]);

        check("1  exactly one settlement",
            summary.settled === 1 && summary.examined === 1 &&
            summary.failed === 0,
            JSON.stringify(summary));

        const afterA = await wallet(a);
        const afterB = await wallet(b);

        // Re-baselined 2026-12-13 (fee decided 2026-12-06): the
        // present player receives the pot less the 10% fee.
        check("2  the PRESENT player receives the pot less the fee",
            afterB.available === beforeB.available + PAYOUT &&
            afterB.locked === beforeB.locked - STAKE,
            `${beforeB.available}/${beforeB.locked} -> ` +
            `${afterB.available}/${afterB.locked}`);

        check("3a the ABSENT player's available is unchanged",
            afterA.available === beforeA.available,
            `${beforeA.available} -> ${afterA.available}`);

        check("3b their locked stake is released to the pot",
            afterA.locked === beforeA.locked - STAKE);

        check("4  both escrows SETTLED",
            (await escrows(matchId))
                .every((e) => e.status === "SETTLED"));

        const m = await matchRow(matchId);

        check("5  match FINISHED", m.status === "FINISHED");
        check("6  winner_id is the player who stayed",
            m.winner_id === b, String(m.winner_id));
        check("7  finished_at populated", m.finished_at !== null);

        const rows = await ledger(matchId);

        // Re-baselined 2026-12-13 (fee decided 2026-12-06): the
        // MATCH_WIN is the pot less the 10% fee.
        check("8  exactly one MATCH_WIN, pot less the fee, to the winner",
            rows.filter((r) =>
                r.type === "MATCH_WIN" && r.user_id === b &&
                Number(r.amount) === PAYOUT).length === 1,
            JSON.stringify(rows));

        check("9  exactly one MATCH_LOSS, amount 0, to the loser",
            rows.filter((r) =>
                r.type === "MATCH_LOSS" && r.user_id === a &&
                Number(r.amount) === 0).length === 1,
            JSON.stringify(rows));

        check("9b no other ledger rows for this match",
            rows.length === 2, JSON.stringify(rows));
    }

    // ========================================================
    section("10-16. non-candidates are left alone");
    // ========================================================
    //
    // Every fixture below is NAMED in the scope. Only the real
    // predicate protects them.

    {
        const cases = [
            ["fresh left_at", "PLAYING", FRESH_SECONDS],
            ["left_at NULL", "PLAYING", null],
            ["WAITING", "WAITING", STALE_SECONDS],
            ["CANCELLED", "CANCELLED", STALE_SECONDS],
            ["FINISHED", "FINISHED", STALE_SECONDS]
        ];

        for (const [label, status, secs] of cases) {

            const a = await makeUser(label.slice(0, 6));
            const b = await makeUser("opp");

            const matchId = await makeMatch(status, [
                { userId: a, leftSecondsAgo: secs },
                { userId: b }
            ]);

            const beforeA = await wallet(a);
            const beforeB = await wallet(b);

            const summary = await reap(service(), [matchId]);

            check(`10 ${label}: nothing settled`,
                summary.settled === 0,
                JSON.stringify(summary));

            check(`10b ${label}: no money moved`,
                JSON.stringify(await wallet(a)) ===
                    JSON.stringify(beforeA) &&
                JSON.stringify(await wallet(b)) ===
                    JSON.stringify(beforeB));

            check(`10c ${label}: escrows still LOCKED`,
                (await escrows(matchId))
                    .every((e) => e.status === "LOCKED"));

            check(`10d ${label}: status unchanged`,
                (await matchRow(matchId)).status === status);

            check(`10e ${label}: no ledger rows`,
                (await ledger(matchId)).length === 0);

        }
    }

    {
        const svc = service();

        const r = await svc.reconcileMatch(crypto.randomUUID());

        check("15 a missing match is a controlled NOT_FOUND",
            r.reason === ABANDONMENT.NOT_FOUND);
    }

    {
        // A user who is not in the match cannot be made the loser
        // even by naming them directly to settlement.
        const a = await makeUser("inA");
        const b = await makeUser("inB");
        const outsider = await makeUser("outsdr");

        const matchId = await makeMatch("PLAYING", [
            { userId: a, leftSecondsAgo: STALE_SECONDS },
            { userId: b }
        ]);

        let message = null;

        try {
            await MatchSettlementService.settleMatch(matchId, b, {
                requireAbandonedBy: {
                    userId: outsider,
                    graceMs: PLAYING_DISCONNECT_GRACE_MS
                }
            });
        } catch (error) {
            message = error.message;
        }

        check("16 a non-participant cannot be named the loser",
            typeof message === "string" &&
            /not a participant/i.test(message),
            String(message));

        check("16b nothing moved",
            (await escrows(matchId))
                .every((e) => e.status === "LOCKED") &&
            (await matchRow(matchId)).status === "PLAYING");

        // ...and the winner cannot be the abandoning player.
        let selfPay = null;

        try {
            await MatchSettlementService.settleMatch(matchId, a, {
                requireAbandonedBy: {
                    userId: a,
                    graceMs: PLAYING_DISCONNECT_GRACE_MS
                }
            });
        } catch (error) {
            selfPay = error.message;
        }

        check("16c the abandoning player cannot be paid",
            typeof selfPay === "string" &&
            /abandoned it/i.test(selfPay),
            String(selfPay));
    }

    // ========================================================
    section("17-18. reconnect wins the race");
    // ========================================================

    {
        const a = await makeUser("backA");
        const b = await makeUser("backB");

        const matchId = await makeMatch("PLAYING", [
            { userId: a, leftSecondsAgo: STALE_SECONDS },
            { userId: b }
        ]);

        const beforeA = await wallet(a);

        // What pool:syncState does on reconnect.
        await pool.query(
            `UPDATE match_players SET left_at = NULL
             WHERE match_id = $1 AND user_id = $2`,
            [matchId, a]);

        const summary = await reap(service(), [matchId]);

        check("17 a cleared left_at removes the candidate",
            summary.settled === 0 && summary.examined === 0,
            JSON.stringify(summary));

        check("17b no money moved",
            JSON.stringify(await wallet(a)) ===
                JSON.stringify(beforeA) &&
            (await matchRow(matchId)).status === "PLAYING");
    }

    {
        // THE race: discovery sees stale, the player reconnects,
        // and settlement is attempted anyway. The guard inside
        // settleMatch's own transaction must refuse.
        const a = await makeUser("raceA");
        const b = await makeUser("raceB");

        const matchId = await makeMatch("PLAYING", [
            { userId: a, leftSecondsAgo: STALE_SECONDS },
            { userId: b }
        ]);

        const svc = service();

        // Discover FIRST, while the row is genuinely stale.
        const candidates =
            await svc.findAbandonedMatches([matchId]);

        check("18a discovery found it while stale",
            candidates.length === 1);

        // Now the player comes back.
        await pool.query(
            `UPDATE match_players SET left_at = NULL
             WHERE match_id = $1 AND user_id = $2`,
            [matchId, a]);

        const beforeB = await wallet(b);

        const result = await svc.reconcileMatch(matchId);

        check("18 a stale discovery result CANNOT settle",
            result.reason !== ABANDONMENT.SETTLED,
            JSON.stringify(result));

        check("18b the opponent was not paid",
            JSON.stringify(await wallet(b)) ===
                JSON.stringify(beforeB));

        check("18c escrows still LOCKED, match still PLAYING",
            (await escrows(matchId))
                .every((e) => e.status === "LOCKED") &&
            (await matchRow(matchId)).status === "PLAYING");
    }

    // ========================================================
    section("19-20. concurrency");
    // ========================================================

    {
        const a = await makeUser("concA");
        const b = await makeUser("concB");

        const matchId = await makeMatch("PLAYING", [
            { userId: a, leftSecondsAgo: STALE_SECONDS },
            { userId: b }
        ]);

        const beforeB = await wallet(b);

        // Three sweeps plus a direct settlement, all at once -
        // the durable reaper racing the in-memory timer.
        const results = await Promise.allSettled([
            reap(service(), [matchId]),
            reap(service(), [matchId]),
            reap(service(), [matchId]),
            MatchSettlementService.settleMatch(matchId, b)
        ]);

        const afterB = await wallet(b);

        // Re-baselined 2026-12-13 (fee decided 2026-12-06).
        check("19 exactly one payout despite four attempts",
            afterB.available === beforeB.available + PAYOUT,
            `${beforeB.available} -> ${afterB.available}`);

        check("20a exactly one MATCH_WIN",
            (await ledger(matchId))
                .filter((r) => r.type === "MATCH_WIN")
                .length === 1);

        check("20b exactly one MATCH_LOSS",
            (await ledger(matchId))
                .filter((r) => r.type === "MATCH_LOSS")
                .length === 1);

        check("20c exactly two SETTLED escrows",
            (await escrows(matchId))
                .filter((e) => e.status === "SETTLED")
                .length === 2);

        check("20d no negative locked balances anywhere",
            (await negativeLocked()) === 0);

        check("20e no attempt crashed the process",
            results.length === 4);
    }

    // ========================================================
    section("21-22. failure rolls back and is recoverable");
    // ========================================================

    {
        const a = await makeUser("rbA");
        const b = await makeUser("rbB");

        const matchId = await makeMatch("PLAYING", [
            { userId: a, leftSecondsAgo: STALE_SECONDS },
            { userId: b }
        ]);

        const beforeA = await wallet(a);
        const beforeB = await wallet(b);

        const svc = service({
            settleMatch: async () => {
                throw new Error("forced settlement fault");
            }
        });

        const summary = await reap(svc, [matchId]);

        check("21a the sweep records a failure",
            summary.failed === 1 && summary.settled === 0,
            JSON.stringify(summary));

        check("21b balances UNCHANGED",
            JSON.stringify(await wallet(a)) ===
                JSON.stringify(beforeA) &&
            JSON.stringify(await wallet(b)) ===
                JSON.stringify(beforeB));

        check("21c escrows still LOCKED",
            (await escrows(matchId))
                .every((e) => e.status === "LOCKED"));

        check("21d match still PLAYING, no winner",
            (await matchRow(matchId)).status === "PLAYING" &&
            (await matchRow(matchId)).winner_id === null);

        check("21e no ledger rows",
            (await ledger(matchId)).length === 0);

        // A failure must not poison the match.
        const clean = await reap(service(), [matchId]);

        // Re-baselined 2026-12-13 (fee decided 2026-12-06).
        check("22 the next clean sweep recovers it",
            clean.settled === 1 &&
            (await matchRow(matchId)).status === "FINISHED" &&
            (await wallet(b)).available ===
                beforeB.available + PAYOUT,
            JSON.stringify(clean));
    }

    // ========================================================
    section("23-26. BOTH players stale -> VOID + REFUND BOTH");
    // ========================================================
    //
    // This section previously asserted the OPPOSITE: that a
    // double abandonment was refused and left PLAYING with both
    // escrows LOCKED. That was correct for 17.11c, where no
    // product policy existed and inventing a winner from
    // disconnect order would have been worse than doing nothing.
    //
    // 17.11d made the decision - VOID + REFUND BOTH - and
    // implemented it in MatchVoidService. These assertions are
    // rewritten to the new behaviour rather than relaxed: there
    // are now MORE of them, and every one of the old safety
    // properties that still applies (no winner invented, no
    // MATCH_WIN, no MATCH_LOSS, no double refund) is still
    // asserted below.
    //
    // The end-to-end void transaction is covered in depth by
    // DoubleAbandonmentTest. What THIS section proves is the
    // narrower thing it is responsible for: that the durable
    // sweep routes a double abandonment to the void rather than
    // to a forfeit.

    {
        const a = await makeUser("bothA");
        const b = await makeUser("bothB");

        const matchId = await makeMatch("PLAYING", [
            { userId: a, leftSecondsAgo: STALE_SECONDS },
            { userId: b, leftSecondsAgo: STALE_SECONDS - 10 }
        ]);

        const beforeA = await wallet(a);
        const beforeB = await wallet(b);

        const summary = await reap(service(), [matchId]);

        // ---- A. the sweep routed it to the void ----
        check("23a NO settlement when both abandoned",
            summary.settled === 0,
            JSON.stringify(summary));

        check("23b exactly one void",
            summary.voided === 1,
            JSON.stringify(summary));

        check("23c no failures",
            summary.failed === 0,
            JSON.stringify(summary));

        check("23d the outcome is VOIDED, not BOTH_ABANDONED",
            summary.outcomes[0].reason === ABANDONMENT.VOIDED,
            JSON.stringify(summary.outcomes[0]));

        check("23e both players are named in the outcome",
            summary.outcomes[0].refundedCount === 2 &&
            (summary.outcomes[0].players || []).length === 2,
            JSON.stringify(summary.outcomes[0]));

        // ---- B. both stakes returned ----
        const afterA = await wallet(a);
        const afterB = await wallet(b);

        check("24a player A got their exact stake back",
            afterA.available === beforeA.available + STAKE &&
            afterA.locked === beforeA.locked - STAKE,
            `${beforeA.available}/${beforeA.locked} -> ` +
            `${afterA.available}/${afterA.locked}`);

        check("24b player B got their exact stake back",
            afterB.available === beforeB.available + STAKE &&
            afterB.locked === beforeB.locked - STAKE,
            `${beforeB.available}/${beforeB.locked} -> ` +
            `${afterB.available}/${afterB.locked}`);

        // Strengthened 2026-12-13 with the fee: a void pays no
        // winner, so neither player may gain the payout either.
        check("24c neither player gained the pot",
            afterA.available !== beforeA.available + POT &&
            afterB.available !== beforeB.available + POT &&
            afterA.available !== beforeA.available + PAYOUT &&
            afterB.available !== beforeB.available + PAYOUT,
            "a void returns stakes; it does not pay a winner");

        // ---- C. escrows ----
        const esc = await escrows(matchId);

        check("24d both escrows REFUNDED",
            esc.length === 2 &&
            esc.every((e) => e.status === "REFUNDED"),
            JSON.stringify(esc));

        // ---- D/E. ledger ----
        const rows = await ledger(matchId);

        check("25a exactly two MATCH_REFUND rows",
            rows.filter((r) => r.type === "MATCH_REFUND")
                .length === 2,
            JSON.stringify(rows));

        check("25b one per player, no duplicates",
            new Set(
                rows.filter((r) => r.type === "MATCH_REFUND")
                    .map((r) => r.user_id)
            ).size === 2,
            JSON.stringify(rows));

        check("25c each refund is POSITIVE and equals the stake",
            rows.filter((r) => r.type === "MATCH_REFUND")
                .every((r) => Number(r.amount) === STAKE &&
                    Number(r.amount) > 0),
            JSON.stringify(rows));

        // ---- F/G. no win/loss vocabulary on a void ----
        check("25d NO MATCH_WIN row",
            rows.filter((r) => r.type === "MATCH_WIN")
                .length === 0,
            JSON.stringify(rows));

        check("25e NO MATCH_LOSS row",
            rows.filter((r) => r.type === "MATCH_LOSS")
                .length === 0,
            JSON.stringify(rows));

        check("25f no other ledger rows at all",
            rows.length === 2, JSON.stringify(rows));

        // ---- H/I/J. the match row ----
        const m = await matchRow(matchId);

        check("26a no winner was invented from disconnect order",
            m.winner_id === null,
            "a policy nobody chose must not be applied");

        // The terminal value is read from the implementation, not
        // hard-coded here, so the two cannot drift.
        check(`26b match is terminal (${VOID_STATUS})`,
            m.status === VOID_STATUS,
            `${m.status} !== ${VOID_STATUS}`);

        check("26c match is no longer PLAYING",
            m.status !== "PLAYING");

        check("26d finished_at populated",
            m.finished_at !== null);

        check("26e no money is left locked for this match",
            afterA.locked === beforeA.locked - STAKE &&
            afterB.locked === beforeB.locked - STAKE);

        // ---- K/L/M. repeated sweeps must not refund again ----
        const second = await reap(service(), [matchId]);
        const third = await reap(service(), [matchId]);

        check("26f a voided match is no longer a candidate",
            second.examined === 0 && third.examined === 0 &&
            second.voided === 0 && third.voided === 0,
            JSON.stringify({ second, third }));

        check("26g repeated sweeps do NOT refund again",
            JSON.stringify(await wallet(a)) ===
                JSON.stringify(afterA) &&
            JSON.stringify(await wallet(b)) ===
                JSON.stringify(afterB),
            "wallet balances must be identical to the first void");

        check("26h no duplicate MATCH_REFUND rows",
            (await ledger(matchId))
                .filter((r) => r.type === "MATCH_REFUND")
                .length === 2,
            JSON.stringify(await ledger(matchId)));

        check("26i still terminal, still no winner",
            (await matchRow(matchId)).status === VOID_STATUS &&
            (await matchRow(matchId)).winner_id === null);

        check("26j escrows stay REFUNDED",
            (await escrows(matchId))
                .every((e) => e.status === "REFUNDED"));

        check("26k no negative locked balance",
            (await negativeLocked()) === 0);
    }

    {
        // ---- CHANGED IN CP536 (deliberately) ----
        //
        // One seat stale, the other gone five seconds ago. BOTH
        // have left_at set, and the CP536 decision is "are both
        // players disconnected NOW", not "have both grace periods
        // expired". So this is the BOTH_ABANDONED void and refund,
        // never a payout to a player who is also absent.
        //
        // This case used to assert a FORFEIT to b. The genuine
        // forfeit boundary - one seat departed, the other with
        // left_at NULL - is 26P-26T2 below, which is the coverage
        // this fixture used to stand in for and no longer can.
        const a = await makeUser("mixdA");
        const b = await makeUser("mixdB");

        const matchId = await makeMatch("PLAYING", [
            { userId: a, leftSecondsAgo: STALE_SECONDS },
            { userId: b, leftSecondsAgo: FRESH_SECONDS }
        ]);

        const beforeA = await wallet(a);
        const beforeB = await wallet(b);

        const summary = await reap(service(), [matchId]);

        check("26L both seats departed is a VOID, not a forfeit",
            summary.voided === 1 && summary.settled === 0,
            JSON.stringify(summary));

        check("26L2 ...recorded as the VOIDED outcome",
            summary.outcomes.length === 1 &&
            summary.outcomes[0].reason === ABANDONMENT.VOIDED,
            JSON.stringify(summary.outcomes));

        const afterA = await wallet(a);
        const afterB = await wallet(b);

        check("26M each player gets their OWN stake back - " +
            "nobody is paid the pot",
            afterA.available === beforeA.available + STAKE &&
            afterB.available === beforeB.available + STAKE,
            JSON.stringify({ beforeA, afterA, beforeB, afterB }));

        // Read from the OUTCOME, not the summary root: the sweep
        // summary counts matches, and the refund figures belong to
        // the void that actually moved the money.
        check("26M2 the void reports two refunds totalling the pot",
            summary.outcomes[0].refundedCount === 2 &&
            Number(summary.outcomes[0].refundedAmount) === POT,
            JSON.stringify(summary.outcomes[0]));

        const m = await matchRow(matchId);

        check("26M3 no winner is declared",
            m.winner_id === null,
            "a player who had also left must not be paid");

        check(`26N voided and terminal (${VOID_STATUS})`,
            m.status === VOID_STATUS && m.finished_at !== null,
            `${m.status} / ${m.finished_at}`);

        const esc = await escrows(matchId);

        check("26N2 both escrows REFUNDED, none SETTLED",
            esc.length === 2 &&
            esc.every((e) => e.status === "REFUNDED"),
            JSON.stringify(esc));

        const rows = await ledger(matchId);

        check("26N3 two MATCH_REFUND rows and no win/loss rows",
            rows.filter((r) => r.type === "MATCH_REFUND")
                .length === 2 &&
            rows.filter((r) => r.type === "MATCH_REFUND")
                .every((r) => Number(r.amount) === STAKE) &&
            rows.filter((r) => r.type === "MATCH_WIN").length === 0 &&
            rows.filter((r) => r.type === "MATCH_LOSS").length === 0 &&
            rows.length === 2,
            JSON.stringify(rows));

        check("26N4 no money is left locked for this match",
            afterA.locked === beforeA.locked - STAKE &&
            afterB.locked === beforeB.locked - STAKE,
            JSON.stringify({ beforeA, afterA, beforeB, afterB }));

        check("26N5 no negative locked balance",
            (await negativeLocked()) === 0);

        // ---- repeated sweeps must not refund again ----
        const again = await reap(service(), [matchId]);

        check("26N6 a voided match is no longer a candidate",
            again.examined === 0 && again.voided === 0,
            JSON.stringify(again));

        check("26N7 repeated sweeps do NOT refund again",
            JSON.stringify(await wallet(a)) ===
                JSON.stringify(afterA) &&
            JSON.stringify(await wallet(b)) ===
                JSON.stringify(afterB) &&
            (await ledger(matchId))
                .filter((r) => r.type === "MATCH_REFUND")
                .length === 2,
            "a second sweep must move no money");
    }

    {
        // ---- THE GENUINE ONE-SIDED FORFEIT (CP536 boundary) ----
        //
        // One seat departed and stale, the other with left_at
        // NULL - actually present, not merely recently gone. This
        // is the only shape in this suite that reaches the forfeit
        // branch, and it is the coverage 26L lost to CP536.
        const a = await makeUser("ffitA");
        const b = await makeUser("ffitB");

        const matchId = await makeMatch("PLAYING", [
            { userId: a, leftSecondsAgo: STALE_SECONDS },
            { userId: b, leftSecondsAgo: null }
        ]);

        check("26P0 the fixture really is one-sided",
            (await leftAt(matchId, b)) === null,
            "b must have left_at NULL or this is not a forfeit");

        const beforeA = await wallet(a);
        const beforeB = await wallet(b);

        const summary = await reap(service(), [matchId]);

        check("26P one stale seat + one PRESENT seat is a FORFEIT",
            summary.settled === 1 && summary.voided === 0,
            JSON.stringify(summary));

        check("26P2 ...recorded as SETTLED, naming both seats",
            summary.outcomes.length === 1 &&
            summary.outcomes[0].reason === ABANDONMENT.SETTLED &&
            summary.outcomes[0].winnerId === b &&
            summary.outcomes[0].loserId === a,
            JSON.stringify(summary.outcomes));

        const afterA = await wallet(a);
        const afterB = await wallet(b);
        const m = await matchRow(matchId);

        // Re-baselined 2026-12-13 (fee decided 2026-12-06).
        check("26Q the present player wins and is paid the pot less the fee",
            m.winner_id === b &&
            afterB.available === beforeB.available + PAYOUT,
            JSON.stringify({ beforeB, afterB, winner: m.winner_id }));

        check("26Q2 the departed player is paid nothing",
            afterA.available === beforeA.available,
            JSON.stringify({ beforeA, afterA }));

        check("26R the match is FINISHED, not voided",
            m.status === "FINISHED" &&
            m.status !== VOID_STATUS &&
            m.finished_at !== null,
            `${m.status} / ${m.finished_at}`);

        const esc = await escrows(matchId);

        check("26S both escrows SETTLED, neither REFUNDED",
            esc.length === 2 &&
            esc.every((e) => e.status === "SETTLED"),
            JSON.stringify(esc));

        check("26S2 a forfeit outcome carries no refund counters",
            !("refundedCount" in summary.outcomes[0]) &&
            !("refundedAmount" in summary.outcomes[0]),
            JSON.stringify(summary.outcomes[0]));

        const rows = await ledger(matchId);

        // The MATCH_WIN amount is deliberately NOT asserted: it is
        // settlement's to define and this suite has never pinned
        // it. The SHAPE is what this case is about - a win and a
        // loss were written, and no refund was.
        check("26T a win and a loss were written, and no refund",
            rows.filter((r) => r.type === "MATCH_REFUND")
                .length === 0 &&
            rows.filter((r) => r.type === "MATCH_WIN" &&
                r.user_id === b).length === 1 &&
            rows.filter((r) => r.type === "MATCH_LOSS" &&
                r.user_id === a).length === 1,
            JSON.stringify(rows));

        check("26T2 both stakes released, none negative",
            afterA.locked === beforeA.locked - STAKE &&
            afterB.locked === beforeB.locked - STAKE &&
            (await negativeLocked()) === 0,
            JSON.stringify({ beforeA, afterA, beforeB, afterB }));
    }

    {
        // ---- RECONNECT BEFORE THE LOCKED VOID RE-CHECK (CP536) ----
        //
        // Both seats start departed, so the sweep reaches the void.
        // MatchAbandonmentService builds this.voidMatch from
        // deps.voidMatch and calls it at call time, so the INSTANCE
        // binding can be wrapped here. The wrapper does one thing:
        // it clears b's left_at immediately before delegating to
        // the ORIGINAL binding. The refusal, the row locks and the
        // money all remain the real MatchVoidService's.
        //
        // ---- WHAT THIS DOES NOT TEST ----
        // Not a reconnect during an actual lock wait. The reconnect
        // commits just BEFORE the void transaction opens, not while
        // it is blocked on the match and player row locks. What is
        // proven is narrower and still worth having: the void
        // re-reads left_at INSIDE its own transaction instead of
        // trusting the sweep's unlocked snapshot.
        const a = await makeUser("rcvdA");
        const b = await makeUser("rcvdB");

        const matchId = await makeMatch("PLAYING", [
            { userId: a, leftSecondsAgo: STALE_SECONDS },
            { userId: b, leftSecondsAgo: FRESH_SECONDS }
        ]);

        const beforeA = await wallet(a);
        const beforeB = await wallet(b);

        const svc = service();
        const realVoid = svc.voidMatch;
        let wrapped = 0;

        svc.voidMatch = async (id, options) => {

            wrapped += 1;

            await pool.query(
                `UPDATE match_players SET left_at = NULL
                 WHERE match_id = $1 AND user_id = $2`,
                [matchId, b]
            );

            return realVoid(id, options);

        };

        const first = await reap(svc, [matchId]);

        check("26U the void seam was actually entered",
            wrapped === 1,
            "without this the whole block could pass vacuously");

        check("26V the real locked re-check REFUSES once b is back",
            first.voided === 0 && first.settled === 0 &&
            first.bothAbandoned === 1,
            JSON.stringify(first));

        check("26V2 ...with the implementation's own refusal reason",
            first.outcomes.length === 1 &&
            first.outcomes[0].reason === ABANDONMENT.BOTH_ABANDONED &&
            first.outcomes[0].voided === false &&
            first.outcomes[0].reason2 ===
                VOID_RESULT.NOT_BOTH_ABANDONED,
            JSON.stringify(first.outcomes));

        check("26W no money moved in the refused sweep",
            JSON.stringify(await wallet(a)) ===
                JSON.stringify(beforeA) &&
            JSON.stringify(await wallet(b)) ===
                JSON.stringify(beforeB),
            "a refusal must not refund or pay anyone");

        const mid = await matchRow(matchId);

        check("26W2 the match is still PLAYING after the refusal",
            mid.status === "PLAYING" && mid.winner_id === null,
            JSON.stringify(mid));

        check("26X escrows remain LOCKED after the refusal",
            (await escrows(matchId))
                .every((e) => e.status === "LOCKED"),
            JSON.stringify(await escrows(matchId)));

        // A FRESH service: the wrapper belongs to the first
        // instance only, so this sweep is the ordinary path.
        const second = await reap(service(), [matchId]);

        check("26Y the next sweep sees b back and FORFEITS to b",
            second.settled === 1 && second.voided === 0 &&
            (await matchRow(matchId)).winner_id === b,
            JSON.stringify(second));

        const afterA = await wallet(a);
        const afterB = await wallet(b);

        // Re-baselined 2026-12-13 (fee decided 2026-12-06).
        check("26Y2 b is paid the pot less the fee exactly once",
            afterB.available === beforeB.available + PAYOUT &&
            (await ledger(matchId))
                .filter((r) => r.type === "MATCH_WIN").length === 1,
            JSON.stringify({ beforeB, afterB }));

        check("26Z no refund was written at any point",
            (await ledger(matchId))
                .filter((r) => r.type === "MATCH_REFUND")
                .length === 0 &&
            afterA.available === beforeA.available &&
            (await negativeLocked()) === 0,
            JSON.stringify(await ledger(matchId)));
    }

    // ========================================================
    section("31-35. restart semantics");
    // ========================================================

    {
        // Crash while BOTH were connected. No abandonment signal.
        const a = await makeUser("crshA");
        const b = await makeUser("crshB");

        const matchId = await makeMatch("PLAYING", [
            { userId: a }, { userId: b }
        ]);

        const beforeA = await wallet(a);

        // Empty poolGames == the state a restart produces.
        const summary = await reap(
            service({ poolGames: new Map() }), [matchId]);

        check("31 left_at NULL + empty poolGames -> NOT forfeited",
            summary.settled === 0 && summary.examined === 0,
            "'the server restarted' must never become " +
            "'a player forfeited'");

        check("31b nothing moved at all",
            JSON.stringify(await wallet(a)) ===
                JSON.stringify(beforeA) &&
            (await matchRow(matchId)).status === "PLAYING" &&
            (await escrows(matchId))
                .every((e) => e.status === "LOCKED"));
    }

    {
        const a = await makeUser("recntA");
        const b = await makeUser("recntB");

        const matchId = await makeMatch("PLAYING", [
            { userId: a, leftSecondsAgo: FRESH_SECONDS },
            { userId: b }
        ]);

        const summary = await reap(
            service({ poolGames: new Map() }), [matchId]);

        check("32 recent left_at + empty poolGames -> NOT " +
            "forfeited",
            summary.settled === 0 &&
            (await matchRow(matchId)).status === "PLAYING",
            JSON.stringify(summary));
    }

    {
        const a = await makeUser("bootA");
        const b = await makeUser("bootB");

        const matchId = await makeMatch("PLAYING", [
            { userId: a, leftSecondsAgo: STALE_SECONDS },
            { userId: b }
        ]);

        const beforeB = await wallet(b);

        // Freshly booted: reconciliation must decline.
        const fresh = service({
            poolGames: new Map(),
            bootedAgo: 0
        });

        // reconcilePlayingMatches is tripwired in this file, so
        // the boot gate is asserted directly - it is the same
        // predicate that function consults.
        check("34 before the boot grace, reconciliation is " +
            "not eligible",
            fresh.bootGraceElapsed() === false);

        check("34b and nothing has been settled",
            (await matchRow(matchId)).status === "PLAYING" &&
            JSON.stringify(await wallet(b)) ===
                JSON.stringify(beforeB));

        // One millisecond short.
        fresh.bootedAt =
            Date.now() - PLAYING_RECONCILIATION_BOOT_GRACE_MS + 50;

        check("34c one moment short is still not eligible",
            fresh.bootGraceElapsed() === false);

        // Past the window.
        const booted = service({
            poolGames: new Map(),
            bootedAgo: PLAYING_RECONCILIATION_BOOT_GRACE_MS + 1000
        });

        check("35a after the boot grace it becomes eligible",
            booted.bootGraceElapsed() === true);

        const summary = await reap(booted, [matchId]);

        check("33/35 a stale abandoned match IS recovered after " +
            "a restart",
            summary.settled === 1 &&
            (await matchRow(matchId)).status === "FINISHED" &&
            (await matchRow(matchId)).winner_id === b,
            JSON.stringify(summary));

        // Re-baselined 2026-12-13 (fee decided 2026-12-06).
        check("35b the surviving player is paid the pot less the fee",
            (await wallet(b)).available ===
                beforeB.available + PAYOUT);
    }

    // ========================================================
    section("30. the test-only scope cannot widen");
    // ========================================================

    {
        const svc = service();

        const reject = async (label, arg) => {
            let threw = false;
            try {
                await svc.__reapOnlyTheseMatchIdsForTests(arg);
            } catch {
                threw = true;
            }
            check(`30 ${label} rejected`, threw);
        };

        await reject("no argument", undefined);
        await reject("null", null);
        await reject("empty array", []);
        await reject("non-array", "all");
        await reject("malformed uuid", ["'; DROP TABLE matches--"]);
        await reject("null member", [crypto.randomUUID(), null]);

        check("30g the unscoped sweeps were never called",
            unscopedAttempts === 0,
            `attempts=${unscopedAttempts}`);
    }

    // ========================================================
    section("36-44. P1F-82 presence lock: reconnect vs forfeit");
    // ========================================================
    //
    // P1F-82 added, inside MatchSettlementService.settleMatch, after
    // the match row lock and the status guard:
    //
    //   SELECT user_id FROM match_players WHERE match_id = $1
    //   ORDER BY user_id FOR UPDATE
    //
    // The reconnect and disconnect writes (clearPlayerLeft,
    // recordPlayerLeft) update ONE match_players row and never take
    // the match row. This section proves, against real transactions,
    // that with the lock in place they either WAIT for a settlement
    // that locked first, or - if they committed first - are SEEN by
    // the forfeit guards, which then refuse.
    //
    // ---- HARNESS (the I15 pattern) ----
    //   - appPool.connect is wrapped for ONE race only and restored
    //     to the exact original function in a finally. Only the
    //     first promise-style connect - the settlement's - is
    //     wrapped; callback-style connects (pool.query, which the
    //     presence writes use) pass straight through, unwrapped.
    //   - the wrapped client records its backend pid and can pause
    //     immediately BEFORE or immediately AFTER the presence lock,
    //     matched exactly by SQL text and match id.
    //   - a third connection (this suite's test pool) proves the
    //     wait with pg_blocking_pids; the waiting promise must still
    //     be pending at that moment.
    //   - every promise has a rejection observer attached at
    //     creation; results come from Promise.allSettled under a
    //     20 s bound; every gate is opened in a finally; a release
    //     after a forced release is absorbed, never doubled.
    //   - a race that cannot finish is FATAL: no later race starts,
    //     and the process exits before the unbounded teardown below.
    //
    // ---- OBSERVED, NOT ASSERTED ----
    // When a presence write waits for a settlement that then commits
    // FINISHED, PostgreSQL re-checks the write's target row; whether
    // its join condition m.status = 'PLAYING' is re-read is not
    // established from source (P1F-81D U5). G6-A and IDLE-A record
    // the row count it reports (0 or 1), check left_at agrees with
    // it, and keep every money and status assertion strict either
    // way.
    //
    // ---- SIMULATION ----
    // G6-B' cannot use the production clearPlayerLeft: it is a single
    // autocommit statement and cannot be made to hold its lock. A
    // test-held transaction issues the same UPDATE instead, and the
    // case is labelled as a simulation.
    //
    // DL-1 is probabilistic deadlock smoke coverage, not proof.

    {
        const { clearPlayerLeft, recordPlayerLeft } =
            await import("../net/playerPresence.js");

        const { default: MatchVoidService } =
            await import("../services/MatchVoidService.js");

        const P82_LOCK =
            /^\s*SELECT\s+user_id\s+FROM\s+match_players\s+WHERE\s+match_id\s*=\s*\$1\s+ORDER\s+BY\s+user_id\s+FOR\s+UPDATE\s*$/i;

        const P82_CLEAR = /SET\s+left_at\s*=\s*NULL/i;
        const P82_MARK = /SET\s+left_at\s*=\s*NOW\(\)/i;

        const P82_POLL_MS = 25;
        const P82_DEADLINE_MS = 5000;
        const P82_RACE_TIMEOUT_MS = 20_000;
        const P82_GRACE_MS = PLAYING_DISCONNECT_GRACE_MS;
        const P82_IDLE_MS = 60_000;

        // The exact connect in effect before this section, for REL-P.
        const p82OriginalConnect = appPool.connect;
        const p82HadOwnConnect = Object.prototype.hasOwnProperty.call(
            appPool, "connect");
        const p82UnscopedBefore = unscopedAttempts;

        const p82 = { fatal: null };

        const p82Pause = (ms) =>
            new Promise((resolve) => setTimeout(resolve, ms));

        // true once `promise` settles (either way) within `ms`.
        const p82Within = (promise, ms) => new Promise((resolve) => {
            const timer = setTimeout(() => resolve(false), ms);
            const done = () => {
                clearTimeout(timer);
                resolve(true);
            };
            promise.then(done, done);
        });

        const p82Signal = () => {
            let fire;
            const promise = new Promise((resolve) => {
                fire = resolve;
            });
            return { promise, fire };
        };

        // Starts an operation, converting a synchronous throw into a
        // rejection, and observes it IMMEDIATELY. The ORIGINAL
        // promise is returned for allSettled.
        const p82Start = (op, track) => {
            let promise;
            try {
                promise = Promise.resolve(op());
            } catch (error) {
                promise = Promise.reject(error);
            }
            track.settled = false;
            track.rejection = null;
            promise.then(
                () => { track.settled = true; },
                (error) => {
                    track.settled = true;
                    track.rejection =
                        (error && error.message) || String(error);
                });
            return promise;
        };

        // Wraps the settlement's appPool.connect for one race.
        //   pause: "after"  - hold after the presence lock returns
        //          "before" - hold before the presence lock is sent
        //          null     - record the pid only
        const p82Install = ({ matchId, pause }) => {

            const original = appPool.connect;
            const hadOwn = Object.prototype.hasOwnProperty.call(
                appPool, "connect");

            const state = {
                pid: null,
                client: null,
                connects: 0,
                releases: 0,
                forceReleased: false,
                lateReleases: 0,
                extraConnects: 0,
                lockConnects: 0,
                lockReleases: 0,
                lockSeen: false,
                gateOpened: false,
                reached: p82Signal(),
                gate: p82Signal(),
                pidKnown: p82Signal()
            };

            // A client is classified by its FIRST query, not by
            // connect order: reconcileMatch now checks out a
            // presence-lock client (first query pg_advisory_lock)
            // before settlement checks out its own. The first
            // non-lock client is the settlement client; any
            // further one is an extra connect.
            let settlementClaimed = false;

            const wrapper = function p82Connect(callback) {

                if (typeof callback === "function") {
                    return original.call(appPool, callback);
                }

                return (async () => {

                    const client = await original.call(appPool);
                    let role = null;

                    return new Proxy(client, {
                        get(obj, prop) {

                            if (prop === "release") {
                                return (...args) => {
                                    if (role === "lock") {
                                        state.lockReleases += 1;
                                        return obj.release(...args);
                                    }
                                    if (role !== "settlement") {
                                        return obj.release(...args);
                                    }
                                    if (state.forceReleased) {
                                        state.lateReleases += 1;
                                        return undefined;
                                    }
                                    state.releases += 1;
                                    return obj.release(...args);
                                };
                            }

                            if (prop !== "query") {
                                const value = obj[prop];
                                return typeof value === "function"
                                    ? value.bind(obj) : value;
                            }

                            return async (sql, params) => {

                                const text = typeof sql === "string"
                                    ? sql : String(sql && sql.text);
                                const values = Array.isArray(params)
                                    ? params : [];

                                if (role === null &&
                                    /^\s*BEGIN\s*$/i.test(text)) {

                                    // Settlement and the departure
                                    // write both open with BEGIN;
                                    // the NEXT query tells them
                                    // apart (advisory lock or not).
                                    role = "pending";
                                    return obj.query(sql, params);

                                }

                                if (role === null || role === "pending") {

                                    if (/pg_advisory_(xact_)?lock/
                                        .test(text)) {
                                        role = "lock";
                                        state.lockConnects += 1;
                                        return obj.query(sql, params);
                                    }

                                    if (settlementClaimed) {
                                        role = "extra";
                                        state.extraConnects += 1;
                                        return params === undefined
                                            ? obj.query(sql)
                                            : obj.query(sql, params);
                                    }

                                    role = "settlement";
                                    settlementClaimed = true;
                                    state.connects += 1;
                                    state.client = obj;
                                    obj.query(
                                        "SELECT pg_backend_pid() AS pid"
                                    ).then((r) => {
                                        state.pid =
                                            Number(r.rows[0].pid);
                                        state.pidKnown.fire(state.pid);
                                    }).catch(() => {});

                                } else if (role !== "settlement") {

                                    return params === undefined
                                        ? obj.query(sql)
                                        : obj.query(sql, params);

                                }

                                const isLock = P82_LOCK.test(text) &&
                                    String(values[0]) === String(matchId);

                                if (!isLock) {
                                    return params === undefined
                                        ? obj.query(sql)
                                        : obj.query(sql, params);
                                }

                                state.lockSeen = true;

                                if (pause === "before") {
                                    state.reached.fire(true);
                                    await state.gate.promise;
                                    return obj.query(sql, params);
                                }

                                const result =
                                    await obj.query(sql, params);

                                if (pause === "after") {
                                    state.reached.fire(true);
                                    await state.gate.promise;
                                }

                                return result;

                            };

                        }
                    });

                })();

            };

            appPool.connect = wrapper;

            const openGate = () => {
                if (!state.gateOpened) {
                    state.gateOpened = true;
                    state.gate.fire(true);
                }
            };

            const restore = () => {
                if (hadOwn) {
                    appPool.connect = original;
                } else {
                    delete appPool.connect;
                }
            };

            return { state, original, wrapper, openGate, restore };

        };

        // The ONE backend waiting on `blockerPid` whose query matches
        // `pattern`, proven by pg_blocking_pids. null on timeout.
        const p82FindWaiter = async (blockerPid, pattern) => {

            const deadline = Date.now() + P82_DEADLINE_MS;

            while (Date.now() < deadline) {

                const r = await pool.query(
                    `SELECT pid, query
                     FROM pg_stat_activity
                     WHERE datname = current_database()
                     AND pid <> pg_backend_pid()
                     AND $1::int = ANY(pg_blocking_pids(pid))`,
                    [blockerPid]);

                const hits = r.rows.filter(
                    (row) => pattern.test(String(row.query)));

                if (hits.length === 1) {

                    const ungranted = Number((await pool.query(
                        `SELECT COUNT(*)::int AS n FROM pg_locks
                         WHERE pid = $1 AND NOT granted`,
                        [hits[0].pid])).rows[0].n);

                    return {
                        pid: Number(hits[0].pid),
                        ungranted,
                        waiters: r.rows.length
                    };

                }

                await p82Pause(P82_POLL_MS);

            }

            return null;

        };

        // true once pg_blocking_pids(waiterPid) contains blockerPid.
        const p82ProveBlocked = async (waiterPid, blockerPid) => {

            const deadline = Date.now() + P82_DEADLINE_MS;

            while (Date.now() < deadline) {

                const r = await pool.query(
                    `SELECT $2::int = ANY(pg_blocking_pids($1::int))
                         AS blocked`,
                    [waiterPid, blockerPid]);

                if (r.rows[0].blocked === true) {
                    return true;
                }

                await p82Pause(P82_POLL_MS);

            }

            return false;

        };

        // allSettled under the overall bound. On timeout: open the
        // gate, force-release the wrapped client, give a bounded
        // moment, and mark the harness FATAL if still unsettled.
        const p82Finish = async (ops, harness) => {

            const all = Promise.allSettled(ops);

            let timer = null;

            const timeout = new Promise((resolve) => {
                timer = setTimeout(
                    () => resolve("TIMEOUT"), P82_RACE_TIMEOUT_MS);
            });

            const winner = await Promise.race([all, timeout]);

            clearTimeout(timer);

            if (winner !== "TIMEOUT") {
                return winner;
            }

            if (harness) {

                harness.openGate();

                const s = harness.state;

                if (s.client && s.releases === 0 && !s.forceReleased) {
                    s.forceReleased = true;
                    try {
                        s.client.release(
                            new Error("P1F-82 race timeout"));
                    } catch {
                        // reported through the fatal message below
                    }
                }

            }

            const settledLate = await p82Within(all, P82_DEADLINE_MS);

            const error = new Error(
                `P1F-82 race did not settle within ` +
                `${P82_RACE_TIMEOUT_MS} ms` +
                (settledLate
                    ? " (settled after the forced release)"
                    : " and is STILL unsettled - FATAL"));

            if (!settledLate) {
                error.p82Fatal = true;
                p82.fatal = error.message;
            }

            throw error;

        };

        const p82Ready = (id) => {
            if (p82.fatal) {
                check(`${id}.ERR not started: the P1F-82 harness is ` +
                    "in a fatal state", false, p82.fatal);
                return false;
            }
            return true;
        };

        const p82Err = (id, error) => {
            check(`${id}.ERR the ${id} case ran to completion`, false,
                error && error.message);
            if (error && error.p82Fatal) {
                check(`${id}.FATAL the race left operations unsettled ` +
                    "after the bounded clean-up", false, p82.fatal);
            }
        };

        // Exact-string money snapshot for one paid match.
        const p82Money = async (matchId, users) => ({
            wallets: (await pool.query(
                `SELECT user_id::text AS user_id,
                        available_balance::text AS available,
                        locked_balance::text AS locked
                 FROM wallets WHERE user_id = ANY($1::uuid[])
                 ORDER BY user_id::text`, [users])).rows,
            escrows: (await pool.query(
                `SELECT id::text AS id, user_id::text AS user_id,
                        amount::text AS amount, status
                 FROM escrows WHERE match_id = $1
                 ORDER BY id::text`, [matchId])).rows,
            ledger: (await pool.query(
                `SELECT id::text AS id, user_id::text AS user_id,
                        type, amount::text AS amount,
                        balance_before::text AS before,
                        balance_after::text AS after
                 FROM wallet_transactions
                 WHERE user_id = ANY($1::uuid[])
                 ORDER BY id::text`, [users])).rows
        });

        const p82Same = (x, y) => JSON.stringify(x) === JSON.stringify(y);

        const p82Total = (m) => m.wallets.reduce(
            (sum, w) => sum + BigInt(w.available) + BigInt(w.locked),
            0n);

        const p82W = (m, u) => m.wallets.find((w) => w.user_id === u);

        const p82PoolsIdle = () =>
            appPool.waitingCount === 0 &&
            appPool.totalCount === appPool.idleCount &&
            pool.waitingCount === 0 &&
            pool.totalCount === pool.idleCount;

        const p82Rel = (id, h) => {
            const s = h.state;
            check(`${id}.REL the settlement client was checked out and ` +
                "released exactly once, none forced, the " +
                "presence-lock client (if any) released, no other " +
                "application connect, appPool.connect is the exact " +
                "original again, and both pools are idle",
                s.connects === 1 && s.releases === 1 &&
                !s.forceReleased && s.lateReleases === 0 &&
                s.lockConnects <= 1 &&
                s.lockReleases === s.lockConnects &&
                s.extraConnects === 0 &&
                appPool.connect === h.original &&
                appPool.connect !== h.wrapper &&
                p82PoolsIdle(),
                `connects=${s.connects} releases=${s.releases} ` +
                `forced=${s.forceReleased} late=${s.lateReleases} ` +
                `extra=${s.extraConnects} lock=${s.lockConnects}/` +
                `${s.lockReleases} ` +
                `app=${appPool.waitingCount}/${appPool.totalCount}/` +
                `${appPool.idleCount} ` +
                `test=${pool.waitingCount}/${pool.totalCount}/` +
                `${pool.idleCount}`);
        };

        // The strict money and status checks for a forfeit to `w`
        // (winner) from `l` (loser) of one paid match.
        const p82ForfeitPaid = async (id, matchId, w, l, before) => {

            const after = await p82Money(matchId, [w, l]);
            const bw = p82W(before, w);
            const bl = p82W(before, l);
            const aw = p82W(after, w);
            const al = p82W(after, l);
            const row = await matchRow(matchId);
            const rows = await ledger(matchId);

            check(`${id}.1 the match is FINISHED with the present ` +
                "player as winner",
                Boolean(row) && row.status === "FINISHED" &&
                row.winner_id === w && row.finished_at !== null,
                JSON.stringify(row));

            // Re-baselined 2026-12-13 (fee decided 2026-12-06):
            // the winner receives the pot less the 10% fee.
            check(`${id}.2 the winner receives the pot less the fee and releases ` +
                "their stake; the loser's stake is released to the pot",
                BigInt(aw.available) ===
                    BigInt(bw.available) + BigInt(PAYOUT) &&
                BigInt(aw.locked) === BigInt(bw.locked) - BigInt(STAKE) &&
                BigInt(al.available) === BigInt(bl.available) &&
                BigInt(al.locked) === BigInt(bl.locked) - BigInt(STAKE),
                JSON.stringify({ before: before.wallets,
                    after: after.wallets }));

            check(`${id}.3 both escrows SETTLED`,
                after.escrows.length === 2 &&
                after.escrows.every((e) => e.status === "SETTLED"),
                JSON.stringify(after.escrows));

            // Re-baselined 2026-12-13 (fee decided 2026-12-06):
            // the MATCH_WIN is the pot less the 10% fee.
            check(`${id}.4 exactly one MATCH_WIN of the pot less the fee and one ` +
                "MATCH_LOSS of 0, and nothing else for the match",
                rows.length === 2 &&
                rows.filter((r) => r.type === "MATCH_WIN" &&
                    r.user_id === w &&
                    String(r.amount) === String(PAYOUT)).length === 1 &&
                rows.filter((r) => r.type === "MATCH_LOSS" &&
                    r.user_id === l &&
                    String(r.amount) === "0").length === 1,
                JSON.stringify(rows));

            // Re-baselined 2026-12-13 (fee decided 2026-12-06):
            // wealth is conserved once the platform's 10% share
            // is counted - it leaves the player ledger into
            // platform_fees (migration 037), it does not vanish.
            // The fee row is asserted to be exactly the 400,000
            // the decision fixes, so this is stronger than the
            // old player-only equality, not weaker.
            const fee = await platformFeeFor(matchId);
            check(`${id}.5 total wealth conserved exactly (BigInt) and ` +
                "no negative locked balance anywhere",
                p82Total(before) === p82Total(after) + fee &&
                fee === BigInt(PLATFORM_FEE) &&
                (await negativeLocked()) === 0,
                `${p82Total(before)} -> ${p82Total(after)}`);

            // No duplicate settlement.
            let again = null;
            try {
                await MatchSettlementService.settleMatch(matchId, w);
            } catch (error) {
                again = error;
            }

            // The EXACT text of settleMatch's status guard for a
            // FINISHED match (MatchSettlementService.js, the
            // `matchStatus === "FINISHED"` branch). The generic
            // "status is X, expected PLAYING" message is the branch
            // for every OTHER non-PLAYING status and is unreachable
            // for FINISHED, so it is deliberately not what is
            // asserted here.
            const repeatMessage =
                `Match ${matchId} is already FINISHED; ` +
                "refusing to settle it twice.";

            check(`${id}.6 a repeat settlement is refused by the ` +
                "FINISHED status guard and moves nothing",
                again !== null &&
                again.message === repeatMessage &&
                p82Same(await p82Money(matchId, [w, l]), after),
                again ? again.message : "no refusal");

        };

        // The refusal checks: nothing about the match changed.
        const p82Unchanged = async (id, matchId, users, before) => {
            const row = await matchRow(matchId);
            check(`${id}.U the match is still PLAYING with no winner, ` +
                "and wallets, escrows and every ledger row are " +
                "unchanged",
                Boolean(row) && row.status === "PLAYING" &&
                row.winner_id === null &&
                p82Same(await p82Money(matchId, users), before) &&
                (await ledger(matchId)).length === 0,
                JSON.stringify(row));
        };

        // ---- G6-A: settlement locks first; real reconnect waits ----
        if (p82Ready("G6-A")) {

            let h = null;

            try {

                const a = await makeUser("p82aA");
                const b = await makeUser("p82aB");
                const matchId = await makeMatch("PLAYING", [
                    { userId: a, leftSecondsAgo: STALE_SECONDS },
                    { userId: b }
                ]);

                const before = await p82Money(matchId, [a, b]);

                h = p82Install({ matchId, pause: "after" });

                const st = {};
                const rt = {};

                const settle = p82Start(() =>
                    MatchSettlementService.settleMatch(matchId, b, {
                        requireAbandonedBy: {
                            userId: a, graceMs: P82_GRACE_MS }
                    }), st);

                const locked = await p82Within(
                    h.state.reached.promise, P82_DEADLINE_MS);

                let reconnect = Promise.resolve(null);
                let waiter = null;
                let pendingAtProof = false;

                if (locked) {

                    reconnect = p82Start(
                        () => clearPlayerLeft(matchId, a), rt);

                    waiter = await p82FindWaiter(
                        h.state.pid, P82_CLEAR);

                    pendingAtProof = rt.settled === false &&
                        st.settled === false;

                }

                h.openGate();

                const [settleOut, reconnectOut] =
                    await p82Finish([settle, reconnect], h);

                h.restore();

                check("G6-A.0 PostgreSQL shows the REAL reconnect " +
                    "waiting on the settlement that locked both seats, " +
                    "while both were still pending",
                    locked === true && waiter !== null &&
                    waiter.ungranted >= 1 && pendingAtProof === true,
                    JSON.stringify({ locked, waiter, pendingAtProof,
                        settlementPid: h.state.pid }));

                check("G6-A.S the forfeit settlement committed",
                    settleOut.status === "fulfilled" &&
                    settleOut.value &&
                    settleOut.value.success === true &&
                    Number(settleOut.value.totalPot) === POT,
                    settleOut.status === "fulfilled"
                        ? JSON.stringify(settleOut.value)
                        : String(st.rejection));

                await p82ForfeitPaid("G6-A", matchId, b, a, before);

                // ---- observed: the late reconnect's row count ----
                const rc = reconnectOut.status === "fulfilled"
                    ? reconnectOut.value : null;
                const left = await leftAt(matchId, a);

                console.log("  NOTE  G6-A observed late-reconnect " +
                    `rowCount=${rc}`);

                check(`G6-A.7 OBSERVED the late reconnect reported ` +
                    `rowCount=${rc} (0 or 1 accepted) and left_at ` +
                    "agrees with it",
                    (rc === 0 && left !== null && left !== undefined) ||
                    (rc === 1 && left === null),
                    `rowCount=${rc} left_at=${String(left)} ` +
                    `rejection=${String(rt.rejection)}`);

                p82Rel("G6-A", h);

            } catch (error) {
                p82Err("G6-A", error);
            } finally {
                if (h) {
                    h.openGate();
                    h.restore();
                }
            }

        }

        // ---- G6-B: reconnect commits first; settlement refuses ----
        if (p82Ready("G6-B")) {

            try {

                const a = await makeUser("p82bA");
                const b = await makeUser("p82bB");
                const matchId = await makeMatch("PLAYING", [
                    { userId: a, leftSecondsAgo: STALE_SECONDS },
                    { userId: b }
                ]);

                const before = await p82Money(matchId, [a, b]);

                const cleared = await clearPlayerLeft(matchId, a);

                let refusal = null;
                try {
                    await MatchSettlementService.settleMatch(matchId, b, {
                        requireAbandonedBy: {
                            userId: a, graceMs: P82_GRACE_MS }
                    });
                } catch (error) {
                    refusal = error;
                }

                check("G6-B.1 the real reconnect cleared left_at, and " +
                    "the forfeit was then refused as no longer abandoned",
                    cleared === 1 &&
                    (await leftAt(matchId, a)) === null &&
                    refusal !== null &&
                    /no longer abandoned/.test(refusal.message),
                    refusal ? refusal.message : "no refusal");

                await p82Unchanged("G6-B", matchId, [a, b], before);

                check("G6-B.REL both pools are idle", p82PoolsIdle());

            } catch (error) {
                p82Err("G6-B", error);
            }

        }

        // ---- G6-B': SIMULATED in-progress reconnect update ----
        if (p82Ready("G6-B'")) {

            let h = null;
            let holder = null;
            let holderOpen = false;

            try {

                const a = await makeUser("p82cA");
                const b = await makeUser("p82cB");
                const matchId = await makeMatch("PLAYING", [
                    { userId: a, leftSecondsAgo: STALE_SECONDS },
                    { userId: b }
                ]);

                const before = await p82Money(matchId, [a, b]);

                // SIMULATION: the same UPDATE clearPlayerLeft issues,
                // held open in a test transaction.
                holder = await pool.connect();
                await holder.query("BEGIN");
                holderOpen = true;

                const holderPid = Number((await holder.query(
                    "SELECT pg_backend_pid() AS pid")).rows[0].pid);

                const held = await holder.query(
                    `UPDATE match_players SET left_at = NULL
                     WHERE match_id = $1 AND user_id = $2`,
                    [matchId, a]);

                h = p82Install({ matchId, pause: null });

                const st = {};

                const settle = p82Start(() =>
                    MatchSettlementService.settleMatch(matchId, b, {
                        requireAbandonedBy: {
                            userId: a, graceMs: P82_GRACE_MS }
                    }), st);

                const pidKnown = await p82Within(
                    h.state.pidKnown.promise, P82_DEADLINE_MS);

                const blocked = pidKnown
                    ? await p82ProveBlocked(h.state.pid, holderPid)
                    : false;

                const pendingAtProof = st.settled === false;

                await holder.query("COMMIT");
                holderOpen = false;

                const [settleOut] = await p82Finish([settle], h);

                h.restore();

                check("G6-B'.0 [SIMULATED in-progress reconnect update] " +
                    "the settlement blocked on the test-held player-row " +
                    "lock while still pending",
                    held.rowCount === 1 && blocked === true &&
                    pendingAtProof === true,
                    JSON.stringify({ heldRows: held.rowCount, blocked,
                        pendingAtProof, settlementPid: h.state.pid,
                        holderPid }));

                check("G6-B'.1 [SIMULATED] once the update committed, " +
                    "the settlement refused as no longer abandoned",
                    settleOut.status === "rejected" &&
                    /no longer abandoned/.test(
                        (settleOut.reason && settleOut.reason.message) ||
                        ""),
                    settleOut.status === "rejected"
                        ? settleOut.reason && settleOut.reason.message
                        : JSON.stringify(settleOut.value));

                await p82Unchanged("G6-B'", matchId, [a, b], before);

                holder.release();
                holder = null;

                p82Rel("G6-B'", h);

            } catch (error) {
                p82Err("G6-B'", error);
            } finally {
                if (h) {
                    h.openGate();
                    h.restore();
                }
                if (holder) {
                    if (holderOpen) {
                        await holder.query("ROLLBACK").catch(() => {});
                    }
                    holder.release();
                }
            }

        }

        // ---- G6-C: reconnect between the match lock and the
        //      player lock; settlement refuses ----
        if (p82Ready("G6-C")) {

            let h = null;

            try {

                const a = await makeUser("p82dA");
                const b = await makeUser("p82dB");
                const matchId = await makeMatch("PLAYING", [
                    { userId: a, leftSecondsAgo: STALE_SECONDS },
                    { userId: b }
                ]);

                const before = await p82Money(matchId, [a, b]);

                h = p82Install({ matchId, pause: "before" });

                const st = {};
                const rt = {};

                const settle = p82Start(() =>
                    MatchSettlementService.settleMatch(matchId, b, {
                        requireAbandonedBy: {
                            userId: a, graceMs: P82_GRACE_MS }
                    }), st);

                const atGate = await p82Within(
                    h.state.reached.promise, P82_DEADLINE_MS);

                let reconnect = Promise.resolve(null);
                let reconnectDone = false;
                let settlePaused = false;

                if (atGate) {

                    reconnect = p82Start(
                        () => clearPlayerLeft(matchId, a), rt);

                    // The match row is held; the reconnect must not
                    // need it, so it completes while settlement waits.
                    reconnectDone = await p82Within(reconnect, 2000);
                    settlePaused = st.settled === false &&
                        h.state.gateOpened === false;

                }

                h.openGate();

                const [settleOut, reconnectOut] =
                    await p82Finish([settle, reconnect], h);

                h.restore();

                check("G6-C.0 the REAL reconnect committed while the " +
                    "settlement held only the match row lock",
                    atGate === true && reconnectDone === true &&
                    settlePaused === true &&
                    reconnectOut.status === "fulfilled" &&
                    reconnectOut.value === 1,
                    JSON.stringify({ atGate, reconnectDone,
                        settlePaused, reconnect: reconnectOut.status ===
                            "fulfilled" ? reconnectOut.value
                            : String(rt.rejection) }));

                check("G6-C.1 the settlement then refused as no longer " +
                    "abandoned",
                    settleOut.status === "rejected" &&
                    /no longer abandoned/.test(
                        (settleOut.reason && settleOut.reason.message) ||
                        ""),
                    settleOut.status === "rejected"
                        ? settleOut.reason && settleOut.reason.message
                        : JSON.stringify(settleOut.value));

                await p82Unchanged("G6-C", matchId, [a, b], before);

                p82Rel("G6-C", h);

            } catch (error) {
                p82Err("G6-C", error);
            } finally {
                if (h) {
                    h.openGate();
                    h.restore();
                }
            }

        }

        // ---- G6-C2: the same race through reconcileMatch ----
        //
        // The service's discovery reads go through appPool.query
        // (callback-style, unwrapped); reconcileMatch first checks
        // out its presence-lock client, then its default
        // settleMatch checks out the settlement client - the
        // harness classifies by first query, so the gate still
        // pauses settlement at its presence lock.
        if (p82Ready("G6-C2")) {

            let h = null;

            try {

                const a = await makeUser("p82eA");
                const b = await makeUser("p82eB");
                const matchId = await makeMatch("PLAYING", [
                    { userId: a, leftSecondsAgo: STALE_SECONDS },
                    { userId: b }
                ]);

                const before = await p82Money(matchId, [a, b]);

                h = p82Install({ matchId, pause: "before" });

                const svc = service();
                const ot = {};
                const rt = {};

                const outcome = p82Start(
                    () => svc.reconcileMatch(matchId), ot);

                const atGate = await p82Within(
                    h.state.reached.promise, P82_DEADLINE_MS);

                let reconnect = Promise.resolve(null);
                let reconnectDone = false;

                if (atGate) {
                    reconnect = p82Start(
                        () => clearPlayerLeft(matchId, a), rt);
                    reconnectDone = await p82Within(reconnect, 2000);
                }

                h.openGate();

                const [outcomeOut, reconnectOut] =
                    await p82Finish([outcome, reconnect], h);

                h.restore();

                check("G6-C2.0 through reconcileMatch: the real reconnect " +
                    "committed while settlement held only the match lock",
                    atGate === true && reconnectDone === true &&
                    reconnectOut.status === "fulfilled" &&
                    reconnectOut.value === 1,
                    JSON.stringify({ atGate, reconnectDone }));

                check("G6-C2.1 the abandonment service reports " +
                    "RECONNECTED - the guard's refusal, not a forfeit",
                    outcomeOut.status === "fulfilled" &&
                    outcomeOut.value &&
                    outcomeOut.value.reason === ABANDONMENT.RECONNECTED,
                    outcomeOut.status === "fulfilled"
                        ? JSON.stringify(outcomeOut.value)
                        : String(ot.rejection));

                await p82Unchanged("G6-C2", matchId, [a, b], before);

                p82Rel("G6-C2", h);

            } catch (error) {
                p82Err("G6-C2", error);
            } finally {
                if (h) {
                    h.openGate();
                    h.restore();
                }
            }

        }

        // ---- IDLE-A: idle settlement locks first; real disconnect
        //      waits ----
        //
        // Both seats present. makeMatch() inserts started_at as
        // NOW() - 15 minutes and does not write last_activity_at,
        // which has no default (006_match_activity.sql), so it is
        // NULL. That is exactly 15 minutes - not "at least" with any
        // margin - so the fixture sets both timestamps EXPLICITLY
        // through this suite's own pool, then proves them before
        // anything races.
        if (p82Ready("IDLE-A")) {

            let h = null;

            try {

                const a = await makeUser("p82fA");
                const b = await makeUser("p82fB");
                const matchId = await makeMatch("PLAYING", [
                    { userId: a },
                    { userId: b }
                ]);

                const aged = await pool.query(
                    `UPDATE matches
                     SET started_at = NOW() - INTERVAL '20 minutes',
                         last_activity_at = NULL
                     WHERE id = $1 AND status = 'PLAYING'`,
                    [matchId]);

                const fixture = (await pool.query(
                    `SELECT
                         (COALESCE(m.last_activity_at, m.started_at)
                             <= NOW() - INTERVAL '15 minutes')
                             AS idle_15m,
                         m.last_activity_at IS NULL AS no_activity,
                         (SELECT COUNT(*)::int FROM match_players mp
                          WHERE mp.match_id = m.id
                          AND mp.left_at IS NULL) AS present
                     FROM matches m WHERE m.id = $1`,
                    [matchId])).rows[0];

                check("IDLE-A.F fixture: COALESCE(last_activity_at, " +
                    "started_at) is at least 15 minutes old, " +
                    "last_activity_at is NULL, and both players are " +
                    "connected",
                    aged.rowCount === 1 && Boolean(fixture) &&
                    fixture.idle_15m === true &&
                    fixture.no_activity === true &&
                    fixture.present === 2,
                    JSON.stringify(fixture));

                if (!fixture || fixture.idle_15m !== true ||
                    fixture.present !== 2) {
                    throw new Error("IDLE-A fixture is not idle with " +
                        "both players connected");
                }

                const before = await p82Money(matchId, [a, b]);

                h = p82Install({ matchId, pause: "after" });

                const st = {};
                const dt = {};

                const settle = p82Start(() =>
                    MatchSettlementService.settleMatch(matchId, b, {
                        requireIdleSince: {
                            userId: a, timeoutMs: P82_IDLE_MS }
                    }), st);

                const locked = await p82Within(
                    h.state.reached.promise, P82_DEADLINE_MS);

                let disconnect = Promise.resolve(null);
                let waiter = null;
                let pendingAtProof = false;

                if (locked) {

                    disconnect = p82Start(
                        () => recordPlayerLeft(matchId, b), dt);

                    waiter = await p82FindWaiter(
                        h.state.pid, P82_MARK);

                    pendingAtProof = dt.settled === false &&
                        st.settled === false;

                }

                h.openGate();

                const [settleOut, disconnectOut] =
                    await p82Finish([settle, disconnect], h);

                h.restore();

                check("IDLE-A.0 PostgreSQL shows the REAL disconnect " +
                    "waiting on the idle settlement that locked both " +
                    "seats, while both were still pending",
                    locked === true && waiter !== null &&
                    waiter.ungranted >= 1 && pendingAtProof === true,
                    JSON.stringify({ locked, waiter, pendingAtProof,
                        settlementPid: h.state.pid }));

                check("IDLE-A.S the idle forfeit settlement committed",
                    settleOut.status === "fulfilled" &&
                    settleOut.value &&
                    settleOut.value.success === true &&
                    Number(settleOut.value.totalPot) === POT,
                    settleOut.status === "fulfilled"
                        ? JSON.stringify(settleOut.value)
                        : String(st.rejection));

                await p82ForfeitPaid("IDLE-A", matchId, b, a, before);

                const rc = disconnectOut.status === "fulfilled"
                    ? disconnectOut.value : null;
                const left = await leftAt(matchId, b);

                console.log("  NOTE  IDLE-A observed late-disconnect " +
                    `rowCount=${rc}`);

                check(`IDLE-A.7 OBSERVED the late disconnect reported ` +
                    `rowCount=${rc} (0 or 1 accepted) and left_at ` +
                    "agrees with it",
                    (rc === 0 && left === null) ||
                    (rc === 1 && left !== null && left !== undefined),
                    `rowCount=${rc} left_at=${String(left)} ` +
                    `rejection=${String(dt.rejection)}`);

                p82Rel("IDLE-A", h);

            } catch (error) {
                p82Err("IDLE-A", error);
            } finally {
                if (h) {
                    h.openGate();
                    h.restore();
                }
            }

        }

        // ---- IDLE-B: disconnect commits first; idle settlement
        //      refuses ----
        if (p82Ready("IDLE-B")) {

            try {

                const a = await makeUser("p82gA");
                const b = await makeUser("p82gB");
                const matchId = await makeMatch("PLAYING", [
                    { userId: a },
                    { userId: b }
                ]);

                const before = await p82Money(matchId, [a, b]);

                const marked = await recordPlayerLeft(matchId, b);

                let refusal = null;
                try {
                    await MatchSettlementService.settleMatch(matchId, b, {
                        requireIdleSince: {
                            userId: a, timeoutMs: P82_IDLE_MS }
                    });
                } catch (error) {
                    refusal = error;
                }

                const left = await leftAt(matchId, b);

                check("IDLE-B.1 the real disconnect wrote left_at, and " +
                    "the idle forfeit was then refused because a player " +
                    "has disconnected",
                    marked === 1 && left !== null && left !== undefined &&
                    refusal !== null &&
                    /a player has disconnected/.test(refusal.message),
                    refusal ? refusal.message : "no refusal");

                await p82Unchanged("IDLE-B", matchId, [a, b], before);

                check("IDLE-B.REL both pools are idle", p82PoolsIdle());

            } catch (error) {
                p82Err("IDLE-B", error);
            }

        }

        // ====================================================
        // GR. P1F-96 - the GRACE-TIMER forfeit re-check
        // ====================================================
        //
        // P1F-96 made the in-memory grace timer settle through
        // settlePaidMatch with
        //
        //   { requireAbandonedBy: { userId: loserId, graceMs: 0 } }
        //
        // graceMs 0 asks only "is left_at still set?" - the timer has
        // already measured the grace. G6-* above prove the guard at
        // the durable sweep's graceMs; these prove it at graceMs 0,
        // with the same harness, the same real clearPlayerLeft /
        // recordPlayerLeft and the same strict money checks.
        //
        // server.js cannot be imported here (it binds a port), so
        // GR-0 pins the EXACT options object the wiring passes and
        // the two classifier patterns its catch uses; every case below
        // calls MatchSettlementService.settleMatch with that object.
        //
        // GR-M* and GR-W pin the REAL refusal texts the settlePaidMatch
        // catch classifies (P1F-96 M3), produced by the real services
        // rather than typed by hand.
        //
        // Fixture timestamps are explicit (makeMatch writes
        // left_at = NOW() - <seconds>); every wait is proven with
        // pg_blocking_pids or a gate, never with a sleep.

        const GR_OPTS = (loserId) => ({
            requireAbandonedBy: { userId: loserId, graceMs: 0 }
        });

        // The SAME patterns server.js's settlePaidMatch catch uses -
        // GR-0.2 proves they are present there verbatim.
        const GR_CANCELLED = /status is CANCELLED, expected PLAYING/;
        const GR_REFUSED = /no longer abandoned/;
        const GR_ALREADY = /already/i;

        const grRefusal = (matchId, userId) =>
            `Refusing to forfeit match ${matchId}: player ${userId} ` +
            "is no longer abandoned (reconnected or within the grace " +
            "period).";

        const grStatusRefusal = (matchId, status) =>
            `Refusing to settle match ${matchId}: status is ${status}, ` +
            "expected PLAYING.";

        const grTime = (v) =>
            v === null || v === undefined ? v : new Date(v).getTime();

        // ---- GR-0: the options and patterns are the production ones ----
        {
            const { readFile } = await import("node:fs/promises");

            const serverSrc = await readFile(
                new URL("../server.js", import.meta.url), "utf8");

            check("GR-0.1 the server.js grace wiring passes exactly " +
                "{ requireAbandonedBy: { userId: loserId, graceMs: 0 } } " +
                "- the object every GR case below uses",
                /settleMatch:\s*\(matchId, winnerId, loserId\) =>\s*\{[\s\S]{0,700}?return settlePaidMatch\(matchId, winnerId, \{\s*requireAbandonedBy: \{ userId: loserId, graceMs: 0 \}\s*\}\);/
                    .test(serverSrc));

            check("GR-0.2 the settlePaidMatch catch classifies with the " +
                "same two patterns these cases test real messages against",
                serverSrc.includes(
                    "/status is CANCELLED, expected PLAYING/") &&
                serverSrc.includes("/no longer abandoned/") &&
                serverSrc.includes("Boolean(options && " +
                    "options.requireAbandonedBy)"));

            check("GR-0.3 the void's terminal status is the CANCELLED the " +
                "classifier matches",
                VOID_STATUS === "CANCELLED", String(VOID_STATUS));
        }

        // ---- GR-A: reconnect commits before the seat guard ----
        if (p82Ready("GR-A")) {

            let h = null;

            try {

                const a = await makeUser("grAa");
                const b = await makeUser("grAb");
                const matchId = await makeMatch("PLAYING", [
                    { userId: a, leftSecondsAgo: STALE_SECONDS },
                    { userId: b }
                ]);

                const fixtureLeft = await leftAt(matchId, a);

                check("GR-A.F fixture: the leaver's left_at is set " +
                    `${STALE_SECONDS} s ago and the opponent's is NULL`,
                    fixtureLeft !== null && fixtureLeft !== undefined &&
                    (await leftAt(matchId, b)) === null,
                    String(fixtureLeft));

                const before = await p82Money(matchId, [a, b]);

                h = p82Install({ matchId, pause: "before" });

                const st = {};
                const rt = {};

                const settle = p82Start(() =>
                    MatchSettlementService.settleMatch(
                        matchId, b, GR_OPTS(a)), st);

                const atGate = await p82Within(
                    h.state.reached.promise, P82_DEADLINE_MS);

                let reconnect = Promise.resolve(null);
                let reconnectDone = false;
                let settlePaused = false;

                if (atGate) {

                    reconnect = p82Start(
                        () => clearPlayerLeft(matchId, a), rt);

                    // The match row is held; the reconnect does not
                    // need it, so it commits while settlement waits at
                    // the gate in front of its seat lock.
                    reconnectDone = await p82Within(reconnect, 2000);
                    settlePaused = st.settled === false &&
                        h.state.gateOpened === false;

                }

                h.openGate();

                const [settleOut, reconnectOut] =
                    await p82Finish([settle, reconnect], h);

                h.restore();

                check("GR-A.0 the REAL reconnect committed (rowCount 1) " +
                    "while the grace settlement was held in front of its " +
                    "seat lock",
                    atGate === true && reconnectDone === true &&
                    settlePaused === true &&
                    reconnectOut.status === "fulfilled" &&
                    reconnectOut.value === 1,
                    JSON.stringify({ atGate, reconnectDone, settlePaused,
                        reconnect: reconnectOut.status === "fulfilled"
                            ? reconnectOut.value
                            : String(rt.rejection) }));

                const msg = settleOut.status === "rejected"
                    ? (settleOut.reason && settleOut.reason.message) || ""
                    : null;

                check("GR-A.1 the graceMs-0 settlement then refused with " +
                    "the exact no-longer-abandoned text",
                    msg === grRefusal(matchId, a),
                    msg === null ? JSON.stringify(settleOut.value) : msg);

                check("GR-A.2 that text reaches the server.js reconnect-" +
                    "refusal branch: it matches the refusal pattern and " +
                    "neither the 'already' nor the CANCELLED pattern",
                    msg !== null && GR_REFUSED.test(msg) &&
                    !GR_ALREADY.test(msg) && !GR_CANCELLED.test(msg),
                    String(msg));

                await p82Unchanged("GR-A", matchId, [a, b], before);

                check("GR-A.3 left_at is NULL - the reconnect stands",
                    (await leftAt(matchId, a)) === null);

                p82Rel("GR-A", h);

            } catch (error) {
                p82Err("GR-A", error);
            } finally {
                if (h) {
                    h.openGate();
                    h.restore();
                }
            }

        }

        // ---- GR-A2: reconnect waits behind the settlement's seat lock ----
        if (p82Ready("GR-A2")) {

            let h = null;

            try {

                const a = await makeUser("grA2a");
                const b = await makeUser("grA2b");
                const matchId = await makeMatch("PLAYING", [
                    { userId: a, leftSecondsAgo: STALE_SECONDS },
                    { userId: b }
                ]);

                const before = await p82Money(matchId, [a, b]);

                h = p82Install({ matchId, pause: "after" });

                const st = {};
                const rt = {};

                const settle = p82Start(() =>
                    MatchSettlementService.settleMatch(
                        matchId, b, GR_OPTS(a)), st);

                const locked = await p82Within(
                    h.state.reached.promise, P82_DEADLINE_MS);

                let reconnect = Promise.resolve(null);
                let waiter = null;
                let pendingAtProof = false;

                if (locked) {

                    reconnect = p82Start(
                        () => clearPlayerLeft(matchId, a), rt);

                    waiter = await p82FindWaiter(
                        h.state.pid, P82_CLEAR);

                    pendingAtProof = rt.settled === false &&
                        st.settled === false;

                }

                h.openGate();

                const [settleOut, reconnectOut] =
                    await p82Finish([settle, reconnect], h);

                h.restore();

                check("GR-A2.0 PostgreSQL shows the REAL reconnect waiting " +
                    "on the grace settlement that holds both seats, while " +
                    "both were still pending",
                    locked === true && waiter !== null &&
                    waiter.ungranted >= 1 && pendingAtProof === true,
                    JSON.stringify({ locked, waiter, pendingAtProof,
                        settlementPid: h.state.pid }));

                check("GR-A2.S the settlement that took the seat lock first " +
                    "committed the forfeit",
                    settleOut.status === "fulfilled" &&
                    settleOut.value &&
                    settleOut.value.success === true &&
                    Number(settleOut.value.totalPot) === POT,
                    settleOut.status === "fulfilled"
                        ? JSON.stringify(settleOut.value)
                        : String(st.rejection));

                await p82ForfeitPaid("GR-A2", matchId, b, a, before);

                const rc = reconnectOut.status === "fulfilled"
                    ? reconnectOut.value : null;
                const left = await leftAt(matchId, a);

                console.log("  NOTE  GR-A2 observed late-reconnect " +
                    `rowCount=${rc}`);

                check(`GR-A2.7 OBSERVED the late reconnect reported ` +
                    `rowCount=${rc} (0 or 1 accepted), left_at agrees, ` +
                    "and the forfeit is unaffected either way",
                    ((rc === 0 && left !== null && left !== undefined) ||
                        (rc === 1 && left === null)) &&
                    (await matchRow(matchId)).status === "FINISHED" &&
                    (await matchRow(matchId)).winner_id === b,
                    `rowCount=${rc} left_at=${String(left)} ` +
                    `rejection=${String(rt.rejection)}`);

                p82Rel("GR-A2", h);

            } catch (error) {
                p82Err("GR-A2", error);
            } finally {
                if (h) {
                    h.openGate();
                    h.restore();
                }
            }

        }

        // ---- GR-B: settlement holds the locks; nothing after COMMIT
        //      can alter the settled match ----
        if (p82Ready("GR-B")) {

            let h = null;

            try {

                const a = await makeUser("grBa");
                const b = await makeUser("grBb");
                const matchId = await makeMatch("PLAYING", [
                    { userId: a, leftSecondsAgo: STALE_SECONDS },
                    { userId: b }
                ]);

                const before = await p82Money(matchId, [a, b]);

                h = p82Install({ matchId, pause: "after" });

                const st = {};

                const settle = p82Start(() =>
                    MatchSettlementService.settleMatch(
                        matchId, b, GR_OPTS(a)), st);

                const locked = await p82Within(
                    h.state.reached.promise, P82_DEADLINE_MS);

                // A plain read is not blocked by FOR UPDATE: this is the
                // committed left_at the guard is about to re-read.
                const heldLeft = locked
                    ? await leftAt(matchId, a) : undefined;

                h.openGate();

                const [settleOut] = await p82Finish([settle], h);

                h.restore();

                check("GR-B.0 while the settlement held both seats, the " +
                    "leaver's left_at was still set - the only condition " +
                    "under which the graceMs-0 guard lets it through",
                    locked === true && heldLeft !== null &&
                    heldLeft !== undefined,
                    JSON.stringify({ locked, heldLeft }));

                check("GR-B.S the guarded settlement committed",
                    settleOut.status === "fulfilled" &&
                    settleOut.value &&
                    settleOut.value.success === true &&
                    Number(settleOut.value.totalPot) === POT,
                    settleOut.status === "fulfilled"
                        ? JSON.stringify(settleOut.value)
                        : String(st.rejection));

                await p82ForfeitPaid("GR-B", matchId, b, a, before);

                p82Rel("GR-B", h);

                const settledRow = await matchRow(matchId);
                const settledMoney = await p82Money(matchId, [a, b]);
                const settledLeft = await leftAt(matchId, a);

                // A reconnect AFTER the commit: the PLAYING join
                // matches nothing, so it writes nothing.
                const lateRc = await clearPlayerLeft(matchId, a);

                check("GR-B.7 a reconnect after COMMIT matches no row " +
                    "(rowCount 0) and leaves left_at exactly as it was",
                    lateRc === 0 &&
                    grTime(await leftAt(matchId, a)) ===
                        grTime(settledLeft),
                    `rowCount=${lateRc}`);

                let again = null;
                try {
                    await MatchSettlementService.settleMatch(
                        matchId, b, GR_OPTS(a));
                } catch (error) {
                    again = error;
                }

                check("GR-B.8 a repeat GRACE settlement after COMMIT is " +
                    "refused by the FINISHED status guard (exact text), " +
                    "which server.js treats as the benign 'already' case",
                    again !== null &&
                    again.message === `Match ${matchId} is already ` +
                        "FINISHED; refusing to settle it twice." &&
                    GR_ALREADY.test(again.message),
                    again ? again.message : "no refusal");

                check("GR-B.9 nothing changed after COMMIT: status, winner, " +
                    "finished_at, wallets, escrows and every ledger row " +
                    "are identical",
                    p82Same(await matchRow(matchId), settledRow) &&
                    p82Same(await p82Money(matchId, [a, b]),
                        settledMoney),
                    JSON.stringify(await matchRow(matchId)));

                check("GR-B.REL both pools are idle", p82PoolsIdle());

            } catch (error) {
                p82Err("GR-B", error);
            } finally {
                if (h) {
                    h.openGate();
                    h.restore();
                }
            }

        }

        // ---- GR-C: a genuinely abandoned player is still forfeited ----
        if (p82Ready("GR-C")) {

            try {

                const a = await makeUser("grCa");
                const b = await makeUser("grCb");
                const matchId = await makeMatch("PLAYING", [
                    { userId: a, leftSecondsAgo: STALE_SECONDS },
                    { userId: b }
                ]);

                const before = await p82Money(matchId, [a, b]);

                const out = await MatchSettlementService.settleMatch(
                    matchId, b, GR_OPTS(a));

                check("GR-C.S an old left_at (past the grace) with no " +
                    "reconnect: the graceMs-0 forfeit commits to the " +
                    "present player",
                    Boolean(out) && out.success === true &&
                    Number(out.totalPot) === POT,
                    JSON.stringify(out));

                await p82ForfeitPaid("GR-C", matchId, b, a, before);

                check("GR-C.REL both pools are idle", p82PoolsIdle());

            } catch (error) {
                p82Err("GR-C", error);
            }

        }

        // ---- GR-C2: graceMs 0 does not re-impose the grace ----
        //
        // In production the timer arms only after the disconnect
        // write resolves, so left_at is always committed before the
        // timer exists. A left_at committed by the REAL
        // recordPlayerLeft moments ago must therefore be accepted:
        // the grace was measured by the timer, not by this guard.
        if (p82Ready("GR-C2")) {

            try {

                const a = await makeUser("grC2a");
                const b = await makeUser("grC2b");
                const matchId = await makeMatch("PLAYING", [
                    { userId: a },
                    { userId: b }
                ]);

                const marked = await recordPlayerLeft(matchId, a);
                const written = await leftAt(matchId, a);

                check("GR-C2.F the REAL disconnect write committed a " +
                    "left_at just now",
                    marked === 1 && written !== null &&
                    written !== undefined,
                    `rowCount=${marked}`);

                const before = await p82Money(matchId, [a, b]);

                const out = await MatchSettlementService.settleMatch(
                    matchId, b, GR_OPTS(a));

                check("GR-C2.S a just-committed left_at is accepted at " +
                    "graceMs 0 - no false refusal",
                    Boolean(out) && out.success === true &&
                    Number(out.totalPot) === POT,
                    JSON.stringify(out));

                await p82ForfeitPaid("GR-C2", matchId, b, a, before);

            } catch (error) {
                p82Err("GR-C2", error);
            }

        }

        // ---- GR-D: NULL left_at is refused ----
        //
        // Documents the P1F-95 trade-off: if the disconnect write
        // never landed, the grace forfeit is refused rather than
        // taken from a player the database does not show as gone.
        if (p82Ready("GR-D")) {

            try {

                const a = await makeUser("grDa");
                const b = await makeUser("grDb");
                const matchId = await makeMatch("PLAYING", [
                    { userId: a },
                    { userId: b }
                ]);

                const before = await p82Money(matchId, [a, b]);

                let refusal = null;
                try {
                    await MatchSettlementService.settleMatch(
                        matchId, b, GR_OPTS(a));
                } catch (error) {
                    refusal = error;
                }

                check("GR-D.1 with left_at NULL the graceMs-0 forfeit is " +
                    "refused with the exact no-longer-abandoned text",
                    refusal !== null &&
                    refusal.message === grRefusal(matchId, a),
                    refusal ? refusal.message : "no refusal");

                await p82Unchanged("GR-D", matchId, [a, b], before);

                check("GR-D.2 neither left_at was written",
                    (await leftAt(matchId, a)) === null &&
                    (await leftAt(matchId, b)) === null);

                check("GR-D.REL both pools are idle", p82PoolsIdle());

            } catch (error) {
                p82Err("GR-D", error);
            }

        }

        // ---- GR-M: a normal settlement that loses to a void ----
        //
        // The REAL MatchVoidService cancels the match first; the
        // later normal game-over settlement (no options) must be
        // refused with the exact status text the P1F-96 terminal
        // branch matches, and must move nothing.
        if (p82Ready("GR-M")) {

            try {

                const a = await makeUser("grMa");
                const b = await makeUser("grMb");
                const matchId = await makeMatch("PLAYING", [
                    { userId: a, leftSecondsAgo: STALE_SECONDS },
                    { userId: b, leftSecondsAgo: STALE_SECONDS }
                ]);

                const voidOut = await MatchVoidService.voidAbandonedMatch(
                    matchId, { graceMs: P82_GRACE_MS });

                const voidRow = await matchRow(matchId);
                const afterVoid = await p82Money(matchId, [a, b]);
                const voidRows = await ledger(matchId);

                check("GR-M.0 the real void cancelled the match first: " +
                    `${VOID_STATUS}, no winner, both escrows REFUNDED, ` +
                    "exactly two MATCH_REFUND rows of one stake",
                    voidOut && voidOut.ok === true &&
                    voidOut.reason === VOID_RESULT.VOIDED &&
                    voidRow.status === VOID_STATUS &&
                    voidRow.winner_id === null &&
                    afterVoid.escrows.length === 2 &&
                    afterVoid.escrows.every((e) => e.status === "REFUNDED") &&
                    voidRows.length === 2 &&
                    voidRows.every((r) => r.type === "MATCH_REFUND" &&
                        String(r.amount) === String(STAKE)),
                    JSON.stringify({ voidOut, voidRow, voidRows }));

                let refused = null;
                try {
                    await MatchSettlementService.settleMatch(matchId, b);
                } catch (error) {
                    refused = error;
                }

                const msg = refused ? refused.message : null;

                check("GR-M.1 the normal game-over settlement (no options) " +
                    "is refused with the exact CANCELLED status text",
                    msg === grStatusRefusal(matchId, VOID_STATUS),
                    String(msg));

                check("GR-M.2 that text reaches the P1F-96 terminal branch: " +
                    "it matches the CANCELLED pattern and NOT the " +
                    "'already' pattern that is checked before it",
                    msg !== null && GR_CANCELLED.test(msg) &&
                    !GR_ALREADY.test(msg) && !GR_REFUSED.test(msg),
                    String(msg));

                check("GR-M.3 the refused settlement moved nothing: status " +
                    "still CANCELLED, wallets, escrows and ledger identical " +
                    "to just after the void, no MATCH_WIN or MATCH_LOSS",
                    p82Same(await matchRow(matchId), voidRow) &&
                    p82Same(await p82Money(matchId, [a, b]), afterVoid) &&
                    (await ledger(matchId)).every(
                        (r) => r.type === "MATCH_REFUND"),
                    JSON.stringify(await ledger(matchId)));

                let refusedAgain = null;
                try {
                    await MatchSettlementService.settleMatch(
                        matchId, b, GR_OPTS(a));
                } catch (error) {
                    refusedAgain = error;
                }

                check("GR-M.4 a repeat - here a GRACE settlement - gets the " +
                    "same CANCELLED refusal (the status guard runs before " +
                    "the presence guard) and still moves nothing",
                    refusedAgain !== null &&
                    refusedAgain.message ===
                        grStatusRefusal(matchId, VOID_STATUS) &&
                    p82Same(await p82Money(matchId, [a, b]), afterVoid) &&
                    (await ledger(matchId)).length === 2,
                    refusedAgain ? refusedAgain.message : "no refusal");

                check("GR-M.REL both pools are idle", p82PoolsIdle());

            } catch (error) {
                p82Err("GR-M", error);
            }

        }

        // ---- GR-W: WAITING is not terminal cancellation ----
        if (p82Ready("GR-W")) {

            try {

                const a = await makeUser("grWa");
                const b = await makeUser("grWb");
                const matchId = await makeMatch("WAITING", [
                    { userId: a },
                    { userId: b }
                ]);

                const before = await p82Money(matchId, [a, b]);
                const beforeRow = await matchRow(matchId);

                let refused = null;
                try {
                    await MatchSettlementService.settleMatch(matchId, b);
                } catch (error) {
                    refused = error;
                }

                const msg = refused ? refused.message : null;

                check("GR-W.1 a WAITING match is refused with the exact " +
                    "WAITING status text, which matches NONE of the " +
                    "benign patterns - so settlePaidMatch keeps its " +
                    "existing failure branch for it",
                    msg === grStatusRefusal(matchId, "WAITING") &&
                    !GR_CANCELLED.test(msg) && !GR_ALREADY.test(msg) &&
                    !GR_REFUSED.test(msg),
                    String(msg));

                check("GR-W.2 nothing moved: still WAITING, escrows LOCKED, " +
                    "wallets and ledger identical",
                    p82Same(await matchRow(matchId), beforeRow) &&
                    beforeRow.status === "WAITING" &&
                    p82Same(await p82Money(matchId, [a, b]), before) &&
                    (await ledger(matchId)).length === 0,
                    JSON.stringify(await matchRow(matchId)));

                check("GR-W.REL both pools are idle", p82PoolsIdle());

            } catch (error) {
                p82Err("GR-W", error);
            }

        }

        // ---- DL-1: deadlock smoke (probabilistic, not proof) ----
        //
        // Both seats stale. A normal game-over settlement (no guard),
        // the double-abandonment void, a real reconnect and a real
        // disconnect are started together, ten times. Whatever the
        // interleaving, no deadlock may surface and each match must
        // end in exactly one terminal outcome with money conserved.
        if (p82Ready("DL-1")) {

            const DL_ROUNDS = 10;
            const failures = [];
            let deadlocks = 0;
            let finished = 0;
            let voided = 0;

            try {

                for (let round = 0; round < DL_ROUNDS; round += 1) {

                    if (p82.fatal) {
                        break;
                    }

                    const a = await makeUser(`p82h${round}`);
                    const b = await makeUser(`p82i${round}`);
                    const matchId = await makeMatch("PLAYING", [
                        { userId: a, leftSecondsAgo: STALE_SECONDS },
                        { userId: b, leftSecondsAgo: STALE_SECONDS }
                    ]);

                    const before = await p82Money(matchId, [a, b]);

                    const tracks = [{}, {}, {}, {}];

                    const ops = [
                        p82Start(() => MatchSettlementService
                            .settleMatch(matchId, b), tracks[0]),
                        p82Start(() => MatchVoidService
                            .voidAbandonedMatch(matchId,
                                { graceMs: P82_GRACE_MS }), tracks[1]),
                        p82Start(() => clearPlayerLeft(matchId, a),
                            tracks[2]),
                        p82Start(() => recordPlayerLeft(matchId, b),
                            tracks[3])
                    ];

                    const outs = await p82Finish(ops, null);

                    for (const out of outs) {
                        if (out.status === "rejected" &&
                            out.reason && out.reason.code === "40P01") {
                            deadlocks += 1;
                        }
                    }

                    const row = await matchRow(matchId);
                    const after = await p82Money(matchId, [a, b]);
                    const rows = await ledger(matchId);

                    const wins = rows.filter(
                        (r) => r.type === "MATCH_WIN");
                    const losses = rows.filter(
                        (r) => r.type === "MATCH_LOSS");
                    const refunds = rows.filter(
                        (r) => r.type === "MATCH_REFUND");

                    let ok = false;

                    if (row && row.status === "FINISHED") {

                        finished += 1;

                        ok = row.winner_id === b &&
                            wins.length === 1 && losses.length === 1 &&
                            refunds.length === 0 && rows.length === 2 &&
                            String(wins[0].amount) === String(PAYOUT) &&
                            after.escrows.every(
                                (e) => e.status === "SETTLED") &&
                            outs[0].status === "fulfilled" &&
                            (outs[1].status === "fulfilled" &&
                                outs[1].value &&
                                outs[1].value.ok === false);

                    } else if (row && row.status === VOID_STATUS) {

                        voided += 1;

                        ok = row.winner_id === null &&
                            refunds.length === 2 && wins.length === 0 &&
                            losses.length === 0 && rows.length === 2 &&
                            refunds.every((r) =>
                                String(r.amount) === String(STAKE)) &&
                            after.escrows.every(
                                (e) => e.status === "REFUNDED") &&
                            outs[1].status === "fulfilled" &&
                            outs[1].value && outs[1].value.ok === true &&
                            outs[0].status === "rejected" &&
                            /status is CANCELLED/.test(
                                (outs[0].reason &&
                                    outs[0].reason.message) || "");

                    }

                    // Re-baselined 2026-12-13 (fee decided
                    // 2026-12-06): a FINISHED round paid the
                    // winner POT - fee, so the 10% fee recorded
                    // in platform_fees counts toward conservation;
                    // a VOIDED round refunded both stakes, so its
                    // fee is zero.
                    const dlFee = row && row.status === "FINISHED"
                        ? await platformFeeFor(matchId)
                        : 0n;

                    const conserved =
                        p82Total(before) ===
                            p82Total(after) + dlFee &&
                        (await negativeLocked()) === 0;

                    // Presence writes may report 0 or 1; anything
                    // else - a rejection - is a failure.
                    const presenceOk =
                        outs[2].status === "fulfilled" &&
                        outs[3].status === "fulfilled" &&
                        [0, 1].includes(outs[2].value) &&
                        [0, 1].includes(outs[3].value);

                    if (!ok || !conserved || !presenceOk) {
                        failures.push({
                            round,
                            status: row && row.status,
                            ok, conserved, presenceOk,
                            outs: outs.map((o) => o.status === "fulfilled"
                                ? { ok: true, value: o.value }
                                : { ok: false,
                                    code: o.reason && o.reason.code,
                                    message: o.reason &&
                                        o.reason.message })
                        });
                    }

                }

                check("DL-1.1 [SMOKE, not proof] no PostgreSQL deadlock " +
                    "(40P01) surfaced in any round",
                    deadlocks === 0, `deadlocks=${deadlocks}`);

                check("DL-1.2 [SMOKE] every round ended in exactly one " +
                    "terminal outcome (FINISHED by settlement or " +
                    `${VOID_STATUS} by void) with money conserved exactly ` +
                    "and no negative locked balance",
                    failures.length === 0 &&
                    finished + voided === DL_ROUNDS,
                    JSON.stringify({ finished, voided, failures })
                        .slice(0, 2000));

                check("DL-1.REL both pools are idle and appPool.connect " +
                    "was never replaced",
                    p82PoolsIdle() &&
                    appPool.connect === p82OriginalConnect);

            } catch (error) {
                p82Err("DL-1", error);
            }

        }

        // ---- REL-P: the section left nothing behind ----
        check("REL-P appPool.connect is the exact function it was " +
            "before this section, the unscoped sweeps were never " +
            "called, and both pools are idle",
            appPool.connect === p82OriginalConnect &&
            Object.prototype.hasOwnProperty.call(appPool, "connect") ===
                p82HadOwnConnect &&
            unscopedAttempts === p82UnscopedBefore &&
            p82PoolsIdle(),
            `unscoped=${unscopedAttempts - p82UnscopedBefore} ` +
            `app=${appPool.waitingCount}/${appPool.totalCount}/` +
            `${appPool.idleCount} ` +
            `test=${pool.waitingCount}/${pool.totalCount}/` +
            `${pool.idleCount}`);

        // ---- FATAL: do not enter the unbounded teardown ----
        //
        // A race whose operations did not settle may still hold a
        // client; endPool() below waits without bound for it, and
        // the scratch drop would run under live work. Exit here
        // instead, leaving the scratch database in place.
        if (p82.fatal) {

            console.log("\n  P1F-82 FATAL: a race's operations were " +
                "still unsettled after the forced release.\n  " +
                p82.fatal + "\n");

            console.log("  P1F-82 FATAL: the teardown is NOT run. " +
                `scratch database LEFT IN PLACE: ${scratch}\n` +
                "  Remove it only through a separately authorized " +
                "clean-up step.\n");

            console.log(`\n${passed} passed, ${failed} failed\n`);

            await new Promise((resolve) => {
                const flushTimer = setTimeout(resolve, 2000);
                process.stdout.write("", () => {
                    clearTimeout(flushTimer);
                    resolve();
                });
            });

            process.exit(1);

        }
    }

    // ========================================================
    section("27-29. nothing outside this run was touched");
    // ========================================================

    {
        check("27 pre-existing LOCKED escrows unchanged",
            (await foreignLocked()) === snap.locked,
            `${snap.locked} -> ${await foreignLocked()}`);

        check("28 no foreign match changed status",
            (await foreignCensus()) === snap.census,
            `${snap.census} -> ${await foreignCensus()}`);

        check("29 foreign wallet totals unchanged",
            (await foreignWallets()) === snap.wallets,
            `${snap.wallets} -> ${await foreignWallets()}`);

        check("29b no foreign ledger row was created",
            (await foreignLedger()) === snap.ledger,
            `${snap.ledger} -> ${await foreignLedger()}`);

        check("29c no foreign left_at was written or cleared",
            (await foreignLeftAt()) === snap.leftAt,
            `${snap.leftAt} -> ${await foreignLeftAt()}`);

        check("29d no negative locked balance anywhere",
            (await negativeLocked()) === 0);
    }

} finally {

    // CP534X.5: every step runs whatever the earlier ones did, a
    // failure is reported rather than swallowed, and BOTH pools are
    // ended through end() before the drop - the drop must find
    // nothing of ours left to terminate.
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
                // CP401: cleanup touches ONLY the scratch database.
                // dropScratchDatabase asserts the name itself, so a
                // bug here cannot drop anything else.
                if (scratch !== null) {
                    scratchCleanup = await cleanupScratchDatabase(scratch);
                }
            }
        }
    ]);

    section("T. teardown");

    check("T1 the scratch database was dropped", scratchCleanup.dropped);

    check("T2 the application pool was closed BEFORE the drop began",
        appPoolEndedBeforeDrop === true, `ended=${appPool.ended}`);

    check("T3 every teardown step completed",
        teardown.every((step) => step.ok),
        teardown.filter((step) => !step.ok)
            .map((step) => step.name).join(", "));

}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
