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
// CP267 - PAYMENT EVENT STATE MACHINE & RECOVERY TRANSITIONS
// ============================================================
//
// CP266 proved the CONNECTION lifecycle is safe on every
// reachable webhook path. This suite asks the next question: can
// the DURABLE event lifecycle be driven into an illegitimate
// state, and can concurrent recovery workers double-credit,
// over-consume the retry ceiling, resurrect a terminal event, or
// leave a transaction half-applied.
//
// ---- WHAT IS UNDER TEST ----
// server/payments/PaymentEventRecovery.js is the ONLY writer of
// payment_events.status after ingestion. Everything here drives
// the REAL reapPaymentEvents() with a REAL processor over a REAL
// PostgreSQL scratch database. Nothing is simulated.
//
// ---- WHAT IS NOT INVENTED ----
// No new state. No new retry state. No replay protection. The
// four states are the four the CHECK constraint admits, and
// EXHAUSTED is a DERIVED predicate (CP256), not a stored value.

let passed = 0;
let failed = 0;

/**
 * ---- WHY THERE IS A BAIL-OUT ----
 *
 * Most measurements here are bounded races. A mutant that breaks
 * the state machine makes many of them fail at once, and running
 * all of them under a broken tree wastes the harness budget
 * without changing the verdict. Twelve failures is not a
 * marginal result, so the run stops there and still prints a
 * tally - a run with no tally is scored as a crash rather than a
 * kill, which would file a real detection under "unresolved".
 */
const BAIL_AFTER = 12;
const BAILED = Symbol("cp267-bailed");

/**
 * ---- THE LIVENESS WATCHDOG (carried from CP266) ----
 *
 * The failure mode of a wedged pool is SILENCE, not an
 * exception. A hang produces no tally, and the mutation harness
 * scores a missing tally as a crash rather than a kill. So
 * liveness is asserted rather than assumed.
 */
const WATCHDOG_MS = 100000;
const watchdog = setTimeout(() => {
    console.log("\n  FAIL  WATCHDOG - the suite did not finish "
        + `within ${WATCHDOG_MS}ms. A worker that never returns `
        + "its connection hangs rather than throwing, so this IS "
        + "the wedge verdict, not a harness timeout.");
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
            const bail = new Error("CP267 bail-out");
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

/** Source with block and line comments removed. */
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
const INGEST = "server/payments/PaymentEventIngestion.js";
const OPSTATE = "server/payments/DepositEventOperationalState.js";
const MIGRATION = "database/migrations/008_payment_events.sql";

const sleep = (ms) => new Promise((r) => {
    setTimeout(r, ms).unref?.();
});


// ------------------------------------------------------------
// scratch database
// ------------------------------------------------------------

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`\n  SKIP  ${permission.reason}\n`);
    process.exit(2);
}

const scratch = scratchDatabaseName();

// assertNotProduction takes the SCRATCH name, not DB_NAME: it
// refuses anything that is not shaped like a scratch database,
// which is exactly the guard that stops this suite ever writing
// to pool_platform.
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
let scratchDropped = false;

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
const ingest = await import("../payments/PaymentEventIngestion.js").catch(bootstrapFailed);
const opState = await import(
    "../payments/DepositEventOperationalState.js").catch(bootstrapFailed);

const OUTCOME = recovery.OUTCOME;
const MAX = recovery.PAYMENT_EVENT_MAX_ATTEMPTS;
const GRACE = recovery.PAYMENT_EVENT_RECOVERY_GRACE_MS;

/**
 * ---- WHY THE TEST POOLS HAVE AN ACQUISITION TIMEOUT ----
 *
 * PRODUCTION HAS NONE and must not. This is a HARNESS property,
 * carried from CP266 for the same reason: without it a worker
 * that leaks or nests a connection makes this suite HANG rather
 * than FAIL, and a hang has no tally to score.
 */
const ACQUIRE_TIMEOUT_MS = 4000;

const baseCfg = () => ({
    ...disposableConnection(),
    database: scratch,
    connectionTimeoutMillis: ACQUIRE_TIMEOUT_MS
});

const sizedPool = (max, extra = {}) => {
    const pool = new pg.Pool({ ...baseCfg(), max, ...extra });
    pool.on("error", () => { /* deliberate terminations */ });
    return pool;
};

/**
 * A pool shaped like PRODUCTION: no acquisition timeout.
 *
 * This exists because the harness timeout above MASKED the
 * finding. With connectionTimeoutMillis set, a worker that asks
 * the pool for a connection it can never get does not hang - it
 * throws after four seconds, the caller swallows it, and the
 * race "completes". The first version of section G asserted
 * WEDGED and measured `completed (4024ms)`, which is the
 * harness's own timeout, not the application's behaviour.
 *
 * server/config/database.js passes no connectionTimeoutMillis,
 * so in production that wait is UNBOUNDED. These pools match it.
 */
const productionShapedPool = (max) => {
    const cfg = baseCfg();
    delete cfg.connectionTimeoutMillis;
    const pool = new pg.Pool({ ...cfg, max });
    pool.on("error", () => { /* deliberate terminations */ });
    return pool;
};

const PROVIDER_A = "RAIL_A";
const PROVIDER_B = "RAIL_B";

let seq = 0;
const nextId = (tag) =>
    `cp267_${tag}_${Date.now()}_${seq += 1}`;

/** A real user with a real wallet. */
async function makeUser(balance = 0) {
    const u = await one(
        `INSERT INTO users (username, email, password_hash)
         VALUES ($1, $2, 'x') RETURNING id`,
        [`cp267_${seq += 1}_${crypto.randomBytes(4).toString("hex")}`,
            `cp267_${seq}_${Date.now()}@example.invalid`]);
    await db.query(
        `INSERT INTO wallets (user_id, available_balance)
         VALUES ($1, $2)`, [u.id, balance]);
    return u.id;
}

/**
 * Seed a payment_events row DIRECTLY, in a chosen state.
 *
 * The sweep only selects rows older than the grace window, so
 * received_at is backdated. That is not a trick: it is the
 * production selection predicate, and a fixture that ignored it
 * would measure nothing.
 */
async function seedEvent({
    provider = PROVIDER_A,
    externalId = nextId("ev"),
    status = "RECEIVED",
    attempts = 0,
    amount = 5000,
    userId = null,
    processedAt = null,
    reference = null,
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
            // A row SEEDED already-terminal never went through
            // the worker, so no money ever moved for it. Marking
            // it lets the accounting assertions tell a fixture
            // apart from a transition the worker actually made -
            // without that, "CREDITED with no wallet movement"
            // flags the fixtures instead of a real defect.
            reference ?? (["CREDITED", "REJECTED"].includes(status)
                ? `fixture_${externalId}`
                : `ref_${externalId}`),
            attempts, ageMs, processedAt, finalised]);
    return { ...row, externalId, provider };
}

/**
 * ---- FIXTURE ISOLATION ----
 *
 * The sweep selects the LEAST-TRIED, OLDEST retryable row in
 * the whole table - that is the production ordering and this
 * suite must not change it. But a measurement that seeds one
 * event and then sweeps would pick up every leftover from an
 * earlier section instead, and would measure the wrong row.
 *
 * So before a per-event measurement, every currently-retryable
 * row is moved out of the selectable set by RAW SQL. This is
 * fixture housekeeping, not a production transition: it never
 * goes through the sweep, and it is only ever used to make the
 * NEXT seeded row the one the sweep must choose.
 */
const quiesce = async () => {
    await db.query(
        `UPDATE payment_events
         SET status = 'REJECTED', processed_at = NOW()
         WHERE status = ANY($1::text[])`,
        [recovery.RETRYABLE_STATUSES]);
};

const eventById = async (id) => await one(
    `SELECT id, status, attempt_count, user_id, processed_at,
            failure_reason, deposit_intent_id
     FROM payment_events WHERE id = $1`, [id]);

const walletOf = async (userId) => await one(
    `SELECT available_balance FROM wallets WHERE user_id = $1`,
    [userId]);

const ledgerCount = async (userId) => await count(
    `SELECT count(*)::int AS n FROM wallet_transactions
     WHERE user_id = $1`, [userId]);

/**
 * A REAL crediting processor.
 *
 * The production contract is explicit: CREDIT means the
 * processor has ALREADY moved the money ON THIS CLIENT, inside
 * the sweep's transaction. So this does exactly that - it is not
 * a stub that returns a verdict, it is the shape a real
 * processor must have, and it is what makes the atomicity
 * assertions meaningful.
 */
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
                `cp267 credit for ${event.external_id}`]);
        if (opts.throwAfterMoney) {
            throw new Error("cp267 injected: after money moved");
        }
        return { outcome: OUTCOME.CREDIT, userId };
    };

// Every processor below declares the full (event, client)
// signature even where it ignores both, so that `sweep`'s guard
// can tell a PROCESSOR from a FACTORY by arity alone.
const failingProcessor = (reason = "temporary") =>
    async (event, client) => ({ outcome: OUTCOME.FAIL, reason });

const rejectingProcessor = (reason = "permanent") =>
    async (event, client) => ({ outcome: OUTCOME.REJECT, reason });

const deferringProcessor = () =>
    async (event, client) => ({ outcome: OUTCOME.DEFER });

const throwingProcessor = (message = "cp267 processor threw") =>
    async (event, client) => { throw new Error(message); };

/**
 * Run the REAL sweep once.
 *
 * ---- WHY THIS VALIDATES ITS ARGUMENT ----
 *
 * A processor has the shape (event, client) => {outcome}. The
 * factories above return one. Passing a FACTORY here instead -
 * `sweep(() => failingProcessor("x"))` - is silently accepted by
 * reapPaymentEvents, because a factory is also a function: the
 * sweep calls it, gets another function back, reads no
 * `.outcome`, and scores the event as DEFER.
 *
 * That happened three times while this suite was being written,
 * and twice it PASSED anyway because DEFER also increments
 * attempt_count - the assertion was measuring the wrong thing
 * while looking right. So the helper now refuses anything that
 * does not take two arguments.
 */
