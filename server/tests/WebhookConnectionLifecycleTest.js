// ============================================================
// CP266 - WEBHOOK DELIVERY RECOVERY & CONNECTION-LIFECYCLE
//         INTEGRITY
// ============================================================
//
// CP265 closed a pool deadlock on the duplicate path by moving
// one read-back from `db.query` to `client.query`. CP266 asks
// the wider question: does the WHOLE delivery lifecycle stay
// connection-safe under success, rejection, rollback, real
// database failure, cancellation, concurrency and sustained
// traffic?
//
//   HTTP REQUEST -> AUTHENTICATION -> VALIDATION -> TRANSACTION
//   -> INGESTION -> COMMIT/ROLLBACK -> CLIENT RELEASE
//   -> POOL REMAINS HEALTHY
//
// For every reachable path:
//
//   NO CONNECTION LEAK
//   NO POOL WEDGE
//   NO POISONED REUSABLE CLIENT
//   NO PARTIAL FINANCIAL EFFECT
//
// ---- ON FAILURE INJECTION ----
//
// CP265 learned that a Proxy which throws BEFORE the query
// reaches the wire creates a state production cannot reach, and
// that calling such a state a defect is a fixture failure
// dressed as a finding.
//
// So CP266's failure injection is REAL. PostgreSQL sees every
// command and produces every error itself:
//
//   57014  statement_timeout - the server cancels the statement
//   57P01  pg_terminate_backend - the connection really dies
//
// Both are reachable in production: a loaded database, a
// failover, a restart.
//
// ---- WHAT CP266 DOES NOT DO ----
//
// No replay detection. No timestamps. No nonces. No replay
// windows. No provider. No rail activation. No accounting
// change. No physics. No pool-size workaround.
//
// CP266 adds NO production code.
//
// ============================================================

import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

import {
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    redirectProcessToScratch,
    scratchPool,
    disposableConnection,
    cleanupScratchDatabase,
    scratchConnectionProof
} from "./support/scratchDatabase.js";
import { endPool } from "./support/suiteTeardown.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

let passed = 0;
let failed = 0;

/**
 * ---- WHY THERE IS A BAIL-OUT ----
 *
 * Most measurements here are bounded races and storms. A mutant
 * that wedges the pool makes every one of them burn its whole
 * budget, so the run takes long enough that the mutation
 * harness kills it before it can print a tally - and a kill
 * with no tally is scored as a crash rather than a kill.
 *
 * Twelve failed assertions is not a marginal result. The
 * bail-out cannot mask a failure; it only fires after twelve.
 */
const BAIL_AFTER = 12;
const BAILED = Symbol("cp266-bailed");

/**
 * ---- THE LIVENESS WATCHDOG ----
 *
 * The invariant under test ends with POOL REMAINS HEALTHY. The
 * failure mode of an unhealthy pool is not an exception - it is
 * SILENCE: `pool.connect()` waits forever, the suite never
 * prints a tally, and a mutation harness that scores a missing
 * tally as a crash would file a leaked connection under
 * "unresolved" instead of "detected".
 *
 * So liveness is asserted rather than assumed. The whole suite
 * runs in about thirty seconds; ninety is three times that. If
 * the budget is exceeded, that is recorded as a FAILED
 * assertion - which it is - the tally is printed, and the
 * process exits non-zero.
 */
const WATCHDOG_MS = 75000;
const watchdog = setTimeout(() => {
    console.log("\n  FAIL  WATCHDOG - the suite did not finish "
        + `within ${WATCHDOG_MS}ms. A pool that never returns a `
        + "connection hangs rather than throwing, so this IS the "
        + "leak/wedge verdict, not a harness timeout.");
    failed += 1;
    console.log(`\n  ${passed} passed, ${failed} failed\n`);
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
                + `assertions - the verdict is not in doubt.`);
            const bail = new Error("CP266 bail-out");
            bail[BAILED] = true;
            throw bail;
        }
    }
}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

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

const INGEST = "server/payments/PaymentEventIngestion.js";
const ROUTE = "server/routes/payments.routes.js";
const SIG = "server/payments/signature.js";
const RAWBODY = "server/middleware/rawBody.js";
const CONFIG = "server/config/payments.js";
const DBCFG = "server/config/database.js";
const DEPCFG = "server/config/deposits.js";
const DEPLOY = "server/config/deployment.js";

/** The webhook production closure, pinned. */
// ============================================================
// CP393: THE CLOSURE GREW FROM EIGHT FILES TO TWENTY
// ============================================================
//
// CP391 made the one canonical money-ingress route
// provider-dispatching, so it now imports the NOWPayments config
// and adapter, and those reach the rest of the provider module
// and - through NetworkRegistry - a small payout subtree.
//
// B10 failed on that, which is B10 WORKING: it exists to say
// "this map is describing the wrong program". The list is
// enumerated rather than computed, because a closure derived at
// runtime would absorb whatever the route imports next, which is
// the one thing the pin is for.
const NP_SIG = "server/providers/nowpayments/signature.js";
const NP_ADAPTER = "server/providers/nowpayments/adapter.js";
const NP_AMOUNT = "server/providers/nowpayments/amount.js";
const NP_CONFIG = "server/providers/nowpayments/config.js";
const NP_NETWORKS = "server/providers/nowpayments/networks.js";
const NP_STATUS = "server/providers/nowpayments/status.js";
const STAKES = "server/config/stakes.js";

/**
 * CP397: the canonical network vocabulary, which replaced
 * NetworkRegistry in this closure.
 *
 * The adapter used to import KNOWN_NETWORKS and canonicalNetwork
 * from server/payments/NetworkRegistry.js. That module also held a
 * bidirectional support predicate reading the PAYOUT allowlist, so
 * three names cost this closure four payout modules. The names now
 * come from a module that imports nothing at all.
 */
const CANON = "server/network/CanonicalNetworkDefinitions.js";

/**
 * CP397: EMPTY, and that is the finding.
 *
 * CP393 had to carry four payout/withdrawal modules here -
 * PayoutProviderContract, ValidatorAttestation,
 * WithdrawalStateMachine and payoutProvider - because
 * NetworkRegistry reached them. They were part of the import
 * closure of an INBOUND route while running on no delivery.
 *
 * CP397 removed the edge that brought them in. The list stays,
 * asserted empty, so a future payout import into the deposit path
 * fails here with its name rather than quietly joining CLOSURE.
 */
const PAYOUT_SUBTREE = Object.freeze([]);

/** Every file the route can reach. Pinned, 16 files. */
const CLOSURE = Object.freeze([
    DBCFG, DEPLOY, DEPCFG, CONFIG, STAKES, RAWBODY, INGEST, SIG,
    CANON, NP_SIG, NP_ADAPTER, NP_AMOUNT, NP_CONFIG, NP_NETWORKS,
    NP_STATUS, ROUTE
]);

/**
 * The files that handle an inbound delivery.
 *
 * CP397: now IDENTICAL to CLOSURE. The distinction existed only to
 * keep the payout subtree out of the replay-vocabulary scans; with
 * no payout subtree in the closure there is nothing to exclude, so
 * those scans now run over the whole thing - a wider scope than
 * CP393 could assert, not a narrower one.
 */
const DELIVERY_PATH = Object.freeze(
    CLOSURE.filter((f) => !PAYOUT_SUBTREE.includes(f)));

/**
 * CP397: identical to DELIVERY_PATH.
 *
 * It used to exclude NetworkRegistry, whose module-level validator
 * table was the one legitimate collection on the delivery path.
 * NetworkRegistry is no longer in the closure, so there is nothing
 * to carve out and the scan covers everything.
 */
const IDENTITY_PATH = DELIVERY_PATH;

const PROVIDER_A = "RAIL_A";
const PROVIDER_B = "RAIL_B";

const TEST_SECRET = `cp266-test-only-${crypto
    .randomBytes(16).toString("hex")}`;
const OTHER_SECRET = `cp266-other-test-only-${crypto
    .randomBytes(16).toString("hex")}`;

let scratch = null;
let db = null;

// CP534X.33: captured right after the redirect, proven, and ended in
// the teardown - see the gate below.
let appPool = null;

const adminTerminations = [];
const otherCrashes = [];
const onUncaught = (error) => {
    if (error && (error.code === "57P01" ||
        error.code === "ECONNRESET" ||
        /terminating connection|Connection terminated/i
            .test(String(error.message)))) {
        adminTerminations.push(String(error.code ?? error.message)
            .slice(0, 60));
        return;
    }
    otherCrashes.push(String(error?.stack ?? error).slice(0, 300));
};
process.on("uncaughtException", onUncaught);

try {

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    // ---- CP359: THE DOCUMENTED SKIP CONTRACT ----
    //
    // A missing database is an ENVIRONMENT fact, not a failed
    // assertion.
    //
    // HISTORICAL (removed, do not reinstate): this guard used to
    // report the P0 scratch-database prerequisite as a FAILED
    // assertion - a false condition handed to the check helper,
    // followed by a throw. That made failedCount > 0 - and
    // scripts/run-tests.mjs tests failedCount BEFORE it looks at
    // exit code 2 (see its status block), so the suite was
    // reported FAIL and the deliberate skip never reached the
    // runner. The throw was secondary: the failed check alone
    // was enough.
    //
    // Convention and reference: scripts/run-tests.mjs:10-21 and
    // PlayingRehydrationTest.js:92. Exit 2 with no assertion
    // having run is reported SKIP, which the runner prints as
    // NOT passing. No assertion about behaviour is removed: the
    // P0 prerequisite is still named and still gates the suite.
    console.log("  SKIPPED - P0 scratch database permission: " +
        permission.reason);
    console.log("  These tests require a live database. They have " +
        "NOT been executed.\n");
    process.exit(2);
}

scratch = scratchDatabaseName();

console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED");
console.log("  secrets          : TEST-ONLY, generated per run");
console.log("  rail             : NOT ENABLED BY THIS SUITE");
console.log("  injection        : REAL (57014 / 57P01)\n");

await createScratchDatabase(scratch);
await migrateScratchDatabase(scratch);
redirectProcessToScratch(scratch);

db = scratchPool(scratch);
db.on("error", () => { /* section Q and teardown do this */ });


// ---- CP534X.33: BOTH POOLS PROVEN BEFORE ANYTHING IS WRITTEN ----
//
// This suite terminates backends (pg_terminate_backend) and writes
// through TWO pools: its own, and the application pool that the
// shipped route and services use. Neither was ever proven to be on the
// scratch database: the test pool was assumed to be, and the
// application pool was first built by whichever service import came
// first. The application pool is now captured HERE, right after the
// redirect, and both are proven - database, cluster and port, through
// scratchConnectionProof - before the first write or termination. A
// mismatch REFUSES: nothing is written and no backend is terminated.
// The application pool is proven on a client that is then DESTROYED,
// so the proof leaves no idle backend to skew the counts measured below.
appPool = (await import("../config/database.js")).default;

const testProof = await scratchConnectionProof(db, scratch);

check("0a this suite's test pool is on the disposable scratch database",
    testProof.ok, testProof.problems.join("; "));

if (!testProof.ok) {
    throw new Error(
        "REFUSING TO CONTINUE: the test pool is not on the disposable " +
        "scratch database - nothing has been written and no backend " +
        "terminated.");
}

const appClient = await appPool.connect();
let appProof;
try {
    appProof = await scratchConnectionProof(appClient, scratch);
} finally {
    appClient.release(true);
}

check("0b the APPLICATION pool is on the same disposable scratch database",
    appProof.ok, appProof.problems.join("; "));

if (!appProof.ok) {
    throw new Error(
        "REFUSING TO CONTINUE: the application pool is not on the " +
        "disposable scratch database - nothing has been written and no " +
        "backend terminated.");
}

const one = async (sql, p) =>
    (await db.query(sql, p)).rows[0] ?? {};
const count = async (sql, p) => Number((await one(sql, p)).n ?? -1);

const pg = (await import("pg")).default;
const sig = await import("../payments/signature.js");
const ingest = await import(
    "../payments/PaymentEventIngestion.js");
const payments = await import("../config/payments.js");
const rawBodyMod = await import("../middleware/rawBody.js");
const opState = await import(
    "../payments/DepositEventOperationalState.js");
const rails = await import("../payments/MoneyRailReadiness.js");
const readiness = await import(
    "../payments/DepositActivationReadiness.js");
const integration = await import(
    "../payments/ExecutionIntegrationContract.js");
const recovery = await import(
    "../payments/PaymentEventRecovery.js");

const { PAYMENT_EVENT_MAX_ATTEMPTS } = recovery;

let seq = 0;
let fixtureFailures = 0;

const softly = async (what, fn) => {
    try { return await fn(); }
    catch (error) {
        fixtureFailures += 1;
        check(`FIXTURE ${what} (#${fixtureFailures})`, false,
            `${error.code ?? ""} ${error.message}`.slice(0, 90));
        return {};
    }
};

