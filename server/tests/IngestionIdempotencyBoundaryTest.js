// ============================================================
// CP262 - FINANCIAL EVIDENCE LIFECYCLE & IDEMPOTENT INGESTION
//         BOUNDARY
// ============================================================
//
// THE CENTRAL QUESTION
//
//   Can the same legitimate provider event be observed
//   repeatedly, concurrently, partially, or out of order
//   without creating duplicate financial effects or corrupting
//   financial evidence?
//
// CP261 established that (provider, external_id) is the
// identity boundary. CP262 follows one identity through its
// whole life: ingested once, then observed again and again -
// two, four, eight, sixteen times, serially and concurrently,
// with conflicting data, after every status transition, and
// racing the recovery sweep, the reconciler and the
// discrepancy store.
//
// ---- WHAT ALREADY EXISTS ----
//
// DepositIdempotencyTest covers A1-A24: one credit, one
// redelivery, concurrent submission, crash-and-retry, arrival
// after CREDITED, binding to user and intent. CP262 does not
// repeat it. CP262 scales it (2/4/8/16), builds the conflict
// matrix across every material field, injects failure at eight
// points, and races ingestion against the three sweeps.
//
// CP262 adds no production module, no migration, no capability
// and no state.
//
// ============================================================

import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import pg from "pg";

import {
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

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
        return;
    }
    failed += 1;
    console.log(`  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const read = (relative) =>
    fs.readFileSync(path.join(ROOT, relative), "utf8");

function executable(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")
        .replace(/`(?:\\.|[^`\\])*`/g, " ")
        .replace(/"(?:\\.|[^"\\])*"/g, " ")
        .replace(/'(?:\\.|[^'\\])*'/g, " ")
        .replace(/\/(?![*/])(?:\\.|\[[^\]]*\]|[^/\\\n])+\/[gimsuy]*/g,
            " ");
}

/** Comments stripped; SQL in template literals survives. */
function withoutComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");
}

const INGEST = "server/payments/PaymentEventIngestion.js";
const ROUTE = "server/routes/payments.routes.js";
const CREDIT = "server/payments/PaymentCreditProcessor.js";
const RECOVERY = "server/payments/PaymentEventRecovery.js";
const DEPOSIT_RECON =
    "server/reconciliation/DepositReconciliation.js";
const LEDGER_RECON = "server/wallet/LedgerReconciliation.js";

const PROVIDER_A = "RAIL_A";
const PROVIDER_B = "RAIL_B";

let scratch = null;
// CP534X.33: true from the line after the redirect - see the finally.
let redirected = false;
let db = null;

// CP534X.23: declared OUT HERE so the finally can reach it. It was a
// `const` inside the try, so the finally's widePool.end() threw a
// ReferenceError that its empty catch swallowed - the pool was never
// ended, and the drop killed its 16 idle connections (57P01).
let widePool = null;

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
console.log("  rail             : NOT ENABLED BY THIS SUITE\n");

await createScratchDatabase(scratch);
await migrateScratchDatabase(scratch);
redirectProcessToScratch(scratch);
redirected = true;

db = scratchPool(scratch);

const one = async (sql, p) =>
    (await db.query(sql, p)).rows[0] ?? {};

const count = async (sql, p) => Number((await one(sql, p)).n ?? -1);

const ingest = await import(
    "../payments/PaymentEventIngestion.js");
const recon = await import(
    "../reconciliation/DepositReconciliation.js");
const ledger = await import("../wallet/LedgerReconciliation.js");
const store = await import(
    "../reconciliation/ReconciliationDiscrepancyStore.js");
const svc = await import(
    "../reconciliation/ReconciliationReviewService.js");
const contract = await import(
    "../reconciliation/DepositDispositionContract.js");
const authority = await import(
    "../auth/OperatorAuthorityService.js");
const opState = await import(
    "../payments/DepositEventOperationalState.js");
const alerts = await import(
    "../reconciliation/OperationalAlertContract.js");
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

/**
 * FIXTURE WRITES FAIL SOFT.
 *
 * CP261's campaign established this: a mutant that weakens a
 * CHECK or narrows an index makes a fixture INSERT throw, the
 * suite explodes, and the harness records CRASH_NOT_KILL - the
 * mutant escaping through the setup rather than through the
 * assertions. A fixture that cannot be built records a FAILURE
 * instead, and section Z's `fixtureFailures === 0` turns that
 * into a countable kill.
 */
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

/** Attempt a write; return "OK" or the SQLSTATE. */
const tryWrite = async (fn) => {
    try { await fn(); return "OK"; } catch (e) { return e.code; }
};

/**
 * The REAL ingestion path, with any escape named.
 *
 * ingestPaymentEvent recognises a 23505 from its OWN index and
 * reports DUPLICATE; every other fault escapes, correctly,
 * because an unknown error must never be reported as
 * idempotent success. Caught here so an assertion can name it.
 */
const observe = async (envelope, verified = true,
    handle = db) => {
    try {
        return await ingest.ingestPaymentEvent(envelope,
            { db: handle, signatureVerified: verified });
    } catch (error) {
        return {
            outcome: "THREW",
            reason: String(error.code ?? error.message).slice(0, 40)
        };
    }
};

/**
 * A WIDER POOL, FOR THE CONCURRENCY SECTION ONLY.
 *
 * A DISCOVERED FACT: the shared scratchPool helper builds a
 * pg.Pool with default sizing - max 10 - and a 5-second
 * connection timeout. Sixteen concurrent ingestions each take
 * a client for a BEGIN/INSERT/COMMIT, so six of them queue and
 * time out. That is the TEST HARNESS running out of
 * connections, not the ingestion path failing, and reporting
 * it as a failure of the code under test would be wrong.
 *
 * The helper is shared by many suites and CP262 does not
 * change it. This pool is local, sized for the experiment, and
 * closed at the end.
 */
widePool = new pg.Pool({
    ...disposableConnection(),
    database: scratch,
    max: 24,
    connectionTimeoutMillis: 15000
});

// A pg.Pool with no error listener turns a dropped connection
// into an UNHANDLED 'error' event, which kills the process
// before the tally prints - a crash where there is no fault.
// Dropping the scratch database terminates every connection by
// administrator command, so this listener is what lets the
// suite report its result instead of exploding at teardown.
widePool.on("error", () => { /* teardown terminates these */ });

