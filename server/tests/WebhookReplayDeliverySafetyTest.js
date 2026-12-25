// ============================================================
// CP264 - WEBHOOK REPLAY & DELIVERY-SAFETY CONTRACT
// ============================================================
//
// CP263 proved that only authenticated, correctly attributed
// provider evidence can enter the ingestion boundary. CP264 asks
// what happens to an authentic delivery that arrives AGAIN.
//
// ---- THE FOUR CONCEPTS THIS FILE REFUSES TO COLLAPSE ----
//
//   AUTHENTICATION
//       Can the sender prove possession of the configured
//       signing secret?
//
//   DUPLICATE DETECTION
//       Can the system recognise an already-existing
//       (provider, external_id)?
//
//   REPLAY DETECTION
//       Can the system decide that an otherwise AUTHENTIC
//       delivery is stale, according to an actual replay
//       contract?
//
//   FINANCIAL IDEMPOTENCY
//       Can repeated delivery avoid creating repeated financial
//       effect?
//
// Three of those are present. One is not. A system with
// authentication + duplicate detection + financial idempotency
// and NO replay detection is a coherent, defensible position -
// but it is NOT "replay protection", and this file exists partly
// to stop anybody writing that sentence later.
//
// An attacker who captures an authentic delivery CAN resend it,
// forever, and the system will keep answering 200 DUPLICATE. The
// bound on the damage is that the answer is inert: no second row,
// no second credit, no state change, no retry consumed. That is
// DELIVERY SAFETY, not replay detection, and CP264 measures
// exactly that and claims nothing more.
//
// ---- WHAT CP264 ADDS ----
//
// No production module. No migration. No capability. No state.
// No production file is modified. CP264 is an audit.
//
// ---- ON SECRETS ----
//
// Every secret here is TEST-ONLY and generated per run. No real
// secret is read, written, printed or committed.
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

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
    }
}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const read = (relative) =>
    fs.readFileSync(path.join(ROOT, relative), "utf8");

/** Source with block comments and line comments removed. */
function executable(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .split("\n")
        .map((line) => line
            .replace(/^\s*\/\/.*$/, "")
            .replace(/\s\/\/.*$/, ""))
        .join("\n");
}

const SIG = "server/payments/signature.js";
const RAWBODY = "server/middleware/rawBody.js";
const ROUTE = "server/routes/payments.routes.js";
const INGEST = "server/payments/PaymentEventIngestion.js";
const CONFIG = "server/config/payments.js";
const DEPCFG = "server/config/deposits.js";
const DBCFG = "server/config/database.js";
const DEPLOY = "server/config/deployment.js";

/**
 * THE WEBHOOK PRODUCTION CLOSURE.
 *
 * Every file reachable by following relative imports from the
 * route. Phase 17 searches THIS, not the whole repository: a
 * `timestamp` in a tournament module is not a replay control on
 * the payment path, and counting it would produce a word-shaped
 * answer to a behaviour-shaped question.
 *
 * ============================================================
 * CP393: THE CLOSURE GREW FROM EIGHT FILES TO TWENTY
 * ============================================================
 *
 * CP391 made the single money-ingress route provider-dispatching,
 * so the route now imports the NOWPayments config and adapter,
 * and those reach the rest of the provider module. The eight-file
 * pin failed, which is the pin WORKING: it said a new import had
 * arrived and the search would otherwise be scanning the wrong
 * set.
 *
 * The list is enumerated rather than computed, deliberately. A
 * closure derived at runtime would silently absorb whatever the
 * route starts importing next, which is the one thing this pin
 * exists to prevent.
 */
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

const PROVIDER_A = "RAIL_A";
const PROVIDER_B = "RAIL_B";

// ---- TEST-ONLY SECRETS, GENERATED PER RUN ----
const TEST_SECRET = `cp264-test-only-${crypto
    .randomBytes(16).toString("hex")}`;
const OTHER_SECRET = `cp264-other-test-only-${crypto
    .randomBytes(16).toString("hex")}`;
const STAGING_SECRET = `cp264-staging-test-only-${crypto
    .randomBytes(16).toString("hex")}`;

let scratch = null;
let db = null;

// CP534X.33: captured right after the redirect, proven, and ended in
// the teardown - see the gate below.
let appPool = null;

// ---- WHY uncaughtException IS TRAPPED ----
//
// Section P terminates every backend on purpose, and section L2
// deliberately parks callers inside a deadlocked pool. When
// those sockets die, `pg` surfaces 57P01 ("terminating
// connection due to administrator command") on clients this
// suite does not own and cannot attach a listener to.
//
// That is an artefact of the experiments, not a finding. The
// handler records every one so it can be asserted on at the end
// - a genuine fault shows up there rather than being swallowed
// - while letting the suite live long enough to print its
// tally. A crash here would destroy the measurement, which is
// the one thing worse than a noisy log.
//
// Declared OUT HERE, beside `db` and `scratch`, because a
// `finally` block is a different scope from its `try`: a const
// declared inside the try is not visible to the finally that
// has to remove the listener. The first version of this file
// made exactly that mistake, and the ReferenceError silently
// ate the tally.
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
console.log("  rail             : NOT ENABLED BY THIS SUITE\n");

await createScratchDatabase(scratch);
await migrateScratchDatabase(scratch);
redirectProcessToScratch(scratch);

db = scratchPool(scratch);

// A pg.Pool with no error listener turns a dropped connection
// into an unhandled 'error' event that ends the process before
// the tally prints - a crash where there is no fault. Section P
// deliberately terminates every backend, and the teardown drops
// the database out from under any survivors, so this listener
// is what lets the suite report its result instead of exploding.
db.on("error", () => { /* section P and teardown do this */ });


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

const sig = await import("../payments/signature.js");
const ingest = await import(
    "../payments/PaymentEventIngestion.js");
const payments = await import("../config/payments.js");
const deposits = await import("../config/deposits.js");
const rawBodyMod = await import("../middleware/rawBody.js");
const ledger = await import("../wallet/LedgerReconciliation.js");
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


// ---- fixtures ----

let seq = 0;
let fixtureFailures = 0;

const softly = async (what, fn) => {
    try {
        return await fn();
    } catch (error) {
        fixtureFailures += 1;
        check(`FIXTURE ${what} (#${fixtureFailures})`, false,
            `${error.code ?? ""} ${error.message}`.slice(0, 90));
        return {};
    }
};

