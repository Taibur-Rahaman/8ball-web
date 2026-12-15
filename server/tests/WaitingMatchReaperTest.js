// ============================================================
// STALE WAITING MATCH REAPER - POSTGRESQL INTEGRATION TEST
// ============================================================
//
// Exercises the REAL MatchmakingService.reapStaleWaitingMatches()
// against a REAL PostgreSQL database. The rollback and
// concurrency assertions are only meaningful against genuine
// transactions, so nothing here is mocked.
//
// ---- FIXTURE SAFETY ----
// Every row is created by this run, tracked, and deleted in a
// finally block strictly by the ids it created. It never reads,
// writes or repairs pre-existing rows. The pre-existing LOCKED
// escrows are only COUNTED, before and after, to prove they were
// not touched.
//
// ---- WHY THE SWEEP IS SCOPED ----
// The production reaper is global by design: it cancels EVERY
// stale WAITING match. This database contains a pre-existing
// stale WAITING match holding a real LOCKED escrow, so calling
// the unscoped reaper here would refund it - a live-data change
// dressed up as a test.
//
// Every sweep below therefore goes through
// __reapOnlyTheseMatchIdsForTests(), which applies the SAME
// status + staleness predicate and the SAME cancelWaitingMatch
// transaction, intersected with an explicit list of ids this run
// created. The scope can only remove candidates, never add them,
// so the "non-candidate" assertions still prove the predicate:
// the fresh / PLAYING / FINISHED / CANCELLED fixtures are all
// named in the scope and must still be skipped.
//
// As a belt-and-braces guard, the unscoped
// reapStaleWaitingMatches() is replaced with a tripwire for the
// duration of this file. If any code path reaches it, the test
// fails instead of quietly sweeping the database.
//
// ---- staleness ----
// MATCH_STALE_AFTER is "10 minutes". Fixtures backdate
// created_at rather than waiting, which is the only practical
// way to test a time-based sweep.
//
// Run: node server/tests/WaitingMatchReaperTest.js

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

// tournaments: P1F-87 fixtures, deleted by cleanup() below with
// their escrows and player rows, before the users they reference.
const created = { users: [], matches: [], tournaments: [] };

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
        console.log("\nSTALE WAITING MATCH REAPER\n");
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

// CP534X.8: the APPLICATION pool - config/database.js's default
// export. The scoped reaper (__reapOnlyTheseMatchIdsForTests ->
// #sweep) queries through it and every refund goes through
// cancelWaitingMatch, which connects through it too. Taken first,
// right after the redirect, so it is built from the redirected DB_*
// and is in hand for the finally; left open, the drop's backend
// termination would kill its idle clients (57P01), as CP534X.3 saw
// in TurnTimeoutTest.
const appPool = (await import("../config/database.js")
    .catch(bootstrapFailed)).default;

const pool = await (async () => scratchPool(scratch))()
    .catch(bootstrapFailed);

// ---- IMPORTED AFTER THE REDIRECT ----
const { default: MatchmakingService, LEDGER_MATCH_REFUND } =
    await import("../services/MatchmakingService.js").catch(bootstrapFailed);


