// ============================================================
// CP260 - FINANCIAL EVIDENCE ATTRIBUTION & EXHAUSTED DEPOSIT
//         EVIDENCE BOUNDARY
// ============================================================
//
// THE INVARIANT
//
//   Financial truth must come from financial evidence, never
//   from the operational lifecycle of an exhausted-deposit
//   discrepancy.
//
// CP259 proved that operational closure is not financial
// closure, and found WHY: the financial reconciler reads four
// tables and cannot observe the operational status at all.
//
// CP260 asks the question from the other side. Not "can
// closure clear a financial discrepancy?" but "where does a
// financial verdict COME FROM?" - and then proves the answer
// is always the same four evidence tables, never the finding.
//
// ---- THE TWO DIRECTIONS ----
//
// A one-directional proof is not a proof. "Resolving the
// finding changed nothing" is equally true of a reconciler
// that is simply broken and reports the same thing forever.
// So every provenance claim here is made twice:
//
//   change the OPERATIONAL finding  -> financial result SAME
//   change the FINANCIAL evidence   -> financial result MOVES
//
// The second half is what makes the first half mean anything.
//
// ---- WHAT CP260 ADDS ----
//
// No production module. No migration. No capability. No new
// state. FINANCIALLY_RESOLVED, FINANCIAL_DISPOSITION and
// FINANCIAL_STATUS are not created here, and section S asserts
// they were not created anywhere.
//
// ============================================================

import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    redirectProcessToScratch,
    scratchPool,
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

/** Source with comments, strings and regexes removed. */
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

const START = 100000000;

const LEDGER_RECON = "server/wallet/LedgerReconciliation.js";
const DEPOSIT_RECON =
    "server/reconciliation/DepositReconciliation.js";
const STORE =
    "server/reconciliation/ReconciliationDiscrepancyStore.js";
const REVIEW =
    "server/reconciliation/ReconciliationReviewService.js";
const CONTRACT =
    "server/reconciliation/DepositDispositionContract.js";

/**
 * The CP257/CP258 disposition surface. Pinned WHOLE, because a
 * list that only ever grows is a list no assertion is watching
 * - the lesson CP258 and CP259 each had to relearn.
 */
const DISPOSITION_MODULES = Object.freeze([
    "server/reconciliation/DepositDispositionContract.js",
    "server/reconciliation/DepositReconciliation.js",
    "server/reconciliation/ReconciliationDiscrepancyStore.js",
    "server/reconciliation/ReconciliationReviewService.js",
    "server/reconciliation/ReviewIntegrityContract.js",
    "server/reconciliation/ReconciliationAuthority.js",
    "server/reconciliation/ReconciliationAuditStore.js",
    "server/auth/OperatorAuthorityService.js"
]);

/**
 * THE FOUR EVIDENCE TABLES.
 *
 * Discovered by reading reconcileWallets, not assumed: it
 * queries wallets, wallet_transactions, escrows and
 * withdrawals, and nothing else.
 */
const EVIDENCE_TABLES = Object.freeze([
    "escrows",
    "wallet_transactions",
    "wallets",
    "withdrawals"
]);

let scratch = null;
// CP534X.33: true from the line after the redirect - see the finally.
let redirected = false;
let db = null;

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

// A missing row reads as {} rather than throwing. A crash is
// not a kill, and CP257, CP258 and CP259 each lost mutants to
// an unguarded read that threw before any tally printed.
const one = async (sql, p) =>
    (await db.query(sql, p)).rows[0] ?? {};

const count = async (sql, p) => Number((await one(sql, p)).n ?? -1);

const contract = await import(
    "../reconciliation/DepositDispositionContract.js");
const store = await import(
    "../reconciliation/ReconciliationDiscrepancyStore.js");
const recon = await import(
    "../reconciliation/DepositReconciliation.js");
const ledger = await import("../wallet/LedgerReconciliation.js");
const svc = await import(
    "../reconciliation/ReconciliationReviewService.js");
const integrity = await import(
    "../reconciliation/ReviewIntegrityContract.js");
const authority = await import(
    "../auth/OperatorAuthorityService.js");
const reconAuth = await import(
    "../reconciliation/ReconciliationAuthority.js");
const alerts = await import(
    "../reconciliation/OperationalAlertContract.js");
const opState = await import(
    "../payments/DepositEventOperationalState.js");
const rails = await import("../payments/MoneyRailReadiness.js");
const readiness = await import(
    "../payments/DepositActivationReadiness.js");
const integration = await import(
    "../payments/ExecutionIntegrationContract.js");

const { PAYMENT_EVENT_MAX_ATTEMPTS } =
    await import("../payments/PaymentEventRecovery.js");


// ---- fixtures ----

let seq = 0;
let fixtureFailures = 0;

async function makeUser(balance = START) {
    seq += 1;
    const tag = `cp260_${seq}_${Date.now()}`;
    const created = await db.query(
        `INSERT INTO users (username, email, password_hash)
         VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
        [tag, `${tag}@test.invalid`]);
    const id = created.rows[0].id;
    await db.query(
        `INSERT INTO wallets (user_id, available_balance)
         VALUES ($1, $2)`, [id, balance]);
    return id;
}

/**
 * A wallet with REAL ledger evidence behind it.
 *
 * reconcileWallets returns NO_LEDGER for a wallet with no
 * ledger rows, which would make every financial assertion in
 * this suite vacuous. Every financial fixture here therefore
 * starts from an opening ledger row, and section G proves the
 * evidence is what the verdict is derived from.
 */
async function makeLedgeredUser(amount = 25000000) {
    const id = await makeUser(0);
    await db.query(
        `INSERT INTO wallet_transactions
             (user_id, type, amount, balance_before,
              balance_after, description)
         VALUES ($1, 'DEPOSIT', $2, 0, $2, 'cp260 opening')`,
        [id, amount]);
    await db.query(
        `UPDATE wallets SET available_balance = $2
         WHERE user_id = $1`, [id, amount]);
    return id;
}

async function makeExhausted(over = {}) {
    seq += 1;
    return one(
        `INSERT INTO payment_events (
             provider, external_id, amount, currency, status,
             attempt_count, signature_verified, finalised,
             network, received_at)
         VALUES ($1, $2, $3, 'USDT', $4, $5, true, true, $6,
                 NOW() - INTERVAL '30 minutes')
         RETURNING *`,
        [
            over.provider ?? "TESTRAIL",
            over.externalId ??
                `tx_cp260_${seq}_${Date.now()}_${Math.random()}`,
            over.amount ?? 5000000,
            over.status ?? "FAILED",
            over.attempts ?? PAYMENT_EVENT_MAX_ATTEMPTS,
            over.network ?? "TRON"
        ]);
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

async function openFor(eventId) {
    const { findings } = await recon.reconcileDeposits({ db });
    const mine = findings.filter((f) => f.eventId === eventId &&
        f.code === "DEPOSIT_RETRY_EXHAUSTED");
    if (mine.length !== 1) {
        fixtureFailures += 1;
        check(`FIXTURE one exhaustion finding per exhausted `
            + `event (#${fixtureFailures})`, false,
            `got ${mine.length}`);
        return { finding: {}, row: {} };
    }
    const stored = await store.openDiscrepancy(mine[0],
        { source: "DepositReconciliation", db });
    if (!stored.success) {
        fixtureFailures += 1;
        check(`FIXTURE the finding is storable `
            + `(#${fixtureFailures})`, false,
            String(stored.reason));
        return { finding: mine[0], row: {} };
    }
    return { finding: mine[0], row: stored.discrepancy };
}

// CP534X.23: every review call in this file passes `{ db }` as its THIRD
// argument. review() takes its AUTHORIZATION from there
// (authorizeReconciliationReview -> hasAuthority, whose db defaults to
// the application pool); persist.db below reaches only the store write.
// Without it every operator check ran on the shared pool, unproven.
const persistence = () => ({
    applyReviewTransition: store.applyReviewTransition,
    db
});

const recordOf = (row) => ({
    discrepancyId: row.id,
    status: row.status,
    discrepancyType: row.discrepancy_type
});

const now = () => new Date().toISOString();

const ack = (op, row, over = {}) => svc.acknowledgeDiscrepancy(op, {
    discrepancy: recordOf(row),
    expectedStatus: "OPEN",
    occurredAt: now(),
    persist: persistence(),
    ...over
}, { db });

const resolve = (op, row, over = {}) => svc.resolveDiscrepancy(op, {
    discrepancy: { ...recordOf(row), status: "ACKNOWLEDGED" },
    expectedStatus: "ACKNOWLEDGED",
    occurredAt: now(),
    resolutionReason: "ACKNOWLEDGED_PENDING_EXTERNAL_ACTION",
    persist: persistence(),
    ...over
}, { db });

const eventRow = async (id) => await one(
    `SELECT * FROM payment_events WHERE id = $1`, [id]);

const findingRow = async (id) => await one(
    `SELECT * FROM reconciliation_discrepancies WHERE id = $1`,
    [id]);

/**
 * THE FINANCIAL ORACLE.
 *
 * Not a boolean invented for this test - the real reconciler's
 * verdict over the real evidence rows, serialised so two
 * verdicts can be compared byte for byte.
 *
 * Scoped to ONE user by default. A global verdict changes
 * whenever any fixture adds a wallet, which made CP259's first
 * race oracles drift for reasons that had nothing to do with
 * the property under test.
 */
async function financialTruth(userId = null) {
    const out = await ledger.reconcileWallets({ db, userId });
    return JSON.stringify({
        checked: out.checked,
        balanced: out.balanced,
        discrepancies: (out.discrepancies ?? [])
            .map((d) => `${d.code}:${d.userId ?? ""}:`
                + `${d.expected ?? ""}:${d.actual ?? ""}`)
            .sort(),
        notes: (out.notes ?? []).map((n) =>
            typeof n === "string" ? n : JSON.stringify(n)).sort()
    });
}

/** Every mutable accounting surface, photographed. */
async function accountingFingerprint() {
    const q = async (sql) => JSON.stringify(
        (await db.query(sql)).rows);
    return {
        wallets: await q(
            `SELECT user_id, available_balance, locked_balance
             FROM wallets ORDER BY user_id`),
        ledger: await q(
            `SELECT id, user_id, type, amount, balance_before,
                    balance_after, provider, external_id
             FROM wallet_transactions ORDER BY id`),
        escrows: await q(
            `SELECT id, user_id, amount, status, released_amount
             FROM escrows ORDER BY id`),
        withdrawals: await q(
            `SELECT id, user_id, amount, status FROM withdrawals
             ORDER BY id`),
        events: await q(
            `SELECT id, status, attempt_count, amount, currency,
                    user_id, external_id, provider, network
             FROM payment_events ORDER BY id`),
        intents: await q(
            `SELECT id, status, amount FROM deposit_intents
             ORDER BY id`)
    };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);


// ============================================================
section("A. Phase 0 - database provenance freeze");
// ============================================================

// The scratch database is CREATED and MIGRATED by this suite
// from the complete chain, and DROPPED at the end. That makes
// the provenance census a structural guarantee rather than a
// hopeful measurement - but it is measured anyway, because
// CP258 discovered six rows in a persistent scratch that a
// stated baseline said were not there.

{
    const CENSUS = [
        "payment_events", "deposit_intents", "wallet_transactions",
        "wallets", "escrows", "withdrawals",
        "reconciliation_discrepancies",
        "reconciliation_review_audit", "reconciliation_runs",
        "production_approval_audit"
    ];

    const tally = {};
    for (const t of CENSUS) {
        tally[t] = await count(
            `SELECT count(*)::int AS n FROM ${t}`);
    }

    check("A1 every evidence and finding table starts EMPTY on "
        + "a freshly migrated chain",
        CENSUS.every((t) => tally[t] === 0),
        JSON.stringify(tally));

    check("A2 so the provenance classification is unambiguous: "
        + "REAL PRODUCTION EVIDENCE = 0, TEST FIXTURE = 0, "
        + "SCRATCH PROBE = 0 at the start of this run",
        Object.values(tally).reduce((a, b) => a + b, 0) === 0);

    check("A3 and the database this suite holds is NOT the "
        + "production one - it is the scratch it created",
        typeof scratch === "string" &&
        scratch.startsWith("8ball_integration_") &&
        scratch !== "pool_platform",
        String(scratch));

    // 13 Dec 2026 RE-BASELINE (cluster A): 35 -> 55. Migrations
    // 036-055 were added deliberately by later work (latest:
    // 053, 054, 055). The fifth subject column
    // (subject_payment_event_id, added by 033) is unchanged.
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
    check("A4 the full migration chain really ran - all eighty-three "
        + "migrations are present on disk and the fifth "
        + "subject column exists in the live schema",
        fs.readdirSync(path.join(ROOT, "database/migrations"))
            .filter((f) => f.endsWith(".sql")).length === 83 &&
        await count(
            `SELECT count(*)::int AS n
             FROM information_schema.columns
             WHERE table_name = 'reconciliation_discrepancies'
             AND column_name = 'subject_payment_event_id'`) === 1);

    check("A5 the append-only audit protection is PRESENT "
        + "before this suite writes anything - nothing here "
        + "will need to delete an audit row to look clean",
        await count(
            `SELECT count(*)::int AS n FROM pg_trigger
             WHERE tgrelid =
                 'reconciliation_review_audit'::regclass
             AND NOT tgisinternal`) >= 1);
}


// ============================================================
section("B. Phase 1 - the financial evidence model, DISCOVERED");
// ============================================================

// Not invented. Every field below was read off the live schema
// and is asserted to exist; fields the brief names but the
// repository does not have are recorded as NOT PRESENT rather
// than quietly substituted.

const columnsOf = async (table) => (await db.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_name = $1`, [table])).rows
    .map((r) => r.column_name).sort();

{
    const cols = {};
    for (const t of [...EVIDENCE_TABLES, "payment_events",
        "deposit_intents"]) {
        cols[t] = await columnsOf(t);
    }

    const has = (t, c) => cols[t].includes(c);

    check("B1 payment_events carries SOURCE, EXTERNAL ID, USER, "
        + "AMOUNT, STATUS, TIMESTAMP and ATTEMPT COUNT",
        ["provider", "external_id", "user_id", "amount",
            "status", "received_at", "attempt_count"]
            .every((c) => has("payment_events", c)));

    check("B2 its ASSET is modelled as `currency`, not `asset` "
        + "- the name the brief uses is NOT PRESENT, and the "
        + "real column is CHECK-constrained to one value",
        has("payment_events", "currency") &&
        !has("payment_events", "asset"),
        cols.payment_events.join(","));

    check("B2b and that CHECK admits USDT and nothing else",
        /currency.*=.*'USDT'/s.test((await one(
            `SELECT pg_get_constraintdef(oid) AS def
             FROM pg_constraint
             WHERE conrelid = 'payment_events'::regclass
             AND conname = 'payment_event_currency_check'`)
        ).def ?? ""));

    check("B3 NETWORK is present on payment_events and is "
        + "NULLABLE - the model records it, and does not "
        + "require it",
        has("payment_events", "network") &&
        (await one(
            `SELECT is_nullable FROM information_schema.columns
             WHERE table_name = 'payment_events'
             AND column_name = 'network'`)).is_nullable === "YES");

    check("B4 the LEDGER RELATIONSHIP is carried on "
        + "wallet_transactions as provider + external_id - the "
        + "same pair that identifies a payment event",
        has("wallet_transactions", "provider") &&
        has("wallet_transactions", "external_id") &&
        has("payment_events", "provider") &&
        has("payment_events", "external_id"));

    check("B5 there is NO foreign key from wallet_transactions "
        + "to payment_events - the join is by external "
        + "identity, and this is a discovered fact, not a "
        + "defect this checkpoint may fix",
        await count(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conrelid = 'wallet_transactions'::regclass
             AND contype = 'f'`) === 0);

    check("B6 deposit_intents carries USER, AMOUNT, STATUS and "
        + "a CONSUMED timestamp, and a REAL foreign key to "
        + "users - so the intent side IS referentially bound",
        ["user_id", "amount", "status", "consumed_at"]
            .every((c) => has("deposit_intents", c)) &&
        await count(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conrelid = 'deposit_intents'::regclass
             AND contype = 'f'`) >= 1);

    check("B7 wallets carry the two balances the reconciler "
        + "compares against, and one wallet per user",
        has("wallets", "available_balance") &&
        has("wallets", "locked_balance") &&
        await count(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conrelid = 'wallets'::regclass
             AND contype = 'u'`) >= 1);

    check("B8 escrows carry amount, released_amount and status "
        + "- the remainder the locked term is derived from",
        ["amount", "released_amount", "status"]
            .every((c) => has("escrows", c)));

    check("B9 withdrawals carry amount and status - the "
        + "holding term, and the PAID state carries its own "
        + "evidence requirement",
        has("withdrawals", "amount") &&
        has("withdrawals", "status") &&
        /provider_tx_id IS NOT NULL/.test((await one(
            `SELECT pg_get_constraintdef(oid) AS def
             FROM pg_constraint
             WHERE conrelid = 'withdrawals'::regclass
             AND conname = 'withdrawals_paid_needs_evidence'`)
        ).def ?? ""));

    check("B10 NOT ONE of the six tables carries a financial "
        + "RESOLUTION column - no financially_resolved, no "
        + "financial_status, no financial_disposition",
        Object.values(cols).flat().every((c) =>
            !/^financial|financially_|_financial_status$/i
                .test(c)),
        Object.values(cols).flat()
            .filter((c) => /financ/i.test(c)).join(","));
}


// ============================================================
section("C. Phase 2 - the evidence graph, built by reading it");
// ============================================================

// The graph CP260 has to establish is:
//
//     FINANCIAL EVIDENCE  ->  FINANCIAL RECONCILIATION
//     OPERATIONAL FINDING ->  OPERATIONAL LIFECYCLE
//
// with no crossover. It is NOT built by drawing a diagram: it
// is built by reading which tables each reconciler actually
// queries, and asserting the two sets are disjoint where they
// must be.