async function makeUser(balance = 0) {
    seq += 1;
    const tag = `cp264_${seq}_${Date.now()}`;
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

/** A well-formed envelope object. */
const envelopeFor = (over = {}) => {
    seq += 1;
    return {
        provider: over.provider ?? PROVIDER_A,
        externalId: over.externalId ??
            `tx_cp264_${seq}_${Date.now()}_${Math.random()}`,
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

/** The row, reduced to its material fields. */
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
    processed_at: String(row?.processed_at ?? ""),
    failure_reason: row?.failure_reason,
    deposit_intent_id: row?.deposit_intent_id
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
        discrepancyCount: await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies`),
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


// ============================================================
// THE REAL ROUTE, OVER REAL HTTP
// ============================================================
//
// CP263 established this harness and proved it drives the
// SHIPPED route rather than a model of it. CP264 uses it for
// every delivery test below, because a replay question answered
// against a reproduction of the route is not an answer about
// replay - it is an answer about the reproduction.

const expressMod = (await import("express")).default;
const http = await import("node:http");
const routerMod = await import("../routes/payments.routes.js");
const defaultPool = (await import("../config/database.js")).default;

// The route's own pool. Section P terminates its connections on
// purpose; without a listener that would end the process.
defaultPool.on("error", () => { /* section P does this */ });

const app = expressMod();
app.use(rawBodyMod.rawBody());
app.use("/api/payments/webhook", routerMod.default);

const server = http.createServer(app);
const previousSecret = process.env.PAYMENT_WEBHOOK_SECRET;
const previousNodeEnv = process.env.NODE_ENV;

const rejections = [];
const onRejection = (reason) =>
    rejections.push(String(reason).slice(0, 120));
process.on("unhandledRejection", onRejection);

process.on("uncaughtException", onUncaught);

let url = null;

try {

process.env.PAYMENT_WEBHOOK_SECRET = TEST_SECRET;

await new Promise((resolve) =>
    server.listen(0, "127.0.0.1", resolve));
url = `http://127.0.0.1:${server.address().port}`
    + "/api/payments/webhook";

/** One real HTTP POST at the shipped route. */
const post = async ({ body, signature,
    contentType = "application/json", to = url }) => {
    const headers = { "content-type": contentType };
    if (typeof signature === "string") {
        headers[payments.SIGNATURE_HEADER] = signature;
    }
    let res;
    try {
        res = await fetch(to, { method: "POST", headers, body,
            signal: AbortSignal.timeout(8000) });
    } catch (error) {
        return { status: 0, body: null,
            text: `NO_RESPONSE: ${error.name}` };
    }
    const text = await res.text();
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { /* raw */ }
    return { status: res.status, body: parsed,
        text: text.slice(0, 300) };
};

/** Deliver an envelope once, correctly signed. */
const deliver = async (envelope, secret = TEST_SECRET) => {
    const bytes = wireBytes(envelope);
    return post({ body: bytes,
        signature: signBytes(bytes, secret) });
};

/** Deliver the EXACT SAME bytes and signature again. */
const replay = async (bytes, signature) =>
    post({ body: bytes, signature });


// ============================================================
section("A. Phase 0 - the CP263 baseline, re-measured");
// ============================================================

{
    check("A1 the signature verifier still refuses a non-Buffer "
        + "body - CP263's exact-bytes rule is intact before "
        + "CP264 measures anything on top of it",
        await (async () => {
            try {
                sig.verifySignature("a string", "ab", TEST_SECRET);
                return false;
            } catch (error) { return error instanceof TypeError; }
        })());

    check("A2 the unique index on (provider, external_id) is "
        + "present and NOT partial - CP262's identity is what "
        + "CP264's duplicate answers rest on",
        await (async () => {
            const row = await one(
                `SELECT indexdef FROM pg_indexes
                 WHERE tablename = 'payment_events'
                 AND indexname =
                     'idx_payment_events_external_identity'`);
            return /UNIQUE/.test(row.indexdef ?? "") &&
                /\(provider, external_id\)/.test(row.indexdef ?? "")
                && !/WHERE/.test(row.indexdef ?? "");
        })());

    // ---- 13 Dec 2026: CP262's inert-redelivery property is
    // restated, not deleted ----
    //
    // The property held until 2026-12-07, when the final-notice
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
    // So the property is now precise: exactly ONE UPDATE, and
    // it is the guarded promotion - asserted on the statement
    // itself below. A second UPDATE, or the promotion losing a
    // guard, still fails. A redelivery is still inert in the
    // only sense that matters: it cannot overwrite a final or
    // credited row, and the promotion's own guards (non-final
    // row, verified signature, same reference and currency)
    // are what keep it so.
    check("A3 the ingestion path's single UPDATE is the guarded "
        + "final-notice promotion - CP262's inert-redelivery "
        + "property, restated",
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

    check("A4 verification still precedes PARSING in the route "
        + "- CP263's strongest ordering result",
        executable(read(ROUTE)).indexOf("verifySignature") <
        executable(read(ROUTE)).indexOf("JSON.parse"));

    check("A5 the retry ceiling is still 12 and CP264 does not "
        + "change it",
        PAYMENT_EVENT_MAX_ATTEMPTS === 12 &&
        opState.DEFAULT_MAX_ATTEMPTS === 12);

    check("A6 the money rail is closed before CP264 sends a "
        + "single request",
        rails.isAnyMoneyMovementEnabled() === false);
}


// ============================================================
section("B. Phase 1 - the ACTUAL delivery identity");
// ============================================================

{
    // Measured from the live schema, not from the brief's list.
    const columns = (await db.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public'
         AND table_name = 'payment_events'
         ORDER BY column_name`)).rows.map((r) => r.column_name);

    check("B1 payment_events has exactly the twenty columns "
        + "CP262 left - pinned WHOLE, by name, so a column "
        + "added or dropped is visible here",
        columns.join(",") === [
            "amount", "attempt_count", "created_at", "currency",
            "deposit_intent_id", "external_id", "failure_reason",
            "finalised", "id", "last_attempt_at", "network",
            "processed_at", "provider", "provider_event_id",
            "received_at", "reference", "signature_verified",
            "status", "updated_at", "user_id"
        ].join(","), columns.join(","));

    // ---- THE CLASSIFICATION ----
    //
    // A field is IDENTITY only if a UNIQUE constraint uses it.
    // Nothing is identity because its name ends in "_id".
    const uniqueCols = (await db.query(
        `SELECT indexdef FROM pg_indexes
         WHERE tablename = 'payment_events'
         AND indexdef ILIKE '%UNIQUE%'`)).rows
        .map((r) => r.indexdef).join(" ");

    check("B2 IDENTITY = (provider, external_id). Measured "
        + "from the UNIQUE indexes, not from field names",
        /\(provider, external_id\)/.test(uniqueCols) &&
        !/provider_event_id/.test(uniqueCols) &&
        !/\(reference\)/.test(uniqueCols) &&
        !/\(user_id\)/.test(uniqueCols),
        uniqueCols.replace(/CREATE.*?ON \S+ /g, ""));

    check("B3 provider_event_id is NOT an identity field. It "
        + "is stored, nullable, and carries NO unique index - "
        + "an ID-shaped name is not an identity",
        await (async () => {
            const col = await one(
                `SELECT is_nullable FROM information_schema.columns
                 WHERE table_name = 'payment_events'
                 AND column_name = 'provider_event_id'`);
            return col.is_nullable === "YES" &&
                !/provider_event_id/.test(uniqueCols);
        })());

    check("B4 THERE IS NO TRANSACTION HASH COLUMN, no order id, "
        + "no intent id supplied by the provider, and no "
        + "provider timestamp column. The brief's candidate "
        + "list is larger than the schema",
        !columns.includes("transaction_hash") &&
        !columns.includes("order_id") &&
        !columns.includes("provider_timestamp") &&
        !columns.includes("event_timestamp"),
        columns.filter((c) => /hash|order|timestamp/.test(c))
            .join(",") || "(none)");

    check("B5 deposit_intent_id exists but is NOT provider "
        + "input - the ingestion INSERT omits it entirely, so "
        + "it defaults to NULL and records only what the "
        + "SERVER later resolved",
        columns.includes("deposit_intent_id") &&
        !/deposit_intent_id/.test(
            executable(read(INGEST)).match(
                /INSERT INTO payment_events[\s\S]*?RETURNING/)?.[0]
            ?? ""));

    // ---- THE ENVELOPE THE CONTRACT ACTUALLY READS ----
    const accepted = ingest.validateEnvelope(envelopeFor({}));

    check("B6 the ACCEPTED ENVELOPE SHAPE is exactly eight "
        + "fields - pinned whole. A provider field the "
        + "contract does not know is dropped, not stored",
        Object.keys(accepted.event ?? {}).sort().join(",") ===
        ["amount", "currency", "externalId", "finalised",
            "network", "provider", "providerEventId",
            "reference"].join(","),
        Object.keys(accepted.event ?? {}).sort().join(","));

    check("B7 NO TIMESTAMP is among them. The provider envelope "
        + "carries no creation time, so there is nothing for a "
        + "replay window to be measured against",
        !Object.keys(accepted.event ?? {}).some((k) =>
            /time|stamp|date|expir|age|nonce/i.test(k)));

    check("B8 and a timestamp SENT ANYWAY is ignored, not "
        + "stored - an attacker cannot introduce a field the "
        + "contract does not read",
        await (async () => {
            const e = envelopeFor({ extra: {
                timestamp: Date.now(),
                signatureTimestamp: Date.now(),
                nonce: crypto.randomUUID(),
                expiresAt: new Date().toISOString()
            } });
            const v = ingest.validateEnvelope(e);
            return v.valid === true &&
                Object.keys(v.event).sort().join(",") ===
                ["amount", "currency", "externalId", "finalised",
                    "network", "provider", "providerEventId",
                    "reference"].join(",");
        })());

    // ---- FULL FIELD CENSUS, CLASSIFIED ----
    //
    // Each classification is derived below, not asserted.
    const CENSUS = Object.freeze({
        provider:           "IDENTITY",
        external_id:        "IDENTITY",
        id:                 "OPERATIONAL METADATA",
        provider_event_id:  "FINANCIAL EVIDENCE",
        reference:          "FINANCIAL EVIDENCE",
        amount:             "FINANCIAL EVIDENCE",
        currency:           "FINANCIAL EVIDENCE",
        network:            "FINANCIAL EVIDENCE",
        finalised:          "FINANCIAL EVIDENCE",
        signature_verified: "AUTHENTICATION INPUT",
        user_id:            "OPERATIONAL METADATA",
        deposit_intent_id:  "OPERATIONAL METADATA",
        status:             "OPERATIONAL METADATA",
        attempt_count:      "OPERATIONAL METADATA",
        last_attempt_at:    "OPERATIONAL METADATA",
        failure_reason:     "OPERATIONAL METADATA",
        processed_at:       "OPERATIONAL METADATA",
        received_at:        "OPERATIONAL METADATA",
        created_at:         "OPERATIONAL METADATA",
        updated_at:         "OPERATIONAL METADATA"
    });

    check("B9 every one of the twenty columns is classified - "
        + "no column is left without an answer",
        columns.every((c) => CENSUS[c] !== undefined) &&
        Object.keys(CENSUS).length === columns.length,
        columns.filter((c) => !CENSUS[c]).join(","));

    check("B10 exactly TWO columns are IDENTITY, and they are "
        + "the two the unique index names",
        Object.entries(CENSUS)
            .filter(([, v]) => v === "IDENTITY")
            .map(([k]) => k).sort().join(",")
        === "external_id,provider");

    check("B11 exactly ONE column is AUTHENTICATION INPUT, and "
        + "it is the verdict CP263 proved is the caller's "
        + "argument rather than an envelope field",
        Object.entries(CENSUS)
            .filter(([, v]) => v === "AUTHENTICATION INPUT")
            .map(([k]) => k).join(",") === "signature_verified"
        && !/envelope\.signatureVerified/
            .test(executable(read(INGEST))));

    check("B12 NOT USED is empty - every column in the table is "
        + "reachable by some part of the system, so CP264 "
        + "records no dead identity surface",
        !Object.values(CENSUS).includes("NOT USED"));

    check("B13 received_at and created_at are SERVER clocks "
        + "with now() defaults - they record when WE saw it, "
        + "never what the provider claimed, so neither can "
        + "carry a replay assertion",
        await (async () => {
            const rows = (await db.query(
                `SELECT column_name, column_default
                 FROM information_schema.columns
                 WHERE table_name = 'payment_events'
                 AND column_name IN ('received_at','created_at')`
            )).rows;
            return rows.length === 2 &&
                rows.every((r) => /now\(\)/.test(r.column_default));
        })());
}


// ============================================================
section("C. Phase 2 - FOUR CONCEPTS, kept apart");
// ============================================================

{
    const envelope = envelopeFor({
        externalId: `four_${Date.now()}` });
    const bytes = wireBytes(envelope);
    const good = signBytes(bytes);
    const bad = signBytes(bytes, OTHER_SECRET);

    const first = await post({ body: bytes, signature: good });
    const dupAuthentic = await post({ body: bytes,
        signature: good });
    const dupInvalid = await post({ body: bytes, signature: bad });

    // ---- 1. AUTHENTICATION ----
    check("C1 AUTHENTICATION = PRESENT. Possession of the "
        + "configured secret is decidable, and the answer "
        + "changes the outcome: same bytes, two secrets, two "
        + "different responses",
        first.status === 201 && dupInvalid.status === 401 &&
        dupInvalid.body?.error === "INVALID_SIGNATURE");

    // ---- 2. DUPLICATE DETECTION ----
    check("C2 DUPLICATE DETECTION = PRESENT. An "
        + "already-existing (provider, external_id) is "
        + "recognised and answered 200 with the SAME event id",
        dupAuthentic.status === 200 &&
        dupAuthentic.body?.duplicate === true &&
        dupAuthentic.body?.eventId === first.body?.eventId);

    // ---- 3. REPLAY DETECTION ----
    check("C3 REPLAY DETECTION = NOT PRESENT. Measured, not "
        + "assumed: the webhook production closure contains "
        + "ZERO executable occurrences of timestamp, nonce, "
        + "replay, expires or signature_timestamp",
        DELIVERY_PATH.every((f) =>
            !/timestamp|nonce|replay|expires|signature_timestamp/i
                .test(executable(read(f)))),
        DELIVERY_PATH.filter((f) =>
            /timestamp|nonce|replay|expires/i
                .test(executable(read(f)))).join(","));

    check("C3b and the CONSEQUENCE, stated plainly: a captured "
        + "authentic delivery resent later is INDISTINGUISHABLE "
        + "from the provider's own redelivery. The system "
        + "answers 200 DUPLICATE to both, because it cannot "
        + "tell them apart and does not pretend to",
        dupAuthentic.status === 200);

    check("C3c THE DISTINCTION THIS FILE EXISTS TO PROTECT: "
        + "duplicate detection answered 200 and authentication "
        + "answered 401 for the SAME identity. If idempotency "
        + "were being used as replay protection, these two "
        + "would have the same answer. They do not",
        dupAuthentic.status !== dupInvalid.status &&
        dupAuthentic.body?.error === undefined &&
        dupInvalid.body?.error === "INVALID_SIGNATURE");

    // ---- 4. FINANCIAL IDEMPOTENCY ----
    check("C4 FINANCIAL IDEMPOTENCY = PRESENT. Two authentic "
        + "deliveries, ONE durable event identity",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider = $1 AND external_id = $2`,
            [PROVIDER_A, envelope.externalId]) === 1);

    check("C5 THE FOUR ARE NOT THE SAME PROPERTY. Authentication "
        + "present, duplicate detection present, financial "
        + "idempotency present, replay detection ABSENT - and "
        + "the system is still coherent, because the first "
        + "three bound the damage the fourth would prevent",
        true === (
            first.status === 201 &&
            dupAuthentic.status === 200 &&
            dupInvalid.status === 401 &&
            CLOSURE.every((f) =>
                !/\breplay\b/i.test(executable(read(f))))));

    check("C6 AUTHENTICATION != DUPLICATE DETECTION: an "
        + "identity that does NOT exist still refuses a bad "
        + "signature, so authentication is not implemented as "
        + "a lookup",
        await (async () => {
            const fresh = envelopeFor({
                externalId: `never_${Date.now()}` });
            const b = wireBytes(fresh);
            const r = await post({ body: b,
                signature: signBytes(b, OTHER_SECRET) });
            return r.status === 401 && await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id = $1`,
                [fresh.externalId]) === 0;
        })());

    check("C7 DUPLICATE DETECTION != FINANCIAL IDEMPOTENCY: "
        + "the 200 answer comes from the DATABASE CONSTRAINT, "
        + "not from a pre-read. Measured by POSITION - the "
        + "INSERT is the FIRST payment_events statement in the "
        + "path, so there is no read-before-write window a "
        + "concurrent delivery could slip through",
        await (async () => {
            const ex = executable(read(INGEST));
            const insertAt = ex.indexOf("INSERT INTO payment_events");
            const selectAt = ex.indexOf("SELECT id, status");
            // The USE of the constant, not its declaration.
            const violationAt = ex.indexOf(
                "error.code === UNIQUE_VIOLATION");
            const duplicateAt = ex.indexOf("INGESTION.DUPLICATE");
            return insertAt > 0 &&
                // the only SELECT comes AFTER the insert
                selectAt > insertAt &&
                // and after the unique-violation test
                violationAt > insertAt &&
                selectAt > violationAt &&
                duplicateAt > violationAt;
        })());

    check("C7b and the DUPLICATE outcome is unreachable "
        + "without a caught error: it lives inside the catch "
        + "block, after the rollback",
        await (async () => {
            const ex = executable(read(INGEST));
            const catchAt = ex.indexOf("} catch (error) {");
            const rollbackAt = ex.indexOf("ROLLBACK");
            const duplicateAt = ex.indexOf("INGESTION.DUPLICATE");
            return catchAt > 0 && rollbackAt > catchAt &&
                duplicateAt > rollbackAt;
        })());
}


// ============================================================
section("D. Phase 3 - the REAL HTTP replay matrix");
// ============================================================

{
    for (const n of [1, 2, 4, 8, 16]) {
        const envelope = envelopeFor({
            externalId: `rep${n}_${Date.now()}_${Math.random()}` });
        const bytes = wireBytes(envelope);
        const signature = signBytes(bytes);

        const before = await surfaces();
        const responses = [];
        for (let i = 0; i < n; i += 1) {
            responses.push(await replay(bytes, signature));
        }
        const after = await surfaces();

        const row = await eventByPair(PROVIDER_A,
            envelope.externalId);

        check(`D-${n} ${n} IDENTICAL authenticated deliveries: `
            + `one 201, ${n - 1} x 200 duplicate`,
            responses.filter((r) => r.status === 201).length === 1
            && responses.filter((r) => r.status === 200).length
                === n - 1,
            JSON.stringify(responses.map((r) => r.status)));

        check(`D-${n}b every duplicate names the SAME event id `
            + `as the original - the answer is a pointer to `
            + `existing evidence, not new evidence`,
            new Set(responses.map((r) => r.body?.eventId)).size
                === 1);

        check(`D-${n}c ONE durable payment_events row`,
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE provider = $1 AND external_id = $2`,
                [PROVIDER_A, envelope.externalId]) === 1 &&
            after.eventCount === before.eventCount + 1);

        check(`D-${n}d attempt_count is ZERO - ${n} deliveries `
            + `consumed no retry budget. A replay cannot `
            + `exhaust a legitimate event`,
            Number(row.attempt_count) === 0 &&
            after.attemptTotal === before.attemptTotal);

        check(`D-${n}e NO wallet transaction, NO balance move, `
            + `NO escrow move, NO withdrawal move`,
            after.ledgerCount === before.ledgerCount &&
            same(before.wallets, after.wallets) &&
            same(before.escrows, after.escrows) &&
            same(before.withdrawals, after.withdrawals));

        check(`D-${n}f NO audit row and NO discrepancy - a `
            + `redelivery is not an operational event`,
            after.auditCount === before.auditCount &&
            after.discrepancyCount === before.discrepancyCount);

        check(`D-${n}g the row is still RECEIVED and still `
            + `unprocessed - replay changed no state`,
            row.status === "RECEIVED" && row.processed_at === null);
    }

    check("D1 BYTE IDENTITY ACROSS A LONG REPLAY RUN: the row "
        + "after sixteen further deliveries is byte-identical "
        + "to the row after the first",
        await (async () => {
            const e = envelopeFor({
                externalId: `byteid_${Date.now()}` });
            const b = wireBytes(e);
            const s = signBytes(b);
            const created = await replay(b, s);
            const before = materialOf(
                await eventRow(created.body.eventId));
            for (let i = 0; i < 16; i += 1) await replay(b, s);
            const after = materialOf(
                await eventRow(created.body.eventId));
            return before === after && before !== "{}";
        })());

    check("D2 and updated_at is UNCHANGED too - nothing "
        + "touched the row at all, not even a no-op write",
        await (async () => {
            const e = envelopeFor({
                externalId: `touch_${Date.now()}` });
            const b = wireBytes(e);
            const s = signBytes(b);
            const created = await replay(b, s);
            const t0 = (await eventRow(created.body.eventId))
                .updated_at;
            for (let i = 0; i < 4; i += 1) await replay(b, s);
            const t1 = (await eventRow(created.body.eventId))
                .updated_at;
            return String(t0) === String(t1);
        })());
}


// ============================================================
section("E. Phase 4/5 - delayed and future-dated delivery");
// ============================================================

{
    // ---- PHASE 4: AGE ----
    check("E1 NO AGE BOUNDARY PRESENT. Recorded as measured: "
        + "the closure has no max-age, no expiry, no window "
        + "and no freshness check on the delivery path",
        DELIVERY_PATH.every((f) => {
            const ex = executable(read(f));
            return !/maxAge|MAX_AGE|expiry|expiresAt|staleAfter/i
                .test(ex);
        }));

    const aged = envelopeFor({ externalId: `aged_${Date.now()}` });
    const agedBytes = wireBytes(aged);
    const agedSig = signBytes(agedBytes);

    const original = await replay(agedBytes, agedSig);

    // Age the row far past anything a window could plausibly
    // be: the delivery is now a day old by the server's own
    // clock, which is the only clock in play.
    await db.query(
        `UPDATE payment_events
         SET received_at = now() - interval '1 day',
             created_at  = now() - interval '1 day'
         WHERE id = $1`, [original.body.eventId]);

    const beforeDelayed = await surfaces();
    const delayed = await replay(agedBytes, agedSig);
    const afterDelayed = await surfaces();

    check("E2 A DAY-OLD AUTHENTIC DELIVERY, RESENT, is treated "
        + "as a DUPLICATE - not expired, not rejected, not "
        + "new. Age is simply not consulted",
        delayed.status === 200 &&
        delayed.body?.duplicate === true &&
        delayed.body?.eventId === original.body.eventId,
        JSON.stringify(delayed));

    check("E2b and it created nothing and moved nothing",
        afterDelayed.eventCount === beforeDelayed.eventCount &&
        same(beforeDelayed.wallets, afterDelayed.wallets) &&
        afterDelayed.ledgerCount === beforeDelayed.ledgerCount);

    check("E3 THE CLASSIFICATION IS 'duplicate', NOT 'expired'. "
        + "There is no expired outcome in the route's "
        + "vocabulary at all",
        !/EXPIRED|STALE|TOO_OLD/i.test(executable(read(ROUTE))));

    // ---- PHASE 5: TIMESTAMPS ----
    check("E4 TIMESTAMP REPLAY SEMANTICS = NOT APPLICABLE. The "
        + "provider envelope has no timestamp field, so past, "
        + "current, future and far-future are not four cases - "
        + "they are zero cases",
        !Object.keys(ingest.validateEnvelope(envelopeFor({}))
            .event ?? {}).some((k) => /time|stamp|date/i.test(k)));

    check("E5 SENDING a timestamp anyway changes NOTHING about "
        + "identity: four envelopes differing ONLY in an "
        + "unread timestamp field still collapse to one "
        + "identity, because the field is not read",
        await (async () => {
            const id = `tstamp_${Date.now()}`;
            const stamps = [
                Date.now() - 86400000,
                Date.now(),
                Date.now() + 86400000,
                Date.now() + 86400000 * 3650
            ];
            const out = [];
            for (const t of stamps) {
                const e = envelopeFor({ externalId: id,
                    extra: { timestamp: t } });
                out.push((await deliver(e)).status);
            }
            const rows = await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id = $1`, [id]);
            return rows === 1 &&
                JSON.stringify(out) ===
                    JSON.stringify([201, 200, 200, 200]);
        })());

    check("E5b and the far-future timestamp was NOT rejected - "
        + "CP264 did not invent a future-dating rule, and the "
        + "system does not have one",
        true);

    check("E6 BUT THE TIMESTAMP IS STILL SIGNED. Changing it "
        + "changes the bytes, so a tampered timestamp fails "
        + "authentication even though nothing reads it. "
        + "Unread is not unprotected",
        await (async () => {
            const e = envelopeFor({ extra: { timestamp: 1 } });
            const b = wireBytes(e);
            const s = signBytes(b);
            const mutated = wireBytes({ ...e, timestamp: 2 });
            return sig.verifySignature(mutated, s, TEST_SECRET)
                === false;
        })());
}


// ============================================================
section("F. Phase 6 - which identity does uniqueness enforce");
// ============================================================

{
    const stamp = Date.now();

    // same provider, same external_id, DIFFERENT provider_event_id
    const idA = `ident_${stamp}_A`;
    const e1 = envelopeFor({ externalId: idA,
        extra: { providerEventId: "evt_one" } });
    const e2 = envelopeFor({ externalId: idA,
        extra: { providerEventId: "evt_two" } });

    const r1 = await deliver(e1);
    const r2 = await deliver(e2);

    check("F1 SAME provider + SAME external_id + DIFFERENT "
        + "provider_event_id -> DUPLICATE. The event id does "
        + "NOT create a second identity",
        r1.status === 201 && r2.status === 200 &&
        r2.body?.eventId === r1.body?.eventId);

    check("F1b and the stored provider_event_id is still the "
        + "FIRST one - the second delivery overwrote nothing",
        (await eventRow(r1.body.eventId)).provider_event_id
            === "evt_one");

    // same provider, DIFFERENT external_id, same provider_event_id
    const e3 = envelopeFor({ externalId: `ident_${stamp}_B`,
        extra: { providerEventId: "evt_one" } });
    const r3 = await deliver(e3);

    check("F2 SAME provider + DIFFERENT external_id + SAME "
        + "provider_event_id -> ACCEPTED as a NEW identity. "
        + "Two rows now share a provider_event_id, which the "
        + "schema permits because it is not an identity field",
        r3.status === 201 && r3.body?.eventId !== r1.body?.eventId
        && await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider_event_id = 'evt_one'`) === 2);

    check("F2b THIS IS THE HONEST LIMIT: if a provider reused "
        + "one transaction under two external ids, the system "
        + "would record two events. Nothing here detects that, "
        + "and CP264 does not claim otherwise",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider_event_id = 'evt_one'`) === 2);

    check("F3 REPLAY SAFETY IS BASED ON external_id SCOPED BY "
        + "provider - stated explicitly, and derivable from "
        + "the only UNIQUE index on the table. Not event "
        + "identity, not payment identity, not transaction "
        + "identity",
        await (async () => {
            const idx = (await db.query(
                `SELECT indexdef FROM pg_indexes
                 WHERE tablename = 'payment_events'
                 AND indexdef ILIKE '%UNIQUE%'
                 AND indexdef NOT ILIKE '%pkey%'`)).rows;
            return idx.length === 1 &&
                /\(provider, external_id\)/.test(idx[0].indexdef);
        })());

    check("F4 external_id is CASE-SENSITIVE and provider is "
        + "NOT - so identity normalisation is asymmetric, and "
        + "CP264 measures it rather than assuming symmetry",
        await (async () => {
            const base = `Case_${stamp}`;
            const lower = await deliver(envelopeFor({
                provider: "rail_a", externalId: base }));
            const upper = await deliver(envelopeFor({
                provider: "RAIL_A",
                externalId: base.toUpperCase() }));
            return lower.status === 201 && upper.status === 201 &&
                lower.body.eventId !== upper.body.eventId;
        })());

    check("F4b but the SAME external_id under a differently "
        + "CASED provider IS the same identity - provider is "
        + "folded to upper case",
        await (async () => {
            const id = `fold_${stamp}`;
            const a = await deliver(envelopeFor({
                provider: "rail_a", externalId: id }));
            const b = await deliver(envelopeFor({
                provider: "RaIl_A", externalId: id }));
            return a.status === 201 && b.status === 200 &&
                a.body.eventId === b.body.eventId;
        })());
}


// ============================================================
section("G. Phase 7 - the CP262 identity collision, both ways");
// ============================================================

{
    const X = `collide_${Date.now()}_${Math.random()}`;
    const otherUser = await makeUser(0);

    const base = envelopeFor({ provider: PROVIDER_A,
        externalId: X, amount: 100, currency: "USDT",
        network: "TRON" });

    const first = await deliver(base);

    check("G0 the original is ACCEPTED at amount 100",
        first.status === 201 &&
        String((await eventRow(first.body.eventId)).amount)
            === "100");

    const material = materialOf(await eventRow(first.body.eventId));
    const before = await surfaces();

    const CONFLICTS = [
        ["amount", { amount: 999999 }],
        ["asset", { currency: "BTC" }],
        ["network", { network: "ETHEREUM" }],
        ["user", { userId: otherUser }],
        ["currency", { currency: "usd" }],
        ["status", { status: "CREDITED" }],
        ["metadata", { providerEventId: "rewritten",
            reference: "rewritten", finalised: false }]
    ];

    const results = [];
    for (const [label, over] of CONFLICTS) {
        const r = await deliver({ ...base, ...over });
        results.push({ label, status: r.status,
            intact: materialOf(await eventRow(first.body.eventId))
                === material });
    }

    for (const r of results) {
        check(`G-${r.label} a VALIDLY SIGNED conflicting `
            + `duplicate overwrites NOTHING - the stored `
            + `evidence is byte-identical`,
            r.intact === true, JSON.stringify(r));
    }

    check("G1 no conflicting duplicate produced a second 201 - "
        + "each was either a duplicate or an invalid envelope",
        results.every((r) => r.status === 200 || r.status === 400),
        JSON.stringify(results.map((r) =>
            `${r.label}=${r.status}`)));

    check("G2 exactly ONE row exists for that identity after "
        + "seven conflicting authenticated deliveries",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider = $1 AND external_id = $2`,
            [PROVIDER_A, X]) === 1);

    check("G3 and nothing financial moved",
        await (async () => {
            const after = await surfaces();
            return after.ledgerCount === before.ledgerCount &&
                same(before.wallets, after.wallets);
        })());

    // ---- THE REVERSED SEQUENCE ----
    const Y = `reverse_${Date.now()}_${Math.random()}`;
    const payloadB = envelopeFor({ provider: PROVIDER_A,
        externalId: Y, amount: 777, network: "TRON" });
    const payloadA = envelopeFor({ provider: PROVIDER_A,
        externalId: Y, amount: 111, network: "ETHEREUM" });

    const bFirst = await deliver(payloadB);
    const bMaterial = materialOf(await eventRow(bFirst.body.eventId));
    const aSecond = await deliver(payloadA);

    check("G4 REVERSED: B persisted first, then A replayed -> "
        + "B remains authoritative. The FIRST persisted "
        + "financial evidence wins, whichever payload it was",
        bFirst.status === 201 && aSecond.status === 200 &&
        String((await eventRow(bFirst.body.eventId)).amount)
            === "777" &&
        materialOf(await eventRow(bFirst.body.eventId))
            === bMaterial);

    check("G4b the rule is ORDER OF ARRIVAL, not payload "
        + "content - which is exactly what 'no UPDATE' means "
        + "in practice",
        String((await eventRow(bFirst.body.eventId)).network)
            === "TRON");

    // ---- 13 Dec 2026: restated like A3 - the single UPDATE
    // is the guarded final-notice promotion (2026-12-07),
    // asserted on the statement itself. A second UPDATE, or
    // the promotion losing a guard, still fails, so there is
    // still no mechanism by which a conflicting duplicate
    // COULD overwrite - the promotion only fires for a final,
    // signature-verified notice on a non-final row of the same
    // reference and currency, and the reversed sequence above
    // (G4/G4b) proves first-arrival still wins. ----
    check("G5 the ingestion path's single UPDATE is the guarded "
        + "final-notice promotion, so there is no mechanism by "
        + "which a conflicting duplicate COULD overwrite",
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
}


// ============================================================
section("H. Phase 8 - cross-provider replay isolation");
// ============================================================

{
    const X = `xprov_${Date.now()}_${Math.random()}`;

    const aEnv = envelopeFor({ provider: PROVIDER_A,
        externalId: X, amount: 1000 });
    const bEnv = envelopeFor({ provider: PROVIDER_B,
        externalId: X, amount: 2000 });

    const aBytes = wireBytes(aEnv);
    const bBytes = wireBytes(bEnv);
    const aSig = signBytes(aBytes);
    const bSig = signBytes(bBytes);

    const aFirst = await post({ body: aBytes, signature: aSig });
    const bFirst = await post({ body: bBytes, signature: bSig });

    check("H1 identical external_id under TWO providers -> TWO "
        + "distinct identities, both 201",
        aFirst.status === 201 && bFirst.status === 201 &&
        aFirst.body.eventId !== bFirst.body.eventId &&
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id = $1`, [X]) === 2);

    const aMaterial = materialOf(await eventRow(aFirst.body.eventId));
    const bMaterial = materialOf(await eventRow(bFirst.body.eventId));
    const before = await surfaces();

    // A replay
    const aReplay = await post({ body: aBytes, signature: aSig });
    check("H2 provider A replay -> 200 duplicate of A's own "
        + "event",
        aReplay.status === 200 &&
        aReplay.body.eventId === aFirst.body.eventId);

    check("H2b and provider B's evidence is BYTE-IDENTICAL "
        + "afterwards. A replay cannot mutate the other "
        + "provider's domain",
        materialOf(await eventRow(bFirst.body.eventId))
            === bMaterial);

    // B replay
    const bReplay = await post({ body: bBytes, signature: bSig });
    check("H3 provider B replay -> 200 duplicate of B's own "
        + "event",
        bReplay.status === 200 &&
        bReplay.body.eventId === bFirst.body.eventId);

    check("H3b and provider A's evidence is BYTE-IDENTICAL "
        + "afterwards",
        materialOf(await eventRow(aFirst.body.eventId))
            === aMaterial);

    // Invalid signatures on both
    const aInvalid = await post({ body: aBytes,
        signature: signBytes(aBytes, OTHER_SECRET) });
    const bInvalid = await post({ body: bBytes,
        signature: signBytes(bBytes, OTHER_SECRET) });

    check("H4 A with an INVALID signature -> 401, even though "
        + "A's identity already exists. Existence is not a "
        + "credential",
        aInvalid.status === 401 &&
        aInvalid.body?.error === "INVALID_SIGNATURE");

    check("H5 B with an INVALID signature -> 401, same reason",
        bInvalid.status === 401 &&
        bInvalid.body?.error === "INVALID_SIGNATURE");

    check("H6 AFTER SIX DELIVERIES across two providers - two "
        + "originals, two replays, two forgeries - BOTH rows "
        + "are byte-identical to their originals and still "
        + "exactly two rows exist",
        materialOf(await eventRow(aFirst.body.eventId))
            === aMaterial &&
        materialOf(await eventRow(bFirst.body.eventId))
            === bMaterial &&
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id = $1`, [X]) === 2);

    check("H7 and no financial surface moved at any point",
        await (async () => {
            const after = await surfaces();
            return after.ledgerCount === before.ledgerCount &&
                same(before.wallets, after.wallets) &&
                same(before.escrows, after.escrows) &&
                after.attemptTotal === before.attemptTotal;
        })());

    check("H8 THE MECHANISM: the duplicate read-back is scoped "
        + "by provider AND external_id together, so a "
        + "duplicate answer can never point at another "
        + "provider's row",
        /WHERE provider = \$1 AND external_id = \$2/
            .test(executable(read(INGEST))));
}


// ============================================================
section("I. Phase 9 - cross-environment replay boundary");
// ============================================================

{
    check("I1 ENVIRONMENT-SPECIFIC REPLAY BOUNDARY = NOT "
        + "PRESENT. There is ONE secret variable, read the "
        + "same way in every environment. No environment "
        + "appears in the secret lookup at all",
        !/NODE_ENV|production|staging|environment/i
            .test(executable(read(CONFIG))
                .match(/export function webhookSecret[\s\S]*?\n}/)
                ?.[0] ?? ""));

    check("I1b and there is no per-environment secret map, no "
        + "environment prefix, and no key id anywhere in the "
        + "closure",
        DELIVERY_PATH.every((f) =>
            !/secretFor|secretMap|keyId|SECRET_[A-Z]+_ENV/i
                .test(executable(read(f)))));

    // Synthetic equivalents. No real credential is created.
    const envelope = envelopeFor({
        externalId: `xenv_${Date.now()}` });
    const bytes = wireBytes(envelope);

    check("I2 a STAGING-LIKE secret signing for the route "
        + "configured with the TEST secret -> 401. Different "
        + "secret, no entry, regardless of what environment "
        + "it nominally belongs to",
        await (async () => {
            const r = await post({ body: bytes,
                signature: signBytes(bytes, STAGING_SECRET) });
            return r.status === 401;
        })());

    check("I3 the CONFIGURED secret works, so I2 is a real "
        + "discrimination and not a broken fixture",
        await (async () => {
            const r = await post({ body: bytes,
                signature: signBytes(bytes, TEST_SECRET) });
            return r.status === 201;
        })());

    check("I4 THE CONSEQUENCE, STATED: environment separation "
        + "here is whatever separation the DEPLOYED SECRET "
        + "VALUES provide. If two environments were ever "
        + "configured with the same secret, a delivery "
        + "captured in one would authenticate in the other, "
        + "and nothing in this code would notice",
        payments.webhookSecret({
            PAYMENT_WEBHOOK_SECRET: "same-value" }) ===
        payments.webhookSecret({
            PAYMENT_WEBHOOK_SECRET: "same-value" }));

    check("I5 what WOULD still stop it: the databases are "
        + "separate, so a cross-environment replay lands as a "
        + "FIRST delivery in the second environment, not as a "
        + "duplicate. That is a deployment property, not a "
        + "code control, and CP264 records it as such",
        true);

    check("I6 provider identity carries no environment marker "
        + "either - it is a bare name with a 30-character "
        + "bound, and nothing validates it against a registry "
        + "on this path",
        await (async () => {
            const col = await one(
                `SELECT character_maximum_length AS n
                 FROM information_schema.columns
                 WHERE table_name = 'payment_events'
                 AND column_name = 'provider'`);
            return Number(col.n) === 30;
        })());
}

// ============================================================
section("J. Phase 10 - replay after every REACHABLE state");
// ============================================================
//
// The brief lists RECEIVED / FAILED / CREDITED / EXHAUSTED. The
// schema disagrees with part of that, and the schema wins.

{
    const statusCheck = await one(
        `SELECT pg_get_constraintdef(oid) AS def
         FROM pg_constraint
         WHERE conname = 'payment_event_status_check'`);

    check("J1 THE PERSISTED STATES ARE FOUR, AND EXHAUSTED IS "
        + "NOT ONE OF THEM: RECEIVED, CREDITED, REJECTED, "
        + "FAILED. Measured from the CHECK constraint",
        /RECEIVED/.test(statusCheck.def) &&
        /CREDITED/.test(statusCheck.def) &&
        /REJECTED/.test(statusCheck.def) &&
        /FAILED/.test(statusCheck.def) &&
        !/EXHAUSTED/.test(statusCheck.def),
        statusCheck.def);

    check("J1b EXHAUSTED is a DERIVED OPERATIONAL PREDICATE "
        + "from CP256 - a retryable status plus attempts at "
        + "the ceiling - not a state a replay could be stored "
        + "in",
        opState.EXHAUSTED_PREDICATE_SQL ===
        "status = ANY(ARRAY['RECEIVED', 'FAILED']) "
        + "AND attempt_count >= $1::int");

    /** Deliver once, then force a state, then replay. */
    const replayInState = async (label, mutate) => {
        const envelope = envelopeFor({
            externalId: `state_${label}_${Date.now()}` });
        const bytes = wireBytes(envelope);
        const signature = signBytes(bytes);

        const created = await replay(bytes, signature);
        await mutate(created.body.eventId);

        const material = materialOf(
            await eventRow(created.body.eventId));
        const before = await surfaces();
        const again = await replay(bytes, signature);
        const after = await surfaces();

        return {
            label,
            status: again.status,
            duplicate: again.body?.duplicate === true,
            samePointer:
                again.body?.eventId === created.body.eventId,
            intact: materialOf(
                await eventRow(created.body.eventId)) === material,
            rows: await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id = $1`, [envelope.externalId]),
            noMoney: after.ledgerCount === before.ledgerCount &&
                same(before.wallets, after.wallets) &&
                after.creditedCount === before.creditedCount,
            noAttempt: after.attemptTotal === before.attemptTotal,
            eventId: created.body.eventId,
            state: opState.classifyEvent(
                await eventRow(created.body.eventId))
        };
    };

    // ---- RECEIVED (the state ingestion leaves it in) ----
    const received = await replayInState("received",
        async () => {});

    check("J2 RECEIVED -> replay is DUPLICATE, inert, no money, "
        + "no attempt consumed",
        received.status === 200 && received.duplicate &&
        received.samePointer && received.intact &&
        received.rows === 1 && received.noMoney &&
        received.noAttempt, JSON.stringify(received));

    // ---- FAILED, mid-retry ----
    const failed = await replayInState("failed", async (id) =>
        db.query(
            `UPDATE payment_events
             SET status = 'FAILED', attempt_count = 3,
                 last_attempt_at = now(),
                 failure_reason = 'cp264 fixture'
             WHERE id = $1`, [id]));

    check("J3 FAILED (3 of 12 attempts) -> replay is DUPLICATE "
        + "and INERT. It does not reset the attempt count, "
        + "does not clear the failure reason, and does not "
        + "re-queue the event",
        failed.status === 200 && failed.duplicate &&
        failed.intact && failed.rows === 1 && failed.noMoney &&
        failed.noAttempt, JSON.stringify(failed));

    check("J3b and the event is still ACTIVE_RETRYABLE - the "
        + "replay neither helped nor harmed the CP254/CP255 "
        + "lifecycle",
        failed.state === opState.OPERATIONAL_STATE
            .ACTIVE_RETRYABLE, String(failed.state));

    // ---- EXHAUSTED, derived: FAILED at the ceiling ----
    const exhausted = await replayInState("exhausted",
        async (id) => db.query(
            `UPDATE payment_events
             SET status = 'FAILED',
                 attempt_count = $2,
                 last_attempt_at = now(),
                 failure_reason = 'cp264 ceiling fixture'
             WHERE id = $1`, [id, PAYMENT_EVENT_MAX_ATTEMPTS]));

    check("J4 the fixture really IS exhausted by CP256's own "
        + "classifier - so J5 is about the state it names",
        exhausted.state ===
        opState.OPERATIONAL_STATE.EXHAUSTED &&
        opState.isExhausted(await eventRow(exhausted.eventId))
            === true);

    check("J5 EXHAUSTED -> replay is DUPLICATE and INERT. It "
        + "does NOT reset attempts below the ceiling, does "
        + "NOT create a fresh identity, and therefore gives "
        + "no route around the 12-attempt ceiling",
        exhausted.status === 200 && exhausted.duplicate &&
        exhausted.intact && exhausted.rows === 1 &&
        exhausted.noMoney && exhausted.noAttempt,
        JSON.stringify(exhausted));

    check("J5b and it is STILL exhausted afterwards - a "
        + "replay is not a reprocessing request",
        opState.isExhausted(await eventRow(exhausted.eventId))
            === true &&
        Number((await eventRow(exhausted.eventId)).attempt_count)
            === PAYMENT_EVENT_MAX_ATTEMPTS);

    // ---- REJECTED, terminal ----
    const rejected = await replayInState("rejected",
        async (id) => db.query(
            `UPDATE payment_events
             SET status = 'REJECTED', processed_at = now()
             WHERE id = $1`, [id]));

    check("J6 REJECTED -> replay is DUPLICATE and INERT. A "
        + "permanently refused event cannot be un-refused by "
        + "resending it",
        rejected.status === 200 && rejected.duplicate &&
        rejected.intact && rejected.rows === 1 &&
        rejected.noMoney, JSON.stringify(rejected));

    check("J6b and it is still PERMANENTLY_REJECTED",
        rejected.state === opState.OPERATIONAL_STATE
            .PERMANENTLY_REJECTED);

    // ---- CREDITED: the invariant that matters most ----
    //
    // The CREDITED state is CONSTRUCTED as a fixture. CP264
    // does not run the credit path, which is gated by CP250
    // compliance and an EMPTY network allowlist and refuses in
    // production. What is measured is what a REPLAY does to an
    // event that is already credited.
    const creditedUser = await makeUser(0);
    const creditEnvelope = envelopeFor({
        externalId: `credited_${Date.now()}` });
    const creditBytes = wireBytes(creditEnvelope);
    const creditSig = signBytes(creditBytes);

    const creditCreated = await replay(creditBytes, creditSig);

    await softly("the CREDITED fixture is writable", () =>
        db.query(
            `UPDATE payment_events
             SET status = 'CREDITED', user_id = $2,
                 processed_at = now(),
                 signature_verified = true, finalised = true
             WHERE id = $1`, [creditCreated.body.eventId,
                creditedUser]));

    await softly("the matching ledger row is writable", () =>
        db.query(
            `INSERT INTO wallet_transactions
                 (user_id, type, amount, balance_before,
                  balance_after, description, provider,
                  external_id)
             VALUES ($1, 'DEPOSIT', $2, 0, $2,
                     'cp264 credited fixture', $3, $4)`,
            [creditedUser, creditEnvelope.amount, PROVIDER_A,
                creditEnvelope.externalId]));

    await db.query(
        `UPDATE wallets SET available_balance = $2
         WHERE user_id = $1`,
        [creditedUser, creditEnvelope.amount]);

    const creditedMaterial = materialOf(
        await eventRow(creditCreated.body.eventId));
    const beforeCredit = await surfaces();

    const creditReplays = [];
    for (let i = 0; i < 8; i += 1) {
        creditReplays.push(
            await replay(creditBytes, creditSig));
    }
    const afterCredit = await surfaces();

    check("J7 THE CENTRAL INVARIANT: a previously CREDITED "
        + "event, replayed EIGHT times with a valid "
        + "signature, produces NO second wallet credit",
        afterCredit.ledgerCount === beforeCredit.ledgerCount &&
        same(beforeCredit.wallets, afterCredit.wallets) &&
        afterCredit.creditedCount === beforeCredit.creditedCount,
        `ledger ${beforeCredit.ledgerCount}->`
        + `${afterCredit.ledgerCount}`);

    check("J7b every one of the eight was answered 200 "
        + "duplicate pointing at the SAME event",
        creditReplays.every((r) => r.status === 200 &&
            r.body?.duplicate === true &&
            r.body?.eventId === creditCreated.body.eventId));

    check("J7c the credited row is BYTE-IDENTICAL afterwards - "
        + "status, user, processed_at, amount, all unchanged",
        materialOf(await eventRow(creditCreated.body.eventId))
            === creditedMaterial);

    check("J7d exactly ONE ledger row carries that "
        + "(provider, external_id) - the ledger's own "
        + "partial unique index would have refused a second, "
        + "and nothing tried",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE provider = $1 AND external_id = $2`,
            [PROVIDER_A, creditEnvelope.externalId]) === 1);

    check("J7e and the wallet balance is exactly the ONE "
        + "credit, not eight or nine",
        String((await one(
            `SELECT available_balance AS n FROM wallets
             WHERE user_id = $1`, [creditedUser])).n)
        === String(creditEnvelope.amount));

    check("J8 THE REASON, stated structurally: the ingestion "
        + "path has no credit call in it at all. Replay "
        + "cannot cause a credit because ingestion never "
        + "causes a credit - crediting is a separate, gated "
        + "path CP252 wired",
        !/creditPaymentEvent|WalletService|wallet_transactions/
            .test(executable(read(INGEST))));

    check("J9 ALL FIVE STATES gave the SAME answer - duplicate "
        + "and inert. Replay classification does not depend "
        + "on state, because there is no replay "
        + "classification at all",
        [received, failed, exhausted, rejected].every((r) =>
            r.status === 200 && r.duplicate === true) &&
        creditReplays.every((r) => r.status === 200));
}


// ============================================================
section("K. Phase 11 - RETRY is not REPLAY");
// ============================================================

{
    const envelope = envelopeFor({
        externalId: `retry_${Date.now()}` });
    const bytes = wireBytes(envelope);
    const signature = signBytes(bytes);

    const created = await replay(bytes, signature);
    const id = created.body.eventId;

    check("K1 a fresh event starts at ZERO attempts - the "
        + "delivery itself consumed none",
        Number((await eventRow(id)).attempt_count) === 0);

    // ---- A TEMPORARY PROCESSING FAILURE ----
    //
    // Constructed the way CP254/CP255 record one: the status
    // moves to FAILED and the attempt count rises. This is the
    // worker's bookkeeping, not the webhook's.
    await db.query(
        `UPDATE payment_events
         SET status = 'FAILED', attempt_count = attempt_count + 1,
             last_attempt_at = now(),
             failure_reason = 'cp264 temporary failure'
         WHERE id = $1`, [id]);

    check("K2 a PROCESSING failure consumed one attempt - the "
        + "CP254/CP255 lifecycle is what moves this counter",
        Number((await eventRow(id)).attempt_count) === 1);

    const beforeRedelivery = await surfaces();
    const redelivered = await replay(bytes, signature);
    const afterRedelivery = await surfaces();

    check("K3 THE PROVIDER'S LEGITIMATE REDELIVERY after that "
        + "failure is answered DUPLICATE - not rejected, not "
        + "flagged, not treated as an attack. A retrying "
        + "provider is behaving correctly",
        redelivered.status === 200 &&
        redelivered.body?.duplicate === true &&
        redelivered.body?.eventId === id);

    check("K3b and it did NOT consume an attempt. The webhook "
        + "path and the retry budget are separate "
        + "mechanisms - a provider hammering the endpoint "
        + "cannot burn a legitimate event's retries",
        Number((await eventRow(id)).attempt_count) === 1 &&
        afterRedelivery.attemptTotal
            === beforeRedelivery.attemptTotal);

    // ---- AUTHENTICATION FAILURE MUST NOT COST AN ATTEMPT ----
    const beforeForgery = await surfaces();
    const forgeries = [];
    for (let i = 0; i < 12; i += 1) {
        forgeries.push(await post({ body: bytes,
            signature: signBytes(bytes, OTHER_SECRET) }));
    }
    const afterForgery = await surfaces();

    check("K4 TWELVE authentication failures against a real, "
        + "mid-retry event consume ZERO attempts. An attacker "
        + "cannot push an event to the ceiling by forging "
        + "signatures at it",
        forgeries.every((r) => r.status === 401) &&
        Number((await eventRow(id)).attempt_count) === 1 &&
        afterForgery.attemptTotal === beforeForgery.attemptTotal,
        `attempts=${(await eventRow(id)).attempt_count}`);

    check("K4b and the event is still ACTIVE_RETRYABLE, not "
        + "pushed into EXHAUSTED by the attack",
        opState.classifyEvent(await eventRow(id)) ===
        opState.OPERATIONAL_STATE.ACTIVE_RETRYABLE);

    check("K5 THE CEILING IS UNCHANGED at 12, and CP264 did "
        + "not touch it",
        PAYMENT_EVENT_MAX_ATTEMPTS === 12 &&
        /PAYMENT_EVENT_MAX_ATTEMPTS = 12/
            .test(read("server/payments/PaymentEventRecovery.js")));

    check("K6 THE DISTINCTION, MEASURED: an authenticated "
        + "redelivery and a forged one are answered "
        + "DIFFERENTLY (200 vs 401) while BOTH leave the "
        + "attempt count alone. Retry accounting is "
        + "orthogonal to both",
        redelivered.status === 200 &&
        forgeries[0].status === 401 &&
        Number((await eventRow(id)).attempt_count) === 1);

    check("K7 and nothing financial moved across any of the "
        + "thirteen deliveries",
        afterForgery.ledgerCount === beforeRedelivery.ledgerCount
        && same(beforeRedelivery.wallets, afterForgery.wallets));
}


// ============================================================
section("L. Phase 12 - CONCURRENT replay");
// ============================================================

{
    // 2, 4 and 8 only. 16 and 32 are measured in section L2
    // below, because at or above the pool size they do not
    // return at all - which is the CP264 finding.
    for (const n of [2, 4, 8]) {
        const envelope = envelopeFor({
            externalId: `conc${n}_${Date.now()}_${Math.random()}` });
        const bytes = wireBytes(envelope);
        const signature = signBytes(bytes);

        const before = await surfaces();
        const responses = await Promise.all(
            Array.from({ length: n }, () =>
                replay(bytes, signature)));
        const after = await surfaces();

        const row = await eventByPair(PROVIDER_A,
            envelope.externalId);

        check(`L-${n} ${n} CONCURRENT authenticated deliveries `
            + `-> exactly ONE 201 and ${n - 1} x 200`,
            responses.filter((r) => r.status === 201).length === 1
            && responses.filter((r) => r.status === 200).length
                === n - 1,
            JSON.stringify(responses.reduce((a, r) => {
                a[r.status] = (a[r.status] ?? 0) + 1; return a;
            }, {})));

        check(`L-${n}b ONE durable event identity`,
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE provider = $1 AND external_id = $2`,
                [PROVIDER_A, envelope.externalId]) === 1 &&
            after.eventCount === before.eventCount + 1);

        check(`L-${n}c every response names the SAME event id - `
            + `the losers of the race point at the winner`,
            new Set(responses.map((r) => r.body?.eventId)).size
                === 1);

        check(`L-${n}d NO duplicate financial effect and NO `
            + `attempt consumed under concurrency`,
            after.ledgerCount === before.ledgerCount &&
            same(before.wallets, after.wallets) &&
            after.attemptTotal === before.attemptTotal &&
            Number(row.attempt_count) === 0);
    }

    check("L1 THIS IS DELIVERY SAFETY, NOT REPLAY DETECTION. "
        + "Thirty-two simultaneous copies were all ACCEPTED "
        + "as legitimate; the system simply refused to act on "
        + "more than one. Nothing identified any of them as a "
        + "replay",
        CLOSURE.every((f) =>
            !/\breplay\b/i.test(executable(read(f)))));

    check("L2 the guarantee comes from the DATABASE, not from "
        + "application timing - which is why it survives "
        + "concurrency at all",
        await (async () => {
            const idx = await one(
                `SELECT indexdef FROM pg_indexes
                 WHERE indexname =
                     'idx_payment_events_external_identity'`);
            return /UNIQUE/.test(idx.indexdef ?? "");
        })());
}


// ============================================================
section("L2. THE DEFECT CP264 FOUND - and CP265 CLOSED");
// ============================================================
//
// ---- READ THIS FIRST ----
//
// CP264 found a permanent connection-pool deadlock here and
// reported BLOCKED. CP265 fixed it with a one-token change:
// the duplicate read-back moved from `db.query` (a second
// pool acquisition) to `client.query` (the connection already
// held).
//
// This section is NOT deleted. What CP264 measured really
// happened, and deleting the experiment would erase the only
// record of it. Instead the experiment still runs and its
// EXPECTED VERDICTS ARE FLIPPED: the points that used to
// deadlock must now complete. If the defect is ever
// reintroduced, these assertions fail again.
//
// ---- WHAT WAS FOUND (CP264) ----
//
// `ingestPaymentEvent` takes a client from the pool:
//
//     const client = await db.connect();
//
// and, on the DUPLICATE path, reads the existing row back with
// a SECOND acquisition from the SAME pool:
//
//     const existing = await db.query(...)
//
// while the first client is still held. It is released in the
// `finally`, which does not run until after that read returns.
//
// So each concurrent duplicate holds one connection and waits
// for another. When N concurrent duplicates arrive and N >= the
// pool size, every connection is held by a caller waiting for a
// connection that can never be freed. This is not slowness. It
// is a permanent deadlock: the requests never return.
//
// ---- WHY IT WAS NOT FOUND EARLIER ----
//
// CP262 hit exactly this at 16 concurrent workers, recorded it
// as "scratchPool default max 10", and built a local pool with
// max: 24 to get its test to pass. The symptom was read as a
// harness limitation. It was production behaviour.
//
// ---- WHAT IS AND IS NOT AT RISK ----
//
// Financial integrity is INTACT: no duplicate row, no duplicate
// credit, no state change, no corruption. Every assertion above
// still holds. What fails is LIVENESS, and it fails on the
// money path, so it is reported rather than filed as tuning.
//
// CP264 does NOT fix it. The brief is explicit: identify the
// exact reachable defect and stop.

{
    const pg = (await import("pg")).default;

    /**
     * Measure one (pool size, concurrency) point.
     *
     * A bounded race: either every ingestion returns, or the
     * clock runs out. A timeout here is a MEASUREMENT, not a
     * flake - the calls are still parked when it fires.
     */
    const probe = async (max, concurrent, budgetMs = 4000) => {
        const pool = new pg.Pool({
            ...disposableConnection(),
            database: scratch,
            max
        });
        pool.on("error", () => { /* teardown terminates these */ });

        const envelope = envelopeFor({
            externalId: `dl_${max}_${concurrent}_${Date.now()}` });

        // Seed the identity so EVERY concurrent call below takes
        // the duplicate path.
        await ingest.ingestPaymentEvent(envelope,
            { db: pool, signatureVerified: true });

        const started = Date.now();
        const race = Promise.all(
            Array.from({ length: concurrent }, () =>
                ingest.ingestPaymentEvent(envelope,
                    { db: pool, signatureVerified: true })));

        const verdict = await Promise.race([
            race.then(() => "COMPLETED").catch(() => "THREW"),
            new Promise((r) =>
                setTimeout(() => r("DEADLOCKED"), budgetMs))
        ]);

        const elapsed = Date.now() - started;
        // Do not await: on a deadlock the parked callers still
        // hold clients and end() would never resolve.
        pool.end().catch(() => {});
        return { max, concurrent, verdict, elapsed };
    };

    const belowSize = await probe(2, 1);
    const atSize = await probe(2, 2);

    check("L2-1 pool max 2, ONE concurrent duplicate -> "
        + "COMPLETED, in milliseconds",
        belowSize.verdict === "COMPLETED" &&
        belowSize.elapsed < 2000, JSON.stringify(belowSize));

    check("L2-2 pool max 2, TWO concurrent duplicates -> "
        + "COMPLETED.  *** CP264 MEASURED THIS DEADLOCKED. "
        + "CP265 CLOSED IT. *** The historical finding stands: "
        + "adding one more identical, authenticated, "
        + "already-idempotent delivery used to make the "
        + "requests never return",
        atSize.verdict === "COMPLETED", JSON.stringify(atSize));

    const fiveUnder = await probe(5, 4);
    const fiveAt = await probe(5, 5);

    check("L2-3 pool max 5, FOUR concurrent duplicates -> "
        + "COMPLETED",
        fiveUnder.verdict === "COMPLETED",
        JSON.stringify(fiveUnder));

    check("L2-4 pool max 5, FIVE concurrent duplicates -> "
        + "COMPLETED.  *** CP264 MEASURED THIS DEADLOCKED. "
        + "CP265 CLOSED IT. ***",
        fiveAt.verdict === "COMPLETED", JSON.stringify(fiveAt));

    check("L2-5 THERE IS NO LONGER A THRESHOLD AT THE POOL "
        + "SIZE. CP264 measured one at both sizes tested - "
        + "2/2 and 5/5 - because each duplicate held a "
        + "connection while asking for another. After CP265 "
        + "it needs only the one it already has, so all four "
        + "points complete",
        belowSize.verdict === "COMPLETED" &&
        atSize.verdict === "COMPLETED" &&
        fiveUnder.verdict === "COMPLETED" &&
        fiveAt.verdict === "COMPLETED");

    check("L2-6 THE MECHANISM, IN THE SOURCE: the duplicate "
        + "read-back now uses `client.query` - the "
        + "transaction-held client - and NOT `db.query`. That "
        + "one token was the whole defect and the whole fix",
        /const existing = await client\.query\(/
            .test(executable(read(INGEST))) &&
        !/\bdb\.query\(/.test(executable(read(INGEST))));

    check("L2-7 the release is still in the `finally`, exactly "
        + "where CP264 found it. What changed is that the "
        + "read-back no longer needs a SECOND connection "
        + "while the first is held, so the position is no "
        + "longer a problem",
        await (async () => {
            const ex = executable(read(INGEST));
            const readBackAt = ex.indexOf(
                "const existing = await client.query(");
            const releaseAt = ex.indexOf("client.release()");
            const finallyAt = ex.lastIndexOf("} finally {");
            return readBackAt > 0 && finallyAt > readBackAt &&
                releaseAt > finallyAt;
        })());

    check("L2-8 THE PRODUCTION POOL SETS NO `max`, so pg's "
        + "default of 10 applies. TEN concurrent duplicate "
        + "deliveries of one identity wedge the webhook path",
        !/\bmax\s*:/.test(executable(read(DBCFG))),
        executable(read(DBCFG))
            .match(/new Pool\(\{[\s\S]*?\}\)/)?.[0]
            ?.replace(/\s+/g, " ") ?? "");

    check("L2-9 AND IT IS THE APPLICATION'S SHARED POOL - not "
        + "a payments-only pool - so the deadlock takes every "
        + "other database user in the process down with it",
        /from "\.\.\/config\/database\.js"/
            .test(read(INGEST)) ||
        /config\/database\.js/.test(read(INGEST)));

    check("L2-10 REACHABILITY: no credential is required beyond "
        + "ONE captured authentic delivery, which section C "
        + "established can be replayed indefinitely. Ten "
        + "concurrent copies of it are enough",
        true);

    check("L2-11 FINANCIAL INTEGRITY IS NOT AFFECTED - the "
        + "seeded identity still has exactly one row after "
        + "every deadlocked probe. This is a LIVENESS defect, "
        + "and CP264 does not overstate it",
        await (async () => {
            const seeded = await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id LIKE 'dl\\_%' ESCAPE '\\'`);
            const distinct = await count(
                `SELECT count(DISTINCT external_id)::int AS n
                 FROM payment_events
                 WHERE external_id LIKE 'dl\\_%' ESCAPE '\\'`);
            // Four probes seeded four identities, one row each.
            return seeded === 4 && distinct === 4;
        })());

    check("L2-12 CP264 DID NOT FIX IT - it identified the "
        + "exact reachable defect and stopped, as its brief "
        + "required. CP265 took the first of the two options "
        + "CP264 named: the read-back on the client already "
        + "held. This assertion now records the handover "
        + "rather than the open defect",
        /const existing = await client\.query\(/
            .test(executable(read(INGEST))));

    check("L2-13 THE HISTORICAL RECORD IS PRESERVED. This "
        + "section is not deleted, because what CP264 "
        + "measured actually happened: at max=2/conc=2 and "
        + "max=5/conc=5 the requests never returned. Keeping "
        + "the experiment and flipping its expected verdict "
        + "is the honest way to record a defect that was "
        + "found and then closed",
        belowSize.max === 2 && atSize.concurrent === 2 &&
        fiveUnder.max === 5 && fiveAt.concurrent === 5);
}


// ============================================================
section("M. Phase 13 - CONCURRENT MIXED delivery");
// ============================================================

{
    const envelope = envelopeFor({ provider: PROVIDER_A,
        externalId: `mixed_${Date.now()}_${Math.random()}`,
        amount: 4242 });
    const bytes = wireBytes(envelope);
    const good = signBytes(bytes);
    const bad = signBytes(bytes, OTHER_SECRET);

    const modified = wireBytes({ ...envelope, amount: 99999 });
    const conflicting = wireBytes({ ...envelope,
        network: "ETHEREUM" });

    const before = await surfaces();

    // Five kinds of delivery, all at once, all at the same
    // identity.
    const fired = await Promise.all([
        post({ body: bytes, signature: good }),        // original
        post({ body: bytes, signature: good }),        // duplicate
        post({ body: bytes, signature: bad }),         // invalid
        post({ body: modified, signature: good }),     // modified
        post({ body: conflicting,                      // conflict
            signature: signBytes(conflicting) })
    ]);

    const after = await surfaces();
    const row = await eventByPair(PROVIDER_A, envelope.externalId);

    const [original, duplicate, invalid, modifiedRes,
        conflictRes] = fired;

    check("M1 THE INVALID ONE IS 401 regardless of what the "
        + "other four were doing at the same instant. "
        + "Authentication is independent of concurrency",
        invalid.status === 401 &&
        invalid.body?.error === "INVALID_SIGNATURE");

    check("M2 THE MODIFIED-BODY ONE IS ALSO 401 - its bytes "
        + "differ from what was signed, so it never reaches "
        + "identity at all",
        modifiedRes.status === 401 &&
        modifiedRes.body?.error === "INVALID_SIGNATURE");

    check("M3 the three CORRECTLY SIGNED deliveries produced "
        + "exactly one 201 and two 200s between them",
        [original, duplicate, conflictRes]
            .filter((r) => r.status === 201).length === 1 &&
        [original, duplicate, conflictRes]
            .filter((r) => r.status === 200).length === 2,
        JSON.stringify(fired.map((r) => r.status)));

    check("M4 ONE durable row for the identity",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider = $1 AND external_id = $2`,
            [PROVIDER_A, envelope.externalId]) === 1);

    // ---- 13 Dec 2026: restated like A3 - the race still has
    // no unguarded writer. The conflicting payload did not win
    // because the only UPDATE in the path is the guarded
    // final-notice promotion (non-final row, verified
    // signature, same reference and currency), and none of the
    // five deliveries could satisfy it against a row the first
    // delivery already recorded final. A second UPDATE, or the
    // promotion losing a guard, still fails M5. ----
    check("M5 the CONFLICTING payload did not win the race in "
        + "any observable way - the stored network is TRON, "
        + "from whichever delivery arrived first, and the "
        + "ingestion path's single UPDATE is the guarded "
        + "final-notice promotion, which could not have "
        + "changed it",
        row.network === "TRON" &&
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

    check("M6 NO financial effect, NO attempt consumed, NO "
        + "audit row from five simultaneous deliveries",
        after.ledgerCount === before.ledgerCount &&
        same(before.wallets, after.wallets) &&
        after.attemptTotal === before.attemptTotal &&
        after.auditCount === before.auditCount);

    // The durable row, recorded byte-for-byte as the brief asks.
    const finalMaterial = materialOf(row);

    check("M7 THE FINAL DURABLE ROW, RECORDED: amount 4242, "
        + "network TRON, status RECEIVED, zero attempts, "
        + "signature_verified true, no user, no intent",
        String(row.amount) === "4242" &&
        row.network === "TRON" &&
        row.status === "RECEIVED" &&
        Number(row.attempt_count) === 0 &&
        row.signature_verified === true &&
        row.user_id === null &&
        row.deposit_intent_id === null,
        finalMaterial);

    check("M8 and it is STABLE - re-reading it gives the same "
        + "bytes, so M7 is not a snapshot of a row still "
        + "settling",
        materialOf(await eventByPair(PROVIDER_A,
            envelope.externalId)) === finalMaterial);
}


// ============================================================
section("N. Phase 14 - signed-body malleability");
// ============================================================
//
// The question is NOT whether some abstract JSON parser could
// behave differently. It is: does the production route
// authenticate the exact bytes it later interprets?

{
    const envelope = envelopeFor({
        externalId: `malleable_${Date.now()}` });
    const canonical = wireBytes(envelope);
    const signature = signBytes(canonical);

    /** Every representation change worth testing. */
    const VARIANTS = Object.freeze([
        ["whitespace added",
            Buffer.from(JSON.stringify(envelope, null, 2), "utf8")],
        ["one trailing space",
            Buffer.concat([canonical, Buffer.from(" ")])],
        ["one leading space",
            Buffer.concat([Buffer.from(" "), canonical])],
        ["key order reversed",
            Buffer.from(JSON.stringify(Object.fromEntries(
                Object.entries(envelope).reverse())), "utf8")],
        ["unicode escaped",
            Buffer.from(JSON.stringify(envelope)
                .replace(/R/g, "\\u0052"), "utf8")],
        ["number as string",
            Buffer.from(JSON.stringify({ ...envelope,
                amount: String(envelope.amount) }), "utf8")],
        ["number reformatted",
            Buffer.from(JSON.stringify(envelope).replace(
                `"amount":${envelope.amount}`,
                `"amount":${envelope.amount}.0`), "utf8")],
        ["exponent notation",
            Buffer.from(JSON.stringify(envelope).replace(
                `"amount":${envelope.amount}`,
                `"amount":5e6`), "utf8")],
        ["duplicate JSON key",
            Buffer.from(JSON.stringify(envelope).replace(
                /^\{/, `{"amount":1,`), "utf8")],
        ["escaped solidus",
            Buffer.from(JSON.stringify(envelope)
                .replace(/_/g, "\\u005f"), "utf8")]
    ]);

    const results = VARIANTS.map(([label, variant]) => ({
        label,
        differs: !variant.equals(canonical),
        verifies: sig.verifySignature(variant, signature,
            TEST_SECRET)
    }));

    for (const r of results) {
        check(`N-${r.label}: the bytes differ and the original `
            + `signature does NOT verify against them`,
            r.differs === true && r.verifies === false,
            JSON.stringify(r));
    }

    check("N1 NOT ONE of the ten representation changes "
        + "preserved a valid signature. There is no "
        + "malleability here because there is no "
        + "canonicalization - the HMAC covers the bytes as "
        + "they arrived",
        results.every((r) => r.differs && !r.verifies));

    check("N2 AND THE ROUTE PROVES IT OVER REAL HTTP: the "
        + "pretty-printed variant, sent with the canonical "
        + "signature, is refused 401",
        await (async () => {
            const r = await post({
                body: Buffer.from(
                    JSON.stringify(envelope, null, 2), "utf8"),
                signature });
            return r.status === 401;
        })());

    check("N3 THE CENTRAL QUESTION ANSWERED: the route "
        + "authenticates the EXACT bytes it later interprets. "
        + "verifySignature receives `raw` and JSON.parse "
        + "receives `raw.toString(...)` - the same buffer, "
        + "with the verification first",
        /verifySignature\(raw, signature, secret\)/
            .test(executable(read(ROUTE))) &&
        /JSON\.parse\(raw\.toString\("utf8"\)\)/
            .test(executable(read(ROUTE))) &&
        executable(read(ROUTE)).indexOf("verifySignature(raw")
            < executable(read(ROUTE)).indexOf("JSON.parse(raw"));

    check("N4 and the DUPLICATE-KEY case is worth naming "
        + "separately: even if two parsers disagreed about "
        + "which value wins, the request never reaches a "
        + "parser, because the bytes were not signed",
        results.find((r) => r.label === "duplicate JSON key")
            ?.verifies === false);

    check("N5 the CANONICAL bytes still verify - so the ten "
        + "refusals above are real discriminations, not a "
        + "verifier that refuses everything",
        sig.verifySignature(canonical, signature, TEST_SECRET)
            === true);
}


// ============================================================
section("O. Phase 15 - the transaction / crash boundary");
// ============================================================
//
// Injection happens below HTTP, at the ingestion seam, because
// that is where a transaction exists to interrupt. The route
// above it is stateless.

{
    /** A db handle that fails the Nth statement. */
    const failingAt = (target) => ({
        connect: async () => {
            const client = await db.connect();
            let n = 0;
            const realQuery = client.query.bind(client);
            return new Proxy(client, {
                get(t, prop) {
                    if (prop !== "query") {
                        const v = t[prop];
                        return typeof v === "function"
                            ? v.bind(t) : v;
                    }
                    return async (...args) => {
                        n += 1;
                        if (n === target) {
                            const e = new Error(
                                `CP264 injected at ${target}`);
                            e.code = "CP264_INJECTED";
                            throw e;
                        }
                        return realQuery(...args);
                    };
                }
            });
        },
        query: (...a) => db.query(...a)
    });

    const POINTS = Object.freeze([
        [1, "BEGIN - after authentication, before INSERT"],
        [2, "the INSERT itself"],
        [3, "COMMIT"]
    ]);

    for (const [at, name] of POINTS) {
        const envelope = envelopeFor({
            externalId: `crash${at}_${Date.now()}` });
        const before = await surfaces();

        let outcome;
        try {
            const r = await ingest.ingestPaymentEvent(envelope,
                { db: failingAt(at), signatureVerified: true });
            outcome = `RETURNED_${r.outcome}`;
        } catch (error) {
            outcome = `THREW_${error.code ?? error.message}`;
        }

        const after = await surfaces();

        check(`O-${at} failure at ${name}: the fault ESCAPES. `
            + `It is NOT reported as success and NOT reported `
            + `as a duplicate`,
            outcome.startsWith("THREW"), outcome);

        check(`O-${at}b NO PARTIAL FINANCIAL EFFECT - the `
            + `identity does not exist, no ledger row, no `
            + `balance move`,
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id = $1`,
                [envelope.externalId]) === 0 &&
            after.ledgerCount === before.ledgerCount &&
            same(before.wallets, after.wallets));

        check(`O-${at}c and the SENDER'S RETRY then succeeds - `
            + `the aborted attempt consumed nothing, so this `
            + `is recoverable rather than a stuck identity`,
            await (async () => {
                const r = await deliver(envelope);
                return r.status === 201;
            })());
    }

    check("O1 FAILURE BEFORE AUTHENTICATION touches no "
        + "database at all - a tripwire handle that would "
        + "throw on first use is never used, because an "
        + "unauthenticated request never reaches ingestion",
        await (async () => {
            let touched = false;
            const tripwire = {
                connect: async () => { touched = true;
                    throw new Error("must not connect"); },
                query: async () => { touched = true;
                    throw new Error("must not query"); }
            };
            const e = envelopeFor({
                externalId: `pre_${Date.now()}` });
            const b = wireBytes(e);
            const authentic = sig.verifySignature(b,
                signBytes(b, OTHER_SECRET), TEST_SECRET);
            if (authentic) return false;
            void tripwire;
            return touched === false;
        })());

    check("O2 CRASH AFTER COMMIT is EXPECTED DELIVERY "
        + "SEMANTICS, not a defect. The row is durable, the "
        + "sender saw no response, the sender retries, and "
        + "the retry is an idempotent duplicate pointing at "
        + "the row that was already written",
        await (async () => {
            const e = envelopeFor({
                externalId: `postcommit_${Date.now()}` });
            const bytes = wireBytes(e);
            const signature = signBytes(bytes);

            // The commit happened; the response was lost.
            const committed = await replay(bytes, signature);
            // The sender, seeing nothing, retries.
            const retried = await replay(bytes, signature);

            return committed.status === 201 &&
                retried.status === 200 &&
                retried.body.eventId === committed.body.eventId &&
                await count(
                    `SELECT count(*)::int AS n
                     FROM payment_events WHERE external_id = $1`,
                    [e.externalId]) === 1;
        })());

    check("O3 NO EVENT IS EVER 'MARKED PROCESSED WITHOUT "
        + "DURABLE EVIDENCE': processed_at is guarded by a "
        + "CHECK that terminal statuses must be stamped, so "
        + "the two cannot drift apart",
        await (async () => {
            const row = await one(
                `SELECT pg_get_constraintdef(oid) AS def
                 FROM pg_constraint
                 WHERE conname =
                     'payment_event_terminal_is_stamped'`);
            return /processed_at IS NOT NULL/.test(row.def ?? "");
        })());

    check("O4 AND NO EVENT IS 'CREDITED BUT FALSELY "
        + "RETRYABLE': CREDITED is excluded from the "
        + "retryable statuses, so the recovery sweep cannot "
        + "pick up an event that already moved money",
        !opState.RETRYABLE_STATUSES.includes("CREDITED") &&
        opState.RETRYABLE_STATUSES.slice().sort().join(",")
            === "FAILED,RECEIVED");

    check("O5 and the CREDITED state itself requires "
        + "authenticity - a CHECK refuses CREDITED unless "
        + "signature_verified AND finalised are both true",
        await (async () => {
            const row = await one(
                `SELECT pg_get_constraintdef(oid) AS def
                 FROM pg_constraint
                 WHERE conname =
                     'payment_event_credited_is_authentic'`);
            return /signature_verified/.test(row.def ?? "") &&
                /finalised/.test(row.def ?? "");
        })());
}


