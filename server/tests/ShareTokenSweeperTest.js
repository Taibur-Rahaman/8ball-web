// ============================================================
// REPLAY SHARE-TOKEN SWEEPER (Wave 7, 2026-12-15)
// ============================================================
//
// Expired replay_share_tokens rows are deleted via the 068
// expiry index; revoked rows are kept 30 days for audit, then
// deleted. Batched and bounded per tick, idempotent, safe
// when the table does not exist yet (pre-068: clean skip).
// The scheduler follows the season-rollover pattern: import
// starts nothing, unconfigured starts nothing, overlap and
// shutdown refuse, WorkerTracker drain owns in-flight work.
//
//   A. Fake-db job: arm predicates/cutoffs, batch loop, batch
//      cap leaves a backlog, live + recently-revoked rows
//      untouched, missing table skips, other faults report
//      UNAVAILABLE, no-db reports, SQL selects no column.
//   B. Scheduler: not-configured, start/stop, overlap refusal,
//      shutdown refusal, bounded history, describe counters.
//   C. Real PostgreSQL (disposable scratch): migrated chain,
//      seeded live/expired/revoked rows, batched sweep over
//      real rows, expiry-index plan, pre-068 drop -> skip.
//
// With no disposable PostgreSQL opted in, C is SKIPPED and the
// process exits 2 - SKIPPED, not PASS (A-B still run).
//
// Run: node server/tests/ShareTokenSweeperTest.js

import { readFileSync } from "node:fs";

import {
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    redirectProcessToScratch,
    scratchPool,
    scratchDatabaseName,
    assertNotProduction,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    await import("./support/severApplicationDatabase.js");
    await import("./support/injectRejectingDatabase.js");
}

const {
    runShareTokenSweep,
    SHARE_TOKEN_SWEEP_BATCH_SIZE,
    SHARE_TOKEN_SWEEP_MAX_BATCHES,
    SHARE_TOKEN_REVOKED_RETENTION_MS
} = await import("../jobs/ShareTokenSweeperJob.js");
const {
    startShareTokenSweeper,
    stopShareTokenSweeper,
    runScheduledShareTokenSweep,
    describeShareTokenSweeper,
    shareTokenSweepHistory,
    __resetShareTokenSweeper,
    SHARE_TOKEN_SWEEP_INTERVAL_MS,
    SHARE_TOKEN_SWEEP_MINIMUM_INTERVAL_MS
} = await import("../jobs/ShareTokenSweeperScheduler.js");

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
}
const section = (t) => console.log(`\n  -- ${t} --`);

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 15, 12, 0, 0);

/** Fake table: rows {id, expires_at, revoked_at} as ms. */
function fakeDb(rows) {
    const calls = [];
    return {
        rows,
        calls,
        async query(sql, params) {
            calls.push({ sql, params });
            const [cutoff, limit] = params;
            const at = new Date(cutoff).getTime();
            const expiredArm = /revoked_at IS NULL/.test(sql);
            const doomed = rows
                .filter((r) => expiredArm
                    ? r.revoked_at === null && r.expires_at <= at
                    : r.revoked_at !== null && r.revoked_at <= at)
                .sort((x, y) => expiredArm
                    ? x.expires_at - y.expires_at
                    : x.revoked_at - y.revoked_at)
                .slice(0, limit);
            for (const row of doomed) {
                rows.splice(rows.indexOf(row), 1);
            }
            return { rows: [], rowCount: doomed.length };
        }
    };
}