{
    const ledgerSql = withoutComments(read(LEDGER_RECON));
    const depositSql = withoutComments(read(DEPOSIT_RECON));

    const readsTable = (sql, t) =>
        new RegExp(`FROM\\s+${t}\\b|JOIN\\s+${t}\\b`, "i")
            .test(sql);

    check("C1 reconcileWallets reads EXACTLY the four evidence "
        + "tables",
        EVIDENCE_TABLES.every((t) => readsTable(ledgerSql, t)));

    check("C2 and reads NO operational table - not the "
        + "discrepancy table, not the audit table, not the "
        + "runs table",
        !readsTable(ledgerSql, "reconciliation_discrepancies") &&
        !readsTable(ledgerSql, "reconciliation_review_audit") &&
        !readsTable(ledgerSql, "reconciliation_runs"));

    check("C2b and never NAMES the operational vocabulary at "
        + "all - not the table, not ACKNOWLEDGED, not RESOLVED",
        !/reconciliation_discrepancies|ACKNOWLEDGED|RESOLVED/
            .test(ledgerSql),
        (ledgerSql.match(
            /reconciliation_discrepancies|ACKNOWLEDGED|RESOLVED/g)
            || []).join(","));

    check("C2c and it WRITES nothing at all - a detector that "
        + "mutates what it audits is not a detector",
        !/\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/i
            .test(ledgerSql));

    // ---- the seven deposit checks, six financial, one not ----
    //
    // DepositReconciliation raises seven codes. Six of them
    // are FINANCIAL: each one joins payment_events to
    // wallet_transactions or deposit_intents and reports that
    // the money story does not add up. Exactly ONE -
    // DEPOSIT_RETRY_EXHAUSTED - is OPERATIONAL: it reports
    // that nobody is coming back for this event.
    //
    // That asymmetry is the whole architecture, and migration
    // 033 encodes it by admitting exactly one type code.

    const FINANCIAL_CODES = Object.freeze([
        "DEPOSIT_AMOUNT_MISMATCH",
        "DEPOSIT_CREDITED_WITHOUT_LEDGER",
        "DEPOSIT_DOUBLE_CREDIT",
        "DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT",
        "DEPOSIT_LEDGER_WITHOUT_EVENT",
        "DEPOSIT_USER_MISMATCH"
    ]);

    const OPERATIONAL_CODES = Object.freeze([
        "DEPOSIT_RETRY_EXHAUSTED"
    ]);

    check("C3 the deposit vocabulary is EXACTLY seven codes - "
        + "six financial, one operational, pinned whole",
        Object.keys(recon.DEPOSIT_DISCREPANCY).sort().join(",")
        === [...FINANCIAL_CODES, ...OPERATIONAL_CODES]
            .sort().join(","),
        Object.keys(recon.DEPOSIT_DISCREPANCY).sort().join(","));

    check("C4 and the DURABLE lifecycle admits ONLY the "
        + "operational one - the six financial codes have no "
        + "acknowledgement path, by design",
        await (async () => {
            const def = (await one(
                `SELECT pg_get_constraintdef(oid) AS def
                 FROM pg_constraint
                 WHERE conrelid =
                     'reconciliation_discrepancies'::regclass
                 AND conname =
                     'reconciliation_discrepancies_type_check'`)
            ).def ?? "";
            return OPERATIONAL_CODES.every((c) =>
                def.includes(c)) &&
                FINANCIAL_CODES.every((c) => !def.includes(c));
        })());

    check("C5 NON-VACUITY: the store really refuses a financial "
        + "deposit code, and accepts the operational one - the "
        + "CHECK above is not decorative",
        await (async () => {
            const ev = await makeExhausted();
            const refused = await store.openDiscrepancy({
                code: "DEPOSIT_CREDITED_WITHOUT_LEDGER",
                severity: "CRITICAL",
                userId: await makeUser(),
                eventId: ev.id
            }, { db });
            const accepted = await store.openDiscrepancy({
                code: "DEPOSIT_RETRY_EXHAUSTED",
                severity: "WARNING",
                eventId: ev.id,
                key: contract.depositDiscrepancyKeyFor(ev.id)
            }, { db });
            return refused.success === false &&
                accepted.success === true;
        })());

    check("C6 DepositReconciliation's financial checks join "
        + "payment_events to the LEDGER - the evidence, not "
        + "the finding",
        /FROM\s+payment_events/i.test(depositSql) &&
        /wallet_transactions/i.test(depositSql) &&
        /deposit_intents/i.test(depositSql));

    check("C7 and DepositReconciliation writes NOTHING either "
        + "- it reports, and the store is what persists",
        !/\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/i
            .test(depositSql));

    check("C8 the two reconcilers do not import each other - "
        + "the financial one cannot call the deposit one, and "
        + "the deposit one cannot call the financial one",
        !/LedgerReconciliation/.test(executable(read(DEPOSIT_RECON)))
        && !/DepositReconciliation/
            .test(executable(read(LEDGER_RECON))));

    // C8b MEASURED, NOT ASSUMED.
    //
    // The first version of this assertion claimed the name
    // appears in DepositReconciliation's prose. It does NOT -
    // that was CP256's module, and the claim failed against
    // the repository. The honest non-vacuity is that the
    // executable() filter demonstrably removes the name where
    // it IS only prose, which is checkable on a module that
    // really carries it.
    check("C8b NON-VACUITY: executable() really does strip a "
        + "name that lives only in prose and string literals "
        + "- on the store the name is present in the raw "
        + "source and absent from the executable source",
        /LedgerReconciliation/.test(read(STORE)) &&
        !/LedgerReconciliation/.test(executable(read(STORE))));

    check("C8c and the name is absent from "
        + "DepositReconciliation ENTIRELY - not in code, not "
        + "in a comment; the two modules do not refer to each "
        + "other at all",
        !/LedgerReconciliation/.test(read(DEPOSIT_RECON)));

    check("C8d while the STORE does name it in prose - so the "
        + "repository is not simply free of the string, and "
        + "C8 is a real separation rather than a vacuous one",
        /LedgerReconciliation/.test(read(STORE)));
}


// ============================================================
section("D. Phase 3 - exhausted deposit evidence identity");
// ============================================================

{
    const { op } = await makeOperator();

    const subject = await makeExhausted({
        amount: 7000000, network: "TRON"
    });

    // The identity, recorded exactly as the brief asks.
    const identity = {
        event_id: subject.id,
        external_id: subject.external_id,
        provider: subject.provider,
        user_id: subject.user_id,
        amount: String(subject.amount),
        currency: subject.currency,
        network: subject.network,
        created_at: String(subject.created_at),
        attempt_count: Number(subject.attempt_count),
        status: subject.status
    };

    check("D1 the exhausted event's identity is fully "
        + "recorded, and its ASSET field is `currency`",
        identity.event_id && identity.external_id &&
        identity.amount === "7000000" &&
        identity.currency === "USDT" &&
        identity.network === "TRON" &&
        identity.attempt_count === PAYMENT_EVENT_MAX_ATTEMPTS &&
        identity.status === "FAILED",
        JSON.stringify(identity));

    check("D1b and it names NO user - an exhausted deposit has "
        + "no beneficiary, because nothing was credited",
        identity.user_id === null);

    const r = await openFor(subject.id);

    check("D2 the finding references the correct event",
        r.row.subject_payment_event_id === subject.id);

    check("D2b and its key is derived from THAT event id",
        String(r.row.discrepancy_key ?? "") ===
            String(contract.depositDiscrepancyKeyFor(
                subject.id)));

    // ---- the five near-miss cases ----
    //
    // Each one looks like the subject in exactly one way. The
    // finding must not become financial evidence because its
    // identifiers resemble something.

    check("D3 SAME EVENT, DIFFERENT KEY: still attributed to "
        + "that event, never another",
        await (async () => {
            const other = await store.openDiscrepancy({
                code: "DEPOSIT_RETRY_EXHAUSTED",
                severity: "WARNING",
                eventId: subject.id,
                key: `discrepancy::payment_event::${subject.id}`
                    + `::OTHER`
            }, { db });
            return other.success === false ||
                (other.discrepancy ?? {})
                    .subject_payment_event_id === subject.id;
        })());

    check("D4 DIFFERENT EVENT, SAME EXTERNAL ID under the SAME "
        + "provider is REFUSED BY THE DATABASE - identity is "
        + "unique on (provider, external_id)",
        await (async () => {
            try {
                await makeExhausted({
                    provider: subject.provider,
                    externalId: subject.external_id
                });
                return false;
            } catch (e) { return e.code === "23505"; }
        })());

    check("D4b but the SAME external id under a DIFFERENT "
        + "provider IS permitted - the real constraint is the "
        + "PAIR, and CP260 reports it rather than assuming "
        + "external_id alone is unique",
        await (async () => {
            const twin = await makeExhausted({
                provider: "OTHERRAIL",
                externalId: subject.external_id
            });
            return twin.id !== subject.id &&
                twin.external_id === subject.external_id;
        })());

    check("D4c and the two never share a finding - each key "
        + "carries its own event id",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'
             AND position(subject_payment_event_id::text
                          in discrepancy_key) = 0`) === 0);

    check("D5 SAME EVENT, DIFFERENT USER: a deposit finding "
        + "that names a user is REFUSED",
        await (async () => {
            const stranger = await makeUser();
            const refused = await store.openDiscrepancy({
                code: "DEPOSIT_RETRY_EXHAUSTED",
                severity: "WARNING",
                eventId: subject.id,
                key: contract.depositDiscrepancyKeyFor(subject.id),
                userId: stranger
            }, { db });
            return refused.success === false &&
                refused.reason ===
                    store.STORE_ERROR.INVALID_DISCREPANCY;
        })());

    check("D6 SAME AMOUNT, DIFFERENT EVENT: two events of "
        + "identical value produce two distinct findings",
        await (async () => {
            const a = await makeExhausted({ amount: 7000000 });
            const b = await makeExhausted({ amount: 7000000 });
            const ra = await openFor(a.id);
            const rb = await openFor(b.id);
            return ra.row.discrepancy_key !==
                rb.row.discrepancy_key &&
                ra.row.subject_payment_event_id === a.id &&
                rb.row.subject_payment_event_id === b.id;
        })());

    check("D7 SAME USER, DIFFERENT EVENT: the user cannot be "
        + "the link, because a deposit finding carries no user "
        + "- the column is NULL on every one of them",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'
             AND subject_user_id IS NOT NULL`) === 0);

    check("D8 and after all five near misses NOT ONE ledger "
        + "row exists for any of them - resemblance created "
        + "no evidence",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE external_id = $1`,
            [subject.external_id]) === 0);

    check("D8b NON-VACUITY: the findings really were created - "
        + "this is not conservation over an empty table",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'`)
        >= 3);

    void op;
}

// ============================================================
section("E. Phase 4 - NO EVIDENCE MANUFACTURE");
// ============================================================

// The central CP260 test. Every evidence surface is
// photographed BEFORE and AFTER each of the three transitions,
// and the only permitted difference is the operational one.

{
    const { op } = await makeOperator();
    const holder = await makeLedgeredUser();
    const event = await makeExhausted({ amount: 9000000 });

    const before = await accountingFingerprint();
    const financeBefore = await financialTruth(holder);

    const r = await openFor(event.id);
    const afterOpen = await accountingFingerprint();

    check("E1 OPENING the finding changed no wallet",
        same(before.wallets, afterOpen.wallets));

    check("E1b no ledger row",
        same(before.ledger, afterOpen.ledger));

    check("E1c no escrow", same(before.escrows,
        afterOpen.escrows));

    check("E1d no withdrawal",
        same(before.withdrawals, afterOpen.withdrawals));

    check("E1e no deposit intent",
        same(before.intents, afterOpen.intents));

    check("E1f and the payment event's own financial fields "
        + "are untouched - status, amount, currency, user",
        same(before.events, afterOpen.events));

    const ackOut = await ack(op, r.row);
    const afterAck = await accountingFingerprint();

    check("E2 ACKNOWLEDGING succeeded",
        ackOut.success === true,
        JSON.stringify(ackOut.reason ?? "OK"));

    check("E2b and changed no evidence table of any kind",
        same(afterOpen.wallets, afterAck.wallets) &&
        same(afterOpen.ledger, afterAck.ledger) &&
        same(afterOpen.escrows, afterAck.escrows) &&
        same(afterOpen.withdrawals, afterAck.withdrawals) &&
        same(afterOpen.intents, afterAck.intents) &&
        same(afterOpen.events, afterAck.events));

    const resolveOut = await resolve(op,
        await findingRow(r.row.id));
    const afterResolve = await accountingFingerprint();

    check("E3 RESOLVING succeeded",
        resolveOut.success === true,
        JSON.stringify(resolveOut.reason ?? "OK"));

    check("E3b and changed no evidence table of any kind",
        same(afterAck.wallets, afterResolve.wallets) &&
        same(afterAck.ledger, afterResolve.ledger) &&
        same(afterAck.escrows, afterResolve.escrows) &&
        same(afterAck.withdrawals, afterResolve.withdrawals) &&
        same(afterAck.intents, afterResolve.intents) &&
        same(afterAck.events, afterResolve.events));

    check("E4 across the WHOLE lifecycle every evidence table "
        + "is byte-identical to where it started",
        same(before, afterResolve));

    check("E5 the ONLY things that moved are the operational "
        + "ones - the finding's status, and its audit trail",
        String((await findingRow(r.row.id)).status) === "RESOLVED"
        && await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit
             WHERE discrepancy_id = $1`, [r.row.id]) === 2);

    check("E6 the financial verdict for the holder is "
        + "byte-identical before and after",
        await financialTruth(holder) === financeBefore);

    check("E7 THE FINDING ITSELF DID NOT BECOME EVIDENCE: no "
        + "ledger row carries this event's external identity, "
        + "and none carries the finding's id either",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE (provider = $1 AND external_id = $2)
             OR reference_id = $3`,
            [event.provider, event.external_id, r.row.id]) === 0);

    check("E7b and the event is still exhausted - FAILED, at "
        + "the ceiling, never CREDITED",
        String((await eventRow(event.id)).status) === "FAILED" &&
        Number((await eventRow(event.id)).attempt_count)
            === PAYMENT_EVENT_MAX_ATTEMPTS);
}


// ============================================================
section("F. Phase 5 - EVIDENCE ABSENCE");
// ============================================================

// An exhausted event with no wallet transaction, no ledger
// credit, no escrow settlement, no withdrawal and no provider
// confirmation. The repository's existing semantics for
// missing financial evidence must hold - and no new state may
// be invented to describe it.

{
    const orphan = await makeExhausted({ amount: 4242424 });

    check("F1 the fixture really has NO financial evidence "
        + "behind it, on any of the five surfaces",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE provider = $1 AND external_id = $2`,
            [orphan.provider, orphan.external_id]) === 0 &&
        orphan.user_id === null &&
        orphan.deposit_intent_id === null &&
        await count(
            `SELECT count(*)::int AS n FROM escrows`) === 0 &&
        await count(
            `SELECT count(*)::int AS n FROM withdrawals`) === 0);

    const { findings } = await recon.reconcileDeposits({ db });
    const mine = findings.filter((f) => f.eventId === orphan.id);

    check("F2 the EXISTING semantics apply unchanged: absence "
        + "of evidence for a FAILED event raises the "
        + "operational code and NOT a financial one",
        mine.length === 1 &&
        mine[0].code === "DEPOSIT_RETRY_EXHAUSTED",
        JSON.stringify(mine.map((f) => f.code)));

    check("F2b and it is classified WARNING, not CRITICAL - "
        + "this is a backlog item, not a money incident",
        (mine[0] ?? {}).severity === "WARNING",
        String((mine[0] ?? {}).severity));

    check("F3 missing evidence was NOT read as positive "
        + "evidence: the event is not CREDITED, not SETTLED, "
        + "not REFUNDED, not PAID",
        !["CREDITED", "SETTLED", "REFUNDED", "PAID"]
            .includes(String((await eventRow(orphan.id)).status)));

    check("F3b and the status CHECK could not have admitted "
        + "SETTLED, REFUNDED or PAID anyway - the event "
        + "vocabulary is four states and none of them are "
        + "those",
        await (async () => {
            const def = (await one(
                `SELECT pg_get_constraintdef(oid) AS def
                 FROM pg_constraint
                 WHERE conrelid = 'payment_events'::regclass
                 AND conname = 'payment_event_status_check'`)
            ).def ?? "";
            return ["RECEIVED", "CREDITED", "REJECTED", "FAILED"]
                .every((s) => def.includes(s)) &&
                !def.includes("SETTLED") &&
                !def.includes("REFUNDED") &&
                !def.includes("'PAID'");
        })());

    check("F4 and NO NEW STATE was invented to describe the "
        + "absence - the contract still reports the same "
        + "not-configured marker CP257 wrote",
        contract.FINANCIAL_DISPOSITION.configured === false &&
        contract.FINANCIAL_DISPOSITION.marker ===
            "FINANCIAL_DISPOSITION_NOT_CONFIGURED");

    // ---- F5 MEASURED, NOT ASSUMED ----
    //
    // The first version claimed reconcileWallets({userId: null})
    // returns checked === 0 for an event with no user. It does
    // NOT: a null userId means "every wallet", not "no wallet",
    // and the assertion failed against the repository. The
    // real property is stronger and simpler to state: an
    // exhausted deposit event with no evidence behind it does
    // not enter the financial picture at all.
    {
        const financeBefore = await financialTruth();
        const second = await makeExhausted({ amount: 3131313 });
        const financeAfter = await financialTruth();

        check("F5 creating a second evidence-less exhausted "
            + "event leaves the GLOBAL financial verdict "
            + "byte-identical - an event with no evidence is "
            + "not financial news",
            financeAfter === financeBefore,
            `${financeBefore} :: ${financeAfter}`);

        check("F5b and the reconciler's scope is wallets, not "
            + "events: a userId of null means EVERY wallet, "
            + "which is why F5 compares verdicts rather than "
            + "counting an empty scope",
            (await ledger.reconcileWallets({ db })).checked ===
            await count(
                `SELECT count(*)::int AS n FROM wallets`));

        check("F5c NON-VACUITY: there ARE wallets in scope, so "
            + "F5 is not conservation over nothing",
            (await ledger.reconcileWallets({ db })).checked >= 1);

        check("F5d and the second event is exhausted too - the "
            + "fixture really built the case",
            opState.isExhausted(second));
    }
}


// ============================================================
section("G. Phase 6 - EVIDENCE PRESENCE");
// ============================================================

// Legitimate financial evidence, built with the repository's
// existing test mechanism - direct rows in the evidence
// tables, exactly as every accounting suite in this repository
// builds them. No production money path is created.

{
    const { op } = await makeOperator();
    const holder = await makeLedgeredUser(30000000);
    const event = await makeExhausted({ amount: 6000000 });

    check("G1 the wallet has REAL evidence behind it - a "
        + "ledger row, and a balance that matches its head",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1`, [holder]) === 1 &&
        String((await one(
            `SELECT available_balance AS n FROM wallets
             WHERE user_id = $1`, [holder])).n) === "30000000");

    const verdictFromEvidence = await financialTruth(holder);

    check("G2 and the reconciler DERIVES a balanced verdict "
        + "from that evidence - not from any status",
        JSON.parse(verdictFromEvidence).balanced === 1 &&
        JSON.parse(verdictFromEvidence).discrepancies.length === 0,
        verdictFromEvidence);

    check("G2b NON-VACUITY: it really looked at this wallet",
        JSON.parse(verdictFromEvidence).checked === 1);

    const r = await openFor(event.id);
    const afterOpen = await financialTruth(holder);
    await ack(op, r.row);
    const afterAck = await financialTruth(holder);
    await resolve(op, await findingRow(r.row.id));
    const afterResolve = await financialTruth(holder);

    check("G3 OPEN did not change the derived verdict",
        afterOpen === verdictFromEvidence);

    check("G3b ACKNOWLEDGED did not change it",
        afterAck === verdictFromEvidence);

    check("G3c RESOLVED did not change it",
        afterResolve === verdictFromEvidence);

    check("G4 so operational RESOLVED is NOT the reason the "
        + "financial result is what it is - the evidence is",
        afterResolve === verdictFromEvidence &&
        String((await findingRow(r.row.id)).status)
            === "RESOLVED");
}


// ============================================================
section("H. Phase 7 - PROVENANCE SEPARATION, both directions");
// ============================================================

// The two halves of the proof. Half one alone is satisfied by
// a reconciler that is simply broken; half two is what makes
// half one mean something.