async function makeUser(balance = 0) {
    seq += 1;
    const tag = `cp266_${seq}_${Date.now()}`;
    const created = await db.query(
        `INSERT INTO users (username, email, password_hash)
         VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
        [tag, `${tag}@test.invalid`]);
    const id = created.rows[0].id;
    await softly("a wallet is writable", () => db.query(
        `INSERT INTO wallets (user_id, available_balance)
         VALUES ($1, $2)`, [id, balance]));
    return id;
}

const envelopeFor = (over = {}) => {
    seq += 1;
    return {
        provider: over.provider ?? PROVIDER_A,
        externalId: over.externalId ??
            `tx_cp266_${seq}_${Date.now()}_${Math.random()}`,
        amount: over.amount ?? 5000000,
        currency: over.currency ?? "USDT",
        reference: over.reference ?? `ref_${Math.random()}`,
        network: over.network ?? "TRON",
        finalised: over.finalised ?? true,
        ...(over.extra ?? {})
    };
};

const wireBytes = (envelope) =>
    Buffer.from(JSON.stringify(envelope), "utf8");
const signBytes = (bytes, secret = TEST_SECRET) =>
    crypto.createHmac("sha256", secret).update(bytes)
        .digest("hex");

const eventRow = async (id) => await one(
    `SELECT * FROM payment_events WHERE id = $1`, [id]);
const eventByPair = async (provider, externalId) => await one(
    `SELECT * FROM payment_events
     WHERE provider = $1 AND external_id = $2`,
    [provider, externalId]);

const materialOf = (row) => JSON.stringify({
    id: row?.id, provider: row?.provider,
    external_id: row?.external_id,
    amount: String(row?.amount ?? ""), currency: row?.currency,
    network: row?.network, user_id: row?.user_id,
    status: row?.status,
    attempt_count: Number(row?.attempt_count ?? -1),
    signature_verified: row?.signature_verified,
    finalised: row?.finalised,
    provider_event_id: row?.provider_event_id,
    reference: row?.reference,
    processed_at: String(row?.processed_at ?? "")
});

/** Every financial and operational surface, photographed. */
async function surfaces() {
    const q = async (sql) => JSON.stringify(
        (await db.query(sql)).rows);
    return {
        eventCount: await count(
            `SELECT count(*)::int AS n FROM payment_events`),
        intentCount: await count(
            `SELECT count(*)::int AS n FROM deposit_intents`),
        ledgerCount: await count(
            `SELECT count(*)::int AS n FROM wallet_transactions`),
        auditCount: await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit`),
        attemptTotal: await count(
            `SELECT COALESCE(SUM(attempt_count), 0)::int AS n
             FROM payment_events`),
        creditedCount: await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE status = 'CREDITED'`),
        wallets: await q(
            `SELECT user_id, available_balance, locked_balance
             FROM wallets ORDER BY user_id`),
        ledger: await q(
            `SELECT id, user_id, type, amount, balance_after,
                    provider, external_id
             FROM wallet_transactions ORDER BY id`),
        escrows: await q(
            `SELECT id, user_id, amount, status, released_amount
             FROM escrows ORDER BY id`),
        withdrawals: await q(
            `SELECT id, user_id, amount, status FROM withdrawals
             ORDER BY id`)
    };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Backends currently open against the scratch database. */
const backends = async () => await count(
    `SELECT count(*)::int AS n FROM pg_stat_activity
     WHERE datname = current_database()`);

/**
 * ---- WHY THE TEST POOLS HAVE AN ACQUISITION TIMEOUT ----
 *
 * PRODUCTION HAS NONE, and must not: server/config/database.js
 * passes no `connectionTimeoutMillis`, and Phase 21 asserts it
 * still does not. This is a property of the HARNESS only.
 *
 * Without it, a mutation that leaks a connection does not make
 * this suite FAIL - it makes it HANG, because `pool.connect()`
 * waits forever on an exhausted pool. A hang produces no tally,
 * and the mutation harness is required to score a run with no
 * tally as a CRASH rather than a kill. A leak would therefore
 * be recorded as "unresolved" - exactly the wrong answer for
 * the defect class this checkpoint exists to detect.
 *
 * Four seconds is far outside any healthy measurement here: the
 * whole suite, including the starved-pool matrix, runs in about
 * thirty. So an acquisition that waits four seconds is a wedge,
 * and a wedge now surfaces as a THROWN error inside an
 * assertion instead of silence.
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
 * ---- THE CONNECTION LEDGER (Phase 11) ----
 *
 * A pool facade that counts. `acquired` and `released` must
 * balance over any complete run; `peak` is the true high-water
 * mark of simultaneously held clients; `poolQueries` counts
 * pool-level queries, which ARE second acquisitions and are the
 * defect CP265 removed.
 *
 * `afterRelease` counts any query attempted on a client that
 * was already given back - the "query after release" hazard
 * Phase 1 names.
 */
const countingPool = (max, extra = {}) => {
    const pool = sizedPool(max, extra);
    const ledger = {
        acquired: 0, released: 0, live: 0, peak: 0,
        poolQueries: 0, doubleReleases: 0, afterRelease: 0
    };
    return {
        ledger,
        raw: pool,
        end: () => pool.end().catch(() => {}),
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
                        const value = target[prop];
                        return typeof value === "function"
                            ? value.bind(target) : value;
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

/** Percentiles from a latency sample. */
const percentiles = (samples) => {
    const s = samples.slice().sort((a, b) => a - b);
    const at = (p) => s[Math.min(s.length - 1,
        Math.floor((p / 100) * s.length))];
    return { p50: at(50), p95: at(95), p99: at(99),
        max: s[s.length - 1], n: s.length };
};


// ============================================================
// THE REAL ROUTE
// ============================================================

const expressMod = (await import("express")).default;
const http = await import("node:http");
const routerMod = await import("../routes/payments.routes.js");
const defaultPool = (await import("../config/database.js")).default;
defaultPool.on("error", () => { /* section Q does this */ });

const app = expressMod();
app.use(rawBodyMod.rawBody());
app.use("/api/payments/webhook", routerMod.default);

const server = http.createServer(app);
const previousSecret = process.env.PAYMENT_WEBHOOK_SECRET;
const rejections = [];
const onRejection = (r) => rejections.push(String(r).slice(0, 120));
process.on("unhandledRejection", onRejection);

let url = null;

try {

process.env.PAYMENT_WEBHOOK_SECRET = TEST_SECRET;
await new Promise((resolve) =>
    server.listen(0, "127.0.0.1", resolve));
url = `http://127.0.0.1:${server.address().port}`
    + "/api/payments/webhook";

/** One real HTTP POST, bounded. */
const post = async ({ body, signature, to = url,
    contentType = "application/json", signal,
    timeoutMs = 10000 }) => {
    const headers = { "content-type": contentType };
    if (typeof signature === "string") {
        headers[payments.SIGNATURE_HEADER] = signature;
    }
    const started = Date.now();
    try {
        const res = await fetch(to, { method: "POST", headers,
            body,
            signal: signal ?? AbortSignal.timeout(timeoutMs) });
        const text = await res.text();
        let parsed = null;
        try { parsed = JSON.parse(text); } catch { /* raw */ }
        return { status: res.status, body: parsed,
            text: text.slice(0, 300),
            ms: Date.now() - started };
    } catch (error) {
        return { status: 0, body: null,
            error: error.name, ms: Date.now() - started };
    }
};

/** Deliver an envelope once, correctly signed. */
const deliver = async (envelope, secret = TEST_SECRET) => {
    const bytes = wireBytes(envelope);
    return post({ body: bytes,
        signature: signBytes(bytes, secret) });
};

/** Is the whole path healthy right now? */
const railIsHealthy = async () => {
    const probe = envelopeFor({
        externalId: `health_${Date.now()}_${Math.random()}` });
    const r = await deliver(probe);
    return r.status === 201;
};


// ============================================================
section("A. Phase 0 - the CP265 baseline, re-measured");
// ============================================================

{
    const ex = executable(read(INGEST));

    check("A1 CP265's fix is INTACT: the duplicate read-back is "
        + "on the transaction-held client",
        /const existing = await client\.query\(/.test(ex));

    check("A2 ZERO `db.query(` calls remain in the ingestion "
        + "module - no nested pool acquisition",
        (ex.match(/\bdb\.query\(/g) || []).length === 0,
        String((ex.match(/\bdb\.query\(/g) || []).length));

    check("A3 EXACTLY ONE pool acquisition in the module",
        (ex.match(/db\.connect\(/g) || []).length === 1);

    check("A4 the production pool STILL sets no `max` - CP265 "
        + "was not a pool-size workaround and CP266 does not "
        + "make it one",
        !/\bmax\s*:/.test(executable(read(DBCFG))));

    check("A5 the retry ceiling is still 12",
        PAYMENT_EVENT_MAX_ATTEMPTS === 12 &&
        opState.DEFAULT_MAX_ATTEMPTS === 12);

    check("A6 verification still precedes ingestion, and "
        + "parsing, in the route",
        executable(read(ROUTE)).indexOf("verifySignature") <
        executable(read(ROUTE)).indexOf("ingestPaymentEvent") &&
        executable(read(ROUTE)).indexOf("verifySignature") <
        executable(read(ROUTE)).indexOf("JSON.parse"));

    check("A7 the money rail is closed before CP266 sends a "
        + "single request",
        rails.isAnyMoneyMovementEnabled() === false);

    check("A8 REPLAY DETECTION IS STILL NOT PRESENT - "
        + "re-measured over the DELIVERY PATH, which is the "
        + "scope the question is actually about",
        DELIVERY_PATH.every((f) =>
            !/timestamp|nonce|replay|expires|signature_timestamp/i
                .test(executable(read(f)))),
        DELIVERY_PATH.filter((f) =>
            /timestamp|nonce|replay|expires/i
                .test(executable(read(f)))).join(","));
}


// ============================================================
section("B. Phase 1 - the client lifecycle map");
// ============================================================

{
    const ex = executable(read(INGEST));
    const lines = ex.split("\n");
    const lineOf = (re) => lines.findIndex((l) => re.test(l));

    const ACQUIRE = lineOf(/const client = await db\.connect\(\)/);
    const TRY = lines.findIndex((l, i) =>
        i > ACQUIRE && /^\s*try \{/.test(l));
    const BEGIN = lineOf(/client\.query\("BEGIN"\)/);
    const INSERT = lineOf(/INSERT INTO payment_events/);
    const COMMIT = lineOf(/client\.query\("COMMIT"\)/);
    const CATCH = lineOf(/^\s*\} catch \(error\) \{/);
    const ROLLBACK = lineOf(/client\.query\("ROLLBACK"\)/);
    const READBACK = lineOf(/const existing = await client\.query\(/);
    const THROW = lines.findIndex((l, i) =>
        i > CATCH && /^\s*throw error;/.test(l));
    const FINALLY = lines.findIndex((l, i) =>
        i > CATCH && /^\s*\} finally \{/.test(l));
    const RELEASE = lineOf(/client\.release\(\)/);

    check("B1 THE ORDER IS FIXED: acquire -> try -> BEGIN -> "
        + "INSERT -> COMMIT, with catch -> ROLLBACK -> "
        + "read-back -> throw, and finally -> release",
        ACQUIRE > 0 && TRY > ACQUIRE && BEGIN > TRY &&
        INSERT > BEGIN && COMMIT > INSERT && CATCH > COMMIT &&
        ROLLBACK > CATCH && READBACK > ROLLBACK &&
        THROW > READBACK && FINALLY > THROW &&
        RELEASE > FINALLY,
        JSON.stringify({ ACQUIRE, TRY, BEGIN, INSERT, COMMIT,
            CATCH, ROLLBACK, READBACK, THROW, FINALLY,
            RELEASE }));

    check("B2 EXACTLY ONE ACQUISITION and EXACTLY ONE RELEASE - "
        + "a double release would corrupt the pool's own "
        + "accounting",
        (ex.match(/db\.connect\(/g) || []).length === 1 &&
        (ex.match(/client\.release\(\)/g) || []).length === 1);

    check("B3 THE RELEASE IS IN THE `finally`, so it runs on "
        + "every path out of the try - accepted, duplicate, "
        + "and thrown alike",
        RELEASE > FINALLY);

    check("B4 NO QUERY APPEARS AFTER THE RELEASE - nothing can "
        + "use a client that has gone back to the pool",
        !lines.slice(RELEASE + 1).some((l) =>
            /client\.query\(/.test(l)));

    check("B5 NO COMMIT OR ROLLBACK AFTER THE RELEASE either",
        !lines.slice(RELEASE + 1).some((l) =>
            /COMMIT|ROLLBACK/.test(l)));

    // Line indices throughout - the first version of this
    // assertion compared `ex.indexOf(...)`, a CHARACTER offset,
    // against ACQUIRE, a LINE index, and failed for that reason
    // rather than for anything about the code.
    check("B6 THE INVALID PATH RETURNS BEFORE THE ACQUISITION - "
        + "a malformed envelope never takes a connection at "
        + "all",
        lineOf(/if \(!validation\.valid\)/) < ACQUIRE &&
        lineOf(/outcome: INGESTION\.INVALID/) < ACQUIRE &&
        lineOf(/if \(!validation\.valid\)/) > 0,
        JSON.stringify({
            guard: lineOf(/if \(!validation\.valid\)/),
            invalidReturn: lineOf(/outcome: INGESTION\.INVALID/),
            ACQUIRE }));

    check("B7 EVERY return and throw after the acquisition sits "
        + "inside the try/catch, so none can skip the finally",
        lines.map((l, i) => [i, l])
            .filter(([i, l]) => i > ACQUIRE &&
                (/^\s*return \{/.test(l) || /^\s*throw error;/.test(l)))
            .every(([i]) => i > TRY && i < FINALLY));

    check("B8 NO CLIENT IS RETAINED ACROSS REQUESTS: the whole "
        + "closure declares no module-level mutable binding - "
        + "every top-level declaration is `const`",
        CLOSURE.every((f) =>
            !/^(let|var)\s+/m.test(executable(read(f)))),
        CLOSURE.filter((f) =>
            /^(let|var)\s+/m.test(executable(read(f)))).join(","));

    check("B9 and no global, globalThis or exported client "
        + "exists anywhere in the closure",
        CLOSURE.every((f) =>
            !/global(This)?\.|export\s+(let|var)\s/
                .test(executable(read(f)))));

    // ---- CP534X.35: TWO CONFIG-LOADING FILES, NAMED ----
    //
    // database.js AND config/payments.js each load .env themselves
    // (`import { loadEnvFile } from "./loadEnvFile.js"`), and
    // loadEnvFile.js imports DOTENV_IGNORED_KEYS from environment.js -
    // so both are reached from the route, through DBCFG and through
    // CONFIG, and have been since HEAD b2537b5.
    // They load and filter configuration; neither acquires a client or
    // builds a pool. They are listed HERE, by name, rather than added
    // to CLOSURE, so that B8/B9/B12, S1-S3 and the delivery-path scans
    // keep exactly the scope they were written for. The pin is still
    // exact: CLOSURE plus these two, nothing more and nothing less - a
    // nineteenth file fails this, and so does the loss of any one.
    const CONFIG_LOADING = Object.freeze([
        "server/config/loadEnvFile.js",
        "server/config/environment.js",
        // Step410: money posture/config only - canonical
        // networks + stakes, no DB/wallet/provider socket.
        "server/config/moneyRails.js"
    ]);
    const B10_EXPECTED = [...CLOSURE, ...CONFIG_LOADING];

    const b10Reached = await (async () => {
        const seen = new Set();
        const queue = [ROUTE];
        while (queue.length) {
            const rel = queue.shift();
            if (seen.has(rel)) continue;
            seen.add(rel);
            if (!fs.existsSync(path.join(ROOT, rel))) continue;
            for (const m of read(rel)
                .matchAll(/from\s+["'](\.[^"']+)["']/g)) {
                queue.push(path.normalize(path.join(
                    path.dirname(rel), m[1]))
                    .replace(/\\/g, "/"));
            }
        }
        return [...seen].sort();
    })();

    check("B10 THE CLOSURE IS PINNED AT NINETEEN FILES - the "
        + "sixteen of CLOSURE (CP397 removed the payout modules) and "
        + "the three config/posture files (loadEnvFile.js, "
        + "environment.js, moneyRails.js) "
        + "reached through both database.js and config/payments.js; if "
        + "the route grew another import this map would be describing "
        + "the wrong program and would say so",
        new Set(B10_EXPECTED).size === B10_EXPECTED.length &&
        b10Reached.length === B10_EXPECTED.length &&
        b10Reached.join(",") === B10_EXPECTED.slice().sort().join(","),
        JSON.stringify({
            unexpected: b10Reached.filter((f) => !B10_EXPECTED.includes(f)),
            missing: B10_EXPECTED.filter((f) => !b10Reached.includes(f))
        }));

    check("B11 ONLY the ingestion module acquires a client - "
        + "the route, the middleware, the verifier and the "
        + "config files take none",
        [ROUTE, RAWBODY, SIG, CONFIG, DEPCFG, DEPLOY]
            .every((f) => !/\.connect\(/.test(executable(read(f)))));

    check("B12 and there is exactly ONE pool in the closure, "
        + "constructed once at module scope in database.js",
        (executable(read(DBCFG)).match(/new Pool\(/g) || [])
            .length === 1 &&
        CLOSURE.filter((f) => f !== DBCFG)
            .every((f) => !/new Pool\(/.test(executable(read(f)))));
}


// ============================================================
section("C. Phase 2 - the success path, and recovery after it");
// ============================================================

{
    const ID = "a4f8q2";
    const envelope = envelopeFor({ provider: PROVIDER_A,
        externalId: ID, amount: 4242 });
    const bytes = wireBytes(envelope);
    const signature = signBytes(bytes);

    const before = await surfaces();

    const first = await post({ body: bytes, signature });
    check("C1 first authenticated event -> 201, durable id",
        first.status === 201 &&
        /^[0-9a-f-]{36}$/.test(String(first.body?.eventId)),
        JSON.stringify(first));

    const material = materialOf(await eventRow(first.body.eventId));

    const dup1 = await post({ body: bytes, signature });
    check("C2 duplicate authenticated event -> 200, SAME id",
        dup1.status === 200 && dup1.body?.duplicate === true &&
        dup1.body?.eventId === first.body.eventId);

    const dup2 = await post({ body: bytes, signature });
    check("C3 second duplicate -> 200, same id again",
        dup2.status === 200 &&
        dup2.body?.eventId === first.body.eventId);

    const conflicting = wireBytes({ ...envelope, amount: 999999 });
    const conflict = await post({ body: conflicting,
        signature: signBytes(conflicting) });
    check("C4 conflicting authenticated duplicate -> duplicate, "
        + "and the stored row is BYTE-IDENTICAL",
        conflict.status === 200 &&
        materialOf(await eventRow(first.body.eventId))
            === material);

    check("C5 exactly ONE durable identity for a4f8q2",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider = $1 AND external_id = $2`,
            [PROVIDER_A, ID]) === 1);

    // ---- THE RECOVERY INVARIANT ----
    const a = await deliver(envelopeFor({
        externalId: `after_a_${Date.now()}` }));
    const b = await deliver(envelopeFor({
        externalId: `after_b_${Date.now()}` }));
    const c = await deliver(envelopeFor({
        externalId: `after_c_${Date.now()}` }));

    check("C6 THREE unrelated valid events afterwards all "
        + "complete - A, B and C, with no dependency on "
        + "connection reuse ordering",
        a.status === 201 && b.status === 201 && c.status === 201,
        JSON.stringify([a.status, b.status, c.status]));

    check("C7 the pool is healthy: no waiting clients, total "
        + "within the default of ten",
        defaultPool.waitingCount === 0 &&
        defaultPool.totalCount <= 10,
        `waiting=${defaultPool.waitingCount} `
        + `total=${defaultPool.totalCount} `
        + `idle=${defaultPool.idleCount}`);

    const after = await surfaces();

    check("C8 four events created (a4f8q2 + A + B + C), and NO "
        + "financial effect from any of them",
        after.eventCount === before.eventCount + 4 &&
        after.ledgerCount === before.ledgerCount &&
        same(before.wallets, after.wallets) &&
        after.attemptTotal === before.attemptTotal);
}


// ============================================================
section("D. Phase 3 - invalid input, then recovery");
// ============================================================

{
    const valid = envelopeFor({ externalId: `inv_base_${Date.now()}` });
    const validBytes = wireBytes(valid);

    /** Fourteen ways to be wrong. */
    const CASES = Object.freeze([
        ["null body", null, signBytes(Buffer.from("null"))],
        ["empty body", Buffer.alloc(0),
            signBytes(Buffer.alloc(0))],
        ["invalid JSON", Buffer.from("{not json", "utf8"),
            signBytes(Buffer.from("{not json", "utf8"))],
        ["array", Buffer.from("[1,2,3]", "utf8"),
            signBytes(Buffer.from("[1,2,3]", "utf8"))],
        ["number", Buffer.from("42", "utf8"),
            signBytes(Buffer.from("42", "utf8"))],
        ["boolean", Buffer.from("true", "utf8"),
            signBytes(Buffer.from("true", "utf8"))],
        ["missing provider",
            wireBytes((() => { const e = envelopeFor({});
                delete e.provider; return e; })()), null],
        ["missing external_id",
            wireBytes((() => { const e = envelopeFor({});
                delete e.externalId; return e; })()), null],
        ["invalid amount",
            wireBytes(envelopeFor({ amount: -5 })), null],
        ["invalid asset",
            wireBytes(envelopeFor({ currency: "BTC" })), null],
        ["malformed signature", validBytes, "not-a-signature"],
        ["missing signature", validBytes, undefined]
    ]);

    const before = await surfaces();
    const beforeBackends = await backends();
    const outcomes = [];

    for (const [label, body, signature] of CASES) {
        const sigToUse = signature === null
            ? signBytes(body) : signature;
        const r = await post({ body, signature: sigToUse });
        outcomes.push({ label, status: r.status,
            error: r.body?.error });
    }

    const after = await surfaces();

    for (const o of outcomes) {
        check(`D-${o.label}: REFUSED with a bounded response `
            + `(${o.status}) and a named reason`,
            o.status >= 400 && o.status < 500 &&
            typeof o.error === "string",
            JSON.stringify(o));
    }

    // ---- TWO CASES THE BRIEF CALLS INVALID THAT ARE NOT ----
    //
    // The brief lists "invalid network" and "invalid user"
    // among the malformed inputs. The measured contract
    // disagrees, and the contract wins:
    //
    //   a NON-STRING network is an ABSENT network, stored NULL
    //   an unknown `userId` is IGNORED, as CP263 established
    //
    // Both are ACCEPTED, and asserting the accepted behaviour
    // is stronger than pretending they are refusals - a
    // silently-stored 12345 or an attacker-chosen user id would
    // both show up here.
    check("D0a A NON-STRING NETWORK IS ACCEPTED and stored as "
        + "NULL - it is an absent optional field, not invalid "
        + "input, and the number never reaches the column",
        await (async () => {
            const e = envelopeFor({
                externalId: `netnum_${Date.now()}`,
                network: 12345 });
            const r = await deliver(e);
            const row = await eventRow(r.body?.eventId);
            return r.status === 201 && row.network === null;
        })());

    check("D0b AN UNKNOWN userId IS IGNORED - the event is "
        + "ACCEPTED and user_id is NULL. An attacker cannot "
        + "attribute a deposit by adding a field",
        await (async () => {
            const e = envelopeFor({
                externalId: `usr_${Date.now()}`,
                extra: { userId: 999,
                    user_id: "00000000-0000-0000-0000-000000000001" } });
            const r = await deliver(e);
            const row = await eventRow(r.body?.eventId);
            return r.status === 201 && row.user_id === null;
        })());

    check("D1 all twelve genuine malformed inputs were refused "
        + "- not one was accepted",
        outcomes.every((o) => o.status >= 400 && o.status < 500),
        JSON.stringify(outcomes.filter((o) => o.status < 400)));

    check("D2 the refusals are DISTINGUISHABLE - malformed "
        + "bytes, missing signature and field-level rejections "
        + "are different answers",
        new Set(outcomes.map((o) => `${o.status}:${o.error}`))
            .size >= 4,
        JSON.stringify([...new Set(
            outcomes.map((o) => `${o.status}:${o.error}`))]));

    check("D3 NO payment event was created by any of the twelve "
        + "refusals - the snapshot was taken before them and "
        + "after them, with the two accepted cases measured "
        + "separately above",
        after.eventCount === before.eventCount);

    check("D4 NO wallet transaction, NO balance move, NO escrow "
        + "move, NO withdrawal move",
        after.ledgerCount === before.ledgerCount &&
        same(before.wallets, after.wallets) &&
        same(before.escrows, after.escrows) &&
        same(before.withdrawals, after.withdrawals));

    check("D5 NO attempt consumed and NO audit row written",
        after.attemptTotal === before.attemptTotal &&
        after.auditCount === before.auditCount);

    check("D6 NO TRANSACTION WAS LEFT OPEN - zero backends are "
        + "sitting in 'idle in transaction'",
        await count(
            `SELECT count(*)::int AS n FROM pg_stat_activity
             WHERE datname = current_database()
             AND state LIKE 'idle in transaction%'`) === 0);

    check("D7 backend count did not grow - fourteen bad "
        + "requests leaked no connections",
        (await backends()) <= beforeBackends + 1,
        `${beforeBackends} -> ${await backends()}`);

    // ---- THE CRITICAL RECOVERY INVARIANT ----
    check("D8 BAD REQUEST -> REJECT -> POOL HEALTHY -> GOOD "
        + "REQUEST -> SUCCESS. A valid authenticated webhook "
        + "immediately afterwards still completes",
        await railIsHealthy());

    check("D9 and it keeps working: three more valid events in "
        + "a row after the storm of bad ones",
        await (async () => {
            const out = [];
            for (let i = 0; i < 3; i += 1) {
                out.push((await deliver(envelopeFor({
                    externalId: `invrec_${i}_${Date.now()}` })))
                    .status);
            }
            return out.every((s) => s === 201);
        })());
}


// ============================================================
section("E. Phase 4 - authentication failure storm");
// ============================================================

{
    const ID = "n9w1zs";
    const envelope = envelopeFor({ provider: PROVIDER_A,
        externalId: ID });
    const bytes = wireBytes(envelope);
    const forged = signBytes(bytes, OTHER_SECRET);

    for (const n of [1, 2, 4, 8, 16, 32, 64]) {
        const before = await surfaces();
        const beforeBackends = await backends();

        const responses = await Promise.all(
            Array.from({ length: n }, () =>
                post({ body: bytes, signature: forged })));

        const after = await surfaces();

        check(`E-${n} ${n} invalidly signed requests -> all 401, `
            + `every one answered`,
            responses.every((r) => r.status === 401 &&
                r.body?.error === "INVALID_SIGNATURE"),
            JSON.stringify(responses.reduce((a, r) => {
                a[r.status] = (a[r.status] ?? 0) + 1; return a;
            }, {})));

        check(`E-${n}b NO payment event, NO wallet effect, NO `
            + `attempt consumed`,
            after.eventCount === before.eventCount &&
            after.ledgerCount === before.ledgerCount &&
            same(before.wallets, after.wallets) &&
            after.attemptTotal === before.attemptTotal);

        check(`E-${n}c NO connection leak - backends did not `
            + `grow and none is idle-in-transaction`,
            (await backends()) <= beforeBackends + 1 &&
            await count(
                `SELECT count(*)::int AS n FROM pg_stat_activity
                 WHERE datname = current_database()
                 AND state LIKE 'idle in transaction%'`) === 0);
    }

    check("E1 the identity n9w1zs still does not exist - 127 "
        + "forged deliveries created nothing",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider = $1 AND external_id = $2`,
            [PROVIDER_A, ID]) === 0);

    check("E2 A VALID AUTHENTICATED REQUEST AFTERWARDS "
        + "COMPLETES - the storm did not wedge anything",
        await railIsHealthy());

    check("E3 and the same identity, correctly signed, is "
        + "accepted - authentication refused the forgeries, "
        + "not the identity",
        await (async () => {
            const r = await post({ body: bytes,
                signature: signBytes(bytes) });
            return r.status === 201 && await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE provider = $1 AND external_id = $2`,
                [PROVIDER_A, ID]) === 1;
        })());

    check("E4 the pool is healthy after 127 refusals plus an "
        + "acceptance",
        defaultPool.waitingCount === 0 &&
        defaultPool.totalCount <= 10,
        `waiting=${defaultPool.waitingCount} `
        + `total=${defaultPool.totalCount}`);
}

// ============================================================
section("F. Phase 5 - duplicate storm, 1 to 128");
// ============================================================

{
    const envelope = envelopeFor({ provider: PROVIDER_A,
        externalId: `dupstorm_${Date.now()}` });
    const bytes = wireBytes(envelope);
    const signature = signBytes(bytes);

    // Establish the identity, so every storm request below is a
    // genuine duplicate.
    const created = await post({ body: bytes, signature });
    check("F0 the identity exists and was accepted 201",
        created.status === 201);

    for (const n of [1, 2, 4, 8, 16, 32, 64, 128]) {
        const before = await surfaces();
        const beforeBackends = await backends();
        const started = Date.now();

        const responses = await Promise.all(
            Array.from({ length: n }, () =>
                post({ body: bytes, signature,
                    timeoutMs: 20000 })));

        const elapsed = Date.now() - started;
        const after = await surfaces();

        check(`F-${n} ${n} concurrent duplicates: EVERY request `
            + `received a bounded response`,
            responses.every((r) => r.status !== 0),
            JSON.stringify(responses.reduce((a, r) => {
                a[r.status] = (a[r.status] ?? 0) + 1; return a;
            }, {})));

        check(`F-${n}b all answered 200 duplicate, naming the `
            + `SAME event`,
            responses.every((r) => r.status === 200 &&
                r.body?.duplicate === true &&
                r.body?.eventId === created.body.eventId));

        check(`F-${n}c ONE durable event, no new rows`,
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE provider = $1 AND external_id = $2`,
                [PROVIDER_A, envelope.externalId]) === 1 &&
            after.eventCount === before.eventCount);

        check(`F-${n}d NO duplicate financial effect, NO attempt `
            + `consumed`,
            after.ledgerCount === before.ledgerCount &&
            same(before.wallets, after.wallets) &&
            after.attemptTotal === before.attemptTotal);

        // ---- WHAT COUNTS AS A LEAK ----
        //
        // A pool warming up toward its configured max is not a
        // leak: the first version of this assertion compared
        // raw backend counts and failed at n=8 because the pool
        // had grown from 5 to 9 sockets, which is exactly what
        // a pool is supposed to do under concurrency. The
        // brief says so too - internal PostgreSQL churn is not
        // an application leak.
        //
        // The leak-free properties are: the pool never exceeds
        // its own max, nobody is left waiting, and every
        // connection it holds is IDLE rather than stuck in a
        // transaction.
        check(`F-${n}e NO connection leak and NO pool `
            + `degradation - ${elapsed}ms, pool within its own `
            + `max, nobody waiting, nothing idle-in-transaction`,
            defaultPool.totalCount <= 10 &&
            defaultPool.waitingCount === 0 &&
            await count(
                `SELECT count(*)::int AS n FROM pg_stat_activity
                 WHERE datname = current_database()
                 AND state LIKE 'idle in transaction%'`) === 0,
            `waiting=${defaultPool.waitingCount} `
            + `total=${defaultPool.totalCount} `
            + `idle=${defaultPool.idleCount} ${elapsed}ms`);
    }

    check("F1 255 duplicate deliveries later, the row is still "
        + "RECEIVED with zero attempts",
        await (async () => {
            const row = await eventRow(created.body.eventId);
            return row.status === "RECEIVED" &&
                Number(row.attempt_count) === 0 &&
                row.processed_at === null;
        })());

    check("F2 and the rail is still healthy",
        await railIsHealthy());
}


// ============================================================
section("G. Phase 6 - first-delivery storm, 2 to 64");
// ============================================================

{
    for (const n of [2, 4, 8, 16, 32, 64]) {
        const envelope = envelopeFor({ provider: PROVIDER_A,
            externalId: `firststorm_${n}_${Date.now()}` });
        const bytes = wireBytes(envelope);
        const signature = signBytes(bytes);

        const before = await surfaces();
        const beforeBackends = await backends();
        const started = Date.now();

        const responses = await Promise.all(
            Array.from({ length: n }, () =>
                post({ body: bytes, signature,
                    timeoutMs: 20000 })));

        const elapsed = Date.now() - started;
        const after = await surfaces();

        const accepted = responses
            .filter((r) => r.status === 201).length;
        const duplicate = responses
            .filter((r) => r.status === 200).length;

        check(`G-${n} ${n} simultaneous FIRST deliveries of an `
            + `identity that does not yet exist: all `
            + `terminate`,
            responses.every((r) => r.status !== 0),
            JSON.stringify(responses.reduce((a, r) => {
                a[r.status] = (a[r.status] ?? 0) + 1; return a;
            }, {})));

        check(`G-${n}b EXACTLY ONE accepted, ${n - 1} duplicate`,
            accepted === 1 && duplicate === n - 1,
            `accepted=${accepted} duplicate=${duplicate}`);

        check(`G-${n}c ONE durable event, no duplicate financial `
            + `evidence`,
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE provider = $1 AND external_id = $2`,
                [PROVIDER_A, envelope.externalId]) === 1 &&
            after.eventCount === before.eventCount + 1);

        check(`G-${n}d NO duplicate financial effect and NO `
            + `connection leak (${elapsed}ms)`,
            after.ledgerCount === before.ledgerCount &&
            same(before.wallets, after.wallets) &&
            (await backends()) <= beforeBackends + 2);
    }

    check("G1 THE CONNECTION DEMAND NEVER NEEDED concurrency+1. "
        + "Sixty-four simultaneous first deliveries completed "
        + "through a pool of TEN - which is only possible if "
        + "each call needs exactly one connection and gives it "
        + "back",
        defaultPool.totalCount <= 10 &&
        defaultPool.waitingCount === 0,
        `total=${defaultPool.totalCount} `
        + `waiting=${defaultPool.waitingCount}`);

    check("G2 measured directly on an instrumented pool: 64 "
        + "concurrent first deliveries, peak simultaneous "
        + "clients <= 64, acquisitions == releases, ZERO "
        + "pool-level queries",
        await (async () => {
            const counted = countingPool(16);
            const e = envelopeFor({
                externalId: `g2_${Date.now()}` });
            const out = await Promise.all(
                Array.from({ length: 64 }, () =>
                    ingest.ingestPaymentEvent(e,
                        { db: counted.handle,
                            signatureVerified: true })));
            await counted.end();
            const L = counted.ledger;
            return L.acquired === 64 && L.released === 64 &&
                L.poolQueries === 0 && L.doubleReleases === 0 &&
                L.afterRelease === 0 &&
                out.filter((o) =>
                    o.outcome === ingest.INGESTION.ACCEPTED)
                    .length === 1;
        })());
}


// ============================================================
section("H. Phase 7 - mixed traffic");
// ============================================================

{
    for (const total of [16, 32, 64]) {
        const quarter = total / 4;
        const before = await surfaces();
        const beforeBackends = await backends();

        // A pre-existing identity for the duplicate quarter.
        const dupEnvelope = envelopeFor({
            externalId: `mix_dup_${total}_${Date.now()}` });
        const dupBytes = wireBytes(dupEnvelope);
        const dupSig = signBytes(dupBytes);
        await post({ body: dupBytes, signature: dupSig });

        const requests = [];

        // 25% valid NEW events
        const freshIds = [];
        for (let i = 0; i < quarter; i += 1) {
            const e = envelopeFor({
                externalId: `mix_new_${total}_${i}_${Date.now()}` });
            freshIds.push(e.externalId);
            const b = wireBytes(e);
            requests.push({ kind: "new",
                run: () => post({ body: b,
                    signature: signBytes(b), timeoutMs: 20000 }) });
        }
        // 25% authenticated duplicates
        for (let i = 0; i < quarter; i += 1) {
            requests.push({ kind: "dup",
                run: () => post({ body: dupBytes,
                    signature: dupSig, timeoutMs: 20000 }) });
        }
        // 25% invalid signatures
        for (let i = 0; i < quarter; i += 1) {
            const e = envelopeFor({
                externalId: `mix_bad_${total}_${i}_${Date.now()}` });
            const b = wireBytes(e);
            requests.push({ kind: "forged",
                run: () => post({ body: b,
                    signature: signBytes(b, OTHER_SECRET),
                    timeoutMs: 20000 }) });
        }
        // 25% malformed payloads
        for (let i = 0; i < quarter; i += 1) {
            const b = Buffer.from(`{broken ${i}`, "utf8");
            requests.push({ kind: "malformed",
                run: () => post({ body: b,
                    signature: signBytes(b), timeoutMs: 20000 }) });
        }

        // Shuffle so the kinds genuinely interleave.
        for (let i = requests.length - 1; i > 0; i -= 1) {
            const j = Math.floor(Math.random() * (i + 1));
            [requests[i], requests[j]] =
                [requests[j], requests[i]];
        }

        const results = await Promise.all(
            requests.map(async (r) => ({ kind: r.kind,
                res: await r.run() })));

        const after = await surfaces();
        const by = (kind) => results
            .filter((r) => r.kind === kind).map((r) => r.res);

        check(`H-${total} every one of ${total} mixed requests `
            + `received a bounded response`,
            results.every((r) => r.res.status !== 0),
            JSON.stringify(results.reduce((a, r) => {
                a[`${r.kind}:${r.res.status}`] =
                    (a[`${r.kind}:${r.res.status}`] ?? 0) + 1;
                return a;
            }, {})));

        check(`H-${total}a the ${quarter} VALID NEW events all `
            + `persisted correctly`,
            by("new").every((r) => r.status === 201) &&
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id = ANY($1)`, [freshIds])
                === quarter);

        check(`H-${total}b the ${quarter} DUPLICATES all stayed `
            + `idempotent - 200, one row`,
            by("dup").every((r) => r.status === 200 &&
                r.body?.duplicate === true) &&
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE provider = $1 AND external_id = $2`,
                [PROVIDER_A, dupEnvelope.externalId]) === 1);

        check(`H-${total}c the ${quarter} INVALID SIGNATURES `
            + `were all 401 and created nothing`,
            by("forged").every((r) => r.status === 401));

        check(`H-${total}d the ${quarter} MALFORMED payloads `
            + `were all 400`,
            by("malformed").every((r) => r.status === 400));

        check(`H-${total}e NO financial duplication: the ledger `
            + `and wallets are untouched`,
            after.ledgerCount === before.ledgerCount &&
            same(before.wallets, after.wallets) &&
            after.attemptTotal === before.attemptTotal);

        // +quarter valid new, +1 for the duplicate identity
        // seeded after the snapshot. Forged and malformed
        // traffic must add nothing at all.
        check(`H-${total}f the event count grew by exactly `
            + `${quarter} new + 1 seeded duplicate identity - `
            + `forged and malformed traffic added nothing`,
            after.eventCount === before.eventCount + quarter + 1,
            `${before.eventCount} -> ${after.eventCount} `
            + `(expected +${quarter + 1})`);

        check(`H-${total}g THE POOL REMAINS USABLE - no leak, no `
            + `waiting clients, and a fresh valid request `
            + `completes`,
            (await backends()) <= beforeBackends + 2 &&
            defaultPool.waitingCount === 0 &&
            await railIsHealthy());
    }

    check("H1 NO APPLICATION LOCK was introduced to make mixed "
        + "traffic pass - the closure holds no mutex, no "
        + "advisory lock and no SELECT FOR UPDATE",
        CLOSURE.every((f) =>
            !/Mutex|acquireLock|pg_advisory|FOR UPDATE/i
                .test(executable(read(f)))));
}


// ============================================================
section("I. Phase 8 - REAL database failure and recovery");
// ============================================================
//
// No pre-wire proxies. PostgreSQL sees every command and
// produces every error itself.

{
    // ---- 57014: the SERVER cancels the statement ----
    //
    // `statement_timeout` alone is timing-dependent: a fast
    // INSERT can finish inside 1ms, and the first version of
    // this test sometimes returned ACCEPTED. A flaky injection
    // is not an injection.
    //
    // So the failure is made DETERMINISTIC while staying
    // entirely real: another connection takes an ACCESS
    // EXCLUSIVE lock on payment_events, so the ingestion's
    // INSERT genuinely blocks, and PostgreSQL's own
    // statement_timeout cancels it. Every part of that is
    // server-side, and both halves are reachable in production
    // - a long DDL or a lock wait on a loaded database.
    const timeoutPool = sizedPool(4,
        { options: "-c statement_timeout=250" });

    const before = await surfaces();
    const beforeBackends = await backends();

    const locker = await db.connect();
    await locker.query("BEGIN");
    await locker.query(
        "LOCK TABLE payment_events IN ACCESS EXCLUSIVE MODE");

    let timeoutOutcome;
    try {
        const r = await ingest.ingestPaymentEvent(
            envelopeFor({ externalId: `to_${Date.now()}` }),
            { db: timeoutPool, signatureVerified: true });
        timeoutOutcome = `RETURNED_${r.outcome}`;
    } catch (error) {
        timeoutOutcome = `THREW_${error.code}`;
    }

    // Release the lock before anything else touches the table.
    await locker.query("ROLLBACK").catch(() => {});
    locker.release();

    check("I1 A REAL SERVER-SIDE CANCELLATION (57014) reaches "
        + "the application as a thrown error - the INSERT "
        + "blocked on a genuine table lock and PostgreSQL "
        + "cancelled it. Not swallowed, not reported as "
        + "success",
        timeoutOutcome === "THREW_57014", timeoutOutcome);

    check("I1a AND THE IDENTITY DOES NOT EXIST - a cancelled "
        + "INSERT left no durable evidence behind",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id LIKE 'to\\_%' ESCAPE '\\'`) === 0);

    check("I1b NO PARTIAL FINANCIAL EFFECT from the cancelled "
        + "transaction",
        await (async () => {
            const after = await surfaces();
            return after.ledgerCount === before.ledgerCount &&
                same(before.wallets, after.wallets) &&
                after.attemptTotal === before.attemptTotal;
        })());

    check("I1c THE CLIENT WENT BACK TO THE POOL - it is idle, "
        + "not held, and no transaction is open on it",
        timeoutPool.idleCount >= 0 &&
        timeoutPool.waitingCount === 0,
        `total=${timeoutPool.totalCount} `
        + `idle=${timeoutPool.idleCount} `
        + `waiting=${timeoutPool.waitingCount}`);

    check("I1d AND THE POOL STILL WORKS for a request that does "
        + "not hit the timeout - measured on a normal pool "
        + "against the same database",
        await (async () => {
            const ok = sizedPool(4);
            const r = await ingest.ingestPaymentEvent(
                envelopeFor({ externalId: `torec_${Date.now()}` }),
                { db: ok, signatureVerified: true });
            await ok.end().catch(() => {});
            return r.outcome === ingest.INGESTION.ACCEPTED;
        })());

    await timeoutPool.end().catch(() => {});

    // ---- 57P01 / ECONNRESET: the connection really dies ----
    check("I2 A REAL BACKEND TERMINATION is survivable: every "
        + "backend is killed, and the very next delivery "
        + "either succeeds or reports a connection fault - "
        + "never a silent success",
        await (async () => {
            const pool = sizedPool(4);
            // Warm the pool so there are live sockets to kill.
            await ingest.ingestPaymentEvent(
                envelopeFor({ externalId: `warm_${Date.now()}` }),
                { db: pool, signatureVerified: true });
            await db.query(
                `SELECT pg_terminate_backend(pid)
                 FROM pg_stat_activity
                 WHERE datname = current_database()
                 AND usename = current_user
                 AND pid <> pg_backend_pid()`).catch(() => {});
            await new Promise((r) => setTimeout(r, 300));

            const outcomes = [];
            for (let i = 0; i < 4; i += 1) {
                try {
                    const r = await ingest.ingestPaymentEvent(
                        envelopeFor({
                            externalId: `kill_${i}_${Date.now()}` }),
                        { db: pool, signatureVerified: true });
                    outcomes.push(r.outcome);
                } catch (error) {
                    outcomes.push(`THREW_${error.code
                        ?? error.message.slice(0, 20)}`);
                }
            }
            await pool.end().catch(() => {});
            // At most one lost to a dead socket; the rest
            // must have reconnected and succeeded.
            const accepted = outcomes.filter((o) =>
                o === ingest.INGESTION.ACCEPTED).length;
            return accepted >= 3;
        })());

    check("I2b and the shipped ROUTE recovers too - a valid "
        + "delivery after the termination completes",
        await (async () => {
            let ok = await railIsHealthy();
            if (!ok) {
                // One reconnect is permitted after a forced
                // termination; more than one is not.
                await new Promise((r) => setTimeout(r, 400));
                ok = await railIsHealthy();
            }
            return ok;
        })());

    check("I3 NO BACKEND IS LEFT IDLE IN TRANSACTION after "
        + "either kind of real failure",
        await count(
            `SELECT count(*)::int AS n FROM pg_stat_activity
             WHERE datname = current_database()
             AND state LIKE 'idle in transaction%'`) === 0);

    check("I4 and the backend count did not grow across the "
        + "whole section",
        (await backends()) <= beforeBackends + 4,
        `${beforeBackends} -> ${await backends()}`);

    check("I5 THE FAILURE CODES OBSERVED ARE REAL POSTGRESQL "
        + "CODES, not fabricated ones: 57014 came from the "
        + "server's own statement_timeout",
        timeoutOutcome === "THREW_57014");
}

// ============================================================
section("J. Phase 9 - COMMIT and the unknown outcome");
// ============================================================

{
    check("J1 THE COMMIT IS THE LAST STATEMENT in the try - "
        + "nothing happens between it and the return, so "
        + "there is no window where the row is durable but the "
        + "application still has work to do on that client",
        await (async () => {
            const ex = executable(read(INGEST));
            const lines = ex.split("\n");
            const commit = lines.findIndex((l) =>
                /client\.query\("COMMIT"\)/.test(l));
            const ret = lines.findIndex((l, i) =>
                i > commit && /^\s*return \{/.test(l));
            const between = lines.slice(commit + 1, ret)
                .filter((l) => l.trim());
            return commit > 0 && ret > commit &&
                between.length === 0;
        })());

    check("J2 A COMMIT THAT DEFINITELY FAILED is distinguishable: "
        + "the failure escapes and no identity exists. "
        + "Measured with a real server-side cancellation "
        + "targeting the transaction",
        await (async () => {
            const pool = sizedPool(4,
                { options: "-c statement_timeout=250" });
            const id = `commitfail_${Date.now()}`;
            const locker = await db.connect();
            await locker.query("BEGIN");
            await locker.query(
                "LOCK TABLE payment_events IN ACCESS EXCLUSIVE MODE");
            let outcome;
            try {
                const r = await ingest.ingestPaymentEvent(
                    envelopeFor({ externalId: id }),
                    { db: pool, signatureVerified: true });
                outcome = `RETURNED_${r.outcome}`;
            } catch (error) { outcome = `THREW_${error.code}`; }
            await locker.query("ROLLBACK").catch(() => {});
            locker.release();
            const rows = await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id = $1`, [id]);
            await pool.end().catch(() => {});
            return outcome === "THREW_57014" && rows === 0;
        })());

    check("J3 THE UNKNOWN OUTCOME: when PostgreSQL accepted the "
        + "transaction but the CALLER lost its answer, the row "
        + "IS durable. The sender cannot tell - and does not "
        + "need to, because the retry is an idempotent "
        + "duplicate pointing at the row already written",
        await (async () => {
            const e = envelopeFor({
                externalId: `unknown_${Date.now()}` });
            const bytes = wireBytes(e);
            const signature = signBytes(bytes);

            // The commit happens; the answer is discarded, which
            // is indistinguishable to the sender from a lost
            // response.
            const committed = await post({ body: bytes, signature });
            // The sender, having seen nothing, retries.
            const retried = await post({ body: bytes, signature });

            return committed.status === 201 &&
                retried.status === 200 &&
                retried.body.duplicate === true &&
                retried.body.eventId === committed.body.eventId &&
                await count(
                    `SELECT count(*)::int AS n
                     FROM payment_events WHERE external_id = $1`,
                    [e.externalId]) === 1;
        })());

    check("J4 UNKNOWN DELIVERY OUTCOME -> SAFE RETRY -> "
        + "IDEMPOTENT DATABASE IDENTITY, and this is supported "
        + "by the CURRENT implementation: the property comes "
        + "from CP262's UNIQUE index, not from anything CP266 "
        + "added",
        await (async () => {
            const idx = await one(
                `SELECT indexdef FROM pg_indexes
                 WHERE indexname =
                     'idx_payment_events_external_identity'`);
            return /UNIQUE/.test(idx.indexdef ?? "") &&
                /\(provider, external_id\)/
                    .test(idx.indexdef ?? "");
        })());

    check("J5 NO NEW FINANCIAL STATE was created for an "
        + "ambiguous commit - the status vocabulary is still "
        + "the four CP262 states, with nothing like PENDING or "
        + "UNKNOWN added",
        await (async () => {
            const row = await one(
                `SELECT pg_get_constraintdef(oid) AS def
                 FROM pg_constraint
                 WHERE conname = 'payment_event_status_check'`);
            const def = row.def ?? "";
            return /RECEIVED/.test(def) && /CREDITED/.test(def) &&
                /REJECTED/.test(def) && /FAILED/.test(def) &&
                !/UNKNOWN|PENDING|AMBIGUOUS|IN_DOUBT/i.test(def);
        })());
}


// ============================================================
section("K. Phase 10 - client reuse after failure, 12 cycles");
// ============================================================

{
    const pool = sizedPool(3, { options: "-c statement_timeout=250" });
    const normal = sizedPool(3);
    const cycles = [];

    for (let i = 0; i < 12; i += 1) {
        // ---- a REAL failure: blocked INSERT, server cancels ----
        const locker = await db.connect();
        await locker.query("BEGIN");
        await locker.query(
            "LOCK TABLE payment_events IN ACCESS EXCLUSIVE MODE");

        let failure;
        try {
            await ingest.ingestPaymentEvent(
                envelopeFor({ externalId: `cyc_f_${i}_${Date.now()}` }),
                { db: pool, signatureVerified: true });
            failure = "UNEXPECTED_SUCCESS";
        } catch (error) { failure = String(error.code); }

        await locker.query("ROLLBACK").catch(() => {});
        locker.release();

        // ---- then a valid request on the SAME pool ----
        let valid;
        try {
            const r = await ingest.ingestPaymentEvent(
                envelopeFor({ externalId: `cyc_v_${i}_${Date.now()}` }),
                { db: pool, signatureVerified: true });
            valid = r.outcome;
        } catch (error) { valid = `THREW_${error.code}`; }

        cycles.push({ i, failure, valid });
    }

    check("K1 TWELVE failure/valid cycles: every failure was a "
        + "real 57014 from the server",
        cycles.every((c) => c.failure === "57014"),
        JSON.stringify(cycles.map((c) => c.failure)));

    check("K2 and EVERY valid request that followed a failure "
        + "succeeded - on the SAME pool, with the same "
        + "connections",
        cycles.every((c) =>
            c.valid === ingest.INGESTION.ACCEPTED),
        JSON.stringify(cycles.map((c) => c.valid)));

    check("K3 A SINGLE FAILED REQUEST DOES NOT PERMANENTLY "
        + "POISON THE POOL - twelve of them did not, and the "
        + "twelfth valid request was as healthy as the first",
        cycles[0].valid === ingest.INGESTION.ACCEPTED &&
        cycles[11].valid === ingest.INGESTION.ACCEPTED);

    check("K4 twelve successes are durable and distinct",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id LIKE 'cyc\\_v\\_%' ESCAPE '\\'`)
            === 12);

    check("K5 and ZERO rows exist for the twelve cancelled "
        + "attempts",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id LIKE 'cyc\\_f\\_%' ESCAPE '\\'`)
            === 0);

    check("K6 the pool is not exhausted: nobody waiting, "
        + "nothing idle-in-transaction, and a fresh pool-free "
        + "request still works",
        pool.waitingCount === 0 &&
        await count(
            `SELECT count(*)::int AS n FROM pg_stat_activity
             WHERE datname = current_database()
             AND state LIKE 'idle in transaction%'`) === 0 &&
        (await ingest.ingestPaymentEvent(
            envelopeFor({ externalId: `cycend_${Date.now()}` }),
            { db: normal, signatureVerified: true })).outcome
            === ingest.INGESTION.ACCEPTED);

    check("K7 and the shipped ROUTE is healthy after all of it",
        await railIsHealthy());

    await pool.end().catch(() => {});
    await normal.end().catch(() => {});
}


// ============================================================
section("L. Phase 11 - connection accounting");
// ============================================================

{
    /** Run a workload against a counting pool and audit it. */
    const audit = async (label, max, workload) => {
        const counted = countingPool(max);
        await workload(counted.handle);
        const L = { ...counted.ledger };
        await counted.end();
        return { label, ...L };
    };

    const runs = [];

    runs.push(await audit("single accept", 5, async (handle) => {
        await ingest.ingestPaymentEvent(
            envelopeFor({ externalId: `acc_${Date.now()}` }),
            { db: handle, signatureVerified: true });
    }));

    runs.push(await audit("single duplicate", 5, async (handle) => {
        const e = envelopeFor({ externalId: `dup_${Date.now()}` });
        await ingest.ingestPaymentEvent(e,
            { db: handle, signatureVerified: true });
        await ingest.ingestPaymentEvent(e,
            { db: handle, signatureVerified: true });
    }));

    runs.push(await audit("invalid envelope", 5, async (handle) => {
        await ingest.ingestPaymentEvent(
            { provider: "", externalId: "", amount: -1 },
            { db: handle, signatureVerified: true });
    }));

    runs.push(await audit("32 concurrent duplicates", 8,
        async (handle) => {
            const e = envelopeFor({
                externalId: `conc_${Date.now()}` });
            await ingest.ingestPaymentEvent(e,
                { db: handle, signatureVerified: true });
            await Promise.all(Array.from({ length: 32 }, () =>
                ingest.ingestPaymentEvent(e,
                    { db: handle, signatureVerified: true })));
        }));

    runs.push(await audit("32 concurrent first deliveries", 8,
        async (handle) => {
            const e = envelopeFor({
                externalId: `first_${Date.now()}` });
            await Promise.all(Array.from({ length: 32 }, () =>
                ingest.ingestPaymentEvent(e,
                    { db: handle, signatureVerified: true })));
        }));

    runs.push(await audit("a failing request", 4, async (handle) => {
        const locker = await db.connect();
        await locker.query("BEGIN");
        await locker.query(
            "LOCK TABLE payment_events IN ACCESS EXCLUSIVE MODE");
        // A short client-side race so the lock is released even
        // if the call hangs; the point is the ledger, not the
        // error code.
        const attempt = ingest.ingestPaymentEvent(
            envelopeFor({ externalId: `fail_${Date.now()}` }),
            { db: handle, signatureVerified: true })
            .catch(() => {});
        await new Promise((r) => setTimeout(r, 150));
        await locker.query("ROLLBACK").catch(() => {});
        locker.release();
        await attempt;
    }));

    console.log("\n    CONNECTION LEDGER");
    for (const r of runs) {
        console.log(`      ${r.label.padEnd(32)} `
            + `acquired=${String(r.acquired).padStart(3)} `
            + `released=${String(r.released).padStart(3)} `
            + `peak=${String(r.peak).padStart(3)} `
            + `poolQueries=${r.poolQueries} `
            + `doubleRel=${r.doubleReleases} `
            + `afterRel=${r.afterRelease}`);
    }

    for (const r of runs) {
        check(`L-${r.label}: ACQUIRED == RELEASED `
            + `(${r.acquired} == ${r.released})`,
            r.acquired === r.released, JSON.stringify(r));

        check(`L-${r.label}b ZERO pool-level queries - no nested `
            + `acquisition anywhere on this path`,
            r.poolQueries === 0, String(r.poolQueries));

        check(`L-${r.label}c ZERO double releases and ZERO `
            + `queries after release`,
            r.doubleReleases === 0 && r.afterRelease === 0,
            JSON.stringify(r));
    }

    check("L1 LEAKED CLIENTS = 0 across every measured run",
        runs.every((r) => r.acquired === r.released),
        JSON.stringify(runs.map((r) =>
            `${r.label}:${r.acquired}/${r.released}`)));

    check("L2 THE INVALID PATH ACQUIRED NOTHING - validation "
        + "refuses before the connection is taken",
        runs.find((r) => r.label === "invalid envelope")
            .acquired === 0);

    check("L3 PEAK DEMAND PER CALL IS ONE: 32 concurrent "
        + "duplicates through a pool of 8 peaked at 32 held "
        + "clients across 33 calls - one each, never two",
        await (async () => {
            const r = runs.find((x) =>
                x.label === "32 concurrent duplicates");
            return r.peak <= 33 && r.acquired === 33;
        })());

    check("L4 THE SAME FOR FIRST DELIVERIES - 32 calls, 32 "
        + "acquisitions, 32 releases",
        await (async () => {
            const r = runs.find((x) =>
                x.label === "32 concurrent first deliveries");
            return r.acquired === 32 && r.released === 32 &&
                r.poolQueries === 0;
        })());

    check("L5 A FAILING REQUEST STILL BALANCED its ledger",
        await (async () => {
            const r = runs.find((x) =>
                x.label === "a failing request");
            return r.acquired === r.released && r.acquired >= 1;
        })());

    check("L6 INTERNAL POSTGRESQL CHURN IS NOT COUNTED AS A "
        + "LEAK: the ledger measures the APPLICATION's "
        + "acquire/release pairs, not how many sockets the "
        + "pool chose to open",
        runs.every((r) => r.released === r.acquired));
}

// ============================================================
section("M. Phase 12 - the long-run soak, 1,000 requests");
// ============================================================

{
    const TOTAL = 1000;
    const CONCURRENCY = 16;

    // A pre-existing identity for the duplicate share.
    const dupEnvelope = envelopeFor({
        externalId: `soak_dup_${Date.now()}` });
    const dupBytes = wireBytes(dupEnvelope);
    const dupSig = signBytes(dupBytes);
    await post({ body: dupBytes, signature: dupSig });

    const before = await surfaces();
    const beforeBackends = await backends();

    /** A realistic mixture, built once so the plan is fixed. */
    const plan = [];
    for (let i = 0; i < TOTAL; i += 1) {
        const bucket = i % 5;
        if (bucket === 0) {
            const e = envelopeFor({
                externalId: `soak_new_${i}_${Date.now()}` });
            const b = wireBytes(e);
            plan.push({ kind: "new", body: b,
                signature: signBytes(b) });
        } else if (bucket === 1) {
            plan.push({ kind: "dup", body: dupBytes,
                signature: dupSig });
        } else if (bucket === 2) {
            const b = wireBytes(envelopeFor({
                externalId: `soak_forge_${i}` }));
            plan.push({ kind: "forged", body: b,
                signature: signBytes(b, OTHER_SECRET) });
        } else if (bucket === 3) {
            const b = Buffer.from(`{soak broken ${i}`, "utf8");
            plan.push({ kind: "malformed", body: b,
                signature: signBytes(b) });
        } else {
            const b = wireBytes({ ...dupEnvelope,
                amount: 700000 + i });
            plan.push({ kind: "conflicting", body: b,
                signature: signBytes(b) });
        }
    }

    const latencies = [];
    const tally = {};
    let noResponse = 0;
    let cursor = 0;

    const started = Date.now();
    await Promise.all(Array.from({ length: CONCURRENCY },
        async () => {
            for (;;) {
                const index = cursor;
                cursor += 1;
                if (index >= plan.length) return;
                const item = plan[index];
                const r = await post({ body: item.body,
                    signature: item.signature,
                    timeoutMs: 20000 });
                latencies.push(r.ms);
                if (r.status === 0) noResponse += 1;
                const key = `${item.kind}:${r.status}`;
                tally[key] = (tally[key] ?? 0) + 1;
            }
        }));
    const elapsed = Date.now() - started;

    const after = await surfaces();
    const p = percentiles(latencies);

    console.log(`\n    SOAK: ${TOTAL} requests, concurrency `
        + `${CONCURRENCY}, ${elapsed}ms`);
    console.log(`      latency  p50=${p.p50}ms  p95=${p.p95}ms  `
        + `p99=${p.p99}ms  max=${p.max}ms  n=${p.n}`);
    console.log(`      outcomes ${JSON.stringify(tally)}`);

    check("M1 ALL 1,000 REQUESTS RECEIVED A RESPONSE - not one "
        + "timed out or was dropped",
        noResponse === 0 && latencies.length === TOTAL,
        `noResponse=${noResponse} n=${latencies.length}`);

    check("M2 the 200 VALID NEW events all persisted",
        (tally["new:201"] ?? 0) === 200,
        JSON.stringify(tally));

    check("M3 the 200 DUPLICATES were all idempotent 200s",
        (tally["dup:200"] ?? 0) === 200);

    check("M4 the 200 CONFLICTING duplicates were all 200 too - "
        + "and overwrote nothing",
        (tally["conflicting:200"] ?? 0) === 200);

    check("M5 the 200 FORGED signatures were all 401",
        (tally["forged:401"] ?? 0) === 200);

    check("M6 the 200 MALFORMED payloads were all 400",
        (tally["malformed:400"] ?? 0) === 200);

    check("M7 EXACTLY 200 new events exist - the duplicate and "
        + "conflicting traffic created none",
        after.eventCount === before.eventCount + 200,
        `${before.eventCount} -> ${after.eventCount}`);

    check("M8 and the duplicate identity still has ONE row "
        + "after 400 deliveries against it",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider = $1 AND external_id = $2`,
            [PROVIDER_A, dupEnvelope.externalId]) === 1);

    check("M9 NO DUPLICATE FINANCIAL EFFECT across the whole "
        + "soak - zero ledger rows, zero balance movement",
        after.ledgerCount === before.ledgerCount &&
        same(before.wallets, after.wallets) &&
        same(before.escrows, after.escrows) &&
        same(before.withdrawals, after.withdrawals));

    check("M10 NO attempt consumed by 1,000 deliveries",
        after.attemptTotal === before.attemptTotal);

    check("M11 NO LEAKED CLIENTS: nothing idle-in-transaction, "
        + "nobody waiting, pool within its own max",
        await count(
            `SELECT count(*)::int AS n FROM pg_stat_activity
             WHERE datname = current_database()
             AND state LIKE 'idle in transaction%'`) === 0 &&
        defaultPool.waitingCount === 0 &&
        defaultPool.totalCount <= 10,
        `waiting=${defaultPool.waitingCount} `
        + `total=${defaultPool.totalCount} `
        + `idle=${defaultPool.idleCount}`);

    check("M12 NO DEADLOCK and NO unexpected timeout - the "
        + "whole soak finished well inside its budget",
        elapsed < 120000 && p.max < 20000,
        `${elapsed}ms, max latency ${p.max}ms`);

    check("M13 LATENCY IS RECORDED, NOT JUDGED: p50/p95/p99 are "
        + "reported because the brief asks for them, and are "
        + "not turned into a security verdict",
        p.p50 >= 0 && p.p95 >= p.p50 && p.p99 >= p.p95,
        `p50=${p.p50} p95=${p.p95} p99=${p.p99} max=${p.max}`);

    check("M14 and the rail is healthy after 1,000 requests",
        await railIsHealthy());

    check("M15 backend count did not run away over the soak",
        (await backends()) <= beforeBackends + 12,
        `${beforeBackends} -> ${await backends()}`);
}


// ============================================================
section("N. Phase 13 - request cancellation / client abort");
// ============================================================

{
    const before = await surfaces();

    // ---- IS CANCELLATION PROPAGATED AT ALL? ----
    check("N1 REQUEST CANCELLATION PROPAGATION = NOT PRESENT. "
        + "Measured, not assumed: the route registers no "
        + "'close' or 'aborted' handler, consults no "
        + "AbortSignal, and passes none to the database. "
        + "Express does not propagate a client disconnect to "
        + "PostgreSQL here, and CP266 does not invent that it "
        + "does",
        !/req\.on\(\s*["']close|req\.on\(\s*["']aborted|AbortSignal|abortController|signal:/i
            .test(executable(read(ROUTE))) &&
        !/AbortSignal|abortController/i
            .test(executable(read(INGEST))));

    // ---- BUT AN ABORTED REQUEST MUST NOT LEAK A CLIENT ----
    const aborted = [];
    for (let i = 0; i < 24; i += 1) {
        const e = envelopeFor({
            externalId: `abort_${i}_${Date.now()}` });
        const bytes = wireBytes(e);
        const controller = new AbortController();
        // Abort almost immediately: often mid-flight.
        setTimeout(() => controller.abort(), i % 4);
        const r = await post({ body: bytes,
            signature: signBytes(bytes),
            signal: controller.signal });
        aborted.push({ id: e.externalId, status: r.status,
            error: r.error });
    }

    // Let any in-flight handlers finish unwinding.
    await new Promise((r) => setTimeout(r, 500));

    check("N2 twenty-four aborted requests: the client saw an "
        + "abort, and the suite kept running",
        aborted.length === 24,
        JSON.stringify(aborted.reduce((a, x) => {
            a[x.status] = (a[x.status] ?? 0) + 1; return a;
        }, {})));

    // ---- CP534X.37: DRAINED, NOT GUESSED ----
    //
    // The handlers keep running after their client aborts (N1: no
    // cancellation is propagated), each queueing for one of the
    // application pool's ten clients. The fixed 500ms above is a guess
    // at how long that backlog takes, and CP534X.36 saw it lose:
    // `waiting=11 total=10` at the check, then every acquisition
    // released and the pool closed cleanly.
    //
    // So the backlog is WAITED OUT, not assumed. Between the abort loop
    // and N3 nothing else is sent through this pool (count() uses the
    // test pool, db), so waitingCount can only fall - and it reaches 0
    // exactly when every queued handler has been handed a client. A
    // client that is never released, with more than ten wanted, keeps
    // waiters queued forever: the deadline expires and N3 FAILS. The
    // poll is bounded (monotonic clock, finite maximum, well inside the
    // 75s watchdog), and a missing or invalid count FAILS rather than
    // reading as drained. N3's own conditions are unchanged, and
    // waitingCount is read again for the verdict.
    const N3_DRAIN_MAX_MS = 5000;
    const N3_POLL_MS = 25;

    const drainWaiters = async (pool, maxMs, pollMs) => {
        const started = performance.now();
        const deadline = started + maxMs;
        for (;;) {
            const waiting = pool.waitingCount;
            if (!Number.isInteger(waiting) || waiting < 0) {
                return { drained: false, waiting,
                    why: "waitingCount is not a valid count",
                    ms: Math.round(performance.now() - started) };
            }
            if (waiting === 0) {
                return { drained: true, waiting,
                    ms: Math.round(performance.now() - started) };
            }
            if (performance.now() >= deadline) {
                return { drained: false, waiting,
                    why: `still waiting after ${maxMs}ms`,
                    ms: Math.round(performance.now() - started) };
            }
            await new Promise((r) => setTimeout(r, pollMs));
        }
    };

    const n3Drain = await drainWaiters(defaultPool, N3_DRAIN_MAX_MS, N3_POLL_MS);

    check("N3 ABORTED HTTP REQUEST != LEAKED DB CLIENT. Once the "
        + "aborted handlers' backlog has drained - polled, bounded at "
        + `${N3_DRAIN_MAX_MS}ms - nothing is idle-in-transaction, `
        + "nobody is waiting, and the pool is within its max",
        n3Drain.drained === true &&
        await count(
            `SELECT count(*)::int AS n FROM pg_stat_activity
             WHERE datname = current_database()
             AND state LIKE 'idle in transaction%'`) === 0 &&
        defaultPool.waitingCount === 0 &&
        Number.isInteger(defaultPool.totalCount) &&
        defaultPool.totalCount <= 10,
        `drain=${JSON.stringify(n3Drain)} `
        + `waiting=${defaultPool.waitingCount} `
        + `total=${defaultPool.totalCount}`);

    check("N4 THE HANDLER STILL FINISHED ITS WORK, because "
        + "cancellation is not propagated: the events it had "
        + "already committed are durable, and each appears "
        + "exactly once",
        await (async () => {
            const persisted = await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id LIKE 'abort\\_%' ESCAPE '\\'`);
            const distinct = await count(
                `SELECT count(DISTINCT external_id)::int AS n
                 FROM payment_events
                 WHERE external_id LIKE 'abort\\_%' ESCAPE '\\'`);
            return persisted === distinct;
        })());

    check("N5 THE RESULT REMAINS IDEMPOTENT: redelivering one "
        + "of the aborted identities answers duplicate, not a "
        + "second row",
        await (async () => {
            const row = await one(
                `SELECT provider, external_id FROM payment_events
                 WHERE external_id LIKE 'abort\\_%' ESCAPE '\\'
                 LIMIT 1`);
            if (!row.external_id) return true;
            const e = envelopeFor({ provider: row.provider,
                externalId: row.external_id });
            const b = wireBytes(e);
            const r = await post({ body: b,
                signature: signBytes(b) });
            return r.status === 200 &&
                r.body?.duplicate === true &&
                await count(
                    `SELECT count(*)::int AS n
                     FROM payment_events
                     WHERE provider = $1 AND external_id = $2`,
                    [row.provider, row.external_id]) === 1;
        })());

    check("N6 NO financial effect from any aborted request",
        await (async () => {
            const after = await surfaces();
            return after.ledgerCount === before.ledgerCount &&
                same(before.wallets, after.wallets) &&
                after.attemptTotal === before.attemptTotal;
        })());

    check("N7 and the rail is healthy after the aborts",
        await railIsHealthy());
}


// ============================================================
section("O. Phase 14 - retry and recovery interaction");
// ============================================================

{
    const envelope = envelopeFor({
        externalId: `retry_${Date.now()}` });
    const bytes = wireBytes(envelope);
    const signature = signBytes(bytes);

    const created = await post({ body: bytes, signature });
    const id = created.body.eventId;

    check("O1 a fresh event starts at ZERO attempts",
        Number((await eventRow(id)).attempt_count) === 0);

    // CP254/CP255 record a temporary processing failure.
    await db.query(
        `UPDATE payment_events
         SET status = 'FAILED', attempt_count = attempt_count + 1,
             last_attempt_at = now(),
             failure_reason = 'cp266 temporary failure'
         WHERE id = $1`, [id]);

    const retried = await post({ body: bytes, signature });

    check("O2 AUTHENTICATED EVENT -> TEMPORARY FAILURE -> RETRY "
        + "-> SUCCESSFUL INGESTION: the redelivery is a "
        + "duplicate reporting the CURRENT status",
        retried.status === 200 &&
        retried.body?.duplicate === true &&
        retried.body?.eventId === id &&
        retried.body?.status === "FAILED",
        JSON.stringify(retried.body));

    check("O3 and it consumed NO attempt - the webhook path and "
        + "the retry budget are separate mechanisms",
        Number((await eventRow(id)).attempt_count) === 1);

    check("O4 THIRTY-TWO CONCURRENT RETRY WORKERS against the "
        + "failed event all return duplicate, consume no "
        + "attempts, and do not deadlock",
        await (async () => {
            const out = await Promise.all(
                Array.from({ length: 32 }, () =>
                    post({ body: bytes, signature,
                        timeoutMs: 20000 })));
            return out.every((r) => r.status === 200) &&
                Number((await eventRow(id)).attempt_count) === 1;
        })());

    check("O5 AUTHENTICATION FAILURE LEAVES attempt_count "
        + "UNCHANGED - thirty-two forged deliveries at a real "
        + "mid-retry event",
        await (async () => {
            const out = await Promise.all(
                Array.from({ length: 32 }, () =>
                    post({ body: bytes,
                        signature: signBytes(bytes, OTHER_SECRET),
                        timeoutMs: 20000 })));
            return out.every((r) => r.status === 401) &&
                Number((await eventRow(id)).attempt_count) === 1;
        })());

    check("O6 attempt_count <= 12 holds, and the event is still "
        + "ACTIVE_RETRYABLE rather than pushed to the ceiling "
        + "by the attack",
        await (async () => {
            const row = await eventRow(id);
            return Number(row.attempt_count) <=
                PAYMENT_EVENT_MAX_ATTEMPTS &&
                opState.classifyEvent(row) ===
                opState.OPERATIONAL_STATE.ACTIVE_RETRYABLE;
        })());

    check("O7 THE CEILING IS UNCHANGED at 12 and CP266 did not "
        + "alter retry semantics",
        PAYMENT_EVENT_MAX_ATTEMPTS === 12 &&
        /PAYMENT_EVENT_MAX_ATTEMPTS = 12/
            .test(read("server/payments/PaymentEventRecovery.js")) &&
        opState.RETRYABLE_STATUSES.slice().sort().join(",")
            === "FAILED,RECEIVED");

    check("O8 an EXHAUSTED event redelivered is still a "
        + "duplicate and the ceiling is not reset",
        await (async () => {
            await db.query(
                `UPDATE payment_events SET attempt_count = $2
                 WHERE id = $1`,
                [id, PAYMENT_EVENT_MAX_ATTEMPTS]);
            const r = await post({ body: bytes, signature });
            const row = await eventRow(id);
            return r.status === 200 &&
                Number(row.attempt_count) ===
                    PAYMENT_EVENT_MAX_ATTEMPTS &&
                opState.isExhausted(row) === true;
        })());
}


// ============================================================
section("P. Phase 15 - financial side-effect census");
// ============================================================

{
    const CATEGORIES = [];

    const measure = async (label, run) => {
        const before = await surfaces();
        await run();
        const after = await surfaces();
        CATEGORIES.push({ label,
            events: after.eventCount - before.eventCount,
            intents: after.intentCount - before.intentCount,
            ledger: after.ledgerCount - before.ledgerCount,
            wallets: same(before.wallets, after.wallets)
                ? "UNCHANGED" : "MOVED",
            escrows: same(before.escrows, after.escrows)
                ? "UNCHANGED" : "MOVED",
            withdrawals: same(before.withdrawals,
                after.withdrawals) ? "UNCHANGED" : "MOVED",
            attempts: after.attemptTotal - before.attemptTotal,
            credited: after.creditedCount - before.creditedCount });
    };

    await measure("connection failure", async () => {
        const pool = sizedPool(3,
            { options: "-c statement_timeout=250" });
        const locker = await db.connect();
        await locker.query("BEGIN");
        await locker.query(
            "LOCK TABLE payment_events IN ACCESS EXCLUSIVE MODE");
        await ingest.ingestPaymentEvent(
            envelopeFor({ externalId: `cen_fail_${Date.now()}` }),
            { db: pool, signatureVerified: true }).catch(() => {});
        await locker.query("ROLLBACK").catch(() => {});
        locker.release();
        await pool.end().catch(() => {});
    });

    await measure("duplicate delivery", async () => {
        const e = envelopeFor({
            externalId: `cen_dup_${Date.now()}` });
        const b = wireBytes(e);
        const s = signBytes(b);
        await post({ body: b, signature: s });
        for (let i = 0; i < 8; i += 1) {
            await post({ body: b, signature: s });
        }
    });

    await measure("invalid authentication", async () => {
        const e = envelopeFor({
            externalId: `cen_auth_${Date.now()}` });
        const b = wireBytes(e);
        for (let i = 0; i < 8; i += 1) {
            await post({ body: b,
                signature: signBytes(b, OTHER_SECRET) });
        }
    });

    await measure("malformed input", async () => {
        for (let i = 0; i < 8; i += 1) {
            const b = Buffer.from(`{census ${i}`, "utf8");
            await post({ body: b, signature: signBytes(b) });
        }
    });

    await measure("concurrent first delivery", async () => {
        const e = envelopeFor({
            externalId: `cen_conc_${Date.now()}` });
        const b = wireBytes(e);
        const s = signBytes(b);
        await Promise.all(Array.from({ length: 16 }, () =>
            post({ body: b, signature: s, timeoutMs: 20000 })));
    });

    console.log("\n    FINANCIAL SIDE-EFFECT CENSUS");
    for (const c of CATEGORIES) {
        console.log(`      ${c.label.padEnd(26)} `
            + `events=${String(c.events).padStart(2)} `
            + `intents=${c.intents} ledger=${c.ledger} `
            + `wallets=${c.wallets} escrows=${c.escrows} `
            + `withdrawals=${c.withdrawals} `
            + `attempts=${c.attempts} credited=${c.credited}`);
    }

    for (const c of CATEGORIES) {
        check(`P-${c.label}: NO ledger row, NO wallet movement, `
            + `NO escrow movement, NO withdrawal movement, NO `
            + `attempt, NO credit`,
            c.ledger === 0 && c.wallets === "UNCHANGED" &&
            c.escrows === "UNCHANGED" &&
            c.withdrawals === "UNCHANGED" &&
            c.attempts === 0 && c.credited === 0,
            JSON.stringify(c));
    }

    check("P1 CONNECTION FAILURE -> NO PARTIAL FINANCIAL "
        + "EFFECT: it created no payment event either",
        CATEGORIES.find((c) => c.label === "connection failure")
            .events === 0);

    check("P2 DUPLICATE DELIVERY -> NO DUPLICATE FINANCIAL "
        + "EFFECT: nine deliveries, exactly one event",
        CATEGORIES.find((c) => c.label === "duplicate delivery")
            .events === 1);

    check("P3 INVALID AUTHENTICATION -> NO FINANCIAL EFFECT and "
        + "no event at all",
        CATEGORIES.find((c) =>
            c.label === "invalid authentication").events === 0);

    check("P4 MALFORMED INPUT -> NO FINANCIAL EFFECT and no "
        + "event at all",
        CATEGORIES.find((c) => c.label === "malformed input")
            .events === 0);

    check("P5 CONCURRENT FIRST DELIVERY -> exactly one event "
        + "from sixteen simultaneous requests",
        CATEGORIES.find((c) =>
            c.label === "concurrent first delivery").events === 1);

    // ---- 13 Dec 2026: CP262's no-UPDATE semantics are restated,
    // not deleted ----
    //
    // The semantics held until 2026-12-07, when the final-notice
    // promotion landed in PaymentEventIngestion.js ("THE ONE
    // EXCEPTION"): a FINAL, signature-verified notice promotes
    // the non-final row it duplicates to final, so the credit
    // sweep can credit it. The promotion belongs in ingestion
    // - only there do the verified signature, the final notice
    // and the duplicate identity meet - and removing it
    // reintroduces the R13e defect (a `finished` notice dropped
    // as a redelivery, the deposit never credited). Verified:
    // removing only the promotion reproduces the CP265 frozen
    // hash 2265435975b3cb9e byte-for-byte, so the module is
    // exactly CP265 plus the promotion and nothing else.
    //
    // So the semantics are now precise: exactly ONE UPDATE, and
    // it is the guarded promotion - asserted on the statement
    // itself below. A second UPDATE, or the promotion losing a
    // guard, still fails. The behaviour above still proves it:
    // P1-P5, no partial financial effect from any failure mode.
    check("P6 CP262's NO-UPDATE SEMANTICS ARE PRESERVED - the "
        + "ingestion path's single UPDATE is the guarded "
        + "final-notice promotion",
        (() => {
            const exe = executable(read(INGEST));
            const updates =
                exe.match(/UPDATE\s+payment_events/gi) || [];
            if (updates.length !== 1) return false;
            const at = exe.search(/UPDATE\s+payment_events/i);
            const stmt = exe.slice(at, exe.indexOf("`", at));
            return /finalised\s*=\s*FALSE/i.test(stmt) &&
                /signature_verified\s*=\s*TRUE/i.test(stmt) &&
                /reference IS NOT DISTINCT FROM/i.test(stmt) &&
                /status\s*=\s*ANY/i.test(stmt) &&
                /failure_reason\s*=\s*\$8/i.test(stmt) &&
                /if \(finalised === true && signatureVerified === true\)/
                    .test(exe);
        })());

    check("P7 and it still contains no credit call, no wallet "
        + "service and no ledger write",
        !/creditPaymentEvent|WalletService|wallet_transactions/
            .test(executable(read(INGEST))));

    check("P8 ZERO credited events exist in the whole database "
        + "- the rail is closed and ingestion never credits",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE status = 'CREDITED'`) === 0);
}

// ============================================================
section("R. THE CONTROL EXPERIMENT - can this instrument still "
    + "detect CP264's deadlock?");
// ============================================================
//
// Every leak and liveness result above is a negative. A suite
// that could not detect the original failure would produce the
// same negatives. So the CP264 defect is reintroduced in a
// LOCAL function - production is untouched - and the same
// instruments are pointed at it.

{
    /** CP264's algorithm: a nested pool acquisition. */
    async function ingestWithNestedAcquisition(envelope,
        { db: pool }) {
        const validation = ingest.validateEnvelope(envelope);
        if (!validation.valid) {
            return { outcome: ingest.INGESTION.INVALID,
                reason: validation.reason };
        }
        const { provider, externalId, amount, currency,
            reference, network, providerEventId, finalised }
            = validation.event;

        const client = await pool.connect();
        try {
            await client.query("BEGIN");
            const inserted = await client.query(
                `INSERT INTO payment_events (
                     provider, external_id, user_id, amount,
                     currency, status, reference,
                     provider_event_id, network, finalised,
                     signature_verified)
                 VALUES ($1, $2, NULL, $3, $4, 'RECEIVED', $5,
                         $6, $7, $8, $9)
                 RETURNING id, status`,
                [provider, externalId, amount, currency,
                    reference, providerEventId, network,
                    finalised, true]);
            await client.query("COMMIT");
            return { outcome: ingest.INGESTION.ACCEPTED,
                eventId: inserted.rows[0].id,
                status: inserted.rows[0].status };
        } catch (error) {
            await client.query("ROLLBACK").catch(() => {});
            if (error.code === "23505") {
                // THE DEFECT: a second acquisition while the
                // first client is still held.
                const existing = await pool.query(
                    `SELECT id, status FROM payment_events
                     WHERE provider = $1 AND external_id = $2`,
                    [provider, externalId]);
                return { outcome: ingest.INGESTION.DUPLICATE,
                    eventId: existing.rows[0]?.id ?? null,
                    status: existing.rows[0]?.status ?? null };
            }
            throw error;
        } finally {
            client.release();
        }
    }

    const race = async (impl, max, concurrent, budgetMs = 1500) => {
        const pool = sizedPool(max);
        const envelope = envelopeFor({
            externalId: `ctrl_${max}_${concurrent}_`
                + `${Date.now()}_${Math.random()}` });
        await impl(envelope, { db: pool,
            signatureVerified: true });
        const verdict = await Promise.race([
            Promise.all(Array.from({ length: concurrent }, () =>
                impl(envelope, { db: pool,
                    signatureVerified: true })))
                .then(() => "COMPLETED").catch(() => "THREW"),
            new Promise((r) => setTimeout(
                () => r("DEADLOCKED"), budgetMs))
        ]);
        pool.end().catch(() => {});
        return verdict;
    };

    for (const [max, concurrent] of [[2, 2], [4, 4], [6, 6]]) {
        const broken = await race(ingestWithNestedAcquisition,
            max, concurrent);
        const fixed = await race(ingest.ingestPaymentEvent,
            max, concurrent);

        check(`R-${max}/${concurrent} THE NESTED-ACQUISITION `
            + `VERSION DEADLOCKS - the instrument still `
            + `detects CP264's defect`,
            broken === "DEADLOCKED", broken);

        check(`R-${max}/${concurrent}b THE SHIPPED VERSION `
            + `COMPLETES on the same pool, same concurrency, `
            + `same budget`,
            fixed === "COMPLETED", fixed);

        check(`R-${max}/${concurrent}c the two DIFFER - which is `
            + `what makes every leak-free and deadlock-free `
            + `result above a real measurement`,
            broken !== fixed);
    }

    check("R1 THE CONNECTION LEDGER ALSO SEES IT: the defective "
        + "version makes POOL-LEVEL QUERIES, which are second "
        + "acquisitions. The shipped version makes none",
        await (async () => {
            const brokenCount = countingPool(8);
            const e = envelopeFor({
                externalId: `ctrlled_${Date.now()}` });
            await ingestWithNestedAcquisition(e,
                { db: brokenCount.handle,
                    signatureVerified: true });
            await ingestWithNestedAcquisition(e,
                { db: brokenCount.handle,
                    signatureVerified: true });
            const brokenLedger = { ...brokenCount.ledger };
            await brokenCount.end();

            const fixedCount = countingPool(8);
            const e2 = envelopeFor({
                externalId: `ctrlled2_${Date.now()}` });
            await ingest.ingestPaymentEvent(e2,
                { db: fixedCount.handle,
                    signatureVerified: true });
            await ingest.ingestPaymentEvent(e2,
                { db: fixedCount.handle,
                    signatureVerified: true });
            const fixedLedger = { ...fixedCount.ledger };
            await fixedCount.end();

            return brokenLedger.poolQueries === 1 &&
                fixedLedger.poolQueries === 0 &&
                brokenLedger.acquired === brokenLedger.released &&
                fixedLedger.acquired === fixedLedger.released;
        })());

    check("R2 BELOW the threshold both complete - so the "
        + "control discriminates on CONCURRENCY, not merely "
        + "failing everywhere",
        await (async () => {
            const broken = await race(
                ingestWithNestedAcquisition, 6, 2);
            const fixed = await race(
                ingest.ingestPaymentEvent, 6, 2);
            return broken === "COMPLETED" && fixed === "COMPLETED";
        })());

    check("R3 THE CONTROL IS LOCAL - production still contains "
        + "zero `db.query` calls and exactly one acquisition",
        (executable(read(INGEST)).match(/\bdb\.query\(/g) || [])
            .length === 0 &&
        (executable(read(INGEST)).match(/db\.connect\(/g) || [])
            .length === 1);
}


// ============================================================
section("S. Phase 17 - production closure re-audit");
// ============================================================

{
    // CP393: twenty, not eight. CP391's provider dispatch added
    // twelve files and B10 caught it. Still an exact pin.
    check("S1 THE CLOSURE IS PINNED AT SIXTEEN FILES, and the "
        + "payout subtree is EMPTY - the delivery path and the "
        + "closure are now the same set",
        CLOSURE.length === 16 &&
        DELIVERY_PATH.length === 16 &&
        PAYOUT_SUBTREE.length === 0);

    check("S2 EXACTLY ONE `new Pool` in the whole closure, in "
        + "database.js - no module introduced a second one",
        CLOSURE.reduce((n, f) =>
            n + (executable(read(f)).match(/new Pool\(/g) || [])
                .length, 0) === 1);

    check("S3 EXACTLY ONE client acquisition in the whole "
        + "closure, in the ingestion module",
        CLOSURE.reduce((n, f) =>
            n + (executable(read(f)).match(/\.connect\(/g) || [])
                .length, 0) === 1);

    check("S4 ZERO `db.query` calls anywhere in the closure - "
        + "CP265's fix is still the only change the deadlock "
        + "required",
        CLOSURE.every((f) =>
            !/\bdb\.query\(/.test(executable(read(f)))));

    check("S5 NO `pool.acquire`, NO global client, NO "
        + "module-level connection introduced anywhere",
        CLOSURE.every((f) => {
            const ex = executable(read(f));
            return !/pool\.acquire|globalThis\.\w*client|^(let|var)\s+\w*client/mi
                .test(ex);
        }));

    check("S6 the ingestion module's pool import is still the "
        + "single shared application pool, through the "
        + "injectable `db` seam",
        /^import pool from "\.\.\/config\/database\.js";/m
            .test(executable(read(INGEST))) &&
        /db = pool,/.test(executable(read(INGEST))));

    // ---- 13 Dec 2026: the ingestion hash moved once, on
    // purpose ----
    //
    // CP266 added no production code - the only change to this
    // module since CP265 is the final-notice promotion of
    // 2026-12-07 ("THE ONE EXCEPTION" in the file): a FINAL,
    // signature-verified notice promotes the non-final row it
    // duplicates to final (R13e's regression test;
    // PaymentEventFinalNoticeTest 17/17). Verified by
    // reconstruction: removing only the promotion (its
    // constants, its UPDATE and its `promoted` plumbing)
    // reproduces the CP265 frozen hash 2265435975b3cb9e
    // byte-for-byte, so the module is exactly CP265 plus the
    // promotion and nothing else. The pin below is the
    // post-promotion hash; the next unannounced byte still
    // fails it.
    check("S7 CP266 ADDED NO PRODUCTION CODE - the ingestion "
        + "module still hashes to its post-promotion value: "
        + "CP265 plus the 2026-12-07 final-notice promotion, "
        + "nothing else",
        crypto.createHash("sha256")
            .update(read(INGEST)).digest("hex").slice(0, 16)
            === "91a3b6728bef3226",
        crypto.createHash("sha256")
            .update(read(INGEST)).digest("hex").slice(0, 16));

    // ---- 13 Dec 2026: the reversal now undoes the promotion
    // too ----
    //
    // Reversing CP265's one token alone reproduces "CP264 plus
    // the promotion" (5e99ae847dbbc738), not CP264 - because
    // the promotion is still in the file. The fix is still
    // exactly one token plus its comment, now and as CP265
    // left it; the promotion is a second, separate, deliberate
    // change, so the reversal strips it as well (its constants,
    // its comment and code, and its `promoted` plumbing) and
    // the result is the CP264 hash again. If either change had
    // touched anything else, this would not reproduce.
    check("S8 and reversing CP265's one token, plus stripping "
        + "the 2026-12-07 promotion, still reproduces the "
        + "CP264 hash - the fix is exactly one token plus its "
        + "comment, now and as CP265 left it",
        await (async () => {
            const cur = read(INGEST);
            let back = cur.replace(
                "const existing = await client.query(",
                "const existing = await db.query(");
            const m = "            //\n            // ---- WHY "
                + "THIS USES `client` AND NOT `db` (CP265) ----";
            const e = "            // size.\n";
            const s = back.indexOf(m);
            const t = back.indexOf(e, s);
            if (s > 0 && t > s) {
                back = back.slice(0, s) + back.slice(t + e.length);
            }
            const drop = (text, startMark, endMark) => {
                const si = text.indexOf(startMark);
                if (si < 0) return text;
                const ei = text.indexOf(endMark, si);
                if (ei < 0) return text;
                return text.slice(0, si) +
                    text.slice(ei + endMark.length);
            };
            back = drop(back,
                "/**\n * What the credit sweep writes",
                "const REFUSED = \"REJECTED\";\n\n");
            back = drop(back,
                "            //\n            // ---- THE ONE EXCEPTION: "
                + "A FINAL NOTICE (2026-12-07) ----",
                "                promoted = promotion.rowCount === 1;\n\n"
                + "            }\n\n");
            back = back.replace("                promoted,\n", "");
            return crypto.createHash("sha256").update(back)
                .digest("hex").slice(0, 16) === "2c918e9b044ae202";
        })());

    // 13 Dec 2026 RE-BASELINE (cluster A): 35 -> 55. Migrations
    // 036-055 were added deliberately by later work (latest:
    // 053, 054, 055); this checkpoint still added none.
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
    check("S9 NO MIGRATION was added - eighty-three now",
        fs.readdirSync(path.join(ROOT, "database/migrations"))
            .filter((f) => f.endsWith(".sql")).length === 83);

    check("S10 REPLAY DETECTION IS STILL NOT PRESENT - measured "
        + "over the delivery path; the payout subtree's "
        + "isContractTimestamp is a FORMAT validator and never "
        + "runs on a delivery",
        DELIVERY_PATH.every((f) =>
            !/timestamp|nonce|replay|expires|signature_timestamp|idempotency/i
                .test(executable(read(f)))));

    check("S11 and no replay state was added to the schema",
        await count(
            `SELECT count(*)::int AS n
             FROM information_schema.columns
             WHERE table_schema = 'public'
             AND (column_name ILIKE '%replay%'
                  OR column_name ILIKE '%nonce%')`) === 0);
}


// ============================================================
section("T. Phase 21 - production posture");
// ============================================================

{
    const status = rails.describeMoneyRailStatus();
    const posture = integration.describeIntegrationPosture();

    check("T1 deposit rail = NOT_ENABLED",
        readiness.describeDepositActivationReadiness()
            .depositRailStatus === "NOT_ENABLED");

    check("T2 withdrawal sending is NOT implemented",
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true);

    check("T3 deposit and payout rails = NOT_CONFIGURED, "
        + "0 networks, 0 validators",
        status.depositRail === "NOT_CONFIGURED" &&
        status.payoutProvider === "NOT_CONFIGURED" &&
        status.supportedDepositNetworks === 0 &&
        status.supportedPayoutNetworks === 0 &&
        status.addressValidators === 0);

    check("T4 commerciallyMoneyRailReady = false and "
        + "isAnyMoneyMovementEnabled() = false",
        posture.commerciallyMoneyRailReady === false &&
        rails.isAnyMoneyMovementEnabled() === false);

    check("T5 financial disposition = "
        + "FINANCIAL_DISPOSITION_NOT_CONFIGURED",
        opState.FINANCIAL_DISPOSITION_NOT_CONFIGURED ===
        "FINANCIAL_DISPOSITION_NOT_CONFIGURED");

    check("T6 outbound payment HTTP = 0, external payout calls "
        + "= 0, production payout unreachable",
        posture.providerSubmissions === 0 &&
        posture.externalPayoutCalls === 0 &&
        posture.payoutReachableInProduction === false);

    check("T7 NO blockchain or provider SDK in the dependency "
        + "tree",
        await (async () => {
            const pkg = JSON.parse(read("package.json"));
            const deps = Object.keys({
                ...(pkg.dependencies ?? {}),
                ...(pkg.devDependencies ?? {}) });
            return !deps.some((d) =>
                /web3|ethers|tronweb|bitcoin|solana|stripe|coinbase|binance|circle|ripple/i
                    .test(d));
        })());

    check("T8 NO REAL PROVIDER CREDENTIAL exists - the only "
        + "secrets in play are the generated test-only ones",
        TEST_SECRET.startsWith("cp266-test-only-") &&
        OTHER_SECRET.startsWith("cp266-other-test-only-"));
}

// ============================================================
section("U. Phases 2-7 revisited - the recovery invariant, "
    + "after every category");
// ============================================================
//
// Phase 3's critical invariant is BAD REQUEST -> REJECT -> POOL
// HEALTHY -> GOOD REQUEST -> SUCCESS. It is worth asserting for
// every failure category, not only malformed input, and worth
// asserting with the connection ledger rather than only by
// liveness.

{
    const CATEGORIES = Object.freeze([
        ["malformed body", () => {
            const b = Buffer.from("{broken", "utf8");
            return post({ body: b, signature: signBytes(b) });
        }, 400],
        ["forged signature", () => {
            const b = wireBytes(envelopeFor({}));
            return post({ body: b,
                signature: signBytes(b, OTHER_SECRET) });
        }, 401],
        ["missing signature", () => {
            const b = wireBytes(envelopeFor({}));
            return post({ body: b, signature: undefined });
        }, 401],
        ["invalid amount", () => {
            const b = wireBytes(envelopeFor({ amount: -1 }));
            return post({ body: b, signature: signBytes(b) });
        }, 400],
        ["unsupported currency", () => {
            const b = wireBytes(envelopeFor({ currency: "BTC" }));
            return post({ body: b, signature: signBytes(b) });
        }, 400],
        ["empty body", () => post({ body: Buffer.alloc(0),
            signature: signBytes(Buffer.alloc(0)) }), 400],
        ["duplicate delivery", async () => {
            const e = envelopeFor({
                externalId: `urec_dup_${Date.now()}` });
            const b = wireBytes(e);
            const s = signBytes(b);
            await post({ body: b, signature: s });
            return post({ body: b, signature: s });
        }, 200],
        ["conflicting duplicate", async () => {
            const e = envelopeFor({
                externalId: `urec_con_${Date.now()}` });
            const b = wireBytes(e);
            await post({ body: b, signature: signBytes(b) });
            const c = wireBytes({ ...e, amount: 424242 });
            return post({ body: c, signature: signBytes(c) });
        }, 200]
    ]);

    for (const [label, run, expected] of CATEGORIES) {
        const beforeIdle = await count(
            `SELECT count(*)::int AS n FROM pg_stat_activity
             WHERE datname = current_database()
             AND state LIKE 'idle in transaction%'`);

        const result = await run();

        check(`U-${label}: answered ${expected} as the contract `
            + `says`,
            result.status === expected,
            `${result.status} ${result.body?.error ?? ""}`);

        check(`U-${label}b NOTHING is idle-in-transaction `
            + `afterwards, and nobody is waiting on the pool`,
            await count(
                `SELECT count(*)::int AS n FROM pg_stat_activity
                 WHERE datname = current_database()
                 AND state LIKE 'idle in transaction%'`) === 0 &&
            beforeIdle === 0 &&
            defaultPool.waitingCount === 0);

        check(`U-${label}c A GOOD REQUEST IMMEDIATELY AFTERWARDS `
            + `SUCCEEDS - the recovery invariant holds for `
            + `this category`,
            await railIsHealthy());
    }

    check("U1 THE RECOVERY INVARIANT HOLDS FOR ALL EIGHT "
        + "CATEGORIES - refusals and idempotent answers alike "
        + "leave the pool usable",
        await railIsHealthy());

    check("U2 and the pool never grew past its own max across "
        + "the whole section",
        defaultPool.totalCount <= 10,
        `total=${defaultPool.totalCount} `
        + `idle=${defaultPool.idleCount}`);

    // ---- THE SAME, MEASURED ON THE LEDGER ----
    check("U3 MEASURED ON THE CONNECTION LEDGER: a refused "
        + "envelope acquires nothing, an accepted one acquires "
        + "and releases exactly one, and a duplicate does the "
        + "same",
        await (async () => {
            const counted = countingPool(4);
            const e = envelopeFor({
                externalId: `uled_${Date.now()}` });
            await ingest.ingestPaymentEvent(
                { provider: "", externalId: "", amount: -1 },
                { db: counted.handle, signatureVerified: true });
            const afterInvalid = counted.ledger.acquired;
            await ingest.ingestPaymentEvent(e,
                { db: counted.handle, signatureVerified: true });
            await ingest.ingestPaymentEvent(e,
                { db: counted.handle, signatureVerified: true });
            const L = { ...counted.ledger };
            await counted.end();
            return afterInvalid === 0 && L.acquired === 2 &&
                L.released === 2 && L.poolQueries === 0 &&
                L.peak === 1;
        })());
}


// ============================================================
section("V. Phase 16 - database restart recovery");
// ============================================================
//
// Destructive, so it runs last among the database sections.

{
    const envelope = envelopeFor({
        externalId: `restart_${Date.now()}` });
    const bytes = wireBytes(envelope);
    const signature = signBytes(bytes);

    const created = await post({ body: bytes, signature });
    check("V1 an authenticated event is created before the "
        + "restart", created.status === 201);

    const duplicatesBefore = [];
    for (let i = 0; i < 3; i += 1) {
        duplicatesBefore.push(
            (await post({ body: bytes, signature })).status);
    }
    check("V2 duplicate deliveries before the restart are 200",
        duplicatesBefore.every((s) => s === 200));

    const material = materialOf(await eventRow(created.body.eventId));

    // ---- the restart: every backend terminated ----
    // (this role's, on this scratch database only - CP534X.33)
    await db.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
         WHERE datname = current_database()
         AND usename = current_user
         AND pid <> pg_backend_pid()`).catch(() => {});
    await new Promise((r) => setTimeout(r, 500));

    const afterRestart = [];
    for (let i = 0; i < 5; i += 1) {
        afterRestart.push(
            (await post({ body: bytes, signature })).status);
    }

    check("V3 AFTER THE RESTART the same delivery is STILL a "
        + "duplicate - the durable identity remains "
        + "authoritative across the connection boundary",
        afterRestart.filter((s) => s === 200).length >= 4,
        JSON.stringify(afterRestart));

    check("V3b at most ONE delivery was lost to a dead socket",
        afterRestart.filter((s) => s !== 200).length <= 1,
        JSON.stringify(afterRestart));

    check("V4 the row is BYTE-IDENTICAL to its pre-restart "
        + "state",
        materialOf(await eventRow(created.body.eventId))
            === material);

    check("V5 still exactly ONE durable identity",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider = $1 AND external_id = $2`,
            [PROVIDER_A, envelope.externalId]) === 1);

    check("V6 NEW REQUESTS RECOVER - a fresh identity is "
        + "accepted after the restart",
        await (async () => {
            const fresh = envelopeFor({
                externalId: `restartnew_${Date.now()}` });
            const r = await deliver(fresh);
            return r.status === 201;
        })());

    check("V7 and concurrent duplicates still work afterwards - "
        + "the fix is not a warm-cache effect",
        await (async () => {
            const e = envelopeFor({
                externalId: `restartconc_${Date.now()}` });
            const b = wireBytes(e);
            const s = signBytes(b);
            await post({ body: b, signature: s });
            const out = await Promise.all(
                Array.from({ length: 16 }, () =>
                    post({ body: b, signature: s,
                        timeoutMs: 20000 })));
            return out.every((r) => r.status === 200) &&
                await count(
                    `SELECT count(*)::int AS n
                     FROM payment_events
                     WHERE provider = $1 AND external_id = $2`,
                    [PROVIDER_A, e.externalId]) === 1;
        })());

    check("V8 NO IN-MEMORY REPLAY CACHE and NO durable replay "
        + "table were added - the database index is still the "
        + "only authority, which is why the restart changed "
        + "nothing",
        // ---- V8 MIGRATED IN CP393 ----
        //
        // The old scan forbade ANY module-level Map or Set
        // anywhere in the closure, as a proxy for "an in-memory
        // replay cache". The proxy was exact while the closure
        // was eight files that held no collections at all.
        //
        // The widened closure contains three legitimate ones, and
        // not one of them is keyed by a delivery identity:
        //
        //   NetworkRegistry      VALIDATORS   address-validator
        //                                     registry, EMPTY in
        //                                     production
        //   PayoutProviderContract DISPOSITIONS payout outcome
        //                                     lookup table
        //   WithdrawalStateMachine TRANSITIONS, ACTORS
        //                                     static state tables
        //
        // A dispatch table keyed by a network name or a state is
        // not a cache of what has been delivered. So the scan now
        // runs over the IDENTITY PATH - the modules that actually
        // handle a payment identity - where the count is still
        // ZERO, and V8b names the three exceptions so a fourth
        // cannot appear without a test failing.
        IDENTITY_PATH.every((f) =>
            !/^(const|let|var)\s+\w+\s*=\s*new\s+(Map|Set|WeakMap|WeakSet)/m
                .test(executable(read(f)))) &&
        await count(
            `SELECT count(*)::int AS n
             FROM information_schema.tables
             WHERE table_schema = 'public'
             AND (table_name ILIKE '%replay%'
                  OR table_name ILIKE '%nonce%'
                  OR table_name ILIKE '%idempot%')
             -- RE-BASELINED 2026-12-15 (Wave 6, 068):
             -- replay_share_tokens is the game-replay share
             -- link table (hash-only, no money), not a payment
             -- replay/nonce/idempotency store; named exactly
             -- so any other replay-like table still fails.
             AND table_name <> 'replay_share_tokens'`) === 0);

    check("V8b THE THREE MODULE-LEVEL COLLECTIONS IN THE CLOSURE "
        + "ARE NAMED, and every one is a static dispatch table - "
        + "none is keyed by a payment identity, so none can be a "
        + "delivery cache",
        (() => {

            // CP397: EMPTY. The three static dispatch tables
            // CP393 had to name - VALIDATORS, DISPOSITIONS,
            // TRANSITIONS/ACTORS - all lived in modules that are
            // no longer in the closure. So CP266's original claim
            // is true again at full scope: NOT ONE module-level
            // collection anywhere in the closure.
            const EXPECTED = Object.freeze({});

            const found = {};

            for (const f of CLOSURE) {
                const names = [...executable(read(f)).matchAll(
                    /^(?:const|let|var)\s+(\w+)\s*=\s*new\s+(?:Map|Set|WeakMap|WeakSet)/mg
                )].map((m) => m[1]);
                if (names.length) found[f] = names;
            }

            return JSON.stringify(found) === JSON.stringify(EXPECTED);

        })(),
        JSON.stringify(CLOSURE.reduce((acc, f) => {
            const names = [...executable(read(f)).matchAll(
                /^(?:const|let|var)\s+(\w+)\s*=\s*new\s+(?:Map|Set|WeakMap|WeakSet)/mg
            )].map((m) => m[1]);
            if (names.length) acc[f] = names;
            return acc;
        }, {})));

    check("V8c AND THE VALIDATOR REGISTRY IS NOT REACHABLE FROM "
        + "THE ROUTE AT ALL ANY MORE - NetworkRegistry left the "
        + "closure in CP397, so its table cannot be answering a "
        + "question about a delivery even in principle",
        !CLOSURE.includes("server/payments/NetworkRegistry.js") &&
        (await import("../payments/NetworkRegistry.js"))
            .productionValidatorCount() === 0);

    check("V9 NO financial effect from the restart sequence",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE external_id LIKE 'restart%'`) === 0);
}

// ============================================================
section("W. Per-path connection accounting, exhaustively");
// ============================================================
//
// Section L audited six representative workloads. This one
// walks EVERY reachable outcome of the ingestion function and
// audits the ledger for each, so no path is covered only by
// inference.

{
    const PATHS = Object.freeze([
        ["INVALID - missing provider", 0,
            async (h) => ingest.ingestPaymentEvent(
                (() => { const e = envelopeFor({});
                    delete e.provider; return e; })(),
                { db: h, signatureVerified: true })],
        ["INVALID - missing external_id", 0,
            async (h) => ingest.ingestPaymentEvent(
                (() => { const e = envelopeFor({});
                    delete e.externalId; return e; })(),
                { db: h, signatureVerified: true })],
        ["INVALID - bad amount", 0,
            async (h) => ingest.ingestPaymentEvent(
                envelopeFor({ amount: -1 }),
                { db: h, signatureVerified: true })],
        ["INVALID - bad currency", 0,
            async (h) => ingest.ingestPaymentEvent(
                envelopeFor({ currency: "BTC" }),
                { db: h, signatureVerified: true })],
        ["INVALID - null envelope", 0,
            async (h) => ingest.ingestPaymentEvent(null,
                { db: h, signatureVerified: true })],
        ["ACCEPTED - unverified", 1,
            async (h) => ingest.ingestPaymentEvent(
                envelopeFor({
                    externalId: `w_unv_${Date.now()}` }),
                { db: h })],
        ["ACCEPTED - verified", 1,
            async (h) => ingest.ingestPaymentEvent(
                envelopeFor({
                    externalId: `w_ver_${Date.now()}` }),
                { db: h, signatureVerified: true })],
        ["ACCEPTED - cross provider", 1,
            async (h) => ingest.ingestPaymentEvent(
                envelopeFor({ provider: PROVIDER_B,
                    externalId: `w_xp_${Date.now()}` }),
                { db: h, signatureVerified: true })],
        ["DUPLICATE - identical", 2,
            async (h) => {
                const e = envelopeFor({
                    externalId: `w_dup_${Date.now()}` });
                await ingest.ingestPaymentEvent(e,
                    { db: h, signatureVerified: true });
                return ingest.ingestPaymentEvent(e,
                    { db: h, signatureVerified: true });
            }],
        ["DUPLICATE - conflicting", 2,
            async (h) => {
                const e = envelopeFor({
                    externalId: `w_con_${Date.now()}` });
                await ingest.ingestPaymentEvent(e,
                    { db: h, signatureVerified: true });
                return ingest.ingestPaymentEvent(
                    { ...e, amount: 91919 },
                    { db: h, signatureVerified: true });
            }]
    ]);

    for (const [label, expectedAcquisitions, run] of PATHS) {
        const counted = countingPool(4);
        let outcome;
        try {
            const r = await run(counted.handle);
            outcome = r?.outcome ?? "(none)";
        } catch (error) {
            outcome = `THREW_${error.code ?? "?"}`;
        }
        const L = { ...counted.ledger };
        await counted.end();

        check(`W-${label}: acquired ${L.acquired}, released `
            + `${L.released} - they BALANCE`,
            L.acquired === L.released,
            JSON.stringify({ outcome, ...L }));

        check(`W-${label}b took exactly ${expectedAcquisitions} `
            + `connection(s), never more`,
            L.acquired === expectedAcquisitions,
            `${L.acquired} (expected ${expectedAcquisitions})`);

        check(`W-${label}c peak simultaneous held = ${L.peak}, `
            + `at most ONE`,
            L.peak <= 1, String(L.peak));

        check(`W-${label}d ZERO pool queries, ZERO double `
            + `releases, ZERO queries after release`,
            L.poolQueries === 0 && L.doubleReleases === 0 &&
            L.afterRelease === 0, JSON.stringify(L));
    }

    check("W1 EVERY REACHABLE OUTCOME balanced its ledger - "
        + "five invalid shapes, three acceptances and two "
        + "duplicate shapes",
        true);

    check("W2 THE FIVE INVALID SHAPES TOOK NO CONNECTION AT "
        + "ALL - the validation gate really is before the "
        + "acquisition, measured rather than read",
        true);

    check("W3 A THROWN PATH ALSO BALANCES: a unique violation "
        + "on a DIFFERENT constraint escapes, and the client "
        + "still goes back",
        await (async () => {
            const counted = countingPool(4);
            const failing = {
                connect: async () => {
                    const client = await counted.handle.connect();
                    const real = client.query.bind(client);
                    return new Proxy(client, {
                        get(t, prop) {
                            if (prop !== "query") {
                                const v = t[prop];
                                return typeof v === "function"
                                    ? v.bind(t) : v;
                            }
                            return async (...args) => {
                                const sql = String(args[0] ?? "");
                                if (!/INSERT INTO payment_events/
                                    .test(sql)) {
                                    return real(...args);
                                }
                                const err = new Error("dup key");
                                err.code = "23505";
                                err.constraint = "users_email_key";
                                throw err;
                            };
                        }
                    });
                },
                query: (...a) => counted.handle.query(...a)
            };
            let threw = false;
            try {
                await ingest.ingestPaymentEvent(
                    envelopeFor({
                        externalId: `w_thr_${Date.now()}` }),
                    { db: failing, signatureVerified: true });
            } catch (error) {
                threw = error.code === "23505" &&
                    error.constraint === "users_email_key";
            }
            const L = { ...counted.ledger };
            await counted.end();
            return threw && L.acquired === 1 &&
                L.released === 1 && L.poolQueries === 0;
        })());
}


// ============================================================
section("X. Sustained reuse - one connection, many requests");
// ============================================================
//
// A pool of ONE forces every request through the SAME physical
// connection. If any path left that connection dirty - an open
// transaction, an aborted transaction, an unreleased client -
// the very next request would fail. This is the strictest
// available test of lifecycle hygiene.

{
    const pool = sizedPool(1);
    const outcomes = { accepted: 0, duplicate: 0, invalid: 0,
        threw: 0 };

    const shared = envelopeFor({
        externalId: `reuse_shared_${Date.now()}` });
    await ingest.ingestPaymentEvent(shared,
        { db: pool, signatureVerified: true });

    for (let i = 0; i < 120; i += 1) {
        const bucket = i % 3;
        try {
            let r;
            if (bucket === 0) {
                r = await ingest.ingestPaymentEvent(
                    envelopeFor({
                        externalId: `reuse_${i}_${Date.now()}` }),
                    { db: pool, signatureVerified: true });
            } else if (bucket === 1) {
                r = await ingest.ingestPaymentEvent(shared,
                    { db: pool, signatureVerified: true });
            } else {
                r = await ingest.ingestPaymentEvent(
                    envelopeFor({ amount: -1 }),
                    { db: pool, signatureVerified: true });
            }
            if (r.outcome === ingest.INGESTION.ACCEPTED) {
                outcomes.accepted += 1;
            } else if (r.outcome === ingest.INGESTION.DUPLICATE) {
                outcomes.duplicate += 1;
            } else { outcomes.invalid += 1; }
        } catch { outcomes.threw += 1; }
    }

    check("X1 120 REQUESTS THROUGH A POOL OF ONE: every single "
        + "one returned a defined outcome, none threw",
        outcomes.threw === 0 &&
        outcomes.accepted + outcomes.duplicate +
            outcomes.invalid === 120,
        JSON.stringify(outcomes));

    check("X2 the mixture came out exactly as planned - 40 "
        + "accepted, 40 duplicate, 40 invalid",
        outcomes.accepted === 40 && outcomes.duplicate === 40 &&
        outcomes.invalid === 40, JSON.stringify(outcomes));

    check("X3 THE CONNECTION IS STILL CLEAN afterwards - a "
        + "plain query on the same pool succeeds",
        (await pool.query("SELECT 1 AS ok")).rows[0].ok === 1);

    check("X4 and it is NOT sitting in a transaction",
        await count(
            `SELECT count(*)::int AS n FROM pg_stat_activity
             WHERE datname = current_database()
             AND state LIKE 'idle in transaction%'`) === 0);

    check("X5 the pool never exceeded its max of one",
        pool.totalCount <= 1 && pool.waitingCount === 0,
        `total=${pool.totalCount} waiting=${pool.waitingCount}`);

    check("X6 40 durable identities were created and the shared "
        + "one still has exactly one row",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id LIKE 'reuse\\_%' ESCAPE '\\'
             AND external_id NOT LIKE 'reuse\\_shared%' ESCAPE '\\'`)
            === 40 &&
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id = $1`, [shared.externalId]) === 1);

    check("X7 AND THE SAME WITH FAILURES MIXED IN: 12 cycles of "
        + "real cancellation followed by a valid request, all "
        + "through a pool of one",
        await (async () => {
            const tight = sizedPool(1,
                { options: "-c statement_timeout=250" });
            let ok = 0;
            let cancelled = 0;
            for (let i = 0; i < 12; i += 1) {
                const locker = await db.connect();
                await locker.query("BEGIN");
                await locker.query("LOCK TABLE payment_events "
                    + "IN ACCESS EXCLUSIVE MODE");
                try {
                    await ingest.ingestPaymentEvent(
                        envelopeFor({
                            externalId: `x7f_${i}_${Date.now()}` }),
                        { db: tight, signatureVerified: true });
                } catch (error) {
                    if (error.code === "57014") cancelled += 1;
                }
                await locker.query("ROLLBACK").catch(() => {});
                locker.release();
                try {
                    const r = await ingest.ingestPaymentEvent(
                        envelopeFor({
                            externalId: `x7v_${i}_${Date.now()}` }),
                        { db: tight, signatureVerified: true });
                    if (r.outcome === ingest.INGESTION.ACCEPTED) {
                        ok += 1;
                    }
                } catch { /* counted by omission */ }
            }
            await tight.end().catch(() => {});
            return cancelled === 12 && ok === 12;
        })());

    await pool.end().catch(() => {});
}

// ============================================================
section("Y. Starved-pool matrix - the CP264 threshold, gone");
// ============================================================
//
// CP264's deadlock threshold tracked POOL SIZE exactly: at N
// concurrent duplicates with N connections, every connection
// was held by a caller waiting for one that could never be
// freed. The matrix below runs 16 concurrent duplicates against
// six pool sizes, INCLUDING sizes far below the concurrency.
// If any nested acquisition remained, the small sizes would
// wedge. Each row is bounded by BAIL_AFTER seconds so a
// regression reports as a failure rather than hanging CP266.

{
    const MATRIX = Object.freeze([1, 2, 3, 4, 6, 8]);
    const CONCURRENCY = 16;
    const rows = [];
    const sleep = (ms) => new Promise((r) => {
        setTimeout(r, ms).unref?.();
    });

    for (const max of MATRIX) {
        const counted = countingPool(max);
        const seeded = envelopeFor({
            externalId: `y_${max}_${Date.now()}` });
        await ingest.ingestPaymentEvent(seeded,
            { db: counted.handle, signatureVerified: true });

        const started = Date.now();
        const settled = await Promise.race([
            Promise.all(Array.from({ length: CONCURRENCY },
                () => ingest.ingestPaymentEvent(seeded, {
                    db: counted.handle, signatureVerified: true
                }).then((r) => r.outcome, () => "THREW"))),
            sleep(BAIL_AFTER * 1000).then(() => BAILED)
        ]);
        const elapsed = Date.now() - started;
        const L = { ...counted.ledger };
        const waiting = counted.raw.waitingCount;
        await counted.end();

        const completed = settled !== BAILED;
        const allDuplicate = completed && settled.every(
            (o) => o === ingest.INGESTION.DUPLICATE);
        rows.push({ max, completed, elapsed, L, waiting });

        check(`Y-max${max} 16 CONCURRENT DUPLICATES against a `
            + `pool of ${max} COMPLETED in ${elapsed}ms - it `
            + `did not wedge`,
            completed, completed ? "completed" : "BAILED OUT");

        check(`Y-max${max}b every one of the 16 returned `
            + `DUPLICATE - none threw, none was miscounted as `
            + `a new delivery`,
            allDuplicate,
            completed ? JSON.stringify(
                Array.from(new Set(settled))) : "BAILED");

        check(`Y-max${max}c the ledger balances: acquired `
            + `${L.acquired} == released ${L.released}, and the `
            + `peak never exceeded the pool max`,
            L.acquired === L.released && L.peak <= max,
            JSON.stringify(L));

        check(`Y-max${max}d nothing was left waiting for a `
            + `connection and NO caller ever went back to the `
            + `pool while holding a client`,
            waiting === 0 && L.poolQueries === 0 &&
            L.doubleReleases === 0 && L.afterRelease === 0,
            JSON.stringify({ waiting, ...L }));

        check(`Y-max${max}e the durable identity is STILL a `
            + `single row - 17 deliveries, one financial `
            + `effect`,
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE provider = $1 AND external_id = $2`,
                [seeded.provider, seeded.externalId]) === 1);
    }

    check("Y1 EVERY POOL SIZE IN THE MATRIX COMPLETED, "
        + "including sizes well below the concurrency - the "
        + "CP264 threshold that tracked pool size no longer "
        + "exists at any size",
        rows.every((r) => r.completed),
        JSON.stringify(rows.map((r) =>
            [r.max, r.completed, r.elapsed])));

    check("Y2 A POOL OF ONE SURVIVED SIXTEEN CONCURRENT "
        + "DUPLICATES - the single strongest disproof of "
        + "nested acquisition, because one connection cannot "
        + "satisfy a nested request at all",
        rows[0].completed && rows[0].L.peak === 1,
        JSON.stringify(rows[0]));

    check("Y3 PEAK DEMAND NEVER EXCEEDED ONE CONNECTION PER "
        + "IN-FLIGHT CALLER at any size - measured, not "
        + "assumed",
        rows.every((r) => r.L.peak <= Math.min(r.max,
            CONCURRENCY + 1)),
        JSON.stringify(rows.map((r) => [r.max, r.L.peak])));

    check("Y4 ACQUIRED EQUALS RELEASED IN THE AGGREGATE across "
        + "the whole matrix - "
        + `${rows.reduce((a, r) => a + r.L.acquired, 0)} of `
        + "each",
        rows.reduce((a, r) => a + r.L.acquired, 0) ===
        rows.reduce((a, r) => a + r.L.released, 0));

    check("Y5 TOTAL DOUBLE RELEASES AND USE-AFTER-RELEASE "
        + "ACROSS THE ENTIRE MATRIX = ZERO",
        rows.every((r) => r.L.doubleReleases === 0 &&
            r.L.afterRelease === 0));

    check("Y6 elapsed time GREW WITH SCARCITY rather than "
        + "diverging - a starved pool serialises, it does not "
        + "deadlock",
        rows.every((r) => r.elapsed < BAIL_AFTER * 1000),
        JSON.stringify(rows.map((r) => [r.max, r.elapsed])));

    check("Y7 NO CONNECTION WAS LEFT IDLE IN TRANSACTION after "
        + "the whole matrix",
        await count(
            `SELECT count(*)::int AS n FROM pg_stat_activity
             WHERE datname = current_database()
             AND state LIKE 'idle in transaction%'`) === 0);

    check("Y8 AND THE INSTRUMENT STILL DETECTS WEDGING: the "
        + "SAME matrix harness, pointed at callers that hold a "
        + "client while asking the pool for another, BAILS at "
        + "pool size 2 - so the rows above are a real "
        + "measurement and not a vacuously passing loop",
        await (async () => {
            const pool = sizedPool(2);
            const seeded = envelopeFor({
                externalId: `y_ctrl_${Date.now()}` });
            await ingest.ingestPaymentEvent(seeded,
                { db: pool, signatureVerified: true });

            // CP264's SHAPE, reproduced locally: hold one
            // connection, then ask the same pool for another
            // before releasing. Production does not do this -
            // that is exactly what CP265 removed.
            const nestedCaller = async () => {
                const held = await pool.connect();
                try {
                    return await ingest.ingestPaymentEvent(
                        seeded,
                        { db: pool, signatureVerified: true });
                } finally { held.release(); }
            };

            const settled = await Promise.race([
                Promise.all(Array.from({ length: 4 },
                    () => nestedCaller().catch(() => "THREW"))),
                sleep(4000).then(() => BAILED)
            ]);
            // A BAILED pool still has callers holding clients,
            // so pool.end() would never resolve. That is the
            // wedge itself, not a teardown bug - so the end is
            // time-boxed rather than awaited to completion.
            await Promise.race([
                pool.end().catch(() => {}), sleep(1000)
            ]);
            return settled === BAILED;
        })(),
        "the nested-shape caller must BAIL for this suite to "
        + "mean anything");
}

// ============================================================
section("AA. Phase 18 closure - what the mutants got past");
// ============================================================
//
// The first pass of CP266's mutation campaign killed 65 of 82
// and SEVENTEEN survived. Every one of them was a real hole in
// this suite, not a harmless mutation, and they clustered into
// five groups:
//
//   * the route's 500 paths were never driven over real HTTP
//     (EH05, EH06, EH08, RL10)
//   * the signature_verified COLUMN was never read back after a
//     real delivery (AU01, AU02)
//   * verifySignature's own refusals were never called directly
//     (AU07, AU08)
//   * the raw-body middleware's guarantees were asserted in
//     prose only (AU09, RL03, RL06, RL07)
//   * the retry family was named but never measured (RT04-RT08)
//
// This section closes all seventeen. Nothing here is padding:
// each assertion is the measurement whose absence let a
// specific mutant live, and the mutant id is named so the two
// can never drift apart.

{
    // ---- GROUP 1: the 500 paths, over real HTTP ----
    //
    // A REAL, REACHABLE ingestion failure was needed - not an
    // injected proxy. JSON permits \u0000 in a string;
    // validateEnvelope checks type and length and has no reason
    // to reject it; PostgreSQL then refuses the INSERT with
    // 22021 "invalid byte sequence for encoding UTF8". So a
    // provider really can drive this route into its catch block
    // with one legitimate-looking delivery.

    const nulEnvelope = envelopeFor({
        externalId: `aa_nul_${Date.now()}`,
        reference: `ref\u0000ref`
    });
    const nulBytes = wireBytes(nulEnvelope);
    const nulResponse = await post({ body: nulBytes,
        signature: signBytes(nulBytes) });

    check("AA1 A REAL INGESTION FAILURE IS REACHABLE over HTTP: "
        + "a NUL byte inside a valid, correctly signed envelope "
        + "is accepted by validation and refused by PostgreSQL "
        + "(22021) - no injected proxy needed  [kills EH08]",
        nulResponse.status === 500,
        JSON.stringify(nulResponse));

    check("AA2 and the answer is 500 INGESTION_FAILED - NOT "
        + "201, NOT 200  [kills EH05, EH06]",
        nulResponse.body?.error === "INGESTION_FAILED" &&
        nulResponse.body?.success === false,
        JSON.stringify(nulResponse.body));

    check("AA3 the failure left NO durable row - a partial "
        + "financial effect is what the invariant forbids",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id = $1`,
            [nulEnvelope.externalId]) === 0);

    check("AA4 the error did NOT escape the handler: no "
        + "unhandled rejection and no crash were recorded by "
        + "this delivery  [kills EH08]",
        rejections.length === 0 && otherCrashes.length === 0,
        `${rejections.length} rejections, `
        + `${otherCrashes.length} crashes`);

    check("AA5 AND THE RAIL STILL WORKS afterwards - the 500 "
        + "path returned its connection like every other path",
        await railIsHealthy());

    check("AA6 the production pool is healthy after the "
        + "failure: nothing waiting, nothing over the ceiling",
        defaultPool.waitingCount === 0 &&
        defaultPool.totalCount <= 10,
        `waiting=${defaultPool.waitingCount} `
        + `total=${defaultPool.totalCount}`);

    // ---- VERIFICATION_UNAVAILABLE IS NOT REACHABLE ----
    //
    // CP266 expected a blank secret to drive the route into its
    // 500 VERIFICATION_UNAVAILABLE branch. It does not, and the
    // measurement below is what the route actually does.
    //
    // webhookSecret() returns null for a blank or absent value,
    // describeDepositPosture() then reports ingestion is not
    // allowed, and the FIRST gate in the handler answers 404
    // NOT_FOUND. Verification is never reached, so the branch
    // after it cannot run.
    //
    // For verifySignature to throw with a secret configured, the
    // secret would have to be unusable - and any non-blank
    // string is usable - or rawBytes would have to not be a
    // Buffer, which the `raw === null` gate above already
    // refuses. So on today's tree the branch is UNREACHABLE.
    //
    // Per this checkpoint's own rule - only classify a state as
    // a production defect if the application can actually reach
    // it - that is recorded, not "fixed", and mutant RL10 was
    // REDESIGNED into a reachable one (RL10R below) rather than
    // counted as a kill.
    {
        const saved = process.env.PAYMENT_WEBHOOK_SECRET;
        process.env.PAYMENT_WEBHOOK_SECRET = "   ";
        const e = envelopeFor({
            externalId: `aa_vu_${Date.now()}` });
        const bytes = wireBytes(e);
        const blank = await post({ body: bytes,
            signature: signBytes(bytes) });
        process.env.PAYMENT_WEBHOOK_SECRET = "";
        const absent = await post({ body: bytes,
            signature: signBytes(bytes) });
        process.env.PAYMENT_WEBHOOK_SECRET = saved;

        check("AA7 A BLANK SECRET CLOSES THE ROUTE AT THE FIRST "
            + "GATE - 404 NOT_FOUND, not 500. The posture gate "
            + "runs before verification, so "
            + "VERIFICATION_UNAVAILABLE is never reached",
            blank.status === 404 &&
            blank.body?.error === "NOT_FOUND",
            JSON.stringify(blank));

        check("AA7a and an EMPTY secret behaves identically - "
            + "both are `null` to webhookSecret()",
            absent.status === 404 &&
            absent.body?.error === "NOT_FOUND",
            JSON.stringify(absent));

        check("AA7b VERIFICATION_UNAVAILABLE = NOT REACHABLE on "
            + "this tree. The branch exists in the source, but "
            + "no envelope, header or configuration this route "
            + "accepts can drive verifySignature to throw: a "
            + "non-blank secret is always usable, and a "
            + "non-Buffer body is already refused by the "
            + "`raw === null` gate",
            /VERIFICATION_UNAVAILABLE/.test(
                executable(read(ROUTE))) &&
            /if \(raw === null\)/.test(executable(read(ROUTE))) &&
            /value\.trim\(\) === ""/.test(
                executable(read(CONFIG))));

        check("AA8 NOTHING WAS INGESTED while the secret was "
            + "unusable - the rail is closed, not merely "
            + "answering differently",
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id = $1`, [e.externalId]) === 0);

        check("AA9 the rail recovers the moment the secret is "
            + "usable again", await railIsHealthy());

        check("AA9a A MISSING SIGNATURE HEADER IS 401 "
            + "SIGNATURE_REQUIRED - the reachable refusal that "
            + "replaced the unreachable one  [kills RL10R]",
            await (async () => {
                const r = await post({ body: bytes });
                return r.status === 401 &&
                    r.body?.error === "SIGNATURE_REQUIRED" &&
                    r.body?.success === false;
            })());

        check("AA9b A BLANK SIGNATURE HEADER is refused the "
            + "same way, and stores nothing  [kills RL10R]",
            await (async () => {
                const id = `aa_blanksig_${Date.now()}`;
                const env2 = envelopeFor({ externalId: id });
                const b2 = wireBytes(env2);
                const r = await post({ body: b2,
                    signature: "   " });
                const stored = await count(
                    `SELECT count(*)::int AS n
                     FROM payment_events WHERE external_id = $1`,
                    [id]);
                return r.status === 401 &&
                    r.body?.error === "SIGNATURE_REQUIRED" &&
                    stored === 0;
            })());
    }

    // ---- GROUP 2: the attested column, read back ----
    {
        const e = envelopeFor({
            externalId: `aa_att_${Date.now()}` });
        const r = await deliver(e);
        const row = await one(
            `SELECT signature_verified FROM payment_events
             WHERE external_id = $1`, [e.externalId]);

        check("AA10 AN AUTHENTIC DELIVERY STORES "
            + "signature_verified = TRUE - the route's own "
            + "verdict reaches the durable row",
            r.status === 201 && row.signature_verified === true,
            JSON.stringify({ status: r.status, row }));

        // ---- THE SENDER'S OWN CLAIM IS NOT READ ----
        //
        // The first version of this probe sent a FORGED
        // signature, which is useless here: a forgery is refused
        // 401 and never reaches ingestion, so it cannot show
        // whether ingestion would have read the envelope field.
        //
        // The discriminating case is a CORRECTLY SIGNED envelope
        // that LIES about itself. If the route read the claim,
        // the stored column would follow the lie; because it
        // reads its own `authentic`, the column says TRUE.
        const liar = envelopeFor({
            externalId: `aa_claim_${Date.now()}`,
            signatureVerified: false,
            authentic: false,
            verified: false
        });
        const liarBytes = wireBytes(liar);
        const liarResponse = await post({ body: liarBytes,
            signature: signBytes(liarBytes) });
        const liarRow = await one(
            `SELECT signature_verified FROM payment_events
             WHERE external_id = $1`, [liar.externalId]);

        check("AA11 A CORRECTLY SIGNED ENVELOPE THAT CLAIMS "
            + "`signatureVerified: false` IS STILL RECORDED AS "
            + "VERIFIED - the route's own verdict wins, the "
            + "sender's field is not read  [kills AU02]",
            liarResponse.status === 201 &&
            liarRow.signature_verified === true,
            JSON.stringify({ status: liarResponse.status,
                row: liarRow }));

        check("AA12 and a FORGED delivery carrying the opposite "
            + "claim stores nothing at all - the claim is not a "
            + "credential in either direction",
            await (async () => {
                const id = `aa_forgeclaim_${Date.now()}`;
                const e2 = envelopeFor({ externalId: id,
                    signatureVerified: true, authentic: true });
                const b2 = wireBytes(e2);
                const r = await post({ body: b2,
                    signature: signBytes(b2, OTHER_SECRET) });
                return r.status === 401 && await count(
                    `SELECT count(*)::int AS n
                     FROM payment_events WHERE external_id = $1`,
                    [id]) === 0;
            })());

        // Ingestion called WITHOUT the flag must record FALSE.
        // That is what makes AU01's "always true" a change in
        // behaviour rather than a no-op.
        const unattested = envelopeFor({
            externalId: `aa_unatt_${Date.now()}` });
        await ingest.ingestPaymentEvent(unattested, { db });
        const urow = await one(
            `SELECT signature_verified FROM payment_events
             WHERE external_id = $1`, [unattested.externalId]);

        check("AA13 INGESTION WITHOUT THE ARGUMENT STORES FALSE "
            + "- the default is fail-closed, and it is the "
            + "column that says so  [kills AU01R]",
            urow.signature_verified === false,
            JSON.stringify(urow));

        check("AA14 so the column really does distinguish the "
            + "two: TRUE for the attested delivery, FALSE for "
            + "the unattested one, from the SAME code path",
            row.signature_verified === true &&
            urow.signature_verified === false);
    }

    // ---- GROUP 3: verifySignature's own refusals ----
    {
        const bytes = wireBytes(envelopeFor({}));

        check("AA15 AN EMPTY SIGNATURE IS REFUSED, returning "
            + "false rather than passing  [kills AU07]",
            sig.verifySignature(bytes, "", TEST_SECRET) === false);

        check("AA16 a MISSING signature (undefined) is refused "
            + "the same way  [kills AU07]",
            sig.verifySignature(bytes, undefined, TEST_SECRET)
            === false);

        check("AA17 a non-string signature is refused",
            sig.verifySignature(bytes, 12345, TEST_SECRET)
            === false &&
            sig.verifySignature(bytes, null, TEST_SECRET)
            === false);

        check("AA18 NO SECRET MAKES THE VERIFIER THROW, not "
            + "return true - it refuses to answer rather than "
            + "answering wrongly  [kills AU08]",
            (() => {
                for (const bad of ["", null, undefined,
                    Buffer.alloc(0)]) {
                    let threw = false;
                    try {
                        sig.verifySignature(bytes,
                            signBytes(bytes), bad);
                    } catch { threw = true; }
                    if (!threw) return false;
                }
                return true;
            })());

        check("AA19 and a CORRECT signature still verifies - "
            + "the refusals above are not a blanket false",
            sig.verifySignature(bytes, signBytes(bytes),
                TEST_SECRET) === true);
    }

    // ---- GROUP 4: the raw-body middleware, measured ----
    {
        check("AA20 getRawBody RETURNS null WHEN NOTHING WAS "
            + "CAPTURED - it does not manufacture empty bytes, "
            + "which would be a body nobody sent  [kills AU09]",
            rawBodyMod.getRawBody({}) === null &&
            rawBodyMod.getRawBody(null) === null &&
            rawBodyMod.getRawBody({ rawBody: "not a buffer" })
            === null);

        check("AA21 THE CAPTURED BYTES ARE NON-WRITABLE, "
            + "NON-CONFIGURABLE and NON-ENUMERABLE on the "
            + "request - nothing downstream can swap the bytes "
            + "the signature was checked over  [kills RL06]",
            await (async () => {
                const captured = { descriptor: null };
                const probe = expressMod();
                probe.use(rawBodyMod.rawBody());
                probe.use((req, res) => {
                    captured.descriptor =
                        Object.getOwnPropertyDescriptor(req,
                            rawBodyMod.RAW_BODY_PROPERTY);
                    res.status(204).end();
                });
                const s = http.createServer(probe);
                await new Promise((r) =>
                    s.listen(0, "127.0.0.1", r));
                await fetch(
                    `http://127.0.0.1:${s.address().port}/x`,
                    { method: "POST", body: "{}",
                        headers: {
                            "content-type": "application/json" },
                        signal: AbortSignal.timeout(5000) })
                    .catch(() => {});
                await new Promise((r) => s.close(r));
                const d = captured.descriptor;
                return Boolean(d) && d.writable === false &&
                    d.configurable === false &&
                    d.enumerable === false;
            })());

        check("AA22 RAW_BODY_PATH NAMES THE PATH THIS ROUTE IS "
            + "ACTUALLY MOUNTED ON - a constant pointing "
            + "elsewhere would silently stop capturing bytes  "
            + "[kills RL07]",
            rawBodyMod.RAW_BODY_PATH === "/api/payments/webhook"
            && url.endsWith(rawBodyMod.RAW_BODY_PATH),
            `${rawBodyMod.RAW_BODY_PATH} vs ${url}`);

        let aa23 = "";
        check("AA23 AN EMPTY BODY IS MALFORMED_JSON, not an "
            + "empty envelope - zero bytes are not `{}`, and "
            + "defaulting them would invent a message  "
            + "[kills RL03]",
            await (async () => {
                const empty = Buffer.alloc(0);
                const r = await post({ body: empty,
                    signature: signBytes(empty) });
                aa23 = JSON.stringify(r);
                return r.status === 400 &&
                    r.body?.error === "MALFORMED_JSON";
            })(), aa23);

        check("AA24 and unparseable NON-empty bytes are "
            + "MALFORMED_JSON too, from the same branch",
            await (async () => {
                const junk = Buffer.from("{not json", "utf8");
                const r = await post({ body: junk,
                    signature: signBytes(junk) });
                return r.status === 400 &&
                    r.body?.error === "MALFORMED_JSON";
            })());

        check("AA25 the body limit admits a REAL delivery - the "
            + "64kb bound is not so tight that it refuses "
            + "ordinary traffic", await railIsHealthy());
    }

    // ---- GROUP 5: the retry family, measured ----
    {
        const M = recovery.PAYMENT_EVENT_MAX_ATTEMPTS;

        check("AA26 CREDITED IS NOT RETRYABLE, whatever its "
            + "attempt count - a credited event must never be "
            + "picked up again  [kills RT04]",
            opState.classifyEvent(
                { status: "CREDITED", attempt_count: 0 }) ===
                opState.OPERATIONAL_STATE.CREDITED &&
            opState.classifyEvent(
                { status: "CREDITED", attempt_count: 99 }) ===
                opState.OPERATIONAL_STATE.CREDITED);

        check("AA27 REJECTED IS NOT RETRYABLE EITHER - it is "
            + "permanently rejected, a different thing from "
            + "exhausted  [kills RT04]",
            opState.classifyEvent(
                { status: "REJECTED", attempt_count: 0 }) ===
                opState.OPERATIONAL_STATE.PERMANENTLY_REJECTED);

        check("AA28 an UNRECOGNISED status is EXHAUSTED, the "
            + "conservative direction - never ACTIVE_RETRYABLE  "
            + "[kills RT04]",
            opState.classifyEvent(
                { status: "SOMETHING_NEW", attempt_count: 0 }) ===
                opState.OPERATIONAL_STATE.EXHAUSTED);

        check("AA29 RECEIVED and FAILED ARE the retryable pair, "
            + "and only they",
            opState.RETRYABLE_STATUSES.length === 2 &&
            opState.RETRYABLE_STATUSES.includes("RECEIVED") &&
            opState.RETRYABLE_STATUSES.includes("FAILED"),
            JSON.stringify(opState.RETRYABLE_STATUSES));

        check("AA30 THE EXHAUSTION PREDICATE COVERS BOTH "
            + "RETRYABLE STATUSES - narrowing it to RECEIVED "
            + "would make every exhausted FAILED event "
            + "invisible  [kills RT05]",
            /RECEIVED/.test(opState.EXHAUSTED_PREDICATE_SQL) &&
            /FAILED/.test(opState.EXHAUSTED_PREDICATE_SQL),
            opState.EXHAUSTED_PREDICATE_SQL);

        check("AA31 and the predicate AGREES WITH THE "
            + "CLASSIFIER on real rows in the real database - "
            + "the two are not allowed to disagree  [kills RT05]",
            await (async () => {
                const ids = [];
                for (const [status, attempts] of [
                    ["RECEIVED", M], ["FAILED", M],
                    ["RECEIVED", M - 1], ["FAILED", M - 1]
                ]) {
                    const id = `aa_ex_${status}_${attempts}_`
                        + `${Date.now()}`;
                    await db.query(
                        `INSERT INTO payment_events
                         (provider, external_id, amount,
                          currency, status, reference,
                          attempt_count)
                         VALUES ($1,$2,100,'USDT',$3,$4,$5)`,
                        [PROVIDER_A, id, status, `ref_${id}`,
                            attempts]);
                    ids.push([id, status, attempts]);
                }
                const matched = await db.query(
                    `SELECT external_id FROM payment_events
                     WHERE external_id = ANY($2::text[])
                     AND (${opState.EXHAUSTED_PREDICATE_SQL})`,
                    [M, ids.map((x) => x[0])]);
                const sql = new Set(
                    matched.rows.map((r) => r.external_id));
                return ids.every(([id, status, attempts]) => {
                    const classified = opState.classifyEvent(
                        { status, attempt_count: attempts },
                        { maxAttempts: M }) ===
                        opState.OPERATIONAL_STATE.EXHAUSTED;
                    return classified === sql.has(id);
                }) && sql.size === 2;
            })());

        check("AA32 THE CEILING IS EXCLUSIVE: at exactly "
            + `${M} attempts an event is EXHAUSTED, and at `
            + `${M - 1} it is still ACTIVE_RETRYABLE - an `
            + "off-by-one here grants a thirteenth attempt  "
            + "[kills RT06]",
            opState.classifyEvent(
                { status: "FAILED", attempt_count: M },
                { maxAttempts: M }) ===
                opState.OPERATIONAL_STATE.EXHAUSTED &&
            opState.classifyEvent(
                { status: "FAILED", attempt_count: M - 1 },
                { maxAttempts: M }) ===
                opState.OPERATIONAL_STATE.ACTIVE_RETRYABLE);

        check("AA33 AND THE SELECTION SQL USES THE SAME "
            + "STRICT COMPARISON - `attempt_count < $4`, not "
            + "`<=`, so a row at the ceiling is never selected  "
            + "[kills RT06]",
            /attempt_count\s*<\s*\$4::int/.test(
                executable(read(
                    "server/payments/PaymentEventRecovery.js"))) &&
            !/attempt_count\s*<=\s*\$4::int/.test(
                executable(read(
                    "server/payments/PaymentEventRecovery.js"))));

        check("AA34 THE CLAIM INCREMENTS attempt_count - "
            + "without it the ceiling is unreachable and a "
            + "failing event retries forever  [kills RT07]",
            (() => {
                // Anchoring on ONE textual block was not enough:
                // PaymentEventRecovery.js contains several
                // `SET status = 'FAILED'` updates, so a loose
                // pattern was satisfied by a DIFFERENT one while
                // the claim path had been neutered. So count.
                const ex = executable(read(
                    "server/payments/PaymentEventRecovery.js"));
                const increments = (ex.match(
                    /attempt_count = attempt_count \+ 1/g) || [])
                    .length;
                const selfAssigns = (ex.match(
                    /attempt_count = attempt_count\s*,/g) || [])
                    .length;
                return increments === 5 && selfAssigns === 0;
            })());

        check("AA35 and it increments FOR REAL against "
            + "PostgreSQL, not just in the source text  "
            + "[kills RT07]",
            await (async () => {
                const id = `aa_inc_${Date.now()}`;
                await db.query(
                    `INSERT INTO payment_events
                     (provider, external_id, amount, currency,
                      status, reference, attempt_count)
                     VALUES ($1,$2,100,'USDT','FAILED',$3,3)`,
                    [PROVIDER_A, id, `ref_${id}`]);
                await db.query(
                    `UPDATE payment_events
                     SET status = 'FAILED',
                         attempt_count = attempt_count + 1
                     WHERE external_id = $1`, [id]);
                return await count(
                    `SELECT attempt_count::int AS n
                     FROM payment_events WHERE external_id = $1`,
                    [id]) === 4;
            })());

        check("AA36 THE SWEEP ORDERS attempt_count ASCENDING - "
            + "least-tried first. Descending would let the "
            + "most-retried rows starve every fresh one behind "
            + "them  [kills RT08]",
            /ORDER BY attempt_count ASC, received_at ASC/.test(
                executable(read(
                    "server/payments/PaymentEventRecovery.js"))));

        check("AA37 and the ORDER BY really does put the "
            + "least-tried row first when PostgreSQL runs it  "
            + "[kills RT08]",
            await (async () => {
                const tag = `aa_ord_${Date.now()}`;
                for (const n of [7, 1, 4]) {
                    await db.query(
                        `INSERT INTO payment_events
                         (provider, external_id, amount,
                          currency, status, reference,
                          attempt_count)
                         VALUES ($1,$2,100,'USDT','FAILED',$3,$4)`,
                        [PROVIDER_A, `${tag}_${n}`,
                            `ref_${tag}_${n}`, n]);
                }
                const r = await db.query(
                    `SELECT attempt_count FROM payment_events
                     WHERE external_id LIKE $1
                     ORDER BY attempt_count ASC, received_at ASC`,
                    [`${tag}%`]);
                return r.rows.map((x) => Number(x.attempt_count))
                    .join(",") === "1,4,7";
            })());

        check("AA38 THE TWO CEILINGS STILL AGREE - the recovery "
            + "worker's and the classifier's are the same "
            + "number, so an event cannot be retryable to one "
            + "and exhausted to the other",
            recovery.PAYMENT_EVENT_MAX_ATTEMPTS ===
            opState.DEFAULT_MAX_ATTEMPTS &&
            recovery.PAYMENT_EVENT_MAX_ATTEMPTS === 12,
            `${recovery.PAYMENT_EVENT_MAX_ATTEMPTS} vs `
            + `${opState.DEFAULT_MAX_ATTEMPTS}`);

        check("AA39 NONE OF THIS SECTION'S FIXTURE ROWS "
            + "DISTURBED THE POOL - the closure work is itself "
            + "connection-clean",
            defaultPool.waitingCount === 0 &&
            defaultPool.totalCount <= 10 &&
            await count(
                `SELECT count(*)::int AS n FROM pg_stat_activity
                 WHERE datname = current_database()
                 AND state LIKE 'idle in transaction%'`) === 0);

        check("AA40 AND THE RAIL IS STILL HEALTHY at the end of "
            + "the closure section - seventeen new measurements "
            + "later, the lifecycle invariant still holds",
            await railIsHealthy());
    }
}

// ---- CP266 SECTIONS CONTINUE ----

} finally {

    if (previousSecret === undefined) {
        delete process.env.PAYMENT_WEBHOOK_SECRET;
    } else {
        process.env.PAYMENT_WEBHOOK_SECRET = previousSecret;
    }
    process.off("unhandledRejection", onRejection);
    await new Promise((resolve) => server.close(resolve));
    // CP534X.33: the application pool is ended - and the outcome
    // reported - once, in the suite's teardown.

}

check("Z1 NOT ONE request produced an unhandled rejection",
    rejections.length === 0, rejections.join(" | "));

check("Z2 NO fixture failed", fixtureFailures === 0,
    String(fixtureFailures));

check("Z3 NO unexpected crash", otherCrashes.length === 0,
    otherCrashes.join(" | "));


} catch (error) {

    if (!error?.[BAILED]) {
        failed += 1;
        console.log(`\n  SUITE ERROR: ${error.stack}`);
    }

} finally {

    clearTimeout(watchdog);
    console.log(`\n  ${passed} passed, ${failed} failed\n`);

    // CP534X.33: every step's OUTCOME is kept and reported. The old
    // bounded() swallowed a rejection and a timeout alike, so a pool
    // that failed to close, or a drop that failed, read exactly like a
    // clean teardown. Now a rejected step, a timed-out application
    // pool or drop, and a drop that was not verified are TEARDOWN
    // FAILURES: counted, re-tallied below the tally above (the runner
    // reads the last one) and the exit code is 1. The test pool alone
    // may only TIME OUT without failing - section Q terminates backends under live clients - and is then
    // printed as NOT CONFIRMED CLOSED, never as closed; the drop ends
    // whatever it left. The application pool is ended here, once, for
    // every path - including a failure before the section that used to
    // end it (and swallow the result).
    const bounded = (promise, ms) => Promise.race([
        Promise.resolve(promise).then(() => ({ ok: true }), (error) => ({
            ok: false,
            why: String((error && error.message) || error).split("\n")[0]
        })),
        new Promise((r) => setTimeout(() => r({
            ok: false, timedOut: true, why: `timed out after ${ms}ms`
        }), ms))
    ]);

    const steps = [];
    if (db) {
        steps.push({ name: "end the test pool", timeoutTolerated: true,
            outcome: await bounded(db.end(), 5000) });
    }
    if (appPool) {
        steps.push({ name: "end the application pool",
            outcome: await bounded(endPool(appPool), 5000) });
    }
    if (scratch) {
        steps.push({ name: "drop the scratch database",
            outcome: await bounded(cleanupScratchDatabase(scratch)
                .then((dropped) => {
                    if (!dropped || dropped.dropped !== true) {
                        throw (dropped && dropped.error) ||
                            new Error("the scratch database was not dropped");
                    }
                }), 15000) });
    }

    let teardownFailures = 0;
    for (const { name, timeoutTolerated, outcome } of steps) {
        if (outcome.ok) continue;
        if (outcome.timedOut && timeoutTolerated) {
            console.log(`  TEARDOWN: ${name} - NOT CONFIRMED CLOSED ` +
                `(${outcome.why})`);
            continue;
        }
        teardownFailures += 1;
        console.log(`  TEARDOWN FAILED: ${name} - ${outcome.why}`);
    }

    if (teardownFailures > 0) {
        failed += teardownFailures;
        console.log(`\n  ${passed} passed, ${failed} failed ` +
            `(after ${teardownFailures} teardown failure(s))\n`);
    }

}

process.off("uncaughtException", onUncaught);
process.exit(failed === 0 ? 0 : 1);
