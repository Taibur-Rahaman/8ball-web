// ============================================================
// DOUBLE ABANDONMENT - VOID + REFUND BOTH - POSTGRESQL
// ============================================================
//
// Exercises the REAL MatchVoidService.voidAbandonedMatch() and
// the REAL MatchAbandonmentService against a REAL PostgreSQL
// database. The atomicity, the row locks and the concurrency
// assertions are only meaningful against genuine transactions.
//
// ---- FIXTURE SAFETY ----
// This operation MOVES MONEY. Every sweep goes through
// __reapOnlyTheseMatchIdsForTests(); the unscoped production
// sweeps are replaced by tripwires for the duration of this file,
// so an accidental global sweep fails the test instead of
// refunding the developer's live matches.
//
// Direct voidAbandonedMatch() calls name one fixture match id
// explicitly - the operation performs no discovery, so passing
// only fixture ids IS the isolation there.
//
// Foreign state - pre-existing LOCKED escrows, the match census,
// wallet totals, ledger rows, PLAYING matches and left_at values
// - is snapshotted before the first fixture and compared
// afterwards.
//
// Run: node server/tests/DoubleAbandonmentTest.js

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
import {
    bootstrapCleanup,
    endPool,
    runTeardownSteps
} from "./support/suiteTeardown.js";
import crypto from "node:crypto";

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
const GRACE = PLAYING_DISCONNECT_GRACE_MS;

// ---- 2026-12-13 re-baseline (fee decided 2026-12-06, Javed) ----
// The platform keeps 10% of every settled pot, so a settled
// forfeit pays the winner POT - PLATFORM_FEE, not the whole pot.
// Check 14 used to look "flaky" - it passed when the race
// resolved to VOID and failed when it resolved to SETTLED -
// because its isSettled arm asserted the whole pot. It was the
// fee, not the race.
const PLATFORM_FEE = 400000;
const POT = STAKE * 2;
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
        console.log("\nDOUBLE ABANDONMENT - VOID + REFUND BOTH\n");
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

// CP534X.15: both pools are declared before either is built, so a
// failure at any step below can end whichever already exist.
let appPool = null;
let pool = null;

// CP534V: from here to the main try a throw or an exit would
// orphan the scratch database, so every step cleans it up first.
// CP534X.15: and ends every pool built so far BEFORE the drop, each
// failure reported by name; the original error is what escapes.
const bootstrapFailed = async (error) => {
    await bootstrapCleanup({
        pools: [["the test pool", () => pool],
            ["the application pool", () => appPool]],
        drop: () => cleanupScratchDatabase(scratch)
    });
    throw error;
};

// CP534X.6: the APPLICATION pool - config/database.js's default
// export. MatchVoidService.voidAbandonedMatch and
// MatchSettlementService.settleMatch connect through it, and
// service() below builds MatchAbandonmentService with no db, so it
// falls back to it too. Taken first, right after the redirect, so it
// is built from the redirected DB_* and is in hand for the finally;
// left open, the drop's backend termination would kill its idle
// clients (57P01), as CP534X.3 saw in TurnTimeoutTest.
appPool = (await import("../config/database.js")
    .catch(bootstrapFailed)).default;

pool = await (async () => scratchPool(scratch))()
    .catch(bootstrapFailed);

// ---- IMPORTED AFTER THE REDIRECT ----
const { default: MatchVoidService, VOID_RESULT, VOID_STATUS } =
    await import("../services/MatchVoidService.js").catch(bootstrapFailed);

const { default: MatchAbandonmentService, ABANDONMENT } =
    await import("../services/MatchAbandonmentService.js").catch(bootstrapFailed);

const { default: MatchSettlementService } =
    await import("../services/MatchSettlementService.js").catch(bootstrapFailed);

const { recordPlayerLeft } =
    await import("../net/playerPresence.js").catch(bootstrapFailed);