section("A. sweeper job (fake db)");
{
    const rows = [
        { id: "live", expires_at: NOW + DAY, revoked_at: null },
        { id: "expired", expires_at: NOW - 1, revoked_at: null },
        { id: "revoked-recent", expires_at: NOW + DAY,
          revoked_at: NOW - DAY },
        { id: "revoked-old", expires_at: NOW + DAY,
          revoked_at: NOW - 31 * DAY },
        { id: "revoked-and-expired-old",
          expires_at: NOW - 10 * DAY,
          revoked_at: NOW - 40 * DAY }
    ];
    const db = fakeDb(rows);
    const result = await runShareTokenSweep(db, { now: NOW });
    check("A1 expired + old-revoked deleted, counts split by arm",
        result.ok && result.deletedExpired === 1 &&
        result.deletedRevoked === 2 && result.drained === true,
        JSON.stringify(result));
    check("A2 live and recently-revoked rows untouched",
        rows.map((r) => r.id).join() === "live,revoked-recent");
    check("A3 expired arm is the 068 partial-index predicate",
        /revoked_at IS NULL\s+AND expires_at <= \$1/.test(
            db.calls[0].sql) &&
        /ORDER BY expires_at ASC\s+LIMIT \$2/.test(db.calls[0].sql));
    check("A4 revoked cutoff is now minus 30-day retention",
        new Date(db.calls[1].params[0]).getTime() ===
            NOW - SHARE_TOKEN_REVOKED_RETENTION_MS &&
        SHARE_TOKEN_REVOKED_RETENTION_MS === 30 * DAY);
    check("A5 SQL selects ids only: no hash/match/user/money",
        db.calls.every((c) =>
            !/token_hash|match_id|created_by|entry|pot|wallet|balance/
                .test(c.sql)));

    // Batch loop + cap.
    const many = Array.from({ length: 7 }, (_, i) => ({
        id: `e${i}`, expires_at: NOW - (7 - i), revoked_at: null
    }));
    const dbMany = fakeDb(many);
    const batched = await runShareTokenSweep(dbMany,
        { now: NOW, batchSize: 3 });
    check("A6 batches loop until drained (3+3+1)",
        batched.deletedExpired === 7 && batched.drained &&
        dbMany.calls.filter((c) =>
            /revoked_at IS NULL/.test(c.sql)).length === 3);
    const backlog = Array.from({ length: 10 }, (_, i) => ({
        id: `b${i}`, expires_at: NOW - 1, revoked_at: null
    }));
    const capped = await runShareTokenSweep(fakeDb(backlog),
        { now: NOW, batchSize: 2, maxBatches: 2 });
    check("A7 batch cap bounds one tick, backlog remains",
        capped.deletedExpired === 4 && capped.drained === false &&
        backlog.length === 6);
    check("A8 defaults are bounded (500 x 20 per arm)",
        SHARE_TOKEN_SWEEP_BATCH_SIZE === 500 &&
        SHARE_TOKEN_SWEEP_MAX_BATCHES === 20);

    // Missing table (pre-068) and other faults.
    const missing = await runShareTokenSweep({
        async query() {
            const error = new Error("relation does not exist");
            error.code = "42P01";
            throw error;
        }
    }, { now: NOW });
    check("A9 pre-068 missing table is a clean skip",
        missing.ok && missing.skipped === true &&
        missing.reason === "TABLE_MISSING" &&
        missing.deletedExpired === 0);
    const fault = await runShareTokenSweep({
        async query() { throw new Error("connection lost"); }
    }, { now: NOW });
    check("A10 other faults report UNAVAILABLE, never throw",
        fault.ok === false && fault.error === "UNAVAILABLE");
    const noDb = await runShareTokenSweep(null, { now: NOW });
    check("A11 no database reports UNAVAILABLE",
        noDb.ok === false && noDb.error === "UNAVAILABLE");
    const again = await runShareTokenSweep(fakeDb([]), { now: NOW });
    check("A12 empty table sweeps clean (idempotent)",
        again.ok && again.deletedExpired === 0 &&
        again.deletedRevoked === 0 && again.drained);
}

section("B. sweeper scheduler");
{
    __resetShareTokenSweeper();
    const unconfigured = startShareTokenSweeper({ db: fakeDb([]) });
    check("B1 unconfigured by default: starts nothing",
        unconfigured.started === false &&
        unconfigured.reason === "NO_SCHEDULE_CONFIGURED");
    const tooFast = startShareTokenSweeper({
        configured: true, intervalMs: 1000, db: fakeDb([])
    });
    check("B2 sub-hour cadence refused",
        tooFast.started === false &&
        SHARE_TOKEN_SWEEP_MINIMUM_INTERVAL_MS === 3_600_000 &&
        SHARE_TOKEN_SWEEP_INTERVAL_MS === 86_400_000);

    let tickFn = null;
    const started = startShareTokenSweeper({
        configured: true,
        db: fakeDb([]),
        timerFactory: (fn) => {
            tickFn = fn;
            return { unref() {} };
        }
    });
    const second = startShareTokenSweeper({
        configured: true, db: fakeDb([]),
        timerFactory: () => ({ unref() {} })
    });
    check("B3 configured start; second start refused",
        started.started === true && typeof tickFn === "function" &&
        second.started === false &&
        second.reason === "OVERLAPPING_JOB_REFUSED");

    // Overlap: a job that blocks, then a second tick.
    let releaseJob;
    const blocking = new Promise((r) => { releaseJob = r; });
    const first = runScheduledShareTokenSweep({
        db: fakeDb([]),
        runJob: async () => {
            await blocking;
            return { ok: true, deletedExpired: 2,
                deletedRevoked: 1 };
        }
    });
    const overlap = await runScheduledShareTokenSweep({
        db: fakeDb([]),
        runJob: async () => ({ ok: true })
    });
    releaseJob();
    const firstResult = await first;
    check("B4 overlapping tick refused, first completes",
        overlap.ok === false &&
        overlap.error === "OVERLAPPING_JOB_REFUSED" &&
        firstResult.ok && firstResult.deletedExpired === 2);

    const stopped = stopShareTokenSweeper();
    const afterStop = await runScheduledShareTokenSweep({
        db: fakeDb([]),
        runJob: async () => ({ ok: true })
    });
    check("B5 shutdown refuses further ticks",
        stopped.inFlight === false &&
        afterStop.ok === false &&
        afterStop.error === "SHUTTING_DOWN");
    const described = describeShareTokenSweeper();
    check("B6 counters + bounded history, no player data",
        described.ticks >= 3 && described.completed === 1 &&
        described.refusedOverlap === 1 &&
        described.refusedShutdown === 1 &&
        shareTokenSweepHistory().length <= 32 &&
        !/token|match|user/i.test(JSON.stringify(described)));
    __resetShareTokenSweeper();

    const server = readFileSync(
        new URL("../server.js", import.meta.url), "utf8");
    check("B7 wired in sweeps block + shutdown, like rollover",
        /startShareTokenSweeper\(\{\s+configured: true,\s+db: pgPool\s+\}\)/
            .test(server) &&
        /stopShareTokenSweeper\(\);/.test(server));
}