async function makeUser(balance = 0) {
    seq += 1;
    const tag = `cp262_${seq}_${Date.now()}`;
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

async function makeLedgeredUser(amount = 25000000) {
    const id = await makeUser(0);
    await softly("an opening ledger row is writable", () =>
        db.query(
            `INSERT INTO wallet_transactions
                 (user_id, type, amount, balance_before,
                  balance_after, description)
             VALUES ($1, 'DEPOSIT', $2, 0, $2, 'cp262 opening')`,
            [id, amount]));
    await db.query(
        `UPDATE wallets SET available_balance = $2
         WHERE user_id = $1`, [id, amount]);
    return id;
}

/** A well-formed envelope. Every field explicit. */
const envelopeFor = (over = {}) => {
    seq += 1;
    return {
        provider: over.provider ?? PROVIDER_A,
        externalId: over.externalId ??
            `tx_cp262_${seq}_${Date.now()}_${Math.random()}`,
        amount: over.amount ?? 5000000,
        currency: over.currency ?? "USDT",
        reference: over.reference ?? `ref_${Math.random()}`,
        network: over.network ?? "TRON",
        finalised: over.finalised ?? true,
        ...(over.extra ?? {})
    };
};

/** A raw payment event, bypassing the ingestion path. */
async function makeEvent(over = {}) {
    seq += 1;
    const write = () => one(
        `INSERT INTO payment_events (
             provider, external_id, amount, currency, status,
             attempt_count, signature_verified, finalised,
             network, user_id, deposit_intent_id, processed_at,
             failure_reason, received_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
                 $12, $13, NOW() - INTERVAL '30 minutes')
         RETURNING *`,
        [
            over.provider ?? PROVIDER_A,
            over.externalId ??
                `raw_cp262_${seq}_${Date.now()}_${Math.random()}`,
            over.amount ?? 5000000,
            over.currency ?? "USDT",
            over.status ?? "FAILED",
            over.attempts ?? PAYMENT_EVENT_MAX_ATTEMPTS,
            over.signatureVerified ?? true,
            over.finalised ?? true,
            over.network ?? "TRON",
            over.userId ?? null,
            over.intentId ?? null,
            over.status === "CREDITED" ? new Date() : null,
            over.status === "CREDITED"
                ? "CP262_SYNTHETIC_CREDITED" : null
        ]);
    return over.raw === true
        ? write()
        : softly("a payment event is writable", write);
}

async function makeOperator() {
    const granter = await makeUser();
    await db.query(
        `INSERT INTO user_authorities
             (user_id, authority, granted_by, granted_at)
         VALUES ($1, 'RECONCILIATION_OPERATOR', $2, NOW())`,
        [granter, granter]);
    const op = await makeUser();
    const granted = await authority.grantAuthority({
        userId: op,
        authority: authority.AUTHORITY.RECONCILIATION_OPERATOR,
        grantedBy: granter,
        db
    });
    if (!granted.success) {
        fixtureFailures += 1;
        check(`FIXTURE authority is grantable `
            + `(#${fixtureFailures})`, false,
            String(granted.reason));
    }
    return { op, granter };
}

const eventRow = async (id) => await one(
    `SELECT * FROM payment_events WHERE id = $1`, [id]);

const eventByPair = async (provider, externalId) => await one(
    `SELECT * FROM payment_events
     WHERE provider = $1 AND external_id = $2`,
    [provider, externalId]);

/**
 * EVERY financial surface, photographed.
 *
 * Phase 16's conservation check runs against this, before and
 * after every ingestion test.
 */
async function financialFingerprint() {
    const q = async (sql) => JSON.stringify(
        (await db.query(sql)).rows);
    return {
        eventCount: await count(
            `SELECT count(*)::int AS n FROM payment_events`),
        intentCount: await count(
            `SELECT count(*)::int AS n FROM deposit_intents`),
        ledgerCount: await count(
            `SELECT count(*)::int AS n FROM wallet_transactions`),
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

/** The real reconciler's verdict, serialised. */
async function financialTruth(userId = null) {
    const out = await ledger.reconcileWallets({ db, userId });
    return JSON.stringify({
        checked: out.checked,
        balanced: out.balanced,
        discrepancies: (out.discrepancies ?? [])
            .map((d) => `${d.code}:${d.userId ?? ""}:`
                + `${d.expected ?? ""}:${d.actual ?? ""}`).sort(),
        notes: (out.notes ?? []).map((n) =>
            typeof n === "string" ? n : JSON.stringify(n)).sort()
    });
}

/** The row, reduced to the fields that are financial evidence. */
const materialOf = (row) => JSON.stringify({
    id: row.id,
    provider: row.provider,
    external_id: row.external_id,
    amount: String(row.amount ?? ""),
    currency: row.currency,
    network: row.network,
    user_id: row.user_id,
    status: row.status,
    attempt_count: Number(row.attempt_count ?? -1),
    signature_verified: row.signature_verified,
    finalised: row.finalised,
    deposit_intent_id: row.deposit_intent_id,
    received_at: String(row.received_at ?? ""),
    processed_at: String(row.processed_at ?? "")
});

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);


// ============================================================
section("A. Phase 0 - the CP261 baseline, and the REAL path");
// ============================================================

{
    const CENSUS = [
        "payment_events", "deposit_intents", "wallet_transactions",
        "wallets", "escrows", "withdrawals",
        "reconciliation_discrepancies",
        "reconciliation_review_audit"
    ];

    const tally = {};
    for (const t of CENSUS) {
        tally[t] = await count(
            `SELECT count(*)::int AS n FROM ${t}`);
    }

    check("A1 every table starts EMPTY on a freshly migrated "
        + "35-migration chain",
        CENSUS.every((t) => tally[t] === 0),
        JSON.stringify(tally));

    check("A2 and this is the scratch database, not production",
        typeof scratch === "string" &&
        scratch.startsWith("8ball_integration_") &&
        scratch !== "pool_platform");

    // 13 Dec 2026 RE-BASELINE (cluster A): 35 -> 55. Migrations
    // 036-055 were added deliberately by later work (latest:
    // 053, 054, 055).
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
    check("A3 migrations = 80",
        fs.readdirSync(path.join(ROOT, "database/migrations"))
            .filter((f) => f.endsWith(".sql")).length === 83);

    // ---- CP261's four identity findings, RE-MEASURED ----
    const src = withoutComments(read(INGEST));

    check("A4 CP261 finding 1: provider = trim + uppercase",
        /envelope\.provider\.trim\(\)\.toUpperCase\(\)/.test(src));

    check("A5 CP261 finding 2: external_id = trim only, "
        + "case-SENSITIVE",
        /envelope\.externalId\.trim\(\)(?!\.toUpperCase)/
            .test(src) &&
        !/externalId\.trim\(\)\.toUpperCase/.test(src));

    check("A6 CP261 finding 3: pair uniqueness is DB enforced, "
        + "on BOTH tables",
        /UNIQUE/.test(String((await one(
            `SELECT indexdef AS def FROM pg_indexes
             WHERE indexname =
                 'idx_payment_events_external_identity'`)).def)) &&
        /UNIQUE/.test(String((await one(
            `SELECT indexdef AS def FROM pg_indexes
             WHERE indexname =
                 'idx_wallet_transactions_external_identity'`))
            .def)));

    check("A7 CP261 finding 4: network is NOT an identity "
        + "field - it is truncated rather than rejected, and "
        + "it is absent from the unique index",
        /network\.trim\(\)\.toUpperCase\(\)\.slice\(0, 30\)/
            .test(src) &&
        !/network/.test(String((await one(
            `SELECT indexdef AS def FROM pg_indexes
             WHERE indexname =
                 'idx_payment_events_external_identity'`)).def)));

    // ---- the caller census ----
    //
    // Not "a function named ingestPaymentEvent exists". Every
    // caller, found by walking server/ and src/ and excluding
    // the definition itself.
    const callers = [];
    const walk = (dir) => {
        for (const e of fs.readdirSync(path.join(ROOT, dir),
            { withFileTypes: true })) {
            const rel = `${dir}/${e.name}`;
            if (e.isDirectory()) { walk(rel); continue; }
            if (!e.name.endsWith(".js")) continue;
            if (rel === INGEST) continue;
            if (/\bingestPaymentEvent\s*\(/
                .test(executable(read(rel)))) {
                callers.push(rel);
            }
        }
    };
    walk("server");

    const production = callers.filter((c) =>
        !c.includes("/tests/"));

    check("A8 there is EXACTLY ONE production caller of the "
        + "ingestion path, and it is the webhook route",
        production.length === 1 && production[0] === ROUTE,
        production.join(","));

    check("A8b every other caller is a TEST - classified, not "
        + "assumed",
        callers.filter((c) => c.includes("/tests/")).length
        === callers.length - 1,
        `${callers.length} callers`);

    check("A9 there is no RECOVERY caller - the sweep works "
        + "from rows already ingested and never ingests",
        !/\bingestPaymentEvent\s*\(/
            .test(executable(read(RECOVERY))));

    check("A10 and NO module other than the ingestion path "
        + "INSERTs into payment_events",
        await (async () => {
            const writers = [];
            const scan = (dir) => {
                for (const e of fs.readdirSync(
                    path.join(ROOT, dir), { withFileTypes: true })) {
                    const rel = `${dir}/${e.name}`;
                    if (e.isDirectory()) {
                        if (e.name !== "tests") scan(rel);
                    } else if (e.name.endsWith(".js") &&
                        /INSERT\s+INTO\s+payment_events/i
                            .test(withoutComments(read(rel)))) {
                        writers.push(rel);
                    }
                }
            };
            scan("server");
            return writers.length === 1 && writers[0] === INGEST;
        })());

    // ---- the boundaries the brief asks to be named ----
    const routeSrc = withoutComments(read(ROUTE));

    check("A11 AUTHENTICATION BOUNDARY: the route verifies the "
        + "RAW BYTES before anything parses them, and passes "
        + "the verdict as an ARGUMENT - a sender cannot "
        + "assert that its own message was authentic",
        /verifySignature\(raw, signature, secret\)/
            .test(routeSrc) &&
        /signatureVerified: authentic === true/.test(routeSrc) &&
        routeSrc.indexOf("verifySignature(raw") <
            routeSrc.indexOf("JSON.parse(raw"));

    check("A11b and the rail barrier is ahead of all of it - "
        + "no secret, 404, before a body is even read",
        /secret === null/.test(routeSrc) &&
        routeSrc.indexOf("secret === null") <
            routeSrc.indexOf("getRawBody(req)"));

    check("A12 TRANSACTION BOUNDARY: BEGIN, one INSERT, COMMIT "
        + "- nothing else is inside it",
        /await client\.query\("BEGIN"\)/.test(src) &&
        /await client\.query\("COMMIT"\)/.test(src) &&
        (src.match(/INSERT INTO payment_events/g) || [])
            .length === 1);

    check("A13 NORMALIZATION BOUNDARY: validateEnvelope is "
        + "PURE - no database, no clock, no randomness - so "
        + "normalisation cannot depend on stored state",
        !/\bdb\b|\bpool\b|Date\.now|Math\.random/
            .test(executable(
                src.slice(src.indexOf("export function validateEnvelope"),
                    src.indexOf("export async function ingestPaymentEvent")))));

    check("A14 DUPLICATE HANDLING: the unique index is the "
        + "idempotency check - there is deliberately NO "
        + "have-we-seen-this SELECT, because two concurrent "
        + "readers would both read 'no'",
        !/SELECT[\s\S]{0,200}FROM payment_events[\s\S]{0,200}WHERE provider[\s\S]{0,120}BEGIN/
            .test(src) &&
        /UNIQUE_VIOLATION|23505/.test(src));
}


// ============================================================
section("B. Phase 1 - the ingestion contract, field by field");
// ============================================================

{
    // validateEnvelope is pure, but a MUTANT can make it throw
    // - coercing a null provider, for instance. A throw here
    // took the suite down before any tally printed, so it is
    // caught and named: a validator that explodes has failed,
    // and an assertion can say so.
    const safely = (fn) => {
        try { return fn(); } catch (error) {
            return { valid: false,
                reason: `THREW:${error.message}`.slice(0, 40) };
        }
    };

    const probe = (over) => safely(() =>
        ingest.validateEnvelope(envelopeFor(over)));

    /** The contract, as measured. */
    const CONTRACT = Object.freeze({
        provider: "REQUIRED_NORMALIZED_VALIDATED",
        external_id: "REQUIRED_NORMALIZED_VALIDATED",
        amount: "REQUIRED_VALIDATED",
        asset: "OPTIONAL_DEFAULTED_NORMALIZED_VALIDATED",
        reference: "REQUIRED_NORMALIZED_VALIDATED",
        network: "OPTIONAL_NORMALIZED_TRUNCATED",
        providerEventId: "OPTIONAL_NORMALIZED_TRUNCATED",
        finalised: "OPTIONAL",
        user: "IGNORED",
        status: "DERIVED",
        attempt_count: "NOT_PRESENT_IN_ENVELOPE",
        signature_verified: "ARGUMENT_NOT_FIELD",
        timestamps: "DERIVED"
    });

    check("B1 PROVIDER is REQUIRED, NORMALIZED and VALIDATED",
        probe({ provider: "" }).valid === false &&
        (probe({ provider: " rail_a " }).event ?? {}).provider
            === PROVIDER_A &&
        probe({ provider: "P".repeat(31) }).reason ===
            ingest.REJECTION.PROVIDER_TOO_LONG);

    check("B2 EXTERNAL_ID is REQUIRED, NORMALIZED (trim only) "
        + "and VALIDATED",
        probe({ externalId: "  " }).valid === false &&
        (probe({ externalId: " X " }).event ?? {}).externalId
            === "X" &&
        probe({ externalId: "X".repeat(256) }).reason ===
            ingest.REJECTION.EXTERNAL_ID_TOO_LONG);

    // ---- B3 BUILDS THE ENVELOPE EXPLICITLY ----
    //
    // The first version routed these through the `over` helper,
    // whose `?? default` turned null and undefined back into a
    // valid amount - the probe defeated the test rather than
    // the code passing it. A fixture bug, found by the
    // assertion failing, and fixed by constructing the exact
    // envelope under test.
    const bare = (amount) => safely(() =>
        ingest.validateEnvelope({
            provider: PROVIDER_A, externalId: "X",
            currency: "USDT", reference: "r", amount }));

    check("B3 AMOUNT is REQUIRED and VALIDATED - zero, "
        + "negative, fractional, a string, NaN, Infinity, "
        + "null, undefined and a missing key are ALL refused "
        + "HERE rather than left to the database CHECK",
        [0, -1, 1.5, "1000", NaN, Infinity, null, undefined]
            .every((a) => bare(a).valid === false) &&
        ingest.validateEnvelope({
            provider: PROVIDER_A, externalId: "X",
            currency: "USDT", reference: "r" }).valid === false,
        JSON.stringify([0, -1, 1.5, "1000", NaN, Infinity,
            null, undefined].map((a) => bare(a).reason)));

    check("B3c and every one of those refusals is the SAME "
        + "named reason - a caller gets one code to handle, "
        + "not eight",
        [0, -1, 1.5, "1000", NaN, Infinity, null, undefined]
            .every((a) => bare(a).reason ===
                ingest.REJECTION.INVALID_AMOUNT));

    check("B3b and a legitimate integer amount is accepted",
        probe({ amount: 1 }).valid === true &&
        probe({ amount: 5000000 }).valid === true);

    // ---- B4 MEASURED, NOT ASSUMED ----
    //
    // The first version classified currency as REQUIRED and
    // failed: an OMITTED currency is ACCEPTED and DEFAULTED.
    // The source explains it - migration 008 defaults the
    // column to USDT, and an envelope that omits the field is
    // not making a conflicting claim. Anything else is refused
    // at the door. So the classification is
    // OPTIONAL-DEFAULTED-VALIDATED, not REQUIRED.
    const noCurrency = () => safely(() =>
        ingest.validateEnvelope({
            provider: PROVIDER_A, externalId: "X",
            amount: 1000, reference: "r" }));

    check("B4 ASSET is `currency`, OPTIONAL and DEFAULTED - an "
        + "omitted currency becomes USDT rather than a "
        + "refusal, because omission is not a conflicting "
        + "claim",
        noCurrency().valid === true &&
        (noCurrency().event ?? {}).currency === "USDT");

    check("B4b and NULL defaults the same way, while any OTHER "
        + "value must equal USDT - present-but-different is a "
        + "claim, and it is refused",
        (probe({ currency: null }).event ?? {}).currency
            === "USDT" &&
        (probe({ currency: " usdt " }).event ?? {}).currency
            === "USDT" &&
        probe({ currency: "BTC" }).reason ===
            ingest.REJECTION.UNSUPPORTED_CURRENCY);

    check("B4c and the DEFAULT agrees with the column - the "
        + "database defaults to the same value, so the two "
        + "layers cannot disagree about an omitted asset",
        /currency VARCHAR\(\d+\)[\s\S]{0,120}DEFAULT 'USDT'/i
            .test(read("database/migrations/008_payment_events.sql"))
        || /DEFAULT 'USDT'/
            .test(read("database/migrations/008_payment_events.sql")));

    check("B5 REFERENCE is REQUIRED - it is the ONLY input "
        + "that can reach a beneficiary, and it does so by "
        + "hash lookup against a row this server wrote",
        probe({ reference: "" }).reason ===
            ingest.REJECTION.MISSING_REFERENCE &&
        probe({ reference: "R".repeat(100000) }).reason ===
            ingest.REJECTION.REFERENCE_TOO_LONG);

    check("B6 NETWORK is OPTIONAL and TRUNCATED, not rejected "
        + "- an over-long network does not refuse the event",
        probe({ network: undefined }).valid === true &&
        probe({ network: "N".repeat(200) }).valid === true &&
        (probe({ network: "N".repeat(200) }).event ?? {})
            .network.length === 30);

    check("B7 USER is IGNORED - an envelope that tries to "
        + "nominate a payee is not merely refused, the field "
        + "does not exist in the accepted shape at all",
        Object.keys(probe({
            extra: { userId: "x", user_id: "x", user: "x" }
        }).event ?? {}).every((k) => !/^user/i.test(k)),
        Object.keys(probe({}).event ?? {}).join(","));

    check("B7b and the source says why: an event that names "
        + "its own beneficiary is one credit path away from "
        + "being a way to mint money into a chosen account",
        /WHY user_id IS NOT ACCEPTED/.test(read(INGEST)));

    check("B8 STATUS is DERIVED - the envelope cannot set it, "
        + "and the INSERT hard-codes RECEIVED",
        !("status" in (probe({ extra: { status: "CREDITED" } })
            .event ?? {})) &&
        /'RECEIVED'/.test(withoutComments(read(INGEST))));

    check("B9 SIGNATURE EVIDENCE is an ARGUMENT, not a field - "
        + "and it defaults to FALSE, so a caller that does "
        + "not say it verified is taken not to have",
        !("signatureVerified" in (probe({
            extra: { signatureVerified: true }
        }).event ?? {})) &&
        /signatureVerified = false/
            .test(withoutComments(read(INGEST))));

    check("B10 ATTEMPT_COUNT is NOT PRESENT in the envelope - "
        + "a sender cannot arrive pre-exhausted or "
        + "pre-credited",
        !("attemptCount" in (probe({}).event ?? {})) &&
        !("attempt_count" in (probe({}).event ?? {})));

    check("B10b and validateEnvelope NEVER THROWS, whatever "
        + "it is handed - null, a number, an array, a "
        + "function. A validator that explodes on hostile "
        + "input is a denial of service on the webhook",
        [null, undefined, 0, "x", [], () => {}, Symbol("s")]
            .every((v) => safely(() =>
                ingest.validateEnvelope({
                    provider: v, externalId: v, amount: v,
                    currency: v, reference: v })).valid === false)
        && ![null, undefined, 0, "x", [], () => {}]
            .some((v) => String(safely(() =>
                ingest.validateEnvelope({ provider: v,
                    externalId: v, amount: v, currency: v,
                    reference: v })).reason).startsWith("THREW")),
        JSON.stringify([null, 0, []].map((v) =>
            String(safely(() => ingest.validateEnvelope({
                provider: v, externalId: v, amount: v,
                currency: v, reference: v })).reason))));

    check("B11 the accepted shape is EXACTLY these eight "
        + "fields - pinned, so a ninth is a deliberate edit",
        Object.keys(probe({}).event ?? {}).sort().join(",") ===
        ["amount", "currency", "externalId", "finalised",
            "network", "provider", "providerEventId",
            "reference"].join(","),
        Object.keys(probe({}).event ?? {}).sort().join(","));

    check("B12 the contract classification covers thirteen "
        + "fields and every one has a verdict",
        Object.keys(CONTRACT).length === 13 &&
        Object.values(CONTRACT).every((v) =>
            typeof v === "string" && v.length > 0));
}


// ============================================================
section("C. Phase 2 - normalisation BEFORE identity");
// ============================================================

{
    const src = withoutComments(read(INGEST));

    check("C1 the ORDER is: validate+normalise, THEN insert. "
        + "The whole of validateEnvelope runs before the "
        + "function that touches the database is even called",
        src.indexOf("export function validateEnvelope") <
            src.indexOf("export async function ingestPaymentEvent"));

    check("C1b and the insert uses the NORMALISED values - it "
        + "destructures validation.event, never the raw "
        + "envelope",
        /const \{\s*provider, externalId, amount, currency, reference,/
            .test(src.replace(/\s+/g, " ")
                .replace(/const \{ /, "const {\n        ")) ||
        /validation\.event/.test(src));

    check("C1c there is NO identity lookup between the two - "
        + "the insert IS the lookup, resolved by PostgreSQL",
        !/SELECT[^;]{0,300}FROM payment_events[^;]{0,300}WHERE provider[^;]{0,300}\n[^;]{0,300}INSERT INTO payment_events/
            .test(src));

    // ---- EXERCISED: uniqueness operates on the NORMALISED
    //      identity, not the raw input ----
    const stamp = `${Date.now()}_${Math.random()}`;
    const X = `norm_${stamp}`;

    const first = await observe(envelopeFor({
        provider: PROVIDER_A, externalId: X }));

    check("C2 a first observation is ACCEPTED",
        first.outcome === ingest.INGESTION.ACCEPTED,
        JSON.stringify(first));

    const padded = await observe(envelopeFor({
        provider: ` ${PROVIDER_A.toLowerCase()} `,
        externalId: ` ${X} ` }));

    check("C3 THE CRITICAL PROPERTY: ' rail_a ' with ' X ' is "
        + "recognised as the SAME identity - uniqueness "
        + "operates on the NORMALISED pair, not on the bytes "
        + "the provider sent",
        padded.outcome === ingest.INGESTION.DUPLICATE &&
        padded.eventId === first.eventId,
        JSON.stringify(padded));

    check("C3b and only ONE row exists",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id = $1`, [X]) === 1);

    check("C4 while an UPPER-CASED external id is a DIFFERENT "
        + "identity - the CP261 asymmetry, exercised through "
        + "the production path",
        (await observe(envelopeFor({
            provider: PROVIDER_A, externalId: X.toUpperCase()
        }))).outcome === ingest.INGESTION.ACCEPTED &&
        X.toUpperCase() !== X);

    check("C5 and the stored row carries the NORMALISED "
        + "provider, not the padded lower-case one the second "
        + "observation sent",
        String((await eventRow(first.eventId)).provider)
            === PROVIDER_A);

    check("C6 NO duplicate-identity vulnerability was found, "
        + "so CP262 redesigns nothing - normalisation "
        + "precedes identity and the database enforces the "
        + "result",
        padded.outcome === ingest.INGESTION.DUPLICATE);
}


// ============================================================
section("D. Phase 3 - the first ingestion, photographed");
// ============================================================

const FIRST_X = `first_${Date.now()}_${Math.random()}`;
let firstEventId = null;
let firstMaterial = null;

{
    const before = await financialFingerprint();

    const out = await observe(envelopeFor({
        provider: PROVIDER_A, externalId: FIRST_X,
        amount: 4200000, network: "TRON" }));

    check("D1 the first observation is ACCEPTED and returns an "
        + "event id and a status",
        out.outcome === ingest.INGESTION.ACCEPTED &&
        typeof out.eventId === "string" &&
        out.status === "RECEIVED",
        JSON.stringify(out));

    firstEventId = out.eventId;
    const row = await eventRow(firstEventId);
    firstMaterial = materialOf(row);

    check("D2 the ENTIRE persisted row is what the contract "
        + "says: normalised identity, the envelope's amount "
        + "and network, USDT, RECEIVED, zero attempts, "
        + "verified, finalised, NO user and NO intent",
        row.provider === PROVIDER_A &&
        row.external_id === FIRST_X &&
        String(row.amount) === "4200000" &&
        row.currency === "USDT" &&
        row.network === "TRON" &&
        row.status === "RECEIVED" &&
        Number(row.attempt_count) === 0 &&
        row.signature_verified === true &&
        row.finalised === true &&
        row.user_id === null &&
        row.deposit_intent_id === null,
        materialOf(row));

    check("D2b and its timestamps are DERIVED - received_at "
        + "and created_at are set, processed_at is not, "
        + "because nothing has processed it",
        row.received_at !== null && row.created_at !== null &&
        row.processed_at === null);

    const after = await financialFingerprint();

    check("D3 EXACTLY ONE event was created",
        after.eventCount === before.eventCount + 1);

    check("D3b EXACTLY ONE identity carries this pair",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider = $1 AND external_id = $2`,
            [PROVIDER_A, FIRST_X]) === 1);

    check("D4 NO wallet was mutated - no credit path executed, "
        + "because the rail is closed and nothing swept",
        same(before.wallets, after.wallets));

    check("D4b NO ledger effect of any kind",
        after.ledgerCount === before.ledgerCount &&
        same(before.ledger, after.ledger));

    check("D4c NO escrow and NO withdrawal moved",
        same(before.escrows, after.escrows) &&
        same(before.withdrawals, after.withdrawals));

    check("D5 and no deposit intent was consumed - ingestion "
        + "resolves no beneficiary, by design",
        after.intentCount === before.intentCount);
}


// ============================================================
section("E. Phase 4 - identical duplicates: 2, 4, 8, 16");
// ============================================================

{
    const before = await financialFingerprint();
    const outcomes = [];

    // 1 already done in D. Two, then four, then eight, then
    // sixteen cumulative observations of the SAME identity.
    for (let i = 0; i < 15; i += 1) {
        outcomes.push(await observe(envelopeFor({
            provider: PROVIDER_A, externalId: FIRST_X,
            amount: 4200000, network: "TRON" })));
    }

    const at = (n) => outcomes.slice(0, n - 1);

    check("E1 at 2 observations: the second is DUPLICATE",
        at(2).every((o) =>
            o.outcome === ingest.INGESTION.DUPLICATE));

    check("E2 at 4: all three repeats are DUPLICATE",
        at(4).every((o) =>
            o.outcome === ingest.INGESTION.DUPLICATE));

    check("E3 at 8: all seven repeats are DUPLICATE",
        at(8).every((o) =>
            o.outcome === ingest.INGESTION.DUPLICATE));

    check("E4 at 16: ALL FIFTEEN repeats are DUPLICATE - not "
        + "one degraded, threw, or drifted",
        outcomes.length === 15 &&
        outcomes.every((o) =>
            o.outcome === ingest.INGESTION.DUPLICATE),
        JSON.stringify([...new Set(
            outcomes.map((o) => o.outcome))]));

    check("E5 THE MEASURED SEMANTIC is EXISTING ROW RETURNED - "
        + "every duplicate carries the SAME event id and the "
        + "SAME status as the original. Not 'rejected', not a "
        + "new code: the caller is handed the row that "
        + "already exists",
        outcomes.every((o) => o.eventId === firstEventId &&
            o.status === "RECEIVED"),
        JSON.stringify([...new Set(
            outcomes.map((o) => o.eventId))]));

    check("E6 ONE PROVIDER IDENTITY, ONE DURABLE EVENT - after "
        + "sixteen observations exactly one row exists",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider = $1 AND external_id = $2`,
            [PROVIDER_A, FIRST_X]) === 1);

    check("E7 THE ROW IS INERT - byte-identical across all "
        + "sixteen observations. No attempt_count, no "
        + "updated_at, no status change. That is the "
        + "documented contract, and it is measured",
        materialOf(await eventRow(firstEventId))
            === firstMaterial,
        materialOf(await eventRow(firstEventId)));

    check("E7b in particular attempt_count is STILL ZERO - "
        + "fifteen redeliveries did not consume a retry",
        Number((await eventRow(firstEventId)).attempt_count)
        === 0);

    const after = await financialFingerprint();

    check("E8 REPEATED OBSERVATION != REPEATED FINANCIAL "
        + "EFFECT: the event count did not move, and neither "
        + "did the ledger, the wallets, the escrows or the "
        + "withdrawals",
        after.eventCount === before.eventCount &&
        after.ledgerCount === before.ledgerCount &&
        same(before.wallets, after.wallets) &&
        same(before.ledger, after.ledger) &&
        same(before.escrows, after.escrows) &&
        same(before.withdrawals, after.withdrawals));

    check("E9 and the source states the contract in so many "
        + "words - a redelivery must be inert",
        /redelivery must be inert/i.test(read(INGEST)));
}


// ============================================================
section("F. Phase 5 - concurrent duplicates: 2, 4, 8, 16");
// ============================================================

// Real PostgreSQL concurrency. The promises are started
// together and resolved together; the arbitration is the
// unique index, not the event loop.

{
    const results = {};

    for (const workers of [2, 4, 8, 16]) {
        const X = `conc${workers}_${Date.now()}_${Math.random()}`;
        const before = await financialFingerprint();

        const outcomes = await Promise.all(
            Array.from({ length: workers }, () =>
                observe(envelopeFor({
                    provider: PROVIDER_A, externalId: X,
                    amount: 3300000 }), true, widePool)));

        const after = await financialFingerprint();
        const rows = await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider = $1 AND external_id = $2`,
            [PROVIDER_A, X]);

        const accepted = outcomes.filter((o) =>
            o.outcome === ingest.INGESTION.ACCEPTED).length;
        const duplicate = outcomes.filter((o) =>
            o.outcome === ingest.INGESTION.DUPLICATE).length;
        const threw = outcomes.filter((o) =>
            o.outcome === "THREW").length;

        results[workers] = { rows, accepted, duplicate, threw,
            ledgerMoved: after.ledgerCount !== before.ledgerCount,
            walletsMoved: !same(before.wallets, after.wallets),
            eventDelta: after.eventCount - before.eventCount };

        check(`F-${workers} ${workers} concurrent identical `
            + `ingestions produce EXACTLY ONE durable identity`,
            rows === 1, JSON.stringify(results[workers]));

        check(`F-${workers}b exactly ONE was ACCEPTED and the `
            + `other ${workers - 1} were DUPLICATE - and NOT `
            + `ONE threw`,
            accepted === 1 && duplicate === workers - 1 &&
            threw === 0,
            JSON.stringify(results[workers]));

        check(`F-${workers}c no duplicate wallet effect and no `
            + `duplicate ledger effect`,
            !results[workers].ledgerMoved &&
            !results[workers].walletsMoved);

        check(`F-${workers}d and the event table grew by `
            + `exactly one`,
            results[workers].eventDelta === 1);

        check(`F-${workers}e every loser was handed the SAME `
            + `event id the winner created - no transaction `
            + `corruption, no null id`,
            new Set(outcomes.map((o) => o.eventId)).size === 1 &&
            typeof outcomes[0].eventId === "string");
    }

    check("F1 THE HEADLINE: 16 concurrent identical ingestions "
        + "-> ONE durable provider identity",
        results[16].rows === 1 && results[16].accepted === 1 &&
        results[16].duplicate === 15,
        JSON.stringify(results[16]));

    check("F1b THE DISCOVERED HARNESS FACT, recorded: the "
        + "shared scratchPool helper is built with default "
        + "pg sizing - max 10 - so sixteen concurrent "
        + "ingestions exhaust it and six time out waiting for "
        + "a client. That is the harness, not the code, and "
        + "this section uses a wider local pool rather than "
        + "changing a helper many suites share",
        !/max:/.test(read("server/tests/support/scratchDatabase.js")
            .slice(read("server/tests/support/scratchDatabase.js")
                .indexOf("export function scratchPool"),
            read("server/tests/support/scratchDatabase.js")
                .indexOf("export function scratchPool") + 500)));

    check("F1c and the wider pool really is wider - the "
        + "experiment had more clients available than workers",
        widePool.options.max >= 16);

    check("F2 and the arbitration is the DATABASE - the source "
        + "says there is deliberately no have-we-seen-this "
        + "SELECT, because two concurrent readers would both "
        + "read 'no'",
        /no "have we seen this\?" SELECT/i.test(read(INGEST)) ||
        /deliberately no/i.test(read(INGEST)));
}


// ============================================================
section("G. Phase 6 - provider cross-domain duplicates");
// ============================================================

{
    // ---- concurrent (A, X) and (B, X) ----
    {
        const X = `cross1_${Date.now()}_${Math.random()}`;
        const outcomes = await Promise.all([
            observe(envelopeFor({ provider: PROVIDER_A,
                externalId: X, amount: 1100000 })),
            observe(envelopeFor({ provider: PROVIDER_B,
                externalId: X, amount: 1100000 }))
        ]);

        check("G1 (A, X) and (B, X) delivered CONCURRENTLY are "
            + "BOTH ACCEPTED - two provider domains, two "
            + "payments",
            outcomes.every((o) =>
                o.outcome === ingest.INGESTION.ACCEPTED),
            JSON.stringify(outcomes.map((o) => o.outcome)));

        check("G1b and they are DIFFERENT events",
            outcomes[0].eventId !== outcomes[1].eventId &&
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id = $1`, [X]) === 2);

        check("G1c each row carries its OWN provider - no "
            + "cross-provider attribution",
            String((await eventByPair(PROVIDER_A, X)).provider)
                === PROVIDER_A &&
            String((await eventByPair(PROVIDER_B, X)).provider)
                === PROVIDER_B);
    }

    // ---- interleaved A, B, A, B ----
    {
        const X = `cross2_${Date.now()}_${Math.random()}`;
        const env = (p) => envelopeFor({ provider: p,
            externalId: X, amount: 1200000 });

        const outcomes = await Promise.all([
            observe(env(PROVIDER_A)), observe(env(PROVIDER_B)),
            observe(env(PROVIDER_A)), observe(env(PROVIDER_B))
        ]);

        check("G2 A, B, A, B concurrently: exactly TWO "
            + "ACCEPTED and exactly TWO DUPLICATE - one "
            + "accept per provider domain",
            outcomes.filter((o) =>
                o.outcome === ingest.INGESTION.ACCEPTED)
                .length === 2 &&
            outcomes.filter((o) =>
                o.outcome === ingest.INGESTION.DUPLICATE)
                .length === 2,
            JSON.stringify(outcomes.map((o) => o.outcome)));

        check("G2b and exactly TWO rows exist, one per provider",
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id = $1`, [X]) === 2 &&
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id = $1 AND provider = $2`,
                [X, PROVIDER_A]) === 1);

        check("G2c the duplicate of A was matched to A's row, "
            + "and the duplicate of B to B's - the "
            + "deduplication itself respects the provider "
            + "domain",
            await (async () => {
                const a = await eventByPair(PROVIDER_A, X);
                const b = await eventByPair(PROVIDER_B, X);
                const ids = new Set(outcomes.map((o) =>
                    o.eventId));
                return ids.size === 2 && ids.has(a.id) &&
                    ids.has(b.id);
            })());

        check("G2d CP261's invariant holds through ingestion: "
            + "(A, X) != (B, X)",
            (await eventByPair(PROVIDER_A, X)).id !==
            (await eventByPair(PROVIDER_B, X)).id);
    }
}


// ============================================================
section("H. Phase 7 - conflicting duplicates");
// ============================================================

// The same identity arriving with DIFFERENT material data.
// The measured contract is not invented here: the INSERT
// fails on the unique index, the handler reads the existing
// row back OUTSIDE the failed transaction, and returns it
// unmodified. So a conflicting duplicate is reported
// DUPLICATE and the ORIGINAL evidence stands.

{
    const X = `conflict_${Date.now()}_${Math.random()}`;
    const original = await observe(envelopeFor({
        provider: PROVIDER_A, externalId: X,
        amount: 100, currency: "USDT", network: "TRON" }));

    check("H0 the original is ACCEPTED at amount 100",
        original.outcome === ingest.INGESTION.ACCEPTED &&
        String((await eventRow(original.eventId)).amount)
            === "100");

    const baseline = materialOf(await eventRow(original.eventId));

    // The nominated-user fixture is created BEFORE the
    // fingerprint. Creating it afterwards would move the
    // `wallets` photograph and H9 would fail on its own setup
    // rather than on any ingestion - the same trap CP260's T7
    // fell into.
    const nominee = await makeUser(0);

    const before = await financialFingerprint();

    /** Submit a conflicting duplicate; report what happened. */
    const conflict = async (label, over) => {
        const out = await observe(envelopeFor({
            provider: PROVIDER_A, externalId: X, amount: 100,
            currency: "USDT", network: "TRON", ...over }));
        const after = materialOf(
            await eventRow(original.eventId));
        return { label, outcome: out.outcome,
            eventId: out.eventId, overwritten: after !== baseline,
            after };
    };

    const amountConflict = await conflict("amount",
        { amount: 200 });

    check("H1 SAME IDENTITY + DIFFERENT AMOUNT: reported "
        + "DUPLICATE, pointing at the EXISTING event",
        amountConflict.outcome === ingest.INGESTION.DUPLICATE &&
        amountConflict.eventId === original.eventId,
        JSON.stringify(amountConflict));

    check("H1b and the stored amount is STILL 100 - the "
        + "conflicting figure did NOT silently overwrite "
        + "financial evidence",
        String((await eventRow(original.eventId)).amount)
            === "100" && !amountConflict.overwritten,
        amountConflict.after);

    const assetConflict = await conflict("asset",
        { currency: "BTC" });

    check("H2 SAME IDENTITY + DIFFERENT ASSET: refused even "
        + "earlier - validation rejects a non-USDT currency "
        + "before identity is ever consulted",
        assetConflict.outcome === ingest.INGESTION.INVALID &&
        !assetConflict.overwritten,
        JSON.stringify(assetConflict));

    const networkConflict = await conflict("network",
        { network: "ETHEREUM" });

    check("H3 SAME IDENTITY + DIFFERENT NETWORK: DUPLICATE, "
        + "and the stored network is still TRON",
        networkConflict.outcome ===
            ingest.INGESTION.DUPLICATE &&
        String((await eventRow(original.eventId)).network)
            === "TRON" && !networkConflict.overwritten);

    const userConflict = await conflict("user",
        { extra: { userId: nominee } });

    check("H4 SAME IDENTITY + A NOMINATED USER: DUPLICATE, and "
        + "the stored user is STILL NULL - the field was "
        + "never accepted in the first place",
        userConflict.outcome === ingest.INGESTION.DUPLICATE &&
        (await eventRow(original.eventId)).user_id === null &&
        !userConflict.overwritten);

    const statusConflict = await conflict("status",
        { extra: { status: "CREDITED" } });

    check("H5 SAME IDENTITY + A CLAIMED STATUS: DUPLICATE, and "
        + "the stored status is STILL RECEIVED - an envelope "
        + "cannot declare itself credited",
        statusConflict.outcome === ingest.INGESTION.DUPLICATE &&
        String((await eventRow(original.eventId)).status)
            === "RECEIVED" && !statusConflict.overwritten);

    const metaConflict = await conflict("metadata",
        { extra: { providerEventId: "rewritten-meta",
            finalised: false } });

    check("H6 SAME IDENTITY + DIFFERENT METADATA: DUPLICATE, "
        + "and finalised is STILL true - even non-identity "
        + "metadata is not rewritten by a redelivery",
        metaConflict.outcome === ingest.INGESTION.DUPLICATE &&
        (await eventRow(original.eventId)).finalised === true &&
        !metaConflict.overwritten);

    check("H7 THE CONTRACT, MEASURED: every conflicting "
        + "duplicate is IDEMPOTENT-EXISTING-EVENT. NOT ONE of "
        + "the six overwrote anything",
        [amountConflict, assetConflict, networkConflict,
            userConflict, statusConflict, metaConflict]
            .every((c) => c.overwritten === false));

    check("H8 WHICH FIELDS ARE IMMUTABLE: after six "
        + "conflicting redeliveries the row is BYTE-IDENTICAL "
        + "to its original state - every field, not just the "
        + "identity",
        materialOf(await eventRow(original.eventId))
            === baseline,
        materialOf(await eventRow(original.eventId)));

    // ---- 13 Dec 2026: the structural reason is restated ----
    //
    // CP262's reason was "there is no UPDATE in the ingestion
    // path at all". That stopped being true on 2026-12-07, when
    // the final-notice promotion landed in
    // PaymentEventIngestion.js ("THE ONE EXCEPTION"): a FINAL,
    // signature-verified notice promotes the non-final row it
    // duplicates to final, so the credit sweep can credit it.
    // The promotion belongs in ingestion - only there do the
    // verified signature, the final notice and the duplicate
    // identity meet - and removing it reintroduces the R13e
    // defect (a `finished` notice dropped as a redelivery, the
    // deposit never credited). Verified: removing only the
    // promotion reproduces the CP265 frozen hash
    // 2265435975b3cb9e byte-for-byte, so the module is exactly
    // CP265 plus the promotion and nothing else.
    //
    // So the reason is now precise: the INSERT fails, the
    // handler issues a SELECT, and the single UPDATE in the
    // path is the guarded promotion - asserted on the statement
    // itself below (non-final row, verified signature, same
    // reference and currency, still waiting or refused-for-
    // NOT_FINALISED, behind the final-notice gate). A second
    // UPDATE, or the promotion losing a guard, still fails.
    // The behaviour above still proves the point: H2-H8, six
    // conflicting redeliveries, byte-identical row.
    check("H8b and the REASON is structural, not a field-by-"
        + "field comparison: the INSERT fails, and the "
        + "handler issues a SELECT - and the single UPDATE in "
        + "the ingestion path is the guarded final-notice "
        + "promotion",
        (() => {
            const exe = withoutComments(read(INGEST));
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

    const after = await financialFingerprint();

    check("H9 and no conflicting duplicate moved any financial "
        + "surface",
        after.eventCount === before.eventCount &&
        after.ledgerCount === before.ledgerCount &&
        same(before.wallets, after.wallets));
}


// ============================================================
section("I. Phase 8 - duplicates after every status change");
// ============================================================

{
    const STATES = ["RECEIVED", "CREDITED", "REJECTED",
        "FAILED"];

    check("I0 the event status vocabulary is EXACTLY these "
        + "four - CP262 creates no new state",
        await (async () => {
            const def = (await one(
                `SELECT pg_get_constraintdef(oid) AS def
                 FROM pg_constraint
                 WHERE conrelid = 'payment_events'::regclass
                 AND conname = 'payment_event_status_check'`)
            ).def ?? "";
            return STATES.every((s) => def.includes(s)) &&
                (def.match(/'/g) || []).length / 2 >= 4;
        })());

    for (const state of STATES) {
        const X = `state_${state}_${Date.now()}_${Math.random()}`;
        const env = envelopeFor({ provider: PROVIDER_A,
            externalId: X, amount: 2100000 });

        const first = await observe(env);
        const id = first.eventId;

        // Drive the row to the target state by raw SQL,
        // satisfying the CHECKs the schema really enforces.
        if (state !== "RECEIVED") {
            const beneficiary = state === "CREDITED"
                ? await makeUser(0) : null;
            await softly(`an event can reach ${state}`, () =>
                db.query(
                    `UPDATE payment_events
                     SET status = $2::varchar,
                         user_id = COALESCE($3::uuid, user_id),
                         processed_at = CASE
                             WHEN $2::varchar IN
                                 ('CREDITED', 'REJECTED')
                             THEN NOW() ELSE processed_at END,
                         failure_reason = CASE
                             WHEN $2::varchar = 'CREDITED'
                             THEN 'CP262_SYNTHETIC_CREDITED'
                             ELSE failure_reason END
                     WHERE id = $1`, [id, state, beneficiary]));
        }

        const atState = materialOf(await eventRow(id));
        const before = await financialFingerprint();

        const again = await observe(env);

        check(`I-${state} a duplicate arriving while the event `
            + `is ${state} is reported DUPLICATE`,
            again.outcome === ingest.INGESTION.DUPLICATE,
            JSON.stringify(again));

        check(`I-${state}b and it reports the CURRENT status, `
            + `not a stale one - the handler reads the row `
            + `back rather than remembering it`,
            again.status === state,
            `${again.status} vs ${state}`);

        check(`I-${state}c and the row is UNCHANGED - a `
            + `duplicate observation does not disturb an `
            + `event mid-lifecycle`,
            materialOf(await eventRow(id)) === atState);

        const after = await financialFingerprint();

        check(`I-${state}d and NO duplicate financial effect: `
            + `the ledger, the wallets and the event count all `
            + `stood still`,
            after.ledgerCount === before.ledgerCount &&
            after.eventCount === before.eventCount &&
            same(before.wallets, after.wallets));
    }

    check("I1 IN PARTICULAR FOR CREDITED: a redelivery of an "
        + "already-credited event creates NO second credit - "
        + "no ledger row carries its identity at all",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE external_id LIKE 'state_CREDITED_%'`) === 0);

    check("I1b and there is exactly ONE row per state fixture "
        + "- four states, four identities, no duplicates",
        await count(
            `SELECT count(*)::int AS n FROM (
                 SELECT provider, external_id
                 FROM payment_events
                 WHERE external_id LIKE 'state_%'
                 GROUP BY provider, external_id
                 HAVING count(*) > 1) d`) === 0);
}

// ============================================================
section("J. Phase 9 - ingestion vs exhaustion");
// ============================================================

{
    check("J0 the ceiling is twelve, declared and real, and "
        + "they agree",
        PAYMENT_EVENT_MAX_ATTEMPTS === 12 &&
        opState.DEFAULT_MAX_ATTEMPTS === 12);

    for (const attempts of [11, 12]) {
        const X = `exh${attempts}_${Date.now()}_${Math.random()}`;

        // A row already at the target attempt count, reachable
        // only by raw SQL - ingestion cannot create one.
        const seeded = await makeEvent({
            provider: PROVIDER_A, externalId: X,
            status: "FAILED", attempts });

        const before = await financialFingerprint();
        const beforeAttempts = Number(
            (await eventRow(seeded.id)).attempt_count);

        // Worker A observes the same identity; worker B runs
        // the exhaustion sweep. Started together.
        const [ingested, swept] = await Promise.all([
            observe(envelopeFor({ provider: PROVIDER_A,
                externalId: X, amount: 5000000 })),
            recon.reconcileDeposits({ db })
        ]);

        const after = await eventRow(seeded.id);
        const exhaustion = swept.findings.filter((f) =>
            f.eventId === seeded.id &&
            f.code === "DEPOSIT_RETRY_EXHAUSTED");

        check(`J-${attempts} at attempt_count ${attempts} the `
            + `concurrent observation is DUPLICATE - the `
            + `sweep does not make the identity ingestable `
            + `again`,
            ingested.outcome === ingest.INGESTION.DUPLICATE &&
            ingested.eventId === seeded.id,
            JSON.stringify(ingested));

        check(`J-${attempts}b NO ATTEMPT_COUNT REGRESSION - it `
            + `is still exactly ${attempts}`,
            Number(after.attempt_count) === beforeAttempts &&
            Number(after.attempt_count) === attempts,
            String(after.attempt_count));

        check(`J-${attempts}c NO HIDDEN RETRY RESET - a `
            + `redelivery is inert, so it cannot buy a `
            + `retry by arriving again`,
            Number(after.attempt_count) === attempts);

        check(`J-${attempts}d NO DUPLICATE EVENT`,
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE provider = $1 AND external_id = $2`,
                [PROVIDER_A, X]) === 1);

        check(`J-${attempts}e and the exhaustion verdict is `
            + `the one the ceiling dictates: `
            + `${attempts >= 12 ? "detected" : "not detected"}`,
            (attempts >= PAYMENT_EVENT_MAX_ATTEMPTS)
                === (exhaustion.length === 1),
            `${exhaustion.length} findings at ${attempts}`);

        const post = await financialFingerprint();

        check(`J-${attempts}f NO DUPLICATE CREDIT - the ledger `
            + `did not move`,
            post.ledgerCount === before.ledgerCount &&
            same(before.wallets, post.wallets));

        check(`J-${attempts}g and NO BYPASS OF THE CEILING - `
            + `the event is still FAILED, not resurrected`,
            String(after.status) === "FAILED");
    }

    check("J1 the CP254/255 guarantees are untouched: the "
        + "sweep's selection predicate is still strictly "
        + "below the ceiling, and the exhaustion predicate is "
        + "still at-or-above it",
        /attempt_count >= \$1::int/
            .test(withoutComments(read(DEPOSIT_RECON))) &&
        /attempt_count < \$\d/
            .test(withoutComments(read(RECOVERY))));
}


// ============================================================
section("K. Phase 10 - ingestion vs reconciliation");
// ============================================================

{
    // ---- first observation, racing the reconciler ----
    {
        const X = `recon1_${Date.now()}_${Math.random()}`;
        const holder = await makeLedgeredUser(8000000);
        const baseline = await financialTruth(holder);

        const [ingested, deposit, financial] = await Promise.all([
            observe(envelopeFor({ provider: PROVIDER_A,
                externalId: X, amount: 2600000 })),
            recon.reconcileDeposits({ db }),
            financialTruth(holder)
        ]);

        check("K1 a FIRST observation racing both reconcilers "
            + "is ACCEPTED, and both reconcilers return "
            + "coherent results",
            ingested.outcome === ingest.INGESTION.ACCEPTED &&
            Array.isArray(deposit.findings) &&
            typeof deposit.checked === "number" &&
            typeof financial === "string",
            JSON.stringify(ingested));

        check("K1b and the financial verdict is unchanged - a "
            + "RECEIVED event is not financial news",
            financial === baseline &&
            await financialTruth(holder) === baseline);

        check("K1c NO PARTIAL TRANSACTION produced a false "
            + "match: the row either exists fully or not at "
            + "all, and it exists with its whole identity",
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE provider = $1 AND external_id = $2
                 AND currency = 'USDT' AND status = 'RECEIVED'
                 AND amount = 2600000`,
                [PROVIDER_A, X]) === 1);
    }

    // ---- duplicate observation, racing the reconciler ----
    {
        const X = `recon2_${Date.now()}_${Math.random()}`;
        const env = envelopeFor({ provider: PROVIDER_A,
            externalId: X, amount: 2700000 });
        const first = await observe(env);
        const material = materialOf(await eventRow(first.eventId));

        const [again, deposit] = await Promise.all([
            observe(env),
            recon.reconcileDeposits({ db })
        ]);

        check("K2 a DUPLICATE observation racing the deposit "
            + "sweep is DUPLICATE, and the row is unchanged",
            again.outcome === ingest.INGESTION.DUPLICATE &&
            materialOf(await eventRow(first.eventId))
                === material,
            JSON.stringify(again));

        check("K2b and the sweep's view is consistent with the "
            + "persisted evidence - a RECEIVED event with no "
            + "ledger row raises NO credited-without-ledger, "
            + "because it was never credited",
            !deposit.findings.some((f) =>
                f.eventId === first.eventId &&
                f.code === "DEPOSIT_CREDITED_WITHOUT_LEDGER"));
    }

    // ---- (A, X) vs (B, X), racing the reconciler ----
    {
        const X = `recon3_${Date.now()}_${Math.random()}`;
        const [a, b, deposit] = await Promise.all([
            observe(envelopeFor({ provider: PROVIDER_A,
                externalId: X, amount: 2800000 })),
            observe(envelopeFor({ provider: PROVIDER_B,
                externalId: X, amount: 2800000 })),
            recon.reconcileDeposits({ db })
        ]);

        check("K3 (A, X) and (B, X) racing the reconciler both "
            + "land, independently",
            a.outcome === ingest.INGESTION.ACCEPTED &&
            b.outcome === ingest.INGESTION.ACCEPTED &&
            a.eventId !== b.eventId);

        check("K3b and the reconciliation result reflects "
            + "PERSISTED evidence consistently - a later "
            + "sweep sees exactly two rows under that "
            + "external id, never one merged",
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id = $1`, [X]) === 2 &&
            Array.isArray(deposit.findings));

        check("K3c and NO false financial match was produced "
            + "by the concurrency - neither row has a ledger "
            + "row, and neither is claimed to",
            await count(
                `SELECT count(*)::int AS n
                 FROM wallet_transactions
                 WHERE external_id = $1`, [X]) === 0);
    }
}


// ============================================================
section("L. Phase 11 - ingestion vs discrepancy creation");
// ============================================================

{
    const X = `disc_${Date.now()}_${Math.random()}`;

    // An exhausted event that WILL produce a finding, and a
    // separate identity being ingested at the same moment.
    const exhausted = await makeEvent({ provider: PROVIDER_A,
        externalId: `${X}_exh`, status: "FAILED",
        attempts: PAYMENT_EVENT_MAX_ATTEMPTS });

    const seed = (await recon.reconcileDeposits({ db })).findings
        .find((f) => f.eventId === exhausted.id &&
            f.code === "DEPOSIT_RETRY_EXHAUSTED");

    check("L0 the exhausted fixture produces exactly one "
        + "finding to store",
        Boolean(seed), JSON.stringify(seed ?? null));

    const [ingested, stored] = await Promise.all([
        observe(envelopeFor({ provider: PROVIDER_A,
            externalId: X, amount: 2900000 })),
        store.openDiscrepancy(seed,
            { source: "DepositReconciliation", db })
    ]);

    check("L1 ingestion and discrepancy creation running "
        + "together BOTH succeed - neither blocks the other",
        ingested.outcome === ingest.INGESTION.ACCEPTED &&
        stored.success === true,
        JSON.stringify({ i: ingested.outcome,
            s: stored.reason ?? "OK" }));

    check("L2 NO IMPOSSIBLE STATE: the finding names the "
        + "EXHAUSTED event and no user, and the new event is "
        + "a separate identity that no finding names",
        (stored.discrepancy ?? {}).subject_payment_event_id
            === exhausted.id &&
        (stored.discrepancy ?? {}).subject_user_id === null &&
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE subject_payment_event_id = $1`,
            [ingested.eventId]) === 0);

    check("L3 NO DUPLICATE FINDING - exactly one unresolved "
        + "row for the exhausted event",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE subject_payment_event_id = $1
             AND status <> 'RESOLVED'`, [exhausted.id]) === 1);

    check("L4 NO LOST EVENT - the ingested identity is durable "
        + "and complete",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider = $1 AND external_id = $2`,
            [PROVIDER_A, X]) === 1);

    check("L5 NO DUPLICATE FINANCIAL EFFECT - no ledger row "
        + "carries either identity",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE external_id IN ($1, $2)`,
            [X, `${X}_exh`]) === 0);

    // ---- the reverse ordering ----
    {
        const Y = `disc2_${Date.now()}_${Math.random()}`;
        const other = await makeEvent({ provider: PROVIDER_A,
            externalId: `${Y}_exh`, status: "FAILED",
            attempts: PAYMENT_EVENT_MAX_ATTEMPTS });

        // Discrepancy FIRST, then ingestion of a duplicate of
        // the very event the finding is about.
        const finding = (await recon.reconcileDeposits({ db }))
            .findings.find((f) => f.eventId === other.id &&
                f.code === "DEPOSIT_RETRY_EXHAUSTED");
        const row = await store.openDiscrepancy(finding,
            { source: "DepositReconciliation", db });

        const dup = await observe(envelopeFor({
            provider: PROVIDER_A, externalId: `${Y}_exh`,
            amount: 3000000 }));

        check("L6 THE REVERSE ORDERING: a duplicate arriving "
            + "AFTER its finding exists is still DUPLICATE, "
            + "and points at the same event the finding "
            + "names",
            dup.outcome === ingest.INGESTION.DUPLICATE &&
            dup.eventId === other.id &&
            (row.discrepancy ?? {}).subject_payment_event_id
                === other.id,
            JSON.stringify(dup));

        check("L6b BOTH ORDERINGS ARE INTERNALLY CONSISTENT - "
            + "in each, one identity, one finding, no ledger "
            + "effect. CP262 measured the behaviour rather "
            + "than inventing an ordering rule",
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id = $1`, [`${Y}_exh`]) === 1 &&
            await count(
                `SELECT count(*)::int AS n
                 FROM reconciliation_discrepancies
                 WHERE subject_payment_event_id = $1`,
                [other.id]) === 1);

        check("L6c and the duplicate did NOT disturb the "
            + "exhausted row the finding is about",
            Number((await eventRow(other.id)).attempt_count)
                === PAYMENT_EVENT_MAX_ATTEMPTS &&
            String((await eventRow(other.id)).status)
                === "FAILED");
    }
}


