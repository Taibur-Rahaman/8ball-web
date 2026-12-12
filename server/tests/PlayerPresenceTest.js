// ============================================================
// DURABLE PLAYER PRESENCE - POSTGRESQL INTEGRATION TEST
// ============================================================
//
// Exercises the REAL recordPlayerLeft() / clearPlayerLeft()
// against a REAL PostgreSQL database, and drives them through the
// REAL handleSocketDisconnect() so the ownership rule and the
// database write are proven together rather than separately.
//
// ---- FIXTURE SAFETY ----
// Every row is created by this run, tracked, and deleted in a
// finally block strictly by the ids it created. It never reads,
// writes or repairs pre-existing rows. Pre-existing LOCKED
// escrows, the foreign match census, and total foreign wallet
// balances are snapshotted before the first fixture exists and
// compared afterwards.
//
// recordPlayerLeft/clearPlayerLeft target one row by
// (match_id, user_id) and carry their own AND m.status =
// 'PLAYING' predicate. They perform no discovery, so passing only
// fixture ids IS the isolation - no scoping mechanism is needed.
//
// ---- WHAT IS NOT HERE ----
// No timer, no forfeit, no settlement, no reaper. left_at is
// written and cleared; nothing reads it. If a future edit makes
// this suite need a clock, the edit is out of scope.
//
// ---- SCHEMA ----
// database/schema.sql has drifted and does not contain
// match_players at all, so the column type of left_at
// (TIMESTAMP vs TIMESTAMPTZ) cannot be read from the repo. The
// production statements use NOW() and IS NULL, which are correct
// for both. Case 2 below reads the value back and asserts it is
// close to now, which would fail loudly on a type or timezone
// surprise.
//
// Run: node server/tests/PlayerPresenceTest.js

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

import PoolMatchState from "../game/PoolMatchState.js";
import { handleSocketDisconnect }
    from "../net/handleDisconnect.js";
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
        console.log("\nDURABLE PLAYER PRESENCE\n");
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

// CP534X.9: the APPLICATION pool - config/database.js's default
// export. recordPlayerLeft/clearPlayerLeft (net/playerPresence.js)
// query it directly, and the disconnect handler reaches it through
// persistLeft: recordPlayerLeft. Taken first, right after the
// redirect, so it is built from the redirected DB_* and is in hand
// for the finally; left open, the drop's backend termination would
// kill its idle clients (57P01), as CP534X.3 saw in TurnTimeoutTest.
const appPool = (await import("../config/database.js")
    .catch(bootstrapFailed)).default;

const pool = await (async () => scratchPool(scratch))()
    .catch(bootstrapFailed);

// ---- IMPORTED AFTER THE REDIRECT ----
const {
    recordPlayerLeft,
    clearPlayerLeft
} = await import("../net/playerPresence.js").catch(bootstrapFailed);