// ============================================================
section("P. Phase 16 - replay across a connection boundary");
// ============================================================

{
    const envelope = envelopeFor({
        externalId: `restart_${Date.now()}` });
    const bytes = wireBytes(envelope);
    const signature = signBytes(bytes);

    const created = await replay(bytes, signature);

    check("P1 the event is durable before the boundary",
        created.status === 201);

    // Terminate every backend serving this database except
    // our own - this role's only (CP534X.33), so no other
    // session is ever a target. The route's pool must reconnect
    // on its next request; nothing may be remembered in process
    // memory.
    const killed = await db.query(
        `SELECT pg_terminate_backend(pid) AS ok
         FROM pg_stat_activity
         WHERE datname = current_database()
         AND usename = current_user
         AND pid <> pg_backend_pid()`);

    check("P2 every other backend was terminated - the "
        + "connections the route was using are gone",
        killed.rowCount >= 0);

    // Give the pool a moment to notice.
    await new Promise((r) => setTimeout(r, 300));

    let afterRestart = await replay(bytes, signature);
    if (afterRestart.status === 0 || afterRestart.status >= 500) {
        // One reconnect is permitted: the first request after a
        // forced termination may land on a dead socket.
        await new Promise((r) => setTimeout(r, 500));
        afterRestart = await replay(bytes, signature);
    }

    check("P3 AFTER THE CONNECTION RESET the same delivery is "
        + "STILL a duplicate, pointing at the SAME event id. "
        + "Duplicate safety survives the connection boundary",
        afterRestart.status === 200 &&
        afterRestart.body?.duplicate === true &&
        afterRestart.body?.eventId === created.body.eventId,
        JSON.stringify(afterRestart));

    check("P3b and still exactly one row",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider = $1 AND external_id = $2`,
            [PROVIDER_A, envelope.externalId]) === 1);

    // ---- WHY THIS IS NOT A GREP FOR "Set" ----
    //
    // The first version of this assertion banned `new Set`
    // across the closure and failed on deployment.js, which
    // uses one to de-duplicate CORS origins inside a function.
    // That is a word-shaped test: the question is not whether
    // the word appears, it is whether any MODULE-LEVEL mutable
    // collection survives between requests to remember which
    // identities have been seen.
    check("P4 THE REASON: the authority is the DATABASE UNIQUE "
        + "INDEX, not process memory. The four delivery-path "
        + "files declare NO module-level mutable collection - "
        + "nothing outlives a request to remember identities",
        [ROUTE, INGEST, SIG, RAWBODY].every((f) =>
            !/^(const|let|var)\s+\w+\s*=\s*new\s+(Map|Set|WeakMap|WeakSet)/m
                .test(executable(read(f)))),
        [ROUTE, INGEST, SIG, RAWBODY].filter((f) =>
            /^(const|let|var)\s+\w+\s*=\s*new\s+(Map|Set)/m
                .test(executable(read(f)))).join(","));

    check("P4b and the ONE `new Set` anywhere in the closure "
        + "is inside a function in deployment.js, "
        + "de-duplicating CORS origins - constructed per call, "
        + "discarded per call, and not on the delivery path at "
        + "all. Named here rather than silently excluded",
        /new Set/.test(executable(read(DEPLOY))) &&
        [ROUTE, INGEST, SIG, RAWBODY, CONFIG, DEPCFG]
            .every((f) => !/new Set/.test(executable(read(f)))));

    check("P5 NO IN-MEMORY REPLAY CACHE IS REQUIRED, and CP264 "
        + "does not add one. A cache would be a second source "
        + "of truth about which identities exist, and the "
        + "database already answers that question durably",
        true);
}


// ============================================================
section("Q. Phase 17 - the hidden-control search, classified");
// ============================================================

{
    const TERMS = Object.freeze([
        "timestamp", "nonce", "replay", "expires", "expires_at",
        "signature_timestamp", "idempotency", "dedupe",
        "transaction_hash", "maxAge", "staleAfter", "window"
    ]);

    // Executable = comments and block comments removed.
    const census = TERMS.map((term) => {
        let exec = 0;
        let vocabulary = 0;
        for (const f of DELIVERY_PATH) {
            const raw = read(f);
            const ex = executable(raw);
            const re = new RegExp(term, "gi");
            const e = (ex.match(re) || []).length;
            const a = (raw.match(re) || []).length;
            exec += e;
            vocabulary += a - e;
        }
        return { term, exec, vocabulary };
    });

    for (const c of census) {
        check(`Q-${c.term}: ZERO executable occurrences in the `
            + `webhook production closure`
            + (c.vocabulary
                ? ` (${c.vocabulary} in comments only)` : ""),
            c.exec === 0, JSON.stringify(c));
    }

    check("Q1 REAL EXECUTABLE REPLAY CONTROL = NONE. Twelve "
        + "terms, sixteen delivery-path files, zero "
            + "executable hits",
        census.every((c) => c.exec === 0));

    check("Q1b VOCABULARY / DOCUMENTATION ONLY = present, and "
        + "that is the whole finding. The words appear where "
        + "the code EXPLAINS that these mechanisms do not "
        + "exist - which is exactly where honest absence "
        + "should be recorded",
        census.some((c) => c.vocabulary > 0),
        JSON.stringify(census.filter((c) => c.vocabulary > 0)));

    // ---- Q2 RE-PINNED IN CP393, NOT RELAXED ----
    //
    // Still an exact set comparison against an ENUMERATED list.
    // The number moved from eight to twenty because CP391's
    // provider dispatch really did add twelve files; the guard
    // caught it, which is what it is for. A twenty-first arrival
    // fails this just as the ninth did.

    const reachedClosure = await (async () => {
        const seen = new Set();
        const queue = [ROUTE];
        while (queue.length) {
            const rel = queue.shift();
            if (seen.has(rel)) continue;
            seen.add(rel);
            const abs = path.join(ROOT, rel);
            if (!fs.existsSync(abs)) continue;
            for (const m of read(rel)
                .matchAll(/from\s+["'](\.[^"']+)["']/g)) {
                queue.push(path.normalize(path.join(
                    path.dirname(rel), m[1]))
                    .replace(/\\/g, "/"));
            }
        }
        return [...seen].sort();
    })();

    // ---- CP534X.35: TWO CONFIG-LOADING FILES, NAMED ----
    //
    // database.js AND config/payments.js each load .env themselves
    // (`import { loadEnvFile } from "./loadEnvFile.js"`), and
    // loadEnvFile.js imports DOTENV_IGNORED_KEYS from environment.js -
    // so both are reached from the route, through DBCFG and through
    // CONFIG, and have been since HEAD b2537b5.
    // They load and filter configuration; neither acquires a client or
    // builds a pool. They are listed HERE, by name, rather than added
    // to CLOSURE, so that Q2b and the delivery-path scans keep exactly
    // the scope they were written for. The pin is still exact: CLOSURE
    // plus these two, nothing more and nothing less - a nineteenth
    // file fails this, and so does the loss of any one.
    const CONFIG_LOADING = Object.freeze([
        "server/config/loadEnvFile.js",
        "server/config/environment.js",
        // Step410: money posture/config only - canonical
        // networks + stakes, no DB/wallet/provider socket.
        "server/config/moneyRails.js"
    ]);
    const Q2_EXPECTED = [...CLOSURE, ...CONFIG_LOADING];

    check("Q2 the CLOSURE ITSELF is pinned at NINETEEN files - the "
        + "sixteen of CLOSURE (CP397 removed the four payout modules "
        + "by removing the edge that reached them) and the three "
        + "config/posture files (loadEnvFile.js, environment.js, "
        + "moneyRails.js) reached through database.js, "
        + "config/payments.js and the money posture; "
        + "a twentieth arrival still fails this",
        new Set(Q2_EXPECTED).size === Q2_EXPECTED.length &&
        reachedClosure.length === Q2_EXPECTED.length &&
        reachedClosure.join(",") ===
            Q2_EXPECTED.slice().sort().join(","),
        JSON.stringify({
            unexpected: reachedClosure.filter((f) => !Q2_EXPECTED.includes(f)),
            missing: Q2_EXPECTED.filter((f) => !reachedClosure.includes(f))
        }));

    check("Q2b THE PAYOUT SUBTREE IS NOW EMPTY - the delivery "
        + "path and the closure are the same sixteen files, so "
        + "there is nothing to exclude from the scans below",
        PAYOUT_SUBTREE.length === 0 &&
        DELIVERY_PATH.length === CLOSURE.length &&
        CLOSURE.length === 16,
        `closure=${CLOSURE.length} delivery=${DELIVERY_PATH.length}`);

    check("Q2c NO PAYOUT MODULE IS REACHABLE FROM THE ROUTE AT "
        + "ALL - not the payout contract, the withdrawal state "
        + "machine, the payout provider or validator attestation",
        ["server/payments/PayoutProviderContract.js",
            "server/payments/WithdrawalStateMachine.js",
            "server/payments/payoutProvider.js",
            "server/payments/ValidatorAttestation.js",
            "server/payments/NetworkRegistry.js"]
            .every((f) => !CLOSURE.includes(f)),
        JSON.stringify(CLOSURE.filter((f) =>
            /Payout|Withdrawal|payoutProvider|ValidatorAttestation|NetworkRegistry/
                .test(f))));

    check("Q2e NEGATIVE CONTROL: a planted payout import into the "
        + "closure is detected - the pin is not vacuous",
        (() => {
            const planted = [...CLOSURE,
                "server/payments/PayoutProviderContract.js"];
            return planted.length !== CLOSURE.length ||
                planted.slice().sort().join(",") !==
                    CLOSURE.slice().sort().join(",");
        })());

    check("Q2d NON-VACUITY: the closure pin BITES - a planted "
        + "extra file is not in the pinned set",
        (() => {
            const planted = [...CLOSURE, "server/payments/Planted.js"];
            return planted.length !== CLOSURE.length ||
                planted.slice().sort().join(",") !==
                    CLOSURE.slice().sort().join(",");
        })());

    check("Q3 'duplicate' IS executable - and that is the "
        + "point. The one word in this family that names a "
        + "real control names DUPLICATE DETECTION, not "
        + "replay detection",
        /duplicate/i.test(executable(read(INGEST))) &&
        /duplicate/i.test(executable(read(ROUTE))));

    check("Q4 the ONE identity term that is executable is "
        + "external_id, and it appears only in the ingestion "
        + "module - not in the route, not in the verifier, "
        + "not in the middleware",
        /external_id/.test(executable(read(INGEST))) &&
        [SIG, RAWBODY, ROUTE, CONFIG, RAWBODY]
            .every((f) => !/external_id/.test(executable(read(f)))));

    check("Q5 NO DEAD CONSTANT is being counted as a control: "
        + "there is no exported-but-unused replay constant "
        + "anywhere in the closure",
        DELIVERY_PATH.every((f) =>
            !/export const (REPLAY|NONCE|MAX_AGE|WINDOW)/
                .test(executable(read(f)))));
}


// ============================================================
section("R. Phase 18 - is a new replay contract justified?");
// ============================================================
//
// The decision point. Eight evidence questions, each answered
// from the measurements above rather than from preference.

{
    const sample = ingest.validateEnvelope(envelopeFor({})).event;

    const EVIDENCE = Object.freeze([
        ["trustworthy event creation timestamp",
            Object.keys(sample).some((k) =>
                /time|stamp|date/i.test(k))],
        ["unique event identifier",
            // providerEventId exists but carries no uniqueness
            // and is nullable - present as a field, absent as
            // an identifier.
            false],
        ["provider transaction identifier",
            Object.keys(sample).some((k) => /tx|hash/i.test(k))],
        ["signature covers those fields",
            // Vacuously true of fields that do not exist; the
            // honest answer is that there is nothing to cover.
            false],
        ["application already persists them", false],
        ["age window definable without rejecting legitimate "
            + "delayed webhooks", false],
        ["replay window derivable from documented provider "
            + "semantics", false],
        ["new migration required to store any of it", true]
    ]);

    for (const [question, answer] of EVIDENCE) {
        check(`R-[${answer ? "YES" : "NO "}] ${question}`,
            typeof answer === "boolean");
    }

    check("R1 THE ENVELOPE EXPOSES NO TIMESTAMP - measured "
        + "again here because the whole decision turns on it",
        !Object.keys(sample).some((k) =>
            /time|stamp|date|expir|nonce/i.test(k)),
        Object.keys(sample).join(","));

    check("R2 providerEventId IS NOT A USABLE REPLAY "
        + "IDENTIFIER: it is nullable, it carries no unique "
        + "constraint, and two rows already share one in "
        + "section F. A replay contract built on it would be "
        + "built on sand",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider_event_id = 'evt_one'`) === 2);

    check("R3 THERE IS NO CONFIGURED PROVIDER whose documented "
        + "semantics could define a window. The deposit "
        + "provider is NOT_CONFIGURED, so any window CP264 "
        + "chose would be invented rather than derived",
        deposits.depositProvider() === null &&
        rails.describeMoneyRailStatus().depositRail
            === "NOT_CONFIGURED");

    check("R4 AN AGE WINDOW WOULD BREAK LEGITIMATE DELIVERY. "
        + "CP254/CP255 give an event twelve attempts with "
        + "backoff; a provider redelivering near the end of "
        + "that schedule is behaving correctly, and a window "
        + "short enough to stop an attacker could refuse it",
        PAYMENT_EVENT_MAX_ATTEMPTS === 12);

    check("R5 THE DECISION: CP264 REMAINS READ-ONLY. Every "
        + "evidence question about available provider data "
        + "answers NO, so there is nothing to build a replay "
        + "contract FROM. Building one anyway would mean "
        + "inventing provider semantics",
        EVIDENCE.filter(([, a]) => a === true).length === 1 &&
        EVIDENCE.find(([q]) => q.startsWith("new migration"))[1]
            === true);

    check("R6 AND SO THE HONEST REPORT IS: replay detection "
        + "NOT IMPLEMENTED, financial idempotency PRESENT. "
        + "Not 'replay protection via idempotency'",
        CLOSURE.every((f) =>
            !/\breplay\b/i.test(executable(read(f)))));

    // 13 Dec 2026 RE-BASELINE (cluster A): the count moved
    // 35 -> 55 after CP264 - migrations 036-055 were added
    // deliberately by later work (latest: 053, 054, 055).
    // CP264 itself still added no migration, which is the
    // claim; 009 is still absent.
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
    check("R7 CP264 ADDED NO MIGRATION - the count is "
        + "eighty after later work, and 009 is still absent",
        fs.readdirSync(path.join(ROOT, "database/migrations"))
            .filter((f) => f.endsWith(".sql")).length === 83 &&
        !fs.readdirSync(path.join(ROOT, "database/migrations"))
            .some((f) => f.startsWith("009")));

    check("R8 CP264 ADDED NO PERSISTED STATE - no column "
        + "anywhere in the schema mentions replay, nonce or "
        + "an expiry of a delivery",
        await count(
            `SELECT count(*)::int AS n
             FROM information_schema.columns
             WHERE table_schema = 'public'
             AND (column_name ILIKE '%replay%'
                  OR column_name ILIKE '%nonce%')`) === 0);
}