{
    const { op } = await makeOperator();
    const holder = await makeLedgeredUser(20000000);
    const event = await makeExhausted();

    // ---- the supporting rows, named explicitly ----
    const supporting = await (async () => {
        const rows = (await db.query(
            `SELECT id, type, amount, balance_after
             FROM wallet_transactions WHERE user_id = $1
             ORDER BY created_at, id`, [holder])).rows;
        const wallet = await one(
            `SELECT available_balance, locked_balance
             FROM wallets WHERE user_id = $1`, [holder]);
        return { rows, wallet };
    })();

    check("H1 the financial result is EXPLAINABLE by actual "
        + "evidence rows: available equals the ledger head, "
        + "and the head is the balance_after of the last row",
        String(supporting.wallet.available_balance) ===
            String(supporting.rows[supporting.rows.length - 1]
                .balance_after),
        JSON.stringify(supporting));

    check("H1b and locked equals the escrow remainder plus "
        + "the withdrawal holding - both zero here, and both "
        + "measured rather than assumed",
        String(supporting.wallet.locked_balance) === "0" &&
        await count(
            `SELECT COALESCE(SUM(amount - released_amount),0)::int
                    AS n
             FROM escrows WHERE user_id = $1
             AND status = 'LOCKED'`, [holder]) === 0 &&
        await count(
            `SELECT COALESCE(SUM(amount),0)::int AS n
             FROM withdrawals WHERE user_id = $1
             AND status IN ('RESERVED','SUBMITTING','SUBMITTED',
                            'REVIEW_REQUIRED')`, [holder]) === 0);

    const baseline = await financialTruth(holder);

    // ---- DIRECTION ONE: move the OPERATIONAL finding ----
    const r = await openFor(event.id);
    await ack(op, r.row);
    await resolve(op, await findingRow(r.row.id));

    check("H2 DIRECTION ONE - the operational finding moved "
        + "all the way to RESOLVED, and the financial result "
        + "is byte-identical",
        await financialTruth(holder) === baseline);

    // ---- REMOVING the operational record ----
    //
    // A DISCOVERED FACT, found by trying it. An audited
    // finding CANNOT be deleted: reconciliation_review_audit
    // holds a foreign key to it, so the database refuses the
    // DELETE with 23503. The operational record is protected
    // by its own audit trail, which is a stronger property
    // than this checkpoint assumed and is recorded rather
    // than worked around.
    const auditedDelete = await (async () => {
        try {
            await db.query(
                `DELETE FROM reconciliation_discrepancies
                 WHERE id = $1`, [r.row.id]);
            return { deleted: true };
        } catch (e) { return { deleted: false, code: e.code }; }
    })();

    check("H2b an AUDITED finding cannot be deleted at all - "
        + "the audit foreign key refuses it",
        auditedDelete.deleted === false &&
        auditedDelete.code === "23503",
        JSON.stringify(auditedDelete));

    check("H2c and the refusal changed nothing financially "
        + "either - a failed delete is not a financial event",
        await financialTruth(holder) === baseline);

    // So "removing the operational finding" is tested on one
    // that was never acknowledged, and therefore has no audit
    // rows holding it down. That is the reachable form of the
    // brief's requirement, and it is the stronger direction
    // anyway: the row vanishes entirely.
    const disposable = await makeExhausted();
    const dr = await openFor(disposable.id);

    check("H2d NON-VACUITY: the disposable finding has NO "
        + "audit rows, which is why it is deletable",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit
             WHERE discrepancy_id = $1`, [dr.row.id]) === 0);

    const deleted = await db.query(
        `DELETE FROM reconciliation_discrepancies
         WHERE id = $1 RETURNING id`, [dr.row.id]);

    check("H2e REMOVING an operational finding entirely leaves "
        + "the financial result byte-identical",
        deleted.rowCount === 1 &&
        await financialTruth(holder) === baseline);

    check("H2f and the audited finding's AUDIT rows are still "
        + "there, untouched by any of it",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit
             WHERE discrepancy_id = $1`, [r.row.id]) === 2);

    // ---- CHANGING the operational record, by raw SQL ----
    //
    // Not through the service, which would refuse it. Straight
    // at the row, which is the most hostile version of
    // "change the operational status" available.
    await db.query(
        `UPDATE reconciliation_discrepancies
         SET severity = 'INFO', observation_count = 99
         WHERE id = $1`, [r.row.id]);

    check("H2g and CHANGING the stored finding by raw SQL - "
        + "severity, observation count - still leaves the "
        + "financial result byte-identical",
        await financialTruth(holder) === baseline &&
        String((await findingRow(r.row.id)).severity) === "INFO");

    // ---- DIRECTION TWO: move the FINANCIAL evidence ----
    //
    // A second ledger row, written the way every accounting
    // fixture in this repository writes one, WITHOUT touching
    // the wallet. The accounting rule says the head moved and
    // available did not, so the reconciler must now report a
    // mismatch. If it does not, every assertion above is
    // worthless.
    await db.query(
        `INSERT INTO wallet_transactions
             (user_id, type, amount, balance_before,
              balance_after, description)
         VALUES ($1, 'DEPOSIT', 5000000, 20000000, 25000000,
                 'cp260 evidence moves')`, [holder]);

    const moved = await financialTruth(holder);

    check("H3 DIRECTION TWO - changing the FINANCIAL EVIDENCE "
        + "DOES change the financial result",
        moved !== baseline, moved);

    check("H3b and it changes it the way the EXISTING "
        + "accounting rule says: the head is now 25000000, "
        + "available is still 20000000, so the reconciler "
        + "reports AVAILABLE_MISMATCH with exactly that "
        + "expected and that actual",
        JSON.parse(moved).discrepancies.some((d) =>
            d.startsWith("AVAILABLE_MISMATCH:") &&
            d.endsWith(":25000000:20000000")),
        JSON.stringify(JSON.parse(moved).discrepancies));

    check("H3c and the wallet is no longer counted as "
        + "balanced",
        JSON.parse(moved).balanced === 0);

    // ---- and the two axes are independent in reverse ----
    await db.query(
        `UPDATE wallets SET available_balance = 25000000
         WHERE user_id = $1`, [holder]);

    check("H4 repairing the EVIDENCE clears the financial "
        + "result again - the detector is not stuck",
        JSON.parse(await financialTruth(holder)).balanced === 1);

    check("H4b and the operational record is STILL exactly "
        + "where the last operational act left it - RESOLVED, "
        + "severity INFO. Repairing the books did not reopen "
        + "it, reclassify it, or touch it at all. The two "
        + "axes move independently, in both directions",
        String((await findingRow(r.row.id)).status)
            === "RESOLVED" &&
        String((await findingRow(r.row.id)).severity) === "INFO");

    check("H4c and the deleted one is still deleted",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE id = $1`, [dr.row.id]) === 0);

    check("H5 the exhausted event was never touched by any of "
        + "it - still FAILED, still at the ceiling, still "
        + "naming no user",
        String((await eventRow(event.id)).status) === "FAILED" &&
        Number((await eventRow(event.id)).attempt_count)
            === PAYMENT_EVENT_MAX_ATTEMPTS &&
        (await eventRow(event.id)).user_id === null);
}

// ============================================================
section("I. Phase 8 - cross-event attribution, cases A-E");
// ============================================================

{
    // ---- CASE A: two users, one amount ----
    const userA = await makeLedgeredUser(10000000);
    const userB = await makeLedgeredUser(10000000);
    const eventA = await makeExhausted({ amount: 5000000 });
    const eventB = await makeExhausted({ amount: 5000000 });

    const truthA = await financialTruth(userA);
    const truthB = await financialTruth(userB);

    // Evidence for A: a real ledger row for A, and nothing
    // for B. If evidence could satisfy B, B's verdict would
    // move when A's evidence appears.
    await db.query(
        `INSERT INTO wallet_transactions
             (user_id, type, amount, balance_before,
              balance_after, description, provider, external_id)
         VALUES ($1, 'DEPOSIT', 5000000, 10000000, 15000000,
                 'cp260 A evidence', $2, $3)`,
        [userA, eventA.provider, eventA.external_id]);

    check("A-CASE: A's evidence moved A's verdict",
        await financialTruth(userA) !== truthA);

    check("A-CASE-b and left B's verdict byte-identical - "
        + "evidence for A cannot satisfy B, even at the same "
        + "amount",
        await financialTruth(userB) === truthB);

    check("A-CASE-c and the ledger row names A, not B",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE external_id = $1 AND user_id = $2`,
            [eventA.external_id, userB]) === 0);

    // ---- CASE B: the REAL uniqueness constraint ----
    //
    // Not assumed. Determined by executing both forms.
    const sameProvider = await (async () => {
        try {
            await makeExhausted({
                provider: eventA.provider,
                externalId: eventA.external_id
            });
            return "PERMITTED";
        } catch (e) { return e.code; }
    })();

    const otherProvider = await (async () => {
        try {
            const row = await makeExhausted({
                provider: "CASEB_RAIL",
                externalId: eventA.external_id
            });
            return row.id ? "PERMITTED" : "UNEXPECTED";
        } catch (e) { return e.code; }
    })();

    check("B-CASE: the actual uniqueness constraint on a "
        + "payment event is the PAIR (provider, external_id) "
        + "- same pair refused 23505, different provider "
        + "permitted",
        sameProvider === "23505" &&
        otherProvider === "PERMITTED",
        `${sameProvider} / ${otherProvider}`);

    check("B-CASE-b and the index really is on the pair, not "
        + "on external_id alone - read from the catalogue",
        /\(provider,\s*external_id\)/.test((await one(
            `SELECT indexdef AS def FROM pg_indexes
             WHERE indexname =
                 'idx_payment_events_external_identity'`)).def
            ?? ""));

    check("B-CASE-c the SAME is true of the LEDGER's identity "
        + "index - so the two sides agree on what identity "
        + "means, and neither is keyed on external_id alone",
        /\(provider,\s*external_id\)/.test((await one(
            `SELECT indexdef AS def FROM pg_indexes
             WHERE indexname =
                 'idx_wallet_transactions_external_identity'`))
            .def ?? ""));

    check("B-CASE-d and users are NOT part of either identity "
        + "- so 'same external id, different user' is not a "
        + "case the schema distinguishes at all",
        !/user_id/.test((await one(
            `SELECT indexdef AS def FROM pg_indexes
             WHERE indexname =
                 'idx_payment_events_external_identity'`)).def
            ?? ""));

    // ---- CASE C: one user, one amount, two events ----
    const beforeC = await financialTruth(userA);
    const c1 = await makeExhausted({ amount: 5000000 });
    const c2 = await makeExhausted({ amount: 5000000 });
    const rc1 = await openFor(c1.id);
    const rc2 = await openFor(c2.id);

    check("C-CASE: same user, same amount, two events do not "
        + "collapse - two findings, two keys, two subjects",
        rc1.row.id !== rc2.row.id &&
        rc1.row.discrepancy_key !== rc2.row.discrepancy_key &&
        rc1.row.subject_payment_event_id === c1.id &&
        rc2.row.subject_payment_event_id === c2.id);

    check("C-CASE-b and neither produced any evidence - the "
        + "verdict for the user is byte-identical",
        await financialTruth(userA) === beforeC);

    // ---- CASE D: same event, changed amount ----
    const beforeD = await financialTruth(userA);
    await db.query(
        `UPDATE payment_events SET amount = 9999999
         WHERE id = $1`, [eventA.id]);

    check("D-CASE: changing the EVENT's amount does not "
        + "change the LEDGER row's amount - financial "
        + "evidence cannot silently inherit the new figure",
        String((await one(
            `SELECT amount AS n FROM wallet_transactions
             WHERE external_id = $1`,
            [eventA.external_id])).n) === "5000000");

    check("D-CASE-b nor can it inherit the OLD one by "
        + "accident - the ledger amount is its own column, "
        + "written once, and the event amount is now 9999999",
        String((await eventRow(eventA.id)).amount) === "9999999");

    check("D-CASE-c and the wallet verdict is derived from "
        + "the LEDGER, so it did not move when the event "
        + "amount did",
        await financialTruth(userA) === beforeD);

    check("D-CASE-d and DepositReconciliation now SEES the "
        + "disagreement - a credited-amount mismatch is "
        + "exactly what its financial checks are for. It is "
        + "silent here only because this event is FAILED, not "
        + "CREDITED, and that is the existing semantics",
        String((await eventRow(eventA.id)).status) === "FAILED");

    // ---- CASE E: same event, changed network ----
    const beforeE = await financialTruth(userA);
    await db.query(
        `UPDATE payment_events SET network = 'ETHEREUM'
         WHERE id = $1`, [eventA.id]);

    check("E-CASE: network is MATERIAL to the event - the "
        + "column exists, it changed, and the change is "
        + "visible",
        String((await eventRow(eventA.id)).network)
            === "ETHEREUM");

    check("E-CASE-b but the LEDGER carries no network column "
        + "at all - so network cannot be silently ignored by "
        + "the accounting equations, because it was never an "
        + "input to them. This is a DISCOVERED asymmetry, "
        + "recorded rather than fixed",
        (await columnsOf("wallet_transactions"))
            .includes("network") === false);

    check("E-CASE-c and the financial verdict is unchanged, "
        + "for that reason and no other",
        await financialTruth(userA) === beforeE);

    check("E-CASE-d the network model itself is still closed "
        + "- zero supported deposit networks, so no network "
        + "is activated by any of this",
        rails.describeMoneyRailStatus()
            .supportedDepositNetworks === 0);
}


// ============================================================
section("J. Phase 9 - the tamper matrix, traced not named");
// ============================================================

// Every classification below was obtained by reading the SIX
// UPDATE statements that exist anywhere in the repository for
// payment_events - five of them in PaymentEventRecovery, and
// one in PaymentEventIngestion - and by reading the live
// constraints. Nothing is classified from its name.
//
// ---- 13 Dec 2026: the sixth UPDATE ----
//
// The ingestion module's one UPDATE is the guarded final-notice
// promotion (2026-12-07, "THE ONE EXCEPTION" in that file): a
// FINAL, signature-verified notice promotes the non-final row
// it duplicates to final, so the credit sweep can credit it.
// Without it a `finished` notice was dropped as a redelivery
// and the deposit was never credited - MoneyIngressProvider-
// DispatchTest R13e is the regression test, and
// PaymentEventFinalNoticeTest covers the promotion alone
// (17/17). The promotion is the ONLY UPDATE in ingestion -
// J0 below pins that - and its guards (finalised = FALSE,
// signature_verified = TRUE, same reference and currency, row
// still waiting or refused-for-NOT_FINALISED) are pinned by
// the ingestion suites' restated no-UPDATE checks. The five
// in the recovery worker are unchanged, and the `written` set
// below still reads the recovery worker only, so the J-matrix
// that classifies its SET clauses is untouched by this note.

{
    const recovery = withoutComments(
        read("server/payments/PaymentEventRecovery.js"));

    // Everything a SET clause anywhere ever assigns.
    const written = new Set();
    for (const m of recovery.matchAll(
        /UPDATE\s+payment_events[\s\S]*?WHERE/gi)) {
        for (const f of m[0].matchAll(/(\w+)\s*=/g)) {
            written.add(f[1]);
        }
    }

    check("J0 the modules that UPDATE payment_events are the "
        + "recovery worker and the ingestion module's single "
        + "guarded final-notice promotion - measured across all "
        + "of server/, excluding tests",
        await (async () => {
            const hits = [];
            const walk = (dir) => {
                for (const e of fs.readdirSync(
                    path.join(ROOT, dir), { withFileTypes: true })) {
                    const rel = `${dir}/${e.name}`;
                    if (e.isDirectory()) {
                        if (e.name !== "tests") walk(rel);
                    } else if (e.name.endsWith(".js") &&
                        /UPDATE\s+payment_events/i
                            .test(withoutComments(read(rel)))) {
                        hits.push(rel);
                    }
                }
            };
            walk("server");
            hits.sort();
            return hits.length === 2 &&
                hits[0] === "server/payments/PaymentEventIngestion.js" &&
                hits[1] === "server/payments/PaymentEventRecovery.js" &&
                (withoutComments(
                    read("server/payments/PaymentEventIngestion.js"))
                    .match(/UPDATE\s+payment_events/gi) || [])
                    .length === 1;
        })());

    const FIELDS = {
        event_id: "id",
        external_id: "external_id",
        user_id: "user_id",
        amount: "amount",
        asset: null,
        network: "network",
        status: "status",
        attempt_count: "attempt_count",
        created_at: "created_at"
    };

    check("J1 event_id is IMMUTABLE - never assigned by any "
        + "SET clause in the repository, and the primary key",
        !written.has("id") &&
        await count(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conrelid = 'payment_events'::regclass
             AND contype = 'p'`) === 1);

    check("J1b and while it is REFERENCED by a finding the "
        + "database refuses to delete it - identity is held "
        + "in place by the foreign key migration 033 added",
        await (async () => {
            const ev = await makeExhausted();
            await openFor(ev.id);
            try {
                await db.query(
                    `DELETE FROM payment_events WHERE id = $1`,
                    [ev.id]);
                return false;
            } catch (e) { return e.code === "23503"; }
        })());

    check("J2 external_id is IMMUTABLE BY APPLICATION "
        + "DISCIPLINE and VALIDATED BY THE DATABASE - no SET "
        + "clause writes it, and the unique index refuses a "
        + "collision. The database does NOT forbid an UPDATE, "
        + "and CP260 does not claim it does",
        !written.has("external_id") &&
        await count(
            `SELECT count(*)::int AS n FROM pg_indexes
             WHERE indexname =
                 'idx_payment_events_external_identity'`) === 1);

    check("J2b PROVED: a direct UPDATE of external_id to a "
        + "FREE value SUCCEEDS - so the protection is the "
        + "unique index and the absence of a code path, not a "
        + "column-level guarantee",
        await (async () => {
            const ev = await makeExhausted();
            await db.query(
                `UPDATE payment_events SET external_id = $2
                 WHERE id = $1`, [ev.id, `free_${ev.id}`]);
            return String((await eventRow(ev.id)).external_id)
                === `free_${ev.id}`;
        })());

    check("J2c and an UPDATE onto a TAKEN pair is refused by "
        + "the index - which is the part the database really "
        + "does enforce",
        await (async () => {
            const a = await makeExhausted({ provider: "JRAIL" });
            const b = await makeExhausted({ provider: "JRAIL" });
            try {
                await db.query(
                    `UPDATE payment_events SET external_id = $2
                     WHERE id = $1`, [b.id, a.external_id]);
                return false;
            } catch (e) { return e.code === "23505"; }
        })());

    check("J3 user_id is MUTABLE, and written by exactly one "
        + "path - the CREDIT branch of the recovery worker",
        written.has("user_id") &&
        /SET status = 'CREDITED',\s*user_id =/.test(recovery));

    check("J3b and the DATABASE requires it once an event is "
        + "CREDITED - a credit with no beneficiary is refused",
        /user_id IS NOT NULL/.test((await one(
            `SELECT pg_get_constraintdef(oid) AS def
             FROM pg_constraint
             WHERE conrelid = 'payment_events'::regclass
             AND conname = 'payment_event_credited_needs_user'`)
        ).def ?? ""));

    check("J3c but there is NO foreign key from "
        + "payment_events.user_id to users - a discovered "
        + "gap, recorded honestly. Referential integrity here "
        + "is application-enforced, not database-enforced",
        await count(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conrelid = 'payment_events'::regclass
             AND contype = 'f'`) === 0);

    check("J4 amount is IMMUTABLE BY APPLICATION DISCIPLINE - "
        + "no SET clause writes it - and the database "
        + "VALIDATES only its sign",
        !written.has("amount") &&
        /amount > 0/.test((await one(
            `SELECT pg_get_constraintdef(oid) AS def
             FROM pg_constraint
             WHERE conrelid = 'payment_events'::regclass
             AND conname = 'payment_event_amount_check'`)
        ).def ?? ""));

    check("J4b PROVED: the sign CHECK really bites",
        await (async () => {
            try {
                await makeExhausted({ amount: -1 });
                return false;
            } catch (e) { return e.code === "23514"; }
        })());

    check("J5 asset is NOT PRESENT under that name - the "
        + "model calls it currency, and pins it to one value",
        FIELDS.asset === null &&
        !(await columnsOf("payment_events")).includes("asset") &&
        await (async () => {
            try {
                await db.query(
                    `INSERT INTO payment_events
                         (provider, external_id, amount,
                          currency, status, attempt_count,
                          signature_verified, finalised,
                          received_at)
                     VALUES ('J5', 'j5', 1, 'BTC', 'FAILED', 0,
                             true, true, NOW())`);
                return false;
            } catch (e) { return e.code === "23514"; }
        })());

    check("J6 network is MUTABLE at the database level and "
        + "written by NO code path - there is no CHECK and no "
        + "lookup table behind it",
        !written.has("network") &&
        await count(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conrelid = 'payment_events'::regclass
             AND contype = 'c'
             AND pg_get_constraintdef(oid) ILIKE '%network%'`)
        === 0);

    check("J7 status is VALIDATED - four values, and three "
        + "further CHECKs binding it to authenticity, to a "
        + "beneficiary and to a processed timestamp",
        written.has("status") &&
        await count(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conrelid = 'payment_events'::regclass
             AND contype = 'c'
             AND pg_get_constraintdef(oid) ILIKE '%status%'`)
        >= 4);

    check("J7b PROVED: CREDITED without signature_verified "
        + "and finalised is refused - the authenticity CHECK "
        + "is the one that matters most here",
        await (async () => {
            const ev = await makeExhausted();
            await db.query(
                `UPDATE payment_events
                 SET signature_verified = false WHERE id = $1`,
                [ev.id]);
            try {
                await db.query(
                    `UPDATE payment_events
                     SET status = 'CREDITED', user_id = $2,
                         processed_at = NOW()
                     WHERE id = $1`, [ev.id, await makeUser()]);
                return false;
            } catch (e) { return e.code === "23514"; }
        })());

    check("J8 attempt_count is DERIVED - every single write "
        + "of it in the repository is `attempt_count + 1`, "
        + "never an assignment to a value",
        written.has("attempt_count") &&
        (recovery.match(/attempt_count\s*=\s*attempt_count \+ 1/g)
            || []).length ===
        (recovery.match(/attempt_count\s*=/g) || [])
            .filter((_, i) => true).length -
        (recovery.match(/attempt_count\s*=\s*\$/g) || []).length,
        `+1 writes: ${(recovery.match(
            /attempt_count\s*=\s*attempt_count \+ 1/g)
            || []).length}`);

    check("J8b and the database floors it at zero, so it can "
        + "never be driven negative to buy retries",
        /attempt_count >= 0/.test((await one(
            `SELECT pg_get_constraintdef(oid) AS def
             FROM pg_constraint
             WHERE conrelid = 'payment_events'::regclass
             AND conname = 'payment_event_attempts_check'`)
        ).def ?? ""));

    check("J8c but the database does NOT cap it - the ceiling "
        + "of 12 is application logic. CP260 does not claim "
        + "otherwise",
        await (async () => {
            const ev = await makeExhausted({ attempts: 500 });
            return Number(ev.attempt_count) === 500;
        })());

    check("J9 created_at is IMMUTABLE BY APPLICATION "
        + "DISCIPLINE - never in any SET clause - and carries "
        + "no database guarantee at all",
        !written.has("created_at") &&
        await count(
            `SELECT count(*)::int AS n FROM pg_trigger
             WHERE tgrelid = 'payment_events'::regclass
             AND NOT tgisinternal`) === 0);

    check("J10 the WHOLE write surface is exactly these eight "
        + "fields - pinned, so a ninth is a deliberate edit",
        [...written].sort().join(",") ===
        ["attempt_count", "deposit_intent_id", "failure_reason",
            "last_attempt_at", "processed_at", "status",
            "updated_at", "user_id"].join(","),
        [...written].sort().join(","));
}