try {
    await pool.query("SELECT 1");
} catch (error) {
    console.log("\nDOUBLE ABANDONMENT - VOID + REFUND BOTH\n");
    console.log(
        "  SKIPPED - PostgreSQL unreachable " +
        `(${error.code || error.message})`
    );
    console.log(
        "  These tests require a live database. They have NOT " +
        "been executed.\n"
    );
    // CP534X.15: both pools ended before the drop, nothing swallowed -
    // and a SKIP only when every cleanup step succeeded.
    const released = await bootstrapCleanup({
        pools: [["the test pool", () => pool],
            ["the application pool", () => appPool]],
        drop: () => cleanupScratchDatabase(scratch)
    });
    process.exit(released.ok ? 2 : 1);
}

// ------------------------------------------------------------
// UNSCOPED SWEEP TRIPWIRES
// ------------------------------------------------------------

let unscopedAttempts = 0;

for (const name of [
    "reapAbandonedMatches", "reconcilePlayingMatches"
]) {
    MatchAbandonmentService.prototype[name] = function () {
        unscopedAttempts += 1;
        throw new Error(
            `unscoped ${name}() called from the isolated ` +
            "double-abandonment test - refused"
        );
    };
}

// ------------------------------------------------------------

/** "d11d_" (5) + label (<=6) + "_" (1) + 12 = <= 24 chars */
async function makeUser(label) {

    const id = crypto.randomUUID();
    const shortLabel = String(label).slice(0, 6);
    const unique = id.replace(/-/g, "").slice(0, 12);
    const tag = `d11d_${shortLabel}_${unique}`;
    const email = `${unique}@t.invalid`;

    if (tag.length > 30 || email.length > 30) {
        throw new Error(
            `fixture tag too long: "${tag}" (${tag.length})`
        );
    }

    await pool.query(
        `INSERT INTO users (id, username, email, password_hash)
         VALUES ($1, $2, $3, $4)`,
        [id, tag, email, "x"]);

    await pool.query(
        `INSERT INTO wallets
             (user_id, available_balance, locked_balance)
         VALUES ($1, $2, 0)`,
        [id, START_AVAILABLE]);

    created.users.push(id);

    return id;

}

const STALE_SECONDS = (GRACE / 1000) + 60;
const FRESH_SECONDS = 5;

async function makeMatch(status, seats) {

    const matchId = crypto.randomUUID();

    await pool.query(
        `INSERT INTO matches
             (id, mode, entry_fee, pot_amount, status,
              created_at, started_at)
         VALUES ($1, '1V1', $2, $3, $4,
                 NOW() - INTERVAL '20 minutes',
                 NOW() - INTERVAL '15 minutes')`,
        [matchId, STAKE, STAKE * seats.length, status]);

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
                    ? null : String(s.leftSecondsAgo)
            ]);

        seat += 1;

        await pool.query(
            `UPDATE wallets
             SET available_balance = available_balance - $1,
                 locked_balance = locked_balance + $1
             WHERE user_id = $2`,
            [STAKE, s.userId]);

        await pool.query(
            `INSERT INTO escrows (match_id, user_id, amount, status)
             VALUES ($1, $2, $3, 'LOCKED')`,
            [matchId, s.userId, STAKE]);

    }

    return matchId;

}

/** Both players stale past the grace - the void condition. */
async function makeDoubleAbandoned(labelA, labelB) {
    const a = await makeUser(labelA);
    const b = await makeUser(labelB);
    const matchId = await makeMatch("PLAYING", [
        { userId: a, leftSecondsAgo: STALE_SECONDS },
        { userId: b, leftSecondsAgo: STALE_SECONDS - 20 }
    ]);
    return { a, b, matchId };
}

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
        `SELECT user_id, type, amount, balance_before, balance_after
         FROM wallet_transactions
         WHERE reference_id = $1 ORDER BY type, user_id`,
        [matchId]);
    return r.rows;
}

async function reconnect(matchId, userId) {
    await pool.query(
        `UPDATE match_players SET left_at = NULL
         WHERE match_id = $1 AND user_id = $2`, [matchId, userId]);
}

const others = () =>
    created.matches.length ? created.matches : [crypto.randomUUID()];
const otherUsers = () =>
    created.users.length ? created.users : [crypto.randomUUID()];