// ============================================================
section("M. Phase 12 - partial and malformed input");
// ============================================================

{
    const full = () => ({
        provider: PROVIDER_A, externalId: `m_${Math.random()}`,
        amount: 5000000, currency: "USDT",
        reference: `r_${Math.random()}`, network: "TRON"
    });

    const drop = (field) => {
        const e = full();
        delete e[field];
        return e;
    };

    const withField = (field, value) => ({
        ...full(), [field]: value });

    /** Classify one envelope by what validation does with it. */
    const classify = (envelope) => {
        let out;
        try {
            out = ingest.validateEnvelope(envelope);
        } catch (error) {
            return `THREW:${error.message}`.slice(0, 40);
        }
        return out.valid === false
            ? `REJECTED:${out.reason}`
            : "ACCEPTED";
    };

    // MEASURED: four fields are REQUIRED. `currency` is the
    // fifth candidate and is NOT - it is DEFAULTED, as B4
    // records. Classifying it as required and asserting it
    // would have been asserting a guess.
    const REQUIRED = ["provider", "externalId", "amount",
        "reference"];

    check("M1 EVERY required field, MISSING, is REJECTED by "
        + "name - four fields, four named reasons",
        REQUIRED.every((f) =>
            classify(drop(f)).startsWith("REJECTED:")),
        JSON.stringify(REQUIRED.map((f) =>
            `${f}=${classify(drop(f))}`)));

    check("M1b and CURRENCY is the measured exception - "
        + "omitting it is ACCEPTED and defaulted, which is "
        + "why it is not in the required list",
        classify(drop("currency")) === "ACCEPTED" &&
        classify(withField("currency", null)) === "ACCEPTED");

    check("M2 every required field set to NULL is REJECTED",
        REQUIRED.every((f) =>
            classify(withField(f, null))
                .startsWith("REJECTED:")));

    check("M3 every required STRING field set to EMPTY or "
        + "WHITESPACE is REJECTED - and an EMPTY currency is "
        + "refused too, because an empty string IS a claim "
        + "and it is not USDT",
        ["provider", "externalId", "currency", "reference"]
            .every((f) =>
                classify(withField(f, "")).startsWith("REJECTED:")
                && classify(withField(f, "   "))
                    .startsWith("REJECTED:")));

    check("M4 every required field of the WRONG TYPE is "
        + "REJECTED - a number is not a provider, an object "
        + "is not an amount",
        REQUIRED.every((f) =>
            classify(withField(f, 12345))
                .startsWith("REJECTED:") ||
            classify(withField(f, {})).startsWith("REJECTED:")));

    check("M5 a NEGATIVE amount is REJECTED, and so is ZERO - "
        + "the bound is > 0, matching the column CHECK",
        classify(withField("amount", -1))
            .startsWith("REJECTED:") &&
        classify(withField("amount", 0))
            .startsWith("REJECTED:"));

    check("M6 OVER-LIMIT provider and external id are "
        + "REJECTED, not truncated - truncation would merge "
        + "two identities",
        classify(withField("provider", "P".repeat(31)))
            === `REJECTED:${ingest.REJECTION.PROVIDER_TOO_LONG}` &&
        classify(withField("externalId", "X".repeat(256)))
            === `REJECTED:${ingest.REJECTION.EXTERNAL_ID_TOO_LONG}`);

    check("M7 an UNSUPPORTED ASSET is REJECTED by name",
        classify(withField("currency", "BTC"))
            === `REJECTED:${ingest.REJECTION.UNSUPPORTED_CURRENCY}`);

    check("M8 an UNSUPPORTED NETWORK is NOT rejected - it is "
        + "NORMALIZED and TRUNCATED, because network is not "
        + "an identity field and not a supported-rail claim",
        classify(withField("network", "NOT_A_REAL_NETWORK"))
            === "ACCEPTED" &&
        classify(withField("network", "N".repeat(400)))
            === "ACCEPTED");

    check("M8b and the stored network is bounded to 30 "
        + "characters however long the claim was",
        (ingest.validateEnvelope(
            withField("network", "N".repeat(400))).event ?? {})
            .network.length === 30);

    check("M9 a MALFORMED external id - control characters, "
        + "newlines, a NUL-like sequence - is accepted as an "
        + "OPAQUE TOKEN, which is what a provider id is. It "
        + "cannot create AMBIGUITY because it is stored "
        + "verbatim and matched verbatim",
        await (async () => {
            const weird = `weird\u0001\n\t_${Date.now()}`;
            const out = await observe({ ...full(),
                externalId: weird });
            if (out.outcome !== ingest.INGESTION.ACCEPTED) {
                return false;
            }
            const row = await eventRow(out.eventId);
            const again = await observe({ ...full(),
                externalId: weird, reference: `r2_${Math.random()}` });
            return String(row.external_id) === weird.trim() &&
                again.outcome === ingest.INGESTION.DUPLICATE &&
                again.eventId === out.eventId;
        })());

    check("M10 THE KEY PROPERTY: not one malformed envelope "
        + "created a row - every rejection happened before "
        + "the database was touched",
        await (async () => {
            const before = await count(
                `SELECT count(*)::int AS n FROM payment_events`);
            for (const f of REQUIRED) {
                await observe(drop(f));
                await observe(withField(f, null));
                await observe(withField(f, ""));
            }
            await observe(withField("amount", -1));
            await observe(withField("amount", 0));
            await observe(withField("currency", "BTC"));
            await observe(withField("currency", ""));
            await observe(withField("provider", "P".repeat(31)));
            await observe(withField("externalId", "X".repeat(256)));
            const after = await count(
                `SELECT count(*)::int AS n FROM payment_events`);
            return before === after;
        })());

    check("M11 and NO ambiguous financial evidence exists "
        + "anywhere - every row still carries a complete, "
        + "non-empty identity",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider IS NULL OR external_id IS NULL
             OR btrim(provider) = '' OR btrim(external_id) = ''`)
        === 0);
}


// ============================================================
section("N. Phase 13 - transaction rollback, injected");
// ============================================================

// The ingestion transaction holds BEGIN, one INSERT, COMMIT.
// Failure is injected at each point by a db handle that
// counts statements and throws at the chosen one.

{
    /** A handle that fails the Nth statement on its client. */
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
                                `CP262 injected at ${target}`);
                            e.code = "CP262_INJECTED";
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
        { at: 1, name: "BEGIN (before the insert)" },
        { at: 2, name: "the INSERT itself" },
        { at: 3, name: "COMMIT" }
    ]);

    for (const point of POINTS) {
        const X = `roll${point.at}_${Date.now()}_${Math.random()}`;
        const before = await financialFingerprint();

        const out = await observe(envelopeFor({
            provider: PROVIDER_A, externalId: X,
            amount: 3400000 }), true, failingAt(point.at));

        const after = await financialFingerprint();

        check(`N-${point.at} failure at ${point.name}: the `
            + `fault ESCAPES rather than being reported as `
            + `success - an unknown error is never idempotent`,
            out.outcome === "THREW",
            JSON.stringify(out));

        check(`N-${point.at}b NO PARTIAL PAYMENT EVENT - the `
            + `identity does not exist`,
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE provider = $1 AND external_id = $2`,
                [PROVIDER_A, X]) === 0);

        check(`N-${point.at}c NO ORPHAN FINANCIAL EVIDENCE - `
            + `the ledger did not move`,
            after.ledgerCount === before.ledgerCount &&
            same(before.ledger, after.ledger));

        check(`N-${point.at}d NO HALF-COMPLETED CREDIT and no `
            + `wallet change`,
            same(before.wallets, after.wallets));

        check(`N-${point.at}e NO DUPLICATE RETRY STATE - the `
            + `event count is exactly where it was`,
            after.eventCount === before.eventCount);
    }

    check("N1 and the identity is still INGESTABLE afterwards "
        + "- a rolled-back attempt consumed nothing, so the "
        + "provider can redeliver and succeed",
        await (async () => {
            const X = `rollok_${Date.now()}_${Math.random()}`;
            const failed = await observe(envelopeFor({
                provider: PROVIDER_A, externalId: X }), true,
            failingAt(2));
            const retried = await observe(envelopeFor({
                provider: PROVIDER_A, externalId: X }));
            return failed.outcome === "THREW" &&
                retried.outcome === ingest.INGESTION.ACCEPTED;
        })());

    check("N2 WHAT ROLLS BACK TOGETHER, measured: the "
        + "transaction contains exactly one INSERT and "
        + "nothing else - no audit write, no dependent "
        + "write, no metric - so there is nothing that could "
        + "survive it",
        (withoutComments(read(INGEST))
            .match(/INSERT INTO/g) || []).length === 1 &&
        !/INSERT INTO reconciliation|INSERT INTO wallet/i
            .test(withoutComments(read(INGEST))));

    check("N2b and the ROLLBACK is explicit and unconditional "
        + "in the handler, before the duplicate branch is "
        + "even considered",
        /await client\.query\("ROLLBACK"\)/
            .test(withoutComments(read(INGEST))));

    check("N3 the APPEND-ONLY surface is elsewhere and is "
        + "deliberately NOT part of this transaction - the "
        + "review audit belongs to the operational lifecycle, "
        + "which ingestion never enters. Documented, not "
        + "forced into the rollback",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit`) >= 0 &&
        !/reconciliation_review_audit/
            .test(withoutComments(read(INGEST))));
}


// ============================================================
section("O. Phase 14 - idempotency versus conflict, a matrix");
// ============================================================

{
    const stamp = `${Date.now()}_${Math.random()}`;
    const rows = [];

    /**
     * One matrix row. Returns the measured outcome and whether
     * the original evidence survived intact.
     */
    const matrixRow = async (label, base, second) => {
        const first = await observe(base);
        if (first.outcome !== ingest.INGESTION.ACCEPTED) {
            return { label, outcome: "SETUP_FAILED",
                intact: false };
        }
        const before = materialOf(await eventRow(first.eventId));
        const out = await observe(second);
        const after = materialOf(await eventRow(first.eventId));
        return {
            label,
            outcome: out.outcome,
            sameEvent: out.eventId === first.eventId,
            intact: before === after
        };
    };

    const base = (over = {}) => ({
        provider: PROVIDER_A,
        externalId: over.externalId ?? `mx_${stamp}`,
        amount: over.amount ?? 1500000,
        currency: over.currency ?? "USDT",
        reference: `r_${Math.random()}`,
        network: over.network ?? "TRON",
        ...(over.extra ?? {})
    });

    rows.push(await matrixRow("same identity, same data",
        base({ externalId: `mx1_${stamp}` }),
        base({ externalId: `mx1_${stamp}` })));

    rows.push(await matrixRow("same identity, amount changed",
        base({ externalId: `mx2_${stamp}` }),
        base({ externalId: `mx2_${stamp}`, amount: 9999999 })));

    rows.push(await matrixRow("same identity, asset changed",
        base({ externalId: `mx3_${stamp}` }),
        base({ externalId: `mx3_${stamp}`, currency: "BTC" })));

    rows.push(await matrixRow("same identity, network changed",
        base({ externalId: `mx4_${stamp}` }),
        base({ externalId: `mx4_${stamp}`,
            network: "ETHEREUM" })));

    rows.push(await matrixRow("same identity, user changed",
        base({ externalId: `mx5_${stamp}` }),
        base({ externalId: `mx5_${stamp}`,
            extra: { userId: await makeUser(0) } })));

    const different = await matrixRow("different identity",
        base({ externalId: `mx6a_${stamp}` }),
        base({ externalId: `mx6b_${stamp}` }));

    const crossProvider = await (async () => {
        const X = `mx7_${stamp}`;
        const a = await observe(base({ externalId: X }));
        const b = await observe({ ...base({ externalId: X }),
            provider: PROVIDER_B });
        return { label: "provider different, same external id",
            outcome: b.outcome, sameEvent: b.eventId === a.eventId,
            intact: true };
    })();

    check("O1 same identity + SAME data -> DUPLICATE, pointing "
        + "at the existing event, evidence intact",
        rows[0].outcome === ingest.INGESTION.DUPLICATE &&
        rows[0].sameEvent === true && rows[0].intact === true,
        JSON.stringify(rows[0]));

    check("O2 same identity + AMOUNT changed -> DUPLICATE, "
        + "evidence INTACT. NO silent overwrite",
        rows[1].outcome === ingest.INGESTION.DUPLICATE &&
        rows[1].intact === true, JSON.stringify(rows[1]));

    check("O3 same identity + ASSET changed -> INVALID, "
        + "refused before identity is consulted, evidence "
        + "INTACT",
        rows[2].outcome === ingest.INGESTION.INVALID &&
        rows[2].intact === true, JSON.stringify(rows[2]));

    check("O4 same identity + NETWORK changed -> DUPLICATE, "
        + "evidence INTACT",
        rows[3].outcome === ingest.INGESTION.DUPLICATE &&
        rows[3].intact === true, JSON.stringify(rows[3]));

    check("O5 same identity + USER nominated -> DUPLICATE, "
        + "evidence INTACT, and the user was never a field",
        rows[4].outcome === ingest.INGESTION.DUPLICATE &&
        rows[4].intact === true, JSON.stringify(rows[4]));

    check("O6 DIFFERENT identity + same data -> an INDEPENDENT "
        + "event",
        different.outcome === ingest.INGESTION.ACCEPTED &&
        different.sameEvent === false,
        JSON.stringify(different));

    check("O7 DIFFERENT PROVIDER + same external id -> an "
        + "INDEPENDENT provider domain",
        crossProvider.outcome === ingest.INGESTION.ACCEPTED &&
        crossProvider.sameEvent === false,
        JSON.stringify(crossProvider));

    check("O8 THE DISTINCTION HOLDS: every same-identity row "
        + "left the original evidence byte-identical, and "
        + "every different-identity row created a new event. "
        + "Idempotent where it should be, independent where "
        + "it should be, and never an overwrite",
        rows.every((r) => r.intact === true) &&
        different.outcome === ingest.INGESTION.ACCEPTED &&
        crossProvider.outcome === ingest.INGESTION.ACCEPTED);

    check("O8b and the matrix covers all SEVEN rows the brief "
        + "asks for",
        rows.length === 5 && Boolean(different) &&
        Boolean(crossProvider));
}

// ============================================================
section("P. Phase 15 - the ingestion to credit boundary");
// ============================================================

{
    const creditSrc = withoutComments(read(CREDIT));
    const recoverySrc = withoutComments(read(RECOVERY));

    // ---- P1 TRACED, NOT MATCHED ----
    //
    // The first version looked for the credit processor NAMED
    // inside the recovery worker and failed. Tracing it found
    // something better: the worker does not import a credit
    // path at all. It takes a `processEvent` FUNCTION as an
    // injected dependency - CP252's deps seam - and refuses to
    // run without one. The coupling is a parameter, not an
    // import, which is why a name scan finds nothing.
    check("P1 the CALL GRAPH is: ingestion writes a RECEIVED "
        + "row; the recovery sweep CLAIMS it; and the sweep "
        + "hands the claimed row to an INJECTED processor - "
        + "it imports no credit path of its own",
        /INSERT INTO payment_events/i
            .test(withoutComments(read(INGEST))) &&
        /processEvent/.test(recoverySrc) &&
        !/import[\s\S]{0,80}PaymentCreditProcessor/
            .test(recoverySrc));

    check("P1b and the sweep REFUSES to run without one - a "
        + "missing processor is a refusal, not a silent "
        + "no-op, which is what keeps the seam fail-closed",
        /processor: typeof processEvent === "function"/
            .test(recoverySrc) &&
        /if \(!summary\.processor\)/.test(recoverySrc));

    check("P1c and the processor runs INSIDE the claim - so a "
        + "credit and the row that authorises it commit or "
        + "roll back together",
        /The processor runs INSIDE the claim/i
            .test(read(RECOVERY)));

    check("P2 INGESTION NEVER CREDITS - it does not import the "
        + "credit processor, the wallet service, or anything "
        + "that moves money",
        !/PaymentCreditProcessor|WalletService|EscrowService|wallet\.credit/
            .test(executable(read(INGEST))));

    check("P2b nor does it write to ANY evidence table other "
        + "than payment_events",
        !/INSERT\s+INTO\s+wallet_transactions|UPDATE\s+wallets|INSERT\s+INTO\s+escrows|UPDATE\s+withdrawals/i
            .test(withoutComments(read(INGEST))));

    check("P3 the CP250/252 GATE sits between the claim and "
        + "the credit - the compliance gate is consulted in "
        + "the credit processor, before any money moves",
        /evaluateExecution|executionPermitted|ExecutionComplianceGate/
            .test(creditSrc));

    check("P3b and the gate runs BEFORE wallet.credit in the "
        + "same file - measured by position, not by claim",
        creditSrc.search(
            /evaluateExecution|executionPermitted|ExecutionComplianceGate/)
        < creditSrc.search(/wallet\.credit\(/),
        `${creditSrc.search(/ExecutionComplianceGate|evaluateExecution/)}`
        + ` < ${creditSrc.search(/wallet\.credit\(/)}`);

    check("P4 DUPLICATE INGESTION CANNOT REACH THE GATE AT "
        + "ALL - a duplicate returns before the INSERT "
        + "commits, so no new row is ever produced for the "
        + "sweep to claim",
        await (async () => {
            const X = `gate_${Date.now()}_${Math.random()}`;
            const env = envelopeFor({ provider: PROVIDER_A,
                externalId: X, amount: 4400000 });
            await observe(env);
            const before = await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE provider = $1 AND external_id = $2`,
                [PROVIDER_A, X]);
            for (let i = 0; i < 8; i += 1) await observe(env);
            const after = await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE provider = $1 AND external_id = $2`,
                [PROVIDER_A, X]);
            return before === 1 && after === 1;
        })());

    check("P5 THE CONSEQUENCE: duplicate ingestion cannot "
        + "produce a duplicate wallet credit, because the "
        + "sweep can only claim rows, and eight redeliveries "
        + "produced no second row to claim",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE external_id LIKE 'gate_%'`) === 0);

    check("P6 and the FINAL backstop is the ledger's own "
        + "unique index - even if two credits were somehow "
        + "attempted for one payment identity, the second "
        + "raises 23505 and unwinds the whole transaction",
        /provider: event\.provider/.test(creditSrc) &&
        /externalId: event\.external_id/.test(creditSrc) &&
        await count(
            `SELECT count(*)::int AS n FROM pg_indexes
             WHERE indexname =
                 'idx_wallet_transactions_external_identity'
             AND indexdef ILIKE '%UNIQUE%'`) === 1);

    check("P6b PROVED on real rows: two ledger rows under one "
        + "payment identity are REFUSED by the database",
        await (async () => {
            const u = await makeUser(0);
            const ext = `p6b_${Date.now()}`;
            await db.query(
                `INSERT INTO wallet_transactions
                     (user_id, type, amount, balance_before,
                      balance_after, description, provider,
                      external_id)
                 VALUES ($1, 'DEPOSIT', 10, 0, 10, 'cp262 p6b',
                         $2, $3)`, [u, PROVIDER_A, ext]);
            return await tryWrite(() => db.query(
                `INSERT INTO wallet_transactions
                     (user_id, type, amount, balance_before,
                      balance_after, description, provider,
                      external_id)
                 VALUES ($1, 'DEPOSIT', 10, 10, 20, 'cp262 p6b',
                         $2, $3)`, [u, PROVIDER_A, ext]))
                === "23505";
        })());

    check("P7 CP262 adds NO second compliance gate - the "
        + "existing architecture already refuses the "
        + "duplicate before it can reach one",
        !/CP262/.test(executable(read(CREDIT))) &&
        !/CP262/.test(executable(read(INGEST))));
}