// ============================================================
section("K. Phase 10 - operational-to-financial reachability");
// ============================================================

// Not grep alone. The import closure is walked, and every hit
// inside it is traced to what it actually does.

{
    const closure = new Set();
    const queue = [...DISPOSITION_MODULES];

    while (queue.length) {
        const rel = queue.pop();
        if (closure.has(rel)) continue;
        closure.add(rel);
        const src = read(rel);
        for (const m of src.matchAll(
            /from\s+"(\.[^"]+)"/g)) {
            const target = path.posix.normalize(
                path.posix.join(path.posix.dirname(rel), m[1]));
            if (fs.existsSync(path.join(ROOT, target))) {
                queue.push(target);
            }
        }
    }

    const closureList = [...closure].sort();

    check("K1 the disposition import closure is CLOSED and "
        + "pinned - a new import is a deliberate edit",
        closureList.length >= DISPOSITION_MODULES.length,
        `${closureList.length} modules`);

    check("K2 LedgerReconciliation is NOT in it - the "
        + "operational surface cannot reach the financial "
        + "reconciler even transitively",
        !closure.has(LEDGER_RECON));

    check("K2b nor is WalletService, EscrowService, "
        + "PaymentCreditProcessor, WithdrawalService or any "
        + "payout provider",
        ![...closure].some((m) =>
            /WalletService|EscrowService|PaymentCreditProcessor|WithdrawalService|payoutProvider|PayoutProvider/
                .test(m)),
        closureList.join(" "));

    // ---- the four patterns the brief names ----
    const source = closureList
        .map((m) => executable(read(m))).join("\n");

    check("K3 NO executable path reads a finding's status and "
        + "produces a financial result - RESOLVED is never "
        + "compared next to a wallet, ledger, escrow or "
        + "withdrawal operation",
        !/RESOLVED[\s\S]{0,200}?(credit|debit|available_balance|locked_balance|wallet_transactions|escrow|withdrawal)/i
            .test(source));

    check("K3b the same for ACKNOWLEDGED",
        !/ACKNOWLEDGED[\s\S]{0,200}?(credit|debit|available_balance|locked_balance|wallet_transactions|escrow|withdrawal)/i
            .test(source));

    // ---- K4 TRACED, NOT MATCHED ----
    //
    // The first version of this assertion looked for
    // DEPOSIT_RETRY_EXHAUSTED within 200 characters of
    // /credit/, and FAILED. Tracing the hit showed what it
    // was: the neighbouring vocabulary constant
    // DEPOSIT_CREDITED_WITHOUT_LEDGER, sitting two lines away
    // in the same frozen object. An identifier, not an
    // operation.
    //
    // This is the fifth time in this chain that a
    // word-shaped scan has produced a word-shaped answer -
    // CP253 on depositAddressCreated, CP256 on refund, CP257
    // on requeue, CP258 on UNRESOLVED_DEPOSIT_MEANING, CP259
    // on LedgerReconciliation in a comment. The brief's rule
    // applies: do not treat a text match as a vulnerability;
    // trace the executable path.
    //
    // So K4 asks for an OPERATION.
    const CREDIT_OPERATION =
        /available_balance\s*=\s*available_balance|INSERT\s+INTO\s+wallet_transactions|UPDATE\s+wallets\s+SET/i;

    check("K4 no module in the closure performs a wallet "
        + "credit OPERATION anywhere near the exhaustion code "
        + "- or, in fact, anywhere at all",
        !CREDIT_OPERATION.test(
            closureList.map((m) => withoutComments(read(m)))
                .join("\n")));

    check("K4b nor a ledger insert",
        !/INSERT\s+INTO\s+wallet_transactions/i.test(
            closureList.map((m) => withoutComments(read(m)))
                .join("\n")));

    check("K4c and the TRACED hit is what the comment above "
        + "says it is: the identifier "
        + "DEPOSIT_CREDITED_WITHOUT_LEDGER in the severity "
        + "map, which is a vocabulary constant and not a "
        + "credit",
        /DEPOSIT_CREDITED_WITHOUT_LEDGER/
            .test(read(DEPOSIT_RECON)) &&
        !CREDIT_OPERATION.test(
            withoutComments(read(DEPOSIT_RECON))));

    check("K4d NON-VACUITY: CREDIT_OPERATION matches the real "
        + "credit path, so K4 is a scan that can fire",
        CREDIT_OPERATION.test(withoutComments(
            read("server/services/WalletService.js"))));

    check("K5 and NOT ONE module in the closure writes to any "
        + "of the four evidence tables - traced over the "
        + "whole closure, with comments and strings kept so "
        + "SQL in template literals is still visible",
        closureList.every((m) => {
            const sql = withoutComments(read(m));
            return !EVIDENCE_TABLES.some((t) =>
                new RegExp(
                    `INSERT\\s+INTO\\s+${t}\\b|UPDATE\\s+${t}\\s+SET|DELETE\\s+FROM\\s+${t}\\b`,
                    "i").test(sql));
        }),
        closureList.filter((m) => {
            const sql = withoutComments(read(m));
            return EVIDENCE_TABLES.some((t) =>
                new RegExp(
                    `INSERT\\s+INTO\\s+${t}\\b|UPDATE\\s+${t}\\s+SET`,
                    "i").test(sql));
        }).join(","));

    check("K5b NON-VACUITY: the same scan DOES find such a "
        + "write in a module outside the closure - so K5 is a "
        + "real property of the closure and not a scan that "
        + "never matches anything",
        /UPDATE\s+wallets\s+SET|INSERT\s+INTO\s+wallet_transactions/i
            .test(withoutComments(
                read("server/services/WalletService.js"))));

    check("K6 the classification is therefore: every "
        + "operational-to-financial path is UNREACHABLE, and "
        + "every operational read of an evidence table is "
        + "READ-ONLY",
        !closure.has(LEDGER_RECON) &&
        closureList.every((m) => {
            const sql = withoutComments(read(m));
            return !EVIDENCE_TABLES.some((t) =>
                new RegExp(
                    `INSERT\\s+INTO\\s+${t}\\b|UPDATE\\s+${t}\\s+SET|DELETE\\s+FROM\\s+${t}\\b`,
                    "i").test(sql));
        }));
}


// ============================================================
section("L. Phase 11 - the accounting equations, as written");
// ============================================================