try {
    await pool.query("SELECT 1");
} catch (error) {
    console.log("\nSTALE WAITING MATCH REAPER\n");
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

async function makeUser(label) {

    const id = crypto.randomUUID();

    // users.username is varchar(30) in the live schema, and the
    // previous tag - prefix + label + Date.now() + a random
    // suffix - ran to ~33 characters and aborted setup before a
    // single assertion ran.
    //
    // Uniqueness now comes from the first 12 hex characters of
    // the row's own UUID rather than a timestamp: it is shorter,
    // already unique, and ties the fixture row to its id. Label
    // is clipped to 6 so no caller can push the total over.
    //
    //   "r178_" (5) + label (<=6) + "_" (1) + 12 = <= 24 chars
    const shortLabel = String(label).slice(0, 6);
    const unique = id.replace(/-/g, "").slice(0, 12);

    const tag = `r178_${shortLabel}_${unique}`;

    // Kept short too - the email column's limit was not the one
    // that failed, but there is no reason to sail close to it.
    const email = `${unique}@t.invalid`;

    if (tag.length > 30 || email.length > 30) {
        throw new Error(
            `fixture tag too long: "${tag}" (${tag.length}) / ` +
            `"${email}" (${email.length})`
        );
    }

    await pool.query(
        `
        INSERT INTO users (id, username, email, password_hash)
        VALUES ($1, $2, $3, $4)
        `,
        [id, tag, email, "x"]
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
 * @param {string} status
 * @param {string[]} userIds
 * @param {object} [opts]
 * @param {boolean} [opts.stale] - backdate created_at past the
 *   10 minute staleness window.
 */
async function makeMatch(status, userIds, opts = {}) {

    const { stale = false, lockFunds = true } = opts;

    const matchId = crypto.randomUUID();

    await pool.query(
        `
        INSERT INTO matches
            (id, mode, entry_fee, pot_amount, status, created_at)
        VALUES ($1, '1V1', $2, $3, $4,
                NOW() - ($5 || ' minutes')::interval)
        `,
        [matchId, STAKE, STAKE * userIds.length, status,
            stale ? "30" : "0"]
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
            VALUES ($1, $2, $3, 'LOCKED')
            `,
            [matchId, userId, STAKE]
        );

    }

    return matchId;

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
        "SELECT status, finished_at FROM matches WHERE id = $1",
        [id]);
    return r.rows[0] || null;
}

async function escrows(id) {
    const r = await pool.query(
        `SELECT user_id, status FROM escrows
         WHERE match_id = $1 ORDER BY user_id`, [id]);
    return r.rows;
}

async function refunds(id) {
    const r = await pool.query(
        `SELECT user_id, type, amount, balance_before,
                balance_after, reference_id
         FROM wallet_transactions
         WHERE reference_id = $1 AND type = $2`,
        [id, LEDGER_MATCH_REFUND]);
    return r.rows;
}

/** Pre-existing LOCKED escrows, excluding this run's fixtures. */
async function foreignLocked() {
    const r = await pool.query(
        `
        SELECT COUNT(*)::int AS n, COALESCE(SUM(amount), 0)::bigint AS total
        FROM escrows
        WHERE status = 'LOCKED'
        AND match_id <> ALL($1::uuid[])
        `,
        [created.matches.length ? created.matches : [crypto.randomUUID()]]
    );
    return { n: r.rows[0].n, total: String(r.rows[0].total) };
}

/**
 * Full state of every match that was WAITING before this run
 * started - status plus every escrow on it. Re-read at the end by
 * the SAME ids and compared verbatim, so the pre-existing stale
 * WAITING match with its LOCKED escrow is proved untouched rather
 * than assumed untouched.
 */
async function waitingSnapshot(ids = null) {

    const r = await pool.query(
        `
        SELECT m.id::text AS id,
               m.status,
               COALESCE(
                   json_agg(
                       json_build_object(
                           'u', e.user_id::text,
                           's', e.status,
                           'a', e.amount::text
                       ) ORDER BY e.user_id
                   ) FILTER (WHERE e.match_id IS NOT NULL),
                   '[]'
               ) AS escrows
        FROM matches m
        LEFT JOIN escrows e ON e.match_id = m.id
        WHERE ${ids ? "m.id = ANY($1::uuid[])" : "m.status = 'WAITING'"}
        GROUP BY m.id, m.status
        ORDER BY m.id
        `,
        ids ? [ids] : []
    );

    return r.rows;

}

/**
 * Total money held by every wallet this run did not create. The
 * reaper moves money by crediting available_balance and debiting
 * locked_balance, so if either total shifts, a foreign wallet was
 * touched.
 */
async function foreignWalletTotals() {

    const r = await pool.query(
        `
        SELECT COALESCE(SUM(available_balance), 0)::bigint AS avail,
               COALESCE(SUM(locked_balance), 0)::bigint AS locked
        FROM wallets
        WHERE user_id <> ALL($1::uuid[])
        `,
        [created.users.length ? created.users : [crypto.randomUUID()]]
    );

    return {
        avail: String(r.rows[0].avail),
        locked: String(r.rows[0].locked)
    };

}

/** MATCH_REFUND rows pointing at anything this run did not create. */
async function foreignRefundCount() {

    const r = await pool.query(
        `
        SELECT COUNT(*)::int AS n
        FROM wallet_transactions
        WHERE type = $1
        AND reference_id <> ALL($2::uuid[])
        `,
        [
            LEDGER_MATCH_REFUND,
            created.matches.length
                ? created.matches
                : [crypto.randomUUID()]
        ]
    );

    return r.rows[0].n;

}

async function cleanup() {
    for (const m of created.matches) {
        await pool.query(
            "DELETE FROM wallet_transactions WHERE reference_id = $1",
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
    // P1F-87: tournament fixtures. Their escrows carry
    // tournament_id rather than match_id, and tournament_players
    // references users, so both go before the users loop.
    for (const t of created.tournaments) {
        await pool.query(
            "DELETE FROM wallet_transactions WHERE reference_id = $1",
            [t]).catch(() => {});
        await pool.query(
            "DELETE FROM escrows WHERE tournament_id = $1", [t])
            .catch(() => {});
        await pool.query(
            `DELETE FROM match_players WHERE match_id IN (
                 SELECT id FROM matches WHERE tournament_id = $1)`,
            [t]).catch(() => {});
        await pool.query(
            "DELETE FROM matches WHERE tournament_id = $1", [t])
            .catch(() => {});
        await pool.query(
            "DELETE FROM tournament_players WHERE tournament_id = $1",
            [t]).catch(() => {});
        await pool.query("DELETE FROM tournaments WHERE id = $1", [t])
            .catch(() => {});
    }
    for (const u of created.users) {
        await pool.query(
            "DELETE FROM wallet_transactions WHERE user_id = $1", [u])
            .catch(() => {});
        await pool.query("DELETE FROM wallets WHERE user_id = $1", [u])
            .catch(() => {});
        await pool.query("DELETE FROM users WHERE id = $1", [u])
            .catch(() => {});
    }
}

// ------------------------------------------------------------
// UNSCOPED SWEEP TRIPWIRE
// ------------------------------------------------------------
//
// Process-local only, installed before the first fixture exists
// and never restored - nothing after this file runs in this
// process. Any accidental call to the global reaper is recorded
// AND thrown, so it can neither be missed nor complete.

let unscopedSweepAttempts = 0;

MatchmakingService.reapStaleWaitingMatches = function tripwire() {
    unscopedSweepAttempts += 1;
    throw new Error(
        "unscoped reapStaleWaitingMatches() called from the " +
        "isolated test - refused"
    );
};

/** Every sweep in this file goes through here. */
function reap(matchIds, options = {}) {
    return MatchmakingService.__reapOnlyTheseMatchIdsForTests(
        matchIds, options
    );
}

console.log("\nSTALE WAITING MATCH REAPER (PostgreSQL)\n");

// Snapshots BEFORE anything is created.
const lockedBefore = await foreignLocked().catch(bootstrapFailed);
const waitingBefore = await waitingSnapshot().catch(bootstrapFailed);
const foreignMoneyBefore = await foreignWalletTotals().catch(bootstrapFailed);
const foreignRefundsBefore = await foreignRefundCount().catch(bootstrapFailed);

const foreignWaitingIds = waitingBefore.map((r) => r.id);

console.log(
    `  (pre-existing LOCKED escrows: ${lockedBefore.n}, ` +
    `total ${lockedBefore.total})`
);

console.log(
    `  (pre-existing WAITING matches: ${foreignWaitingIds.length}` +
    `${foreignWaitingIds.length
        ? " - " + foreignWaitingIds.join(", ")
        : ""})\n`
);

try {

    // ========================================================
    section("0. both pools are on the scratch database");
    // ========================================================
    //
    // CP534X.8: before any behaviour. The reachability gate above
    // only ever asked the TEST pool; the scoped sweep and every refund
    // go through the application pool.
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
    section("1, 7-11. stale one-player WAITING is recovered");
    // ========================================================

    {
        const a = await makeUser("stale1");
        const matchId = await makeMatch("WAITING", [a],
            { stale: true });

        const before = await wallet(a);

        const summary = await reap([matchId]);

        const after = await wallet(a);

        // Stronger than the unscoped form could be: with exactly
        // one id in scope the count is exact, not ">= 1".
        check("1  reaper cancelled exactly this match",
            summary.cancelled === 1 &&
            summary.examined === 1 &&
            summary.scoped === true,
            JSON.stringify(summary));

        const m = await matchRow(matchId);

        check("8  match is CANCELLED", m.status === "CANCELLED",
            m.status);

        check("9  finished_at populated", m.finished_at !== null);

        const esc = await escrows(matchId);

        check("7  escrow is REFUNDED",
            esc.length === 1 && esc[0].status === "REFUNDED",
            JSON.stringify(esc));

        check("11 wallet restored exactly",
            after.available === before.available + STAKE &&
            after.locked === before.locked - STAKE,
            `${before.available}/${before.locked} -> ` +
            `${after.available}/${after.locked}`);

        const led = await refunds(matchId);

        check("10a one MATCH_REFUND row",
            led.length === 1 &&
            led[0].type === LEDGER_MATCH_REFUND);

        check("10b positive amount",
            Number(led[0].amount) === STAKE);

        check("10c balance_before/after track available",
            Number(led[0].balance_before) === before.available &&
            Number(led[0].balance_after) === after.available);

        check("10d reference_id is the matchId",
            led[0].reference_id === matchId);
    }

    // ========================================================
    section("2. stale two-player WAITING refunds BOTH");
    // ========================================================

    {
        const a = await makeUser("stale2a");
        const b = await makeUser("stale2b");

        const matchId = await makeMatch("WAITING", [a, b],
            { stale: true });

        const beforeA = await wallet(a);
        const beforeB = await wallet(b);

        await reap([matchId]);

        const afterA = await wallet(a);
        const afterB = await wallet(b);

        check("2a both escrows REFUNDED",
            (await escrows(matchId))
                .every((e) => e.status === "REFUNDED"));

        check("2b player A restored",
            afterA.available === beforeA.available + STAKE &&
            afterA.locked === beforeA.locked - STAKE);

        check("2c player B restored",
            afterB.available === beforeB.available + STAKE &&
            afterB.locked === beforeB.locked - STAKE);

        check("2d two ledger rows",
            (await refunds(matchId)).length === 2);

        check("2e match CANCELLED",
            (await matchRow(matchId)).status === "CANCELLED");
    }

    // ========================================================
    section("3-6. non-candidates are left alone");
    // ========================================================

    {
        const a = await makeUser("fresh");
        const b = await makeUser("playing");
        const c = await makeUser("finished");
        const d = await makeUser("cancelled");

        // Fresh WAITING - inside the staleness window.
        const fresh = await makeMatch("WAITING", [a]);

        // Stale, but not WAITING. All three are backdated so the
        // ONLY thing keeping them safe is their status.
        const playing = await makeMatch("PLAYING", [b],
            { stale: true });
        const finished = await makeMatch("FINISHED", [c],
            { stale: true });
        const cancelled = await makeMatch("CANCELLED", [d],
            { stale: true });

        const walletsBefore = {
            a: await wallet(a), b: await wallet(b),
            c: await wallet(c), d: await wallet(d)
        };

        // All four are NAMED in the scope. Nothing but the real
        // status + staleness predicate can save them, so this is
        // a stricter test than the unscoped sweep was: the scope
        // is not what protects them.
        const summary = await reap(
            [fresh, playing, finished, cancelled]
        );

        check("3c scope named all four, predicate rejected all four",
            summary.examined === 0 && summary.cancelled === 0,
            JSON.stringify(summary));

        check("3  fresh WAITING untouched",
            (await matchRow(fresh)).status === "WAITING" &&
            (await escrows(fresh))[0].status === "LOCKED" &&
            JSON.stringify(await wallet(a)) ===
                JSON.stringify(walletsBefore.a));

        check("5  PLAYING untouched",
            (await matchRow(playing)).status === "PLAYING" &&
            (await escrows(playing))[0].status === "LOCKED" &&
            JSON.stringify(await wallet(b)) ===
                JSON.stringify(walletsBefore.b));

        check("6  FINISHED untouched",
            (await matchRow(finished)).status === "FINISHED" &&
            (await escrows(finished))[0].status === "LOCKED" &&
            JSON.stringify(await wallet(c)) ===
                JSON.stringify(walletsBefore.c));

        check("4  CANCELLED untouched",
            (await matchRow(cancelled)).status === "CANCELLED" &&
            (await escrows(cancelled))[0].status === "LOCKED" &&
            JSON.stringify(await wallet(d)) ===
                JSON.stringify(walletsBefore.d));

        check("3b no refund ledger rows for any of them",
            (await refunds(fresh)).length === 0 &&
            (await refunds(playing)).length === 0 &&
            (await refunds(finished)).length === 0 &&
            (await refunds(cancelled)).length === 0);
    }

    // ========================================================
    section("12. FORCED FAILURE ROLLS BACK COMPLETELY");
    // ========================================================

    {
        const a = await makeUser("reap_rb");
        const matchId = await makeMatch("WAITING", [a],
            { stale: true });

        const before = await wallet(a);

        const summary = await reap([matchId], {
            _afterWalletUpdate: () => {
                throw new Error("forced reaper fault");
            }
        });

        const after = await wallet(a);

        check("12a the sweep recorded a failure",
            summary.failed >= 1, JSON.stringify(summary));

        check("12b available_balance UNCHANGED",
            after.available === before.available,
            `${before.available} -> ${after.available}`);

        check("12c locked_balance UNCHANGED",
            after.locked === before.locked);

        check("12d escrow still LOCKED",
            (await escrows(matchId))[0].status === "LOCKED");

        check("12e match still WAITING",
            (await matchRow(matchId)).status === "WAITING");

        check("12f NO MATCH_REFUND row",
            (await refunds(matchId)).length === 0);

        // A failure must not poison the match: the next clean
        // sweep should still recover it.
        await reap([matchId]);

        check("12g recovered by the next clean sweep",
            (await matchRow(matchId)).status === "CANCELLED" &&
            (await wallet(a)).available ===
                before.available + STAKE);
    }

    // ========================================================
    section("13. concurrent reapers cannot double refund");
    // ========================================================

    {
        const a = await makeUser("conc1");
        const b = await makeUser("conc2");

        const m1 = await makeMatch("WAITING", [a],
            { stale: true });
        const m2 = await makeMatch("WAITING", [b],
            { stale: true });

        const beforeA = await wallet(a);
        const beforeB = await wallet(b);

        // Three sweeps in flight at once over the same rows.
        const results = await Promise.all([
            reap([m1, m2]),
            reap([m1, m2]),
            reap([m1, m2])
        ]);

        const afterA = await wallet(a);
        const afterB = await wallet(b);

        const totalCancelled = results.reduce(
            (n, r) => n + r.cancelled, 0);

        check("13a each match cancelled exactly once overall",
            totalCancelled === 2,
            JSON.stringify(results.map((r) => r.cancelled)));

        check("13b no double credit for A",
            afterA.available === beforeA.available + STAKE,
            `${beforeA.available} -> ${afterA.available}`);

        check("13c no double credit for B",
            afterB.available === beforeB.available + STAKE);

        check("13d no negative locked balances",
            afterA.locked >= 0 && afterB.locked >= 0);

        check("13e exactly one ledger row per match",
            (await refunds(m1)).length === 1 &&
            (await refunds(m2)).length === 1);
    }

    // ========================================================
    section("manual cancel vs reaper");
    // ========================================================

    {
        const a = await makeUser("mixed");
        const matchId = await makeMatch("WAITING", [a],
            { stale: true });

        const before = await wallet(a);

        const [manual] = await Promise.all([
            MatchmakingService.cancelWaitingMatch(matchId, a),
            reap([matchId])
        ]);

        const after = await wallet(a);

        check("M1 refunded exactly once despite both paths",
            after.available === before.available + STAKE,
            `${before.available} -> ${after.available}`);

        check("M2 one ledger row only",
            (await refunds(matchId)).length === 1);

        check("M3 manual call returned a controlled result",
            manual.ok === true, JSON.stringify(manual));
    }

    // ========================================================
    section("R1-R6. P1F-87 tournament bracket matches are never " +
        "reaped or cancelled here");
    // ========================================================
    //
    // A tournament bracket match holds no match escrow and drives
    // its bracket. P1F-87 excludes it from the stale-WAITING
    // discovery (tournament_id IS NULL) and refuses it inside
    // cancelWaitingMatch under the match row lock, for both the
    // system reaper and a player's own matchmaking:cancel.
    //
    // R1 - an ordinary stale paid match still expires and refunds -
    // is sections 1 and 2 above, unchanged, plus the paid half of R2.
    //
    // The tournament fixture is built through the REAL
    // TournamentService (create, register, start) on the redirected
    // application pool, then its bracket matches are backdated past
    // the 10 minute window through this suite's test pool.

    {
        let fixture = null;

        try {

            const { default: TournamentService } =
                await import("../services/TournamentService.js");

            // ---- fixture ----
            const cup = await TournamentService.create({
                name: `R87 Cup ${Date.now()}`,
                entryFeeUnits: STAKE,
                maxPlayers: 4
            });

            created.tournaments.push(cup.id);

            const entrants = [];

            for (let i = 0; i < 4; i += 1) {
                const id = await makeUser(`r87t${i + 1}`);
                entrants.push(id);
                const r = await TournamentService.register(cup.id, id);
                if (!r || r.success !== true) {
                    throw new Error("R87 registration refused: " +
                        JSON.stringify(r));
                }
            }

            const started = await TournamentService.start(cup.id);

            if (!started || started.success !== true) {
                throw new Error("R87 start failed: " +
                    JSON.stringify(started));
            }

            const semis = (await pool.query(
                `SELECT id::text AS id FROM matches
                 WHERE tournament_id = $1
                 ORDER BY tournament_match_id`,
                [cup.id])).rows.map((r) => r.id);

            if (semis.length !== 2) {
                throw new Error(`R87 expected two bracket matches, ` +
                    `found ${semis.length}`);
            }

            for (const s of semis) {
                created.matches.push(s);
            }

            const aged = await pool.query(
                `UPDATE matches
                 SET created_at = NOW() - INTERVAL '30 minutes'
                 WHERE tournament_id = $1 AND status = 'WAITING'`,
                [cup.id]);

            const seatsA = (await pool.query(
                `SELECT user_id::text AS user_id FROM match_players
                 WHERE match_id = $1 ORDER BY seat_number`,
                [semis[0]])).rows.map((r) => r.user_id);

            fixture = { cup, entrants, semis, seatsA };

            // Every row the tournament owns, as exact strings.
            const tournamentState = async () => JSON.stringify({
                tournament: (await pool.query(
                    `SELECT status, bracket::text AS bracket,
                            updated_at::text AS updated_at
                     FROM tournaments WHERE id = $1`,
                    [cup.id])).rows,
                matches: (await pool.query(
                    `SELECT id::text AS id, status,
                            winner_id::text AS winner_id,
                            created_at::text AS created_at,
                            finished_at::text AS finished_at
                     FROM matches WHERE tournament_id = $1
                     ORDER BY id::text`, [cup.id])).rows,
                seats: (await pool.query(
                    `SELECT match_id::text AS match_id,
                            user_id::text AS user_id, status,
                            ready_at::text AS ready_at,
                            left_at::text AS left_at
                     FROM match_players
                     WHERE match_id = ANY($1::uuid[])
                     ORDER BY match_id::text, user_id::text`,
                    [semis])).rows,
                players: (await pool.query(
                    `SELECT user_id::text AS user_id, status
                     FROM tournament_players WHERE tournament_id = $1
                     ORDER BY user_id::text`, [cup.id])).rows,
                escrows: (await pool.query(
                    `SELECT id::text AS id, user_id::text AS user_id,
                            amount::text AS amount,
                            released_amount::text AS released,
                            status, match_id::text AS match_id
                     FROM escrows WHERE tournament_id = $1
                     ORDER BY id::text`, [cup.id])).rows,
                wallets: (await pool.query(
                    `SELECT user_id::text AS user_id,
                            available_balance::text AS available,
                            locked_balance::text AS locked
                     FROM wallets WHERE user_id = ANY($1::uuid[])
                     ORDER BY user_id::text`, [entrants])).rows,
                ledger: (await pool.query(
                    `SELECT id::text AS id, user_id::text AS user_id,
                            type, amount::text AS amount,
                            reference_id::text AS reference_id
                     FROM wallet_transactions
                     WHERE user_id = ANY($1::uuid[])
                     ORDER BY id::text`, [entrants])).rows
            });

            const baseline = await tournamentState();
            const parsed = JSON.parse(baseline);

            check("R0 fixture: a started 4-player cup, both bracket " +
                "matches WAITING and backdated 30 minutes, four " +
                "LOCKED tournament escrows with match_id NULL",
                aged.rowCount === 2 &&
                parsed.tournament.length === 1 &&
                parsed.tournament[0].status === "IN_PROGRESS" &&
                parsed.matches.length === 2 &&
                parsed.matches.every((m) => m.status === "WAITING") &&
                parsed.escrows.length === 4 &&
                parsed.escrows.every((e) =>
                    e.status === "LOCKED" && e.released === "0" &&
                    e.match_id === null) &&
                seatsA.length === 2,
                baseline.slice(0, 1500));

            // ---- R2: one scoped sweep, paid + tournament ----
            const p = await makeUser("r87pay");
            const paidId = await makeMatch("WAITING", [p],
                { stale: true });

            const paidBefore = await wallet(p);

            const summary = await reap([paidId, ...semis]);

            const paidAfter = await wallet(p);
            const paidRow = await matchRow(paidId);
            const paidEsc = await escrows(paidId);
            const paidLed = await refunds(paidId);

            check("R2a the scoped sweep examined and cancelled ONLY " +
                "the paid match - the tournament matches were not " +
                "even candidates",
                summary.examined === 1 && summary.cancelled === 1 &&
                summary.skipped === 0 && summary.failed === 0 &&
                summary.scoped === true,
                JSON.stringify(summary));

            check("R2b [R1] the stale paid match still expires and " +
                "refunds exactly as before",
                paidRow.status === "CANCELLED" &&
                paidRow.finished_at !== null &&
                paidEsc.length === 1 && paidEsc[0].status === "REFUNDED" &&
                paidAfter.available === paidBefore.available + STAKE &&
                paidAfter.locked === paidBefore.locked - STAKE &&
                paidLed.length === 1 &&
                Number(paidLed[0].amount) === STAKE,
                JSON.stringify({ paidRow, paidEsc, paidBefore,
                    paidAfter, paidLed }));

            check("R2c every tournament row is byte-identical: both " +
                "matches still WAITING, bracket, players, escrows, " +
                "wallets and ledger unchanged",
                (await tournamentState()) === baseline);

            // ---- R3: system cancellation is refused ----
            const sys = await MatchmakingService.cancelWaitingMatch(
                semis[0], null, { system: true });

            check("R3 a system cancellation of a tournament match " +
                "returns exactly { ok:false, reason:TOURNAMENT_MATCH } " +
                "and changes nothing",
                JSON.stringify(sys) ===
                    JSON.stringify({ ok: false,
                        reason: "TOURNAMENT_MATCH" }) &&
                (await tournamentState()) === baseline,
                JSON.stringify(sys));

            // ---- R4: player cancellation is refused ----
            const seated = await MatchmakingService.cancelWaitingMatch(
                semis[0], seatsA[0]);

            const stranger = await MatchmakingService.cancelWaitingMatch(
                semis[0], p);

            check("R4 a seated player's matchmaking cancel of their own " +
                "bracket match is refused with TOURNAMENT_MATCH (as is " +
                "a non-participant's), and nothing changes",
                JSON.stringify(seated) ===
                    JSON.stringify({ ok: false,
                        reason: "TOURNAMENT_MATCH" }) &&
                JSON.stringify(stranger) ===
                    JSON.stringify({ ok: false,
                        reason: "TOURNAMENT_MATCH" }) &&
                (await tournamentState()) === baseline,
                JSON.stringify({ seated, stranger }));

            // ---- R5: repeats stay refused; paid idempotency ----
            const repeats = [];

            for (let i = 0; i < 2; i += 1) {
                repeats.push(await MatchmakingService.cancelWaitingMatch(
                    semis[1], null, { system: true }));
                repeats.push(await MatchmakingService.cancelWaitingMatch(
                    semis[0], seatsA[1]));
            }

            const sweepAgain = await reap([...semis]);

            check("R5a repeated system and player attempts stay " +
                "refused, a repeat scoped sweep examines nothing, and " +
                "the tournament is still byte-identical",
                repeats.length === 4 &&
                repeats.every((r) =>
                    JSON.stringify(r) === JSON.stringify({
                        ok: false, reason: "TOURNAMENT_MATCH" })) &&
                sweepAgain.examined === 0 &&
                sweepAgain.cancelled === 0 &&
                sweepAgain.failed === 0 &&
                (await tournamentState()) === baseline,
                JSON.stringify({ repeats, sweepAgain }));

            const paidRepeat = await MatchmakingService.cancelWaitingMatch(
                paidId, p);

            check("R5b ordinary paid idempotency is unchanged: a repeat " +
                "cancel of the cancelled paid match is alreadyCancelled, " +
                "refunds nothing, and writes no second ledger row",
                paidRepeat.ok === true &&
                paidRepeat.alreadyCancelled === true &&
                paidRepeat.refundedCount === 0 &&
                (await refunds(paidId)).length === 1 &&
                JSON.stringify(await wallet(p)) ===
                    JSON.stringify(paidAfter),
                JSON.stringify(paidRepeat));

            check("R5c both pools are idle",
                appPool.waitingCount === 0 &&
                appPool.totalCount === appPool.idleCount &&
                pool.waitingCount === 0 &&
                pool.totalCount === pool.idleCount,
                `app=${appPool.waitingCount}/${appPool.totalCount}/` +
                `${appPool.idleCount} test=${pool.waitingCount}/` +
                `${pool.totalCount}/${pool.idleCount}`);

        } catch (error) {

            check("R.ERR the P1F-87 tournament case ran to completion",
                false, error && error.message);

        }

        // ---- R6: structural ----
        {
            const fs = await import("node:fs/promises");

            const src = await fs.readFile(
                new URL("../services/MatchmakingService.js",
                    import.meta.url), "utf8").catch(() => "");

            const code = src.split("\n").filter((l) => {
                const t = l.trim();
                return !t.startsWith("//") && !t.startsWith("*");
            }).join("\n");

            // Wave 11 (2026-12-15): the predicate also excludes
            // challenge matches (challenge_id IS NULL) - an
            // undecided challenge table is WAITING by design and
            // must never be reaped. Pin re-baselined to the
            // widened predicate, same unconditional position.
            check("R6a the stale-WAITING discovery excludes tournament " +
                "and challenge matches, inside the unconditional predicate",
                /WHERE status = 'WAITING'\s+AND created_at < NOW\(\) - INTERVAL '\$\{MATCH_STALE_AFTER\}'\s+AND tournament_id IS NULL\s+AND challenge_id IS NULL\s+\$\{scoped/
                    .test(code));

            const fn = code.slice(
                code.indexOf("static async cancelWaitingMatch("),
                code.indexOf("static async reapStaleWaitingMatches"));

            const selectAt = fn.indexOf(
                "SELECT id, status, entry_fee, tournament_id");
            const lockAt = fn.indexOf("FOR UPDATE", selectAt);
            const notFoundAt = fn.indexOf('reason: "NOT_FOUND" };',
                lockAt);
            const guardAt = fn.indexOf('reason: "TOURNAMENT_MATCH"');
            const rollbackAt = fn.lastIndexOf(
                'client.query("ROLLBACK")', guardAt);
            const playersAt = fn.indexOf("FROM match_players");
            const escrowsAt = fn.indexOf("FROM escrows");
            const walletsAt = fn.indexOf("FROM wallets");

            check("R6b cancelWaitingMatch reads tournament_id in its " +
                "locked match query and refuses (after a ROLLBACK) " +
                "before it locks players, reads escrows or touches " +
                "wallets",
                fn.length > 0 &&
                selectAt > -1 && lockAt > selectAt &&
                notFoundAt > lockAt &&
                guardAt > notFoundAt &&
                rollbackAt > notFoundAt && rollbackAt < guardAt &&
                playersAt > guardAt &&
                escrowsAt > playersAt &&
                walletsAt > escrowsAt,
                JSON.stringify({ selectAt, lockAt, notFoundAt, guardAt,
                    rollbackAt, playersAt, escrowsAt, walletsAt }));
        }
    }

    // ========================================================
    section("14. pre-existing LOCKED escrows untouched");
    // ========================================================

    {
        const lockedAfter = await foreignLocked();

        check("14 pre-existing LOCKED escrows unchanged",
            lockedAfter.n === lockedBefore.n &&
            lockedAfter.total === lockedBefore.total,
            `${lockedBefore.n}/${lockedBefore.total} -> ` +
            `${lockedAfter.n}/${lockedAfter.total}`);
    }

    // ========================================================
    section("15. the pre-existing stale WAITING match survives");
    // ========================================================
    //
    // The point of the whole exercise. Re-read by the exact ids
    // captured before any fixture existed and compared verbatim -
    // status and every escrow's user, status and amount.

    {
        // Never pass null here: that would re-query "everything
        // currently WAITING", which includes this run's own
        // `fresh` fixture and would make the comparison
        // meaningless.
        const waitingAfter = foreignWaitingIds.length
            ? await waitingSnapshot(foreignWaitingIds)
            : [];

        const before = JSON.stringify(waitingBefore);
        const after = JSON.stringify(waitingAfter);

        check("15a pre-existing WAITING matches byte-identical",
            before === after,
            `\n    before ${before}\n    after  ${after}`);

        check("15b all of them are STILL WAITING",
            waitingAfter.every((r) => r.status === "WAITING"),
            JSON.stringify(waitingAfter.map((r) => r.status)));

        check("15c their escrows are STILL LOCKED",
            waitingAfter.every((r) =>
                r.escrows.every((e) => e.s === "LOCKED")),
            JSON.stringify(waitingAfter));

        const moneyAfter = await foreignWalletTotals();

        check("15d no foreign wallet gained available balance",
            moneyAfter.avail === foreignMoneyBefore.avail,
            `${foreignMoneyBefore.avail} -> ${moneyAfter.avail}`);

        check("15e no foreign wallet lost locked balance",
            moneyAfter.locked === foreignMoneyBefore.locked,
            `${foreignMoneyBefore.locked} -> ${moneyAfter.locked}`);

        check("15f no refund ledger row against a foreign match",
            (await foreignRefundCount()) === foreignRefundsBefore);
    }

    // ========================================================
    section("16. the scoped entry point cannot widen");
    // ========================================================
    //
    // A scoped reaper is only safe if it cannot silently become
    // an unscoped one. Every degenerate argument must throw, not
    // sweep.

    {
        const reject = async (label, arg) => {
            let threw = false;
            try {
                await MatchmakingService
                    .__reapOnlyTheseMatchIdsForTests(arg);
            } catch {
                threw = true;
            }
            check(`16 ${label} rejected`, threw);
        };

        await reject("no argument", undefined);
        await reject("null", null);
        await reject("empty array", []);
        await reject("non-array string", "all");
        await reject("non-uuid member", ["'; DROP TABLE matches--"]);
        await reject("null member", [crypto.randomUUID(), null]);

        check("16g the unscoped reaper was never called",
            unscopedSweepAttempts === 0,
            `attempts=${unscopedSweepAttempts}`);
    }

    // ========================================================
    section("17. production still sweeps everything");
    // ========================================================
    //
    // The isolation must live in the TEST, not in the production
    // reaper. Read the real source and prove the global sweep has
    // no fixture, tag or scope restriction baked into it.

    {
        const fs = await import("node:fs/promises");

        const read = (rel) => fs.readFile(
            new URL(rel, import.meta.url), "utf8"
        ).catch(() => "");

        const src = await read("../services/MatchmakingService.js");
        const serverSrc = await read("../server.js");

        const routes = (
            await Promise.all([
                read("../routes/match.routes.js"),
                read("../routes/wallet.routes.js")
            ])
        ).join("\n");

        const TEST_ENTRY = "__reapOnlyTheseMatchIdsForTests";

        // Just the production reaper's own body, ending at the
        // marker comment that introduces the test-only entry.
        const body = src.slice(
            src.indexOf("static async reapStaleWaitingMatches"),
            src.indexOf("// ---- TEST-ONLY SCOPED ENTRY POINT")
        );

        check("17a production reaper passes a NULL scope",
            body.length > 0 && /#sweep\(\s*null\s*,/.test(body),
            body.trim());

        check("17b production reaper has no id/tag restriction",
            body.length > 0 &&
            !/matchIds|onlyMatchIds|r178|fixture|username|tag/i
                .test(body),
            body.trim());

        check("17c the scope clause is conditional on `scoped`",
            /\$\{scoped \? "AND id = ANY/.test(src));

        check("17d the predicate itself is unconditional",
            /WHERE status = 'WAITING'[\s\S]{0,120}?MATCH_STALE_AFTER/
                .test(src));

        check(`17e ${TEST_ENTRY} unreachable from server.js`,
            serverSrc.length > 0 && !serverSrc.includes(TEST_ENTRY));

        check(`17f ${TEST_ENTRY} unreachable from the REST routes`,
            routes.length > 0 && !routes.includes(TEST_ENTRY));

        check("17g server.js still calls the UNSCOPED reaper",
            serverSrc.includes(
                "MatchmakingService.reapStaleWaitingMatches()"
            ));
    }

} finally {

    // CP534X.8: every step runs whatever the earlier ones did, a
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
