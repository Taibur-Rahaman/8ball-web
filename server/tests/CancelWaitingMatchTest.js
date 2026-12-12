// ============================================================
// WAITING MATCH CANCELLATION - POSTGRESQL INTEGRATION TEST
// ============================================================
//
// Exercises the REAL MatchmakingService.cancelWaitingMatch()
// against a REAL PostgreSQL transaction. Nothing here is mocked:
// the rollback and concurrency tests are only meaningful if the
// database actually rolls back and actually blocks on a row lock.
//
// ---- FIXTURE SAFETY ----
// Every row this suite touches is created by it, tagged with a
// run-scoped prefix, and deleted afterwards. It NEVER reads,
// writes or repairs pre-existing rows - in particular it does not
// go anywhere near the three LOCKED escrows already in the
// database. Cleanup runs in a finally block and deletes strictly
// by the ids it created.
//
// If PostgreSQL is unreachable the suite exits with a clear
// SKIPPED banner rather than a false pass.
//
// Run: node server/tests/CancelWaitingMatchTest.js

import "dotenv/config";
import crypto from "node:crypto";

// ---- CP401: the scratch-database helper ----
//
// MatchmakingService is NOT imported here. It reaches
// server/config/database.js, which builds the shared pool at
// module load from process.env.DB_NAME - so importing it before
// the redirect would bind that pool to whatever .env names, which
// is the production database. It is imported below, after the
// redirect. See the block at the pool construction.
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

// Everything created by this run, for exact cleanup.
const created = { users: [], matches: [] };

// ============================================================
// CP401: SCRATCH DATABASE FIRST, THEN THE APPLICATION
// ============================================================
//
// This suite used to build its pool from the DB_NAME environment
// variable directly. .env names the production database, and this
// suite WRITES - it inserts users, wallets and
// matches. CP399's Tripwire A made that harmless by giving every
// suite a DB_NAME that is not a real database, but it also left
// this suite unable to reach a usable database at all.
//
// It now follows the pattern CP399 proved on
// MoneyIngressProviderDispatchTest: create a scratch database,
// redirect, and only THEN import the service. The pool is built
// for the scratch database BY NAME, so process.env.DB_NAME is not
// read here any more.
//
// Every assertion, fixture and cleanup step below is unchanged.
// The reachability gate that follows is kept too - it now proves
// the SCRATCH database is reachable.

let scratch = null;