if (!permission.ok) {
    console.log(`\n  SKIPPED (C) - ${permission.reason}`);
    console.log("  NO database assertion in section C ran. " +
        "This is SKIPPED, not PASS.\n");
    console.log(`  ${passed} passed, ${failed} failed (A-B)\n`);
    process.exit(failed === 0 ? 2 : 1);
}

section("C. real PostgreSQL (disposable scratch)");
const scratch = scratchDatabaseName();
assertNotProduction(scratch);
console.log(`  scratch database : ${scratch}`);
await createScratchDatabase(scratch);

let db = null;
try {
    await migrateScratchDatabase(scratch);
    redirectProcessToScratch(scratch);
    db = scratchPool(scratch);

    const user = await db.query(
        `INSERT INTO users (username, email, password_hash)
         VALUES ('sweep_me', 'sweep_me@test.invalid',
                 'not-a-real-hash') RETURNING id`);
    const match = await db.query(
        `INSERT INTO matches (mode, entry_fee, pot_amount, status)
         VALUES ('1V1', 100, 200, 'FINISHED') RETURNING id`);
    const userId = user.rows[0].id;
    const matchId = match.rows[0].id;

    let n = 0;
    const seed = async (createdDaysAgo, expiresDaysFromNow,
        revokedDaysAgo) => {
        n += 1;
        await db.query(
            `INSERT INTO replay_share_tokens
                 (token_hash, match_id, created_by, created_at,
                  expires_at, revoked_at)
             VALUES ($1, $2, $3,
                     now() - ($4 || ' days')::interval,
                     now() + ($5 || ' days')::interval,
                     CASE WHEN $6::int IS NULL THEN NULL
                          ELSE now() - ($6 || ' days')::interval
                     END)`,
            [String(n).padStart(64, "0"), matchId, userId,
             createdDaysAgo, expiresDaysFromNow, revokedDaysAgo]);
    };
    await seed(1, 29, null);        // live
    await seed(31, -1, null);       // expired
    await seed(32, -2, null);       // expired
    await seed(33, -3, null);       // expired (batching)
    await seed(2, 28, 1);           // revoked recently: keep
    await seed(40, -10, 31);        // revoked 31d ago: sweep
    await seed(41, 5, 31);          // revoked 31d ago: sweep

    const result = await runShareTokenSweep(db, { batchSize: 2 });
    const left = await db.query(
        `SELECT count(*)::int AS c FROM replay_share_tokens`);
    check("C1 real sweep: 3 expired + 2 old-revoked, batched",
        result.ok && result.deletedExpired === 3 &&
        result.deletedRevoked === 2 && result.drained &&
        left.rows[0].c === 2,
        JSON.stringify(result));
    const again = await runShareTokenSweep(db, {});
    check("C2 second sweep deletes nothing (idempotent)",
        again.ok && again.deletedExpired === 0 &&
        again.deletedRevoked === 0);

    const client = await db.connect();
    try {
        await client.query("SET enable_seqscan = off");
        const plan = await client.query(
            `EXPLAIN SELECT id FROM replay_share_tokens
             WHERE revoked_at IS NULL AND expires_at <= now()
             ORDER BY expires_at ASC LIMIT 500`);
        check("C3 expired arm can use the 068 expiry index",
            plan.rows.some((r) =>
                /replay_share_tokens_expiry_idx/.test(
                    r["QUERY PLAN"])),
            plan.rows.map((r) => r["QUERY PLAN"]).join(" | "));
    } finally {
        client.release();
    }

    await db.query("DROP TABLE replay_share_tokens");
    const pre068 = await runShareTokenSweep(db, {});
    check("C4 pre-068 (table dropped) sweeps as a clean skip",
        pre068.ok && pre068.skipped === true &&
        pre068.reason === "TABLE_MISSING");
} finally {
    if (db) {
        await db.end().catch(() => {});
    }
    await cleanupScratchDatabase(scratch);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