async function foreignSnapshot() {
    const locked = await pool.query(
        `SELECT COUNT(*)::int n, COALESCE(SUM(amount),0)::bigint t
         FROM escrows WHERE status='LOCKED'
         AND match_id <> ALL($1::uuid[])`, [others()]);
    const census = await pool.query(
        `SELECT status, COUNT(*)::int n FROM matches
         WHERE id <> ALL($1::uuid[])
         GROUP BY status ORDER BY status`, [others()]);
    const wallets = await pool.query(
        `SELECT COALESCE(SUM(available_balance),0)::bigint a,
                COALESCE(SUM(locked_balance),0)::bigint l
         FROM wallets WHERE user_id <> ALL($1::uuid[])`,
        [otherUsers()]);
    const led = await pool.query(
        `SELECT COUNT(*)::int n FROM wallet_transactions
         WHERE reference_id <> ALL($1::uuid[])`, [others()]);
    const playing = await pool.query(
        `SELECT COUNT(*)::int n FROM matches
         WHERE status='PLAYING' AND id <> ALL($1::uuid[])`,
        [others()]);
    const left = await pool.query(
        `SELECT COUNT(*)::int n FROM match_players
         WHERE left_at IS NOT NULL
         AND match_id <> ALL($1::uuid[])`, [others()]);
    return JSON.stringify({
        locked: locked.rows[0],
        census: census.rows,
        wallets: wallets.rows[0],
        ledger: led.rows[0].n,
        playing: playing.rows[0].n,
        left: left.rows[0].n
    });
}

async function negativeLocked() {
    const r = await pool.query(
        "SELECT COUNT(*)::int n FROM wallets " +
        "WHERE locked_balance < 0");
    return r.rows[0].n;
}

const voidIt = (matchId, extra = {}) =>
    MatchVoidService.voidAbandonedMatch(
        matchId, { graceMs: GRACE, ...extra });

function service(poolGames = new Map(), deps = {}) {
    const svc = new MatchAbandonmentService({ poolGames, ...deps });
    svc.bootedAt = Date.now() - 10 * 60 * 1000;
    return svc;
}

async function cleanup() {
    for (const m of created.matches) {
        await pool.query(
            "DELETE FROM wallet_transactions WHERE reference_id=$1",
            [m]).catch(() => {});
        await pool.query("DELETE FROM escrows WHERE match_id=$1",
            [m]).catch(() => {});
        await pool.query(
            "DELETE FROM match_players WHERE match_id=$1", [m])
            .catch(() => {});
        await pool.query("DELETE FROM matches WHERE id=$1", [m])
            .catch(() => {});
    }
    for (const u of created.users) {
        await pool.query(
            "DELETE FROM wallet_transactions WHERE user_id=$1",
            [u]).catch(() => {});
        await pool.query("DELETE FROM wallets WHERE user_id=$1",
            [u]).catch(() => {});
        await pool.query("DELETE FROM users WHERE id=$1", [u])
            .catch(() => {});
    }
}

console.log("\nDOUBLE ABANDONMENT - VOID + REFUND BOTH (PostgreSQL)\n");

const before = await foreignSnapshot().catch(bootstrapFailed);

console.log(`  (foreign snapshot taken)\n`);