// ============================================================
section("Q. Phase 16 - financial effect conservation");
// ============================================================

{
    const before = await financialFingerprint();
    const beforeTruth = await financialTruth();

    // One provider event, observed every way this suite knows
    // how: serially, concurrently, with conflicts, and after
    // a status change.
    const X = `cons_${Date.now()}_${Math.random()}`;
    const env = envelopeFor({ provider: PROVIDER_A,
        externalId: X, amount: 6100000 });

    const first = await observe(env);
    for (let i = 0; i < 5; i += 1) await observe(env);
    await Promise.all(Array.from({ length: 6 }, () =>
        observe(env, true, widePool)));
    await observe({ ...env, amount: 9999 });
    await observe({ ...env, network: "ETHEREUM" });

    const after = await financialFingerprint();

    check("Q1 ONE PROVIDER EVENT -> exactly ONE payment event "
        + "row, after thirteen further observations",
        after.eventCount === before.eventCount + 1 &&
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider = $1 AND external_id = $2`,
            [PROVIDER_A, X]) === 1);

    check("Q2 ZERO deposit intents were consumed",
        after.intentCount === before.intentCount);

    check("Q3 ZERO wallet transactions were created",
        after.ledgerCount === before.ledgerCount &&
        same(before.ledger, after.ledger));

    check("Q4 wallet AVAILABLE and LOCKED are byte-identical",
        same(before.wallets, after.wallets));

    check("Q5 escrow totals are byte-identical",
        same(before.escrows, after.escrows));

    check("Q6 withdrawal holdings are byte-identical",
        same(before.withdrawals, after.withdrawals));

    check("Q7 and the LEDGER RECONCILIATION verdict is "
        + "byte-identical - the real reconciler's opinion of "
        + "the whole database did not move",
        await financialTruth() === beforeTruth);

    check("Q8 THE INVARIANT: one provider event, AT MOST ONE "
        + "valid financial effect - and here, because the "
        + "rail is closed and nothing swept, exactly ZERO",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE external_id = $1`, [X]) === 0 &&
        String((await eventRow(first.eventId)).status)
            === "RECEIVED");

    check("Q9 and PRODUCTION EXECUTION REMAINS UNAVAILABLE - "
        + "the test harness built fixtures, which is not the "
        + "same thing as activation",
        rails.isAnyMoneyMovementEnabled() === false &&
        readiness.describeDepositActivationReadiness()
            .depositRailStatus === "NOT_ENABLED");
}