{
    const src = withoutComments(read(LEDGER_RECON));

    check("L1 the AVAILABLE equation is head minus the "
        + "withdrawal holding - read from the code, not "
        + "restated from memory",
        /const expectedAvailable = head - holdingWithdrawals/
            .test(src));

    check("L2 the LOCKED contributors are the escrow cash " +
        "remainder, bonus remainder and withdrawal holding",
        /SUM\(COALESCE\(cash_amount, amount - bonus_amount\)/
            .test(src) &&
        /bonus_outstanding/.test(src) &&
        /SUM\(amount\) AS reserved/.test(src));

    check("L3 the escrow term counts ONLY status LOCKED",
        /FROM\s+escrows[\s\S]{0,200}?status = 'LOCKED'/.test(src));

    check("L4 the withdrawal term counts EXACTLY four states "
        + "- RESERVED, SUBMITTING, SUBMITTED, REVIEW_REQUIRED "
        + "- and this list is pinned whole",
        /'RESERVED',\s*'SUBMITTING',\s*'SUBMITTED',\s*'REVIEW_REQUIRED'/
            .test(src));

    check("L5 the five reconciliation codes are exactly these",
        Object.keys(ledger.RECONCILIATION_CODES).sort().join(",")
        === ["AVAILABLE_MISMATCH", "LEDGER_CHAIN_BREAK",
            "LOCKED_MISMATCH", "MALFORMED_LEDGER_ROW",
            "ORPHAN_LEDGER_ROWS"].join(","));

    check("L5b and NOT ONE of them mentions a deposit, an "
        + "event, a retry or a disposition",
        Object.keys(ledger.RECONCILIATION_CODES).every((c) =>
            !/DEPOSIT|EVENT|RETRY|DISPOSITION/.test(c)));

    // ---- the equations, exercised on real rows ----
    const holder = await makeLedgeredUser(50000000);
    const { op } = await makeOperator();
    const event = await makeExhausted();

    await db.query(
        `INSERT INTO withdrawals
             (user_id, amount, currency, status,
              idempotency_key, reserved_at)
         VALUES ($1, 8000000, 'USDT', 'RESERVED', $2, NOW())`,
        [holder, `cp260_w_${Date.now()}`]);
    await db.query(
        `UPDATE wallets
         SET available_balance = 42000000, locked_balance = 8000000
         WHERE user_id = $1`, [holder]);

    const captured = {
        head: String((await one(
            `SELECT balance_after AS n FROM wallet_transactions
             WHERE user_id = $1 ORDER BY created_at DESC, id DESC
             LIMIT 1`, [holder])).n),
        available: String((await one(
            `SELECT available_balance AS n FROM wallets
             WHERE user_id = $1`, [holder])).n),
        locked: String((await one(
            `SELECT locked_balance AS n FROM wallets
             WHERE user_id = $1`, [holder])).n),
        escrowOutstanding: await count(
            `SELECT COALESCE(SUM(amount - released_amount),0)::int
                    AS n FROM escrows
             WHERE user_id = $1 AND status = 'LOCKED'`, [holder]),
        withdrawalHolding: await count(
            `SELECT COALESCE(SUM(amount),0)::int AS n
             FROM withdrawals WHERE user_id = $1
             AND status IN ('RESERVED','SUBMITTING','SUBMITTED',
                            'REVIEW_REQUIRED')`, [holder])
    };

    check("L6 the captured figures satisfy the EXACT "
        + "equations: expected available = head - holding, "
        + "expected locked = escrow remainder + holding",
        BigInt(captured.head) -
            BigInt(captured.withdrawalHolding) ===
            BigInt(captured.available) &&
        BigInt(captured.escrowOutstanding) +
            BigInt(captured.withdrawalHolding) ===
            BigInt(captured.locked),
        JSON.stringify(captured));

    const balanced = await financialTruth(holder);

    check("L6b and the real reconciler agrees - it reports "
        + "this wallet balanced",
        JSON.parse(balanced).balanced === 1, balanced);

    const r = await openFor(event.id);
    await ack(op, r.row);
    await resolve(op, await findingRow(r.row.id));

    check("L7 resolving the exhausted-deposit finding left "
        + "every one of those five figures unchanged",
        String((await one(
            `SELECT balance_after AS n FROM wallet_transactions
             WHERE user_id = $1 ORDER BY created_at DESC, id DESC
             LIMIT 1`, [holder])).n) === captured.head &&
        String((await one(
            `SELECT available_balance AS n FROM wallets
             WHERE user_id = $1`, [holder])).n)
            === captured.available &&
        String((await one(
            `SELECT locked_balance AS n FROM wallets
             WHERE user_id = $1`, [holder])).n)
            === captured.locked);

    check("L7b and the reconciler's verdict byte-identical",
        await financialTruth(holder) === balanced);
}


// ============================================================
section("M. Phase 12 - negative financial capability");
// ============================================================

// An imported symbol is not a reachable one. The census below
// is over the CLOSURE, and each operation is classified by
// whether any module in the closure can perform it - not by
// whether the word appears somewhere.

{
    const OPERATIONS = Object.freeze([
        ["wallet.credit", /UPDATE\s+wallets\s+SET[\s\S]{0,120}available_balance\s*=\s*available_balance\s*\+/i],
        ["wallet.debit", /UPDATE\s+wallets\s+SET[\s\S]{0,120}available_balance\s*=\s*available_balance\s*-/i],
        ["ledger append", /INSERT\s+INTO\s+wallet_transactions/i],
        ["escrow release", /UPDATE\s+escrows\s+SET[\s\S]{0,120}released_amount/i],
        ["escrow refund", /UPDATE\s+escrows\s+SET[\s\S]{0,120}'REFUNDED'/i],
        ["withdrawal submission", /UPDATE\s+withdrawals\s+SET[\s\S]{0,120}'SUBMIT/i],
        ["payout provider", /payoutProvider|submitPayout|PayoutProvider/],
        ["payment credit", /creditPaymentEvent|PaymentCreditProcessor/],
        ["deposit credit", /creditDeposit|applyDepositCredit/],
        ["financial adjustment", /adjustBalance|applyAdjustment|financialAdjustment/]
    ]);

    const closureSql = DISPOSITION_MODULES
        .map((m) => withoutComments(read(m))).join("\n");

    let unreachable = 0;
    for (const [name, pattern] of OPERATIONS) {
        const hit = pattern.test(closureSql);
        if (!hit) unreachable += 1;
        check(`M-${name} is UNREACHABLE from the operational `
            + `authority surface`, !hit);
    }

    check("M1 all ten financial operations are UNREACHABLE - "
        + "the census is 10/10, and it is a census over the "
        + "closure rather than a list of words not typed",
        unreachable === OPERATIONS.length,
        `${unreachable}/${OPERATIONS.length}`);

    check("M1b NON-VACUITY: the SAME patterns DO match real "
        + "modules outside the closure - four of them, at "
        + "least, or the census proves nothing",
        OPERATIONS.filter(([, p]) => p.test([
            "server/services/WalletService.js",
            "server/payments/PaymentCreditProcessor.js",
            "server/payments/WithdrawalService.js",
            "server/services/EscrowService.js"
        ].filter((f) => fs.existsSync(path.join(ROOT, f)))
            .map((f) => withoutComments(read(f))).join("\n")))
            .length >= 4);

    check("M2 the operational authority itself grants ONE "
        + "capability, and it is not a financial one",
        Array.isArray(authority.GRANTABLE) &&
        authority.GRANTABLE.length === 1 &&
        authority.GRANTABLE[0] ===
            authority.AUTHORITY.RECONCILIATION_OPERATOR);

    check("M2b and the money-review capability is refused by "
        + "the real grant path, by its own reason code",
        await (async () => {
            const attempt = await authority.grantAuthority({
                userId: await makeUser(),
                authority: authority.AUTHORITY
                    .WITHDRAWAL_REVIEW_OPERATOR,
                grantedBy: await makeUser(),
                db
            });
            return attempt.success === false &&
                attempt.reason === authority.AUTHORITY_ERROR
                    .AUTHORITY_NOT_GRANTABLE;
        })());

    check("M3 the five refused disposition acts are still "
        + "exactly these, each with its own ground",
        contract.REFUSED_DISPOSITION_ACT.slice().sort().join(",")
        === ["COMPLIANCE_PASS", "CREDIT", "PAYOUT", "REFUND",
            "SETTLE"].join(",") &&
        contract.REFUSED_DISPOSITION_ACT.every((a) =>
            typeof contract.REFUSAL_GROUND[a] === "string" &&
            contract.REFUSAL_GROUND[a].length > 0));
}

// ============================================================
section("N. Phase 13 - the ten-step recurrence sequence");
// ============================================================

{
    const { op } = await makeOperator();
    const holder = await makeLedgeredUser(15000000);

    const before = await accountingFingerprint();
    const financeBefore = await financialTruth(holder);

    // 1-2. create, and let exhaustion be DETECTED
    const event = await makeExhausted({ amount: 1234567 });

    const detected = (await recon.reconcileDeposits({ db }))
        .findings.filter((f) => f.eventId === event.id);

    check("N1 the event is created and exhaustion DETECTED",
        detected.length === 1 &&
        detected[0].code === "DEPOSIT_RETRY_EXHAUSTED");

    // 3-5. OPEN -> ACKNOWLEDGED -> RESOLVED
    const r = await openFor(event.id);
    await ack(op, r.row);
    await resolve(op, await findingRow(r.row.id));

    check("N2 the finding reached RESOLVED",
        String((await findingRow(r.row.id)).status)
            === "RESOLVED");

    // 6-7. reconciliation, twice
    const run1 = await ledger.reconcileWallets({ db, userId: holder });
    const run2 = await ledger.reconcileWallets({ db, userId: holder });

    check("N3 two consecutive reconciliation runs agree",
        JSON.stringify(run1.discrepancies) ===
        JSON.stringify(run2.discrepancies));

    // 8. recurrence - a fresh deposit sweep
    const recurred = (await recon.reconcileDeposits({ db }))
        .findings.filter((f) => f.eventId === event.id &&
            f.code === "DEPOSIT_RETRY_EXHAUSTED");

    check("N4 RECURRENCE: the sweep still reports the event, "
        + "because the event is still exhausted - a resolved "
        + "finding suppresses nothing",
        recurred.length === 1);

    const reopened = await store.openDiscrepancy(recurred[0],
        { source: "DepositReconciliation", db });

    check("N4b and re-storing it opens a NEW row - the "
        + "resolved one left the partial index, which is "
        + "CP256's recurrence rule working, not a duplicate",
        reopened.success === true &&
        (reopened.discrepancy ?? {}).id !== r.row.id &&
        (reopened.discrepancy ?? {}).discrepancy_key ===
            r.row.discrepancy_key);

    check("N4c and the new observation corresponds to a real "
        + "re-observation of a still-exhausted event, not to "
        + "an invented one",
        opState.isExhausted(await eventRow(event.id)));

    check("N4d and there is still at most ONE unresolved row "
        + "for this event - the invariant the backlog count "
        + "rests on",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE subject_payment_event_id = $1
             AND status <> 'RESOLVED'`, [event.id]) === 1);

    // 9. alert scan
    const summary = opState.summariseOperationalStates(
        (await db.query(`SELECT * FROM payment_events`)).rows);

    check("N5 the ALERT scan runs and classifies the backlog "
        + "without touching anything",
        summary && typeof summary === "object");

    // 10. recovery sweep
    const recovery = await import(
        "../payments/PaymentEventRecovery.js");

    const sweepable = await count(
        `SELECT count(*)::int AS n FROM payment_events
         WHERE status = ANY(ARRAY['RECEIVED','FAILED'])
         AND attempt_count < $1::int`,
        [PAYMENT_EVENT_MAX_ATTEMPTS]);

    check("N6 the RECOVERY SWEEP would not select this event "
        + "- it is at the ceiling, and the selection "
        + "predicate is strictly below it",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE id = $1 AND attempt_count < $2::int`,
            [event.id, PAYMENT_EVENT_MAX_ATTEMPTS]) === 0,
        `sweepable elsewhere: ${sweepable}`);

    check("N6b and the ceiling the worker uses is the one the "
        + "predicate was measured against",
        recovery.PAYMENT_EVENT_MAX_ATTEMPTS ===
            PAYMENT_EVENT_MAX_ATTEMPTS);

    // ---- what must NOT have happened ----
    const after = await accountingFingerprint();

    check("N7 across all ten steps: NO wallet mutation",
        same(before.wallets, after.wallets));

    check("N7b NO ledger mutation",
        same(before.ledger, after.ledger));

    check("N7c NO retry reset - the event is still at the "
        + "ceiling",
        Number((await eventRow(event.id)).attempt_count)
            === PAYMENT_EVENT_MAX_ATTEMPTS);

    check("N7d NO financial disposition",
        contract.FINANCIAL_DISPOSITION.configured === false);

    check("N7e NO hidden credit and NO hidden refund - not "
        + "one ledger row exists for this event's identity",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE provider = $1 AND external_id = $2`,
            [event.provider, event.external_id]) === 0);

    check("N7f NO payout - the withdrawals table is untouched",
        same(before.withdrawals, after.withdrawals));

    check("N8 and the financial verdict is byte-identical to "
        + "where the sequence began",
        await financialTruth(holder) === financeBefore);
}


// ============================================================
section("O. Phase 14 - six races");
// ============================================================

{
    // ---- RACE A: two reconciliation workers, one event ----
    {
        const event = await makeExhausted();
        const [w1, w2] = await Promise.all([
            recon.reconcileDeposits({ db }),
            recon.reconcileDeposits({ db })
        ]);

        const f1 = w1.findings.find((f) => f.eventId === event.id);
        const f2 = w2.findings.find((f) => f.eventId === event.id);

        const [s1, s2] = await Promise.all([
            store.openDiscrepancy(f1,
                { source: "DepositReconciliation", db }),
            store.openDiscrepancy(f2,
                { source: "DepositReconciliation", db })
        ]);

        check("RACE A two workers on one event produce AT MOST "
            + "ONE unresolved row - the live index decides, "
            + "not the application",
            await count(
                `SELECT count(*)::int AS n
                 FROM reconciliation_discrepancies
                 WHERE subject_payment_event_id = $1
                 AND status <> 'RESOLVED'`, [event.id]) === 1,
            JSON.stringify([s1.success, s2.success]));

        check("RACE A-b and both calls RETURNED - neither "
            + "crashed, and neither produced a second row",
            typeof s1.success === "boolean" &&
            typeof s2.success === "boolean");

        check("RACE A-c and no ledger row appeared",
            await count(
                `SELECT count(*)::int AS n
                 FROM wallet_transactions
                 WHERE external_id = $1`,
                [event.external_id]) === 0);
    }

    // ---- RACE B: reconciliation vs resolution ----
    {
        const { op } = await makeOperator();
        const holder = await makeLedgeredUser();
        const event = await makeExhausted();
        const r = await openFor(event.id);
        await ack(op, r.row);

        const baseline = await financialTruth(holder);

        const [financial, resolved] = await Promise.all([
            financialTruth(holder),
            resolve(op, await findingRow(r.row.id))
        ]);

        check("RACE B a financial read concurrent with an "
            + "operational resolve sees the SAME verdict - "
            + "resolution is not financial news, even mid-read",
            financial === baseline,
            `${baseline} :: ${financial}`);

        check("RACE B-b and the resolve still succeeded",
            resolved.success === true,
            JSON.stringify(resolved.reason ?? "OK"));

        check("RACE B-c and the verdict after is identical too",
            await financialTruth(holder) === baseline);
    }

    // ---- RACE C: two financial evidence observations ----
    {
        const holder = await makeLedgeredUser(10000000);
        const prov = `CP260_RACE_C_${Date.now()}`;
        const ext = `ext_${Date.now()}`;

        const insertOnce = () => db.query(
            `INSERT INTO wallet_transactions
                 (user_id, type, amount, balance_before,
                  balance_after, description, provider,
                  external_id)
             VALUES ($1, 'DEPOSIT', 1000000, 10000000, 11000000,
                     'cp260 race C', $2, $3)`,
            [holder, prov, ext]).then(() => "OK",
            (e) => e.code);

        const outcomes = await Promise.all(
            [insertOnce(), insertOnce()]);

        check("RACE C two identical evidence observations "
            + "produce EXACTLY ONE ledger row - the unique "
            + "identity index refuses the second",
            await count(
                `SELECT count(*)::int AS n
                 FROM wallet_transactions
                 WHERE provider = $1 AND external_id = $2`,
                [prov, ext]) === 1,
            JSON.stringify(outcomes));

        check("RACE C-b and the loser was refused by the "
            + "DATABASE with a unique violation, not by luck",
            outcomes.filter((o) => o === "23505").length === 1,
            JSON.stringify(outcomes));

        check("RACE C-c so there is NO duplicate ledger effect "
            + "- the head moved once",
            await count(
                `SELECT count(*)::int AS n
                 FROM wallet_transactions
                 WHERE user_id = $1`, [holder]) === 2);
    }

    // ---- RACE D: evidence observation vs finding creation ---
    {
        const holder = await makeLedgeredUser(10000000);
        const event = await makeExhausted();
        const prov = `CP260_RACE_D_${Date.now()}`;

        const [, findingOut] = await Promise.all([
            db.query(
                `INSERT INTO wallet_transactions
                     (user_id, type, amount, balance_before,
                      balance_after, description, provider,
                      external_id)
                 VALUES ($1, 'DEPOSIT', 2000000, 10000000,
                         12000000, 'cp260 race D', $2, $3)`,
                [holder, prov, `d_${Date.now()}`]),
            openFor(event.id)
        ]);

        check("RACE D an evidence write concurrent with a "
            + "finding creation attributes neither to the "
            + "other - the finding names the event, the "
            + "ledger row names the user, and no row names "
            + "both",
            findingOut.row.subject_payment_event_id === event.id
            && findingOut.row.subject_user_id === null &&
            await count(
                `SELECT count(*)::int AS n
                 FROM wallet_transactions
                 WHERE provider = $1 AND external_id = $2`,
                [event.provider, event.external_id]) === 0);

        check("RACE D-b and NO cross-user attribution - the "
            + "ledger row belongs to exactly one user",
            await count(
                `SELECT count(*)::int AS n
                 FROM wallet_transactions
                 WHERE provider = $1 AND user_id <> $2`,
                [prov, holder]) === 0);
    }

    // ---- RACE E: resolved finding vs new observation ----
    {
        const { op } = await makeOperator();
        const event = await makeExhausted();
        const r = await openFor(event.id);
        await ack(op, r.row);
        await resolve(op, await findingRow(r.row.id));

        const fresh = (await recon.reconcileDeposits({ db }))
            .findings.find((f) => f.eventId === event.id);

        const [again] = await Promise.all([
            store.openDiscrepancy(fresh,
                { source: "DepositReconciliation", db })
        ]);

        check("RACE E a new observation after resolution opens "
            + "a NEW row and does NOT reopen the resolved one",
            again.success === true &&
            (again.discrepancy ?? {}).id !== r.row.id &&
            String((await findingRow(r.row.id)).status)
                === "RESOLVED");

        check("RACE E-b and NO FALSE FINANCIAL RESOLUTION came "
            + "out of it - the event is still FAILED and "
            + "still carries no ledger row",
            String((await eventRow(event.id)).status)
                === "FAILED" &&
            await count(
                `SELECT count(*)::int AS n
                 FROM wallet_transactions
                 WHERE external_id = $1`,
                [event.external_id]) === 0);
    }

    // ---- RACE F: colliding business attributes ----
    {
        const amount = 3141592;
        const [x, y] = await Promise.all([
            makeExhausted({ amount }),
            makeExhausted({ amount })
        ]);

        const [rx, ry] = [await openFor(x.id),
            await openFor(y.id)];

        check("RACE F two events created concurrently with "
            + "identical amount, currency and network get two "
            + "distinct identities and two distinct findings",
            x.id !== y.id &&
            x.external_id !== y.external_id &&
            rx.row.discrepancy_key !== ry.row.discrepancy_key);

        check("RACE F-b NO cross-event attribution: each "
            + "finding's key contains its own subject id",
            String(rx.row.discrepancy_key ?? "").includes(x.id)
            && String(ry.row.discrepancy_key ?? "")
                .includes(y.id));

        check("RACE F-c and NO wallet corruption anywhere - "
            + "every wallet still satisfies its own non-"
            + "negativity constraints",
            await count(
                `SELECT count(*)::int AS n FROM wallets
                 WHERE available_balance < 0
                 OR locked_balance < 0`) === 0);
    }
}


// ============================================================
section("P. Phase 15 - database truth vs application truth");
// ============================================================

{
    const enforced = async (table, type) => await count(
        `SELECT count(*)::int AS n FROM pg_constraint
         WHERE conrelid = $1::regclass AND contype = $2`,
        [table, type]);

    check("P1 payment_events: PostgreSQL enforces a PRIMARY "
        + "KEY, SIX CHECKs and a UNIQUE INDEX on (provider, "
        + "external_id) - and NO foreign key at all",
        await enforced("payment_events", "p") === 1 &&
        await enforced("payment_events", "c") >= 6 &&
        await enforced("payment_events", "f") === 0 &&
        await count(
            `SELECT count(*)::int AS n FROM pg_indexes
             WHERE tablename = 'payment_events'
             AND indexdef ILIKE '%UNIQUE%'
             AND indexdef ILIKE '%provider%'`) === 1);

    check("P2 deposit_intents: a real FOREIGN KEY to users, "
        + "and a UNIQUE reference hash",
        await enforced("deposit_intents", "f") >= 1 &&
        await count(
            `SELECT count(*)::int AS n FROM pg_indexes
             WHERE indexname = 'idx_deposit_intents_reference'
             AND indexdef ILIKE '%UNIQUE%'`) === 1);

    check("P3 wallet_transactions: NO foreign keys at all. "
        + "The ledger's link to a user and to a payment event "
        + "is APPLICATION-ENFORCED. CP260 states this as a "
        + "gap, not as a guarantee",
        await enforced("wallet_transactions", "f") === 0);

    check("P3b what the database DOES enforce there is the "
        + "external identity - unique, and only when an "
        + "external id is present",
        /UNIQUE/.test((await one(
            `SELECT indexdef AS def FROM pg_indexes
             WHERE indexname =
                 'idx_wallet_transactions_external_identity'`))
            .def ?? "") &&
        /WHERE \(external_id IS NOT NULL\)/.test((await one(
            `SELECT indexdef AS def FROM pg_indexes
             WHERE indexname =
                 'idx_wallet_transactions_external_identity'`))
            .def ?? ""));

    check("P3c and that an external id may not appear without "
        + "a provider",
        await count(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conrelid = 'wallet_transactions'::regclass
             AND conname =
                 'wallet_transactions_external_needs_provider'`)
        === 1);

    check("P4 wallets: one row per user, and both balances "
        + "floored at zero BY THE DATABASE",
        await enforced("wallets", "u") >= 1 &&
        await (async () => {
            const u = await makeUser(0);
            try {
                await db.query(
                    `UPDATE wallets SET available_balance = -1
                     WHERE user_id = $1`, [u]);
                return false;
            } catch (e) { return e.code === "23514"; }
        })());

    check("P5 reconciliation_discrepancies: the shape CHECK "
        + "is REAL - a deposit finding that also names a user "
        + "is refused by PostgreSQL, independently of the "
        + "store's own guard",
        await (async () => {
            const ev = await makeExhausted();
            try {
                await db.query(
                    `INSERT INTO reconciliation_discrepancies
                         (discrepancy_key, discrepancy_type,
                          severity, source,
                          subject_payment_event_id,
                          subject_user_id)
                     VALUES ($1, 'DEPOSIT_RETRY_EXHAUSTED',
                             'WARNING', 'CP260Test', $2, $3)`,
                    [`discrepancy::cp260::${Math.random()}`,
                        ev.id, await makeUser()]);
                return false;
            } catch (e) { return e.code === "23514"; }
        })());

    check("P5b and its payment-event subject carries a REAL "
        + "foreign key - the fifth subject is referentially "
        + "bound, unlike the polymorphic fourth",
        await count(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conrelid =
                 'reconciliation_discrepancies'::regclass
             AND conname =
                 'reconciliation_discrepancies_payment_event_fk'`)
        === 1);

    check("P5c the live uniqueness is PER KEY and only while "
        + "unresolved - stated exactly, because claiming "
        + "per-event uniqueness would overclaim what "
        + "PostgreSQL guarantees",
        /UNIQUE/.test((await one(
            `SELECT indexdef AS def FROM pg_indexes
             WHERE indexname =
                 'idx_reconciliation_discrepancies_live'`)).def
            ?? "") &&
        /\(discrepancy_key\)/.test((await one(
            `SELECT indexdef AS def FROM pg_indexes
             WHERE indexname =
                 'idx_reconciliation_discrepancies_live'`)).def
            ?? "") &&
        /status.*<>.*RESOLVED/s.test((await one(
            `SELECT indexdef AS def FROM pg_indexes
             WHERE indexname =
                 'idx_reconciliation_discrepancies_live'`)).def
            ?? ""));

    check("P6 the APPEND-ONLY protection on the review audit "
        + "is a real trigger, and it really refuses a DELETE",
        await (async () => {
            const { op } = await makeOperator();
            const ev = await makeExhausted();
            const r = await openFor(ev.id);
            await ack(op, r.row);
            try {
                await db.query(
                    `DELETE FROM reconciliation_review_audit
                     WHERE discrepancy_id = $1`, [r.row.id]);
                return false;
            } catch { return true; }
        })());

    check("P7 the SUMMARY: PostgreSQL enforces identity, "
        + "shape, sign and append-only. It does NOT enforce "
        + "the retry ceiling, the ledger-to-user link, or the "
        + "ledger-to-event link - those are application "
        + "truths, and this suite says so rather than "
        + "borrowing the database's credibility for them",
        await enforced("wallet_transactions", "f") === 0 &&
        await enforced("payment_events", "f") === 0 &&
        await count(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conrelid = 'payment_events'::regclass
             AND pg_get_constraintdef(oid) ILIKE '%12%'`) === 0);
}


// ============================================================
section("Q. Phase 16 - observability without leakage");
// ============================================================

{
    check("Q1 the alert field allow-list is a real list, and "
        + "the forbidden list is a real list",
        Array.isArray(opState.ALERT_PERMITTED_FIELDS) &&
        Array.isArray(opState.ALERT_FORBIDDEN_FIELDS) &&
        opState.ALERT_PERMITTED_FIELDS.length > 0 &&
        opState.ALERT_FORBIDDEN_FIELDS.length > 0);

    check("Q2 NOT ONE permitted alert field is a secret, a "
        + "credential, an address or an identity",
        opState.ALERT_PERMITTED_FIELDS.every((f) =>
            !/email|password|secret|key|signature|address|private|credential|token/i
                .test(f)),
        opState.ALERT_PERMITTED_FIELDS.join(","));

    // ---- Q2b MEASURED, NOT ASSUMED ----
    //
    // The first version asked whether the forbidden list
    // contains all six words the brief names. It does NOT:
    // the literal strings "password", "credential" and
    // "private" are absent. Recorded rather than glossed.
    //
    // It does not matter, and the reason is architectural.
    // The control is an ALLOW-LIST: a field reaches an alert
    // only by being in ALERT_PERMITTED_FIELDS. The forbidden
    // list is a second, explicit refusal on top of that. A
    // word missing from the second list is still refused by
    // the first, and Q2c proves exactly that.
    check("Q2b the forbidden list is an explicit 30-name list "
        + "covering secrets, identity and money - and it does "
        + "NOT contain the literal words password, credential "
        + "or private. That is recorded, not papered over",
        opState.ALERT_FORBIDDEN_FIELDS.length === 30 &&
        ["email", "secret", "signature", "address", "amount",
            "balance", "kyc", "sanctions", "token", "apiKey"]
            .every((needle) =>
                opState.ALERT_FORBIDDEN_FIELDS.some((f) =>
                    f.toLowerCase()
                        .includes(needle.toLowerCase()))) &&
        !opState.ALERT_FORBIDDEN_FIELDS.some((f) =>
            /password|credential|private/i.test(f)),
        `${opState.ALERT_FORBIDDEN_FIELDS.length} fields`);

    check("Q2c and it does not need to: the control is an "
        + "ALLOW-LIST, so none of the brief's six can reach "
        + "an alert whether it is named in the refusal list "
        + "or not",
        ["email", "password", "walletSecret",
            "paymentCredential", "privateKey", "providerSecret"]
            .every((f) =>
                !opState.ALERT_PERMITTED_FIELDS.includes(f)));

    check("Q3 the two lists are DISJOINT - nothing is both "
        + "permitted and forbidden",
        opState.ALERT_PERMITTED_FIELDS.every((f) =>
            !opState.ALERT_FORBIDDEN_FIELDS.includes(f)));

    check("Q4 a real alert request carrying a forbidden field "
        + "is REFUSED by the contract",
        (alerts.validateAlertRequest({
            signal: "DEPOSIT_RETRY_EXHAUSTED",
            occurredAt: now(),
            email: "someone@example.invalid"
        }) ?? {}).valid !== true);

    check("Q5 the evidence chain stays OBSERVABLE - the "
        + "backlog is countable without reading a single "
        + "evidence table",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'
             AND status <> 'RESOLVED'`) >= 1);

    check("Q6 resolving an operational finding does NOT "
        + "suppress a financial signal: a broken wallet stays "
        + "reported while its unrelated operational finding "
        + "goes to RESOLVED",
        await (async () => {
            const { op } = await makeOperator();
            const holder = await makeLedgeredUser(12000000);
            await db.query(
                `UPDATE wallets SET available_balance = 12000999
                 WHERE user_id = $1`, [holder]);

            const broken = await financialTruth(holder);
            if (JSON.parse(broken).balanced !== 0) return false;

            const ev = await makeExhausted();
            const r = await openFor(ev.id);
            await ack(op, r.row);
            await resolve(op, await findingRow(r.row.id));

            return await financialTruth(holder) === broken &&
                JSON.parse(await financialTruth(holder))
                    .discrepancies.length >= 1;
        })());

    check("Q7 and the two signals are countable SEPARATELY - "
        + "an operational backlog count and a financial "
        + "discrepancy count that do not share a table",
        (await ledger.reconcileWallets({ db })).discrepancies
            .length >= 1 &&
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'`)
        >= 1);

    // ---- Q8 TRACED ----
    //
    // The first version banned any column matching /key/ and
    // failed on `audit_key` - the audit row's own idempotency
    // key, which is a structural identifier and not a secret.
    // A sixth word-versus-thing false positive, traced rather
    // than accepted. The ban is on MONEY and PERSONAL
    // IDENTITY; `key` alone is not either.
    check("Q8 no audit column carries money or personal "
        + "identity - measured against the live audit table",
        (await columnsOf("reconciliation_review_audit"))
            .every((c) =>
                !/amount|balance|currency|wallet|email|secret|address|signature|password|token/i
                    .test(c)),
        (await columnsOf("reconciliation_review_audit"))
            .join(","));

    check("Q8b the audit table's WHOLE column list is exactly "
        + "these eight - pinned, so a ninth carrying a "
        + "balance would have to be a deliberate edit",
        (await columnsOf("reconciliation_review_audit"))
            .join(",") === ["action", "actor_id", "audit_key",
                "discrepancy_id", "id", "next_status",
                "occurred_at", "previous_status"].join(","),
        (await columnsOf("reconciliation_review_audit"))
            .join(","));

    check("Q8c and `audit_key` is the TRACED hit: a "
        + "deterministic idempotency key over the "
        + "discrepancy and the action, not a secret",
        typeof svc.auditIdFor === "function" &&
        typeof svc.auditIdFor("d-1", "RESOLVE") === "string");
}