try {
    await pool.query("SELECT 1");
} catch (error) {
    console.log("\nDURABLE PLAYER PRESENCE\n");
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

/**
 * users.username is varchar(30). Short-tag scheme, same as the
 * reaper and settlement suites.
 *   "p11b_" (5) + label (<=6) + "_" (1) + 12 = <= 24 chars
 */
async function makeUser(label) {

    const id = crypto.randomUUID();

    const shortLabel = String(label).slice(0, 6);
    const unique = id.replace(/-/g, "").slice(0, 12);

    const tag = `p11b_${shortLabel}_${unique}`;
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
 * A two-player paid match with real locked stakes and LOCKED
 * escrows, so every "nothing moved" assertion has something real
 * to be true about.
 */
async function makeMatch(status, userIds) {

    const matchId = crypto.randomUUID();

    await pool.query(
        `
        INSERT INTO matches
            (id, mode, entry_fee, pot_amount, status, created_at)
        VALUES ($1, '1V1', $2, $3, $4, NOW())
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

        await pool.query(
            `
            UPDATE wallets
            SET available_balance = available_balance - $1,
                locked_balance = locked_balance + $1
            WHERE user_id = $2
            `,
            [STAKE, userId]
        );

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

async function leftAt(matchId, userId) {
    const r = await pool.query(
        `SELECT left_at FROM match_players
         WHERE match_id = $1 AND user_id = $2`,
        [matchId, userId]
    );
    return r.rows.length ? r.rows[0].left_at : undefined;
}

async function playerRow(matchId, userId) {
    const r = await pool.query(
        `SELECT seat_number, status, left_at
         FROM match_players
         WHERE match_id = $1 AND user_id = $2`,
        [matchId, userId]
    );
    return r.rows[0] || null;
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

async function escrowStatuses(matchId) {
    const r = await pool.query(
        `SELECT user_id, status FROM escrows
         WHERE match_id = $1 ORDER BY user_id`, [matchId]);
    return r.rows.map((x) => x.status);
}

/** Every money ledger row this run's matches could have caused. */
async function moneyLedgerCount() {
    const r = await pool.query(
        `
        SELECT COUNT(*)::int AS n
        FROM wallet_transactions
        WHERE type IN (
            'MATCH_ENTRY','MATCH_REFUND','MATCH_WIN','MATCH_LOSS'
        )
        AND (
            reference_id = ANY($1::uuid[])
            OR user_id = ANY($2::uuid[])
        )
        `,
        [
            created.matches.length
                ? created.matches : [crypto.randomUUID()],
            created.users.length
                ? created.users : [crypto.randomUUID()]
        ]
    );
    return r.rows[0].n;
}

async function foreignLocked() {
    const r = await pool.query(
        `
        SELECT COUNT(*)::int AS n,
               COALESCE(SUM(amount), 0)::bigint AS total
        FROM escrows
        WHERE status = 'LOCKED'
        AND match_id <> ALL($1::uuid[])
        `,
        [created.matches.length
            ? created.matches : [crypto.randomUUID()]]
    );
    return { n: r.rows[0].n, total: String(r.rows[0].total) };
}

async function foreignCensus() {
    const r = await pool.query(
        `
        SELECT status, COUNT(*)::int AS n
        FROM matches
        WHERE id <> ALL($1::uuid[])
        GROUP BY status ORDER BY status
        `,
        [created.matches.length
            ? created.matches : [crypto.randomUUID()]]
    );
    return JSON.stringify(r.rows);
}

async function foreignLeftAtCount() {
    const r = await pool.query(
        `
        SELECT COUNT(*)::int AS n
        FROM match_players
        WHERE left_at IS NOT NULL
        AND match_id <> ALL($1::uuid[])
        `,
        [created.matches.length
            ? created.matches : [crypto.randomUUID()]]
    );
    return r.rows[0].n;
}

async function foreignWalletTotals() {
    const r = await pool.query(
        `
        SELECT COALESCE(SUM(available_balance), 0)::bigint AS a,
               COALESCE(SUM(locked_balance), 0)::bigint AS l
        FROM wallets
        WHERE user_id <> ALL($1::uuid[])
        `,
        [created.users.length
            ? created.users : [crypto.randomUUID()]]
    );
    return `${r.rows[0].a}/${r.rows[0].l}`;
}

/**
 * Drives the REAL disconnect handler with the REAL database
 * writer, so the ownership decision and the persistence are
 * tested as one path - not as two things that happen to work
 * separately.
 */
function makeWorld(matchId, userIds) {

    const poolGames = new Map();

    poolGames.set(matchId, new PoolMatchState(matchId, userIds));

    return {
        onlinePlayers: {},
        poolGames,
        events: [],
        connect(userId, socketId) {
            this.onlinePlayers[userId] = socketId;
        },
        disconnect(userId, socketId) {
            return handleSocketDisconnect({
                onlinePlayers: this.onlinePlayers,
                poolGames: this.poolGames,
                emit: (room, event, payload) =>
                    this.events.push({ room, event, payload }),
                userId,
                socketId,
                persistLeft: recordPlayerLeft
            });
        }
    };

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

console.log("\nDURABLE PLAYER PRESENCE (PostgreSQL)\n");

const lockedBefore = await foreignLocked().catch(bootstrapFailed);
const censusBefore = await foreignCensus().catch(bootstrapFailed);
const foreignLeftBefore = await foreignLeftAtCount().catch(bootstrapFailed);
const foreignMoneyBefore = await foreignWalletTotals().catch(bootstrapFailed);

console.log(
    `  (pre-existing LOCKED escrows: ${lockedBefore.n}, ` +
    `total ${lockedBefore.total}; foreign left_at rows: ` +
    `${foreignLeftBefore})\n`
);

try {

    // ========================================================
    section("0. both pools are on the scratch database");
    // ========================================================
    //
    // CP534X.9: before any behaviour. The reachability gate above
    // only ever asked the TEST pool; every presence write goes
    // through the application pool.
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
    section("1-4. PLAYING disconnect writes left_at");
    // ========================================================

    {
        const a = await makeUser("play1a");
        const b = await makeUser("play1b");

        const matchId = await makeMatch("PLAYING", [a, b]);

        check("1a both rows start NULL",
            (await leftAt(matchId, a)) === null &&
            (await leftAt(matchId, b)) === null);

        const w = makeWorld(matchId, [a, b]);

        w.connect(a, "sockA");
        w.connect(b, "sockB");

        const before = Date.now();

        const out = await w.disconnect(a, "sockA");

        const after = Date.now();

        check("1  the handler reports one persisted match",
            out.persisted.length === 1 &&
            out.persisted[0] === matchId &&
            out.persistFailed.length === 0,
            JSON.stringify(out));

        const stamp = await leftAt(matchId, a);

        check("2a left_at is no longer NULL",
            stamp !== null && stamp !== undefined,
            String(stamp));

        // Reading the value back is what would catch a
        // TIMESTAMP/TIMESTAMPTZ or timezone mismatch: a naive
        // local-time column would land hours away from now.
        const skew = Math.abs(new Date(stamp).getTime() - before);

        check("2b left_at is approximately NOW()",
            skew < 60_000,
            `stamp=${stamp} skew=${skew}ms ` +
            `window=${before}..${after}`);

        check("3  ONLY the disconnected player's row changed",
            (await leftAt(matchId, b)) === null,
            String(await leftAt(matchId, b)));

        const row = await playerRow(matchId, a);

        check("4  seat and player status are untouched",
            row.seat_number === 1 && row.status === "JOINED",
            JSON.stringify(row));
    }

    // ========================================================
    section("5-8. non-PLAYING and non-players write nothing");
    // ========================================================
    //
    // These call recordPlayerLeft DIRECTLY, bypassing the
    // ownership check entirely, so what is proven is that the SQL
    // predicate refuses them on its own.

    for (const status of ["WAITING", "FINISHED", "CANCELLED"]) {

        const a = await makeUser(status.slice(0, 6).toLowerCase());
        const b = await makeUser("opp" + status.slice(0, 3));

        const matchId = await makeMatch(status, [a, b]);

        const rows = await recordPlayerLeft(matchId, a);

        check(`5 ${status} disconnect writes nothing`,
            rows === 0 &&
            (await leftAt(matchId, a)) === null,
            `rowCount=${rows} left_at=${await leftAt(matchId, a)}`);

        check(`5b ${status} match status unchanged`,
            (await pool.query(
                "SELECT status FROM matches WHERE id = $1",
                [matchId])).rows[0].status === status);

    }

    {
        const a = await makeUser("nonplA");
        const b = await makeUser("nonplB");
        const outsider = await makeUser("outsdr");

        const matchId = await makeMatch("PLAYING", [a, b]);

        const rows = await recordPlayerLeft(matchId, outsider);

        check("8a a non-participant cannot write left_at",
            rows === 0,
            `rowCount=${rows}`);

        check("8b no row was created for them",
            (await playerRow(matchId, outsider)) === null);

        check("8c the real players are untouched",
            (await leftAt(matchId, a)) === null &&
            (await leftAt(matchId, b)) === null);

        const ghost = await recordPlayerLeft(
            crypto.randomUUID(), a);

        check("8d an unknown match id writes nothing",
            ghost === 0);

        check("8e null arguments write nothing",
            (await recordPlayerLeft(null, a)) === 0 &&
            (await recordPlayerLeft(matchId, null)) === 0);
    }

    // ========================================================
    section("9-10. ownership rule governs the write");
    // ========================================================

    {
        const a = await makeUser("dupA");
        const b = await makeUser("dupB");

        const matchId = await makeMatch("PLAYING", [a, b]);

        const w = makeWorld(matchId, [a, b]);

        w.connect(a, "old");
        w.connect(a, "new");

        const stale = await w.disconnect(a, "old");

        check("9a stale socket persists NOTHING",
            stale.persisted.length === 0 &&
            stale.isCurrentSocket === false);

        check("9b left_at is still NULL in the database",
            (await leftAt(matchId, a)) === null,
            String(await leftAt(matchId, a)));

        check("9c no pool:playerDisconnected emitted",
            w.events.length === 0);

        const current = await w.disconnect(a, "new");

        check("10a the current socket writes exactly once",
            current.persisted.length === 1);

        const stamp = await leftAt(matchId, a);

        check("10b left_at is now set",
            stamp !== null);

        // Replay: the mapping is gone, so this is a stale socket.
        await w.disconnect(a, "new");

        check("10c a replayed disconnect does not rewrite it",
            String(await leftAt(matchId, a)) === String(stamp),
            `${stamp} -> ${await leftAt(matchId, a)}`);
    }

    // ========================================================
    section("11-16. reconnect clears left_at");
    // ========================================================

    {
        const a = await makeUser("recA");
        const b = await makeUser("recB");

        const matchId = await makeMatch("PLAYING", [a, b]);

        const w = makeWorld(matchId, [a, b]);

        w.connect(a, "s1");
        w.connect(b, "s2");

        // Both players drop.
        await w.disconnect(a, "s1");
        await w.disconnect(b, "s2");

        check("15a disconnect -> timestamp (both)",
            (await leftAt(matchId, a)) !== null &&
            (await leftAt(matchId, b)) !== null);

        // What pool:syncState does on reconnect, with the real
        // function and the real identity.
        const cleared = await clearPlayerLeft(matchId, a);

        check("11 reconnect clears left_at",
            cleared === 1 &&
            (await leftAt(matchId, a)) === null,
            `rowCount=${cleared}`);

        check("12 ONLY the reconnecting player's row is cleared",
            (await leftAt(matchId, b)) !== null,
            "the opponent must stay marked away");

        check("15b full cycle: NULL -> timestamp -> NULL",
            (await leftAt(matchId, a)) === null);

        // Idempotence.
        const again = await clearPlayerLeft(matchId, a);

        check("13 clearing an already-NULL row is harmless",
            again === 1 &&
            (await leftAt(matchId, a)) === null,
            `rowCount=${again}`);

        // A non-participant cannot clear anything.
        const outsider = await makeUser("clrOut");

        check("12b a non-participant clears nothing",
            (await clearPlayerLeft(matchId, outsider)) === 0 &&
            (await leftAt(matchId, b)) !== null);

        check("12c null arguments clear nothing",
            (await clearPlayerLeft(null, a)) === 0 &&
            (await clearPlayerLeft(matchId, null)) === 0);
    }

    {
        // A late sync against a match that finished or was
        // cancelled while the player was away must not rewrite
        // history.
        for (const status of ["FINISHED", "CANCELLED", "WAITING"]) {

            const a = await makeUser("late" + status.slice(0, 2));
            const b = await makeUser("lat2" + status.slice(0, 2));

            const matchId = await makeMatch("PLAYING", [a, b]);

            await recordPlayerLeft(matchId, a);

            const stamp = await leftAt(matchId, a);

            await pool.query(
                "UPDATE matches SET status = $2 WHERE id = $1",
                [matchId, status]);

            const rows = await clearPlayerLeft(matchId, a);

            check(`14 ${status}: reconnect does not modify state`,
                rows === 0 &&
                String(await leftAt(matchId, a)) === String(stamp),
                `rowCount=${rows}`);

        }
    }

    // ========================================================
    section("16. the sync payload is unchanged");
    // ========================================================
    //
    // toSyncState() is what pool:syncState emits. left_at is
    // durable state for the server, not client state, and must
    // not have leaked into the wire format.

    {
        const a = await makeUser("payA");
        const b = await makeUser("payB");

        const matchId = await makeMatch("PLAYING", [a, b]);

        await recordPlayerLeft(matchId, a);

        const game = new PoolMatchState(matchId, [a, b]);

        game.markDisconnected(a);

        check("16a left_at is absent from PoolMatchState",
            !("left_at" in game) && !("leftAt" in game),
            Object.keys(game).join(","));

        // The in-memory connectivity view is still the Set, so
        // the client-facing shape is exactly as before.
        check("16b in-memory disconnected Set still drives sync",
            game.disconnected.has(a) === true &&
            game.disconnected.has(b) === false);
    }

    // ========================================================
    section("17-19. no money moved anywhere");
    // ========================================================

    {
        const a = await makeUser("moneyA");
        const b = await makeUser("moneyB");

        const matchId = await makeMatch("PLAYING", [a, b]);

        const beforeA = await wallet(a);
        const beforeB = await wallet(b);
        const escrowsBefore = await escrowStatuses(matchId);

        const w = makeWorld(matchId, [a, b]);

        w.connect(a, "m1");

        await w.disconnect(a, "m1");
        await clearPlayerLeft(matchId, a);
        await recordPlayerLeft(matchId, a);

        check("17 wallet balances unchanged",
            JSON.stringify(await wallet(a)) ===
                JSON.stringify(beforeA) &&
            JSON.stringify(await wallet(b)) ===
                JSON.stringify(beforeB),
            `${JSON.stringify(beforeA)} -> ` +
            JSON.stringify(await wallet(a)));

        check("18 escrow statuses unchanged",
            JSON.stringify(await escrowStatuses(matchId)) ===
                JSON.stringify(escrowsBefore) &&
            escrowsBefore.every((s) => s === "LOCKED"),
            JSON.stringify(escrowsBefore));

        check("18b match still PLAYING",
            (await pool.query(
                "SELECT status FROM matches WHERE id = $1",
                [matchId])).rows[0].status === "PLAYING");

        check("19 no money ledger rows created by this suite",
            (await moneyLedgerCount()) === 0,
            `n=${await moneyLedgerCount()}`);
    }

    // ========================================================
    section("20. nothing outside this run was touched");
    // ========================================================

    {
        const lockedAfter = await foreignLocked();

        check("20a pre-existing LOCKED escrows unchanged",
            lockedAfter.n === lockedBefore.n &&
            lockedAfter.total === lockedBefore.total,
            `${lockedBefore.n}/${lockedBefore.total} -> ` +
            `${lockedAfter.n}/${lockedAfter.total}`);

        check("20b no foreign match changed status",
            (await foreignCensus()) === censusBefore,
            `${censusBefore} -> ${await foreignCensus()}`);

        check("20c no foreign left_at was written or cleared",
            (await foreignLeftAtCount()) === foreignLeftBefore,
            `${foreignLeftBefore} -> ${await foreignLeftAtCount()}`);

        check("20d foreign wallet totals unchanged",
            (await foreignWalletTotals()) === foreignMoneyBefore,
            `${foreignMoneyBefore} -> ` +
            await foreignWalletTotals());
    }

} finally {

    // CP534X.9: every step runs whatever the earlier ones did, a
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