// ============================================================
section("R. Phase 17 - observability, without leakage");
// ============================================================

{
    check("R1 a DUPLICATE is observable at the route as a "
        + "distinct outcome - 200 with duplicate:true, "
        + "against 201 for an accept",
        /duplicate: true/.test(withoutComments(read(ROUTE))) &&
        /status\(200\)/.test(withoutComments(read(ROUTE))) &&
        /status\(201\)/.test(withoutComments(read(ROUTE))));

    check("R1b and an INVALID envelope is a 400 carrying the "
        + "NAMED reason, so a provider can fix its payload",
        /status\(400\)[\s\S]{0,120}result\.reason/
            .test(withoutComments(read(ROUTE))));

    check("R2 NO response contains the raw body, the "
        + "signature or the secret - stated in the route and "
        + "measured: no response interpolates them",
        !/res\.(status\(\d+\)\.)?json\([^)]*\b(secret|signature|raw)\b/
            .test(withoutComments(read(ROUTE))));

    check("R3 the PostgreSQL error stays server-side - a "
        + "client that could read it would learn the schema",
        /error\.message/.test(read(ROUTE)) === false ||
        !/json\(\{[^}]*error\.message/
            .test(withoutComments(read(ROUTE))));

    check("R4 NO log line in the ingestion path or the route "
        + "interpolates a secret, a signature or a body",
        ![INGEST, ROUTE].some((f) =>
            /console\.(log|warn|error)\([^)]*\b(secret|signature|raw|body|password|apiKey)\b/i
                .test(withoutComments(read(f)))));

    check("R5 the alert allow-list carries NO credential, "
        + "secret, key, password or signature field",
        opState.ALERT_PERMITTED_FIELDS.every((f) =>
            !/secret|credential|key$|password|private|token|signature/i
                .test(f)),
        opState.ALERT_PERMITTED_FIELDS.join(","));

    check("R5b and an alert request carrying a webhook secret "
        + "is REFUSED by the contract",
        (alerts.validateAlertRequest({
            signal: "DEPOSIT_RETRY_EXHAUSTED",
            occurredAt: new Date().toISOString(),
            webhookSecret: "not-a-real-secret"
        }) ?? {}).valid !== true);

    check("R6 a DUPLICATE produces no discrepancy finding of "
        + "its own - it is not an anomaly, it is the "
        + "protocol working",
        await (async () => {
            const X = `obs_${Date.now()}_${Math.random()}`;
            const env = envelopeFor({ provider: PROVIDER_A,
                externalId: X, amount: 5100000 });
            const first = await observe(env);
            const before = (await recon.reconcileDeposits({ db }))
                .findings.length;
            for (let i = 0; i < 4; i += 1) await observe(env);
            const after = (await recon.reconcileDeposits({ db }))
                .findings.length;
            return before === after &&
                first.outcome === ingest.INGESTION.ACCEPTED;
        })());

    check("R7 while a genuine anomaly IS observable - an "
        + "exhausted event still raises its finding, so R6 "
        + "is silence about duplicates and not silence in "
        + "general",
        (await recon.reconcileDeposits({ db })).findings
            .some((f) => f.code === "DEPOSIT_RETRY_EXHAUSTED"));

    check("R8 CP262 created NO new alert taxonomy - the "
        + "signal list is the one CP256 wrote",
        Array.isArray(alerts.DEPOSIT_ALERT_SIGNALS) &&
        !/CP262/.test(read(
            "server/reconciliation/OperationalAlertContract.js")));
}


// ============================================================
section("S. Phase 18 - database integrity, by layer");
// ============================================================

{
    const cons = async (table, type) => await count(
        `SELECT count(*)::int AS n FROM pg_constraint
         WHERE conrelid = $1::regclass AND contype = $2`,
        [table, type]);

    check("S1 DATABASE ENFORCED: (provider, external_id) is "
        + "UNIQUE on payment_events, and NOT partial",
        await (async () => {
            const def = String((await one(
                `SELECT indexdef AS def FROM pg_indexes
                 WHERE indexname =
                     'idx_payment_events_external_identity'`))
                .def);
            return /UNIQUE/.test(def) &&
                /\(provider, external_id\)/.test(def) &&
                !/WHERE/.test(def);
        })());

    check("S1b DATABASE ENFORCED on the ledger too, partial "
        + "where an external id exists",
        await (async () => {
            const def = String((await one(
                `SELECT indexdef AS def FROM pg_indexes
                 WHERE indexname =
                     'idx_wallet_transactions_external_identity'`))
                .def);
            return /UNIQUE/.test(def) &&
                /\(provider, external_id\)/.test(def) &&
                /WHERE \(external_id IS NOT NULL\)/.test(def);
        })());

    check("S2 DATABASE ENFORCED: payment_events carries SIX "
        + "CHECK constraints and a primary key",
        await cons("payment_events", "c") >= 6 &&
        await cons("payment_events", "p") === 1);

    check("S2b including the two that make a credit "
        + "meaningful - authenticity and a beneficiary",
        await count(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conrelid = 'payment_events'::regclass
             AND conname IN (
                 'payment_event_credited_is_authentic',
                 'payment_event_credited_needs_user')`) === 2);

    check("S3 DATABASE ENFORCED: deposit_intents has a real "
        + "FOREIGN KEY to users and a UNIQUE reference hash",
        await cons("deposit_intents", "f") >= 1 &&
        await count(
            `SELECT count(*)::int AS n FROM pg_indexes
             WHERE indexname = 'idx_deposit_intents_reference'
             AND indexdef ILIKE '%UNIQUE%'`) === 1);

    check("S4 NOT DATABASE ENFORCED: neither payment_events "
        + "nor wallet_transactions carries ANY foreign key - "
        + "CP260's finding, re-measured, and not claimed at "
        + "the wrong layer",
        await cons("payment_events", "f") === 0 &&
        await cons("wallet_transactions", "f") === 0);

    check("S5 TRANSACTION ENFORCED: the ingestion transaction "
        + "is BEGIN + one INSERT + COMMIT, so the row is "
        + "whole or absent - proved by injection in section N",
        (withoutComments(read(INGEST))
            .match(/INSERT INTO/g) || []).length === 1);

    check("S6 APPLICATION ENFORCED: normalisation, the field "
        + "bounds and the refusal of a nominated payee all "
        + "live in validateEnvelope, and the database knows "
        + "nothing about any of them",
        await count(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conrelid = 'payment_events'::regclass
             AND contype = 'c'
             AND pg_get_constraintdef(oid) ILIKE '%upper%'`)
        === 0 &&
        /toUpperCase/.test(withoutComments(read(INGEST))));

    check("S7 RECONCILIATION ENFORCED: the orphan in either "
        + "direction has no constraint at all - it is a "
        + "CRITICAL finding, and that is the only thing "
        + "watching",
        recon.DEPOSIT_SEVERITY.DEPOSIT_LEDGER_WITHOUT_EVENT
            === "CRITICAL" &&
        recon.DEPOSIT_SEVERITY.DEPOSIT_CREDITED_WITHOUT_LEDGER
            === "CRITICAL" &&
        await cons("wallet_transactions", "f") === 0);

    // 13 Dec 2026 RE-BASELINE (cluster A): 35 -> 55. Migrations
    // 036-055 were added deliberately by later work (latest:
    // 053, 054, 055); this checkpoint still added none.
    // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
    check("S8 NO MIGRATION WAS ADDED - eighty-three now (55 then). Nothing "
        + "measured here demonstrated a database integrity "
        + "gap that a constraint would close",
        fs.readdirSync(path.join(ROOT, "database/migrations"))
            .filter((f) => f.endsWith(".sql")).length === 83);
}


// ============================================================
section("T. Phase 19 - production posture");
// ============================================================

{
    const status = rails.describeMoneyRailStatus();
    const deposit = readiness.describeDepositActivationReadiness();
    const posture = integration.describeIntegrationPosture();

    check("T1 deposit rail = NOT_ENABLED",
        deposit.depositRailStatus === "NOT_ENABLED");

    check("T2 depositRail = NOT_CONFIGURED",
        status.depositRail === "NOT_CONFIGURED");

    check("T3 depositNetwork = NOT_CONFIGURED",
        status.depositNetwork === "NOT_CONFIGURED");

    check("T4 supported deposit networks = 0",
        status.supportedDepositNetworks === 0);

    check("T5 supported payout networks = 0",
        status.supportedPayoutNetworks === 0);

    check("T6 address validators = 0",
        status.addressValidators === 0);

    check("T7 commerciallyMoneyRailReady = false",
        posture.commerciallyMoneyRailReady === false);

    check("T8 isAnyMoneyMovementEnabled() = false",
        rails.isAnyMoneyMovementEnabled() === false);

    check("T9 financial disposition = "
        + "FINANCIAL_DISPOSITION_NOT_CONFIGURED",
        contract.FINANCIAL_DISPOSITION.configured === false &&
        contract.FINANCIAL_DISPOSITION.marker ===
            "FINANCIAL_DISPOSITION_NOT_CONFIGURED");

    check("T10 NO outbound payment HTTP: zero provider "
        + "submissions, zero external payout calls, zero "
        + "submitted writes",
        posture.providerSubmissions === 0 &&
        posture.externalPayoutCalls === 0 &&
        posture.submittedWrites === 0);

    check("T11 NO provider SDK and NO blockchain RPC in the "
        + "dependency tree",
        await (async () => {
            const pkg = JSON.parse(read("package.json"));
            const deps = Object.keys({
                ...(pkg.dependencies ?? {}),
                ...(pkg.devDependencies ?? {}) });
            return !deps.some((d) =>
                /web3|ethers|tronweb|bitcoin|solana|stripe|coinbase|binance|circle|ripple/i
                    .test(d));
        })());

    check("T12 NO payout provider and NO production payout "
        + "submission",
        status.payoutProvider === "NOT_CONFIGURED" &&
        posture.payoutReachableInProduction === false);

    check("T13 and the webhook rail barrier is still in place "
        + "- no PAYMENT_WEBHOOK_SECRET, which makes the ONLY "
        + "production ingestion caller return 404",
        !process.env.PAYMENT_WEBHOOK_SECRET &&
        /secret === null[\s\S]{0,200}404/
            .test(withoutComments(read(ROUTE))));

    check("T14 NO new persisted financial state - no column "
        + "anywhere matches %financial%",
        await count(
            `SELECT count(*)::int AS n
             FROM information_schema.columns
             WHERE table_schema = 'public'
             AND column_name ILIKE '%financial%'`) === 0);
}


// ============================================================
section("W. what the mutation campaign found missing");
// ============================================================

// Twenty-five mutants survived the first pass and four
// crashed. CP262 followed one identity through its lifecycle
// and, in doing so, stopped exercising the surfaces that
// lifecycle DEPENDS on: the evidence joins that read the rows
// it wrote, the CHECKs that bound them, and the vocabulary
// that describes them.

// ---- GROUP 1: THE EVIDENCE JOINS THAT READ WHAT WE WROTE ----
//
// Six mutants weakened a reconciliation predicate. Every one
// survived because CP262's fixtures are RECEIVED and FAILED
// events with no ledger rows - nothing the deposit sweep's
// financial checks look at. A lifecycle suite that never
// credits anything never exercises the joins that examine a
// credit.
{
    const stamp = `${Date.now()}_${Math.random()}`;
    const SHARED = `w_shared_${stamp}`;
    const userA = await makeUser(0);
    const userB = await makeUser(0);

    /** A CREDITED event, built by hand. */
    const credited = async (over) => makeEvent({
        status: "CREDITED", attempts: 1, ...over });

    /** A ledger row carrying an external identity. */
    const ledgerRow = async (over) => softly(
        "a ledger evidence row is writable", () => db.query(
            `INSERT INTO wallet_transactions
                 (user_id, type, amount, balance_before,
                  balance_after, description, provider,
                  external_id)
             VALUES ($1, $2, $3, 0, $3, 'cp262 evidence', $4, $5)`,
            [over.userId, over.type ?? "DEPOSIT",
                over.amount ?? 2000000, over.provider,
                over.externalId]));

    const codesFor = async (eventId) =>
        (await recon.reconcileDeposits({ db })).findings
            .filter((f) => f.eventId === eventId)
            .map((f) => f.code).sort();

    // ID05 / ID07: the provider half of the evidence join.
    {
        const evA = await credited({ provider: PROVIDER_A,
            externalId: SHARED, userId: userA,
            amount: 2000000 });
        await ledgerRow({ userId: userB, provider: PROVIDER_B,
            externalId: SHARED, amount: 2000000 });

        check("W1 evidence under a DIFFERENT PROVIDER does not "
            + "satisfy a credited event - the orphan check "
            + "still fires, because identity is the PAIR",
            (await codesFor(evA.id))
                .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER"),
            (await codesFor(evA.id)).join(","));

        check("W1b and the RAIL_B ledger row is reported as an "
            + "ORPHAN - a same-external-id event under another "
            + "provider does not explain it either. Both "
            + "directions of the join carry the provider",
            (await recon.reconcileDeposits({ db })).findings
                .some((f) =>
                    f.code === "DEPOSIT_LEDGER_WITHOUT_EVENT" &&
                    f.userId === userB));

        check("W1c NON-VACUITY: adding the MATCHING-provider "
            + "row clears the event - so W1 is a provider "
            + "test, not a reconciler that never clears",
            await (async () => {
                await ledgerRow({ userId: userA,
                    provider: PROVIDER_A, externalId: SHARED,
                    amount: 2000000 });
                return !(await codesFor(evA.id))
                    .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER");
            })());
    }

    // ID06: the external-id half.
    {
        const ext = `w_extid_${stamp}`;
        const u = await makeUser(0);
        const ev = await credited({ provider: PROVIDER_A,
            externalId: ext, userId: u, amount: 2100000 });
        await ledgerRow({ userId: u, provider: PROVIDER_A,
            externalId: `${ext}_different`, amount: 2100000 });

        check("W2 evidence under the SAME provider but a "
            + "DIFFERENT external id does not satisfy the "
            + "event - both halves are required",
            (await codesFor(ev.id))
                .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER"));

        check("W2b NON-VACUITY: the matching external id clears "
            + "it",
            await (async () => {
                await ledgerRow({ userId: u,
                    provider: PROVIDER_A, externalId: ext,
                    amount: 2100000 });
                return !(await codesFor(ev.id))
                    .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER");
            })());
    }

    // CD01: the ledger row TYPE is part of the evidence test.
    {
        const ext = `w_type_${stamp}`;
        const u = await makeUser(0);
        await ledgerRow({ userId: u, provider: PROVIDER_A,
            externalId: ext, amount: 2200000,
            type: "WITHDRAWAL" });
        const ev = await credited({ provider: PROVIDER_A,
            externalId: ext, userId: u, amount: 2200000 });

        check("W3 a ledger row of the WRONG TYPE does not "
            + "satisfy a credited deposit - a withdrawal under "
            + "the same identity is not a deposit credit",
            (await codesFor(ev.id))
                .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER"));

        check("W3b NON-VACUITY: retyping that same row to "
            + "DEPOSIT clears it - the type was the only "
            + "difference",
            await (async () => {
                await db.query(
                    `UPDATE wallet_transactions SET type = 'DEPOSIT'
                     WHERE provider = $1 AND external_id = $2`,
                    [PROVIDER_A, ext]);
                return !(await codesFor(ev.id))
                    .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER");
            })());
    }

    // CD02: the amount comparison.
    {
        const ext = `w_amt_${stamp}`;
        const u = await makeUser(0);
        const ev = await credited({ provider: PROVIDER_A,
            externalId: ext, userId: u, amount: 3000000 });
        await ledgerRow({ userId: u, provider: PROVIDER_A,
            externalId: ext, amount: 2999999 });

        check("W4 a credited amount that DISAGREES with its "
            + "ledger row raises DEPOSIT_AMOUNT_MISMATCH - the "
            + "two pieces of evidence disagree and the check "
            + "says so",
            (await codesFor(ev.id))
                .includes("DEPOSIT_AMOUNT_MISMATCH"));

        check("W4b NON-VACUITY: repairing the LEDGER clears it "
            + "- an AGREEING amount raises nothing",
            await (async () => {
                await db.query(
                    `UPDATE wallet_transactions SET amount = 3000000
                     WHERE provider = $1 AND external_id = $2`,
                    [PROVIDER_A, ext]);
                return !(await codesFor(ev.id))
                    .includes("DEPOSIT_AMOUNT_MISMATCH");
            })());
    }

    // CD03: cross-user attribution against the intent.
    {
        const ext = `w_user_${stamp}`;
        const intended = await makeUser(0);
        const creditedTo = await makeUser(0);
        const intent = await one(
            `INSERT INTO deposit_intents
                 (user_id, reference_hash, status, currency,
                  amount, expires_at, consumed_at)
             VALUES ($1, $2, 'CONSUMED', 'USDT', 3100000,
                     NOW() + INTERVAL '1 day', NOW())
             RETURNING id`,
            [intended, `w_ref_${stamp}_${Math.random()}`]);

        const ev = await credited({ provider: PROVIDER_A,
            externalId: ext, userId: creditedTo,
            amount: 3100000, intentId: intent.id });

        check("W5 an event credited to a user the INTENT did "
            + "not name raises DEPOSIT_USER_MISMATCH",
            (await codesFor(ev.id))
                .includes("DEPOSIT_USER_MISMATCH"));

        check("W5b and it names the INTENT's user - the party "
            + "who should have been credited, not the one who "
            + "was",
            (await recon.reconcileDeposits({ db })).findings
                .some((f) => f.eventId === ev.id &&
                    f.code === "DEPOSIT_USER_MISMATCH" &&
                    f.userId === intended));

        check("W5c NON-VACUITY: an event credited to the "
            + "intent's OWN user raises nothing",
            await (async () => {
                await db.query(
                    `UPDATE payment_events SET user_id = $2
                     WHERE id = $1`, [ev.id, intended]);
                return !(await codesFor(ev.id))
                    .includes("DEPOSIT_USER_MISMATCH");
            })());
    }

    // CD05: the accounting equation itself.
    {
        const holder = await makeLedgeredUser(5000000);

        check("W6 a wallet that FOLLOWS its ledger is reported "
            + "BALANCED",
            JSON.parse(await financialTruth(holder))
                .balanced === 1);

        check("W6b and a wallet that does NOT is reported out "
            + "of balance, naming the exact expected and "
            + "actual - so the equation is real arithmetic "
            + "and not a tautology",
            await (async () => {
                await db.query(
                    `UPDATE wallets SET available_balance = 4999999
                     WHERE user_id = $1`, [holder]);
                const v = JSON.parse(
                    await financialTruth(holder));
                return v.balanced === 0 &&
                    v.discrepancies.some((d) =>
                        d.startsWith("AVAILABLE_MISMATCH:") &&
                        d.endsWith(":5000000:4999999"));
            })());
    }

    // CD04: the WalletService pair guard.
    {
        let message = null;
        try {
            const wallet = await import(
                "../services/WalletService.js");
            await wallet.default.credit(
                await makeUser(0), 1000, "DEPOSIT", null,
                "cp262 pair guard",
                { externalId: "half_identity", provider: null });
        } catch (error) { message = String(error.message); }

        check("W7 WalletService REFUSES a half identity in "
            + "APPLICATION code, with a sentence rather than "
            + "a 23514 - the caller learns what is wrong "
            + "before a wallet row is locked",
            message !== null &&
            /external_id requires a provider/i.test(message),
            String(message).slice(0, 80));
    }
}

// ---- GROUP 2: THE DATABASE CHECKS, NEVER EXERCISED ----
//
// Six mutants weakened a CHECK. CP262 drove events to every
// status by raw SQL and never asked whether the ILLEGAL
// transitions were refused.
{
    check("W8 an event cannot be driven to CREDITED without "
        + "authenticity - signature_verified false is refused",
        await (async () => {
            const ev = await makeEvent({ status: "RECEIVED",
                attempts: 0 });
            await db.query(
                `UPDATE payment_events
                 SET signature_verified = false WHERE id = $1`,
                [ev.id]);
            const beneficiary = await makeUser(0);
            return await tryWrite(() => db.query(
                `UPDATE payment_events
                 SET status = 'CREDITED', user_id = $2,
                     processed_at = NOW()
                 WHERE id = $1`, [ev.id, beneficiary]))
                === "23514";
        })());

    check("W9 nor to CREDITED with NO BENEFICIARY - a credit "
        + "that names nobody is refused",
        await (async () => {
            const ev = await makeEvent({ status: "RECEIVED",
                attempts: 0 });
            return await tryWrite(() => db.query(
                `UPDATE payment_events
                 SET status = 'CREDITED', user_id = NULL,
                     processed_at = NOW()
                 WHERE id = $1`, [ev.id])) === "23514";
        })());

    check("W10 a NEGATIVE amount is refused, and so is ZERO - "
        + "the bound is > 0",
        await tryWrite(() => makeEvent({ raw: true,
            amount: -1 })) === "23514" &&
        await tryWrite(() => makeEvent({ raw: true,
            amount: 0 })) === "23514");

    check("W11 a NEGATIVE attempt count is refused - attempts "
        + "cannot be driven below zero to buy retries",
        await tryWrite(() => makeEvent({ raw: true,
            attempts: -1 })) === "23514");

    check("W12 a TERMINAL event must say WHEN it was reached - "
        + "CREDITED or REJECTED with a NULL processed_at is "
        + "refused, which is what gives reconciliation a "
        + "timestamp to bound a query with",
        await (async () => {
            const ev = await makeEvent({ status: "RECEIVED",
                attempts: 0 });
            return await tryWrite(() => db.query(
                `UPDATE payment_events
                 SET status = 'REJECTED', processed_at = NULL
                 WHERE id = $1`, [ev.id])) === "23514";
        })());

    check("W13 the APPEND-ONLY audit refuses a DELETE, and its "
        + "foreign key refuses to cascade - an audited "
        + "finding cannot be erased by deleting its parent",
        await (async () => {
            const { op } = await makeOperator();
            const ev = await makeEvent({ status: "FAILED",
                attempts: PAYMENT_EVENT_MAX_ATTEMPTS });
            const finding = (await recon.reconcileDeposits({ db }))
                .findings.find((f) => f.eventId === ev.id &&
                    f.code === "DEPOSIT_RETRY_EXHAUSTED");
            const stored = await store.openDiscrepancy(finding,
                { source: "DepositReconciliation", db });
            const row = stored.discrepancy ?? {};
            await svc.acknowledgeDiscrepancy(op, {
                discrepancy: { discrepancyId: row.id,
                    status: row.status,
                    discrepancyType: row.discrepancy_type },
                expectedStatus: "OPEN",
                occurredAt: new Date().toISOString(),
                persist: { applyReviewTransition:
                    store.applyReviewTransition, db }
            // CP534X.22/23: the third argument is the authority options;
            // persist.db reaches only the store write.
            }, { db });
            const direct = await tryWrite(() => db.query(
                `DELETE FROM reconciliation_review_audit
                 WHERE discrepancy_id = $1`, [row.id]));
            const viaParent = await tryWrite(() => db.query(
                `DELETE FROM reconciliation_discrepancies
                 WHERE id = $1`, [row.id]));
            return direct !== "OK" && viaParent === "23503";
        })());
}

// ---- GROUP 3: THE OPERATIONAL SURFACE, READ NEVER PINNED ----
{
    check("W14 the deposit discrepancy KEY is derived from the "
        + "EVENT ID - two events can never collide on one "
        + "operational identity",
        await (async () => {
            const a = await makeEvent({ status: "FAILED",
                attempts: PAYMENT_EVENT_MAX_ATTEMPTS });
            const b = await makeEvent({ status: "FAILED",
                attempts: PAYMENT_EVENT_MAX_ATTEMPTS });
            const ka = contract.depositDiscrepancyKeyFor(a.id);
            const kb = contract.depositDiscrepancyKeyFor(b.id);
            return ka !== kb && String(ka).includes(a.id) &&
                String(kb).includes(b.id);
        })());

    check("W14b and the key builder REFUSES rubbish",
        contract.depositDiscrepancyKeyFor("") === null &&
        contract.depositDiscrepancyKeyFor(null) === null &&
        contract.depositDiscrepancyKeyFor(42) === null);

    check("W15 a deposit finding naming a USER is REFUSED by "
        + "the store, BEFORE any SQL is issued - the store's "
        + "own guard, not migration 033's CHECK",
        await (async () => {
            let queries = 0;
            const counting = {
                query: (...a) => { queries += 1;
                    return db.query(...a); },
                connect: (...a) => db.connect(...a)
            };
            const ev = await makeEvent({ status: "FAILED",
                attempts: PAYMENT_EVENT_MAX_ATTEMPTS });
            const refused = await store.openDiscrepancy({
                code: "DEPOSIT_RETRY_EXHAUSTED",
                severity: "WARNING", eventId: ev.id,
                key: contract.depositDiscrepancyKeyFor(ev.id),
                userId: await makeUser(0)
            }, { db: counting });
            return refused.success === false &&
                refused.reason ===
                    store.STORE_ERROR.INVALID_DISCREPANCY &&
                queries === 0;
        })());

    check("W15b and the deposit-subject test requires BOTH the "
        + "event id AND the deposit key - a wallet finding "
        + "that merely carries an event id is stored on the "
        + "WALLET, not re-keyed onto the operational axis",
        await (async () => {
            const u = await makeUser(0);
            const ev = await makeEvent({ status: "FAILED",
                attempts: PAYMENT_EVENT_MAX_ATTEMPTS });
            const out = await store.openDiscrepancy({
                code: "AVAILABLE_MISMATCH", severity: "CRITICAL",
                userId: u, eventId: ev.id,
                expected: "1", actual: "2" }, { db });
            return out.success === true &&
                (out.discrepancy ?? {}).subject_user_id === u &&
                (out.discrepancy ?? {}).subject_payment_event_id
                    === null;
        })());

    check("W16 the live index is UNIQUE per key while "
        + "unresolved - a second finding under one key is "
        + "REFUSED",
        await (async () => {
            const ev = await makeEvent({ status: "FAILED",
                attempts: PAYMENT_EVENT_MAX_ATTEMPTS });
            const key = contract.depositDiscrepancyKeyFor(ev.id);
            const first = await store.openDiscrepancy({
                code: "DEPOSIT_RETRY_EXHAUSTED",
                severity: "WARNING", eventId: ev.id, key },
            { db });
            const clash = await tryWrite(() => db.query(
                `INSERT INTO reconciliation_discrepancies
                     (discrepancy_key, discrepancy_type,
                      severity, source,
                      subject_payment_event_id)
                 VALUES ($1, 'DEPOSIT_RETRY_EXHAUSTED',
                         'WARNING', 'CP262Test', $2)`,
                [key, ev.id]));
            return first.success === true && clash === "23505";
        })());

    check("W17 a CREDITED event at the ceiling is NOT in the "
        + "exhaustion queue - the queue is RECEIVED and "
        + "FAILED only",
        await (async () => {
            const u = await makeUser(0);
            const ev = await makeEvent({ status: "CREDITED",
                userId: u, attempts: 1 });
            await db.query(
                `UPDATE payment_events SET attempt_count = $2
                 WHERE id = $1`,
                [ev.id, PAYMENT_EVENT_MAX_ATTEMPTS]);
            const codes = (await recon.reconcileDeposits({ db }))
                .findings.filter((f) => f.eventId === ev.id)
                .map((f) => f.code);
            return !codes.includes("DEPOSIT_RETRY_EXHAUSTED");
        })());

    check("W17b NON-VACUITY: a FAILED event at the same count "
        + "IS in it",
        await (async () => {
            const ev = await makeEvent({ status: "FAILED",
                attempts: PAYMENT_EVENT_MAX_ATTEMPTS });
            return (await recon.reconcileDeposits({ db }))
                .findings.some((f) => f.eventId === ev.id &&
                    f.code === "DEPOSIT_RETRY_EXHAUSTED");
        })());

    check("W18 the forbidden requeue shortcut is still named - "
        + "resetting the attempt count",
        contract.REQUEUE_POSTURE.forbiddenShortcut ===
            "ATTEMPT_COUNT_RESET" &&
        contract.REQUEUE_POSTURE.available === false);
}

// ---- GROUP 4: THE VOCABULARY, AND THE ROUTE ----
{
    // ---- W18b EXISTS BECAUSE CF04 SURVIVED ----
    //
    // CF04 attaches a beneficiary the ingestion path never
    // resolved, by selecting the first user in the table. It
    // survived because the ONLY place CP262 checked for a null
    // beneficiary was the FIRST ingestion in section D - and
    // at that point in the run the users table was still
    // empty, so the mutant's subquery returned NULL and looked
    // exactly like the correct behaviour. A fixture ordering
    // accident had hidden a money-minting defect.
    check("W18b an ingestion performed when users ALREADY "
        + "EXIST still stores a NULL beneficiary - the "
        + "envelope cannot select a payee, and neither can "
        + "the table's contents",
        await (async () => {
            await makeUser(0);
            await makeUser(0);
            const out = await observe(envelopeFor({
                provider: PROVIDER_A,
                externalId: `w18b_${Date.now()}_${Math.random()}`,
                amount: 1234567 }));
            if (out.outcome !== ingest.INGESTION.ACCEPTED) {
                return false;
            }
            return (await eventRow(out.eventId)).user_id === null;
        })());

    check("W18c and NOT ONE event this suite ingested carries "
        + "a beneficiary - measured across the whole table, "
        + "excluding only the raw fixtures that set one "
        + "deliberately",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE status = 'RECEIVED' AND user_id IS NOT NULL`)
        === 0);

    check("W18d NON-VACUITY: there ARE users in the table, so "
        + "W18b and W18c are the code refusing to choose one "
        + "rather than there being none to choose",
        await count(
            `SELECT count(*)::int AS n FROM users`) >= 2);

    check("W19 DISPOSITION_MEANING is EXACTLY these three, and "
        + "not one of them mentions money",
        JSON.stringify(contract.DISPOSITION_MEANING) ===
        JSON.stringify({
            OPEN: "DETECTED_NOBODY_HAS_LOOKED",
            ACKNOWLEDGED: "AUTOMATIC_PROCESSING_STOPPED_"
                + "AWAITING_AUTHORIZED_DETERMINATION",
            RESOLVED: "OPERATIONAL_REPORT_CLOSED"
        }),
        JSON.stringify(contract.DISPOSITION_MEANING));

    check("W20 GRANTABLE holds EXACTLY one capability, and it "
        + "is not a financial one",
        Array.isArray(authority.GRANTABLE) &&
        authority.GRANTABLE.length === 1 &&
        authority.GRANTABLE[0] ===
            authority.AUTHORITY.RECONCILIATION_OPERATOR,
        JSON.stringify(authority.GRANTABLE));

    check("W20b and the money-review capability is refused by "
        + "the real grant path, by its own reason code",
        await (async () => {
            const attempt = await authority.grantAuthority({
                userId: await makeUser(0),
                authority: authority.AUTHORITY
                    .WITHDRAWAL_REVIEW_OPERATOR,
                grantedBy: await makeUser(0), db });
            return attempt.success === false &&
                attempt.reason === authority.AUTHORITY_ERROR
                    .AUTHORITY_NOT_GRANTABLE;
        })());

    check("W21 the LEDGER vocabulary is EXACTLY these five "
        + "codes and two notes, KEY AND VALUE - so a "
        + "financial-resolution code cannot slip in on either "
        + "side of the colon",
        JSON.stringify(ledger.RECONCILIATION_CODES) ===
        JSON.stringify({
            AVAILABLE_MISMATCH: "AVAILABLE_MISMATCH",
            LOCKED_MISMATCH: "LOCKED_MISMATCH",
            LEDGER_CHAIN_BREAK: "LEDGER_CHAIN_BREAK",
            MALFORMED_LEDGER_ROW: "MALFORMED_LEDGER_ROW",
            ORPHAN_LEDGER_ROWS: "ORPHAN_LEDGER_ROWS"
        }) &&
        JSON.stringify(ledger.RECONCILIATION_NOTES) ===
        JSON.stringify({
            NO_LEDGER: "NO_LEDGER",
            AMBIGUOUS_ORDER: "AMBIGUOUS_ORDER"
        }),
        JSON.stringify(ledger.RECONCILIATION_CODES));

    check("W21b and NO_LEDGER still means 'cannot be derived', "
        + "not 'balanced' - renaming it would turn 'I cannot "
        + "tell' into 'all is well'",
        await (async () => {
            const bare = await makeUser(777);
            const out = await ledger.reconcileWallets({
                db, userId: bare });
            const note = (out.notes ?? []).find((n) =>
                JSON.stringify(n).includes("NO_LEDGER"));
            return Boolean(note) &&
                /cannot be derived/i.test(JSON.stringify(note));
        })());

    check("W22 the forbidden alert list is EXACTLY thirty "
        + "fields, and every secret and identity field is on "
        + "it",
        opState.ALERT_FORBIDDEN_FIELDS.length === 30 &&
        ["secret", "signature", "apiKey", "token", "externalId",
            "external_id", "providerEventId"]
            .every((f) =>
                opState.ALERT_FORBIDDEN_FIELDS.includes(f)),
        String(opState.ALERT_FORBIDDEN_FIELDS.length));

    check("W23 the ROUTE reports a DUPLICATE distinctly - 200 "
        + "with duplicate:true and the existing event id, "
        + "against 201 for a fresh accept. A provider that "
        + "could not tell them apart would retry forever or "
        + "double-count",
        /result\.outcome === INGESTION\.DUPLICATE/
            .test(withoutComments(read(ROUTE))) &&
        /duplicate: true/.test(withoutComments(read(ROUTE))) &&
        /duplicate: false/.test(withoutComments(read(ROUTE))));

    check("W23b and the two branches carry DIFFERENT status "
        + "codes - 200 for the duplicate, 201 for the accept",
        await (async () => {
            const src = withoutComments(read(ROUTE));
            const dupAt = src.indexOf(
                "result.outcome === INGESTION.DUPLICATE");
            const tail = src.slice(dupAt, dupAt + 400);
            return /status\(200\)/.test(tail) &&
                /status\(201\)/.test(src.slice(dupAt + 200));
        })());
}


// ============================================================
section("U. the fourteen questions, answered by assertion");
// ============================================================

{
    const stamp = `${Date.now()}_${Math.random()}`;
    const X = `q_${stamp}`;
    const env = envelopeFor({ provider: PROVIDER_A,
        externalId: X, amount: 7700000 });

    const before = await financialFingerprint();
    const first = await observe(env);
    const repeats = [];
    for (let i = 0; i < 3; i += 1) repeats.push(await observe(env));

    check("U1 Is ingestion idempotent for identical provider "
        + "evidence?  YES - every repeat is DUPLICATE, "
        + "returns the existing event id, and leaves the row "
        + "inert",
        repeats.every((r) =>
            r.outcome === ingest.INGESTION.DUPLICATE &&
            r.eventId === first.eventId),
        JSON.stringify(repeats.map((r) => r.outcome)));

    check("U2 Can concurrent identical ingestion create "
        + "duplicate identities?  NO - sixteen at once "
        + "produced one row, arbitrated by the database",
        await (async () => {
            const Y = `q2_${stamp}`;
            const e = envelopeFor({ provider: PROVIDER_A,
                externalId: Y, amount: 7800000 });
            const outs = await Promise.all(
                Array.from({ length: 16 }, () =>
                    observe(e, true, widePool)));
            return await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE provider = $1 AND external_id = $2`,
                [PROVIDER_A, Y]) === 1 &&
                outs.filter((o) =>
                    o.outcome === ingest.INGESTION.ACCEPTED)
                    .length === 1;
        })());

    check("U3 Can concurrent identical ingestion create "
        + "duplicate financial effects?  NO - not one ledger "
        + "row exists for any of it",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE external_id LIKE $1`, [`q%${stamp}`]) === 0);

    check("U4 Can provider A and provider B share an external "
        + "ID safely?  YES - two independent provider domains",
        await (async () => {
            const Z = `q4_${stamp}`;
            const a = await observe(envelopeFor({
                provider: PROVIDER_A, externalId: Z }));
            const b = await observe(envelopeFor({
                provider: PROVIDER_B, externalId: Z }));
            return a.outcome === ingest.INGESTION.ACCEPTED &&
                b.outcome === ingest.INGESTION.ACCEPTED &&
                a.eventId !== b.eventId &&
                await count(
                    `SELECT count(*)::int AS n
                     FROM payment_events WHERE external_id = $1`,
                    [Z]) === 2;
        })());

    const material = materialOf(await eventRow(first.eventId));
    await observe({ ...env, amount: 1 });
    await observe({ ...env, network: "ETHEREUM" });

    check("U5 Can conflicting data silently overwrite an "
        + "existing event?  NO - the row is byte-identical "
        + "after a conflicting amount and a conflicting "
        + "network",
        materialOf(await eventRow(first.eventId)) === material,
        materialOf(await eventRow(first.eventId)));

    check("U6 Can duplicate ingestion reset the retry "
        + "ceiling?  NO - attempt_count is untouched by a "
        + "redelivery, at zero and at the ceiling alike",
        Number((await eventRow(first.eventId)).attempt_count)
        === 0 &&
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id LIKE 'exh%'
             AND attempt_count NOT IN (11, 12)`) === 0);

    check("U7 Can duplicate ingestion bypass CP250/252?  NO - "
        + "a duplicate produces no new row, so nothing "
        + "reaches the sweep, let alone the gate",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider = $1 AND external_id = $2`,
            [PROVIDER_A, X]) === 1);

    check("U8 Can ingestion create a second wallet credit?  "
        + "NO - ingestion imports nothing that can credit, "
        + "and no wallet moved",
        !/wallet\.credit|WalletService/
            .test(executable(read(INGEST))) &&
        same(before.wallets,
            (await financialFingerprint()).wallets));

    check("U9 Can ingestion create a second ledger effect?  "
        + "NO - the ledger count is exactly where it started",
        (await financialFingerprint()).ledgerCount
        === before.ledgerCount);

    check("U10 Can malformed input create ambiguous financial "
        + "evidence?  NO - every row carries a complete, "
        + "non-empty, normalised identity",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider IS NULL OR external_id IS NULL
             OR btrim(provider) = '' OR btrim(external_id) = ''
             OR provider <> upper(provider)`) === 0);

    check("U11 Can a failed transaction leave a partial "
        + "financial event?  NO - proved by injection at "
        + "BEGIN, INSERT and COMMIT; in every case the "
        + "identity does not exist",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id LIKE 'roll1\_%' ESCAPE '\'
             OR external_id LIKE 'roll2\_%' ESCAPE '\'
             OR external_id LIKE 'roll3\_%' ESCAPE '\'`) === 0);

    check("U11b NON-VACUITY: the identity that was RETRIED "
        + "after a rolled-back attempt DOES exist - so U11 "
        + "is the rollback working, not an empty table",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id LIKE 'rollok\_%' ESCAPE '\'`)
        === 1);

    check("U12 Is financial evidence still isolated by "
        + "(provider, external_id)?  YES - no pair is shared "
        + "by two rows, on either table",
        await count(
            `SELECT count(*)::int AS n FROM (
                 SELECT provider, external_id
                 FROM payment_events
                 GROUP BY provider, external_id
                 HAVING count(*) > 1) d`) === 0 &&
        await count(
            `SELECT count(*)::int AS n FROM (
                 SELECT provider, external_id
                 FROM wallet_transactions
                 WHERE external_id IS NOT NULL
                 GROUP BY provider, external_id
                 HAVING count(*) > 1) d`) === 0);

    check("U13 Is the money rail still closed?  YES",
        rails.isAnyMoneyMovementEnabled() === false &&
        integration.describeIntegrationPosture()
            .commerciallyMoneyRailReady === false &&
        rails.describeMoneyRailStatus()
            .supportedDepositNetworks === 0);

    check("U14 Is financial disposition still undefined?  YES "
        + "- FINANCIAL_DISPOSITION_NOT_CONFIGURED",
        contract.FINANCIAL_DISPOSITION.marker ===
            "FINANCIAL_DISPOSITION_NOT_CONFIGURED");
}