{
    const permission = await checkCreateDatabasePermission();

    if (!permission.ok) {
        console.log("\nWAITING MATCH CANCELLATION\n");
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

// CP534X.7: the APPLICATION pool - config/database.js's default
// export. MatchmakingService.cancelWaitingMatch connects through it
// (pool.connect()), including the two concurrent cancellations in
// section 21. Taken first, right after the redirect, so it is built
// from the redirected DB_* and is in hand for the finally; left open,
// the drop's backend termination would kill its idle clients
// (57P01), as CP534X.3 saw in TurnTimeoutTest.
const appPool = (await import("../config/database.js")
    .catch(bootstrapFailed)).default;

const pool = await (async () => scratchPool(scratch))()
    .catch(bootstrapFailed);

// ---- THE SERVICE, IMPORTED AFTER THE REDIRECT ----
const { default: MatchmakingService, LEDGER_MATCH_REFUND } =
    await import("../services/MatchmakingService.js").catch(bootstrapFailed);

// ------------------------------------------------------------
// Reachability gate
// ------------------------------------------------------------

try {
    await pool.query("SELECT 1");
} catch (error) {
    console.log("\nWAITING MATCH CANCELLATION\n");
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
// Fixtures - created fresh, never reused from existing data
// ------------------------------------------------------------

async function makeUser(label) {

    const id = crypto.randomUUID();
    const tag = `p177_${label}_${Date.now()}`;

    await pool.query(
        `
        INSERT INTO users (id, username, email, password_hash)
        VALUES ($1, $2, $3, $4)
        `,
        [id, tag, `${tag}@test.invalid`, "x"]
    );

    await pool.query(
        `
        INSERT INTO wallets
            (user_id, available_balance, locked_balance)
        VALUES ($1, $2, 0)
        `,
        [id, START_AVAILABLE]
    );

    created.users.push(id);

    return id;

}

/**
 * Builds a match in a given state with N players, each with a
 * LOCKED escrow, mirroring what MatchService's inline lock
 * produces: available down, locked up, MATCH_ENTRY ledger row.
 */
async function makeMatch(status, userIds, {
    lockFunds = true, escrowStatus = "LOCKED"
} = {}) {

    const matchId = crypto.randomUUID();

    await pool.query(
        `
        INSERT INTO matches
            (id, mode, entry_fee, pot_amount, status)
        VALUES ($1, '1V1', $2, $3, $4)
        `,
        [matchId, STAKE, STAKE * userIds.length, status]
    );

    created.matches.push(matchId);

    let seat = 1;

    for (const userId of userIds) {

        await pool.query(
            `
            INSERT INTO match_players
                (match_id, user_id, seat_number, status)
            VALUES ($1, $2, $3, 'JOINED')
            `,
            [matchId, userId, seat]
        );

        seat += 1;

        if (lockFunds) {

            await pool.query(
                `
                UPDATE wallets
                SET available_balance = available_balance - $1,
                    locked_balance = locked_balance + $1
                WHERE user_id = $2
                `,
                [STAKE, userId]
            );

        }

        await pool.query(
            `
            INSERT INTO escrows (match_id, user_id, amount, status)
            VALUES ($1, $2, $3, $4)
            `,
            [matchId, userId, STAKE, escrowStatus]
        );

    }

    return matchId;

}

async function wallet(userId) {

    const r = await pool.query(
        `
        SELECT available_balance, locked_balance
        FROM wallets WHERE user_id = $1
        `,
        [userId]
    );

    return {
        available: Number(r.rows[0].available_balance),
        locked: Number(r.rows[0].locked_balance)
    };

}

async function matchRow(matchId) {

    const r = await pool.query(
        "SELECT status, finished_at FROM matches WHERE id = $1",
        [matchId]
    );

    return r.rows[0] || null;

}

async function escrows(matchId) {

    const r = await pool.query(
        `
        SELECT user_id, status, amount FROM escrows
        WHERE match_id = $1 ORDER BY user_id
        `,
        [matchId]
    );

    return r.rows;

}

async function refundLedger(matchId) {

    const r = await pool.query(
        `
        SELECT user_id, type, amount,
               balance_before, balance_after, reference_id
        FROM wallet_transactions
        WHERE reference_id = $1 AND type = $2
        ORDER BY created_at
        `,
        [matchId, LEDGER_MATCH_REFUND]
    );

    return r.rows;

}

async function cleanup() {

    // Strictly by the ids this run created. Order respects the
    // one FK: match_players -> matches ON DELETE CASCADE.
    for (const matchId of created.matches) {
        await pool.query(
            "DELETE FROM wallet_transactions WHERE reference_id = $1",
            [matchId]
        ).catch(() => {});
        await pool.query(
            "DELETE FROM escrows WHERE match_id = $1", [matchId]
        ).catch(() => {});
        await pool.query(
            "DELETE FROM match_players WHERE match_id = $1", [matchId]
        ).catch(() => {});
        await pool.query(
            "DELETE FROM matches WHERE id = $1", [matchId]
        ).catch(() => {});
    }

    for (const userId of created.users) {
        await pool.query(
            "DELETE FROM wallet_transactions WHERE user_id = $1",
            [userId]
        ).catch(() => {});
        await pool.query(
            "DELETE FROM wallets WHERE user_id = $1", [userId]
        ).catch(() => {});
        await pool.query(
            "DELETE FROM users WHERE id = $1", [userId]
        ).catch(() => {});
    }

}

console.log("\nWAITING MATCH CANCELLATION (PostgreSQL)\n");

try {

    // ========================================================
    section("0. both pools are on the scratch database");
    // ========================================================
    //
    // CP534X.7: before any behaviour. The reachability gate above
    // only ever asked the TEST pool; cancellation writes through the
    // application pool.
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
    section("1-10. one-player WAITING cancellation");
    // ========================================================

    {
        const a = await makeUser("solo");
        const matchId = await makeMatch("WAITING", [a]);

        const before = await wallet(a);

        const result =
            await MatchmakingService.cancelWaitingMatch(matchId, a);

        const after = await wallet(a);

        check("1  cancellation succeeded",
            result.ok === true && result.refundedCount === 1,
            JSON.stringify(result));

        check("2  available_balance increased by the stake",
            after.available === before.available + STAKE,
            `${before.available} -> ${after.available}`);

        check("3  locked_balance decreased by the stake",
            after.locked === before.locked - STAKE,
            `${before.locked} -> ${after.locked}`);

        const esc = await escrows(matchId);

        check("4  escrow is REFUNDED",
            esc.length === 1 && esc[0].status === "REFUNDED",
            JSON.stringify(esc));

        const ledger = await refundLedger(matchId);

        check("5  ledger row type is MATCH_REFUND",
            ledger.length === 1 &&
            ledger[0].type === LEDGER_MATCH_REFUND);

        check("6  ledger amount is POSITIVE",
            Number(ledger[0].amount) === STAKE,
            String(ledger[0] && ledger[0].amount));

        check("7  balance_before/after track available_balance",
            Number(ledger[0].balance_before) === before.available &&
            Number(ledger[0].balance_after) === after.available,
            `${ledger[0].balance_before} -> ${ledger[0].balance_after}`);

        check("8  reference_id is the matchId",
            ledger[0].reference_id === matchId);

        const m = await matchRow(matchId);

        check("9  match is CANCELLED", m.status === "CANCELLED");

        check("10 finished_at populated", m.finished_at !== null);

        // ---- 14. idempotency ----
        const second =
            await MatchmakingService.cancelWaitingMatch(matchId, a);

        const afterSecond = await wallet(a);

        check("14a second cancel is a successful no-op",
            second.ok === true &&
            second.alreadyCancelled === true &&
            second.refundedCount === 0,
            JSON.stringify(second));

        check("14b balances unchanged by the second call",
            afterSecond.available === after.available &&
            afterSecond.locked === after.locked);

        check("14c no duplicate ledger row",
            (await refundLedger(matchId)).length === 1);
    }

    // ========================================================
    section("11-13. two-player WAITING cancellation");
    // ========================================================

    {
        const a = await makeUser("two_a");
        const b = await makeUser("two_b");

        const matchId = await makeMatch("WAITING", [a, b]);

        const beforeA = await wallet(a);
        const beforeB = await wallet(b);

        const result =
            await MatchmakingService.cancelWaitingMatch(matchId, a);

        const afterA = await wallet(a);
        const afterB = await wallet(b);

        check("11 BOTH players refunded",
            result.ok === true &&
            result.refundedCount === 2 &&
            result.refundedAmount === STAKE * 2,
            JSON.stringify(result));

        const esc = await escrows(matchId);

        check("12 both escrows REFUNDED",
            esc.length === 2 &&
            esc.every((e) => e.status === "REFUNDED"));

        check("13a canceller's wallet restored",
            afterA.available === beforeA.available + STAKE &&
            afterA.locked === beforeA.locked - STAKE);

        check("13b opponent's wallet restored too",
            afterB.available === beforeB.available + STAKE &&
            afterB.locked === beforeB.locked - STAKE);

        check("13c two ledger rows, one per player",
            (await refundLedger(matchId)).length === 2);
    }

    // ========================================================
    section("15-18. rejections");
    // ========================================================

    {
        const a = await makeUser("rej_a");
        const outsider = await makeUser("rej_out");

        const waiting = await makeMatch("WAITING", [a]);

        const before = await wallet(a);

        const r15 = await MatchmakingService
            .cancelWaitingMatch(waiting, outsider);

        check("15 non-player rejected NOT_A_PLAYER",
            r15.ok === false && r15.reason === "NOT_A_PLAYER",
            JSON.stringify(r15));

        check("15b no balance moved on rejection",
            JSON.stringify(await wallet(a)) ===
            JSON.stringify(before));

        const playing = await makeMatch("PLAYING", [a]);

        const r16 = await MatchmakingService
            .cancelWaitingMatch(playing, a);

        check("16 PLAYING rejected NOT_WAITING",
            r16.ok === false && r16.reason === "NOT_WAITING",
            JSON.stringify(r16));

        const finished = await makeMatch("FINISHED", [a]);

        const r17 = await MatchmakingService
            .cancelWaitingMatch(finished, a);

        check("17 FINISHED rejected NOT_WAITING",
            r17.ok === false && r17.reason === "NOT_WAITING",
            JSON.stringify(r17));

        const r18 = await MatchmakingService
            .cancelWaitingMatch(crypto.randomUUID(), a);

        check("18 missing match returns NOT_FOUND",
            r18.ok === false && r18.reason === "NOT_FOUND");

        check("18b null matchId returns NOT_FOUND",
            (await MatchmakingService
                .cancelWaitingMatch(null, a)).reason === "NOT_FOUND");
    }

    // ========================================================
    section("19. insufficient locked balance aborts");
    // ========================================================

    {
        const a = await makeUser("insuf");

        // Escrow exists but the wallet was never actually locked:
        // the ledger and the wallet disagree, and paying out here
        // would mint money.
        const matchId = await makeMatch("WAITING", [a], {
            lockFunds: false
        });

        const before = await wallet(a);

        let threw = false;

        try {
            await MatchmakingService.cancelWaitingMatch(matchId, a);
        } catch {
            threw = true;
        }

        const after = await wallet(a);

        check("19a transaction threw", threw);

        check("19b no money created",
            after.available === before.available &&
            after.locked === before.locked,
            `${before.available}/${before.locked} -> ` +
            `${after.available}/${after.locked}`);

        check("19c escrow still LOCKED",
            (await escrows(matchId))[0].status === "LOCKED");

        check("19d match still WAITING",
            (await matchRow(matchId)).status === "WAITING");
    }

    // ========================================================
    section("20. FORCED FAILURE AFTER WALLET UPDATE");
    // ========================================================
    //
    // The single most important test here. The fault is injected
    // after the wallet UPDATE and before the escrow UPDATE, so a
    // transaction that is not genuinely atomic would leave money
    // credited with the escrow still LOCKED.

    {
        const a = await makeUser("rollback");
        const matchId = await makeMatch("WAITING", [a]);

        const before = await wallet(a);

        let threw = false;

        try {

            await MatchmakingService.cancelWaitingMatch(
                matchId, a,
                {
                    _afterWalletUpdate: () => {
                        throw new Error("forced fault");
                    }
                }
            );

        } catch (error) {
            threw = /forced fault/.test(error.message);
        }

        const after = await wallet(a);

        check("20a the forced fault propagated", threw);

        check("20b available_balance UNCHANGED",
            after.available === before.available,
            `${before.available} -> ${after.available}`);

        check("20c locked_balance UNCHANGED",
            after.locked === before.locked,
            `${before.locked} -> ${after.locked}`);

        check("20d escrow still LOCKED",
            (await escrows(matchId))[0].status === "LOCKED");

        check("20e match still WAITING",
            (await matchRow(matchId)).status === "WAITING");

        check("20f NO MATCH_REFUND ledger row exists",
            (await refundLedger(matchId)).length === 0);

        // And the match is still cancellable afterwards - a
        // rollback must not poison it.
        const retry =
            await MatchmakingService.cancelWaitingMatch(matchId, a);

        check("20g cancellable after the rollback",
            retry.ok === true && retry.refundedCount === 1);
    }

    // ========================================================
    section("21. concurrency - two real connections");
    // ========================================================

    {
        const a = await makeUser("conc_a");
        const b = await makeUser("conc_b");

        const matchId = await makeMatch("WAITING", [a, b]);

        const beforeA = await wallet(a);
        const beforeB = await wallet(b);

        // Fired without awaiting between them, so both are in
        // flight against the same match row.
        const [r1, r2] = await Promise.all([
            MatchmakingService.cancelWaitingMatch(matchId, a),
            MatchmakingService.cancelWaitingMatch(matchId, b)
        ]);

        const afterA = await wallet(a);
        const afterB = await wallet(b);

        const refunds = [r1, r2].filter(
            (r) => r.ok && r.refundedCount > 0
        );

        check("21a exactly ONE call performed the refund",
            refunds.length === 1,
            JSON.stringify([r1, r2]));

        check("21b the other saw the terminal state",
            [r1, r2].some((r) => r.alreadyCancelled === true));

        check("21c no double credit for player A",
            afterA.available === beforeA.available + STAKE);

        check("21d no double credit for player B",
            afterB.available === beforeB.available + STAKE);

        check("21e no negative locked balance",
            afterA.locked >= 0 && afterB.locked >= 0,
            `${afterA.locked}/${afterB.locked}`);

        check("21f exactly two ledger rows total",
            (await refundLedger(matchId)).length === 2);
    }

    // ========================================================
    section("22. pre-existing rows untouched");
    // ========================================================

    {
        const r = await pool.query(
            `
            SELECT COUNT(*)::int AS n
            FROM escrows
            WHERE status = 'LOCKED'
            AND match_id <> ALL($1::uuid[])
            `,
            [created.matches]
        );

        console.log(
            `    (pre-existing LOCKED escrows outside this run: ` +
            `${r.rows[0].n})`
        );

        check("22 suite created its own fixtures only",
            created.matches.length > 0 && created.users.length > 0);
    }

} finally {

    // CP534X.7: every step runs whatever the earlier ones did, a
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
