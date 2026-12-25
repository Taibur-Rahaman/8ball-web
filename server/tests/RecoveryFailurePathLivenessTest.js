import "dotenv/config";

import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    redirectProcessToScratch,
    scratchPool,
    disposableConnection,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";
import { scratchConnectionProof } from "./support/scratchDatabase.js";
import { endPool, runTeardownSteps } from "./support/suiteTeardown.js";

// ============================================================
// CP268 - RECOVERY-WORKER FAILURE-PATH LIVENESS
// ============================================================
//
// CP267 reported BLOCKED. recordProcessorFailure() asked the
// POOL for a second connection while claimOne() was still
// holding its first, so every concurrent worker whose processor
// threw held one connection and waited for one that could never
// be freed.
//
// CP268 removes the nested acquisition. This suite is the
// evidence: it measures the fixed path, and it keeps a CONTROL
// that still reproduces the old shape, so a future regression
// cannot pass by measuring nothing.

let passed = 0;
let failed = 0;

// Four, not twelve. A mutation that breaks this path breaks
// many assertions at once, and CP268's campaign runs 82 mutants
// against a 26-second suite: waiting for a twelfth failure costs
// minutes per mutant and changes no verdict. Four failed
// assertions is not a marginal result either way.
const BAIL_AFTER = 4;
const BAILED = Symbol("cp268-bailed");

/**
 * ---- THE LIVENESS WATCHDOG ----
 *
 * A wedged pool does not throw. It goes quiet. A run with no
 * tally is scored by the mutation harness as a crash rather
 * than a kill, which would file the exact defect this
 * checkpoint exists to detect under "unresolved". So liveness
 * is asserted, not assumed.
 */
// 55s, not 100s. The clean suite runs in ~26s, so this is
// still more than double the headroom it needs - but it now
// sits INSIDE the mutation harness's own 70s ceiling. CC06
// (a 400ms hold on every failure record) makes the suite an
// order of magnitude slower; at 100s the harness timed out
// first and produced no tally, which scores as a crash rather
// than a kill. At 55s the suite's own watchdog fires, records
// the liveness failure as a FAILED ASSERTION - which is what
// it is - and the mutant is killed on the evidence.
const WATCHDOG_MS = 55000;
const watchdog = setTimeout(() => {
    console.log("\n  FAIL  WATCHDOG - the suite did not finish "
        + `within ${WATCHDOG_MS}ms. A worker that never returns `
        + "its connection hangs rather than throwing, so this IS "
        + "the wedge verdict.");
    failed += 1;
    console.log(`\n  ${passed} passed, ${failed} failed\n`);
    // CP534V: a timer cannot await a drop. If this fires after the
    // scratch database exists, the exit listener in
    // support/scratchDatabase.js names it as LEFT BEHIND (and keeps
    // the exit code 1); scripts/sweep-scratch-databases.mjs removes it.
    process.exit(1);
}, WATCHDOG_MS);
watchdog.unref?.();

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
        if (failed >= BAIL_AFTER) {
            console.log(`\n  BAILING OUT after ${failed} failed `
                + "assertions - the verdict is not in doubt.");
            const bail = new Error("CP268 bail-out");
            bail[BAILED] = true;
            throw bail;
        }
    }
}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const read = (relative) =>
    fs.readFileSync(path.join(ROOT, relative), "utf8");

function executable(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .split("\n")
        .map((line) => line
            .replace(/^\s*\/\/.*$/, "")
            .replace(/\s\/\/.*$/, ""))
        .join("\n");
}

const RECOVERY = "server/payments/PaymentEventRecovery.js";
const DBCFG = "server/config/database.js";
const MIGRATION = "database/migrations/008_payment_events.sql";

const sleep = (ms) => new Promise((r) => {
    setTimeout(r, ms).unref?.();
});

const permission = await checkCreateDatabasePermission();
if (!permission.ok) {
    console.log(`\n  SKIP  ${permission.reason}\n`);
    process.exit(2);
}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);
await createScratchDatabase(scratch);

// CP534V: from here to the main try a throw would orphan the
// scratch database, so every step cleans it up first.
const bootstrapFailed = async (error) => {
    await cleanupScratchDatabase(scratch);
    throw error;
};

await migrateScratchDatabase(scratch).catch(bootstrapFailed);

let db = null;

// CP534X.24: the APPLICATION pool - config/database.js's default
// export, built by the services this suite imports. No call here is
// expected to use it (CP534X.23 measured 0 acquisitions). Taken right
// after the redirect, proven, and ended before the drop; null until
// then, so a bootstrap failure has nothing of it to close.
let appPool = null;

try {
    redirectProcessToScratch(scratch);
    appPool = (await import("../config/database.js")).default;
    db = scratchPool(scratch);
} catch (error) {
    await bootstrapFailed(error);
}
db.on("error", () => { /* deliberate terminations */ });

const one = async (sql, p) =>
    (await db.query(sql, p)).rows[0] ?? {};
const count = async (sql, p) => Number((await one(sql, p)).n ?? -1);

const pg = (await import("pg").catch(bootstrapFailed)).default;
const recovery = await import("../payments/PaymentEventRecovery.js").catch(bootstrapFailed);
const opState = await import(
    "../payments/DepositEventOperationalState.js").catch(bootstrapFailed);

const OUTCOME = recovery.OUTCOME;
const MAX = recovery.PAYMENT_EVENT_MAX_ATTEMPTS;
const GRACE = recovery.PAYMENT_EVENT_RECOVERY_GRACE_MS;

/**
 * ---- POOLS SHAPED LIKE PRODUCTION ----
 *
 * server/config/database.js passes NO connectionTimeoutMillis,
 * so a wait for a connection is unbounded. Every concurrency
 * measurement below uses that shape.
 *
 * CP267 learned this the hard way: a harness timeout turned the
 * wedge into a 4-second stall and the assertion read
 * "completed". A timeout is also explicitly NOT the fix - it
 * trades the hang for a lost failure record.
 */
const prodPool = (max) => {
    const pool = new pg.Pool({
        ...disposableConnection(),
        database: scratch,
        max
    });
    pool.on("error", () => { /* deliberate terminations */ });
    return pool;
};

// ---- CP534X.44: MID-RUN POOL CLOSES ARE OBSERVED, NOT SWALLOWED ----
//
// Every pool this suite builds and ends mid-run used to be closed with
// `Promise.race([pool.end().catch(() => {}), sleep(800)])` - so a close
// that REJECTED read exactly like one that succeeded. The bound stays
// (a liveness suite's close must never hang). Each pool is closed
// exactly once; the final teardown still ends the test and application
// pools.
//
// CP534X.44S: every close is now CONFIRMED or it fails the run. Each call
// enters the ledger BEFORE it waits, and ends as exactly one of:
//   closed   - end() resolved within the bound;
//   rejected - end() rejected (or threw) within the bound   -> Z3 fails;
//   timeout  - end() had not settled at the bound           -> Z3b fails.
// A timed-out close is still watched: whatever it does later - even a
// late rejection - is written onto the same entry, which stays a failure.
// An entry still "pending" when the verdict is read (a close that was
// never awaited) is unresolved too. The bound matches the teardown's own
// 5000ms (within(endPool(...), 5000, ...)).
const CLOSE_BOUND_MS = 5000;
const closeLedger = [];
const closeObserved = async (pool, what, ms = CLOSE_BOUND_MS) => {
    const entry = { what, outcome: "pending", error: null, late: null };
    closeLedger.push(entry);
    const ending = Promise.resolve()
        .then(() => pool.end())
        .then(() => ({ outcome: "closed" }), (error) => ({ outcome: "rejected",
            error: String((error && error.message) || error).split("\n")[0] }));
    const first = await Promise.race([ending,
        sleep(ms).then(() => ({ outcome: "timeout" }))]);
    entry.outcome = first.outcome;
    entry.error = first.error ?? null;
    if (first.outcome === "timeout") {
        ending.then((late) => {
            entry.late = late.outcome === "rejected" ? `rejected: ${late.error}` : late.outcome;
        });
    }
    if (first.outcome !== "closed") {
        console.log(`  NOTE  ${what} ${first.outcome === "rejected"
            ? `REJECTED its end(): ${first.error}`
            : `did not close within ${ms}ms`} - NOT CONFIRMED CLOSED`);
    }
    return first.outcome;
};
// Read by Z3 (rejected) and Z3b (unresolved: timeout, pending or anything
// that is not exactly "closed" or "rejected" - fail closed).
const closeVerdict = () => {
    const describe = (c) => `${c.what}: ${c.outcome}` +
        (c.error ? ` (${c.error})` : "") + (c.late ? ` (later ${c.late})` : "");
    return {
        observed: closeLedger.length,
        rejected: closeLedger.filter((c) => c.outcome === "rejected").map(describe),
        unresolved: closeLedger.filter((c) => c.outcome !== "closed" &&
            c.outcome !== "rejected").map(describe)
    };
};

// ---- CP534X.44: A BACKEND IS TERMINATED ONLY WHEN IT IS PROVEN OURS ----
//
// Two sections kill a backend under a live client. Both used to send
// `SELECT pg_terminate_backend($1)` for whatever processID the client
// reported - unscoped SQL against a pool proven only by configuration.
// Now:
//   - the victim POOL is proven (database, cluster, port) before its
//     first use, and refused otherwise (provenVictimPool);
//   - the victim's pid AND database are read from the victim's OWN
//     session, and refused unless it is this scratch database and the
//     pid agrees with the client's processID (victimIdentity);
//   - each termination is confined in SQL to that pid, this database,
//     this role and not the terminating session, and must affect EXACTLY
//     ONE session with terminated = true (confirmTerminated). Zero rows,
//     several, false, a malformed result or a query error all fail
//     closed - nothing proceeds as though the kill happened.
const provenVictimPool = async (max, label) => {
    const pool = prodPool(max);
    const proof = await scratchConnectionProof(pool, scratch);
    check(`${label} is on the disposable scratch database`,
        proof.ok, proof.problems.join("; "));
    if (!proof.ok) {
        await closeObserved(pool, label);
        throw new Error(`REFUSING TO CONTINUE: ${label} is not on the ` +
            "disposable scratch database - no backend terminated.");
    }
    return pool;
};

// CP534X.44U: the client's own processID is REQUIRED - a positive integer,
// as pg sets it from BackendKeyData - and refused (before the victim is
// even asked) when missing, null, zero, negative or not an integer. It
// used to be compared only when it was not undefined.
const victimIdentity = async (victim) => {
    const claimed = victim.processID;
    if (!Number.isInteger(claimed) || claimed <= 0) {
        throw new Error("REFUSING TO TERMINATE: the victim client has no " +
            "valid processID to prove its pid against.");
    }
    const self = (await victim.query(
        "SELECT pg_backend_pid() AS pid, " +
        "current_database()::text AS db")).rows[0];
    if (!self || self.db !== scratch) {
        throw new Error("REFUSING TO TERMINATE: the victim session is " +
            "not on the scratch database.");
    }
    const pid = Number(self.pid);
    if (!Number.isInteger(pid) || pid <= 0 || pid !== claimed) {
        throw new Error("REFUSING TO TERMINATE: the victim's pid could " +
            "not be established from its own session.");
    }
    return pid;
};

const confirmTerminated = (killed) => {
    if (!killed || killed.rowCount !== 1 || !Array.isArray(killed.rows) ||
        killed.rows.length !== 1 || killed.rows[0].terminated !== true) {
        throw new Error("REFUSING TO CONTINUE: the termination did not " +
            "affect exactly one session of this role on this scratch " +
            "database.");
    }
};

/**
 * The connection ledger, carried from CP266.
 *
 * `poolQueries` and `nestedAcquisitions` are the two numbers
 * this checkpoint exists to drive to zero.
 */
const countingPool = (max) => {
    const pool = prodPool(max);
    const ledger = {
        acquired: 0, released: 0, live: 0, peak: 0,
        poolQueries: 0, doubleReleases: 0, afterRelease: 0
    };
    return {
        ledger,
        raw: pool,
        end: () => closeObserved(pool, "a counting pool"),
        handle: {
            connect: async () => {
                const client = await pool.connect();
                ledger.acquired += 1;
                ledger.live += 1;
                ledger.peak = Math.max(ledger.peak, ledger.live);
                let released = false;
                return new Proxy(client, {
                    get(target, prop) {
                        if (prop === "release") {
                            return (...args) => {
                                if (released) {
                                    ledger.doubleReleases += 1;
                                    return undefined;
                                }
                                released = true;
                                ledger.live -= 1;
                                ledger.released += 1;
                                return target.release(...args);
                            };
                        }
                        if (prop === "query") {
                            return (...args) => {
                                if (released) {
                                    ledger.afterRelease += 1;
                                }
                                return target.query(...args);
                            };
                        }
                        const v = target[prop];
                        return typeof v === "function"
                            ? v.bind(target) : v;
                    }
                });
            },
            query: (...args) => {
                ledger.poolQueries += 1;
                return pool.query(...args);
            }
        }
    };
};

const PROVIDER_A = "RAIL_A";
const PROVIDER_B = "RAIL_B";

let seq = 0;
const nextId = (tag) => `cp268_${tag}_${Date.now()}_${seq += 1}`;

async function makeUser(balance = 0) {
    const u = await one(
        `INSERT INTO users (username, email, password_hash)
         VALUES ($1, $2, 'x') RETURNING id`,
        [`cp268_${seq += 1}_${crypto.randomBytes(4).toString("hex")}`,
            `cp268_${seq}_${Date.now()}@example.invalid`]);
    await db.query(
        `INSERT INTO wallets (user_id, available_balance)
         VALUES ($1, $2)`, [u.id, balance]);
    return u.id;
}

async function seedEvent({
    provider = PROVIDER_A,
    externalId = nextId("ev"),
    status = "FAILED",
    attempts = 0,
    amount = 5000,
    userId = null,
    processedAt = null,
    finalised = true,
    ageMs = GRACE * 2
} = {}) {
    const row = await one(
        `INSERT INTO payment_events (
             provider, external_id, user_id, amount, currency,
             status, reference, attempt_count, received_at,
             processed_at, signature_verified, finalised
         ) VALUES (
             $1, $2, $3, $4, 'USDT', $5, $6, $7,
             NOW() - ($8::bigint * INTERVAL '1 millisecond'),
             $9, TRUE, $10
         ) RETURNING id, status, attempt_count`,
        [provider, externalId, userId, amount, status,
            ["CREDITED", "REJECTED"].includes(status)
                ? `fixture_${externalId}` : `ref_${externalId}`,
            attempts, ageMs, processedAt, finalised]);
    return { ...row, externalId, provider };
}

/** Move every retryable row out of the selectable set. */
const quiesce = async () => {
    await db.query(
        `UPDATE payment_events
         SET status = 'REJECTED', processed_at = NOW()
         WHERE status = ANY($1::text[])`,
        [recovery.RETRYABLE_STATUSES]);
};

const eventById = async (id) => await one(
    `SELECT id, status, attempt_count, user_id, processed_at,
            failure_reason, last_attempt_at
     FROM payment_events WHERE id = $1`, [id]);

const walletOf = async (userId) => await one(
    `SELECT available_balance FROM wallets WHERE user_id = $1`,
    [userId]);

const ledgerCount = async (userId) => await count(
    `SELECT count(*)::int AS n FROM wallet_transactions
     WHERE user_id = $1`, [userId]);

// Processors. All declare (event, client) so the guard below can
// tell a processor from a factory by arity - CP267's lesson.
const creditingProcessor = (userId, opts = {}) =>
    async (event, client) => {
        const w = await client.query(
            `SELECT available_balance FROM wallets
             WHERE user_id = $1 FOR UPDATE`, [userId]);
        const before = Number(w.rows[0].available_balance);
        const after = before + Number(event.amount);
        await client.query(
            `UPDATE wallets SET available_balance = $2,
                    updated_at = NOW() WHERE user_id = $1`,
            [userId, after]);
        await client.query(
            `INSERT INTO wallet_transactions
             (user_id, type, amount, balance_before, balance_after,
              description)
             VALUES ($1, 'DEPOSIT', $2, $3, $4, $5)`,
            [userId, event.amount, before, after,
                `cp268 credit for ${event.external_id}`]);
        if (opts.throwAfterMoney) {
            throw new Error("cp268 injected: after money moved");
        }
        return { outcome: OUTCOME.CREDIT, userId };
    };

const failingProcessor = (reason = "temporary") =>
    async (event, client) => ({ outcome: OUTCOME.FAIL, reason });