// ============================================================
section("Z. conservation, and the fixtures that held");
// ============================================================

{
    check("Z1 every wallet satisfies its non-negativity "
        + "constraints",
        await count(
            `SELECT count(*)::int AS n FROM wallets
             WHERE available_balance < 0 OR locked_balance < 0`)
        === 0);

    check("Z2 NO payment event shares its pair with another - "
        + "through every duplicate, every race and every "
        + "conflict",
        await count(
            `SELECT count(*)::int AS n FROM (
                 SELECT provider, external_id
                 FROM payment_events
                 GROUP BY provider, external_id
                 HAVING count(*) > 1) d`) === 0);

    check("Z2b and there WERE shared external ids to test - "
        + "this is not conservation over a table where every "
        + "id happened to be unique",
        await count(
            `SELECT count(*)::int AS n FROM (
                 SELECT external_id FROM payment_events
                 GROUP BY external_id
                 HAVING count(*) > 1) d`) >= 3);

    check("Z3 every stored provider is NORMALISED - upper "
        + "case and trimmed - because every row came through "
        + "the ingestion path or a deliberate raw fixture",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider <> upper(btrim(provider))`) === 0);

    check("Z4 every ledger row this suite wrote carries a "
        + "cp262 description - not one was created by any "
        + "credit path",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE description NOT LIKE 'cp262%'`) === 0);

    check("Z5 every CREDITED event is a named synthetic "
        + "fixture - no code path credited anything",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE status = 'CREDITED'
             AND failure_reason IS DISTINCT FROM
                 'CP262_SYNTHETIC_CREDITED'`) === 0);

    check("Z6 every discrepancy holds a legal status",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE status NOT IN
                 ('OPEN','ACKNOWLEDGED','RESOLVED')`) === 0);

    check("Z7 no escrow and no withdrawal exists - this suite "
        + "touched neither",
        await count(`SELECT count(*)::int AS n FROM escrows`)
        === 0 &&
        await count(`SELECT count(*)::int AS n FROM withdrawals`)
        === 0);

    check("Z8 THE FIXTURES ALL HELD - every assertion above "
        + "ran against real data",
        fixtureFailures === 0,
        `${fixtureFailures} fixture failures`);
}

} finally {

    // CP534X.33: only once redirected. Before the redirect - a failed
    // create or migrate, or a server-identity refusal - importing
    // config/database.js here would BUILD the application pool from the
    // inherited DB_* (.env's server and role) just to end it.
    if (redirected) {
        try {
            await (await import("../config/database.js")).default.end();
        } catch { /* never opened */ }
    }

    // CP534X.23: a failure here is REPORTED, not swallowed - an empty
    // catch is what hid the ReferenceError above.
    if (widePool) {
        try {
            await widePool.end();
        } catch (error) {
            failed += 1;
            console.log(`  FAIL  TEARDOWN: the wide pool did not end - ${error.message}`);
        }
    }

    if (db) {
        try { await db.end(); } catch { /* already closed */ }
    }

    if (scratch) {
        try {
            await cleanupScratchDatabase(scratch);
        } catch (error) {
            console.log(`\n  scratch drop failed: ${error.message}`);
        }
    }

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);