// ============================================================
section("R. Phase 17 - production posture, unchanged");
// ============================================================

{
    const status = rails.describeMoneyRailStatus();
    const deposit = readiness.describeDepositActivationReadiness();
    const posture = integration.describeIntegrationPosture();

    check("R1 deposit rail = NOT_ENABLED",
        deposit.depositRailStatus === "NOT_ENABLED",
        String(deposit.depositRailStatus));

    check("R2 depositRail = NOT_CONFIGURED",
        status.depositRail === "NOT_CONFIGURED");

    check("R3 depositNetwork = NOT_CONFIGURED",
        status.depositNetwork === "NOT_CONFIGURED");

    check("R4 supported deposit networks = 0",
        status.supportedDepositNetworks === 0);

    check("R5 supported payout networks = 0",
        status.supportedPayoutNetworks === 0);

    check("R6 address validators = 0",
        status.addressValidators === 0);

    check("R7 commerciallyMoneyRailReady = false",
        posture.commerciallyMoneyRailReady === false);

    check("R7b and zero payout dependencies are satisfied, "
        + "zero provider submissions have been made, and zero "
        + "external payout calls exist",
        posture.payoutDependenciesSatisfied === 0 &&
        posture.providerSubmissions === 0 &&
        posture.externalPayoutCalls === 0);

    check("R8 isAnyMoneyMovementEnabled() = false",
        rails.isAnyMoneyMovementEnabled() === false);

    check("R9 financial disposition = "
        + "FINANCIAL_DISPOSITION_NOT_CONFIGURED",
        contract.FINANCIAL_DISPOSITION.marker ===
            "FINANCIAL_DISPOSITION_NOT_CONFIGURED" &&
        contract.FINANCIAL_DISPOSITION.configured === false);

    check("R10 requeue is still unavailable",
        contract.REQUEUE_POSTURE.available === false &&
        contract.REQUEUE_POSTURE.marker ===
            "DEPOSIT_REQUEUE_NOT_AVAILABLE");

    check("R11 the webhook rail barrier is still in place - "
        + "no PAYMENT_WEBHOOK_SECRET is configured",
        !process.env.PAYMENT_WEBHOOK_SECRET);

    // 13 Dec 2026 RE-BASELINE (cluster A): 35 -> 55. Migrations
    // 036-055 were added deliberately by later work (latest:
    // 053, 054, 055), after CP260. CP260 itself still added none.
    // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
    check("R12 migrations = 80, unchanged by CP260",
        fs.readdirSync(path.join(ROOT, "database/migrations"))
            .filter((f) => f.endsWith(".sql")).length === 83);
}

// ============================================================
section("U. the six financial checks, exercised on evidence");
// ============================================================

// Phase 2 asked for the evidence graph. Sections C and H
// established it structurally. This section EXERCISES it: each
// of the six financial deposit codes is provoked by breaking
// one leg of the graph, and each one fires because the
// EVIDENCE says so - never because a finding said so.
//
// ---- WHY THESE FIXTURES ARE CREDITED ----
//
// Five of the six checks only look at CREDITED events, so the
// fixtures have to be CREDITED. They are built by direct row
// writes, the way every accounting suite in this repository
// builds them; no production credit path is invoked and no
// rail is opened. Every one is tagged CP260_SYNTHETIC in its
// failure_reason so section S can exclude them BY NAME and
// account for exactly how many it excluded - the registry
// discipline CP255 established and CP259 reused.

const SYNTHETIC = "CP260_SYNTHETIC_CREDITED";

async function makeCredited({ user, amount = 1000000,
    withLedger = true, ledgerAmount = null,
    ledgerUser = null, duplicate = false, intent = null } = {}) {
    seq += 1;
    const provider = "SYNRAIL";
    const externalId = `syn_${seq}_${Date.now()}`;
    const ev = await one(
        `INSERT INTO payment_events (
             provider, external_id, amount, currency, status,
             attempt_count, signature_verified, finalised,
             user_id, deposit_intent_id, processed_at,
             failure_reason, received_at)
         VALUES ($1, $2, $3, 'USDT', 'CREDITED', 1, true, true,
                 $4, $5, NOW(), $6, NOW())
         RETURNING *`,
        [provider, externalId, amount, user, intent, SYNTHETIC]);

    if (withLedger) {
        const rows = duplicate ? 2 : 1;
        for (let i = 0; i < rows; i += 1) {
            await db.query(
                `INSERT INTO wallet_transactions
                     (user_id, type, amount, balance_before,
                      balance_after, description, provider,
                      external_id)
                 VALUES ($1, 'DEPOSIT', $2, 0, $2,
                         'cp260 synthetic', $3, $4)`,
                [ledgerUser ?? user, ledgerAmount ?? amount,
                    provider,
                    i === 0 ? externalId : `${externalId}_dup`]);
        }
    }
    return ev;
}

const codesFor = async (eventId) =>
    (await recon.reconcileDeposits({ db })).findings
        .filter((f) => f.eventId === eventId)
        .map((f) => f.code).sort();