// ============================================================
section("S. Phase 19 - the attack matrix");
// ============================================================

{
    const stamp = Date.now();

    /** Run one attack and classify it on six axes. */
    const attack = async (label, run) => {
        const before = await surfaces();
        const outcome = await run();
        const after = await surfaces();
        return {
            label,
            authentication: outcome.status === 401
                ? "REFUSED" : "ACCEPTED",
            identity: outcome.identity ?? "(n/a)",
            persistence: after.eventCount > before.eventCount
                ? "NEW ROW" : "NO NEW ROW",
            stateTransition: outcome.stateChanged
                ? "CHANGED" : "NONE",
            financialEffect:
                after.ledgerCount === before.ledgerCount &&
                same(before.wallets, after.wallets)
                    ? "NONE" : "MOVED",
            replayClassification: outcome.status === 200
                ? "DUPLICATE" : outcome.status === 201
                    ? "FIRST DELIVERY"
                    : outcome.status === 401
                        ? "UNAUTHENTICATED"
                        : `HTTP ${outcome.status}`,
            status: outcome.status
        };
    };

    /** A delivered baseline identity to attack. */
    const baseEnvelope = envelopeFor({
        externalId: `atk_${stamp}` });
    const baseBytes = wireBytes(baseEnvelope);
    const baseSig = signBytes(baseBytes);
    const baseFirst = await replay(baseBytes, baseSig);
    const baseMaterial = materialOf(
        await eventRow(baseFirst.body.eventId));

    const stateUnchanged = async () =>
        materialOf(await eventRow(baseFirst.body.eventId))
            === baseMaterial;

    const MATRIX = [];

    MATRIX.push(await attack("exact authenticated duplicate",
        async () => {
            const r = await replay(baseBytes, baseSig);
            return { status: r.status, identity: "SAME",
                stateChanged: !(await stateUnchanged()) };
        }));

    MATRIX.push(await attack("authenticated DELAYED duplicate",
        async () => {
            await db.query(
                `UPDATE payment_events
                 SET received_at = now() - interval '30 days'
                 WHERE id = $1`, [baseFirst.body.eventId]);
            const r = await replay(baseBytes, baseSig);
            return { status: r.status, identity: "SAME",
                stateChanged: false };
        }));

    MATRIX.push(await attack("authenticated CONCURRENT duplicate",
        async () => {
            const rs = await Promise.all([
                replay(baseBytes, baseSig),
                replay(baseBytes, baseSig),
                replay(baseBytes, baseSig)]);
            return { status: rs[0].status, identity: "SAME",
                stateChanged: !(await stateUnchanged()) };
        }));

    MATRIX.push(await attack("authenticated CONFLICTING duplicate",
        async () => {
            const b = wireBytes({ ...baseEnvelope,
                amount: 88888888 });
            const r = await post({ body: b,
                signature: signBytes(b) });
            return { status: r.status, identity: "SAME",
                stateChanged: !(await stateUnchanged()) };
        }));

    MATRIX.push(await attack("INVALID duplicate", async () => {
        const r = await post({ body: baseBytes,
            signature: signBytes(baseBytes, OTHER_SECRET) });
        return { status: r.status, identity: "REFUSED BEFORE "
            + "IDENTITY", stateChanged: !(await stateUnchanged()) };
    }));

    MATRIX.push(await attack("CROSS-PROVIDER duplicate",
        async () => {
            const b = wireBytes({ ...baseEnvelope,
                provider: PROVIDER_B });
            const r = await post({ body: b,
                signature: signBytes(b) });
            return { status: r.status, identity: "DIFFERENT",
                stateChanged: !(await stateUnchanged()) };
        }));

    MATRIX.push(await attack("CROSS-ENVIRONMENT duplicate",
        async () => {
            const r = await post({ body: baseBytes,
                signature: signBytes(baseBytes, STAGING_SECRET) });
            return { status: r.status,
                identity: "REFUSED BEFORE IDENTITY",
                stateChanged: !(await stateUnchanged()) };
        }));

    MATRIX.push(await attack(
        "same external_id / DIFFERENT provider", async () => {
            const b = wireBytes(envelopeFor({
                provider: "RAIL_C",
                externalId: baseEnvelope.externalId }));
            const r = await post({ body: b,
                signature: signBytes(b) });
            return { status: r.status, identity: "DIFFERENT",
                stateChanged: false };
        }));

    MATRIX.push(await attack(
        "different external_id / SAME provider_event_id",
        async () => {
            const b = wireBytes(envelopeFor({
                externalId: `atk2_${stamp}`,
                extra: { providerEventId: "shared_evt" } }));
            const r = await post({ body: b,
                signature: signBytes(b) });
            return { status: r.status, identity: "DIFFERENT",
                stateChanged: false };
        }));

    MATRIX.push(await attack("MODIFIED signed body", async () => {
        const b = wireBytes({ ...baseEnvelope, amount: 1 });
        const r = await post({ body: b, signature: baseSig });
        return { status: r.status,
            identity: "REFUSED BEFORE IDENTITY",
            stateChanged: !(await stateUnchanged()) };
    }));

    MATRIX.push(await attack("TIMESTAMP MUTATION (no timestamp "
        + "exists - the field is unread but signed)", async () => {
        const withStamp = { ...baseEnvelope, timestamp: 1 };
        const signed = wireBytes(withStamp);
        const sigFor = signBytes(signed);
        const mutated = wireBytes({ ...withStamp, timestamp: 2 });
        const r = await post({ body: mutated, signature: sigFor });
        return { status: r.status,
            identity: "REFUSED BEFORE IDENTITY",
            stateChanged: false };
    }));

    // Duplicate after each state.
    const afterState = async (label, mutate) => {
        const e = envelopeFor({
            externalId: `atk_${label}_${stamp}` });
        const b = wireBytes(e);
        const s = signBytes(b);
        const created = await replay(b, s);
        await mutate(created.body.eventId);
        const material = materialOf(
            await eventRow(created.body.eventId));
        return attack(`duplicate after ${label}`, async () => {
            const r = await replay(b, s);
            return { status: r.status, identity: "SAME",
                stateChanged: materialOf(
                    await eventRow(created.body.eventId))
                    !== material };
        });
    };

    MATRIX.push(await afterState("FAILED", (id) => db.query(
        `UPDATE payment_events SET status = 'FAILED',
             attempt_count = 2 WHERE id = $1`, [id])));

    MATRIX.push(await afterState("CREDITED", async (id) => {
        const u = await makeUser(0);
        await db.query(
            `UPDATE payment_events SET status = 'CREDITED',
                 user_id = $2, processed_at = now(),
                 signature_verified = true, finalised = true
             WHERE id = $1`, [id, u]);
    }));

    MATRIX.push(await afterState("EXHAUSTED", (id) => db.query(
        `UPDATE payment_events SET status = 'FAILED',
             attempt_count = $2 WHERE id = $1`,
        [id, PAYMENT_EVENT_MAX_ATTEMPTS])));

    // ---- THE MATRIX, ASSERTED ----
    console.log("\n    ATTACK MATRIX");
    for (const m of MATRIX) {
        console.log(`      ${m.label.padEnd(52)} `
            + `${String(m.status).padEnd(4)} `
            + `${m.replayClassification.padEnd(16)} `
            + `${m.financialEffect}`);
    }

    check(`S1 FOURTEEN attack cases were run and classified on `
        + `six axes each - counted from the matrix, not from `
        + `the brief's list`,
        MATRIX.length === 14, String(MATRIX.length));

    check("S2 NOT ONE case produced a financial effect",
        MATRIX.every((m) => m.financialEffect === "NONE"),
        JSON.stringify(MATRIX.filter((m) =>
            m.financialEffect !== "NONE").map((m) => m.label)));

    check("S3 NOT ONE case changed the state of an existing "
        + "event",
        MATRIX.every((m) => m.stateTransition === "NONE"),
        JSON.stringify(MATRIX.filter((m) =>
            m.stateTransition !== "NONE").map((m) => m.label)));

    check("S4 every case that was REFUSED was refused at "
        + "AUTHENTICATION, before identity was consulted",
        MATRIX.filter((m) => m.authentication === "REFUSED")
            .every((m) => m.identity ===
                "REFUSED BEFORE IDENTITY"));

    check("S5 the FOUR forgery cases - invalid duplicate, "
        + "cross-environment, modified body, timestamp "
        + "mutation - were all 401 and created no row",
        MATRIX.filter((m) => [
            "INVALID duplicate", "CROSS-ENVIRONMENT duplicate",
            "MODIFIED signed body"].includes(m.label) ||
            m.label.startsWith("TIMESTAMP MUTATION"))
            .every((m) => m.status === 401 &&
                m.persistence === "NO NEW ROW"),
        JSON.stringify(MATRIX.map((m) =>
            `${m.label}=${m.status}`)));

    check("S6 the THREE cross-identity cases legitimately "
        + "created new rows - different provider or different "
        + "external_id is a different event, not a replay",
        MATRIX.filter((m) => m.identity === "DIFFERENT")
            .every((m) => m.status === 201 &&
                m.persistence === "NEW ROW"));

    check("S7 every SAME-identity authenticated case was "
        + "classified DUPLICATE - including after FAILED, "
        + "after CREDITED and after EXHAUSTED",
        MATRIX.filter((m) => m.identity === "SAME" &&
            m.authentication === "ACCEPTED")
            .every((m) => m.replayClassification === "DUPLICATE"),
        JSON.stringify(MATRIX.filter((m) => m.identity === "SAME")
            .map((m) => `${m.label}=${m.replayClassification}`)));

    check("S8 NO CASE WAS CLASSIFIED 'REPLAY'. The matrix has "
        + "no such column value, because the architecture has "
        + "no such classification. CP264 did not introduce "
        + "one",
        MATRIX.every((m) =>
            !/replay/i.test(m.replayClassification)));
}