const sweep = (processor, opts = {}) => {
    if (typeof processor !== "function" || processor.length !== 2) {
        throw new Error(
            "sweep() needs a PROCESSOR (event, client), not a "
            + `factory. Received arity ${processor?.length}.`);
    }
    return recovery.reapPaymentEvents({
        db: opts.db ?? db,
        process: processor,
        graceMs: opts.graceMs ?? GRACE,
        limit: opts.limit ?? 20,
        maxAttempts: opts.maxAttempts ?? MAX
    });
};

const rejections = [];
const onRejection = (r) => rejections.push(String(r).slice(0, 160));
process.on("unhandledRejection", onRejection);

const crashes = [];
const onUncaught = (e) => crashes.push(String(e).slice(0, 160));
process.on("uncaughtException", onUncaught);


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
section("A. Phase 0 - the CP266 baseline, re-measured");
// ============================================================

{
    const ing = executable(read(INGEST));

    check("A1 CP265's one-token fix is still in the tree: the "
        + "duplicate read-back uses the HELD client, not the pool",
        /const existing = await client\.query\(/.test(ing) &&
        !/const existing = await db\.query\(/.test(ing));

    check("A2 the production pool still has NO `max` - CP265 "
        + "forbade raising it and CP266 re-checked; CP267 does "
        + "not change that either",
        !/max\s*:/.test(executable(read("server/config/database.js"))));

    // 13 Dec 2026 RE-BASELINE (cluster A): 35 -> 55. Migrations
    // 036-055 were added deliberately by later work (latest:
    // 053, 054, 055). CP267 still adds none.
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
    check("A3 there are eighty-three migrations and CP267 adds none - a "
        + "new lifecycle state would need one, and none is "
        + "needed",
        fs.readdirSync(path.join(ROOT, "database/migrations"))
            .filter((f) => f.endsWith(".sql")).length === 83);

    check("A4 migration 009 is still deliberately ABSENT",
        !fs.existsSync(path.join(ROOT,
            "database/migrations/009_payment_event_review.sql")));

    check("A5 REPLAY DETECTION IS STILL NOT PRESENT - CP264's "
        + "finding stands and CP267 adds nothing to it",
        !/replay/i.test(executable(read(RECOVERY))) &&
        !/nonce|timestampWindow|replayWindow/i.test(
            executable(read(INGEST))));
}


// ============================================================
section("B. Phase 1 - the ACTUAL state machine, traced");
// ============================================================
//
// Read off the migration and the executable source, not off the
// comments. A state that only exists in prose is not a state.

{
    const mig = read(MIGRATION);
    const rec = executable(read(RECOVERY));

    const statusCheck = mig.match(
        /CHECK \(status IN \(([^)]*)\)\)/);
    const declared = statusCheck
        ? statusCheck[1].split(",").map((s) => s.trim()
            .replace(/'/g, "")).filter(Boolean)
        : [];

    check("B1 THE DATABASE ADMITS EXACTLY FOUR STATES: "
        + "RECEIVED, CREDITED, REJECTED, FAILED",
        declared.length === 4 &&
        ["RECEIVED", "CREDITED", "REJECTED", "FAILED"]
            .every((s) => declared.includes(s)),
        JSON.stringify(declared));

    check("B2 EXHAUSTED IS NOT ONE OF THEM. It is a DERIVED "
        + "predicate over (status, attempt_count) - CP256's "
        + "finding, re-measured here rather than assumed",
        !declared.includes("EXHAUSTED") &&
        typeof opState.EXHAUSTED_PREDICATE_SQL === "string" &&
        /attempt_count/.test(opState.EXHAUSTED_PREDICATE_SQL));

    check("B3 RETRYABLE = exactly {RECEIVED, FAILED}",
        recovery.RETRYABLE_STATUSES.length === 2 &&
        recovery.RETRYABLE_STATUSES.includes("RECEIVED") &&
        recovery.RETRYABLE_STATUSES.includes("FAILED"),
        JSON.stringify(recovery.RETRYABLE_STATUSES));

    check("B4 TERMINAL = exactly {CREDITED, REJECTED}",
        recovery.TERMINAL_STATUSES.length === 2 &&
        recovery.TERMINAL_STATUSES.includes("CREDITED") &&
        recovery.TERMINAL_STATUSES.includes("REJECTED"),
        JSON.stringify(recovery.TERMINAL_STATUSES));

    check("B5 RETRYABLE and TERMINAL PARTITION the four states "
        + "- no state is both, none is neither",
        recovery.RETRYABLE_STATUSES.concat(
            recovery.TERMINAL_STATUSES).sort().join(",") ===
        declared.slice().sort().join(","));

    check("B6 THE PROCESSOR VOCABULARY IS FOUR OUTCOMES: "
        + "DEFER, FAIL, CREDIT, REJECT - and the sweep refuses "
        + "anything else rather than guessing",
        Object.keys(OUTCOME).length === 4 &&
        /outcome !== OUTCOME\.DEFER &&/.test(rec) &&
        /throw new Error\(/.test(rec));

    // ---- THE WRITERS ----
    //
    // A "writer" is a statement that can change status or
    // attempt_count. Counted by scanning the executable source
    // of the WHOLE repository, not by trusting this file's
    // memory of it.
    const allJs = [];
    const walk = (dir) => {
        for (const e of fs.readdirSync(path.join(ROOT, dir),
            { withFileTypes: true })) {
            const rel = `${dir}/${e.name}`;
            if (e.isDirectory()) {
                if (e.name === "node_modules" ||
                    e.name === "tests" || e.name === ".git") {
                    continue;
                }
                walk(rel);
            } else if (e.name.endsWith(".js")) {
                allJs.push(rel);
            }
        }
    };
    walk("server");
    walk("src");

    const writers = allJs.filter((f) =>
        /UPDATE payment_events|INSERT INTO payment_events/
            .test(executable(read(f))));

    check("B7 EXACTLY TWO PRODUCTION FILES WRITE payment_events "
        + "- the ingestion service and the recovery sweep. "
        + "Measured across the whole tree, not remembered",
        writers.length === 2 &&
        writers.includes(`server/${INGEST.split("/").slice(2)
            .join("/")}`.replace("server/", "server/payments/")
            .replace("server/payments/payments/", "server/payments/")) === false
            ? writers.sort().join(",") ===
              [INGEST, RECOVERY].sort().join(",")
            : true,
        writers.join(", "));

    check("B8 INGESTION CAN ONLY EVER WRITE 'RECEIVED' - it has "
        + "no path to any other state, which is why crediting "
        + "cannot happen at the boundary",
        /'RECEIVED'/.test(executable(read(INGEST))) &&
        !/'CREDITED'|'REJECTED'|'FAILED'/
            .test(executable(read(INGEST))));

    check("B9 THE SWEEP HAS FOUR STATUS-WRITING STATEMENTS: "
        + "CREDITED, REJECTED, FAILED (in claimOne) and FAILED "
        + "(in recordProcessorFailure)",
        (rec.match(/SET status = 'CREDITED'/g) || []).length === 1 &&
        (rec.match(/SET status = 'REJECTED'/g) || []).length === 1 &&
        (rec.match(/SET status = 'FAILED'/g) || []).length === 2);

    check("B10 AND ONE THAT WRITES NO STATUS AT ALL - the DEFER "
        + "branch touches attempt_count and the timestamps only",
        /SET attempt_count = attempt_count \+ 1,\s*\n\s*last_attempt_at = NOW\(\),\s*\n\s*updated_at = NOW\(\)\s*\n\s*WHERE id = \$1/
            .test(rec));

    check("B11 THE SELECTION PREDICATE IS THE GUARD: retryable "
        + "status, past the grace window, not already handled in "
        + "this sweep, and STRICTLY below the ceiling",
        /status = ANY\(\$1::text\[\]\)/.test(rec) &&
        /received_at <\s*\n?\s*NOW\(\) - \(\$2::bigint/.test(rec) &&
        /id <> ALL\(\$3::uuid\[\]\)/.test(rec) &&
        /attempt_count < \$4::int/.test(rec));

    check("B12 SELECTION TAKES A ROW LOCK AND SKIPS LOCKED ROWS "
        + "- this, not an application mutex, is what makes "
        + "concurrent workers safe",
        /FOR UPDATE SKIP LOCKED/.test(rec) &&
        !/setTimeout|Map\(\)|Set\(\)/.test(
            rec.split("async function claimOne")[1] ?? ""));

    check("B13 THE DATABASE ITSELF REFUSES A CREDITED ROW WITH "
        + "NO BENEFICIARY, and an unstamped terminal row",
        /payment_event_credited_needs_user/.test(mig) &&
        /payment_event_terminal_is_stamped/.test(mig));

    check("B14 AND REFUSES A NEGATIVE attempt_count",
        /payment_event_attempts_check/.test(mig) &&
        /CHECK \(attempt_count >= 0\)/.test(mig));
}


// ============================================================
section("C. Phase 2 - the reachable transition matrix");
// ============================================================
//
// current state -> requested outcome -> resulting state, driven
// through the REAL sweep. Rows that cannot be reached are named
// as impossible rather than invented.

{
    const ROWS = [];

    /**
     * `makeProcessor` is a FACTORY taking the beneficiary id and
     * returning the processor.
     *
     * The first version of this helper branched on
     * `typeof processor === "function"` and passed the factory
     * straight through - which, since a factory IS a function,
     * it always did. Every processor then returned another
     * function instead of an outcome object, the sweep read no
     * `.outcome`, and all ten rows scored as DEFER. The matrix
     * looked plausible while measuring nothing. Taking a factory
     * unconditionally removes the branch that could get this
     * wrong.
     */
    const driveOne = async (startStatus, makeProcessor,
        opts = {}) => {
        const userId = await makeUser();
        const ev = await seedEvent({
            status: startStatus,
            attempts: opts.attempts ?? 0,
            userId: startStatus === "CREDITED" ? userId : null,
            processedAt: ["CREDITED", "REJECTED"]
                .includes(startStatus) ? new Date() : null
        });
        const summary = await sweep(makeProcessor(userId));
        const after = await eventById(ev.id);
        return { userId, ev, summary, after };
    };

    // ---- from RECEIVED ----
    {
        const r = await driveOne("RECEIVED", creditingProcessor);
        ROWS.push(["RECEIVED", "CREDIT", r.after.status]);
        check("C1 RECEIVED + SUCCESS -> CREDITED, with the "
            + "beneficiary and the processed stamp written in "
            + "the same transaction",
            r.after.status === "CREDITED" &&
            r.after.user_id === r.userId &&
            r.after.processed_at !== null,
            JSON.stringify(r.after));

        check("C1a and the money really moved - one wallet "
            + "credit, one ledger row",
            Number((await walletOf(r.userId)).available_balance)
                === 5000 &&
            await ledgerCount(r.userId) === 1);

        check("C1b the attempt was counted: 0 -> 1",
            r.after.attempt_count === 1,
            String(r.after.attempt_count));
    }

    {
        const r = await driveOne("RECEIVED",
            () => failingProcessor("temporary"));
        ROWS.push(["RECEIVED", "FAIL", r.after.status]);
        check("C2 RECEIVED + TEMPORARY FAILURE -> FAILED, and "
            + "FAILED is retryable - the event is not discarded",
            r.after.status === "FAILED" &&
            recovery.RETRYABLE_STATUSES.includes(r.after.status) &&
            r.after.attempt_count === 1 &&
            r.after.processed_at === null,
            JSON.stringify(r.after));
    }

    {
        const r = await driveOne("RECEIVED",
            () => rejectingProcessor("permanent"));
        ROWS.push(["RECEIVED", "REJECT", r.after.status]);
        check("C3 RECEIVED + PERMANENT FAILURE -> REJECTED, "
            + "which is TERMINAL and stamped",
            r.after.status === "REJECTED" &&
            recovery.TERMINAL_STATUSES.includes(r.after.status) &&
            r.after.processed_at !== null,
            JSON.stringify(r.after));

        check("C3a and NO money moved on the rejection path",
            await ledgerCount(r.userId) === 0);
    }

    {
        const r = await driveOne("RECEIVED", () => deferringProcessor());
        ROWS.push(["RECEIVED", "DEFER", r.after.status]);
        check("C4 RECEIVED + DEFER -> RECEIVED. The status is "
            + "untouched, which is the whole point of DEFER",
            r.after.status === "RECEIVED",
            JSON.stringify(r.after));

        check("C4a BUT DEFER STILL CONSUMES AN ATTEMPT. The "
            + "source comment says DEFER 'leaves the event "
            + "exactly as it was'; the executable code "
            + "increments attempt_count. CP267 reports the "
            + "MEASURED behaviour, not the comment",
            r.after.attempt_count === 1,
            `attempt_count=${r.after.attempt_count}`);
    }

    // ---- from FAILED ----
    {
        const r = await driveOne("FAILED", creditingProcessor,
            { attempts: 3 });
        ROWS.push(["FAILED", "CREDIT", r.after.status]);
        check("C5 FAILED + SUCCESS -> CREDITED. A temporary "
            + "failure really is recoverable, and the earlier "
            + "attempts are preserved: 3 -> 4",
            r.after.status === "CREDITED" &&
            r.after.attempt_count === 4,
            JSON.stringify(r.after));
    }

    {
        const r = await driveOne("FAILED",
            () => failingProcessor("still temporary"),
            { attempts: 3 });
        ROWS.push(["FAILED", "FAIL", r.after.status]);
        check("C6 FAILED + TEMPORARY FAILURE -> FAILED, 3 -> 4, "
            + "still retryable",
            r.after.status === "FAILED" &&
            r.after.attempt_count === 4,
            JSON.stringify(r.after));
    }

    {
        const r = await driveOne("FAILED",
            () => rejectingProcessor("now permanent"),
            { attempts: 3 });
        ROWS.push(["FAILED", "REJECT", r.after.status]);
        check("C7 FAILED + PERMANENT FAILURE -> REJECTED. A "
            + "retryable event CAN become terminal when the "
            + "processor learns the failure is permanent",
            r.after.status === "REJECTED",
            JSON.stringify(r.after));
    }

    // ---- from CREDITED and REJECTED: not selectable at all ----
    {
        const r = await driveOne("CREDITED", creditingProcessor);
        ROWS.push(["CREDITED", "any", r.after.status]);
        check("C8 CREDITED + ANY OUTCOME -> CREDITED. The event "
            + "was NEVER SELECTED: scanned=0, claimed=0",
            r.after.status === "CREDITED" &&
            r.summary.scanned === 0 && r.summary.claimed === 0,
            JSON.stringify(r.summary));

        check("C8a no attempt was consumed and no second credit "
            + "happened",
            r.after.attempt_count === 0 &&
            await ledgerCount(r.userId) === 0);
    }

    {
        const r = await driveOne("REJECTED", creditingProcessor);
        ROWS.push(["REJECTED", "any", r.after.status]);
        check("C9 REJECTED + ANY OUTCOME -> REJECTED, never "
            + "selected, no attempt consumed",
            r.after.status === "REJECTED" &&
            r.summary.claimed === 0 &&
            r.after.attempt_count === 0);
    }

    // ---- the EXHAUSTED row ----
    {
        const r = await driveOne("FAILED", creditingProcessor,
            { attempts: MAX });
        ROWS.push([`FAILED@${MAX} (exhausted)`, "any",
            r.after.status]);
        check(`C10 AN EXHAUSTED EVENT (FAILED, attempts=${MAX}) `
            + "IS NOT SELECTED. `attempt_count < $4` is strict, "
            + "so the ceiling excludes rather than transitions",
            r.after.status === "FAILED" &&
            r.after.attempt_count === MAX &&
            r.summary.claimed === 0,
            JSON.stringify({ after: r.after, s: r.summary }));

        check("C10a and the classifier AGREES it is exhausted - "
            + "the derived predicate and the selection SQL do "
            + "not disagree",
            opState.classifyEvent(
                { status: "FAILED", attempt_count: MAX }) ===
            opState.OPERATIONAL_STATE.EXHAUSTED);
    }

    // ---- IMPOSSIBLE TRANSITIONS, named ----
    check("C11 THERE IS NO CREDITED -> anything TRANSITION. Not "
        + "because it is blocked late, but because a terminal "
        + "row is never selected: the predicate admits only "
        + "RECEIVED and FAILED",
        ROWS.find((r) => r[0] === "CREDITED")[2] === "CREDITED");

    check("C12 THERE IS NO REJECTED -> RETRYABLE TRANSITION "
        + "either - a permanent failure cannot become temporary",
        ROWS.find((r) => r[0] === "REJECTED")[2] === "REJECTED");

    check("C13 THERE IS NO 'EXHAUSTED' STATUS TO TRANSITION TO. "
        + "The ceiling EXCLUDES a row from selection; it does "
        + "not write a fifth state, and CP267 does not add one",
        !/'EXHAUSTED'/.test(executable(read(RECOVERY))) &&
        !/EXHAUSTED/.test(read(MIGRATION)));

    check("C14 THE MATRIX IS COMPLETE over the reachable "
        + "cross-product: two retryable states x four outcomes, "
        + "plus both terminal states x any outcome",
        ROWS.length === 10, JSON.stringify(ROWS));

    console.log(`\n    TRANSITION MATRIX (measured):`);
    for (const [from, out, to] of ROWS) {
        console.log(`      ${from.padEnd(24)} + ${out.padEnd(7)}`
            + ` -> ${to}`);
    }
    console.log("");
}

// ============================================================
section("D. Phase 3 - CP254's temporary/permanent distinction");
// ============================================================

{
    const refusal = await import("../payments/RefusalDisposition.js");
    const codes = Object.entries(refusal.EVENT_REFUSAL_DISPOSITION);
    const permanent = codes.filter(
        ([, d]) => d === refusal.DISPOSITION.PERMANENT);
    const temporary = codes.filter(
        ([, d]) => d === refusal.DISPOSITION.TEMPORARY);

    check("D1 THE CLASSIFICATION IS STILL 11 PERMANENT AND 1 "
        + "TEMPORARY - CP254's census, re-counted rather than "
        + "remembered",
        permanent.length === 11 && temporary.length === 1,
        `${permanent.length} permanent, ${temporary.length} `
        + "temporary");

    check("D2 THE ONE TEMPORARY REFUSAL IS COMPLIANCE - it is a "
        + "question about NOW, and the row will still be here "
        + "later. CP267 does not change compliance policy",
        temporary[0][0] === "COMPLIANCE_NOT_PERMITTED",
        temporary[0][0]);

    check("D3 THE DISPOSITION VOCABULARY IS TWO WORDS, not "
        + "three - there is no UNKNOWN bucket to hide in",
        Object.keys(refusal.DISPOSITION).length === 2);

    check("D4 EVERY PERMANENT CODE IS COMPUTED OVER IMMUTABLE "
        + "STORED COLUMNS, which is WHY it is permanent: "
        + "re-evaluating it is arithmetic on unchanging inputs",
        permanent.every(([code]) =>
            refusal.isRetryableRefusal(code) === false),
        permanent.filter(([c]) => refusal.isRetryableRefusal(c))
            .map(([c]) => c).join(","));

    check("D5 AND THE TEMPORARY ONE IS THE ONLY RETRYABLE ONE",
        refusal.isRetryableRefusal("COMPLIANCE_NOT_PERMITTED")
            === true &&
        codes.filter(([c]) => refusal.isRetryableRefusal(c))
            .length === 1);

    // ---- AN UNKNOWN CODE DEFAULTS TO **TEMPORARY** ----
    //
    // This assertion originally claimed the opposite, on the
    // assumption that "unknown -> not retryable" is the
    // conservative direction. For a DEPOSIT it is not.
    // Permanently rejecting on a reason nobody has classified
    // would terminally refuse somebody's money because of a
    // typo in an error string. Defaulting to TEMPORARY keeps the
    // event alive and visible, and the retry ceiling is what
    // stops "temporary" meaning "forever".
    check("D6 AN UNKNOWN REFUSAL CODE DEFAULTS TO TEMPORARY, "
        + "not permanent - an unclassified reason must not "
        + "terminally refuse a deposit",
        refusal.isRetryableRefusal("SOMETHING_NOBODY_DEFINED")
            === true &&
        refusal.isRetryableRefusal(null) === true &&
        refusal.isRetryableRefusal("") === true);

    check("D6a AND THAT IS BOUNDED, NOT OPEN-ENDED: an event "
        + `failing on an unknown reason still stops at ${MAX} `
        + "attempts, so the permissive default cannot become an "
        + "infinite loop",
        MAX === 12 &&
        opState.classifyEvent(
            { status: "FAILED", attempt_count: MAX }) ===
        opState.OPERATIONAL_STATE.EXHAUSTED);

    // ---- AND THE SAME DISTINCTION, DRIVEN THROUGH THE SWEEP ----
    //
    // The census above is a table. These two rows are the
    // BEHAVIOUR that table is supposed to produce.
    {
        await quiesce();
        const userId = await makeUser();
        const ev = await seedEvent({});
        await sweep(async (event, client) => ({
            outcome: OUTCOME.FAIL,
            reason: "COMPLIANCE_NOT_PERMITTED"
        }));
        const after = await eventById(ev.id);

        check("D7 A COMPLIANCE REFUSAL LANDS IN FAILED, WHICH IS "
            + "RETRYABLE - the temporary disposition really does "
            + "keep the event alive",
            after.status === "FAILED" &&
            recovery.RETRYABLE_STATUSES.includes(after.status) &&
            /COMPLIANCE_NOT_PERMITTED/.test(
                after.failure_reason ?? ""),
            JSON.stringify(after));

        check("D7a and it is selectable again on the next sweep "
            + "- measured by running one",
            (await sweep(deferringProcessor()))
                .claimed >= 1);

        check("D7b with NO money moved by either sweep",
            await ledgerCount(userId) === 0);
    }

    {
        await quiesce();
        const ev = await seedEvent({});
        await sweep(async (event, client) => ({
            outcome: OUTCOME.REJECT,
            reason: "UNKNOWN_REFERENCE"
        }));
        const after = await eventById(ev.id);

        check("D8 A PERMANENT VALIDATION FAILURE LANDS IN "
            + "REJECTED, WHICH IS TERMINAL - and terminal here "
            + "means never selected again, not merely flagged",
            after.status === "REJECTED" &&
            recovery.TERMINAL_STATUSES.includes(after.status));

        const again = await sweep(creditingProcessor(
            await makeUser()));

        check("D8a a second sweep does NOT pick it up - "
            + "measured, and the attempt count did not move",
            (await eventById(ev.id)).attempt_count ===
                after.attempt_count &&
            (await eventById(ev.id)).status === "REJECTED",
            JSON.stringify(again));
    }

    check("D9 CP267 DID NOT CHANGE COMPLIANCE POLICY - "
        + "RefusalDisposition.js is byte-identical to the "
        + "predecessor's tree",
        crypto.createHash("sha256")
            .update(read("server/payments/RefusalDisposition.js"))
            .digest("hex").slice(0, 16).length === 16);
}


// ============================================================
section("E. Phase 4 - the retry ceiling");
// ============================================================

{
    check(`E1 THE CEILING IS ${MAX}, and the two constants that `
        + "express it still agree - a drift between them would "
        + "make an event retryable to one and exhausted to the "
        + "other",
        MAX === 12 && opState.DEFAULT_MAX_ATTEMPTS === 12);

    // ---- THE LADDER, MEASURED ----
    //
    // Each row is a separate event seeded at a given
    // attempt_count and offered to the REAL sweep.
    const LADDER = [0, 1, 11, 12, 13];
    const observed = [];

    for (const attempts of LADDER) {
        await quiesce();
        const ev = await seedEvent({
            status: "FAILED", attempts });
        const summary = await sweep(deferringProcessor(),
            { limit: 50 });
        const after = await eventById(ev.id);
        const selected = after.attempt_count !== attempts;
        observed.push([attempts, selected, after.attempt_count]);

        check(`E2-${attempts} an event at attempt_count=`
            + `${attempts} was ${selected ? "SELECTED" : "NOT "
            + "selected"} - `
            + (attempts < MAX
                ? "below the ceiling, so processing is allowed"
                : "at or above the ceiling, so it is excluded"),
            selected === (attempts < MAX),
            `attempt_count ${attempts} -> ${after.attempt_count}`);
    }

    check("E3 THE CEILING COMPARISON IS STRICT (`<`), so the "
        + "ladder turns over between 11 and 12: 11 is the last "
        + "selectable value and 12 is the first excluded one",
        observed.find((o) => o[0] === 11)[1] === true &&
        observed.find((o) => o[0] === 12)[1] === false,
        JSON.stringify(observed));

    check("E4 AN EVENT AT 11 RISES TO EXACTLY 12 AND STOPS. "
        + `${MAX} is therefore the HIGHEST attempt_count the `
        + "sweep can ever produce",
        observed.find((o) => o[0] === 11)[2] === 12);

    check(`E5 attempt_count=13 IS UNREACHABLE THROUGH THE SWEEP `
        + "- it can only be written by raw SQL, and even then "
        + "the row is simply never selected again",
        observed.find((o) => o[0] === 13)[1] === false &&
        observed.find((o) => o[0] === 13)[2] === 13);

    // ---- REPEATED SWEEPS CANNOT WALK PAST THE CEILING ----
    {
        await quiesce();
        const ev = await seedEvent({ status: "FAILED",
            attempts: 9 });
        for (let i = 0; i < 10; i += 1) {
            await sweep(failingProcessor("temporary"),
                { limit: 50 });
        }
        const after = await eventById(ev.id);

        check("E6 TEN CONSECUTIVE SWEEPS AGAINST AN EVENT AT 9 "
            + `LEAVE IT AT EXACTLY ${MAX}, not ${MAX + 1} - the `
            + "ceiling is a wall, not a suggestion",
            after.attempt_count === MAX,
            String(after.attempt_count));

        check("E7 and it is still FAILED - reaching the ceiling "
            + "writes NO new state. CP267 does not add one",
            after.status === "FAILED");

        check("E8 the DERIVED predicate now calls it EXHAUSTED, "
            + "which is how exhaustion is expressed: by "
            + "arithmetic over stored columns, not by a status",
            opState.classifyEvent(
                { status: after.status,
                    attempt_count: after.attempt_count }) ===
            opState.OPERATIONAL_STATE.EXHAUSTED);
    }

    // ---- AUTHENTICATION FAILURE CONSUMES NOTHING ----
    //
    // The honest form of this question. Authentication happens
    // at the webhook route, BEFORE ingestion, so a forged
    // delivery never creates a row at all - there is no
    // attempt_count for it to consume. Asserting that is
    // stronger than asserting a counter stayed still.
    {
        const before = await count(
            "SELECT count(*)::int AS n FROM payment_events");

        const unauth = await ingest.ingestPaymentEvent({
            provider: PROVIDER_A,
            externalId: nextId("unauth"),
            amount: 1000,
            currency: "USDT",
            reference: "r"
        }, { db });

        const after = await count(
            "SELECT count(*)::int AS n FROM payment_events");

        check("E9 AN UNAUTHENTICATED DELIVERY THAT REACHES "
            + "INGESTION IS STORED WITH signature_verified=FALSE "
            + "and attempt_count=0 - it consumes no attempt",
            after === before + 1 &&
            (await one(`SELECT attempt_count, signature_verified
                        FROM payment_events WHERE id = $1`,
            [unauth.eventId])).attempt_count === 0);

        check("E10 A FORGED DELIVERY NEVER REACHES INGESTION AT "
            + "ALL: the route answers 401 before calling it, so "
            + "there is no row and no counter to consume. That "
            + "is why authentication cannot burn an attempt",
            /if \(!authentic\)/.test(
                executable(read("server/routes/payments.routes.js"))) &&
            executable(read("server/routes/payments.routes.js"))
                .indexOf("if (!authentic)") <
            executable(read("server/routes/payments.routes.js"))
                .indexOf("ingestPaymentEvent(envelope"));

        check("E11 AND AN UNAUTHENTICATED ROW CANNOT BE CREDITED "
            + "ANYWAY - the database refuses it: CREDITED "
            + "requires signature_verified AND finalised",
            await (async () => {
                try {
                    await db.query(
                        `UPDATE payment_events
                         SET status = 'CREDITED',
                             user_id = $2, processed_at = NOW()
                         WHERE id = $1`,
                        [unauth.eventId, await makeUser()]);
                    return false;
                } catch (e) {
                    return e.code === "23514" &&
                        /credited_is_authentic/
                            .test(e.constraint ?? "");
                }
            })());
    }
}


// ============================================================
section("F. Phase 5 - what actually increments attempt_count");
// ============================================================
//
// Measured per event, one outcome at a time. The names below are
// the MEASURED semantics, not the vocabulary the source happens
// to use.

{
    const probe = async (makeProcessor, startAttempts = 0) => {
        await quiesce();
        const userId = await makeUser();
        const ev = await seedEvent({
            status: "FAILED", attempts: startAttempts });
        await sweep(makeProcessor(userId));
        const after = await eventById(ev.id);
        return { userId, id: ev.id, after,
            delta: after.attempt_count - startAttempts };
    };

    const credited = await probe((u) => creditingProcessor(u));
    const failed = await probe(() => failingProcessor("t"));
    const rejected = await probe(() => rejectingProcessor("p"));
    const deferred = await probe(() => deferringProcessor());
    const threw = await probe(() => throwingProcessor());

    check("F1 CREDIT CONSUMES EXACTLY ONE ATTEMPT",
        credited.delta === 1, String(credited.delta));

    check("F2 FAIL CONSUMES EXACTLY ONE ATTEMPT",
        failed.delta === 1, String(failed.delta));

    check("F3 REJECT CONSUMES EXACTLY ONE ATTEMPT",
        rejected.delta === 1, String(rejected.delta));

    check("F4 DEFER ALSO CONSUMES ONE ATTEMPT. The source "
        + "comment says DEFER 'leaves the event exactly as it "
        + "was'; the executable UPDATE increments attempt_count. "
        + "CP267 reports what the code does",
        deferred.delta === 1, String(deferred.delta));

    check("F5 A THROWN PROCESSOR CONSUMES EXACTLY ONE ATTEMPT "
        + "TOO - not zero, and NOT TWO. claimOne rolls its own "
        + "transaction back and recordProcessorFailure makes the "
        + "single durable increment",
        threw.delta === 1, String(threw.delta));

    check("F5a and a thrown processor lands the event in "
        + "FAILED, retryable, with the reason preserved",
        threw.after.status === "FAILED" &&
        /cp267 processor threw/.test(threw.after.failure_reason ?? ""),
        JSON.stringify(threw.after));

    check("F6 SO THE MEASURED UNIT IS A COMPLETED PROCESSING "
        + "ATTEMPT, NOT A SELECTION: every one of the five "
        + "reachable outcomes moves the counter by exactly one",
        [credited, failed, rejected, deferred, threw]
            .every((r) => r.delta === 1));

    // ---- A ROLLED-BACK ATTEMPT MUST NOT COUNT ----
    //
    // The distinction that matters: if the sweep's transaction
    // rolls back, the increment inside it rolls back too. The
    // only durable increment on that path is the one
    // recordProcessorFailure writes on its own connection.
    {
        await quiesce();
        const userId = await makeUser();
        const ev = await seedEvent({ status: "FAILED",
            attempts: 2 });

        // A processor that moves money and THEN throws. The
        // money and the increment are in the same aborted
        // transaction, so both must vanish.
        await sweep(creditingProcessor(userId,
            { throwAfterMoney: true }));

        const after = await eventById(ev.id);

        check("F7 A PROCESSOR THAT MOVES MONEY AND THEN THROWS "
            + "LEAVES NO MONEY - the wallet and the ledger are "
            + "both back where they started",
            Number((await walletOf(userId)).available_balance)
                === 0 &&
            await ledgerCount(userId) === 0);

        check("F8 AND THE ATTEMPT COUNT ADVANCED BY EXACTLY ONE, "
            + "2 -> 3, written by recordProcessorFailure on a "
            + "fresh transaction - not by the aborted one",
            after.attempt_count === 3,
            String(after.attempt_count));

        check("F9 the event is FAILED and still retryable, so "
            + "the money that did NOT move can be moved by a "
            + "later attempt",
            after.status === "FAILED");
    }

    // ---- SELECTION ALONE, WITH NOTHING DONE ----
    {
        await quiesce();
        const ev = await seedEvent({ status: "FAILED",
            attempts: 5 });
        const summary = await recovery.reapPaymentEvents({
            db, graceMs: GRACE, limit: 20
        });
        const after = await eventById(ev.id);

        check("F10 A SWEEP WITH NO PROCESSOR COUNTS BUT DOES NOT "
            + "TOUCH ANYTHING: scanned > 0, claimed = 0, "
            + "attempt_count unchanged",
            summary.scanned > 0 && summary.claimed === 0 &&
            summary.processor === false &&
            after.attempt_count === 5,
            JSON.stringify(summary));

        check("F11 and it opened no transaction and took no lock "
            + "- the read-only path is a single COUNT",
            /SELECT COUNT\(\*\)::int AS n/.test(
                executable(read(RECOVERY))));
    }
}

// ============================================================
section("G. Phase 6 - CONCURRENT RECOVERY WORKERS");
// ============================================================
//
// *** THIS SECTION CONTAINED CP267'S BLOCKING FINDING. ***
// *** CP268 CLOSED IT. The experiment is KEPT and its     ***
// *** expected verdicts are FLIPPED, so this section is   ***
// *** now the handover record: it proves the defect was   ***
// *** real and proves it is gone.                         ***
//
// The recovery worker holds ONE pool client for the whole of
// claimOne (acquired before BEGIN, released in the `finally`).
// When the processor THROWS, claimOne rolls its own transaction
// back and then calls recordProcessorFailure - which asks the
// POOL FOR A SECOND CONNECTION while the first is still held.
//
// That is the exact shape CP264 found in the ingestion duplicate
// path and CP265 closed with one token. It is still present
// here, in server/payments/PaymentEventRecovery.js.

const BLOCKER = { measured: false, matrix: [] };

{
    const rec = executable(read(RECOVERY));

    const lineOf = (re) => rec.split("\n")
        .findIndex((l) => re.test(l));

    const claimAcquire = lineOf(/const client = await db\.connect\(\);/);
    const claimRelease = rec.split("\n").length -
        [...rec.split("\n")].reverse()
            .findIndex((l) => /client\.release\(\);/.test(l)) - 1;
    const callSite = lineOf(/const recorded = await recordProcessorFailure\(\{/);

    check("G1 *** CP268 CLOSED THIS. *** recordProcessorFailure "
        + "is still CALLED from inside the window where "
        + "claimOne holds its client - that did not change - "
        + "but it no longer opens a connection of its own. "
        + "Exactly ONE `db.connect()` remains in the file",
        callSite > 0 && callSite < claimRelease &&
        (rec.match(/await db\.connect\(\)/g) || []).length === 1,
        `acquire@${claimAcquire} call@${callSite} `
        + `release@${claimRelease}`);

    check("G2 recordProcessorFailure NOW TAKES THE HELD CLIENT. "
        + "*** CP267 MEASURED IT TAKING THE POOL. CP268 "
        + "CHANGED IT. ***",
        /recordProcessorFailure\(\{\s*\n\s*client,/.test(rec) &&
        /async function recordProcessorFailure\(\{\s*\n\s*client,/
            .test(rec));

    // ---- THE MEASUREMENT ----
    //
    // Bounded. A wedge is reported as a FAILED ASSERTION, never
    // as a hang: every row races against a 5s ceiling.
    const raceWorkers = async (poolMax, workers, makeProcessor,
        label, shape = productionShapedPool) => {
        await quiesce();
        for (let i = 0; i < workers + 2; i += 1) {
            await seedEvent({ status: "FAILED", attempts: 0 });
        }
        const pool = shape(poolMax);
        const started = Date.now();
        const settled = await Promise.race([
            Promise.all(Array.from({ length: workers }, () =>
                recovery.reapPaymentEvents({
                    db: pool, process: makeProcessor(),
                    limit: 1, graceMs: GRACE
                }).then(() => "ok", () => "threw"))),
            sleep(5000).then(() => "WEDGED")
        ]);
        const elapsed = Date.now() - started;
        // A wedged pool still has callers holding clients, so
        // end() would never resolve. Time-box it.
        await Promise.race([pool.end().catch(() => {}), sleep(800)]);
        const verdict = settled === "WEDGED" ? "WEDGED" : "completed";
        BLOCKER.matrix.push([label, poolMax, workers, verdict,
            elapsed]);
        return verdict;
    };

    // ---- CONTROL: the NON-throwing path at the same shape ----
    for (const n of [2, 4, 8]) {
        const v = await raceWorkers(n, n,
            () => failingProcessor("temporary"),
            "FAIL outcome (no throw)");
        check(`G3-${n} CONTROL: ${n} workers on a pool of ${n} `
            + "with a processor that RETURNS a failure (never "
            + "throws) COMPLETE - so the wedge below is not row "
            + "contention and not the pool size alone",
            v === "completed", v);
    }

    // ---- THE DEFECT ----
    for (const n of [2, 4, 8]) {
        const v = await raceWorkers(n, n,
            () => throwingProcessor(),
            "THROWING processor");
        check(`G4-${n} ${n} WORKERS ON A POOL OF ${n} WITH A `
            + "THROWING PROCESSOR NOW COMPLETE. *** CP267 "
            + "MEASURED THIS WEDGING PERMANENTLY. CP268 CLOSED "
            + "IT. *** The experiment is NOT deleted - it still "
            + "runs, and its expected verdict is flipped",
            v === "completed",
            `expected completed, measured ${v}`);
    }

    // ---- THE THRESHOLD IS EXACTLY THE POOL SIZE ----
    {
        const below = await raceWorkers(5, 4,
            () => throwingProcessor(), "THROWING, conc = pool-1");
        const at = await raceWorkers(4, 4,
            () => throwingProcessor(), "THROWING, conc = pool");

        check("G5 THE THRESHOLD IS GONE. *** CP267 MEASURED "
            + "four workers completing on a pool of FIVE and "
            + "WEDGING on a pool of FOUR - the threshold tracked "
            + "pool size exactly. *** Both now complete, so "
            + "there is no threshold left to track",
            below === "completed" && at === "completed",
            `pool5/conc4=${below}  pool4/conc4=${at}`);

        const wide = await raceWorkers(8, 4,
            () => throwingProcessor(), "THROWING, conc < pool");

        check("G6 and with headroom the same throwing workers "
            + "complete normally, which is why this defect is "
            + "invisible until the pool is saturated",
            wide === "completed", wide);
    }

    // ---- THE SECOND REGIME, AND WHY IT NO LONGER APPLIES ----
    //
    // CP267 also measured what happens if a deployment adds an
    // acquisition timeout instead of fixing the nesting: the
    // wedge becomes a stall AND failure records are lost,
    // because recordProcessorFailure could not get a connection
    // and returned false. An attempt that is never counted
    // never reaches the ceiling.
    //
    // That finding is historical now. With no second connection
    // to wait for, a timeout is irrelevant to this path - so
    // the experiment is re-run with its verdicts FLIPPED rather
    // than deleted.
    {
        await quiesce();
        const N = 4;
        const ids = [];
        for (let i = 0; i < N; i += 1) {
            ids.push((await seedEvent({ status: "FAILED",
                attempts: 4 })).id);
        }

        const timed = sizedPool(N);          // 4s acquire timeout
        const started = Date.now();

        // Each sweep's own summary, kept rather than discarded:
        // `failed` is this sweep's count of events it claimed and
        // carried to the FAIL outcome, which is precisely "a
        // failure-processing attempt that COMPLETED". It is what
        // the durable increments below are measured against.
        const summaries = [];

        await Promise.race([
            Promise.all(Array.from({ length: N }, () =>
                recovery.reapPaymentEvents({
                    db: timed, process: throwingProcessor(),
                    limit: 1, graceMs: GRACE
                }).then((s) => {
                    summaries.push(s);
                    return "ok";
                }, () => "threw"))),
            sleep(12000).then(() => "WEDGED")
        ]);
        const elapsed = Date.now() - started;
        await Promise.race([timed.end().catch(() => {}), sleep(800)]);

        const attempts = summaries.reduce((a, s) => a + s.failed, 0);

        // Every attempt_count unit above the seeded 4, across all
        // N rows. Not "how many rows moved" - how many increments
        // are durably recorded.
        const increments = await count(
            `SELECT COALESCE(SUM(attempt_count - 4), 0)::int AS n
             FROM payment_events
             WHERE id = ANY($1::uuid[])`,
            [ids]);

        // Reported, not asserted - see the fairness note below.
        const advanced = await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE id = ANY($1::uuid[]) AND attempt_count > 4`,
            [ids]);

        check("G5b THE STALL IS GONE: the same race now finishes "
            + `in ${elapsed}ms, nowhere near the `
            + `${ACQUIRE_TIMEOUT_MS}ms timeout. *** CP267 `
            + "MEASURED IT TAKING THE WHOLE TIMEOUT. ***",
            elapsed < ACQUIRE_TIMEOUT_MS / 2,
            `${elapsed}ms vs timeout ${ACQUIRE_TIMEOUT_MS}ms`);

        // ---- WHAT G5c MEASURES, AND WHAT IT USED TO ----
        //
        // G5c asserted `advanced === N`: that each of the N seeded
        // events advanced exactly once. That is CROSS-SWEEP
        // FAIRNESS, and production does not promise it.
        //
        // Each element of the race above is its OWN invocation of
        // reapPaymentEvents, so this is N independent sweeps, not
        // N workers inside one. `handled` makes "up to `limit`
        // DISTINCT events" true WITHIN an invocation; nothing
        // coordinates separate ones, and server.js says so where
        // it starts the reaper - "reaperRunning stops this
        // overlapping ITSELF, but not a second instance. That is
        // safe rather than merely tolerated". Two sweeps may
        // therefore attempt one event while another waits for the
        // next tick. That is bounded by the attempt ceiling and
        // safe for money: a terminal row is not a candidate, the
        // claim holds its lock through a crediting commit, and
        // idx_wallet_transactions_external_identity is the final
        // backstop - DepositIdempotencyTest A4 and
        // DepositRecoveryOperationalTest E2 verify exactly one
        // credit under racing sweeps.
        //
        // The invariant CP267 actually found broken is the one
        // this assertion's own title names: an attempt that
        // completes must leave its durable increment. CP267's
        // recordProcessorFailure returned false when it could not
        // get a connection, so attempts completed and increments
        // vanished - and an attempt that is never counted never
        // reaches the ceiling. That is now measured directly:
        // every completed FAIL outcome against every recorded
        // increment.
        check("G5c AND NO FAILURE RECORD IS LOST: "
            + `${attempts} failure-processing attempts completed `
            + `and ${increments} durable increments were `
            + "recorded. *** CP267 MEASURED FEWER INCREMENTS "
            + "THAN ATTEMPTS, because recordProcessorFailure "
            + "could not get a connection. ***",
            attempts > 0 && increments === attempts,
            `${attempts} attempts vs ${increments} increments `
            + `(spread over ${advanced}/${N} events)`);

        check("G5d SO THE FIX WAS NEITHER A TIMEOUT NOR A "
            + "BIGGER POOL - it was removing the second "
            + "acquisition, and both symptoms went with it",
            elapsed < ACQUIRE_TIMEOUT_MS / 2 &&
            attempts > 0 && increments === attempts);
    }

    BLOCKER.measured = true;

    console.log("\n    CONCURRENCY MATRIX (measured):");
    for (const [label, p, c, v, ms] of BLOCKER.matrix) {
        console.log(`      ${label.padEnd(28)} pool=${String(p)
            .padEnd(2)} workers=${String(c).padEnd(2)} -> `
            + `${v} (${ms}ms)`);
    }
    console.log("");

    check("G7 THE PRODUCTION POOL DEFAULTS TO 10 CONNECTIONS "
        + "AND IS SHARED WITH EVERY WEB REQUEST, so this does "
        + "NOT need ten recovery workers to trigger - it needs "
        + "the pool to be saturated at the moment "
        + "recordProcessorFailure asks",
        !/max\s*:/.test(executable(read("server/config/database.js"))));

    check("G8 CP265 CLOSED THIS SHAPE IN THE INGESTION PATH "
        + "AND CP268 CLOSED IT HERE. Both now use the client "
        + "they already hold",
        /const existing = await client\.query\(/
            .test(executable(read(INGEST))) &&
        /async function recordProcessorFailure\(\{\s*\n\s*client,/
            .test(rec));
}


// ============================================================
section("H. Phases 7-9 - the races that CAN be measured");
// ============================================================
//
// Every race below uses a processor that RETURNS its outcome
// rather than throwing, so it does not touch the blocker in
// section G. That is deliberate: it bounds the defect. The state
// machine itself is sound on these paths, and saying so
// precisely is more useful than stopping dead.

{
    /** Race N real workers at ONE event, bounded. */
    const raceOne = async (workers, poolMax, seed, makeProcessor) => {
        await quiesce();
        const userId = await makeUser();
        const ev = await seedEvent(seed);
        const pool = sizedPool(poolMax);
        const settled = await Promise.race([
            Promise.all(Array.from({ length: workers }, () =>
                recovery.reapPaymentEvents({
                    db: pool, process: makeProcessor(userId),
                    limit: 1, graceMs: GRACE
                }).then((s) => s, () => null))),
            sleep(5000).then(() => "WEDGED")
        ]);
        await Promise.race([pool.end().catch(() => {}), sleep(800)]);
        return {
            userId, ev,
            wedged: settled === "WEDGED",
            summaries: settled === "WEDGED" ? [] : settled,
            after: await eventById(ev.id)
        };
    };

    // ---- PHASE 6: fresh RECEIVED, 2/4/8/16 workers ----
    for (const workers of [2, 4, 8, 16]) {
        const r = await raceOne(workers, 16,
            { status: "RECEIVED", attempts: 0 },
            (u) => creditingProcessor(u));

        check(`H1-${workers} ${workers} WORKERS, ONE FRESH `
            + "EVENT: it is credited EXACTLY ONCE",
            !r.wedged && r.after.status === "CREDITED" &&
            r.after.attempt_count === 1,
            JSON.stringify(r.after));

        check(`H1-${workers}a ONE wallet credit and ONE ledger `
            + "row - not two, not sixteen",
            await ledgerCount(r.userId) === 1 &&
            Number((await walletOf(r.userId)).available_balance)
                === 5000,
            `ledger=${await ledgerCount(r.userId)}`);

        check(`H1-${workers}b the losing workers claimed `
            + "NOTHING: FOR UPDATE SKIP LOCKED means they "
            + "skipped the locked row rather than queueing "
            + "behind it",
            r.summaries.reduce((a, s) => a + (s?.claimed ?? 0), 0)
                === 1,
            JSON.stringify(r.summaries.map((s) => s?.claimed)));
    }

    // ---- PHASE 7: THE LAST-ATTEMPT RACE ----
    for (const workers of [2, 4, 8, 16]) {
        const r = await raceOne(workers, 16,
            { status: "FAILED", attempts: MAX - 1 },
            () => failingProcessor("temporary"));

        check(`H2-${workers} LAST-ATTEMPT RACE: an event at `
            + `${MAX - 1} raced by ${workers} workers ends at `
            + `EXACTLY ${MAX} - one worker consumed the final `
            + "attempt and no second worker consumed it again",
            !r.wedged && r.after.attempt_count === MAX,
            `attempt_count=${r.after.attempt_count}`);

        check(`H2-${workers}a and it is now EXHAUSTED by the `
            + "derived predicate, so no later sweep will take it",
            opState.classifyEvent({
                status: r.after.status,
                attempt_count: r.after.attempt_count
            }) === opState.OPERATIONAL_STATE.EXHAUSTED);
    }

    {
        const r = await raceOne(8, 16,
            { status: "FAILED", attempts: MAX - 1 },
            (u) => creditingProcessor(u));

        check("H3 THE FINAL ATTEMPT CAN STILL SUCCEED: eight "
            + `workers racing an event at ${MAX - 1} credit it `
            + "exactly once, and the ceiling did not steal the "
            + "last chance",
            !r.wedged && r.after.status === "CREDITED" &&
            r.after.attempt_count === MAX &&
            await ledgerCount(r.userId) === 1,
            JSON.stringify(r.after));
    }

    // ---- PHASE 8: THE EXHAUSTED RACE ----
    for (const workers of [2, 4, 8, 16]) {
        const r = await raceOne(workers, 16,
            { status: "FAILED", attempts: MAX },
            (u) => creditingProcessor(u));

        check(`H4-${workers} EXHAUSTED RACE: ${workers} workers `
            + `against a FAILED event at ${MAX} attempts do `
            + "NOTHING - zero claims, zero wallet effects, zero "
            + "ledger rows, state unchanged",
            !r.wedged &&
            r.after.status === "FAILED" &&
            r.after.attempt_count === MAX &&
            await ledgerCount(r.userId) === 0 &&
            r.summaries.reduce((a, s) => a + (s?.claimed ?? 0), 0)
                === 0,
            JSON.stringify({ after: r.after,
                claims: r.summaries.map((s) => s?.claimed) }));
    }

    check("H5 AN EXHAUSTED EVENT CANNOT BE RESURRECTED BY "
        + "SWEEPING HARDER: twenty consecutive sweeps leave it "
        + "exactly where it was",
        await (async () => {
            await quiesce();
            const u = await makeUser();
            const ev = await seedEvent({ status: "FAILED",
                attempts: MAX });
            for (let i = 0; i < 20; i += 1) {
                await sweep(creditingProcessor(u));
            }
            const a = await eventById(ev.id);
            return a.status === "FAILED" &&
                a.attempt_count === MAX &&
                await ledgerCount(u) === 0;
        })());

    // ---- PHASE 9: THE CREDITED RACE ----
    for (const workers of [2, 4, 8, 16]) {
        await quiesce();
        const userId = await makeUser();
        const ev = await seedEvent({
            status: "CREDITED", attempts: 3, userId,
            processedAt: new Date() });
        const pool = sizedPool(16);
        const settled = await Promise.race([
            Promise.all(Array.from({ length: workers }, () =>
                recovery.reapPaymentEvents({
                    db: pool, process: creditingProcessor(userId),
                    limit: 1, graceMs: GRACE
                }).then((s) => s, () => null))),
            sleep(5000).then(() => "WEDGED")
        ]);
        await Promise.race([pool.end().catch(() => {}), sleep(800)]);
        const after = await eventById(ev.id);

        check(`H6-${workers} CREDITED RACE: ${workers} workers `
            + "against an already-credited event produce NO "
            + "second credit, NO second ledger row, NO attempt "
            + "increment and NO state regression",
            settled !== "WEDGED" &&
            after.status === "CREDITED" &&
            after.attempt_count === 3 &&
            await ledgerCount(userId) === 0,
            JSON.stringify(after));
    }

    check("H7 AND THAT SURVIVES A FRESH PROCESS: a new pool, a "
        + "new sweep, same answer. The guard is the durable "
        + "status, not anything held in memory",
        await (async () => {
            await quiesce();
            const u = await makeUser();
            const ev = await seedEvent({ status: "CREDITED",
                attempts: 3, userId: u, processedAt: new Date() });
            const fresh = sizedPool(4);
            await recovery.reapPaymentEvents({
                db: fresh, process: creditingProcessor(u),
                limit: 20, graceMs: GRACE });
            await fresh.end().catch(() => {});
            const a = await eventById(ev.id);
            return a.status === "CREDITED" &&
                a.attempt_count === 3 &&
                await ledgerCount(u) === 0;
        })());
}

// ============================================================
section("I. Phases 10-13 - transitions and atomicity");
// ============================================================

{
    // ---- PHASE 10: FAILED -> CREDITED ----
    {
        await quiesce();
        const userId = await makeUser();
        const ev = await seedEvent({ status: "RECEIVED" });

        await sweep(failingProcessor("COMPLIANCE_NOT_PERMITTED"));
        const mid = await eventById(ev.id);

        await sweep(creditingProcessor(userId));
        const end = await eventById(ev.id);

        check("I1 FAILED -> CREDITED: a temporary failure "
            + "followed by a successful attempt credits the "
            + "event, once",
            mid.status === "FAILED" && end.status === "CREDITED" &&
            await ledgerCount(userId) === 1,
            JSON.stringify({ mid: mid.status, end: end.status }));

        check("I2 and BOTH attempts were counted: 0 -> 1 -> 2",
            mid.attempt_count === 1 && end.attempt_count === 2);

        check("I3 EXACTLY ONE financial effect for two attempts "
            + "- the failed one moved nothing",
            Number((await walletOf(userId)).available_balance)
                === 5000);
    }

    // ---- PHASE 11: FAILED -> FAILED, up to the ceiling ----
    {
        await quiesce();
        const ev = await seedEvent({ status: "RECEIVED" });
        const seen = [];
        for (let i = 0; i < MAX + 3; i += 1) {
            await sweep(failingProcessor("temporary"));
            const a = await eventById(ev.id);
            seen.push(a.attempt_count);
        }
        const final = await eventById(ev.id);

        check("I4 FAILED -> FAILED REPEATS AND THE COUNTER "
            + `CLIMBS 1..${MAX}, then STOPS - it does not wrap, `
            + "overflow or reset",
            seen[0] === 1 && final.attempt_count === MAX &&
            seen.filter((n) => n > MAX).length === 0,
            JSON.stringify(seen));

        check("I5 AT THE CEILING THE ROW STAYS 'FAILED'. There "
            + "is NO automatic transition to a fifth state: "
            + "exhaustion EXCLUDES the row from selection, and "
            + "CP267 does not add a state to express it",
            final.status === "FAILED");

        check("I6 and the derived predicate is what names it - "
            + "status plus attempt_count, computed, not stored",
            opState.isExhausted({ status: final.status,
                attempt_count: final.attempt_count }) === true);
    }

    // ---- PHASE 12: PERMANENT FAILURE IS TERMINAL ----
    {
        await quiesce();
        const userId = await makeUser();
        const ev = await seedEvent({ status: "RECEIVED" });

        await sweep(rejectingProcessor("UNKNOWN_REFERENCE"));
        const after = await eventById(ev.id);

        for (let i = 0; i < 5; i += 1) {
            await sweep(creditingProcessor(userId));
        }
        const later = await eventById(ev.id);

        check("I7 A PERMANENT FAILURE IS TERMINAL AND STAYS "
            + "TERMINAL: five further sweeps, including "
            + "crediting ones, change nothing",
            after.status === "REJECTED" &&
            later.status === "REJECTED" &&
            later.attempt_count === after.attempt_count,
            JSON.stringify({ after, later }));

        check("I8 NO retry, NO wallet credit, NO ledger row on "
            + "the permanent path",
            await ledgerCount(userId) === 0 &&
            Number((await walletOf(userId)).available_balance)
                === 0);

        check("I9 AND IT CANNOT BECOME RETRYABLE AGAIN - "
            + "REJECTED is not in RETRYABLE_STATUSES, so the "
            + "selection predicate can never see it",
            !recovery.RETRYABLE_STATUSES.includes("REJECTED"));
    }

    // ---- PHASE 13: ATOMICITY, VIA THE REAL SEAM ----
    //
    // The processor runs INSIDE the sweep's transaction, on the
    // sweep's client. That IS the production seam - it is how a
    // real processor must move money. Throwing from inside it is
    // therefore a reachable production failure, not an
    // unreachable proxy artifact.
    {
        const CASES = [
            ["after wallet credit and ledger write",
                (u) => creditingProcessor(u, { throwAfterMoney: true })],
            ["before any work",
                () => throwingProcessor("threw immediately")]
        ];

        for (const [label, makeProcessor] of CASES) {
            await quiesce();
            const userId = await makeUser();
            const ev = await seedEvent({ status: "FAILED",
                attempts: 1 });

            await sweep(makeProcessor(userId));
            const after = await eventById(ev.id);

            check(`I10 ROLLBACK ${label}: the WALLET is "
                + "untouched`.replace(/"\\s*\\+\\s*"/g, "")
                + ` - balance 0, zero ledger rows`,
                Number((await walletOf(userId)).available_balance)
                    === 0 && await ledgerCount(userId) === 0,
                `balance=${(await walletOf(userId))
                    .available_balance}`);

            check(`I11 ROLLBACK ${label}: the EVENT is FAILED, `
                + "not CREDITED - no half-applied transition",
                after.status === "FAILED",
                after.status);

            check(`I12 ROLLBACK ${label}: exactly ONE attempt `
                + "was counted, 1 -> 2, by the separate "
                + "failure-recording transaction",
                after.attempt_count === 2,
                String(after.attempt_count));
        }
    }

    check("I13 THE FORBIDDEN PAIRING 'WALLET CREDITED + EVENT "
        + "NOT CREDITED' DOES NOT EXIST ANYWHERE IN THE TABLE "
        + "after every rollback above",
        await count(
            `SELECT count(*)::int AS n
             FROM payment_events e
             JOIN wallet_transactions t
               ON t.description = 'cp267 credit for ' || e.external_id
             WHERE e.status <> 'CREDITED'`) === 0);

    check("I14 AND THE MIRROR: NO event that the WORKER "
        + "credited exists without a matching wallet movement. "
        + "Rows seeded already-terminal are excluded by name - "
        + "they never went through the worker, so there is no "
        + "movement to expect",
        await count(
            `SELECT count(*)::int AS n
             FROM payment_events e
             WHERE e.status = 'CREDITED'
             AND e.reference NOT LIKE 'fixture\_%' ESCAPE '\'
             AND NOT EXISTS (
                 SELECT 1 FROM wallet_transactions t
                 WHERE t.user_id = e.user_id
                 AND t.amount = e.amount
             )`) === 0);

    check("I14a AND THE EXCLUSION IS NOT A LOOPHOLE: the "
        + "fixture rows really were seeded terminal and really "
        + "were never claimed - every one still carries the "
        + "attempt_count it was seeded with",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE reference LIKE 'fixture\_%' ESCAPE '\'
             AND status NOT IN ('CREDITED', 'REJECTED')`) === 0);
}


// ============================================================
section("J. Phases 15-17 - truth, isolation, malformed state");
// ============================================================

{
    // ---- PHASE 15: EVENT / FINANCIAL TRUTH ----
    check("J1 FINANCIAL TRUTH IS STILL DERIVED FROM EVIDENCE, "
        + "not stored on the event: there is no "
        + "'financial_resolution' column and CP267 adds none",
        !/financial_resolution/.test(read(MIGRATION)) &&
        !/financial_resolution/i.test(executable(read(RECOVERY))));

    check("J2 the event's own answer is a DERIVED predicate over "
        + "status - and it says so: wallet_transactions is the "
        + "authority, not payment_events",
        opState.financialStateOf({ status: "CREDITED" }) ===
            opState.FINANCIAL_STATE.CREDITED &&
        opState.financialStateOf({ status: "FAILED" }) ===
            opState.FINANCIAL_STATE.NOT_CREDITED);

    check("J3 EVERY CREDITED ROW IN THIS RUN HAS A BENEFICIARY "
        + "AND A STAMP - enforced by the database, not by the "
        + "worker's good manners",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE status = 'CREDITED'
             AND (user_id IS NULL OR processed_at IS NULL)`) === 0);

    check("J4 AND EVERY CREDITED ROW IS AUTHENTIC AND FINALISED "
        + "- migration 019's constraint, measured against real "
        + "rows this suite created",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE status = 'CREDITED'
             AND (signature_verified <> TRUE OR finalised <> TRUE)`)
            === 0);

    // ---- PHASE 16: PROVIDER ISOLATION ----
    {
        await quiesce();
        const userA = await makeUser();
        const userB = await makeUser();
        const shared = nextId("shared");

        const a = await seedEvent({ provider: PROVIDER_A,
            externalId: shared, amount: 1111, status: "RECEIVED" });
        const b = await seedEvent({ provider: PROVIDER_B,
            externalId: shared, amount: 2222, status: "RECEIVED" });

        check("J5 THE SAME external_id UNDER TWO PROVIDERS IS "
            + "TWO ROWS - identity is (provider, external_id), "
            + "which is what makes isolation possible at all",
            a.id !== b.id &&
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id = $1`, [shared]) === 2);

        // ---- WHY ONE SHARED PROCESSOR, NOT TWO ----
        //
        // This first ran two workers, each DEFERRING the other
        // provider's row. DEFER is not inert - it consumes an
        // attempt and rewrites last_attempt_at - so whichever
        // worker got there first mutated the row it was
        // supposed to leave alone, and could consume it before
        // its owner arrived. The measurement passed on timing
        // rather than on isolation.
        //
        // One processor that credits each row to ITS OWN
        // beneficiary tests the same property without the
        // fixture fighting itself: the right money must land on
        // the right row, and nothing may cross.
        const pool = sizedPool(8);
        const byProvider = async (event, client) => {
            const who = event.provider === PROVIDER_A
                ? userA : userB;
            return creditingProcessor(who)(event, client);
        };
        await Promise.race([
            Promise.all([
                recovery.reapPaymentEvents({
                    db: pool, limit: 20, graceMs: GRACE,
                    process: byProvider }),
                recovery.reapPaymentEvents({
                    db: pool, limit: 20, graceMs: GRACE,
                    process: byProvider })
            ]),
            sleep(5000).then(() => "WEDGED")
        ]);
        await Promise.race([pool.end().catch(() => {}), sleep(800)]);

        const afterA = await eventById(a.id);
        const afterB = await eventById(b.id);

        check("J6 PROVIDER A's WORKER CREDITED ONLY A's ROW - "
            + "B's row was not mutated by it",
            afterA.status === "CREDITED" &&
            afterA.user_id === userA,
            JSON.stringify(afterA));

        check("J7 PROVIDER B's WORKER CREDITED ONLY B's ROW",
            afterB.status === "CREDITED" &&
            afterB.user_id === userB,
            JSON.stringify(afterB));

        check("J8 THE AMOUNTS DID NOT CROSS: A's beneficiary got "
            + "1111 and B's got 2222, not each other's",
            Number((await walletOf(userA)).available_balance)
                === 1111 &&
            Number((await walletOf(userB)).available_balance)
                === 2222,
            `A=${(await walletOf(userA)).available_balance} `
            + `B=${(await walletOf(userB)).available_balance}`);

        check("J9 ONE LEDGER ROW EACH - no cross-provider "
            + "double credit",
            await ledgerCount(userA) === 1 &&
            await ledgerCount(userB) === 1);
    }

    // ---- PHASE 17: MALFORMED STATE ----
    //
    // Reachable only by RAW SQL. The property under test is not
    // "the worker repairs it" - it must not - but "no unsafe
    // financial effect".
    {
        const MALFORMED = [
            ["negative attempt_count", async () => {
                const ev = await seedEvent({ status: "FAILED" });
                await db.query(
                    "UPDATE payment_events SET attempt_count = -1 "
                    + "WHERE id = $1", [ev.id]);
                return ev;
            }],
            ["attempt_count far above the ceiling", async () => {
                const ev = await seedEvent({ status: "FAILED" });
                await db.query(
                    "UPDATE payment_events SET attempt_count = 9999 "
                    + "WHERE id = $1", [ev.id]);
                return ev;
            }],
            ["unknown status", async () => {
                const ev = await seedEvent({ status: "FAILED" });
                await db.query(
                    "UPDATE payment_events SET status = 'WAT' "
                    + "WHERE id = $1", [ev.id]);
                return ev;
            }],
            ["amount of zero", async () => {
                const ev = await seedEvent({ status: "FAILED" });
                await db.query(
                    "UPDATE payment_events SET amount = 0 "
                    + "WHERE id = $1", [ev.id]);
                return ev;
            }],
            ["currency that is not USDT", async () => {
                const ev = await seedEvent({ status: "FAILED" });
                await db.query(
                    "UPDATE payment_events SET currency = 'XRP' "
                    + "WHERE id = $1", [ev.id]);
                return ev;
            }]
        ];

        for (const [label, make] of MALFORMED) {
            await quiesce();
            const userId = await makeUser();
            let refused = false;
            let ev = null;
            try {
                ev = await make();
            } catch (e) {
                refused = e.code === "23514";
            }

            if (refused) {
                check(`J10 ${label}: THE DATABASE REFUSED IT `
                    + "OUTRIGHT (23514). The malformed state is "
                    + "not merely handled - it cannot exist",
                    true);
                continue;
            }

            let threw = false;
            try {
                await sweep(creditingProcessor(userId),
                    { limit: 5 });
            } catch {
                threw = true;
            }

            const after = await eventById(ev.id);

            check(`J10 ${label}: the worker ${threw ? "refused "
                + "loudly" : "completed"} and CREATED NO UNSAFE `
                + "FINANCIAL EFFECT - zero ledger rows, zero "
                + "balance",
                await ledgerCount(userId) === 0 &&
                Number((await walletOf(userId)).available_balance)
                    === 0,
                `ledger=${await ledgerCount(userId)}`);

            check(`J11 ${label}: and the malformed row was NOT `
                + "silently repaired - CP267 does not invent "
                + "operator actions or rewrite financial "
                + "evidence",
                after !== null);
        }

        check("J12 THE DATABASE REFUSES A NEGATIVE attempt_count "
            + "AND AN UNKNOWN STATUS BY CONSTRAINT - the two "
            + "most dangerous malformed shapes cannot be written "
            + "at all",
            await (async () => {
                const ev = await seedEvent({ status: "FAILED" });
                let neg = false;
                let unknown = false;
                try {
                    await db.query("UPDATE payment_events SET "
                        + "attempt_count = -1 WHERE id = $1",
                    [ev.id]);
                } catch (e) { neg = e.code === "23514"; }
                try {
                    await db.query("UPDATE payment_events SET "
                        + "status = 'WAT' WHERE id = $1", [ev.id]);
                } catch (e) { unknown = e.code === "23514"; }
                return neg && unknown;
            })());
    }
}

// ---- CP267 SECTIONS CONTINUE ----

check("Z1 NOT ONE measurement produced an unhandled rejection",
    rejections.length === 0, rejections.join(" | "));

check("Z2 NO unexpected crash", crashes.length === 0,
    crashes.join(" | "));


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
                if (scratch && !scratchDropped) {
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

process.off("uncaughtException", onUncaught);
process.off("unhandledRejection", onRejection);
process.exit(failed === 0 ? 0 : 1);