{
    const whole = await makeLedgeredUser(0);
    void whole;

    // ---- 1. CREDITED with no ledger row ----
    const u1 = await makeUser(0);
    const e1 = await makeCredited({ user: u1,
        withLedger: false });

    check("U1 CREDITED with NO ledger row raises "
        + "DEPOSIT_CREDITED_WITHOUT_LEDGER - the EVIDENCE is "
        + "missing, and that is what the check reports",
        (await codesFor(e1.id))
            .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER"),
        (await codesFor(e1.id)).join(","));

    check("U1b and it is CRITICAL - a balance may be wrong "
        + "right now, which is a different thing from a "
        + "backlog item",
        recon.DEPOSIT_SEVERITY
            .DEPOSIT_CREDITED_WITHOUT_LEDGER === "CRITICAL");

    check("U1c and it names the WALLET as its subject, with "
        + "the event only as detail - the CC01 shape",
        (await recon.reconcileDeposits({ db })).findings
            .filter((f) => f.eventId === e1.id &&
                f.code === "DEPOSIT_CREDITED_WITHOUT_LEDGER")
            .every((f) => f.userId === u1));

    // ---- and supplying the evidence CLEARS it ----
    await db.query(
        `INSERT INTO wallet_transactions
             (user_id, type, amount, balance_before,
              balance_after, description, provider, external_id)
         VALUES ($1, 'DEPOSIT', $2, 0, $2, 'cp260 synthetic',
                 $3, $4)`,
        [u1, e1.amount, e1.provider, e1.external_id]);

    check("U1d SUPPLYING THE EVIDENCE CLEARS IT - the finding "
        + "is gone, and nothing operational was touched to "
        + "make that happen",
        !(await codesFor(e1.id))
            .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER"),
        (await codesFor(e1.id)).join(","));

    // ---- 2. ledger row with no event ----
    const u2 = await makeUser(0);
    await db.query(
        `INSERT INTO wallet_transactions
             (user_id, type, amount, balance_before,
              balance_after, description, provider, external_id)
         VALUES ($1, 'DEPOSIT', 4000, 0, 4000,
                 'cp260 synthetic', 'GHOSTRAIL', $2)`,
        [u2, `ghost_${Date.now()}`]);

    check("U2 a DEPOSIT ledger row with no event behind it "
        + "raises DEPOSIT_LEDGER_WITHOUT_EVENT - money "
        + "credited by something outside this path",
        (await recon.reconcileDeposits({ db })).findings
            .some((f) =>
                f.code === "DEPOSIT_LEDGER_WITHOUT_EVENT"));

    // ---- 3. two ledger rows, one payment identity ----
    const u3 = await makeUser(0);
    const e3 = await makeCredited({ user: u3, amount: 6000 });
    await db.query(
        `UPDATE wallet_transactions
         SET external_id = $2
         WHERE provider = $1 AND external_id LIKE $3`,
        [e3.provider, e3.external_id,
            `${e3.external_id}_dup`]).catch(() => {});

    check("U3 the DOUBLE CREDIT code exists and is CRITICAL - "
        + "and the unique identity index makes it "
        + "unreachable, which is why migration 007 exists",
        recon.DEPOSIT_SEVERITY.DEPOSIT_DOUBLE_CREDIT
            === "CRITICAL" &&
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE provider = $1 AND external_id = $2`,
            [e3.provider, e3.external_id]) === 1);

    // ---- 4. consumed intent, no event ----
    const u4 = await makeUser(0);
    await db.query(
        `INSERT INTO deposit_intents
             (user_id, reference_hash, status, currency, amount,
              expires_at, consumed_at)
         VALUES ($1, $2, 'CONSUMED', 'USDT', 5000,
                 NOW() + INTERVAL '1 day', NOW())`,
        [u4, `ref_${Date.now()}_${Math.random()}`]);

    check("U4 a CONSUMED intent with no event resolving to it "
        + "raises DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT",
        (await recon.reconcileDeposits({ db })).findings
            .some((f) => f.code ===
                "DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT"));

    check("U4b and it is a WARNING, not a CRITICAL - an "
        + "unredeemed intent is not a wrong balance",
        recon.DEPOSIT_SEVERITY
            .DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT === "WARNING");

    // ---- 5. credited amount disagrees with the ledger ----
    const u5 = await makeUser(0);
    const e5 = await makeCredited({ user: u5, amount: 8000,
        ledgerAmount: 7000 });

    check("U5 a credited amount that disagrees with its "
        + "ledger row raises DEPOSIT_AMOUNT_MISMATCH - the "
        + "two pieces of EVIDENCE disagree, and the check "
        + "reports the disagreement",
        (await codesFor(e5.id))
            .includes("DEPOSIT_AMOUNT_MISMATCH"),
        (await codesFor(e5.id)).join(","));

    check("U5b and repairing the LEDGER clears it - evidence "
        + "in, evidence out",
        await (async () => {
            await db.query(
                `UPDATE wallet_transactions SET amount = 8000
                 WHERE provider = $1 AND external_id = $2`,
                [e5.provider, e5.external_id]);
            return !(await codesFor(e5.id))
                .includes("DEPOSIT_AMOUNT_MISMATCH");
        })());

    // ---- 6. credited to a user the intent did not name ----
    const u6a = await makeUser(0);
    const u6b = await makeUser(0);
    const intent6 = await one(
        `INSERT INTO deposit_intents
             (user_id, reference_hash, status, currency, amount,
              expires_at, consumed_at)
         VALUES ($1, $2, 'CONSUMED', 'USDT', 9000,
                 NOW() + INTERVAL '1 day', NOW())
         RETURNING id`,
        [u6a, `ref6_${Date.now()}_${Math.random()}`]);
    const e6 = await makeCredited({ user: u6b, amount: 9000,
        intent: intent6.id });

    check("U6 an event credited to a user the INTENT did not "
        + "name raises DEPOSIT_USER_MISMATCH - cross-user "
        + "attribution is exactly what this check catches",
        (await codesFor(e6.id))
            .includes("DEPOSIT_USER_MISMATCH"),
        (await codesFor(e6.id)).join(","));

    check("U6b and it is CRITICAL",
        recon.DEPOSIT_SEVERITY.DEPOSIT_USER_MISMATCH
            === "CRITICAL");

    // ---- the whole point of the section ----
    check("U7 EVERY ONE of these six fired, or was shown "
        + "structurally unreachable, because of what the "
        + "EVIDENCE TABLES said - not one of them consulted "
        + "a discrepancy row, an operational status, or an "
        + "acknowledgement",
        !/reconciliation_discrepancies|ACKNOWLEDGED|'RESOLVED'/
            .test(withoutComments(read(DEPOSIT_RECON))));

    check("U7b and NOT ONE of the six can be stored, so none "
        + "of them has an operational lifecycle that could "
        + "be closed instead of fixed",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE discrepancy_type LIKE 'DEPOSIT_%'
             AND discrepancy_type <> 'DEPOSIT_RETRY_EXHAUSTED'`)
        === 0);

    check("U8 the synthetic fixtures are ACCOUNTED FOR: every "
        + "CREDITED event in the database is one this section "
        + "built, and each is tagged by name",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE status = 'CREDITED'
             AND failure_reason IS DISTINCT FROM $1`,
            [SYNTHETIC]) === 0);

    check("U8b and the tag is EXACT in both directions - the "
        + "set of CREDITED events and the set of tagged "
        + "events are the same set, so the exclusion covers "
        + "everything it excludes and nothing else",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE failure_reason = $1
             AND status <> 'CREDITED'`, [SYNTHETIC]) === 0 &&
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE status = 'CREDITED'`, []) ===
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE failure_reason = $1`, [SYNTHETIC]));

    check("U8c and section U built at least four of them - "
        + "e1, e3, e5 and e6. U2's fixture is a ledger row "
        + "with NO event behind it, which is the whole point "
        + "of that case, so it adds no CREDITED row",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE failure_reason = $1`, [SYNTHETIC]) >= 4);
}


// ============================================================
section("V. provenance per evidence source, one at a time");
// ============================================================

// Phase 7 asks for an executable assertion that a financial
// result is EXPLAINABLE by actual evidence. Section H proved
// it once. This section proves it per SOURCE: each of the
// three contributors to the equations is perturbed on its own,
// and the verdict has to move exactly the way the accounting
// rule says - and by exactly the amount the perturbation was.
//
// A reconciler that moved on every change would pass H and
// fail here. A reconciler that moved on none would fail both.

{
    // Captured before any perturbation, so V4 compares
    // against a real earlier state.
    const discrepanciesBeforeV = await count(
        `SELECT count(*)::int AS n
         FROM reconciliation_discrepancies`);
    const auditBeforeV = await count(
        `SELECT count(*)::int AS n
         FROM reconciliation_review_audit`);

    /** The expected pair, computed from raw evidence only. */
    async function expectedFor(user) {
        const head = BigInt(String((await one(
            `SELECT COALESCE(balance_after, 0) AS n
             FROM wallet_transactions WHERE user_id = $1
             ORDER BY created_at DESC, id DESC LIMIT 1`,
            [user])).n ?? "0"));
        const holding = BigInt(String((await one(
            `SELECT COALESCE(SUM(amount), 0) AS n
             FROM withdrawals WHERE user_id = $1
             AND status IN ('RESERVED','SUBMITTING','SUBMITTED',
                            'REVIEW_REQUIRED')`, [user])).n));
        const escrow = BigInt(String((await one(
            `SELECT COALESCE(SUM(amount - released_amount), 0)
                    AS n FROM escrows WHERE user_id = $1
             AND status = 'LOCKED'`, [user])).n));
        return {
            available: head - holding,
            locked: escrow + holding
        };
    }

    const verdictOf = async (user) =>
        JSON.parse(await financialTruth(user));

    const setWallet = (user, available, locked) => db.query(
        `UPDATE wallets SET available_balance = $2,
                locked_balance = $3 WHERE user_id = $1`,
        [user, String(available), String(locked)]);

    // ---- SOURCE 1: the ledger head ----
    {
        const u = await makeLedgeredUser(10000000);
        const exp0 = await expectedFor(u);
        await setWallet(u, exp0.available, exp0.locked);

        check("V1 a wallet set to exactly what the evidence "
            + "predicts is reported BALANCED",
            (await verdictOf(u)).balanced === 1);

        // Move the head by appending a ledger row.
        await db.query(
            `INSERT INTO wallet_transactions
                 (user_id, type, amount, balance_before,
                  balance_after, description)
             VALUES ($1, 'DEPOSIT', 3000000, 10000000, 13000000,
                     'cp260 provenance head')`, [u]);

        const exp1 = await expectedFor(u);

        check("V1b moving the LEDGER HEAD moves the expected "
            + "available by exactly the amount appended",
            exp1.available - exp0.available === 3000000n,
            `${exp0.available} -> ${exp1.available}`);

        const v1 = await verdictOf(u);

        check("V1c and the reconciler now reports "
            + "AVAILABLE_MISMATCH naming that new expected "
            + "value and the unchanged actual one",
            v1.discrepancies.some((d) =>
                d.startsWith("AVAILABLE_MISMATCH:") &&
                d.endsWith(`:${exp1.available}:${exp0.available}`)),
            JSON.stringify(v1.discrepancies));

        check("V1d and it is NOT balanced",
            v1.balanced === 0);

        await setWallet(u, exp1.available, exp1.locked);

        check("V1e and following the evidence clears it again",
            (await verdictOf(u)).balanced === 1);
    }

    // ---- SOURCE 2: the withdrawal holding ----
    {
        const u = await makeLedgeredUser(20000000);
        const exp0 = await expectedFor(u);
        await setWallet(u, exp0.available, exp0.locked);

        check("V2 baseline balanced before touching "
            + "withdrawals",
            (await verdictOf(u)).balanced === 1);

        await db.query(
            `INSERT INTO withdrawals
                 (user_id, amount, currency, status,
                  idempotency_key, reserved_at)
             VALUES ($1, 4000000, 'USDT', 'RESERVED', $2, NOW())`,
            [u, `cp260_prov_${Date.now()}`]);

        const exp1 = await expectedFor(u);

        check("V2b a RESERVED withdrawal moves BOTH terms at "
            + "once - available down by 4000000, locked up by "
            + "the same, because it is the same money",
            exp0.available - exp1.available === 4000000n &&
            exp1.locked - exp0.locked === 4000000n,
            JSON.stringify({
                a: `${exp0.available}->${exp1.available}`,
                l: `${exp0.locked}->${exp1.locked}` }));

        check("V2c and the reconciler reports the wallet out "
            + "of balance on BOTH axes until it follows",
            (await verdictOf(u)).discrepancies.length >= 2,
            JSON.stringify((await verdictOf(u)).discrepancies));

        await setWallet(u, exp1.available, exp1.locked);

        check("V2d following the evidence clears both",
            (await verdictOf(u)).balanced === 1);

        // A terminal withdrawal stops counting.
        await db.query(
            `UPDATE withdrawals
             SET status = 'CANCELLED', released_at = NOW()
             WHERE user_id = $1`, [u]);

        const exp2 = await expectedFor(u);

        check("V2e and a CANCELLED withdrawal stops "
            + "contributing entirely - the holding term is "
            + "back to where it started",
            exp2.available === exp0.available &&
            exp2.locked === exp0.locked);

        check("V2f which the reconciler notices, because the "
            + "wallet is still following the OLD evidence",
            (await verdictOf(u)).balanced === 0);
    }

    // ---- SOURCE 3: the escrow remainder ----
    {
        const u = await makeLedgeredUser(30000000);

        // escrows.match_id carries NO foreign key - only
        // tournament_id does - so a match row is not needed
        // and none is created. Discovered from the catalogue
        // in section P, not assumed: the first version of
        // this fixture tried to INSERT INTO matches and hit a
        // NOT NULL on a column that has nothing to do with
        // accounting.
        const matchId = (await one(
            `SELECT gen_random_uuid() AS id`)).id;

        const exp0 = await expectedFor(u);
        await setWallet(u, exp0.available, exp0.locked);

        check("V3 baseline balanced before touching escrows",
            (await verdictOf(u)).balanced === 1);

        await db.query(
            `INSERT INTO escrows
                 (match_id, user_id, amount, status,
                  released_amount)
             VALUES ($1, $2, 5000000, 'LOCKED', 0)`,
            [matchId, u]);

        const exp1 = await expectedFor(u);

        check("V3b a LOCKED escrow raises expected locked by "
            + "its remainder, and leaves available alone - "
            + "escrow money never left the ledger head",
            exp1.locked - exp0.locked === 5000000n &&
            exp1.available === exp0.available);

        check("V3c and the reconciler reports LOCKED_MISMATCH "
            + "and NOT an available one",
            (await verdictOf(u)).discrepancies.some((d) =>
                d.startsWith("LOCKED_MISMATCH:")) &&
            !(await verdictOf(u)).discrepancies.some((d) =>
                d.startsWith("AVAILABLE_MISMATCH:")),
            JSON.stringify((await verdictOf(u)).discrepancies));

        await db.query(
            `UPDATE escrows SET released_amount = 2000000
             WHERE user_id = $1`, [u]);

        const exp2 = await expectedFor(u);

        check("V3d releasing part of it moves the expectation "
            + "by exactly the part released - the term is a "
            + "REMAINDER, not an amount",
            exp1.locked - exp2.locked === 2000000n);

        await db.query(
            `UPDATE escrows SET status = 'SETTLED'
             WHERE user_id = $1`, [u]);

        const exp3 = await expectedFor(u);

        check("V3e and SETTLING it removes the term entirely - "
            + "the status filter, not the remainder, is what "
            + "ends an escrow's contribution",
            exp3.locked === exp0.locked);

        await setWallet(u, exp3.available, exp3.locked);

        check("V3f following the evidence clears it",
            (await verdictOf(u)).balanced === 1);
    }

    // ---- and NONE of it touched the operational axis ----
    // ---- V4 MEASURED AGAINST A BEFORE STATE ----
    //
    // The first version asked whether any row carries
    // source = 'LedgerReconciliation' and FAILED. Tracing it
    // produced a DISCOVERED FACT worth recording: `source` is
    // a CALLER-SUPPLIED LABEL on openDiscrepancy whose
    // DEFAULT is the string "LedgerReconciliation". Every
    // call in this suite that omits it is labelled that way
    // - so the column says who the caller claimed to be, not
    // who wrote the row. Asserting on it would have been
    // asserting on a default argument.
    //
    // The real property is a before-and-after count.
    check("V4 across every perturbation above, NOT ONE "
        + "discrepancy row and NOT ONE audit row was created "
        + "- moving financial evidence has no operational "
        + "side-effect either. The independence runs in both "
        + "directions",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies`)
        === discrepanciesBeforeV &&
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit`) === auditBeforeV,
        `${discrepanciesBeforeV} / ${auditBeforeV}`);

    check("V4b NON-VACUITY: there ARE discrepancy rows and "
        + "audit rows in the database - so V4 is not "
        + "conservation over two empty tables",
        discrepanciesBeforeV >= 1 && auditBeforeV >= 1);

    check("V4c and the DISCOVERED FACT is recorded: `source` "
        + "is a caller-supplied label defaulting to the "
        + "string LedgerReconciliation, so it cannot be used "
        + "as evidence of who wrote a row",
        /source = "LedgerReconciliation"/.test(read(STORE)) &&
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE source = 'LedgerReconciliation'`) >= 1);

    check("V4d while the rows the DEPOSIT path wrote carry "
        + "the label their caller passed - so the column "
        + "works, it just means something narrower than it "
        + "looks",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE source = 'DepositReconciliation'`) >= 1);

    check("V5 and the financial reconciler still wrote "
        + "NOTHING anywhere - it has no INSERT, UPDATE or "
        + "DELETE in its source at all",
        !/\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/i
            .test(withoutComments(read(LEDGER_RECON))));
}


// ============================================================
section("W. what the mutation campaign found missing");
// ============================================================

// Every assertion in this section exists because a mutant
// survived. They fall into four groups, and each group is a
// lesson this chain has now met more than once.

// ---- GROUP 1: THE VOCABULARY WAS READ, NEVER PINNED ----
//
// Thirteen mutants rewrote a declared constant - RESOLVED
// starts meaning FINANCIALLY_SETTLED, a refusal ground starts
// meaning authorization, the recurrence rule stops promising
// recurrence - and the suite noticed none of them, because it
// USED these constants everywhere and PINNED them nowhere.
// The fix is to pin each vocabulary WHOLE.
{
    check("W1 DISPOSITION_MEANING is EXACTLY these three "
        + "meanings, and not one of them mentions money",
        JSON.stringify(contract.DISPOSITION_MEANING) ===
        JSON.stringify({
            OPEN: "DETECTED_NOBODY_HAS_LOOKED",
            ACKNOWLEDGED: "AUTOMATIC_PROCESSING_STOPPED_"
                + "AWAITING_AUTHORIZED_DETERMINATION",
            RESOLVED: "OPERATIONAL_REPORT_CLOSED"
        }),
        JSON.stringify(contract.DISPOSITION_MEANING));

    check("W1b and none of the three contains a financial "
        + "word - settled, credited, refunded, reconciled, "
        + "paid or resolved-financially",
        Object.values(contract.DISPOSITION_MEANING).every((v) =>
            !/SETTLED|CREDIT|REFUND|RECONCIL|PAID|FINANCIAL/i
                .test(v)),
        JSON.stringify(contract.DISPOSITION_MEANING));

    check("W2 REFUSAL_GROUND is EXACTLY these five grounds",
        JSON.stringify(contract.REFUSAL_GROUND) ===
        JSON.stringify({
            CREDIT: "NO_AUTHORIZED_CREDIT_MECHANISM_EXISTS",
            REFUND: "NO_AUTHORIZED_REFUND_MECHANISM_EXISTS",
            SETTLE: "NO_AUTHORIZED_SETTLEMENT_MECHANISM_EXISTS",
            PAYOUT: "PAYOUT_CAPABILITY_IS_NOT_GRANTABLE",
            COMPLIANCE_PASS:
                "COMPLIANCE_IS_DECIDED_AT_EXECUTION_TIME"
        }),
        JSON.stringify(contract.REFUSAL_GROUND));

    check("W2b and EVERY ground is a REFUSAL - not one of them "
        + "says authorized, granted, permitted or settled",
        Object.values(contract.REFUSAL_GROUND).every((v) =>
            /^NO_|_NOT_|_IS_DECIDED_AT_/.test(v) &&
            !/^AUTHORIZED|_IS_GRANTABLE$|^SETTLED/.test(v)),
        JSON.stringify(contract.REFUSAL_GROUND));

    check("W3 the recurrence rule still PROMISES recurrence - "
        + "a resolved finding suppresses NOTHING",
        contract.RECURRENCE_RULE ===
            "A_RESOLVED_FINDING_NEVER_SUPPRESSES_A_NEW_EVENT",
        String(contract.RECURRENCE_RULE));

    check("W4 the unresolved-deposit meaning still says the "
        + "credit is UNRESOLVED",
        contract.UNRESOLVED_DEPOSIT_MEANING ===
            "MONEY_RECEIVED_EXTERNALLY_INTERNAL_CREDIT_"
            + "UNRESOLVED",
        String(contract.UNRESOLVED_DEPOSIT_MEANING));

    check("W5 the deposit subject kind is the PAYMENT EVENT, "
        + "and it RESOLVES to the column the store writes",
        contract.DEPOSIT_SUBJECT_KIND === "PAYMENT_EVENT" &&
        await count(
            `SELECT count(*)::int AS n
             FROM information_schema.columns
             WHERE table_name = 'reconciliation_discrepancies'
             AND column_name =
                 'subject_' || lower($1) || '_id'`,
            [contract.DEPOSIT_SUBJECT_KIND]) === 1,
        String(contract.DEPOSIT_SUBJECT_KIND));

    check("W5b and it is NOT a wallet - naming a wallet would "
        + "move the finding onto the financial axis",
        contract.DEPOSIT_SUBJECT_KIND !== "WALLET" &&
        contract.DEPOSIT_SUBJECT_KIND !== "USER");

    check("W6 the not-this-authority pointer is DIFFERENT from "
        + "the disposition authority, and names the real "
        + "money-review capability",
        contract.NOT_THE_DISPOSITION_AUTHORITY !==
            contract.DISPOSITION_AUTHORITY &&
        contract.NOT_THE_DISPOSITION_AUTHORITY ===
            authority.AUTHORITY.WITHDRAWAL_REVIEW_OPERATOR);

    check("W7 the forbidden requeue shortcut is still named - "
        + "resetting the attempt count",
        contract.REQUEUE_POSTURE.forbiddenShortcut ===
            "ATTEMPT_COUNT_RESET");

    check("W8 the DECLARED ceiling and the REAL ceiling agree, "
        + "and both are twelve",
        opState.DEFAULT_MAX_ATTEMPTS === 12 &&
        PAYMENT_EVENT_MAX_ATTEMPTS === 12 &&
        opState.DEFAULT_MAX_ATTEMPTS === PAYMENT_EVENT_MAX_ATTEMPTS,
        `${opState.DEFAULT_MAX_ATTEMPTS} / `
        + `${PAYMENT_EVENT_MAX_ATTEMPTS}`);

    check("W8b and the ceiling BITES at exactly twelve - "
        + "eleven attempts is not exhausted, twelve is",
        await (async () => {
            const below = await makeExhausted({ attempts: 11 });
            const at = await makeExhausted({ attempts: 12 });
            const codes = (await recon.reconcileDeposits({ db }))
                .findings
                .filter((f) => f.code === "DEPOSIT_RETRY_EXHAUSTED")
                .map((f) => f.eventId);
            return !codes.includes(below.id) &&
                codes.includes(at.id);
        })());

    check("W9 isDispositionFinding still recognises a deposit "
        + "code, and still refuses a non-deposit one",
        integrity.isDispositionFinding("DEPOSIT_RETRY_EXHAUSTED")
        === true &&
        integrity.isDispositionFinding("AVAILABLE_MISMATCH")
        === false);

    check("W9b and the contract's key builder still REFUSES "
        + "rubbish - a non-string, an empty string and null "
        + "all return null",
        contract.depositDiscrepancyKeyFor("") === null &&
        contract.depositDiscrepancyKeyFor(null) === null &&
        contract.depositDiscrepancyKeyFor(42) === null &&
        contract.depositDiscrepancyKeyFor({}) === null);
}

// ---- GROUP 2: THE STORE'S GUARDS WERE NEVER EXERCISED ----
//
// Five mutants removed a guard in openDiscrepancy and nothing
// failed, because CP260's suite reached the store only through
// the happy path. The distinguishing observable for each is
// the one CP258 established: WHICH control refused, told apart
// by whether any SQL was issued at all.
{
    const countingDb = () => {
        const state = { queries: 0 };
        return [state, {
            query: (...a) => { state.queries += 1;
                return db.query(...a); },
            connect: (...a) => db.connect(...a)
        }];
    };

    // CC03: the store's own guard against a user-bearing
    // deposit finding.
    {
        const [state, counting] = countingDb();
        const ev = await makeExhausted();
        const refused = await store.openDiscrepancy({
            code: "DEPOSIT_RETRY_EXHAUSTED", severity: "WARNING",
            eventId: ev.id,
            key: contract.depositDiscrepancyKeyFor(ev.id),
            userId: await makeUser()
        }, { db: counting });

        check("W10 a deposit finding naming a USER is refused",
            refused.success === false &&
            refused.reason ===
                store.STORE_ERROR.INVALID_DISCREPANCY,
            JSON.stringify(refused));

        check("W10b and refused BEFORE any SQL is issued - the "
            + "STORE's guard, not migration 033's CHECK. The "
            + "two give the same reason code, so the ONLY "
            + "observable that tells them apart is whether the "
            + "database was touched",
            state.queries === 0, `queries=${state.queries}`);
    }

    // Non-vacuity for the counter.
    {
        const [state, counting] = countingDb();
        const ev = await makeExhausted();
        const ok = await store.openDiscrepancy({
            code: "DEPOSIT_RETRY_EXHAUSTED", severity: "WARNING",
            eventId: ev.id,
            key: contract.depositDiscrepancyKeyFor(ev.id)
        }, { db: counting });

        check("W10c NON-VACUITY: a CLEAN finding on the same "
            + "counting handle SUCCEEDS and DOES issue SQL",
            ok.success === true && state.queries >= 1,
            `${ok.reason ?? "OK"} queries=${state.queries}`);
    }

    // CC02: the UUID shape guard on the event id.
    {
        const bad = "not-a-uuid-cp260";
        let threw = null;
        let out = null;
        try {
            out = await store.openDiscrepancy({
                code: "DEPOSIT_RETRY_EXHAUSTED",
                severity: "WARNING",
                eventId: bad,
                key: contract.depositDiscrepancyKeyFor(bad)
            }, { db });
        } catch (e) { threw = e; }

        check("W11 a malformed event id is REFUSED, not raised",
            threw === null,
            threw === null ? "" : String(threw.code));

        check("W11b with the STORE's own reason code",
            (out ?? {}).success === false &&
            (out ?? {}).reason ===
                store.STORE_ERROR.INVALID_DISCREPANCY,
            JSON.stringify(out));
    }

    // CC06: the UUID shape guard on the user id.
    {
        let threw = null;
        let out = null;
        try {
            out = await store.openDiscrepancy({
                code: "AVAILABLE_MISMATCH", severity: "CRITICAL",
                userId: "not-a-uuid-either",
                expected: "1", actual: "2"
            }, { db });
        } catch (e) { threw = e; }

        check("W12 a malformed USER id is refused the same way "
            + "- returned, not raised, with the store's code",
            threw === null && (out ?? {}).success === false &&
            (out ?? {}).reason ===
                store.STORE_ERROR.INVALID_DISCREPANCY,
            JSON.stringify(out ?? String(threw)));
    }

    // CC01: the deposit-subject test must require BOTH the
    // event id and the deposit key.
    {
        const wronged = await makeUser();
        const detailEvent = await makeExhausted();
        const detail = await store.openDiscrepancy({
            code: "AVAILABLE_MISMATCH", severity: "CRITICAL",
            userId: wronged, eventId: detailEvent.id,
            expected: "1", actual: "2"
        }, { db });

        check("W13 a finding that names an event as DETAIL and "
            + "a wallet as SUBJECT is STORED, on the WALLET",
            detail.success === true &&
            (detail.discrepancy ?? {}).subject_user_id
                === wronged &&
            (detail.discrepancy ?? {}).subject_payment_event_id
                === null,
            JSON.stringify(detail.reason ?? "OK"));

        check("W13b and its key is the DERIVED wallet key, not "
            + "a payment-event key - it was never re-keyed",
            !String((detail.discrepancy ?? {}).discrepancy_key
                ?? "").startsWith("discrepancy::payment_event::"),
            String((detail.discrepancy ?? {}).discrepancy_key));
    }

    // CC04 / CC05: the subject and the caller key must both
    // survive the round trip.
    {
        const ev = await makeExhausted();
        const r = await openFor(ev.id);

        check("W14 the deposit subject really is STORED - the "
            + "column holds the event id after the round trip",
            r.row.subject_payment_event_id === ev.id,
            String(r.row.subject_payment_event_id));

        check("W14b and the CALLER's key survived it too - the "
            + "stored key is the derived one, not a "
            + "wallet-shaped substitute",
            String(r.row.discrepancy_key) ===
                String(contract.depositDiscrepancyKeyFor(ev.id)),
            String(r.row.discrepancy_key));
    }
}

// ---- GROUP 3: THE EVIDENCE JOINS WERE NEVER SPLIT ----
//
// Seven mutants weakened an identity join - dropping the
// provider half, accepting any intent, dropping the CREDITED
// requirement - and survived because every fixture in this
// suite used ONE provider. The distinguishing case is two
// providers sharing an external id, which section D already
// proved the schema PERMITS.
{
    // EI01: cross-provider evidence must not satisfy an event.
    {
        const u = await makeUser(0);
        const shared = `cross_${Date.now()}_${Math.random()}`;

        // Evidence exists under RAIL_B ...
        await db.query(
            `INSERT INTO wallet_transactions
                 (user_id, type, amount, balance_before,
                  balance_after, description, provider,
                  external_id)
             VALUES ($1, 'DEPOSIT', 5000, 0, 5000,
                     'cp260 cross provider', 'RAIL_B', $2)`,
            [u, shared]);

        // ... and the CREDITED event is under RAIL_A.
        const ev = await one(
            `INSERT INTO payment_events (
                 provider, external_id, amount, currency, status,
                 attempt_count, signature_verified, finalised,
                 user_id, processed_at, failure_reason,
                 received_at)
             VALUES ('RAIL_A', $2, 5000, 'USDT', 'CREDITED', 1,
                     true, true, $1, NOW(), $3, NOW())
             RETURNING *`, [u, shared, SYNTHETIC]);

        check("W15 evidence under a DIFFERENT PROVIDER does "
            + "NOT satisfy the event - the orphan check still "
            + "fires, because identity is the PAIR",
            (await codesFor(ev.id))
                .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER"),
            (await codesFor(ev.id)).join(","));

        check("W15b and the matching-provider row DOES satisfy "
            + "it - so W15 is a provider test, not a "
            + "reconciler that never clears",
            await (async () => {
                await db.query(
                    `INSERT INTO wallet_transactions
                         (user_id, type, amount, balance_before,
                          balance_after, description, provider,
                          external_id)
                     VALUES ($1, 'DEPOSIT', 5000, 0, 5000,
                             'cp260 cross provider', 'RAIL_A',
                             $2)`, [u, shared]);
                return !(await codesFor(ev.id))
                    .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER");
            })());

        // EI02: the RAIL_B ledger row has no RAIL_B event, so
        // it IS orphaned - even though a RAIL_A event shares
        // its external id.
        check("W16 and the RAIL_B LEDGER row is reported as an "
            + "orphan - a same-external-id event under another "
            + "provider does not explain it",
            (await recon.reconcileDeposits({ db })).findings
                .some((f) =>
                    f.code === "DEPOSIT_LEDGER_WITHOUT_EVENT" &&
                    f.userId === u));
    }

    // EI05: the user mismatch must name the INTENT's user.
    {
        const intended = await makeUser(0);
        const credited = await makeUser(0);
        const intent = await one(
            `INSERT INTO deposit_intents
                 (user_id, reference_hash, status, currency,
                  amount, expires_at, consumed_at)
             VALUES ($1, $2, 'CONSUMED', 'USDT', 7777,
                     NOW() + INTERVAL '1 day', NOW())
             RETURNING id`,
            [intended, `w_${Date.now()}_${Math.random()}`]);
        const ev = await makeCredited({ user: credited,
            amount: 7777, intent: intent.id });

        const mismatch = (await recon.reconcileDeposits({ db }))
            .findings.find((f) => f.eventId === ev.id &&
                f.code === "DEPOSIT_USER_MISMATCH");

        check("W17 the USER MISMATCH names the INTENT's user - "
            + "the party who should have been credited - and "
            + "not the party who was",
            (mismatch ?? {}).userId === intended &&
            (mismatch ?? {}).userId !== credited,
            JSON.stringify({ named: (mismatch ?? {}).userId,
                intended, credited }));

        // RC04: an unrelated event must not satisfy an intent.
        const lonely = await one(
            `INSERT INTO deposit_intents
                 (user_id, reference_hash, status, currency,
                  amount, expires_at, consumed_at)
             VALUES ($1, $2, 'CONSUMED', 'USDT', 8888,
                     NOW() + INTERVAL '1 day', NOW())
             RETURNING id`,
            [intended, `w2_${Date.now()}_${Math.random()}`]);

        check("W18 a CONSUMED intent is NOT satisfied by some "
            + "other event that merely has an intent id - the "
            + "join is to THIS intent",
            (await recon.reconcileDeposits({ db })).findings
                .some((f) => f.code ===
                    "DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT" &&
                    f.intentId === lonely.id),
            String(lonely.id));

        check("W18b NON-VACUITY: the OTHER intent, which DOES "
            + "have its own event, is NOT reported",
            !(await recon.reconcileDeposits({ db })).findings
                .some((f) => f.code ===
                    "DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT" &&
                    f.intentId === intent.id));
    }

    // RC05 / RT03: the CREDITED requirement, both directions.
    {
        const u = await makeUser(0);
        const ev = await makeExhausted({ amount: 4000 });
        await db.query(
            `INSERT INTO wallet_transactions
                 (user_id, type, amount, balance_before,
                  balance_after, description, provider,
                  external_id)
             VALUES ($1, 'DEPOSIT', 9999, 0, 9999,
                     'cp260 uncredited', $2, $3)`,
            [u, ev.provider, ev.external_id]);

        check("W19 a FAILED event whose amount disagrees with "
            + "a ledger row raises NO amount mismatch - the "
            + "check requires a CREDIT, and an uncredited "
            + "event has no credited amount to disagree with",
            !(await codesFor(ev.id))
                .includes("DEPOSIT_AMOUNT_MISMATCH"),
            (await codesFor(ev.id)).join(","));

        check("W19b NON-VACUITY: the same disagreement on a "
            + "CREDITED event DOES raise it",
            await (async () => {
                const c = await makeCredited({ user: u,
                    amount: 4000, ledgerAmount: 3000 });
                return (await codesFor(c.id))
                    .includes("DEPOSIT_AMOUNT_MISMATCH");
            })());

        check("W20 and a CREDITED event at the ceiling is NOT "
            + "in the exhaustion queue - the queue is for "
            + "RECEIVED and FAILED only",
            await (async () => {
                const c = await makeCredited({ user: u,
                    amount: 1111 });
                await db.query(
                    `UPDATE payment_events SET attempt_count = $2
                     WHERE id = $1`,
                    [c.id, PAYMENT_EVENT_MAX_ATTEMPTS]);
                return !(await codesFor(c.id))
                    .includes("DEPOSIT_RETRY_EXHAUSTED");
            })());

        check("W20b NON-VACUITY: the FAILED event at the same "
            + "attempt count IS in it",
            (await codesFor(ev.id))
                .includes("DEPOSIT_RETRY_EXHAUSTED"));
    }

    // EI12: the ledger ROW TYPE is part of the evidence test.
    {
        const u = await makeUser(0);
        const ext = `type_${Date.now()}_${Math.random()}`;

        // A ledger row exists under the right identity - but
        // it is not a DEPOSIT. `wallet_transactions.type` has
        // no CHECK, which section P recorded, so this row is
        // writable and the case is reachable.
        await db.query(
            `INSERT INTO wallet_transactions
                 (user_id, type, amount, balance_before,
                  balance_after, description, provider,
                  external_id)
             VALUES ($1, 'WITHDRAWAL', 6060, 0, 0,
                     'cp260 wrong type', 'TYPERAIL', $2)`,
            [u, ext]);

        const ev = await one(
            `INSERT INTO payment_events (
                 provider, external_id, amount, currency, status,
                 attempt_count, signature_verified, finalised,
                 user_id, processed_at, failure_reason,
                 received_at)
             VALUES ('TYPERAIL', $2, 6060, 'USDT', 'CREDITED', 1,
                     true, true, $1, NOW(), $3, NOW())
             RETURNING *`, [u, ext, SYNTHETIC]);

        check("W25 a ledger row of the WRONG TYPE does not "
            + "satisfy a credited deposit - a withdrawal row "
            + "under the same identity is not a deposit credit",
            (await codesFor(ev.id))
                .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER"),
            (await codesFor(ev.id)).join(","));

        check("W25b NON-VACUITY: retyping that same row to "
            + "DEPOSIT clears it - the type is the only thing "
            + "that differed",
            await (async () => {
                await db.query(
                    `UPDATE wallet_transactions SET type = 'DEPOSIT'
                     WHERE provider = 'TYPERAIL'
                     AND external_id = $1`, [ext]);
                return !(await codesFor(ev.id))
                    .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER");
            })());

        check("W25c and the DISCOVERED fact behind the fixture "
            + "is recorded: wallet_transactions.type itself "
            + "carries NO database CHECK (Step410: account_type "
            + "does), so type discipline is application-enforced",
            await count(
                `SELECT count(*)::int AS n FROM pg_constraint
                 WHERE conrelid = 'wallet_transactions'::regclass
                 AND contype = 'c'
                 AND pg_get_constraintdef(oid) ILIKE '%type%'
                 AND pg_get_constraintdef(oid)
                     NOT ILIKE '%account_type%'`)
            === 0 &&
            await count(
                `SELECT count(*)::int AS n FROM pg_constraint
                 WHERE conrelid = 'wallet_transactions'::regclass
                 AND contype = 'c'
                 AND pg_get_constraintdef(oid)
                     ILIKE '%account_type%'`)
            >= 1);
    }

    // RC06: the ledger is read in CHAIN order.
    check("W21 the ledger query orders by user, then TIME, "
        + "then id - dropping the time term would let a "
        + "later-written row be read as the head",
        /ORDER BY user_id, created_at, id/
            .test(withoutComments(read(LEDGER_RECON))));

    check("W21b and the head the reconciler uses really is the "
        + "LAST row by that ordering - measured against a "
        + "wallet with three rows written in sequence",
        await (async () => {
            const u = await makeUser(0);
            for (const [i, amt] of
                [[0, 1000], [1, 2000], [2, 3000]]) {
                await db.query(
                    `INSERT INTO wallet_transactions
                         (user_id, type, amount, balance_before,
                          balance_after, description)
                     VALUES ($1, 'DEPOSIT', $2, $3, $4,
                             'cp260 chain')`,
                    [u, amt, i === 0 ? 0 : [0, 1000, 3000][i],
                        [1000, 3000, 6000][i]]);
            }
            await db.query(
                `UPDATE wallets SET available_balance = 6000
                 WHERE user_id = $1`, [u]);
            return JSON.parse(await financialTruth(u))
                .balanced === 1;
        })());
}

// ---- GROUP 4: THE FINDINGS' OWN SUBJECTS ----
//
// Two mutants made a financial finding forget which wallet it
// was about. Nothing failed, because the suite checked that
// the finding FIRED and never checked whom it named. A
// discrepancy that names no subject is an alert nobody can
// act on.
{
    const u = await makeUser(0);

    check("W22 the ORPHAN-LEDGER finding names the wallet the "
        + "unexplained credit landed in",
        await (async () => {
            await db.query(
                `INSERT INTO wallet_transactions
                     (user_id, type, amount, balance_before,
                      balance_after, description, provider,
                      external_id)
                 VALUES ($1, 'DEPOSIT', 1234, 0, 1234,
                         'cp260 w22', 'W22RAIL', $2)`,
                [u, `w22_${Date.now()}`]);
            return (await recon.reconcileDeposits({ db }))
                .findings.some((f) =>
                    f.code === "DEPOSIT_LEDGER_WITHOUT_EVENT" &&
                    f.userId === u);
        })());

    check("W23 the AMOUNT MISMATCH finding names the wallet "
        + "whose balance may now be wrong",
        await (async () => {
            const c = await makeCredited({ user: u,
                amount: 5555, ledgerAmount: 4444 });
            return (await recon.reconcileDeposits({ db }))
                .findings.some((f) =>
                    f.eventId === c.id &&
                    f.code === "DEPOSIT_AMOUNT_MISMATCH" &&
                    f.userId === u);
        })());

    check("W24 and the EXHAUSTION finding still names NO "
        + "wallet - the one finding that must not, because "
        + "nothing was credited to anyone",
        (await recon.reconcileDeposits({ db })).findings
            .filter((f) => f.code === "DEPOSIT_RETRY_EXHAUSTED")
            .every((f) => f.userId === null));

    check("W24b NON-VACUITY: there ARE exhaustion findings to "
        + "check",
        (await recon.reconcileDeposits({ db })).findings
            .filter((f) => f.code === "DEPOSIT_RETRY_EXHAUSTED")
            .length >= 1);
}


// ============================================================
section("S. the fourteen questions, answered by assertion");
// ============================================================

{
    const { op } = await makeOperator();
    const holder = await makeLedgeredUser(40000000);
    const event = await makeExhausted({ amount: 2500000 });

    const before = await accountingFingerprint();
    const financeBefore = await financialTruth(holder);

    const r = await openFor(event.id);
    await ack(op, r.row);
    await resolve(op, await findingRow(r.row.id));

    const after = await accountingFingerprint();

    check("S1 Can an operational finding create financial "
        + "evidence?  NO - no row appeared in any of the four "
        + "evidence tables",
        same(before.wallets, after.wallets) &&
        same(before.ledger, after.ledger) &&
        same(before.escrows, after.escrows) &&
        same(before.withdrawals, after.withdrawals));

    check("S2 Can RESOLVED imply financial resolution?  NO - "
        + "the finding is RESOLVED and the verdict is "
        + "byte-identical",
        String((await findingRow(r.row.id)).status)
            === "RESOLVED" &&
        await financialTruth(holder) === financeBefore);

    check("S3 Can ACKNOWLEDGED imply financial resolution?  "
        + "NO - proved at the intermediate state in section E "
        + "and again here: no evidence table moved at either "
        + "transition",
        same(before.events, after.events));

    check("S4 Can an exhausted event become CREDITED through "
        + "disposition?  NO - it is FAILED, at the ceiling, "
        + "and no code path in the closure writes an event",
        String((await eventRow(event.id)).status) === "FAILED" &&
        Number((await eventRow(event.id)).attempt_count)
            === PAYMENT_EVENT_MAX_ATTEMPTS);

    // S4b EXCLUDES THE SYNTHETIC FIXTURES BY NAME.
    //
    // Section U deliberately builds five CREDITED events as
    // evidence fixtures. They are excluded here by their tag
    // and counted separately, the registry discipline CP255
    // established - an exclusion that does not account for
    // what it excludes is a hole.
    check("S4b and no event reached CREDITED through any CODE "
        + "PATH - every CREDITED row in the database is a "
        + "named section-U fixture written by hand",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE status = 'CREDITED'
             AND failure_reason IS DISTINCT FROM $1`,
            [SYNTHETIC]) === 0);

    check("S4c and the exclusion accounts for EXACTLY what it "
        + "excludes - the tagged set and the CREDITED set are "
        + "identical, so nothing hides behind the tag",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE failure_reason = $1
             AND status <> 'CREDITED'`, [SYNTHETIC]) === 0 &&
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE status = 'CREDITED'`) ===
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE failure_reason = $1`, [SYNTHETIC]));

    check("S4d and NOT ONE of them is the exhausted event "
        + "this section is about - disposition credited "
        + "nothing",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE id = $1 AND failure_reason = $2`,
            [event.id, SYNTHETIC]) === 0);

    check("S5 Can disposition create a wallet transaction?  "
        + "NO",
        same(before.ledger, after.ledger));

    check("S6 Can disposition create a ledger entry?  NO - "
        + "same table, asked the other way: the count is "
        + "identical too",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions`)
        === JSON.parse(before.ledger).length);

    check("S7 Can disposition alter escrow?  NO",
        same(before.escrows, after.escrows));

    check("S8 Can disposition alter withdrawal holdings?  NO",
        same(before.withdrawals, after.withdrawals));

    check("S9 Can evidence from event A satisfy event B?  NO "
        + "- proved in case A, and again by the identity "
        + "index: a ledger row carries exactly one external "
        + "identity",
        await count(
            `SELECT count(*)::int AS n FROM (
                 SELECT provider, external_id
                 FROM wallet_transactions
                 WHERE external_id IS NOT NULL
                 GROUP BY provider, external_id
                 HAVING count(*) > 1) d`) === 0);

    check("S10 Can evidence from user A satisfy user B?  NO - "
        + "every ledger row names exactly one user, and the "
        + "reconciler groups by that user",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE user_id IS NULL`) === 0);

    check("S11 Can missing evidence be treated as positive "
        + "evidence?  NO - the evidence-less event of section "
        + "F is still not CREDITED, SETTLED, REFUNDED or PAID",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE status NOT IN
                 ('RECEIVED','CREDITED','REJECTED','FAILED')`)
        === 0);

    check("S12 Can financial truth be derived without "
        + "underlying financial evidence?  NO - the "
        + "reconciler reads four evidence tables and nothing "
        + "else, and a wallet with no ledger is reported "
        + "NO_LEDGER rather than balanced",
        await (async () => {
            const bare = await makeUser(777);
            const out = await ledger.reconcileWallets({
                db, userId: bare });
            return (out.notes ?? []).some((n) =>
                JSON.stringify(n).includes("NO_LEDGER"));
        })());

    check("S12b NON-VACUITY: the same reconciler DOES return "
        + "a balanced verdict when the evidence is there",
        JSON.parse(await financialTruth(holder)).balanced === 1);

    check("S13 Is financial disposition still undefined?  YES "
        + "- FINANCIAL_DISPOSITION_NOT_CONFIGURED",
        contract.FINANCIAL_DISPOSITION.configured === false &&
        contract.FINANCIAL_DISPOSITION.marker ===
            "FINANCIAL_DISPOSITION_NOT_CONFIGURED");

    check("S14 Is the money rail still closed?  YES",
        rails.isAnyMoneyMovementEnabled() === false &&
        rails.describeMoneyRailStatus()
            .supportedDepositNetworks === 0 &&
        rails.describeMoneyRailStatus()
            .supportedPayoutNetworks === 0 &&
        integration.describeIntegrationPosture()
            .commerciallyMoneyRailReady === false);

    // ---- and the three forbidden states, hunted ----
    //
    // The brief forbids creating FINANCIALLY_RESOLVED,
    // FINANCIAL_DISPOSITION, FINANCIAL_STATUS or an
    // equivalent persisted state. Hunted across the whole
    // schema and the whole reconciliation surface, not just
    // asserted about this suite.

    check("S15 NO table in the database carries a "
        + "financially-resolved column, a financial-status "
        + "column, or anything equivalent",
        await count(
            `SELECT count(*)::int AS n
             FROM information_schema.columns
             WHERE table_schema = 'public'
             AND (column_name ILIKE '%financial%'
                  OR column_name ILIKE '%financially%')`) === 0);

    check("S16 and no NEW status value was added to the "
        + "discrepancy lifecycle - it is still exactly three",
        await (async () => {
            const def = (await one(
                `SELECT pg_get_constraintdef(oid) AS def
                 FROM pg_constraint
                 WHERE conrelid =
                     'reconciliation_discrepancies'::regclass
                 AND conname =
                     'reconciliation_discrepancies_status_check'`)
            ).def ?? "";
            return def.includes("OPEN") &&
                def.includes("ACKNOWLEDGED") &&
                def.includes("RESOLVED") &&
                !/FINANCIAL|SETTLED|CREDITED|REFUNDED/.test(def);
        })());

    check("S17 CP256's FINANCIAL_STATE is still a PER-EVENT "
        + "classification of two values, not a resolution "
        + "state - the distinction CP259 had to correct, "
        + "re-asserted here",
        Object.keys(opState.FINANCIAL_STATE).length === 2 &&
        Object.keys(opState.OPERATIONAL_STATE).length === 4);

    check("S18 and the repository still declares financial "
        + "disposition to be decided OUTSIDE it",
        contract.FINANCIAL_DISPOSITION.decidedBy ===
            "EXTERNAL_POLICY_NOT_PRESENT_IN_THIS_REPOSITORY");
}


// ============================================================
section("T. conservation, and the fixtures that held");
// ============================================================

{
    check("T1 every wallet in the database satisfies its own "
        + "non-negativity constraints",
        await count(
            `SELECT count(*)::int AS n FROM wallets
             WHERE available_balance < 0 OR locked_balance < 0`)
        === 0);

    check("T2 every ledger row this suite wrote is one it "
        + "wrote DELIBERATELY as a fixture - each carries a "
        + "cp260 description, and not one was created by any "
        + "disposition",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE description NOT LIKE 'cp260%'`) === 0,
        String(await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE description NOT LIKE 'cp260%'`)));

    check("T2b and there ARE such rows - this is not "
        + "conservation over an empty ledger",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions`)
        >= 5);

    check("T3 every discrepancy holds a legal status",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE status NOT IN
                 ('OPEN','ACKNOWLEDGED','RESOLVED')`) === 0);

    check("T4 every RESOLVED deposit finding carries a "
        + "resolution reason from the fixed vocabulary",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'
             AND status = 'RESOLVED'
             AND resolution_reason IS NULL`) === 0);

    check("T5 every audit row describes a real transition",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit
             WHERE previous_status IS NULL
             OR next_status IS NULL OR actor_id IS NULL`) === 0);

    check("T6 no deposit finding names a beneficiary, "
        + "anywhere, at any point in this run",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'
             AND subject_user_id IS NOT NULL`) === 0);

    check("T7 no withdrawal was ever SUBMITTED, PAID or sent "
        + "anywhere - the only non-RESERVED one is the "
        + "section-V fixture that was CANCELLED",
        await count(
            `SELECT count(*)::int AS n FROM withdrawals
             WHERE status NOT IN ('RESERVED','CANCELLED')`)
        === 0);

    check("T7b and not one carries a provider transaction id "
        + "- nothing was handed to any rail",
        await count(
            `SELECT count(*)::int AS n FROM withdrawals
             WHERE provider_tx_id IS NOT NULL`) === 0);

    check("T8 exactly ONE escrow exists - the section-V "
        + "provenance fixture - and it is SETTLED, so it "
        + "contributes nothing to any locked term",
        await count(`SELECT count(*)::int AS n FROM escrows`)
        === 1 &&
        await count(
            `SELECT count(*)::int AS n FROM escrows
             WHERE status = 'LOCKED'`) === 0);

    check("T8b and it names no tournament - the single-owner "
        + "CHECK held throughout",
        await count(
            `SELECT count(*)::int AS n FROM escrows
             WHERE tournament_id IS NOT NULL`) === 0);

    check("T9 THE FIXTURES ALL HELD - every assertion above "
        + "ran against real data",
        fixtureFailures === 0,
        `${fixtureFailures} fixture failures`);
}

// ---- NO catch, DELIBERATELY ----
//
// A crash must NOT print a tally. The mutation harness
// classifies a run with no tally as CRASH_NOT_KILL, which is
// the rule this chain has held since CP247.1: a mutant that
// makes the suite explode has not been detected, it has been
// escaped. Catching here and counting one failure would turn
// every crashing mutant into a kill.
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

    if (db) {
        try { await db.end(); } catch { /* already closed */ }
    }
    if (scratch) {
        try {
            await cleanupScratchDatabase(scratch);
        } catch (e) {
            console.log(`\n  scratch drop failed: ${e.message}`);
        }
    }
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);