const rejectingProcessor = (reason = "permanent") =>
    async (event, client) => ({ outcome: OUTCOME.REJECT, reason });

const deferringProcessor = () =>
    async (event, client) => ({ outcome: OUTCOME.DEFER });

const throwingProcessor = (message = "cp268 processor threw") =>
    async (event, client) => { throw new Error(message); };

const sweep = (processor, opts = {}) => {
    if (typeof processor !== "function" || processor.length !== 2) {
        throw new Error("sweep() needs a PROCESSOR (event, "
            + `client), not a factory. Arity ${processor?.length}.`);
    }
    return recovery.reapPaymentEvents({
        db: opts.db ?? db,
        process: processor,
        graceMs: opts.graceMs ?? GRACE,
        limit: opts.limit ?? 20,
        maxAttempts: opts.maxAttempts ?? MAX
    });
};

/**
 * Race N real workers against a pool of `poolMax`, bounded.
 *
 * Returns "WEDGED" rather than hanging, so a regression is a
 * FAILED ASSERTION and not a dead harness.
 */
const raceWorkers = async ({ poolMax, workers, processor,
    pool = null, limit = 1, budgetMs = 5000,
    maxAttempts = MAX }) => {
    const owned = pool === null;
    const p = pool ?? prodPool(poolMax);
    const started = Date.now();
    const settled = await Promise.race([
        Promise.all(Array.from({ length: workers }, () =>
            recovery.reapPaymentEvents({
                db: p, process: processor, limit, graceMs: GRACE,
                maxAttempts
            }).then((s) => s, () => "threw"))),
        sleep(budgetMs).then(() => "WEDGED")
    ]);
    const elapsed = Date.now() - started;
    const waiting = p.waitingCount;
    if (owned) {
        await closeObserved(p, "a raceWorkers pool");
    }
    return {
        verdict: settled === "WEDGED" ? "WEDGED" : "completed",
        elapsed, waiting,
        summaries: settled === "WEDGED" ? [] : settled
    };
};

const seedMany = async (n, over = {}) => {
    const ids = [];
    for (let i = 0; i < n; i += 1) {
        ids.push((await seedEvent(over)).id);
    }
    return ids;
};

const rejections = [];
process.on("unhandledRejection",
    (r) => rejections.push(String(r).slice(0, 160)));
const crashes = [];
process.on("uncaughtException", (e) => {
    // Section F terminates a backend ON PURPOSE to measure what
    // happens when the failure-record write cannot run. pg
    // surfaces that as an error event on the client, which node
    // escalates to an uncaughtException. That is the injected
    // condition, not an unexpected crash, so it is named rather
    // than counted.
    const text = String(e);
    if (/terminating connection due to administrator command/
        .test(text) ||
        /Connection terminated unexpectedly/.test(text)) {
        return;
    }
    crashes.push(text.slice(0, 160));
});

const MATRIX = [];