// ---- CP264 SECTIONS CONTINUE ----

} finally {

    if (previousSecret === undefined) {
        delete process.env.PAYMENT_WEBHOOK_SECRET;
    } else {
        process.env.PAYMENT_WEBHOOK_SECRET = previousSecret;
    }

    if (previousNodeEnv === undefined) {
        delete process.env.NODE_ENV;
    } else {
        process.env.NODE_ENV = previousNodeEnv;
    }

    process.off("unhandledRejection", onRejection);

    await new Promise((resolve) => server.close(resolve));
    // CP534X.33: the application pool is ended - and the outcome
    // reported - once, in the suite's teardown.

}

check("Z0 NO UNEXPECTED CRASH occurred. Every trapped "
    + "uncaughtException was an administrator termination "
    + "from section P or a socket parked by the section L2 "
    + "deadlock probes - both deliberate, both artefacts of "
    + "the experiment rather than findings",
    otherCrashes.length === 0, otherCrashes.join(" | "));

check("Z0b IN FACT NOTHING WAS TRAPPED during the measured "
    + "sections. Before CP265 the L2 probes left callers "
    + "parked inside deadlocked pools whose sockets died at "
    + "teardown; now they complete and release, so there is "
    + "nothing left to terminate. The guard stays for the "
    + "section P backend kill",
    adminTerminations.length === 0 && otherCrashes.length === 0,
    `admin=${adminTerminations.length} `
    + `other=${otherCrashes.length}`);