try {

    // ========================================================
    section("0. both pools are on the scratch database");
    // ========================================================
    //
    // CP534X.6: before any behaviour. The reachability gate above
    // only ever asked the TEST pool; the void, the abandonment
    // service and settlement write through the application pool.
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
    section("1-8. both abandoned -> void + refund both");
    // ========================================================

    {
        const { a, b, matchId } =
            await makeDoubleAbandoned("v1a", "v1b");

        const beforeA = await wallet(a);
        const beforeB = await wallet(b);

        const result = await voidIt(matchId);

        check("1a the void succeeded",
            result.ok === true &&
            result.reason === VOID_RESULT.VOIDED &&
            result.refundedCount === 2 &&
            result.refundedAmount === STAKE * 2,
            JSON.stringify(result));

        const afterA = await wallet(a);
        const afterB = await wallet(b);

        check("1  player A refunded exactly",
            afterA.available === beforeA.available + STAKE &&
            afterA.locked === beforeA.locked - STAKE,
            `${beforeA.available}/${beforeA.locked} -> ` +
            `${afterA.available}/${afterA.locked}`);

        check("3  player B refunded exactly",
            afterB.available === beforeB.available + STAKE &&
            afterB.locked === beforeB.locked - STAKE,
            `${beforeB.available}/${beforeB.locked} -> ` +
            `${afterB.available}/${afterB.locked}`);

        check("2  both escrows REFUNDED",
            (await escrows(matchId))
                .every((e) => e.status === "REFUNDED"),
            JSON.stringify(await escrows(matchId)));

        const rows = await ledger(matchId);

        check("4  exactly two MATCH_REFUND rows, one per player",
            rows.length === 2 &&
            rows.every((r) => r.type === "MATCH_REFUND") &&
            new Set(rows.map((r) => r.user_id)).size === 2,
            JSON.stringify(rows));

        check("4b each refund is a positive stake",
            rows.every((r) => Number(r.amount) === STAKE));

        check("4c balance_before/after track available balance",
            rows.every((r) =>
                Number(r.balance_after) -
                Number(r.balance_before) === STAKE));

        check("5  NO MATCH_WIN",
            rows.filter((r) => r.type === "MATCH_WIN")
                .length === 0);

        check("6  NO MATCH_LOSS",
            rows.filter((r) => r.type === "MATCH_LOSS")
                .length === 0);

        const m = await matchRow(matchId);

        check("7  winner_id remains NULL",
            m.winner_id === null, String(m.winner_id));

        check("8a match is terminal",
            m.status === VOID_STATUS, m.status);

        check("8b finished_at populated",
            m.finished_at !== null);

        check("8c no money is left locked for this match",
            afterA.locked === beforeA.locked - STAKE &&
            afterB.locked === beforeB.locked - STAKE);
    }

    // ========================================================
    section("9-10, 17-18. the void condition is strict");
    // ========================================================

    {
        // One player still connected.
        const a = await makeUser("oneA");
        const b = await makeUser("oneB");

        const matchId = await makeMatch("PLAYING", [
            { userId: a, leftSecondsAgo: STALE_SECONDS },
            { userId: b }
        ]);

        const beforeA = await wallet(a);

        const result = await voidIt(matchId);

        check("9  one player present -> NO void",
            result.ok === false &&
            result.reason === VOID_RESULT.NOT_BOTH_ABANDONED,
            JSON.stringify(result));

        check("9b nothing moved",
            JSON.stringify(await wallet(a)) ===
                JSON.stringify(beforeA) &&
            (await escrows(matchId))
                .every((e) => e.status === "LOCKED") &&
            (await matchRow(matchId)).status === "PLAYING");

        check("18 missing left_at on either player -> no void",
            (await ledger(matchId)).length === 0);
    }

    {
        // One stale, one FRESH - grace has not run out.
        const a = await makeUser("frshA");
        const b = await makeUser("frshB");

        const matchId = await makeMatch("PLAYING", [
            { userId: a, leftSecondsAgo: STALE_SECONDS },
            { userId: b, leftSecondsAgo: FRESH_SECONDS }
        ]);

        const result = await voidIt(matchId);

        check("17 BOTH must be STALE, not merely absent",
            result.ok === false &&
            result.reason === VOID_RESULT.NOT_BOTH_ABANDONED &&
            (await matchRow(matchId)).status === "PLAYING");
    }

    {
        // Reconnect before the void.
        const { a, matchId } =
            await makeDoubleAbandoned("rcnA", "rcnB");

        await reconnect(matchId, a);

        const result = await voidIt(matchId);

        check("10 a reconnect before commit refuses the void",
            result.ok === false &&
            result.reason === VOID_RESULT.NOT_BOTH_ABANDONED,
            JSON.stringify(result));

        check("10b escrows still LOCKED, match still PLAYING",
            (await escrows(matchId))
                .every((e) => e.status === "LOCKED") &&
            (await matchRow(matchId)).status === "PLAYING" &&
            (await ledger(matchId)).length === 0);

        // Drop again - and it becomes eligible again.
        await pool.query(
            `UPDATE match_players
             SET left_at = NOW() - ($3 || ' seconds')::interval
             WHERE match_id = $1 AND user_id = $2`,
            [matchId, a, String(STALE_SECONDS)]);

        const second = await voidIt(matchId);

        check("10c disconnect -> reconnect -> disconnect voids",
            second.ok === true &&
            second.reason === VOID_RESULT.VOIDED,
            JSON.stringify(second));
    }

    // ========================================================
    section("11-14. repeats and races");
    // ========================================================

    {
        const { a, b, matchId } =
            await makeDoubleAbandoned("repA", "repB");

        const beforeA = await wallet(a);
        const beforeB = await wallet(b);

        await voidIt(matchId);

        const afterFirst = await wallet(a);

        const again = await voidIt(matchId);

        check("11a a repeat is a benign ALREADY_VOIDED",
            again.ok === true &&
            again.reason === VOID_RESULT.ALREADY_VOIDED &&
            again.refundedCount === 0,
            JSON.stringify(again));

        check("11 no double refund",
            JSON.stringify(await wallet(a)) ===
                JSON.stringify(afterFirst) &&
            (await wallet(a)).available ===
                beforeA.available + STAKE);

        check("11b still exactly two ledger rows",
            (await ledger(matchId)).length === 2);

        check("11c and B was not double credited either",
            (await wallet(b)).available ===
                beforeB.available + STAKE);
    }

    {
        // Four concurrent voids.
        const { a, b, matchId } =
            await makeDoubleAbandoned("cncA", "cncB");

        const beforeA = await wallet(a);
        const beforeB = await wallet(b);

        const results = await Promise.allSettled([
            voidIt(matchId), voidIt(matchId),
            voidIt(matchId), voidIt(matchId)
        ]);

        const voided = results.filter((r) =>
            r.status === "fulfilled" &&
            r.value.reason === VOID_RESULT.VOIDED);

        check("12a exactly ONE of four actually voided",
            voided.length === 1,
            JSON.stringify(results.map((r) =>
                r.status === "fulfilled"
                    ? r.value.reason : "rejected")));

        check("12 exactly one refund each",
            (await wallet(a)).available ===
                beforeA.available + STAKE &&
            (await wallet(b)).available ===
                beforeB.available + STAKE);

        check("12b exactly two ledger rows",
            (await ledger(matchId)).length === 2);

        check("12c no negative locked balances",
            (await negativeLocked()) === 0);
    }

    {
        // The durable sweep racing direct voids.
        const { a, b, matchId } =
            await makeDoubleAbandoned("swpA", "swpB");

        const beforeA = await wallet(a);

        await Promise.allSettled([
            service().__reapOnlyTheseMatchIdsForTests([matchId]),
            voidIt(matchId),
            service().__reapOnlyTheseMatchIdsForTests([matchId])
        ]);

        check("13 sweep vs direct void -> exactly one outcome",
            (await wallet(a)).available ===
                beforeA.available + STAKE &&
            (await ledger(matchId)).length === 2 &&
            (await matchRow(matchId)).status === VOID_STATUS,
            JSON.stringify(await ledger(matchId)));

        check("13b still no winner",
            (await matchRow(matchId)).winner_id === null);

        check("13c the reaper reports it as VOIDED",
            (await service()
                .__reapOnlyTheseMatchIdsForTests([matchId]))
                .examined === 0,
            "already terminal, so no longer a candidate");
    }

    {
        // Settlement racing a void. Both are terminal
        // transitions from PLAYING; exactly one must win, and
        // whichever it is must be internally consistent.
        const { a, b, matchId } =
            await makeDoubleAbandoned("racA", "racB");

        const beforeA = await wallet(a);
        const beforeB = await wallet(b);

        await Promise.allSettled([
            voidIt(matchId),
            MatchSettlementService.settleMatch(matchId, b)
        ]);

        const m = await matchRow(matchId);
        const rows = await ledger(matchId);
        const esc = await escrows(matchId);

        const isVoid =
            m.status === VOID_STATUS &&
            m.winner_id === null &&
            rows.length === 2 &&
            rows.every((r) => r.type === "MATCH_REFUND") &&
            esc.every((e) => e.status === "REFUNDED") &&
            (await wallet(a)).available ===
                beforeA.available + STAKE &&
            (await wallet(b)).available ===
                beforeB.available + STAKE;

        const isSettled =
            m.status === "FINISHED" &&
            m.winner_id === b &&
            rows.length === 2 &&
            rows.some((r) => r.type === "MATCH_WIN") &&
            rows.some((r) => r.type === "MATCH_LOSS") &&
            esc.every((e) => e.status === "SETTLED") &&
            (await wallet(b)).available ===
                beforeB.available + PAYOUT;

        check("14 settlement vs void -> exactly one clean outcome",
            (isVoid || isSettled) && !(isVoid && isSettled),
            `status=${m.status} winner=${m.winner_id} ` +
            `ledger=${JSON.stringify(rows.map((r) => r.type))} ` +
            `escrows=${JSON.stringify(esc.map((e) => e.status))}`);

        check("14b no mixed ledger",
            !(rows.some((r) => r.type === "MATCH_REFUND") &&
              rows.some((r) => r.type === "MATCH_WIN")),
            JSON.stringify(rows));

        check("14c no partial escrow state",
            new Set(esc.map((e) => e.status)).size === 1,
            JSON.stringify(esc));
    }

    // ========================================================
    section("15-16. forced failure rolls back completely");
    // ========================================================

    {
        const { a, b, matchId } =
            await makeDoubleAbandoned("rbkA", "rbkB");

        const beforeA = await wallet(a);
        const beforeB = await wallet(b);

        let threw = false;

        try {
            // Fault injected AFTER the FIRST wallet update, so
            // one player has been credited in the uncommitted
            // transaction and the other has not.
            await voidIt(matchId, {
                _afterWalletUpdate: () => {
                    throw new Error("forced void fault");
                }
            });
        } catch {
            threw = true;
        }

        check("15a the failure propagated",
            threw === true);

        check("15  BOTH wallets unchanged",
            JSON.stringify(await wallet(a)) ===
                JSON.stringify(beforeA) &&
            JSON.stringify(await wallet(b)) ===
                JSON.stringify(beforeB),
            "one refunded and the other not would be the worst " +
            "possible outcome");

        check("15b both escrows still LOCKED",
            (await escrows(matchId))
                .every((e) => e.status === "LOCKED"));

        check("15c match still PLAYING",
            (await matchRow(matchId)).status === "PLAYING");

        check("15d no ledger rows",
            (await ledger(matchId)).length === 0);

        const clean = await voidIt(matchId);

        check("16 the next clean invocation recovers it",
            clean.ok === true &&
            clean.reason === VOID_RESULT.VOIDED &&
            (await wallet(a)).available ===
                beforeA.available + STAKE &&
            (await wallet(b)).available ===
                beforeB.available + STAKE &&
            (await matchRow(matchId)).status === VOID_STATUS,
            JSON.stringify(clean));
    }

    // ========================================================
    section("19-22. non-candidates are untouched");
    // ========================================================

    for (const status of ["WAITING", "FINISHED", "CANCELLED"]) {

        const a = await makeUser(status.slice(0, 5).toLowerCase());
        const b = await makeUser("o" + status.slice(0, 4));

        const matchId = await makeMatch(status, [
            { userId: a, leftSecondsAgo: STALE_SECONDS },
            { userId: b, leftSecondsAgo: STALE_SECONDS }
        ]);

        const beforeA = await wallet(a);

        const result = await voidIt(matchId);

        if (status === "CANCELLED") {
            check(`21 ${status} is a benign no-op`,
                result.ok === true &&
                result.reason === VOID_RESULT.ALREADY_VOIDED &&
                result.refundedCount === 0,
                JSON.stringify(result));
        } else {
            check(`19/20 ${status} is refused`,
                result.ok === false &&
                result.reason === VOID_RESULT.NOT_PLAYING,
                JSON.stringify(result));
        }

        check(`19b ${status}: nothing moved`,
            JSON.stringify(await wallet(a)) ===
                JSON.stringify(beforeA) &&
            (await escrows(matchId))
                .every((e) => e.status === "LOCKED") &&
            (await matchRow(matchId)).status === status &&
            (await ledger(matchId)).length === 0);

    }

    {
        const r = await voidIt(crypto.randomUUID());

        check("22 an unknown match is a controlled NOT_FOUND",
            r.ok === false && r.reason === VOID_RESULT.NOT_FOUND,
            JSON.stringify(r));

        let threw = false;

        try {
            await MatchVoidService.voidAbandonedMatch(
                crypto.randomUUID(), {});
        } catch {
            threw = true;
        }

        check("22b a missing graceMs is refused outright",
            threw === true,
            "a caller that has not thought about the grace " +
            "period must not void a match");
    }

    // ========================================================
    section("26. restart simulation - empty poolGames");
    // ========================================================

    {
        const { a, b, matchId } =
            await makeDoubleAbandoned("rstA", "rstB");

        const beforeA = await wallet(a);
        const beforeB = await wallet(b);

        // Exactly the state a process restart produces.
        const summary = await service(new Map())
            .__reapOnlyTheseMatchIdsForTests([matchId]);

        check("26a the durable sweep voids it from the database " +
            "alone",
            summary.voided === 1 &&
            summary.outcomes[0].reason === ABANDONMENT.VOIDED,
            JSON.stringify(summary));

        check("26b both refunded",
            (await wallet(a)).available ===
                beforeA.available + STAKE &&
            (await wallet(b)).available ===
                beforeB.available + STAKE);

        check("26c terminal, no winner",
            (await matchRow(matchId)).status === VOID_STATUS &&
            (await matchRow(matchId)).winner_id === null);

        check("26d no fake socket or user identity was needed",
            (await ledger(matchId)).every(
                (r) => r.type === "MATCH_REFUND"));
    }

    // ========================================================
    section("27. the test-only scope cannot widen");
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
            check(`27 ${label} rejected`, threw);
        };

        await reject("no argument", undefined);
        await reject("null", null);
        await reject("empty array", []);
        await reject("non-array", "all");
        await reject("malformed uuid", ["'; DROP TABLE matches--"]);
        await reject("null member", [crypto.randomUUID(), null]);

        check("27g the unscoped sweeps were NEVER called",
            unscopedAttempts === 0,
            `attempts=${unscopedAttempts}`);
    }

    // ========================================================
    section("28. concurrent abandonment is exactly-once");
    // ========================================================
    //
    // The money was already exactly-once (match row lock in both
    // money transactions). What was NOT proven - and, for the
    // winner-departs-mid-decision case, not true - is that the
    // OUTCOME is the right one exactly once: one SETTLED/VOIDED
    // classification, one terminal notification, and never a
    // payout to a winner who had also abandoned (CP536).

    {
        // Four concurrent sweeps, one seat stale, other present.
        const a = await makeUser("c28a");
        const b = await makeUser("c28b");
        const matchId = await makeMatch("PLAYING", [
            { userId: a, leftSecondsAgo: STALE_SECONDS },
            { userId: b }
        ]);
        const beforeB = await wallet(b);
        let settledNotes = 0;
        const deps = { onMatchSettled: () => { settledNotes += 1; } };

        const outcomes = await Promise.all([
            service(new Map(), deps).reconcileMatch(matchId),
            service(new Map(), deps).reconcileMatch(matchId),
            service(new Map(), deps).reconcileMatch(matchId),
            service(new Map(), deps).reconcileMatch(matchId)
        ]);

        check("28a exactly one of four concurrent sweeps SETTLED",
            outcomes.filter((o) =>
                o.reason === ABANDONMENT.SETTLED).length === 1 &&
            outcomes.filter((o) =>
                o.reason === ABANDONMENT.ALREADY_SETTLED).length === 3,
            JSON.stringify(outcomes.map((o) => o.reason)));

        check("28b winner paid exactly once, notified exactly once",
            (await wallet(b)).available ===
                beforeB.available + PAYOUT &&
            settledNotes === 1 &&
            (await ledger(matchId)).length === 2,
            `notes=${settledNotes}`);
    }

    {
        // Four concurrent sweeps, both seats stale.
        const { a, b, matchId } =
            await makeDoubleAbandoned("c28c", "c28d");
        const beforeA = await wallet(a);
        const beforeB = await wallet(b);
        let voidNotes = 0;
        const deps = { onMatchVoided: () => { voidNotes += 1; } };

        const outcomes = await Promise.all([
            service(new Map(), deps).reconcileMatch(matchId),
            service(new Map(), deps).reconcileMatch(matchId),
            service(new Map(), deps).reconcileMatch(matchId),
            service(new Map(), deps).reconcileMatch(matchId)
        ]);

        check("28c exactly one of four concurrent sweeps VOIDED",
            outcomes.filter((o) =>
                o.reason === ABANDONMENT.VOIDED).length === 1 &&
            outcomes.filter((o) =>
                o.reason === ABANDONMENT.ALREADY_VOIDED).length === 3,
            JSON.stringify(outcomes.map((o) => o.reason)));

        check("28d both refunded exactly once, notified exactly once",
            (await wallet(a)).available ===
                beforeA.available + STAKE &&
            (await wallet(b)).available ===
                beforeB.available + STAKE &&
            voidNotes === 1 &&
            (await ledger(matchId)).length === 2,
            `notes=${voidNotes}`);
    }

    {
        // The winner disconnects DURING the decision. The
        // departure is attempted from inside the settle call -
        // after inspect, before the money transaction - which
        // is exactly the window that used to pay an absent
        // winner. Serialised, it must wait for the outcome and
        // then update nothing (match already FINISHED).
        const a = await makeUser("c28e");
        const b = await makeUser("c28f");
        const matchId = await makeMatch("PLAYING", [
            { userId: a, leftSecondsAgo: STALE_SECONDS },
            { userId: b }
        ]);
        const beforeB = await wallet(b);

        let departure = null;
        let departureSettled = false;
        let departureSettledDuringDecision = null;

        const svc = service(new Map(), {
            settleMatch: async (id, winnerId, options) => {
                departure = recordPlayerLeft(id, winnerId)
                    .then((rows) => {
                        departureSettled = true;
                        return rows;
                    });
                // Give the departure every chance to land first.
                await new Promise((r) => setTimeout(r, 250));
                departureSettledDuringDecision = departureSettled;
                return MatchSettlementService.settleMatch(
                    id, winnerId, options);
            }
        });

        const outcome = await svc.reconcileMatch(matchId);
        const departureRows = await departure;

        check("28e departure during the decision cannot land inside it",
            departureSettledDuringDecision === false &&
            departureRows === 0,
            `settledDuring=${departureSettledDuringDecision} ` +
            `rows=${departureRows}`);

        check("28f the present-at-decision winner is paid once",
            outcome.reason === ABANDONMENT.SETTLED &&
            (await wallet(b)).available ===
                beforeB.available + PAYOUT &&
            (await matchRow(matchId)).status === "FINISHED",
            JSON.stringify(outcome));
    }

    {
        // The other linearisation: the winner's departure
        // commits BEFORE the sweep decides (one stale, one
        // freshly departed). CP536: void + refund both, never
        // pay the absent seat.
        const a = await makeUser("c28g");
        const b = await makeUser("c28h");
        const matchId = await makeMatch("PLAYING", [
            { userId: a, leftSecondsAgo: STALE_SECONDS },
            { userId: b, leftSecondsAgo: FRESH_SECONDS }
        ]);
        const beforeA = await wallet(a);
        const beforeB = await wallet(b);

        const outcome = await service().reconcileMatch(matchId);

        check("28g both departed at decision -> VOIDED, no winner paid",
            outcome.reason === ABANDONMENT.VOIDED &&
            (await wallet(a)).available ===
                beforeA.available + STAKE &&
            (await wallet(b)).available ===
                beforeB.available + STAKE &&
            (await matchRow(matchId)).winner_id === null &&
            (await ledger(matchId)).every(
                (r) => r.type === "MATCH_REFUND"),
            JSON.stringify(outcome));
    }

    // ========================================================
    section("23-25. nothing outside this run was touched");
    // ========================================================

    {
        const after = await foreignSnapshot();

        check("23/24/25 foreign state byte-for-byte unchanged",
            after === before,
            `\n    before ${before}\n    after  ${after}`);

        check("25b no negative locked balance anywhere",
            (await negativeLocked()) === 0);
    }

} finally {

    // CP534X.6: every step runs whatever the earlier ones did, a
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