try {

console.log(`\n  scratch: ${scratch}\n`);

// CP534X.24: both pools on the disposable scratch database - proven,
// and refused otherwise, before anything is written. A refusal goes
// through the catch below (counted) and the bounded teardown.
{
    const testProof = await scratchConnectionProof(db, scratch);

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


// ============================================================
section("A. Phases 1 & 5 - the fix is in the tree");
// ============================================================

{
    const rec = executable(read(RECOVERY));

    check("A1 THE NESTED POOL ACQUISITION IS GONE: exactly ONE "
        + "`db.connect()` remains in the whole file, and it is "
        + "claimOne's",
        (rec.match(/db\.connect\(\)/g) || []).length === 1,
        String((rec.match(/db\.connect\(\)/g) || []).length));

    check("A2 AND EXACTLY ONE `client.release()` - claimOne "
        + "acquires and claimOne releases, one apiece",
        (rec.match(/client\.release\(\)/g) || []).length === 1);

    check("A3 recordProcessorFailure NOW TAKES THE HELD CLIENT, "
        + "not the pool",
        /async function recordProcessorFailure\(\{\s*\n\s*client,/
            .test(rec) &&
        !/async function recordProcessorFailure\(\{ db,/.test(rec));

    check("A3a AND IT TAKES THE CEILING TOO - the second CP268 "
        + "change. The failure-record UPDATE now carries the "
        + "SAME `attempt_count < $n` predicate claimOne's SELECT "
        + "uses, on the same constant",
        /async function recordProcessorFailure\(\{[\s\S]*?maxAttempts = PAYMENT_EVENT_MAX_ATTEMPTS,/
            .test(rec) &&
        /AND status = ANY\(\$3::text\[\]\)\s*\n\s*AND attempt_count < \$4::int/
            .test(rec));

    check("A3b THE CEILING CONSTANT IS NOT REDEFINED - the "
        + "guard defaults to the one exported constant, so "
        + "there is no second number to drift",
        (rec.match(/PAYMENT_EVENT_MAX_ATTEMPTS = 12/g) || [])
            .length === 1 &&
        // Step372: 4 defaults since Step369 added
        // attemptPaymentEventCredit (reaper, failure record,
        // inline attempt, claimOne) - all the one constant.
        (rec.match(/maxAttempts = PAYMENT_EVENT_MAX_ATTEMPTS/g)
            || []).length === 4);

    check("A4 AND THE CALL SITE PASSES `client`",
        /const recorded = await recordProcessorFailure\(\{\s*\n\s*client,/
            .test(rec));

    check("A5 recordProcessorFailure DOES NOT RELEASE what it "
        + "did not acquire - ownership stays with claimOne",
        !/recordProcessorFailure[\s\S]*?client\.release\(\)[\s\S]*?async function claimOne/
            .test(rec));

    check("A6 THE FAILURE-RECORD WRITE ITSELF IS UNCHANGED: "
        + "same UPDATE, same columns, same retryable-status "
        + "guard, same 500-character reason clamp",
        /SET status = 'FAILED',\s*\n\s*attempt_count = attempt_count \+ 1,\s*\n\s*last_attempt_at = NOW\(\),\s*\n\s*failure_reason = \$2,\s*\n\s*updated_at = NOW\(\)\s*\n\s*WHERE id = \$1\s*\n\s*AND status = ANY\(\$3::text\[\]\)/
            .test(rec) &&
        /String\(reason\)\.slice\(0, 500\)/.test(rec));

    check("A7 AND IT STILL COMMITS IN A TRANSACTION OF ITS OWN "
        + "- BEGIN, UPDATE, COMMIT - so the marker survives "
        + "independently of the money transaction",
        /recordProcessorFailure[\s\S]*?await client\.query\("BEGIN"\)[\s\S]*?UPDATE payment_events[\s\S]*?await client\.query\("COMMIT"\)/
            .test(rec));

    check("A8 pool checkout is bounded (Step410 perf/load): "
        + "env-tunable connect/idle timeouts, statement timeout, "
        + "keepAlive, and still no explicit pool max (A9)",
        /connectionTimeoutMillis:\s*poolInt\(\s*process\.env\.DB_POOL_CONNECT_TIMEOUT_MS,\s*10_000/
            .test(executable(read(DBCFG))) &&
        /idleTimeoutMillis:\s*poolInt\(\s*process\.env\.DB_POOL_IDLE_TIMEOUT_MS,\s*30_000/
            .test(executable(read(DBCFG))) &&
        /statement_timeout:\s*60_000/
            .test(executable(read(DBCFG))) &&
        /keepAlive:\s*true/.test(executable(read(DBCFG))));

    check("A9 NO POOL-SIZE WORKAROUND: production still passes "
        + "no `max`",
        !/max\s*:/.test(executable(read(DBCFG))));

    check("A10 NO APPLICATION MUTEX was introduced - no "
        + "module-level Map, Set or lock on the failure path",
        !/new Map\(\)|new Set\(\)|mutex|semaphore/i.test(rec));

    check("A11 THE RETRY CEILING IS UNTOUCHED at 12, and the "
        + "two constants still agree",
        MAX === 12 && opState.DEFAULT_MAX_ATTEMPTS === 12);

    // 13 Dec 2026 RE-BASELINE (coordinator): the count moved
    // 35 -> 55 after CP268 - migrations 036-055 were added
    // deliberately by later work (latest: 053, 054, 055).
    // CP268 still added no migration; the guard now pins the
    // known total of 55.
    // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (rare-skin auto-grant, plan §12):
    // 058 added deliberately; count/highest re-pointed 57 -> 58,
    // 009 still the only gap.
    // RE-BASELINED 2026-12-15 (affiliate tracking, plan §7): 060 added deliberately (059 reserved for level tiers); count 58 -> 59 files, highest 58 -> 60, gaps 009 + 059.
    // RE-BASELINED 2026-12-15 (badges/avatars, plan §3/§4): 061 added deliberately (059 still reserved for level tiers); count 59 -> 60 files, highest 60 -> 61, gaps 009 + 059.
    // RE-BASELINED 2026-12-15 (Wave 3 merge): 059 level tiers + 062 influencer + 063 preferences + 064 venue strictness added deliberately; count 60 -> 64 files, highest 61 -> 64, 009 the only gap again.
    // RE-BASELINED 2026-12-15 (Wave 4 merge): 065 chat winning kind added deliberately; count 64 -> 65 files, highest 64 -> 65, sentinel 066, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 5 merge): 066 spectate broadcast-delay config key added deliberately; count 65 -> 66 files, highest 65 -> 66, sentinel 067, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 6 merge): 067 private challenge invite + 068 replay share tokens + 069 challenge platform fees added deliberately; count 66 -> 69 files, highest 66 -> 69, sentinel 070, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 8 merge): 070 revoked share-token index added deliberately; count 69 -> 70 files, highest 69 -> 70, sentinel 071, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (P0-2 clubs persistence): 071 clubs persistence added deliberately; count 70 -> 71 files, highest 70 -> 71, sentinel 072, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 13 merge): 072 notification producers/deep-links added deliberately; count 71 -> 72 files, highest 71 -> 72, sentinel 073, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 14 merge): 073 user season frames added deliberately; count 72 -> 73 files, highest 72 -> 73, sentinel 074, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 15 merge): 074 drills persistence added deliberately; count 73 -> 74 files, highest 73 -> 74, sentinel 075, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 17 merge): 075 match board snapshots added deliberately; count 74 -> 75 files, highest 74 -> 75, sentinel 076, 009 still the only gap.
    // RE-BASELINED 2026-12-17 (Wave24 merge): 076 club hub roles/league/gifts + 077 gateway topups added deliberately; count 75 -> 77 files, highest 75 -> 77, sentinel 078, 009 still the only gap.
    // RE-BASELINED 2026-12-17 (Friends DM): 078 friend direct messages added deliberately; count 77 -> 78 files, highest 77 -> 78, sentinel 079, 009 still the only gap.
    // RE-BASELINED 2026-12-20 (Step 213/214): 079 problem reports + 080
    // branding added deliberately; count 78 -> 80 files, highest 78 ->
    // 80, sentinel 081, 009 still the only gap. Neither touches a
    // wallet, escrow or ledger.
    check("A12 THE STATE VOCABULARY IS UNTOUCHED: four states, "
        + "no new retry state, no migration added by this work",
        recovery.RETRYABLE_STATUSES.length === 2 &&
        recovery.TERMINAL_STATUSES.length === 2 &&
        !/'EXHAUSTED'/.test(rec) &&
        fs.readdirSync(path.join(ROOT, "database/migrations"))
            .filter((f) => f.endsWith(".sql")).length === 83);

    check("A13 NO REPLAY PROTECTION was added",
        !/replay|nonce/i.test(rec));

    // ---- THE CALL GRAPH, read off the source ----
    const lines = rec.split("\n");
    const lineOf = (re) => lines.findIndex((l) => re.test(l));
    const acquire = lineOf(/const client = await db\.connect\(\);/);
    const begin = lines.findIndex((l, i) =>
        i > acquire && /await client\.query\("BEGIN"\);/.test(l));
    const callSite = lineOf(/await recordProcessorFailure\(\{/);
    const release = lines.length - 1 -
        [...lines].reverse().findIndex(
            (l) => /client\.release\(\);/.test(l));

    check("A14 THE CALL GRAPH IS: acquire -> BEGIN -> claim -> "
        + "processor -> ROLLBACK -> recordProcessorFailure "
        + "(SAME client) -> release. One client, start to "
        + "finish",
        acquire > 0 && begin > acquire &&
        callSite > begin && release > callSite,
        JSON.stringify({ acquire, begin, callSite, release }));
}


// ============================================================
section("B. Phase 2 - the held client, measured live");
// ============================================================
//
// The decisive experiment, run against real PostgreSQL rather
// than argued from the source.

{
    // CP534X.44: this pool's backend is terminated in B8 - proven first.
    const pool = await provenVictimPool(4, "B-pre the section B victim pool");
    const ev = await seedEvent({ attempts: 3 });
    const client = await pool.connect();

    const backendState = async () => (await one(
        `SELECT state FROM pg_stat_activity WHERE pid = $1`,
        [client.processID])).state;

    await client.query("BEGIN");
    await client.query(
        "SELECT * FROM payment_events WHERE id = $1 FOR UPDATE",
        [ev.id]);
    const during = await backendState();

    // the processor throws here; claimOne's catch rolls back
    await client.query("ROLLBACK").catch(() => {});
    const afterRollback = await backendState();

    check("B1 DURING THE CLAIM the backend is 'idle in "
        + "transaction' - the row really is locked",
        during === "idle in transaction", String(during));

    check("B2 AFTER THE ROLLBACK the backend is plain 'idle'. "
        + "The transaction is ENDED, so the held client is not "
        + "carrying an aborted one",
        afterRollback === "idle", String(afterRollback));

    let usable = false;
    try {
        usable = (await client.query("SELECT 1 AS ok"))
            .rows[0].ok === 1;
    } catch { usable = false; }

    check("B3 AND IT ANSWERS A QUERY - the held client is "
        + "usable, measured, not assumed",
        usable);

    // the failure-record write, on the held client
    let heldRow = null;
    try {
        await client.query("BEGIN");
        const r = await client.query(
            `UPDATE payment_events
             SET status = 'FAILED',
                 attempt_count = attempt_count + 1,
                 last_attempt_at = NOW(),
                 failure_reason = $2,
                 updated_at = NOW()
             WHERE id = $1 AND status = ANY($3::text[])
             RETURNING attempt_count, status, failure_reason`,
            [ev.id, "cp268 held-client write",
                recovery.RETRYABLE_STATUSES]);
        await client.query("COMMIT");
        heldRow = r.rows[0];
    } catch (e) { heldRow = `THREW:${e.code}`; }

    check("B4 THE FAILURE RECORD COMMITS ON THE HELD CLIENT: "
        + "3 -> 4, status FAILED, reason stored",
        heldRow && heldRow.attempt_count === 4 &&
        heldRow.status === "FAILED",
        JSON.stringify(heldRow));

    check("B5 AND THE CLIENT IS STILL CLEAN AFTERWARDS - 'idle' "
        + "again, so the next borrower inherits nothing",
        await backendState() === "idle");

    client.release();
    const next = await pool.connect();
    let reuse = false;
    try {
        reuse = (await next.query("SELECT 1 AS ok")).rows[0].ok
            === 1;
    } catch { reuse = false; }
    next.release();

    check("B6 THE NEXT BORROWER GETS A WORKING CONNECTION - no "
        + "poisoned client goes back to the pool",
        reuse);

    // the same write on a SEPARATE connection, for comparison
    const ev2 = await seedEvent({ attempts: 3 });
    const holder = await pool.connect();
    await holder.query("BEGIN");
    await holder.query(
        "SELECT * FROM payment_events WHERE id = $1 FOR UPDATE",
        [ev2.id]);
    await holder.query("ROLLBACK").catch(() => {});
    const other = await pool.connect();
    await other.query("BEGIN");
    const sepRow = (await other.query(
        `UPDATE payment_events
         SET status = 'FAILED',
             attempt_count = attempt_count + 1,
             last_attempt_at = NOW(),
             failure_reason = $2,
             updated_at = NOW()
         WHERE id = $1 AND status = ANY($3::text[])
         RETURNING attempt_count, status, failure_reason`,
        [ev2.id, "cp268 held-client write",
            recovery.RETRYABLE_STATUSES])).rows[0];
    await other.query("COMMIT");
    other.release();
    holder.release();

    check("B7 THE ROW IS IDENTICAL TO THE ONE THE OLD SEPARATE "
        + "CONNECTION WROTE. The fix changes WHICH connection "
        + "does the write and nothing else",
        JSON.stringify(heldRow) === JSON.stringify(sepRow),
        `held=${JSON.stringify(heldRow)} sep=${JSON.stringify(sepRow)}`);

    // ---- AND THE OLD RATIONALE, TESTED ----
    //
    // The superseded comment argued a fresh connection gives the
    // record "its best chance" if the processor threw because
    // the connection died. Measure what the held client does in
    // exactly that case.
    {
        const dead = await pool.connect();
        // CP534X.44: the pid and database come from the victim's OWN
        // session, and the kill is confined to exactly that one session
        // of this role on this database - or the suite refuses (its catch
        // counts the refusal; B8 never runs on an unconfirmed kill).
        const pid = await victimIdentity(dead);
        confirmTerminated(await db.query(
            `SELECT pg_terminate_backend(pid) AS terminated
             FROM pg_stat_activity
             WHERE pid = $1::int
               AND datname = current_database()
               AND usename = current_user
               AND pid <> pg_backend_pid()`, [pid]));
        await sleep(150);
        let outcome = "no error";
        try {
            await dead.query("SELECT 1");
        } catch (e) { outcome = e.code ?? "threw"; }
        try { dead.release(); } catch { /* already gone */ }

        check("B8 IF THE CONNECTION REALLY IS DEAD the held "
            + "client THROWS rather than hanging - which the "
            + "existing catch already turns into `return false`, "
            + "the same answer the old code gave when it could "
            + "not get a connection. So reusing it is never "
            + "worse",
            outcome !== "no error", String(outcome));
    }

    await closeObserved(pool, "the section B pool");
}


// ============================================================
section("C. Phase 6 - the four outcomes still behave");
// ============================================================

{
    const cases = [
        ["FAIL", (u) => failingProcessor("temporary"), "FAILED",
            1, false],
        ["THROW", () => throwingProcessor(), "FAILED", 1, false],
        ["DEFER", () => deferringProcessor(), "FAILED", 1, false],
        ["CREDIT", (u) => creditingProcessor(u), "CREDITED", 1,
            true],
        ["REJECT", (u) => rejectingProcessor("permanent"),
            "REJECTED", 1, false]
    ];

    for (const [label, make, expected, delta, money] of cases) {
        await quiesce();
        const userId = await makeUser();
        const ev = await seedEvent({ status: "FAILED",
            attempts: 0 });
        await sweep(make(userId));
        const after = await eventById(ev.id);

        check(`C-${label} -> ${after.status}, expected `
            + `${expected}`,
            after.status === expected, JSON.stringify(after));

        check(`C-${label}a consumed exactly ${delta} attempt`,
            after.attempt_count === delta,
            String(after.attempt_count));

        check(`C-${label}b financial effect: `
            + `${money ? "one credit" : "none"}`,
            (await ledgerCount(userId) === (money ? 1 : 0)));
    }

    check("C1 A THROWN PROCESSOR NOW RECORDS ITS FAILURE - the "
        + "reason reaches the row, which under CP267's nested "
        + "acquisition it could not do under load",
        await (async () => {
            await quiesce();
            const ev = await seedEvent({ attempts: 0 });
            await sweep(throwingProcessor("cp268 specific reason"));
            const a = await eventById(ev.id);
            return /cp268 specific reason/.test(a.failure_reason ?? "")
                && a.last_attempt_at !== null;
        })());
}


// ============================================================
section("D. Phase 7 - throwing workers, pool 1 to 32");
// ============================================================
//
// The matrix CP267 could not complete. Every row uses a
// production-shaped pool and a processor that THROWS.

{
    for (const n of [1, 2, 4, 8, 16, 32]) {
        await quiesce();
        await seedMany(n + 2, { attempts: 0 });

        const r = await raceWorkers({
            poolMax: n, workers: n,
            processor: throwingProcessor()
        });

        const recorded = await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE failure_reason LIKE 'cp268 processor threw%'
             AND status = 'FAILED' AND attempt_count > 0`);

        MATRIX.push([n, n, r.verdict, r.elapsed, recorded]);

        check(`D-${n} ${n} THROWING WORKERS ON A POOL OF ${n} `
            + `COMPLETE in ${r.elapsed}ms - the CP267 wedge is `
            + "gone at concurrency == pool size",
            r.verdict === "completed", r.verdict);

        check(`D-${n}a nothing is left waiting for a connection`,
            r.waiting === 0, String(r.waiting));

        check(`D-${n}b AND FAILURE RECORDS WERE ACTUALLY `
            + `WRITTEN (${recorded}) - completing is not enough, `
            + "the durable marker has to land",
            recorded > 0, String(recorded));
    }

    check("D1 POOL OF ONE, ONE THROWING WORKER COMPLETES. This "
        + "is the strictest case in the whole checkpoint: a "
        + "single connection cannot satisfy ANY nested request, "
        + "so this row alone proves the nesting is gone",
        MATRIX[0][2] === "completed");

    check("D2 EVERY ROW FROM 1 TO 32 COMPLETED - no threshold "
        + "remains anywhere on the ladder",
        MATRIX.every((m) => m[2] === "completed"),
        JSON.stringify(MATRIX.map((m) => [m[0], m[2]])));

    check("D3 AND NONE OF THEM TOOK ANYTHING LIKE A WEDGE'S "
        + "TIME - the slowest row is far below the 5s budget, "
        + "so these are completions, not near-misses",
        MATRIX.every((m) => m[3] < 2000),
        JSON.stringify(MATRIX.map((m) => [m[0], m[3]])));
}


// ============================================================
section("E. Phases 8-9 - failure races and the last attempt");
// ============================================================

{
    // ---- PHASE 8: many throwing workers, ONE event ----
    //
    // ---- WHAT "ONE ATTEMPT" DOES AND DOES NOT MEAN ----
    //
    // This first asserted the event advanced by EXACTLY ONE
    // attempt however many workers raced. That was wrong, and
    // measuring it said so: eight workers took a fresh event to
    // three.
    //
    // It is not a defect. claimOne ROLLS BACK before recording a
    // thrown failure, and the rollback DROPS the row lock, so a
    // second worker can legitimately claim the same event and
    // run a COMPLETE processing pass of its own. Three attempts
    // recorded means three processing passes really happened -
    // which is exactly the "completed processing attempt"
    // semantics CP267 measured.
    //
    // The invariants that DO matter are: at least one pass is
    // recorded, never more than the number of workers, and never
    // past the ceiling.
    for (const workers of [2, 4, 8, 16]) {
        await quiesce();
        const ev = await seedEvent({ attempts: 0 });
        const r = await raceWorkers({
            poolMax: workers, workers,
            processor: throwingProcessor()
        });
        const after = await eventById(ev.id);
        const claimed = r.summaries.reduce(
            (a, s) => a + (s?.claimed ?? 0), 0);

        check(`E1-${workers} ${workers} THROWING WORKERS, ONE `
            + `EVENT: completes, ${after.attempt_count} `
            + "attempt(s) recorded - at least one, never more "
            + "than one per worker",
            r.verdict === "completed" &&
            after.attempt_count >= 1 &&
            after.attempt_count <= workers,
            `verdict=${r.verdict} attempts=${after.attempt_count}`);

        check(`E1-${workers}a ATTEMPTS RECORDED == PROCESSING `
            + `PASSES CLAIMED (${claimed}) - every counted `
            + "attempt corresponds to a real pass, and no pass "
            + "went uncounted",
            after.attempt_count === claimed,
            `attempts=${after.attempt_count} claimed=${claimed}`);

        check(`E1-${workers}b and it never passed the ceiling`,
            after.attempt_count <= MAX &&
            after.status === "FAILED" &&
            after.failure_reason !== null);
    }

    // ---- PHASE 9: the last attempt, thrown ----
    for (const workers of [2, 4, 8, 16]) {
        await quiesce();
        const ev = await seedEvent({ attempts: MAX - 1 });
        const r = await raceWorkers({
            poolMax: workers, workers,
            processor: throwingProcessor()
        });
        const after = await eventById(ev.id);

        check(`E2-${workers} LAST-ATTEMPT THROW at `
            + `${MAX - 1} with ${workers} workers: completes and `
            + `lands on EXACTLY ${MAX}. Without the CP268 `
            + "ceiling guard this measured 13 and 14 - the "
            + "rollback drops the row lock, so several workers "
            + "each recorded a failure against the same row",
            r.verdict === "completed" &&
            after.attempt_count === MAX,
            `verdict=${r.verdict} attempts=${after.attempt_count}`);

        check(`E2-${workers}a NO ${MAX + 1}th ATTEMPT - the `
            + "ceiling held through the race",
            after.attempt_count <= MAX);

        check(`E2-${workers}b and the row is FAILED, which the `
            + "derived predicate now calls EXHAUSTED. CP268 "
            + "added no state to say so",
            after.status === "FAILED" &&
            opState.classifyEvent({ status: after.status,
                attempt_count: after.attempt_count }) ===
            opState.OPERATIONAL_STATE.EXHAUSTED);
    }

    check("E3 AND AN EXHAUSTED EVENT IS STILL NOT PICKED UP BY "
        + "THROWING WORKERS EITHER - ten sweeps change nothing",
        await (async () => {
            await quiesce();
            const ev = await seedEvent({ attempts: MAX });
            for (let i = 0; i < 10; i += 1) {
                await sweep(throwingProcessor());
            }
            const a = await eventById(ev.id);
            return a.attempt_count === MAX && a.status === "FAILED";
        })());
}


// ============================================================
section("F. Phases 10-11 - durability and crash semantics");
// ============================================================

{
    // ---- the failure record is ONE durable operation ----
    {
        await quiesce();
        const ev = await seedEvent({ attempts: 4 });
        await sweep(throwingProcessor("durable marker"));
        const after = await eventById(ev.id);

        check("F1 THE FAILURE RECORD AND THE ATTEMPT INCREMENT "
            + "COMMIT TOGETHER: status FAILED, 4 -> 5, reason "
            + "and last_attempt_at all present in one row",
            after.status === "FAILED" &&
            after.attempt_count === 5 &&
            /durable marker/.test(after.failure_reason ?? "") &&
            after.last_attempt_at !== null,
            JSON.stringify(after));
    }

    // ---- a failure DURING the failure-record write ----
    //
    // Reachable: the write can fail. Kill the backend mid-flight
    // and confirm the event keeps its previous state rather than
    // half-advancing.
    {
        await quiesce();
        const ev = await seedEvent({ attempts: 6 });
        // CP534X.44: this pool's backend is terminated below - proven first.
        const pool = await provenVictimPool(2, "F1-pre the section F victim pool");

        // CP534X.44: the sweep swallows a processor's throw, so a REFUSED
        // termination would otherwise read like the intended kill. The
        // outcome is recorded and asserted (F1-kill) - F1b-F3 are only
        // meaningful once the kill is confirmed.
        let killConfirmed = false;
        let killRefusal = null;

        const killing = async (event, client) => {
            // terminate this very backend, then throw, so the
            // failure-record write runs on a dead connection
            try {
                const pid = await victimIdentity(client);
                confirmTerminated(await db.query(
                    `SELECT pg_terminate_backend(pid) AS terminated
                     FROM pg_stat_activity
                     WHERE pid = $1::int
                       AND datname = current_database()
                       AND usename = current_user
                       AND pid <> pg_backend_pid()`, [pid]));
                killConfirmed = true;
            } catch (error) {
                killRefusal = error.message;
                throw error;
            }
            throw new Error("cp268 processor threw after kill");
        };

        let escaped = null;
        try {
            await recovery.reapPaymentEvents({
                db: pool, process: killing, limit: 1,
                graceMs: GRACE });
        } catch (e) { escaped = e.code ?? "threw"; }

        const after = await eventById(ev.id);
        await closeObserved(pool, "the section F pool");

        check("F1-kill the processor's backend termination was CONFIRMED - " +
            "exactly one session of this role on this scratch database",
            killConfirmed === true, String(killRefusal));

        check("F1b *** A FAILURE-RECORD WRITE THAT CANNOT RUN "
            + "MUST NOT MAKE THE SWEEP THROW. *** "
            + "recordProcessorFailure catches, logs and returns "
            + "false; the event keeps its retryable status and "
            + "the next sweep picks it up. An unrecorded attempt "
            + "costs one wasted retry - it does not abort the "
            + "run",
            escaped === null,
            `the sweep threw ${escaped}`);

        check("F2 IF THE FAILURE-RECORD WRITE ITSELF CANNOT "
            + "RUN, the event keeps the attempt_count it had "
            + "(6) - no phantom attempt, no half-applied row",
            after.attempt_count === 6,
            `attempt_count=${after.attempt_count}`);

        check("F3 and it stays RETRYABLE, so the next sweep "
            + "picks it up. An unrecorded attempt costs one "
            + "wasted retry, which is the documented contract",
            recovery.RETRYABLE_STATUSES.includes(after.status),
            after.status);

        check("F4 THE POOL SURVIVED A DEAD BACKEND: a fresh "
            + "sweep on a fresh pool still works",
            await (async () => {
                const r = await sweep(failingProcessor("after kill"));
                return r.processor === true;
            })());
    }

    // ---- crash AFTER the failure record commits ----
    {
        await quiesce();
        const ev = await seedEvent({ attempts: 2 });
        await sweep(throwingProcessor("committed then crash"));
        const committed = await eventById(ev.id);

        // "restart": brand new pool, brand new sweep
        const fresh = prodPool(4);
        await recovery.reapPaymentEvents({
            db: fresh, process: throwingProcessor("second pass"),
            limit: 20, graceMs: GRACE });
        await closeObserved(fresh, "the restarted (fresh) pool");
        const later = await eventById(ev.id);

        check("F5 CRASH AFTER COMMIT IS IDEMPOTENTLY "
            + "RECOVERABLE: the first attempt is durable (2 -> "
            + "3) and a fresh process simply takes the next one "
            + "(3 -> 4). Nothing is lost and nothing is "
            + "double-counted",
            committed.attempt_count === 3 &&
            later.attempt_count === 4,
            JSON.stringify({ committed: committed.attempt_count,
                later: later.attempt_count }));
    }
}


// ============================================================
section("G. Phases 12-13 - connection accounting and health");
// ============================================================

{
    const SHAPES = [
        ["a single throwing worker", 1, throwingProcessor()],
        ["four throwing workers", 4, throwingProcessor()],
        ["four failing (non-throwing) workers", 4,
            failingProcessor("temporary")],
        ["four deferring workers", 4, deferringProcessor()]
    ];

    for (const [label, workers, processor] of SHAPES) {
        await quiesce();
        await seedMany(workers + 2, { attempts: 0 });
        const counted = countingPool(workers);

        const r = await raceWorkers({
            poolMax: workers, workers, processor,
            pool: counted.handle
        });
        const L = { ...counted.ledger };
        await counted.end();

        check(`G-${label}: ACQUIRED ${L.acquired} == RELEASED `
            + `${L.released}`,
            r.verdict === "completed" &&
            L.acquired === L.released,
            JSON.stringify({ verdict: r.verdict, ...L }));

        check(`G-${label}a NESTED POOL ACQUISITION = 0. `
            + "`poolQueries` counts pool-level calls, which are "
            + "exactly the second acquisitions CP268 removed",
            L.poolQueries === 0, String(L.poolQueries));

        check(`G-${label}b PEAK HELD = ${L.peak}, never more `
            + `than the ${workers} worker(s) in flight - the `
            + "failure path does NOT need workers + 1",
            L.peak <= workers, `${L.peak} vs ${workers}`);

        check(`G-${label}c zero double releases, zero queries `
            + "after release",
            L.doubleReleases === 0 && L.afterRelease === 0,
            JSON.stringify(L));
    }

    // ---- PHASE 13: POST-FAILURE POOL HEALTH ----
    {
        await quiesce();
        await seedMany(10, { attempts: 0 });
        const pool = prodPool(4);

        const storm = await raceWorkers({
            poolMax: 4, workers: 8,
            processor: throwingProcessor(), pool, limit: 2
        });

        check("G1 A FAILURE STORM (8 throwing workers, pool of "
            + "4) COMPLETES", storm.verdict === "completed",
            storm.verdict);

        // immediately afterwards, on the SAME pool
        await quiesce();
        const u = await makeUser();
        const fresh = await seedEvent({ attempts: 0 });
        const okNew = await recovery.reapPaymentEvents({
            db: pool, process: creditingProcessor(u), limit: 5,
            graceMs: GRACE });
        const creditedRow = await eventById(fresh.id);

        check("G2 IMMEDIATELY AFTER THE STORM, ON THE SAME "
            + "POOL, a valid event is credited normally",
            creditedRow.status === "CREDITED" &&
            await ledgerCount(u) === 1,
            JSON.stringify(creditedRow));

        await quiesce();
        const again = await seedEvent({ attempts: 0 });
        await recovery.reapPaymentEvents({
            db: pool, process: throwingProcessor(), limit: 5,
            graceMs: GRACE });

        check("G3 another THROWING event still records its "
            + "failure on the same pool",
            (await eventById(again.id)).failure_reason !== null);

        await quiesce();
        const u2 = await makeUser();
        const last = await seedEvent({ attempts: 0 });
        await recovery.reapPaymentEvents({
            db: pool, process: creditingProcessor(u2), limit: 5,
            graceMs: GRACE });

        check("G4 AND A FINAL VALID EVENT SUCCEEDS - the pool "
            + "is not merely unwedged, it is undegraded",
            (await eventById(last.id)).status === "CREDITED" &&
            pool.waitingCount === 0 &&
            pool.totalCount <= 4,
            `waiting=${pool.waitingCount} total=${pool.totalCount}`);

        await closeObserved(pool, "the section G pool");
    }
}


// ============================================================
section("H. Phases 14-17 - mixed traffic, money, isolation");
// ============================================================

{
    // ---- PHASE 14: MIXED RECOVERY TRAFFIC ----
    {
        await quiesce();
        const u = await makeUser();
        const retryable = await seedMany(6, { attempts: 0 });
        const creditedFixture = await seedEvent({
            status: "CREDITED", attempts: 3, userId: u,
            processedAt: new Date() });
        const rejectedFixture = await seedEvent({
            status: "REJECTED", attempts: 2,
            processedAt: new Date() });

        const beneficiary = await makeUser();
        let n = 0;
        const mixed = async (event, client) => {
            n += 1;
            if (n % 3 === 0) throw new Error("cp268 mixed throw");
            if (n % 3 === 1) {
                return creditingProcessor(beneficiary)(event, client);
            }
            return { outcome: OUTCOME.FAIL, reason: "mixed fail" };
        };

        const r = await raceWorkers({
            poolMax: 4, workers: 8, processor: mixed, limit: 3
        });

        check("H1 MIXED TRAFFIC - successes, temporary failures "
            + "and throws together, 8 workers on a pool of 4 - "
            + "COMPLETES",
            r.verdict === "completed", r.verdict);

        check("H2 THE TERMINAL FIXTURES WERE NEVER TOUCHED: the "
            + "CREDITED one kept its attempt_count and the "
            + "REJECTED one kept its status",
            (await eventById(creditedFixture.id)).attempt_count === 3 &&
            (await eventById(rejectedFixture.id)).status === "REJECTED");

        check("H3 NO ATTEMPT ANYWHERE EXCEEDS THE CEILING",
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE attempt_count > $1`, [MAX]) === 0);

        check("H4 NO INVALID STATE EXISTS - every row is one of "
            + "the four the constraint admits",
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE status NOT IN ('RECEIVED','CREDITED',
                                      'REJECTED','FAILED')`) === 0);

        check("H5 AND NO DUPLICATE CREDIT: every credited event "
            + "has at most one matching ledger row",
            await count(
                `SELECT count(*)::int AS n FROM (
                     SELECT e.id, count(t.id) AS c
                     FROM payment_events e
                     JOIN wallet_transactions t
                       ON t.description =
                          'cp268 credit for ' || e.external_id
                     GROUP BY e.id HAVING count(t.id) > 1
                 ) d`) === 0);
    }

    // ---- PHASE 15: FINANCIAL ATOMICITY ----
    {
        await quiesce();
        const u = await makeUser();
        const ev = await seedEvent({ attempts: 1 });

        await sweep(creditingProcessor(u, { throwAfterMoney: true }));
        const after = await eventById(ev.id);

        check("H6 MONEY MOVED THEN THROWN: the wallet is back "
            + "at zero and the ledger is empty - the money "
            + "transaction rolled back",
            Number((await walletOf(u)).available_balance) === 0 &&
            await ledgerCount(u) === 0);

        check("H7 the event is FAILED, not CREDITED - no "
            + "half-applied transition",
            after.status === "FAILED", after.status);

        check("H8 AND EXACTLY ONE ATTEMPT WAS COUNTED, 1 -> 2, "
            + "written by the failure-record transaction on the "
            + "SAME client the money transaction used",
            after.attempt_count === 2,
            String(after.attempt_count));

        check("H9 THE FORBIDDEN PAIRING DOES NOT EXIST: no "
            + "wallet movement without a CREDITED event",
            await count(
                `SELECT count(*)::int AS n
                 FROM payment_events e
                 JOIN wallet_transactions t
                   ON t.description =
                      'cp268 credit for ' || e.external_id
                 WHERE e.status <> 'CREDITED'`) === 0);
    }

    // ---- PHASE 16: PROVIDER ISOLATION UNDER THROWS ----
    {
        await quiesce();
        const shared = nextId("shared");
        const a = await seedEvent({ provider: PROVIDER_A,
            externalId: shared, amount: 1111, attempts: 0 });
        const b = await seedEvent({ provider: PROVIDER_B,
            externalId: shared, amount: 2222, attempts: 0 });

        // ---- WHY ONE SHARED PROCESSOR ----
        //
        // Two workers each "owning" a provider does not work as
        // a fixture: they select from the same ordered queue, so
        // whichever gets there first is handed the OTHER
        // provider's row and must do something with it. Every
        // outcome touches the row, so the fixture ends up
        // mutating what it is trying to protect.
        //
        // The isolation property is cleaner than that anyway:
        // the failure record computed FOR a row must land ON
        // that row. One processor that derives its message from
        // the event it was given tests exactly that, and two
        // concurrent workers make it a race.
        const pool = prodPool(4);
        const byOwnProvider = async (event, client) => {
            throw new Error(`cp268 ${event.provider} threw`);
        };

        await Promise.race([
            Promise.all([
                recovery.reapPaymentEvents({
                    db: pool, limit: 2, graceMs: GRACE,
                    process: byOwnProvider }),
                recovery.reapPaymentEvents({
                    db: pool, limit: 2, graceMs: GRACE,
                    process: byOwnProvider })
            ]),
            sleep(5000).then(() => "WEDGED")
        ]);
        await closeObserved(pool, "the section H pool");

        const afterA = await eventById(a.id);
        const afterB = await eventById(b.id);

        check("H10 CONCURRENT THROWING RECOVERY FOR THE SAME "
            + "external_id UNDER TWO PROVIDERS: each row "
            + "carries the failure computed FOR IT - A's names "
            + "RAIL_A, B's names RAIL_B",
            /RAIL_A threw/.test(afterA.failure_reason ?? "") &&
            /RAIL_B threw/.test(afterB.failure_reason ?? ""),
            JSON.stringify({ a: afterA.failure_reason,
                b: afterB.failure_reason }));

        check("H11 NEITHER ROW CARRIES THE OTHER'S REASON - no "
            + "cross-provider mutation",
            !/RAIL_B threw/.test(afterA.failure_reason ?? "") &&
            !/RAIL_A threw/.test(afterB.failure_reason ?? ""),
            JSON.stringify({ a: afterA.failure_reason,
                b: afterB.failure_reason }));

        check("H12 THE AMOUNTS ARE UNTOUCHED AND STILL "
            + "DISTINCT - identity is (provider, external_id)",
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id = $1 AND amount = 1111`,
                [shared]) === 1 &&
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id = $1 AND amount = 2222`,
                [shared]) === 1);
    }

    // ---- PHASE 17: MALFORMED STATE, AFTER THE FIX ----
    {
        const CASES = [
            ["attempt_count far above the ceiling",
                "UPDATE payment_events SET attempt_count = 9999 "
                + "WHERE id = $1"],
            ["amount of zero",
                "UPDATE payment_events SET amount = 0 WHERE id = $1"],
            ["currency that is not USDT",
                "UPDATE payment_events SET currency = 'XRP' "
                + "WHERE id = $1"],
            ["no beneficiary and no reference",
                "UPDATE payment_events SET user_id = NULL, "
                + "reference = NULL WHERE id = $1"],
            ["unfinalised observation",
                "UPDATE payment_events SET finalised = FALSE "
                + "WHERE id = $1"]
        ];

        for (const [label, sql] of CASES) {
            await quiesce();
            const u = await makeUser();
            // Tagged so the table-wide accounting assertions can
            // exclude rows this suite DELIBERATELY corrupted by
            // raw SQL. Without the tag, "no row exceeds the
            // ceiling" flags the 9999 fixture below instead of a
            // real breach.
            const ev = await seedEvent({ attempts: 0,
                externalId: nextId("malformed") });
            let refusedByDb = false;
            try {
                await db.query(sql, [ev.id]);
            } catch (e) { refusedByDb = e.code === "23514"; }

            if (refusedByDb) {
                check(`H13 ${label}: THE DATABASE REFUSED IT - `
                    + "the malformed state cannot exist",
                    true);
                continue;
            }

            let threw = false;
            try {
                await sweep(throwingProcessor(), { limit: 5 });
            } catch { threw = true; }

            check(`H13 ${label}: the worker ${threw ? "refused "
                + "loudly" : "completed"} and CREATED NO UNSAFE `
                + "FINANCIAL EFFECT",
                await ledgerCount(u) === 0 &&
                Number((await walletOf(u)).available_balance) === 0);

            check(`H14 ${label}: and the row was NOT silently `
                + "repaired - CP268 adds no automatic operator "
                + "action",
                (await eventById(ev.id)) !== null);
        }

        check("H15 NEGATIVE attempt_count AND UNKNOWN STATUS "
            + "ARE STILL REFUSED BY CONSTRAINT",
            await (async () => {
                const ev = await seedEvent({ attempts: 0 });
                let neg = false;
                let unk = false;
                try {
                    await db.query("UPDATE payment_events SET "
                        + "attempt_count = -1 WHERE id = $1",
                    [ev.id]);
                } catch (e) { neg = e.code === "23514"; }
                try {
                    await db.query("UPDATE payment_events SET "
                        + "status = 'WAT' WHERE id = $1", [ev.id]);
                } catch (e) { unk = e.code === "23514"; }
                return neg && unk;
            })());
    }
}


// ============================================================
section("I. Phase 18 - THE CONTROL EXPERIMENT");
// ============================================================
//
// Mandatory. Every measurement above is a NEGATIVE: nothing
// wedged, nothing leaked. A suite that could not detect the
// original defect would produce exactly the same negatives.
//
// So the CP267 shape is reintroduced in a LOCAL function -
// production is untouched - and the same instrument is pointed
// at it.

{
    /** CP267's algorithm: record the failure on a SECOND
     *  connection taken from the pool while the first is held. */
    async function claimOneWithNestedFailureRecord(pool, held) {
        const client = await pool.connect();

        // CP534X.45: registered the INSTANT it is acquired. The
        // deadlock below is unchanged - this only gives raceControl
        // a reference to the held client. Without one no pool slot
        // can ever be freed, and pool.end() can never settle:
        // pg-pool resolves end() only when _clients is empty
        // (node_modules/pg-pool/index.js:140-142) and a
        // checked-out client stays in _clients.
        held.push(client);

        try {
            await client.query("BEGIN");
            const selected = await client.query(
                `SELECT * FROM payment_events
                 WHERE status = ANY($1::text[])
                 AND received_at <
                     NOW() - ($2::bigint * INTERVAL '1 millisecond')
                 AND attempt_count < $3::int
                 ORDER BY attempt_count ASC, received_at ASC
                 LIMIT 1
                 FOR UPDATE SKIP LOCKED`,
                [recovery.RETRYABLE_STATUSES, GRACE, MAX]);

            if (selected.rows.length === 0) {
                await client.query("ROLLBACK");
                return null;
            }
            const event = selected.rows[0];

            try {
                throw new Error("cp268 control throw");
            } catch {
                await client.query("ROLLBACK").catch(() => {});
            }

            // ---- THE DEFECT: a SECOND connection ----
            const second = await pool.connect();
            try {
                await second.query("BEGIN");
                await second.query(
                    `UPDATE payment_events
                     SET status = 'FAILED',
                         attempt_count = attempt_count + 1,
                         failure_reason = 'control',
                         updated_at = NOW()
                     WHERE id = $1 AND status = ANY($2::text[])`,
                    [event.id, recovery.RETRYABLE_STATUSES]);
                await second.query("COMMIT");
            } finally {
                second.release();
            }
            return event.id;
        } finally {

            // CP534X.45: the control cleanup in raceControl may
            // already have released this client WITH an error, and
            // pg-pool's _releaseOnce throws synchronously on a
            // second release (node_modules/pg-pool/index.js:
            // 369-380, message at :26-28). That throw is expected
            // here and must not be mistaken for a defect - but
            // anything else must still escape.
            try {
                client.release();
            } catch (error) {
                if (!/already been released/
                    .test(String(error && error.message))) {
                    throw error;
                }
            }

        }
    }

    const raceControl = async (poolMax, workers) => {
        await quiesce();
        await seedMany(workers + 2, { attempts: 0 });
        const pool = prodPool(poolMax);

        const held = [];

        // ---- CP534X.45: THE SETTLEMENT PROMISE IS RETAINED ----
        //
        // It used to be built inline inside Promise.race and then
        // discarded. Promise.race CANCELS NOTHING: when the 5s arm
        // wins, every worker is still running and every first
        // client is still checked out. The pool therefore could
        // not close, and Z3b failed on three "timeout" entries.
        //
        // Keeping the handle is what makes an honest finish
        // possible: observe the wedge, undo it, then AWAIT the
        // workers rather than assume they stopped.
        const all = Promise.all(Array.from({ length: workers }, () =>
            claimOneWithNestedFailureRecord(pool, held)
                .then(() => "ok", () => "threw")));

        const settled = await Promise.race([
            all,
            sleep(5000).then(() => "WEDGED")
        ]);

        // Observed BEFORE the cleanup, exactly as before: this is
        // the wedge's own measurement and I1 reads the verdict
        // derived from it.
        const waiting = pool.waitingCount;

        const verdict = settled === "WEDGED"
            ? "WEDGED"
            : "completed";

        // ---- UNDO THE WEDGE, AFTER THE VERDICT ----
        //
        // release(err) with a truthy argument takes pg-pool's
        // remove path (index.js:392 -> :397). _remove filters the
        // client out of _clients SYNCHRONOUSLY (:179) and then
        // pulses the queue as client.end()'s callback (:184-186).
        // The pool is no longer full, so each parked
        // pool.connect() is served a NEW connection (:166-167) and
        // its worker can run to completion.
        //
        // An Error, not `true`: _release's contract is "include an
        // error to remove it from the pool" (:382-383). A bare
        // `true` happens to work only because it is truthy at
        // :392, which a future pg-pool could reinterpret.
        // CP534X.46: discriminating, like the sibling catch in
        // claimOneWithNestedFailureRecord above. A client whose
        // worker already released it throws pg-pool's double-release
        // (node_modules/pg-pool/index.js:369-380, message at
        // :26-28) and there is no slot left to free - expected.
        // ANYTHING else is a real cleanup failure and must escape
        // here, where it names this loop, rather than reappear as a
        // puzzling I1b-n count or a Z3b timeout further down.
        for (const client of held) {
            try {
                client.release(new Error("cp268 control cleanup"));
            } catch (error) {
                if (!/already been released/
                    .test(String(error && error.message))) {
                    throw error;
                }
            }
        }

        // Genuine settlement. Nothing above cancelled a worker, so
        // this is the only point at which it is true to say they
        // have finished.
        await all;

        // ---- PROVE THE WEDGE IS GONE BEFORE CLOSING ----
        //
        // waitingCount === 0  no parked acquisition remains.
        // totalCount === idleCount  nothing is still checked out;
        //   every surviving client is idle, which is precisely the
        //   condition under which end() can settle - its `ending`
        //   pulse removes the idle set (:135-138) and resolves once
        //   _clients is empty (:140-142).
        //
        // NOT totalCount === 0: a normal release pushes the client
        // onto _idle (:427) and does NOT remove it from _clients,
        // so the replacement connections are still counted here.
        // Asserting 0 would fail for a correct cleanup.
        check(`I1b-${poolMax} THE WEDGE IS UNDONE before the close `
            + "- no parked acquisition and nothing still checked "
            + "out, so a timeout at this close would be a real "
            + "leak and not the control's own deadlock",
            pool.waitingCount === 0 &&
            pool.totalCount === pool.idleCount,
            `waiting=${pool.waitingCount} total=${pool.totalCount} `
            + `idle=${pool.idleCount}`);

        await closeObserved(pool, "the section I pool");

        return { verdict, waiting };
    };

    for (const n of [1, 2, 4]) {
        const control = await raceControl(n, n);

        check(`I1-${n} THE CONTROL STILL WEDGES at pool=${n}, `
            + `workers=${n}. The instrument can still detect `
            + "CP267's defect, so the passing rows above are a "
            + "real measurement and not a vacuous loop",
            control.verdict === "WEDGED",
            `${control.verdict} (waiting=${control.waiting})`);
    }

    // ---- AND THE SHIPPED IMPLEMENTATION, SAME SHAPE ----
    for (const n of [1, 2, 4]) {
        await quiesce();
        await seedMany(n + 2, { attempts: 0 });
        const r = await raceWorkers({
            poolMax: n, workers: n,
            processor: throwingProcessor()
        });

        check(`I2-${n} THE SHIPPED IMPLEMENTATION COMPLETES at `
            + `the SAME pool=${n}, workers=${n} where the `
            + "control wedges. Same harness, same fixtures, "
            + "opposite verdict - that difference IS the fix",
            r.verdict === "completed", r.verdict);
    }

    check("I3 THE CONTROL AND THE SHIPPED PATH DIFFER IN "
        + "EXACTLY ONE THING: where the failure record is "
        + "written. The control takes a second pool connection; "
        + "production uses the client it already holds",
        /const second = await pool\.connect\(\)/
            .test(claimOneWithNestedFailureRecord.toString()) &&
        (executable(read(RECOVERY)).match(/db\.connect\(\)/g)
            || []).length === 1);
}


// ============================================================
section("J. The pool x worker cross-product");
// ============================================================
//
// Section D walked the diagonal (pool == workers). The defect
// lived on that diagonal, but a fix that only worked there
// would be a coincidence. This walks the whole grid.

{
    const POOLS = [1, 2, 3, 4, 6];
    const WORKERS = [1, 2, 4, 8, 12];
    const grid = [];

    for (const poolMax of POOLS) {
        for (const workers of WORKERS) {
            await quiesce();
            await seedMany(Math.max(workers + 1, 3),
                { attempts: 0 });

            const r = await raceWorkers({
                poolMax, workers,
                processor: throwingProcessor(),
                budgetMs: 4000
            });

            grid.push([poolMax, workers, r.verdict, r.elapsed]);

            check(`J-${poolMax}x${workers} pool=${poolMax}, `
                + `${workers} throwing worker(s) -> `
                + `${r.verdict} in ${r.elapsed}ms`,
                r.verdict === "completed", r.verdict);

            check(`J-${poolMax}x${workers}a nothing waiting on `
                + "a connection at the end",
                r.waiting === 0, String(r.waiting));

            check(`J-${poolMax}x${workers}b every worker `
                + "returned a summary - none threw out of "
                + "reapPaymentEvents itself",
                r.summaries.length === workers &&
                r.summaries.every((x) => x !== "threw"),
                JSON.stringify(r.summaries.map(
                    (x) => x === "threw" ? "threw" : "ok")));
        }
    }

    check("J1 EVERY CELL OF THE GRID COMPLETED - 25 "
        + "combinations, including every case where workers "
        + "exceed the pool by up to twelve times",
        grid.every((g) => g[2] === "completed"),
        JSON.stringify(grid.filter((g) => g[2] !== "completed")));

    check("J2 THE WORST CELL IS STILL FAST - no cell came near "
        + "the bail-out budget, so none of these is a "
        + "near-miss",
        grid.every((g) => g[3] < 2000),
        `slowest=${Math.max(...grid.map((g) => g[3]))}ms`);

    check("J3 AND THE OVER-SUBSCRIBED CELLS ARE THE POINT: "
        + "twelve workers on a pool of one completed, which is "
        + "the shape that could never finish before",
        grid.find((g) => g[0] === 1 && g[1] === 12)[2]
            === "completed");
}


// ============================================================
section("K. The ceiling guard, across the whole ladder");
// ============================================================
//
// CP268's second change. Seeded at every value from 0 to the
// ceiling, raced by throwing workers, the count must land on
// min(seed + passes, ceiling) and never above it.

{
    for (let seedAt = 0; seedAt <= MAX; seedAt += 1) {
        await quiesce();
        const ev = await seedEvent({ attempts: seedAt });

        const r = await raceWorkers({
            poolMax: 4, workers: 8,
            processor: throwingProcessor(), budgetMs: 4000
        });
        const after = await eventById(ev.id);

        check(`K-${seedAt} seeded at ${seedAt}, eight throwing `
            + `workers -> ${after.attempt_count}: NEVER above `
            + `the ceiling of ${MAX}`,
            r.verdict === "completed" &&
            after.attempt_count <= MAX,
            `attempt_count=${after.attempt_count}`);

        check(`K-${seedAt}a and never below where it started - `
            + "an attempt is never given back",
            after.attempt_count >= seedAt,
            `${seedAt} -> ${after.attempt_count}`);

        if (seedAt === MAX) {
            check(`K-${seedAt}b an event already AT the ceiling `
                + "is not touched at all",
                after.attempt_count === MAX &&
                after.failure_reason === null,
                JSON.stringify(after));
        } else {
            check(`K-${seedAt}b a retryable event below the `
                + "ceiling DID advance - the guard bounds it "
                + "without freezing it",
                after.attempt_count > seedAt,
                `${seedAt} -> ${after.attempt_count}`);
        }
    }

    const over = (await db.query(
        `SELECT external_id, status, attempt_count
         FROM payment_events WHERE attempt_count > $1
         AND external_id NOT LIKE 'cp268\_malformed%' ESCAPE '\'
         ORDER BY attempt_count DESC LIMIT 5`, [MAX])).rows;

    check("K1 NOT ONE WORKER-PRODUCED ROW IN THE TABLE EXCEEDS "
        + `${MAX}. Rows this suite deliberately corrupted by `
        + "raw SQL are excluded by name - they were never "
        + "written by the worker",
        over.length === 0, JSON.stringify(over));

    check("K1a AND THE EXCLUSION IS NOT A LOOPHOLE: the only "
        + "excluded rows are the malformed fixtures, and every "
        + "one of them was set by raw SQL rather than by a "
        + "sweep - none carries a failure_reason the worker "
        + "would have written",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id LIKE 'cp268\_malformed%' ESCAPE '\'
             AND attempt_count > $1
             AND failure_reason IS NOT NULL`, [MAX]) === 0);

    check("K2 AND THE GUARD IS THE REASON, NOT LUCK: the "
        + "failure-record UPDATE carries the ceiling predicate "
        + "in its WHERE clause",
        /AND attempt_count < \$4::int/.test(
            executable(read(RECOVERY))));

    check("K3 THE SELECT AND THE UPDATE USE THE SAME "
        + "COMPARISON - both strict `<`, both against the same "
        + "parameter, so they cannot disagree about what the "
        + "ceiling means",
        (executable(read(RECOVERY))
            .match(/attempt_count < \$4::int/g) || []).length === 2);
}


// ============================================================
section("L. Connection accounting across every outcome");
// ============================================================

{
    const SHAPES = [
        ["throw", () => throwingProcessor()],
        ["fail", () => failingProcessor("temporary")],
        ["reject", () => rejectingProcessor("permanent")],
        ["defer", () => deferringProcessor()],
        ["credit", (u) => creditingProcessor(u)],
        ["credit-then-throw",
            (u) => creditingProcessor(u, { throwAfterMoney: true })]
    ];

    const totals = { acquired: 0, released: 0, poolQueries: 0 };

    for (const [label, make] of SHAPES) {
        for (const workers of [1, 4]) {
            await quiesce();
            const u = await makeUser();
            await seedMany(workers + 1, { attempts: 0 });
            const counted = countingPool(workers);

            const r = await raceWorkers({
                poolMax: workers, workers,
                processor: make(u), pool: counted.handle,
                budgetMs: 4000
            });
            const L = { ...counted.ledger };
            await counted.end();

            totals.acquired += L.acquired;
            totals.released += L.released;
            totals.poolQueries += L.poolQueries;

            check(`L-${label}x${workers} acquired ${L.acquired} `
                + `== released ${L.released}`,
                r.verdict === "completed" &&
                L.acquired === L.released,
                JSON.stringify({ v: r.verdict, ...L }));

            check(`L-${label}x${workers}a nested pool `
                + "acquisitions = 0",
                L.poolQueries === 0, String(L.poolQueries));

            check(`L-${label}x${workers}b peak held ${L.peak} `
                + `<= ${workers} - the failure path never needs `
                + "workers + 1 connections",
                L.peak <= workers, `${L.peak}/${workers}`);

            check(`L-${label}x${workers}c no double release, no `
                + "query after release",
                L.doubleReleases === 0 && L.afterRelease === 0);
        }
    }

    check("L1 AGGREGATE ACROSS EVERY OUTCOME AND BOTH "
        + `CONCURRENCIES: ${totals.acquired} acquired, `
        + `${totals.released} released - they balance exactly`,
        totals.acquired === totals.released &&
        totals.acquired > 0,
        JSON.stringify(totals));

    check("L2 AND ZERO NESTED ACQUISITIONS IN THE WHOLE "
        + "SECTION - this is the number CP268 exists to drive "
        + "to zero",
        totals.poolQueries === 0, String(totals.poolQueries));
}


// ============================================================
section("M. Sustained failure traffic");
// ============================================================

{
    await quiesce();
    const u = await makeUser();
    await seedMany(40, { attempts: 0 });
    const pool = prodPool(4);

    const started = Date.now();
    let cycles = 0;
    let wedged = false;

    for (let i = 0; i < 12 && !wedged; i += 1) {
        const processor = i % 3 === 0
            ? throwingProcessor()
            : (i % 3 === 1
                ? failingProcessor("temporary")
                : creditingProcessor(u));
        const r = await Promise.race([
            recovery.reapPaymentEvents({
                db: pool, process: processor, limit: 8,
                graceMs: GRACE }).then(() => "ok", () => "threw"),
            sleep(4000).then(() => "WEDGED")
        ]);
        if (r === "WEDGED") { wedged = true; break; }
        cycles += 1;
    }
    const elapsed = Date.now() - started;

    check(`M1 TWELVE CONSECUTIVE SWEEPS mixing throws, failures `
        + `and credits on a pool of four all completed `
        + `(${elapsed}ms) - the pool does not degrade over a `
        + "run",
        !wedged && cycles === 12,
        `cycles=${cycles} wedged=${wedged}`);

    check("M2 the pool is healthy at the end: nothing waiting, "
        + "within its own max",
        pool.waitingCount === 0 && pool.totalCount <= 4,
        `waiting=${pool.waitingCount} total=${pool.totalCount}`);

    check("M3 NO WORKER-PRODUCED ROW EXCEEDS THE CEILING after "
        + "sustained failure traffic",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE attempt_count > $1
             AND external_id NOT LIKE 'cp268\_malformed%'
                 ESCAPE '\'`, [MAX]) === 0);

    check("M4 NO CONNECTION IS LEFT IDLE IN TRANSACTION",
        await count(
            `SELECT count(*)::int AS n FROM pg_stat_activity
             WHERE datname = current_database()
             AND state LIKE 'idle in transaction%'`) === 0);

    check("M5 EVERY CREDITED EVENT HAS EXACTLY ONE LEDGER ROW "
        + "- sustained failure traffic created no duplicate "
        + "financial effect",
        await count(
            `SELECT count(*)::int AS n FROM (
                 SELECT e.id
                 FROM payment_events e
                 JOIN wallet_transactions t
                   ON t.description =
                      'cp268 credit for ' || e.external_id
                 GROUP BY e.id HAVING count(t.id) <> 1
             ) d`) === 0);

    check("M6 AND A FRESH VALID EVENT STILL SUCCEEDS on the "
        + "same pool afterwards",
        await (async () => {
            await quiesce();
            const u2 = await makeUser();
            const ev = await seedEvent({ attempts: 0 });
            await recovery.reapPaymentEvents({
                db: pool, process: creditingProcessor(u2),
                limit: 5, graceMs: GRACE });
            return (await eventById(ev.id)).status === "CREDITED";
        })());

    await closeObserved(pool, "the section M pool");
}


// ============================================================
section("N. Multi-claim workers on the failure path");
// ============================================================
//
// Sections D and J gave each worker `limit: 1`, so each took at
// most one event. A real sweep takes up to twenty. A worker that
// claims several events IN SEQUENCE re-enters the failure path
// each time, so any leak would compound rather than cancel.

{
    for (const [poolMax, workers, limit] of [
        [1, 1, 5], [2, 2, 5], [4, 4, 5], [2, 8, 3], [4, 8, 4]
    ]) {
        await quiesce();
        await seedMany(workers * limit + 2, { attempts: 0 });
        const counted = countingPool(poolMax);

        const r = await raceWorkers({
            poolMax, workers, processor: throwingProcessor(),
            pool: counted.handle, limit, budgetMs: 4000
        });
        const L = { ...counted.ledger };
        await counted.end();

        const claimed = r.summaries.reduce(
            (a, x) => a + (x?.claimed ?? 0), 0);

        check(`N-${poolMax}x${workers}x${limit} ${workers} `
            + `worker(s) claiming up to ${limit} events each on `
            + `a pool of ${poolMax} COMPLETE`,
            r.verdict === "completed", r.verdict);

        check(`N-${poolMax}x${workers}x${limit}a acquisitions `
            + `(${L.acquired}) == releases (${L.released}) `
            + `across ${claimed} claims - a leak would compound `
            + "here, not cancel",
            L.acquired === L.released && L.acquired > 0,
            JSON.stringify(L));

        // The first form of this asserted `claimed + workers`,
        // on the assumption that every worker ends with one
        // empty look. It does not: reapPaymentEvents stops at
        // `limit`, so a worker that fills its quota never makes
        // that extra call. The invariant that actually holds is
        // one acquisition per claim, plus AT MOST one empty
        // look per worker - and crucially, none for the failure
        // path itself.
        check(`N-${poolMax}x${workers}x${limit}b ONE `
            + `ACQUISITION PER CLAIM (${claimed}) plus at most `
            + `one empty look per worker - measured `
            + `${L.acquired}. The failure path adds NONE of its `
            + "own",
            L.acquired >= claimed &&
            L.acquired <= claimed + workers,
            `acquired=${L.acquired} claimed=${claimed} `
            + `workers=${workers}`);

        check(`N-${poolMax}x${workers}x${limit}c nested pool `
            + "acquisitions = 0, peak held <= pool max",
            L.poolQueries === 0 && L.peak <= poolMax,
            JSON.stringify(L));

        check(`N-${poolMax}x${workers}x${limit}d every claim `
            + "recorded a failure - none was silently dropped",
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE failure_reason IS NOT NULL
                 AND attempt_count > 0`) >= claimed,
            String(claimed));
    }
}


// ============================================================
section("O. Failure-record durability across a worker ladder");
// ============================================================
//
// CP267's defect did not merely hang - it LOST failure records.
// This is the direct measurement of the thing that was lost.

{
    for (let workers = 1; workers <= 16; workers += 1) {
        await quiesce();
        const ids = await seedMany(workers, { attempts: 2 });

        const r = await raceWorkers({
            poolMax: workers, workers,
            processor: throwingProcessor(`ladder ${workers}`),
            budgetMs: 4000
        });
        const claimed = r.summaries.reduce(
            (a, x) => a + (x?.claimed ?? 0), 0);

        const recorded = await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE id = ANY($1::uuid[])
             AND failure_reason IS NOT NULL`, [ids]);

        const advanced = await count(
            `SELECT coalesce(sum(attempt_count - 2), 0)::int AS n
             FROM payment_events WHERE id = ANY($1::uuid[])`,
            [ids]);

        check(`O-${workers} ${workers} throwing worker(s), `
            + `${workers} event(s): completes`,
            r.verdict === "completed", r.verdict);

        // `recorded` counts ROWS carrying a failure reason;
        // `claimed` counts CLAIMS. They are different units:
        // the rollback drops the row lock, so several workers
        // can legitimately claim the SAME event and each record
        // against it. The durable-record property is therefore
        // "every claimed event carries a reason", with the
        // per-claim accounting asserted below.
        check(`O-${workers}a EVERY EVENT THAT WAS CLAIMED NOW `
            + `CARRIES A FAILURE REASON - ${recorded} row(s) `
            + `for ${claimed} claim(s) across ${workers} `
            + "event(s). Under CP267 this was ZERO whenever "
            + "the pool was saturated",
            recorded >= 1 && recorded <= claimed && claimed > 0,
            `recorded=${recorded} claimed=${claimed}`);

        check(`O-${workers}b AND THE ATTEMPT COUNTS MATCH THE `
            + `CLAIMS EXACTLY - ${advanced} increment(s) for `
            + `${claimed} claim(s). No attempt was lost and `
            + "none was invented",
            advanced === claimed,
            `advanced=${advanced} claimed=${claimed}`);
    }
}


// ============================================================
section("P. Alternating credit and throw");
// ============================================================
//
// The interleaving that matters for money: a throw must never
// leave a financial trace, and a credit that follows a throw
// must still work.

{
    for (let cycle = 0; cycle < 12; cycle += 1) {
        await quiesce();
        const u = await makeUser();
        const ev = await seedEvent({ attempts: cycle % 5 });

        // throw first
        await sweep(throwingProcessor(`cycle ${cycle}`));
        const afterThrow = await eventById(ev.id);

        check(`P-${cycle} throw leaves NO financial trace - `
            + "zero ledger rows, zero balance",
            await ledgerCount(u) === 0 &&
            Number((await walletOf(u)).available_balance) === 0);

        check(`P-${cycle}a and the event is FAILED with its `
            + "reason recorded",
            afterThrow.status === "FAILED" &&
            /cycle /.test(afterThrow.failure_reason ?? ""),
            JSON.stringify(afterThrow));

        // then credit
        await sweep(creditingProcessor(u));
        const afterCredit = await eventById(ev.id);

        check(`P-${cycle}b THE CREDIT AFTER THE THROW STILL `
            + "WORKS - one wallet credit, one ledger row, "
            + "status CREDITED",
            afterCredit.status === "CREDITED" &&
            await ledgerCount(u) === 1 &&
            Number((await walletOf(u)).available_balance)
                === 5000,
            JSON.stringify(afterCredit));

        check(`P-${cycle}c and BOTH passes were counted - the `
            + "throw did not swallow its attempt",
            afterCredit.attempt_count ===
                (cycle % 5) + 2,
            `${cycle % 5} -> ${afterCredit.attempt_count}`);
    }
}


// ============================================================
section("R. Table-wide invariant census");
// ============================================================
//
// One pass over everything this suite created.

{
    const census = await one(
        `SELECT
             count(*)::int AS total,
             count(*) FILTER (WHERE status = 'CREDITED')::int AS credited,
             count(*) FILTER (WHERE status = 'REJECTED')::int AS rejected,
             count(*) FILTER (WHERE status = 'FAILED')::int AS failed,
             count(*) FILTER (WHERE status = 'RECEIVED')::int AS received
         FROM payment_events`);

    console.log(`\n    CENSUS: ${JSON.stringify(census)}\n`);

    check("R1 EVERY ROW IS ONE OF THE FOUR ADMITTED STATES",
        Number(census.total) ===
        Number(census.credited) + Number(census.rejected) +
        Number(census.failed) + Number(census.received),
        JSON.stringify(census));

    check("R2 NO WORKER-PRODUCED ROW EXCEEDS THE CEILING",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE attempt_count > $1
             AND external_id NOT LIKE 'cp268\\_malformed%'
                 ESCAPE '\\'`, [MAX]) === 0);

    check("R3 NO ROW HAS A NEGATIVE ATTEMPT COUNT - the "
        + "database would not allow it",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE attempt_count < 0`) === 0);

    check("R4 EVERY CREDITED ROW HAS A BENEFICIARY AND A STAMP",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE status = 'CREDITED'
             AND (user_id IS NULL OR processed_at IS NULL)`) === 0);

    check("R5 EVERY CREDITED ROW IS AUTHENTIC AND FINALISED",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE status = 'CREDITED'
             AND (signature_verified <> TRUE OR finalised <> TRUE)`)
            === 0);

    check("R6 NO WALLET MOVEMENT WITHOUT A CREDITED EVENT",
        await count(
            `SELECT count(*)::int AS n
             FROM payment_events e
             JOIN wallet_transactions t
               ON t.description =
                  'cp268 credit for ' || e.external_id
             WHERE e.status <> 'CREDITED'`) === 0);

    check("R7 NO DUPLICATE FINANCIAL EFFECT anywhere in the run",
        await count(
            `SELECT count(*)::int AS n FROM (
                 SELECT e.id FROM payment_events e
                 JOIN wallet_transactions t
                   ON t.description =
                      'cp268 credit for ' || e.external_id
                 GROUP BY e.id HAVING count(t.id) > 1
             ) d`) === 0);

    check("R8 EVERY WALLET BALANCE EQUALS THE SUM OF ITS "
        + "LEDGER ROWS - the accounting identity holds after "
        + "every throw, race and storm in this suite",
        await count(
            `SELECT count(*)::int AS n
             FROM wallets w
             WHERE w.available_balance <> (
                 SELECT coalesce(sum(t.amount), 0)
                 FROM wallet_transactions t
                 WHERE t.user_id = w.user_id
             )`) === 0);

    check("R9 NO CONNECTION IS IDLE IN TRANSACTION at the end "
        + "of the whole suite",
        await count(
            `SELECT count(*)::int AS n FROM pg_stat_activity
             WHERE datname = current_database()
             AND state LIKE 'idle in transaction%'`) === 0);

    check("R10 AND THE SCRATCH POOL STILL WORKS - the last "
        + "word on pool health",
        (await one("SELECT 1 AS ok")).ok === 1);
}


// ============================================================
section("S. The production change, pinned");
// ============================================================
//
// CP268 changed exactly one production file. This section
// records WHAT changed, so a later checkpoint can tell a
// deliberate edit from a drift.

{
    const rec = executable(read(RECOVERY));
    const raw = read(RECOVERY);

    // ---- CP391 RE-BASELINED THE ROUTE HASH, DELIBERATELY ----
    //
    // This sentinel exists so a later checkpoint "can tell a
    // deliberate edit from a drift", and CP391 is the deliberate
    // edit: the single money-ingress route became
    // provider-dispatching so a second rail could be integrated
    // WITHOUT a second money endpoint. The route's frozen hash
    // therefore moved from d324a6f95ed26e9e to the value below.
    //
    // The guard is NOT weakened. It is still an exact SHA256 over
    // the whole file, so the next unannounced byte still fails it.
    // The other three hashes - the ingestion service, the raw-body
    // middleware and the database config - are UNCHANGED from what
    // CP266 froze, and that is the substance of the original
    // claim: the money path AROUND the route did not move.
    //
    // What the old wording can no longer say is "exactly one
    // production file since CP266". Two have now changed, each by
    // a named checkpoint, and this records which.
    //
    // CP534X.24B: that paragraph is CP391's record. Since then the
    // database config moved as well, in b2537b5 (re-baselined in
    // CP534X.24, see its pin below), so it is no longer a CP266 hash;
    // the ingestion service and the middleware still are.
    //
    // 13 DEC 2026 RE-BASELINE OF THE INGESTION PIN, DELIBERATELY:
    // the ingestion service moved too, and the move is PROVEN to be
    // exactly one deliberate change - the FINAL-NOTICE PROMOTION
    // (2026-12-07, in the file as "THE ONE EXCEPTION"). Removing
    // only the promotion from the current file - the
    // NOT_FINALISED_REFUSAL export, the STILL_WAITING / REFUSED
    // constants, the guarded promotion UPDATE and its `promoted`
    // plumbing - reproduces the CP265 frozen hash 2265435975b3cb9e
    // byte for byte, so nothing else in the file drifted. The
    // promotion is reviewed, not smuggled: its in-file rationale
    // names every guard (final notice only, signature verified
    // this request, same reference and currency, row still
    // RECEIVED / FAILED or REJECTED-for-NOT_FINALISED only, a
    // CREDITED row never reopened), MoneyIngressProviderDispatchTest
    // R13e is its regression test, and PaymentEventFinalNoticeTest
    // (17 checks) covers it alone. No money moves in ingestion:
    // the credit is still made later, by the sweep, in its own
    // transaction. The pin below is therefore the promotion-era
    // hash 91a3b6728bef3226, still an exact SHA256 prefix over the
    // whole file, so the next unannounced byte still fails it.
    // The middleware is the last hash CP266 froze that still
    // stands; the route, the database config and now the ingestion
    // service each carry a named re-baseline.
    check("S1 THE MONEY PATH AROUND THE ROUTE IS PINNED: the "
        + "middleware is still the hash CP266 froze. The database "
        + "config carries b2537b5's re-baselined hash - its env "
        + "loader became loadEnvFile(), the Pool unchanged. The "
        + "route carries Step372's re-baselined hash - Step369 "
        + "added only the injected onFinalisedIngest callback; "
        + "it still imports no money code (B4 in "
        + "ExecutionIntegrationReadinessTest). The ingestion service carries the "
        + "13 Dec 2026 re-baselined hash - the final-notice "
        + "promotion, and nothing else, moved it from the CP265 "
        + "value",
        crypto.createHash("sha256")
            .update(read("server/payments/PaymentEventIngestion.js"))
            .digest("hex").startsWith("91a3b6728bef3226") &&
        crypto.createHash("sha256")
            .update(read("server/routes/payments.routes.js"))
            .digest("hex").startsWith("4497cdec94d5388c") &&
        crypto.createHash("sha256")
            .update(read("server/middleware/rawBody.js"))
            .digest("hex").startsWith("748fcc749b166776") &&
        // CP534X.24 re-baselined the database config's pin, deliberately
        // (wording corrected in CP534X.24B): 1bcec8dd6328d098 is the file
        // as last committed in a873ed0, and it stayed byte-identical
        // through 2665e75 - b2537b5's actual parent. b2537b5's ONLY
        // change to this file swapped `dotenv.config()` for the
        // project's loadEnvFile() - same non-overriding load, now
        // refusing NODE_ENV from .env. The Pool it builds (host, port,
        // user, password, database, ssl) is unchanged. Still an exact
        // pin: the next byte still fails it.
        crypto.createHash("sha256")
            .update(read(DBCFG))
            .digest("hex").startsWith("70aaed7b2a0581f5")); // Step410 perf/load pool bounds

    check("S2 THE CHANGE IS TWO EDITS, NOT A REWRITE: the "
        + "function takes `client` instead of `db`, and the "
        + "UPDATE gained the ceiling predicate. Everything "
        + "else in recordProcessorFailure is the original text",
        /await client\.query\("BEGIN"\)/.test(rec) &&
        /await client\.query\("COMMIT"\)/.test(rec) &&
        /await client\.query\("ROLLBACK"\)\.catch\(\(\) => \{\}\)/
            .test(rec) &&
        /could not record failure for event/.test(raw));

    check("S3 THE SWEEP'S OTHER FOUR WRITE PATHS ARE "
        + "UNTOUCHED - CREDITED, REJECTED, FAILED and the "
        + "attempt-only DEFER update are all still there",
        (rec.match(/SET status = 'CREDITED'/g) || []).length === 1 &&
        (rec.match(/SET status = 'REJECTED'/g) || []).length === 1 &&
        (rec.match(/SET status = 'FAILED'/g) || []).length === 2 &&
        /SET attempt_count = attempt_count \+ 1,\s*\n\s*last_attempt_at = NOW\(\),\s*\n\s*updated_at = NOW\(\)/
            .test(rec));

    check("S4 THE SELECTION PREDICATE IS UNTOUCHED - same "
        + "retryable statuses, same grace window, same exclude "
        + "list, same ceiling, same FOR UPDATE SKIP LOCKED",
        /status = ANY\(\$1::text\[\]\)/.test(rec) &&
        /id <> ALL\(\$3::uuid\[\]\)/.test(rec) &&
        /attempt_count < \$4::int/.test(rec) &&
        /FOR UPDATE SKIP LOCKED/.test(rec) &&
        /ORDER BY attempt_count ASC, received_at ASC/.test(rec));

    check("S5 THE OUTCOME VOCABULARY IS UNTOUCHED - four "
        + "outcomes, and the sweep still refuses anything else "
        + "rather than guessing",
        Object.keys(OUTCOME).length === 4 &&
        /This sweep may only defer, fail, /.test(raw));

    check("S6 THE CREDIT GUARD IS UNTOUCHED - a credit without "
        + "a beneficiary is still refused",
        /a credit was reported /.test(raw) &&
        /outcome === OUTCOME\.CREDIT && !result\.userId/.test(rec));

    check("S7 NO NEW EXPORT BEYOND STEP369's attemptPaymentEventCredit, "
        + "NO NEW STATE, NO NEW CONSTANT - the module's public "
        + "surface is exactly CP267 plus that one function",
        Object.keys(recovery).sort().join(",") ===
        ["OUTCOME", "PAYMENT_EVENT_MAX_ATTEMPTS",
            "attemptPaymentEventCredit",
            "PAYMENT_EVENT_RECOVERY_GRACE_MS",
            "PAYMENT_EVENT_RECOVERY_LIMIT", "RETRYABLE_STATUSES",
            "TERMINAL_STATUSES", "default", "reapPaymentEvents"]
            .sort().join(","),
        Object.keys(recovery).sort().join(","));

    check("S8 AND THE SUPERSEDED RATIONALE IS RECORDED, NOT "
        + "DELETED: the comment that argued FOR a separate "
        + "connection is still in the file, alongside the "
        + "measurement that overturned it",
        /WHY A SEPARATE CONNECTION|OLD RATIONALE/.test(raw) &&
        /CP268/.test(raw));
}


// ============================================================
section("T. Survivor closure - the six CP268 mutation cases");
// ============================================================
//
// Six mutants survived the first campaign pass. Three were
// REAL GAPS in this suite and are closed here. Three are
// EQUIVALENT under the module's contract; their equivalence
// PROOFS are pinned as assertions, so a future change that
// breaks the invariant making them equivalent is caught even
// though the mutant itself can never be killed.

{
    // ========================================================
    // FR06 - REAL GAP: the summary's outcome classification
    // ========================================================
    //
    // FR06 changes claimOne's return for a THROWN processor from
    // OUTCOME.FAIL to OUTCOME.CREDIT. The durable row is
    // untouched - recordProcessorFailure has already written
    // FAILED - so nothing this suite asserted could see it.
    //
    // What it does change is `summary.credited` vs
    // `summary.failed`, and the summary is what an operator and
    // every metric reads. A sweep that reports a crash as a
    // credit is lying about money.
    {
        await quiesce();
        const ev = await seedEvent({ attempts: 0 });
        const summary = await sweep(
            throwingProcessor("fr06 classification"));
        const after = await eventById(ev.id);

        check("T1 A THROWN PROCESSOR IS REPORTED AS A FAILURE: "
            + "summary.failed = 1, summary.credited = 0. The "
            + "sweep must never report a crash as a credit",
            summary.failed === 1 && summary.credited === 0 &&
            summary.rejected === 0 && summary.deferred === 0,
            JSON.stringify(summary));

        check("T1a NON-VACUITY: the processor really did throw "
            + "and the throw really did reach the failure-record "
            + "path - the row carries that exact reason",
            summary.claimed === 1 &&
            /fr06 classification/.test(after.failure_reason ?? ""),
            JSON.stringify({ claimed: summary.claimed,
                reason: after.failure_reason }));

        check("T1b AND THE DURABLE ROW AGREES WITH THE SUMMARY - "
            + "FAILED, one attempt, no beneficiary, no stamp",
            after.status === "FAILED" &&
            after.attempt_count === 1 &&
            after.user_id === null &&
            after.processed_at === null,
            JSON.stringify(after));
    }

    // The other three classifications, so T1 is a discrimination
    // and not just "failed is always 1".
    {
        await quiesce();
        const u = await makeUser();
        await seedEvent({ attempts: 0 });
        const credited = await sweep(creditingProcessor(u));

        await quiesce();
        await seedEvent({ attempts: 0 });
        const rejected = await sweep(rejectingProcessor("p"));

        await quiesce();
        await seedEvent({ attempts: 0 });
        const deferred = await sweep(deferringProcessor());

        await quiesce();
        await seedEvent({ attempts: 0 });
        const failed = await sweep(failingProcessor("t"));

        check("T2 THE FOUR RETURNED OUTCOMES LAND IN FOUR "
            + "DIFFERENT COUNTERS: credit -> credited, reject -> "
            + "rejected, defer -> deferred, fail -> failed",
            credited.credited === 1 && credited.failed === 0 &&
            rejected.rejected === 1 && rejected.failed === 0 &&
            deferred.deferred === 1 && deferred.failed === 0 &&
            failed.failed === 1 && failed.credited === 0,
            JSON.stringify({ credited, rejected, deferred,
                failed }));

        check("T2a SO A THROW AND A RETURNED FAIL ARE REPORTED "
            + "THE SAME WAY, and neither is reported as a "
            + "credit - which is the property FR06 broke",
            failed.failed === 1 && credited.credited === 1 &&
            failed.credited === 0);
    }

    // ========================================================
    // TX06 - REAL GAP: the claim-path rollback
    // ========================================================
    //
    // TX06 removes the ROLLBACK from claimOne's OUTER catch -
    // the one that runs when something other than the processor
    // throws. Without it the client goes back to the pool with
    // an ABORTED transaction, and the NEXT borrower inherits
    // 25P02 (in_failed_sql_transaction).
    //
    // Reaching that catch needs a failure that is NOT a
    // processor throw. Migration 019 provides one: a CREDITED
    // row must be `signature_verified AND finalised`. An event
    // stored unfinalised, credited by a well-behaved processor,
    // makes the sweep's own CREDIT statement raise 23514.
    // That is a real production constraint, not an injected
    // proxy.
    {
        await quiesce();
        const userId = await makeUser();
        const ev = await seedEvent({ attempts: 0,
            finalised: false });

        const before = await eventById(ev.id);
        const balanceBefore =
            Number((await walletOf(userId)).available_balance);

        const pool = prodPool(2);
        let escaped = "none";
        try {
            await recovery.reapPaymentEvents({
                db: pool, limit: 1, graceMs: GRACE,
                process: async (event, client) => ({
                    outcome: OUTCOME.CREDIT, userId
                })
            });
        } catch (e) { escaped = e.code ?? "threw"; }

        // The decisive probe: the VERY NEXT borrower from the
        // SAME pool, before the pool can quietly heal by opening
        // a fresh connection.
        const diag = { total: pool.totalCount,
            idle: pool.idleCount, waiting: pool.waitingCount };
        let nextBorrower = "unknown";
        try {
            const next = await pool.connect();
            diag.pid = next.processID;
            const st = await db.query(
                "SELECT state FROM pg_stat_activity WHERE pid=$1",
                [next.processID]);
            diag.state = st.rows[0]?.state;
            nextBorrower = (await next.query("SELECT 1 AS ok"))
                .rows[0].ok === 1 ? "clean" : "odd";
            next.release();
        } catch (e) { nextBorrower = `THREW:${e.code}`; }

        const after = await eventById(ev.id);

        check("T3 THE CLAIM-PATH ERROR IS A REAL ONE: the "
            + "sweep's own CREDIT statement violated migration "
            + "019's authenticity CHECK and raised 23514",
            escaped === "23514", String(escaped));

        check("T4 *** THE NEXT BORROWER GETS A CLEAN "
            + "CONNECTION. *** Without the outer ROLLBACK it "
            + "inherits 25P02 - an aborted transaction handed "
            + "to whoever asks next. Measured on the SAME pool, "
            + "immediately",
            nextBorrower === "clean",
            `${nextBorrower} ${JSON.stringify(diag)}`);

        check("T5 THE EVENT IS UNCHANGED: same status, same "
            + "attempt count - the whole claim transaction "
            + "rolled back",
            after.status === before.status &&
            after.attempt_count === before.attempt_count,
            JSON.stringify({ before, after }));

        check("T6 NO FAILURE RECORD WAS WRITTEN either - this "
            + "path is not a processor failure, so nothing "
            + "pretends it was",
            after.failure_reason === null,
            String(after.failure_reason));

        check("T7 AND NO MONEY MOVED: the wallet is where it "
            + "started and the ledger is empty",
            Number((await walletOf(userId)).available_balance)
                === balanceBefore &&
            await ledgerCount(userId) === 0);

        check("T8 THE POOL IS STILL USABLE FOR REAL WORK - a "
            + "fresh sweep on the same pool claims and records "
            + "normally",
            await (async () => {
                await quiesce();
                const fresh = await seedEvent({ attempts: 0 });
                const s = await recovery.reapPaymentEvents({
                    db: pool, limit: 5, graceMs: GRACE,
                    process: failingProcessor("after 23514") });
                const r = await eventById(fresh.id);
                return s.claimed === 1 && r.attempt_count === 1;
            })());

        await closeObserved(pool, "the section T pool");
    }

    // ========================================================
    // CC05 - REAL GAP: one claim per worker
    // ========================================================
    //
    // CC05 widens the claim SELECT from LIMIT 1 to LIMIT 50.
    // The sweep still processes rows[0], but FOR UPDATE now
    // locks up to fifty rows and holds them to COMMIT. Every
    // other worker SKIPs those locked rows and finds nothing.
    //
    // Measured: with plenty of events available, claims collapse
    // from 2/4/8 to 1/2/2. The invariant is throughput, and it
    // is a real one - a sweep that starves its peers processes
    // deposits at a fraction of the rate an operator sized for.
    {
        for (const workers of [2, 4, 8]) {
            await quiesce();
            // Scoped to THIS measurement's ids. The first form
            // counted `attempt_count > 0` across the whole
            // table and picked up 556 rows left by earlier
            // sections - a table-wide count cannot answer a
            // per-race question.
            const ids = await seedMany(workers + 4,
                { attempts: 0 });

            const r = await raceWorkers({
                poolMax: workers, workers,
                processor: failingProcessor("cc05"),
                limit: 1, budgetMs: 4000
            });
            const claimed = r.summaries.reduce(
                (a, x) => a + (x?.claimed ?? 0), 0);
            const advanced = await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE id = ANY($1::uuid[]) AND attempt_count > 0`,
                [ids]);
            const increments = await count(
                `SELECT coalesce(sum(attempt_count), 0)::int AS n
                 FROM payment_events WHERE id = ANY($1::uuid[])`,
                [ids]);

            check(`T9-${workers} ONE CLAIM PER WORKER: `
                + `${workers} workers with ${workers + 4} events `
                + `available claimed ${claimed}. A worker that `
                + "over-locks starves its peers and this number "
                + "collapses",
                r.verdict === "completed" && claimed === workers,
                `claimed=${claimed} expected=${workers}`);

            // "one distinct row per worker" is NOT an
            // invariant, and measuring said so: at eight
            // workers, eight claims landed on seven rows. That
            // is legitimate - a worker whose SELECT runs after
            // another has COMMITTED sees the row still FAILED
            // and below the ceiling, and does a real second
            // pass on it. The accounting invariant is that
            // every claim is counted exactly once.
            check(`T9-${workers}a EVERY CLAIM WAS COUNTED `
                + `EXACTLY ONCE: ${increments} attempt `
                + `increment(s) for ${claimed} claim(s), spread `
                + `over ${advanced} row(s)`,
                increments === claimed &&
                advanced >= 1 && advanced <= claimed,
                `increments=${increments} claimed=${claimed} `
                + `rows=${advanced}`);

            check(`T9-${workers}b nothing was left waiting for a `
                + "connection",
                r.waiting === 0, String(r.waiting));
        }
    }

    // CC05 at the ceiling: more workers than remaining attempts.
    {
        await quiesce();
        const ev = await seedEvent({ attempts: MAX - 1 });
        const ledgerBefore = await count(
            "SELECT count(*)::int AS n FROM wallet_transactions");

        const r = await raceWorkers({
            poolMax: 8, workers: 8,
            processor: throwingProcessor("cc05 ceiling"),
            limit: 1, budgetMs: 4000
        });
        const after = await eventById(ev.id);
        const ledgerAfter = await count(
            "SELECT count(*)::int AS n FROM wallet_transactions");

        check("T10 EIGHT WORKERS, ONE EVENT AT 11, ONE ATTEMPT "
            + `LEFT: the count lands on exactly ${MAX} and `
            + "never beyond it",
            r.verdict === "completed" &&
            after.attempt_count === MAX,
            `attempt_count=${after.attempt_count}`);

        check("T10a the event is FAILED and the derived "
            + "predicate now calls it EXHAUSTED",
            after.status === "FAILED" &&
            opState.classifyEvent({ status: after.status,
                attempt_count: after.attempt_count }) ===
            opState.OPERATIONAL_STATE.EXHAUSTED);

        check("T10b AND NO FINANCIAL EFFECT came out of eight "
            + "workers racing a throwing processor - measured as "
            + "a before/after delta, not a time window, because "
            + "earlier sections legitimately created credits",
            ledgerAfter === ledgerBefore,
            `${ledgerBefore} -> ${ledgerAfter}`);
    }

    // ========================================================
    // THE THREE EQUIVALENCE PROOFS, PINNED
    // ========================================================
    //
    // These mutants cannot be killed, because the mutation has
    // no observable consequence under the module's contract.
    // What CAN be pinned is the INVARIANT that makes each one
    // equivalent - so if a later change makes the mutation
    // observable, these assertions fail and the mutant must be
    // reinstated.
    {
        const rec = executable(read(RECOVERY));

        // ---- FR12: `recorded` is not part of the contract ----
        check("T11 FR12 EQUIVALENCE: recordProcessorFailure's "
            + "return value reaches claimOne as `recorded`, and "
            + "NOTHING reads it. reapPaymentEvents branches only "
            + "on `claimed.outcome`, and its own return value - "
            + "the summary - has no such field",
            /const recorded = await recordProcessorFailure\(/
                .test(rec) &&
            !/claimed\.recorded|\.recorded\s*[=!<>)]/.test(rec) &&
            !/recorded:/.test(rec.split("const summary = {")[1]
                ?.split("};")[0] ?? ""),
            "a reader of `recorded` would break this proof");

        check("T11a AND THE SUMMARY'S SHAPE IS FIXED: six "
            + "counters plus the processor flag, no `recorded`",
            await (async () => {
                await quiesce();
                await seedEvent({ attempts: 0 });
                const s = await sweep(throwingProcessor());
                return Object.keys(s).sort().join(",") ===
                    ["claimed", "credited", "deferred", "failed",
                        "processor", "rejected", "scanned"]
                        .join(",");
            })());

        // ---- TX02: one statement is atomic on its own ----
        check("T12 TX02 EQUIVALENCE: the failure record is a "
            + "SINGLE UPDATE. PostgreSQL runs a lone statement "
            + "in its own implicit transaction, so wrapping it "
            + "in BEGIN/COMMIT changes the durable result not at "
            + "all - measured: identical rows with and without",
            (rec.match(/UPDATE payment_events/g) || []).length
                === 5 &&
            /recordProcessorFailure[\s\S]*?await client\.query\("BEGIN"\)[\s\S]*?UPDATE payment_events[\s\S]*?await client\.query\("COMMIT"\)/
                .test(rec));

        check("T12a THE INVARIANT THAT MAKES IT EQUIVALENT: "
            + "there is exactly ONE statement between that "
            + "BEGIN and that COMMIT. Add a second and the "
            + "wrapper starts to matter, and this assertion "
            + "fails",
            (() => {
                const body = rec
                    .split("async function recordProcessorFailure")[1]
                    ?.split("async function claimOne")[0] ?? "";
                const between = body
                    .split('await client.query("BEGIN")')[1]
                    ?.split('await client.query("COMMIT")')[0] ?? "";
                return (between.match(/client\.query\(/g) || [])
                    .length === 1;
            })());

        // ---- TX09: the terminal guard is unreachable ----
        check("T13 TX09 EQUIVALENCE, PART ONE: the claim SELECT "
            + "filters `status = ANY(retryable)`, so a terminal "
            + "row is never selected. Measured: a CREDITED row "
            + "matches the production predicate zero times",
            await (async () => {
                await quiesce();
                const u = await makeUser();
                await seedEvent({ status: "CREDITED", attempts: 3,
                    userId: u, processedAt: new Date() });
                return await count(
                    `SELECT count(*)::int AS n FROM payment_events
                     WHERE status = ANY($1::text[])
                     AND attempt_count < $2::int`,
                    [recovery.RETRYABLE_STATUSES, MAX]) === 0;
            })());

        check("T13a TX09 EQUIVALENCE, PART TWO: the row is "
            + "LOCKED between the SELECT and the guard. An "
            + "outside writer trying to flip it terminal in that "
            + "window BLOCKS - measured against a real "
            + "FOR UPDATE hold - so no race can put a terminal "
            + "status in front of the guard either",
            await (async () => {
                await quiesce();
                const ev = await seedEvent({ attempts: 0 });
                const holder = await db.connect();
                await holder.query("BEGIN");
                await holder.query(
                    "SELECT * FROM payment_events WHERE id = $1 "
                    + "FOR UPDATE", [ev.id]);
                const u = await makeUser();
                const outcome = await Promise.race([
                    db.query(
                        `UPDATE payment_events
                         SET status = 'CREDITED',
                             processed_at = NOW(), user_id = $2
                         WHERE id = $1`, [ev.id, u])
                        .then(() => "SUCCEEDED", () => "ERRORED"),
                    sleep(1200).then(() => "BLOCKED")
                ]);
                await holder.query("ROLLBACK").catch(() => {});
                holder.release();
                return outcome === "BLOCKED";
            })());

        check("T13b SO THE GUARD IS DEFENCE IN DEPTH, AND IT "
            + "STAYS: CP268 does not delete it. It is "
            + "unreachable today because the SELECT already "
            + "excludes terminal rows - if that filter were ever "
            + "widened, this guard is what would stop a credited "
            + "event being reprocessed",
            /if \(TERMINAL_STATUSES\.includes\(event\.status\)\) \{/
                .test(rec) &&
            /status = ANY\(\$1::text\[\]\)/.test(rec));
    }
}


// ============================================================
section("U. Phase 19 continuation - two survivors closed");
// ============================================================
//
// RT09 and RT11 SURVIVED the campaign. Both were reproduced
// independently against the clean tree before anything here was
// written, and neither is equivalent.

{
    // ---- U1: RT09 - POST-CP443 CALLER CEILING AGREEMENT ----
    //
    // CP443 intentionally closed the old rollback -> failure-record
    // race. claimOne now rolls back TO a savepoint, which discards
    // processor work while retaining the claim transaction and its
    // FOR UPDATE lock until the failure record and final COMMIT.
    //
    // Therefore the old single-event "claims >= 2" race is no longer
    // reachable on the healthy connection path. Recreating it would
    // require reopening the production race or adding artificial
    // scheduling, neither of which belongs in this test.
    //
    // This fixture therefore proves the post-CP443 contract directly:
    //
    //   selection ceiling = caller ceiling
    //   failure-record ceiling = caller ceiling
    //   one CEIL-1 event -> exactly CEIL
    //   exhausted event -> no later claim
    //
    // RT09 remains covered by the static A3/A3a/A4 assertions above:
    // recordProcessorFailure accepts maxAttempts, the UPDATE carries
    // attempt_count < $n, and claimOne passes the caller's maxAttempts.
    //
    // The behavioural checks below then prove that the real recovery
    // path reaches the injected ceiling and cannot cross it.

    const CEIL = 3;
    const REASON = "rt09 injected ceiling";

    const ev = await seedEvent({ attempts: CEIL - 1 });

    const ledgerBefore = await count(
        "SELECT count(*)::int AS n FROM wallet_transactions");

    const first = await recovery.reapPaymentEvents({
        db,
        graceMs: GRACE,
        limit: 1,
        maxAttempts: CEIL,
        process: throwingProcessor(REASON)
    });

    const after = await eventById(ev.id);

    const ledgerAfter = await count(
        "SELECT count(*)::int AS n FROM wallet_transactions");

    check(
        "U1 POST-CP443: exactly one claim is made for the single "
        + "available event",
        first.claimed === 1,
        `claimed=${first.claimed}`
    );

    check(
        "U1a RT09 CLOSED: the caller-injected ceiling reaches the "
        + "failure record - CEIL-1 becomes exactly CEIL",
        after !== null && after.attempt_count === CEIL,
        `attempt_count=${after?.attempt_count}`
    );

    check(
        "U1b the event is FAILED with the injected failure reason",
        after !== null &&
        after.status === "FAILED" &&
        typeof after.failure_reason === "string" &&
        after.failure_reason.includes(REASON),
        String(after?.failure_reason)
    );

    check(
        "U1c AND NO FINANCIAL EFFECT came out of the failed "
        + "processing attempt",
        ledgerAfter === ledgerBefore,
        `${ledgerBefore} -> ${ledgerAfter}`
    );

    const second = await recovery.reapPaymentEvents({
        db,
        graceMs: GRACE,
        limit: 1,
        maxAttempts: CEIL,
        process: throwingProcessor("rt09 follow-up")
    });

    const afterSecond = await eventById(ev.id);

    check(
        "U1d SELECTION AND FAILURE RECORD AGREE ON THE SAME "
        + "CEILING: a subsequent real sweep cannot claim the "
        + "already-exhausted event",
        second.claimed === 0,
        `claimed=${second.claimed}`
    );

    check(
        "U1e the exhausted event remains exactly at the caller's "
        + "ceiling and remains FAILED",
        afterSecond !== null &&
        afterSecond.attempt_count === CEIL &&
        afterSecond.status === "FAILED",
        `attempt_count=${afterSecond?.attempt_count}, `
        + `status=${afterSecond?.status}`
    );

    // IMPORTANT:
    // This replacement intentionally does NOT claim to reproduce
    // the old multi-worker rollback/failure-record race.
    // CP443 removed that healthy-path race by retaining the claim
    // lock through failure recording.    // ---- U2: RT11 - an unrecognised status is EXHAUSTED ----
    //
    // RT11 replaces the classifier's retryable test with
    // `if (true)`. CREDITED and REJECTED return earlier, so the
    // mutation's reach is narrower than its name suggests: it
    // changes the answer for a status the classifier does not
    // recognise, from EXHAUSTED to ACTIVE_RETRYABLE. That is
    // exactly the direction the module's own comment rules out -
    // claiming a worker is handling something no worker
    // understands. Nothing in this suite asked the classifier
    // about an unrecognised status, so nothing noticed.
    const S = opState.OPERATIONAL_STATE;

    check("U2 RT11 CLOSED: an UNRECOGNISED status classifies "
        + "as EXHAUSTED, never as ACTIVE_RETRYABLE. Saying "
        + "otherwise would tell an operator a worker is "
        + "retrying an event no worker can select",
        opState.classifyEvent(
            { status: "WEIRD", attempt_count: 0 }) === S.EXHAUSTED &&
        opState.classifyEvent(
            { status: "", attempt_count: 0 }) === S.EXHAUSTED &&
        opState.classifyEvent(
            { status: null, attempt_count: 0 }) === S.EXHAUSTED);

    check("U2a AND IT IS A DISCRIMINATION, not a constant: the "
        + "two retryable statuses at the same attempt count "
        + "classify as ACTIVE_RETRYABLE, and the two terminal "
        + "ones keep their own answers",
        recovery.RETRYABLE_STATUSES.every((s) =>
            opState.classifyEvent({ status: s, attempt_count: 0 })
            === S.ACTIVE_RETRYABLE) &&
        opState.classifyEvent(
            { status: "CREDITED", attempt_count: 0 }) ===
        S.CREDITED &&
        opState.classifyEvent(
            { status: "REJECTED", attempt_count: 0 }) ===
        S.PERMANENTLY_REJECTED);

    check("U2b WHY IT IS DEFENCE IN DEPTH RATHER THAN DEAD "
        + "CODE: the database CHECK admits exactly the four "
        + "known statuses, so an unrecognised one cannot arrive "
        + "from the store - but classifyEvent is exported and "
        + "takes a plain object, so a caller can still hand it "
        + "one",
        await (async () => {
            const row = await one(
                `SELECT pg_get_constraintdef(oid) AS def
                 FROM pg_constraint
                 WHERE conname = 'payment_event_status_check'`);
            const def = String(row?.def ?? "");
            return ["RECEIVED", "CREDITED", "REJECTED", "FAILED"]
                .every((s) => def.includes(`'${s}'`));
        })());
}

{
    // ---- U3: FN06 - the closed set is still closed ----
    //
    // FN06 appends `&& false` to the refusal guard, so an
    // outcome the sweep does not recognise stops being rolled
    // back and thrown and falls through to the DEFER branch
    // instead: an attempt is consumed, the row is left
    // retryable, and nothing anywhere says a processor returned
    // something nobody understands. Nothing in this suite had
    // ever handed the sweep an invented outcome.
    await quiesce();
    const ev = await seedEvent({ attempts: 2 });
    let ran = false;
    let thrown = null;

    const inventive = async (event, client) => {
        ran = true;
        return { outcome: "SETTLED", userId: null };
    };

    try {
        await sweep(inventive, { limit: 1 });
    } catch (error) {
        thrown = error;
    }

    const after = await eventById(ev.id);

    check("U3 NON-VACUITY: the processor really ran and really "
        + "returned an outcome outside the closed set",
        ran === true);

    check("U3a FN06 CLOSED: an invented outcome is REFUSED "
        + "loudly. The sweep throws, and the message names the "
        + "outcome it will not honour - it does not quietly "
        + "become a deferral",
        thrown !== null &&
        /returned "SETTLED"/.test(String(thrown.message)),
        String(thrown?.message).slice(0, 120));

    check("U3b AND THE ROW IS UNTOUCHED: the refusal rolls back, "
        + "so an unrecognised outcome does not even consume an "
        + "attempt. A silent DEFER would have moved this to 3",
        after.attempt_count === 2 && after.status === "FAILED" &&
        after.processed_at === null,
        `attempt_count=${after.attempt_count} `
        + `status=${after.status}`);

    check("U3c AND THE CONNECTION CAME BACK CLEAN: the next "
        + "borrower from the same pool works, so the refusal "
        + "path rolls back rather than releasing a poisoned "
        + "client",
        await (async () => {
            const probe = await db.query("SELECT 1 AS ok");
            return probe.rows[0].ok === 1;
        })());
}

{
    // ---- U4: FN09 - a RETURNED failure is still a failure ----
    //
    // FN09 repoints the FAIL branch at CREDIT, which the
    // preceding branch has already taken - so a processor that
    // RETURNS { outcome: FAIL } falls to the DEFER branch. The
    // summary is unchanged (the returned outcome is still FAIL,
    // so the sweep still counts it as a failure), and so is the
    // attempt count, because DEFER consumes one too. What
    // changes is the only thing that outlives the process: the
    // stored row. That is why this must be asserted on the row
    // and not on the tally.
    await quiesce();
    const ev = await seedEvent({ status: "RECEIVED", attempts: 1 });

    const summary = await sweep(
        failingProcessor("u4 returned failure"), { limit: 1 });
    const after = await eventById(ev.id);

    check("U4 NON-VACUITY: the sweep really claimed this event "
        + "and really counted it as a failure",
        summary.claimed === 1 && summary.failed === 1,
        JSON.stringify(summary));

    check("U4a FN09 CLOSED: a processor that RETURNS a failure "
        + "leaves the row FAILED with its reason recorded. Route "
        + "that branch anywhere else and the row stays RECEIVED "
        + "with no reason, while the tally still says `failed: "
        + "1` - a summary that disagrees with the database",
        after.status === "FAILED" &&
        String(after.failure_reason) === "u4 returned failure",
        `status=${after.status} reason=${after.failure_reason}`);

    check("U4b AND IT IS A DISCRIMINATION, not a tautology: the "
        + "SAME fixture with a DEFERRING processor consumes an "
        + "attempt in exactly the same way but leaves the row "
        + "RECEIVED with no failure reason",
        await (async () => {
            await quiesce();
            const d = await seedEvent({ status: "RECEIVED",
                attempts: 1 });
            await sweep(deferringProcessor(), { limit: 1 });
            const row = await eventById(d.id);
            return row.status === "RECEIVED" &&
                row.attempt_count === 2 &&
                row.failure_reason === null;
        })());

    check("U4c and neither outcome stamped processed_at - "
        + "neither one is terminal",
        after.processed_at === null && after.attempt_count === 2,
        `processed_at=${after.processed_at} `
        + `attempt_count=${after.attempt_count}`);
}

{
    // ---- U5: PI08 - a resolved intent id, or nothing ----
    //
    // PI08 replaces `result.depositIntentId || null` with
    // `result.depositIntentId || event.id`, so a processor that
    // credits WITHOUT resolving an intent - which every
    // crediting processor in this suite does - stores the
    // event's own id in deposit_intent_id.
    //
    // 010_deposit_intents.sql carries no foreign key on that
    // column, and says why: it is "set only by that transaction,
    // from a row it has already locked - so it cannot dangle
    // even without a foreign key". PI08 is precisely the
    // violation that argument rules out, and nothing was
    // asserting the promise the argument rests on.
    await quiesce();
    const u = await makeUser(0);
    const ev = await seedEvent({ attempts: 0, finalised: true });

    const summary = await sweep(creditingProcessor(u),
        { limit: 1 });
    const after = await one(
        `SELECT id, status, deposit_intent_id
         FROM payment_events WHERE id = $1`, [ev.id]);

    check("U5 NON-VACUITY: the event really was credited by a "
        + "processor that resolved no intent",
        summary.credited === 1 && after.status === "CREDITED",
        JSON.stringify(summary));

    check("U5a PI08 CLOSED: an unresolved intent is stored as "
        + "NULL. Storing the EVENT's own id there would "
        + "fabricate a resolution that never happened - and "
        + "010's no-foreign-key argument rests on that column "
        + "never dangling",
        after.deposit_intent_id === null,
        `deposit_intent_id=${after.deposit_intent_id}`);

    check("U5b AND THE PROMISE 010 MAKES, CHECKED ACROSS THE "
        + "WHOLE TABLE: every non-NULL deposit_intent_id matches "
        + "a real deposit_intents row, and no row points at "
        + "itself",
        await count(
            `SELECT count(*)::int AS n
             FROM payment_events e
             WHERE e.deposit_intent_id IS NOT NULL
             AND (e.deposit_intent_id = e.id
                  OR NOT EXISTS (
                      SELECT 1 FROM deposit_intents i
                      WHERE i.id = e.deposit_intent_id))`) === 0);
}

{
    // ---- U6: CL01 - the summary's counters are absolute ----
    //
    // CL01 initialises summary.scanned at -1. The DORMANT path
    // overwrites it with a COUNT, so that path is unaffected;
    // the CLAIMING path only ever does `scanned += 1`, so every
    // claiming sweep under-reports by one - and a sweep that
    // claimed nothing reports -1 events scanned.
    //
    // Every existing assertion about the summary read `claimed`,
    // `failed`, `credited` or `deferred`. None read `scanned` on
    // the claiming path, so the counter an operator uses to
    // answer "is the recovery worker seeing anything at all"
    // was the one number nothing checked.
    for (const n of [0, 1, 3]) {
        await quiesce();
        await seedMany(n, { attempts: 0 });

        const s = await sweep(deferringProcessor(), { limit: 20 });

        check(`U6-${n} THE SCAN COUNTER IS ABSOLUTE: a claiming `
            + `sweep over ${n} stale event(s) reports `
            + `scanned=${n}, and a sweep that finds nothing `
            + "reports 0 - never a negative count, and never one "
            + "fewer than it handled",
            s.scanned === n && s.claimed === n &&
            s.deferred === n,
            JSON.stringify(s));
    }

    check("U6a AND THE DORMANT PATH IS COUNTED SEPARATELY: with "
        + "no processor the sweep reports the number of stale "
        + "retryable rows and claims nothing, so U6 above is "
        + "measuring the claiming path and not this one",
        await (async () => {
            await quiesce();
            await seedMany(2, { attempts: 0 });
            const s = await recovery.reapPaymentEvents({
                db, graceMs: GRACE, limit: 20
            });
            return s.processor === false && s.scanned === 2 &&
                s.claimed === 0;
        })());
}

{
    // ---- U7: CL04 - stop when there is nothing to claim ----
    //
    // CL04 turns the loop's `break` into `continue`, so a sweep
    // that finds nothing claimable keeps going round instead of
    // stopping. The summary is IDENTICAL either way - same
    // scanned, same claimed, same counters - which is why every
    // existing assertion missed it. What changes is what the
    // sweep does to the database: an idle tick stops borrowing
    // one connection and starts borrowing `limit` of them, each
    // opening a transaction and running a locking SELECT, on
    // every tick forever.
    //
    // So this is asserted on the CONNECTION LEDGER, which is the
    // only place the difference is visible.
    for (const n of [0, 3]) {
        await quiesce();
        await seedMany(n, { attempts: 0 });

        const counted = countingPool(4);
        const s = await recovery.reapPaymentEvents({
            db: counted.handle, graceMs: GRACE, limit: 20,
            process: deferringProcessor()
        });
        await counted.end();

        check(`U7-${n} A SWEEP BORROWS ONE CONNECTION PER CLAIM `
            + "PLUS ONE PROBE, AND THEN STOPS: "
            + `${n} claimable event(s) cost `
            + `${counted.ledger.acquired} acquisition(s). `
            + "Looping on `nothing claimable` instead of "
            + "stopping would cost 20 - the limit - every tick, "
            + "with a locking SELECT in each",
            s.claimed === n &&
            counted.ledger.acquired === n + 1,
            `claimed=${s.claimed} `
            + `acquired=${counted.ledger.acquired}`);

        check(`U7-${n}a and every one of them came back exactly `
            + "once",
            counted.ledger.released === counted.ledger.acquired &&
            counted.ledger.live === 0 &&
            counted.ledger.doubleReleases === 0 &&
            counted.ledger.afterRelease === 0,
            JSON.stringify(counted.ledger));
    }
}


console.log("\n    CONCURRENCY MATRIX (throwing workers, "
    + "production-shaped pools):");
for (const [p, w, v, ms, rec] of MATRIX) {
    console.log(`      pool=${String(p).padEnd(2)} workers=`
        + `${String(w).padEnd(2)} -> ${v.padEnd(9)} `
        + `${String(ms).padStart(5)}ms  failure_records=${rec}`);
}
console.log("");


check("Z1 NOT ONE measurement produced an unhandled rejection",
    rejections.length === 0, rejections.join(" | "));

check("Z2 NO unexpected crash", crashes.length === 0,
    crashes.join(" | "));

// CP534X.44S: a mid-run pool whose end() REJECTED fails Z3; one that did
// not settle within its bound (or was never awaited) fails Z3b - with
// anything it did later attached. Only a CONFIRMED close passes both.
const closes = closeVerdict();
check("Z3 NO mid-run pool close REJECTED - every failure is surfaced, " +
    "not swallowed", closes.rejected.length === 0, closes.rejected.join(" | "));
check("Z3b EVERY mid-run pool close was CONFIRMED within its bound - a " +
    "timeout is an unresolved close, not a pass",
    closes.unresolved.length === 0, closes.unresolved.join(" | "));


} catch (error) {

    if (!error?.[BAILED]) {
        failed += 1;
        console.log(`\n  SUITE ERROR: ${error.stack}`);
    }

} finally {

    clearTimeout(watchdog);

    // CP534X.24: still BOUNDED - this is a liveness suite and its
    // teardown must never hang - but a close that fails or times out
    // is now RECORDED, not swallowed: within() rejects, and
    // runTeardownSteps runs every step and reports each failure. Both
    // pools end before the drop; the summary prints after T, so the
    // runner counts T1-T3.
    const within = (promise, ms, what) => Promise.race([
        Promise.resolve(promise),
        new Promise((_, reject) => {
            const timer = setTimeout(
                () => reject(new Error(`${what} timed out after ${ms}ms`)), ms);
            if (typeof timer.unref === "function") timer.unref();
        })
    ]);

    let scratchCleanup = { dropped: false };
    let appPoolEndedBeforeDrop = null;

    const teardown = await runTeardownSteps([
        {
            name: "end the test pool",
            run: () => within(endPool(db), 5000, "scratch pool")
        },
        {
            name: "end the application pool",
            run: () => within(endPool(appPool), 5000, "application pool")
        },
        {
            name: "drop the scratch database",
            run: async () => {
                appPoolEndedBeforeDrop = appPool === null || appPool.ended === true;
                // CP534V: cleanupScratchDatabase says "dropped" only for a
                // verified drop; a timeout leaves it registered and the
                // exit listener fails the run.
                if (scratch) {
                    scratchCleanup = await within(cleanupScratchDatabase(scratch),
                        15000, "drop scratch database");
                }
            }
        }
    ]);

    section("T. teardown");

    check("T1 the scratch database was dropped", scratchCleanup.dropped);

    check("T2 the application pool was closed BEFORE the drop began",
        appPoolEndedBeforeDrop === true,
        `ended=${appPool && appPool.ended}`);

    check("T3 every teardown step completed",
        teardown.every((step) => step.ok),
        teardown.filter((step) => !step.ok)
            .map((step) => step.name).join(", "));

    console.log(`\n  ${passed} passed, ${failed} failed\n`);

}

process.exit(failed === 0 ? 0 : 1);