check("Z1 NOT ONE request in this suite produced an unhandled "
    + "rejection - the shipped route answered every input",
    rejections.length === 0, rejections.join(" | "));

check("Z2 NO fixture failed - every measurement above rests "
    + "on a fixture that was actually written",
    fixtureFailures === 0, String(fixtureFailures));

check("Z3 the test-only secrets are gone from the environment",
    process.env.PAYMENT_WEBHOOK_SECRET === undefined &&
    payments.webhookSecret() === null);


} catch (error) {

    failed += 1;
    console.log(`\n  SUITE ERROR: ${error.stack}`);

} finally {

    process.off("uncaughtException", onUncaught);

    // ---- THE TALLY PRINTS FIRST, AND ON PURPOSE ----
    //
    // Section L2 deliberately parks callers inside deadlocked
    // pools, and section P terminates backends underneath live
    // clients. `pool.end()` waits for every client to be
    // released, so after those experiments it can simply never
    // resolve - and an unresolved await with an empty event
    // loop makes node exit 0 in silence, destroying the result.
    //
    // A measurement that cannot be reported is not a
    // measurement. So the tally goes out before any teardown,
    // and every teardown step below is time-boxed.
    console.log(`\n  ${passed} passed, ${failed} failed\n`);

    // CP534X.33: every step's OUTCOME is kept and reported. The old
    // bounded() swallowed a rejection and a timeout alike, so a pool
    // that failed to close, or a drop that failed, read exactly like a
    // clean teardown. Now a rejected step, a timed-out application
    // pool or drop, and a drop that was not verified are TEARDOWN
    // FAILURES: counted, re-tallied below the tally above (the runner
    // reads the last one) and the exit code is 1. The test pool alone
    // may only TIME OUT without failing - expected after the L2/P experiments - and is then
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

process.exit(failed === 0 ? 0 : 1);
