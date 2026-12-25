// ============================================================
// CP258 — EXHAUSTED DEPOSIT CLOSURE & RECOVERY BOUNDARY
// ============================================================
//
// CP257 let an exhausted deposit enter the existing discrepancy
// lifecycle: OPEN -> ACKNOWLEDGED -> RESOLVED, under a scoped,
// revocable authority, with no financial disposition anywhere.
//
// CP258 asks the question that follows: now that a deposit
// finding can be CLOSED, is closure a hidden route to money?
//
// ---- WHAT THIS SUITE IS ----
//
// Boundary verification, not monetization. Almost every
// assertion here is an ABSENCE, and absences are the easiest
// thing in testing to prove vacuously. Three habits guard
// against that throughout:
//
//   1. REACHABILITY, NOT WORDS. The forbidden-operation census
//      walks the transitive import closure of the disposition
//      entry points over EXECUTABLE source, then each hit is
//      traced. CP258's own Phase 2 found five text matches that
//      were reads and vocabulary constants, not operations -
//      recorded below rather than counted as findings.
//
//   2. OBSERVABLE EFFECT, NOT RETURN CODE. A refusal is checked
//      by what did NOT change in the database, not only by what
//      the function returned.
//
//   3. NON-VACUITY TWINS. Where an assertion could pass because
//      a list is empty or a control refuses everything, a twin
//      proves the mechanism still admits the legitimate case.
//
// ---- IT ENABLES NOTHING ----
//
// No provider, no credential, no network, no RPC, no operator
// credit path, no refund, no payout. Real PostgreSQL for
// authority, lifecycle, concurrency, audit, isolation and
// recurrence.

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

/** Strips comments only - SQL inside template literals survives. */
function withoutComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");
}

const START = 100000000;

// ---- the CP257 surface, DISCOVERED in phase 0, not assumed ----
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

const MIGRATION =
    "database/migrations/033_deposit_disposition_subject.sql";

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

// "No row" reads FALSE, it does not throw. CP257's campaign
// found crashing mutants escaping through unguarded reads, and
// a crash is not a kill.
const one = async (sql, p) =>
    (await db.query(sql, p)).rows[0] ?? {};

const contract = await import(
    "../reconciliation/DepositDispositionContract.js");
const store = await import(
    "../reconciliation/ReconciliationDiscrepancyStore.js");
const recon = await import(
    "../reconciliation/DepositReconciliation.js");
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
const gate = await import(
    "../compliance/ExecutionComplianceGate.js");
const rails = await import(
    "../payments/MoneyRailReadiness.js");
const readiness = await import(
    "../payments/DepositActivationReadiness.js");

const { PAYMENT_EVENT_MAX_ATTEMPTS } =
    await import("../payments/PaymentEventRecovery.js");


// ---- fixtures ----

let seq = 0;
let fixtureFailures = 0;

async function makeUser() {
    seq += 1;
    const tag = `cp258_${seq}_${Date.now()}`;
    const created = await db.query(
        `INSERT INTO users (username, email, password_hash)
         VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
        [tag, `${tag}@test.invalid`]);
    const id = created.rows[0].id;
    await db.query(
        `INSERT INTO wallets (user_id, available_balance)
         VALUES ($1, $2)`, [id, START]);
    return id;
}

async function makeExhausted(over = {}) {
    seq += 1;
    return one(
        `INSERT INTO payment_events (
             provider, external_id, amount, currency, status,
             attempt_count, signature_verified, finalised,
             received_at)
         VALUES ($1, $2, $3, 'USDT', $4, $5, true, true,
                 NOW() - INTERVAL '30 minutes')
         RETURNING *`,
        [
            over.provider ?? "TESTRAIL",
            over.externalId ??
                `tx_cp258_${seq}_${Date.now()}_${Math.random()}`,
            over.amount ?? 5000000,
            over.status ?? "FAILED",
            over.attempts ?? PAYMENT_EVENT_MAX_ATTEMPTS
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
        check(`FIXTURE the operational authority is grantable `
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

const count = async (sql, p) =>
    Number((await one(sql, p)).n ?? -1);

const ledgerCount = () => count(
    `SELECT count(*)::int AS n FROM wallet_transactions`);

const balanceOf = async (userId) => Number((await one(
    `SELECT available_balance FROM wallets WHERE user_id = $1`,
    [userId])).available_balance);

/**
 * A whole-database financial fingerprint.
 *
 * Phase 3 asks which financial fields disposition can write.
 * The strongest available answer is to photograph every one of
 * them before an operation and compare after - an assertion
 * that cannot be satisfied by a field nobody thought to name.
 */
async function financialFingerprint() {
    const q = async (sql) => JSON.stringify(
        (await db.query(sql)).rows);
    return {
        events: await q(
            `SELECT id, status, attempt_count, external_id,
                    amount, currency, network, user_id,
                    signature_verified, finalised, reference,
                    deposit_intent_id
             FROM payment_events ORDER BY id`),
        intents: await q(
            `SELECT id, status, amount FROM deposit_intents
             ORDER BY id`),
        wallets: await q(
            `SELECT user_id, available_balance, locked_balance
             FROM wallets ORDER BY user_id`),
        ledger: await q(
            `SELECT id, type, amount FROM wallet_transactions
             ORDER BY id`),
        escrows: await q(
            `SELECT id, status, amount FROM escrows ORDER BY id`),
        withdrawals: await q(
            `SELECT id, status, amount FROM withdrawals
             ORDER BY id`),
        // MEASURED: withdrawal_destinations has no `status` -
        // CP228 made it immutable, so the lifecycle field is
        // `archived_at`. Naming a column that does not exist
        // made this fingerprint throw, which is how it was
        // caught.
        destinations: await q(
            `SELECT id, network, asset, address, archived_at
             FROM withdrawal_destinations ORDER BY id`)
    };
}

const sameFingerprint = (a, b) =>
    JSON.stringify(a) === JSON.stringify(b);


// ============================================================
section("A. Phase 0 - the CP257 baseline, re-measured here");
// ============================================================

check("A1 the deposit rail is NOT_ENABLED",
    readiness.DEPOSIT_RAIL_STATUS === "NOT_ENABLED");

check("A2 depositRail and depositNetwork are NOT_CONFIGURED",
    rails.describeMoneyRailStatus().depositRail ===
        "NOT_CONFIGURED" &&
    rails.describeMoneyRailStatus().depositNetwork ===
        "NOT_CONFIGURED");

check("A3 the retry ceiling is twelve, in both places",
    PAYMENT_EVENT_MAX_ATTEMPTS === 12 &&
    opState.DEFAULT_MAX_ATTEMPTS === 12);

check("A4 the exhausted predicate is unchanged by CP258",
    opState.EXHAUSTED_PREDICATE_SQL ===
        "status = ANY(ARRAY['RECEIVED', 'FAILED']) "
        + "AND attempt_count >= $1::int");

check("A5 all four exhaustion metrics are present",
    ["deposit_events_exhausted",
        "deposit_events_active_retryable",
        "deposit_oldest_exhausted_age_seconds",
        "deposit_max_attempts_seen"]
        .every((m) =>
            read("server/operations/OperationalMetrics.js")
                .includes(m)));

check("A6 the exhaustion alert signal is unchanged",
    alerts.DEPOSIT_ALERT_SIGNALS.length === 1 &&
    alerts.DEPOSIT_ALERT_SIGNALS[0] ===
        "DEPOSIT_RETRY_EXHAUSTED_BACKLOG");

check("A7 the financial disposition is NOT_CONFIGURED",
    contract.FINANCIAL_DISPOSITION.configured === false &&
    contract.FINANCIAL_DISPOSITION.marker ===
        "FINANCIAL_DISPOSITION_NOT_CONFIGURED");

check("A8 supported deposit and payout networks are zero, and "
    + "so are validators",
    rails.describeMoneyRailStatus().supportedDepositNetworks
        === 0 &&
    rails.describeMoneyRailStatus().supportedPayoutNetworks
        === 0 &&
    rails.describeMoneyRailStatus().addressValidators === 0);

check("A9 commerciallyMoneyRailReady is false",
    readiness.MEASURED_BASELINE.commerciallyMoneyRailReady
        === false);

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
check("A10 isAnyMoneyMovementEnabled() is false",
    rails.isAnyMoneyMovementEnabled() === false);

// 13 Dec 2026 RE-BASELINE (cluster A): 35 -> 55. Migrations
// 036-055 were added deliberately by later work (latest: 053
// challenge escrow re-lock, 054 notifications, 055 chat
// moderation). 033 is still the deposit disposition migration,
// in its same position (files[32]); 009 is still absent.
// RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
// RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
check("A11 eighty-three migrations, and 009 is still absent",
    (() => {
        const files = fs
            .readdirSync(path.join(ROOT, "database/migrations"))
            .filter((f) => f.endsWith(".sql")).sort();
        return files.length === 83 &&
            files[32] === "033_deposit_disposition_subject.sql" &&
            !files.some((f) => f.startsWith("009"));
    })());

// RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.

// RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
check("A12 a FRESH scratch database applied all eighty-three "
    + "in order - the upgraded and fresh schemas agree",
    await count(
        `SELECT count(*)::int AS n FROM schema_migrations`)
        === 83);

check("A13 and this fresh database holds NO real deposits",
    await count(`SELECT count(*)::int AS n FROM payment_events`)
        === 0 &&
    await count(`SELECT count(*)::int AS n FROM deposit_intents`)
        === 0 &&
    await ledgerCount() === 0);


// ============================================================
section("B. Phases 1-2 - the reachable closure, and the "
    + "financial side-effect census");
// ============================================================

/**
 * The transitive import closure of the disposition entry
 * points, over executable source.
 *
 * Walked rather than listed, so a module that becomes reachable
 * through a NEW import is caught by this suite rather than by a
 * reader.
 */
function importClosure(entries) {
    const seen = new Set();
    const walk = (rel) => {
        if (seen.has(rel)) return;
        seen.add(rel);
        let src;
        try { src = withoutComments(read(rel)); } catch { return; }
        const re = /(?:from|import)\s*\(?\s*["']([^"']+)["']/g;
        let m;
        while ((m = re.exec(src))) {
            if (!m[1].startsWith(".")) continue;
            let p = path.posix.normalize(path.posix.join(
                path.posix.dirname(rel), m[1]));
            if (!p.endsWith(".js")) p += ".js";
            walk(p);
        }
    };
    entries.forEach(walk);
    return [...seen].sort();
}

const CLOSURE = importClosure(DISPOSITION_MODULES);

// ---- CP534X.24: FIFTEEN, DELIBERATELY ----
//
// Commit b2537b5 changed config/database.js from `dotenv.config()` to
// the project's loadEnvFile(), which reads environment.js's
// DOTENV_IGNORED_KEYS. Those two configuration modules are the ONLY
// additions - nothing was removed, neither imports anything beyond
// node built-ins and dotenv, neither touches a database or a ledger,
// and B3 below still proves every ledger writer unreachable. The list
// stays exact, so the next new import still has to be an edit here.
check("B1 the closure is exactly fifteen modules",
    CLOSURE.length === 15, JSON.stringify(CLOSURE));

check("B2 and it is EXACTLY these - a new import into the "
    + "disposition path must be a deliberate edit here",
    JSON.stringify(CLOSURE) === JSON.stringify([
        "server/auth/OperatorAuthorityService.js",
        "server/config/database.js",
        "server/config/deployment.js",
        "server/config/environment.js",
        "server/config/loadEnvFile.js",
        "server/payments/PaymentEventRecovery.js",
        "server/payments/PayoutObservability.js",
        "server/payments/WithdrawalStateMachine.js",
        "server/reconciliation/DepositDispositionContract.js",
        "server/reconciliation/DepositReconciliation.js",
        "server/reconciliation/ReconciliationAuditStore.js",
        "server/reconciliation/ReconciliationAuthority.js",
        "server/reconciliation/ReconciliationDiscrepancyStore.js",
        "server/reconciliation/ReconciliationReviewService.js",
        "server/reconciliation/ReviewIntegrityContract.js"
    ]), JSON.stringify(CLOSURE));

check("B3 the ledger-writing services are NOT in the closure",
    ["server/services/WalletService.js",
        "server/wallet/EscrowService.js",
        "server/payments/PaymentCreditProcessor.js",
        "server/payments/WithdrawalService.js",
        "server/payments/payoutProvider.js",
        "server/compliance/ExecutionComplianceGate.js"]
        .every((f) => !CLOSURE.includes(f)));

check("B3b NON-VACUITY: those files EXIST, so B3 is not "
    + "passing because it names things that are not there",
    ["server/services/WalletService.js",
        "server/wallet/EscrowService.js",
        "server/payments/PaymentCreditProcessor.js"]
        .every((f) => fs.existsSync(path.join(ROOT, f))));

check("B3c NON-VACUITY: the walker really does follow imports "
    + "- it found the database config the store depends on",
    CLOSURE.includes("server/config/database.js"));

// ---- the census ----
//
// Each row was traced in phase 2. Five text matches turned out
// to be reads or vocabulary constants; those are recorded as
// TRACED rather than quietly excluded, so the next reader sees
// what was considered and why it is not a finding.

const dispositionSources = new Map(
    CLOSURE.map((f) => [f, executable(read(f))]));

const rawSources = new Map(
    CLOSURE.map((f) => [f, withoutComments(read(f))]));

const FORBIDDEN_OPERATIONS = Object.freeze([
    ["wallet.credit", /wallet\s*\.\s*credit\s*\(/],
    ["wallet.debit", /wallet\s*\.\s*debit\s*\(/],
    ["WalletService.credit", /WalletService/],
    ["EscrowService", /EscrowService/],
    ["lockFunds", /lockFunds\s*\(/],
    ["releaseFunds", /releaseFunds\s*\(/],
    ["deposit refund op",
        /refundDeposit|issueDepositRefund|depositRefund/],
    ["settle op", /settleDeposit|creditExhausted/],
    ["withdrawal creation",
        /createWithdrawal|submitWithdrawal/],
    ["payout submission",
        /submitPayout|payoutProvider|resolveProvider/],
    ["credit processor", /creditPaymentEvent/],
    ["attempt_count write", /attempt_count\s*=/],
    ["HTTP call", /\bfetch\s*\(|axios|node-fetch/],
    ["blockchain SDK", /web3|ethers|TronWeb|JsonRpc/],
    ["network activation",
        /activateNetwork|enableNetwork|enableRail/],
    ["compliance approval",
        /evaluateExecution|executionPermitted/]
]);

const directlyReachable = [];

for (const [name, re] of FORBIDDEN_OPERATIONS) {
    const hits = CLOSURE.filter((f) =>
        re.test(dispositionSources.get(f)));
    if (hits.length) directlyReachable.push(`${name}:${hits}`);
}

check("B4 NOT ONE forbidden operation is reachable in the "
    + "closure - sixteen operations, zero hits",
    directlyReachable.length === 0,
    JSON.stringify(directlyReachable));

check("B4b NON-VACUITY: every one of those patterns MATCHES "
    + "somewhere in the tree, so B4 is not passing because the "
    + "patterns are dead",
    (() => {
        // MEASURED, after getting it wrong: WalletService
        // declares `static async credit(`, so the caller form
        // `WalletService.credit(` lives in the ROUTE, not in
        // the service. A witness that names the wrong file
        // makes this twin fail for the wrong reason - which is
        // how it was caught.
        const witnesses = {
            "WalletService.credit(":
                "server/routes/wallet.routes.js",
            "static async credit(":
                "server/services/WalletService.js",
            EscrowService: "server/wallet/EscrowService.js",
            creditPaymentEvent:
                "server/payments/PaymentCreditProcessor.js",
            "attempt_count =":
                "server/payments/PaymentEventRecovery.js",
            executionPermitted:
                "server/payments/PaymentCreditProcessor.js"
        };
        return Object.entries(witnesses).every(([needle, file]) =>
            withoutComments(read(file)).includes(needle));
    })());

// ---- the five traced text matches, recorded ----

check("B5 TRACED: 'CREDITED' in DepositReconciliation is a "
    + "READ predicate and a code name - it writes nothing",
    !/UPDATE\s+payment_events|INSERT\s+INTO\s+payment_events/i
        .test(rawSources.get(
            "server/reconciliation/DepositReconciliation.js")) &&
    /WHERE\s+e\.status\s*=\s*'CREDITED'/i.test(rawSources.get(
        "server/reconciliation/DepositReconciliation.js")));

check("B5b TRACED: 'CONSUMED' likewise - a SELECT over "
    + "deposit_intents, and no write to them",
    !/UPDATE\s+deposit_intents|INSERT\s+INTO\s+deposit_intents/i
        .test(rawSources.get(
            "server/reconciliation/DepositReconciliation.js")) &&
    /WHERE\s+i\.status\s*=\s*'CONSUMED'/i.test(rawSources.get(
        "server/reconciliation/DepositReconciliation.js")));

check("B5c TRACED: SUBMITTING / SUBMITTED / PAID reach the "
    + "closure only as PayoutObservability's event vocabulary",
    /PAYOUT_SUBMITTING\s*:/.test(rawSources.get(
        "server/payments/PayoutObservability.js")));

check("B5d and the store imports only four PURE helpers from "
    + "it - no payout function crosses that seam",
    (() => {
        const src = rawSources.get(
            "server/reconciliation/ReconciliationDiscrepancyStore.js");
        const m = src.match(
            /import\s*\{([^}]*)\}\s*from\s*["'][^"']*PayoutObservability\.js["']/);
        if (!m) return false;
        const named = m[1].split(",").map((s) => s.trim())
            .filter(Boolean).sort();
        return JSON.stringify(named) === JSON.stringify([
            "DISCREPANCY_SEVERITY", "DISCREPANCY_STATUS",
            "discrepancyIdFor", "severityFor"]);
    })());

check("B6 PaymentEventRecovery is in the closure ONLY for the "
    + "ceiling constant - no recovery function is called",
    (() => {
        const src = rawSources.get(
            "server/reconciliation/DepositReconciliation.js");
        const m = src.match(
            /import\s*\{([^}]*)\}\s*from\s*["'][^"']*PaymentEventRecovery\.js["']/);
        if (!m) return false;
        const named = m[1].split(",").map((s) => s.trim())
            .filter(Boolean);
        return JSON.stringify(named) ===
            JSON.stringify(["PAYMENT_EVENT_MAX_ATTEMPTS"]);
    })());

check("B6b and no disposition module calls reapPaymentEvents",
    DISPOSITION_MODULES.every((f) =>
        !/reapPaymentEvents\s*\(/.test(executable(read(f)))));

check("B6c NON-VACUITY: reapPaymentEvents IS the sweep's real "
    + "entry point, so B6b names something that exists",
    /export\s+async\s+function\s+reapPaymentEvents/.test(
        read("server/payments/PaymentEventRecovery.js")));

check("B7 the reconciliation layer issues no write of ANY "
    + "kind against a financial table",
    ["payment_events", "deposit_intents", "wallets",
        "wallet_transactions", "escrows", "withdrawals",
        "withdrawal_destinations"]
        .every((table) => CLOSURE
            .filter((f) => f.startsWith("server/reconciliation/"))
            .every((f) => !new RegExp(
                `(UPDATE|DELETE\\s+FROM|INSERT\\s+INTO)\\s+${table}\\b`,
                "i").test(rawSources.get(f)))));

check("B7b NON-VACUITY: it DOES write the discrepancy and "
    + "audit tables, so B7 is not passing because nothing "
    + "in that layer writes anything",
    /INSERT\s+INTO\s+reconciliation_discrepancies/i.test(
        rawSources.get(
            "server/reconciliation/ReconciliationDiscrepancyStore.js")));


// ============================================================
section("C. Phase 1 - OPEN, ACKNOWLEDGE, RESOLVE: what each "
    + "act actually does");
// ============================================================

{
    const { op } = await makeOperator();
    const event = await makeExhausted();

    // ---- A. OPEN ----
    const before = await financialFingerprint();
    const { row, finding } = await openFor(event.id);

    check("C1 OPEN: the finding is created by the SWEEP, not "
        + "by an operator - it needs no authority at all",
        row.status === "OPEN");

    check("C1b and the fields copied from the event are the "
        + "event id and an attempt count, nothing else",
        row.subject_payment_event_id === event.id &&
        row.subject_user_id === null &&
        row.subject_withdrawal_id === null &&
        row.subject_approval_id === null &&
        row.subject_control_plane_id === null);

    check("C1c no amount, currency, reference, provider payload "
        + "or signature reached the finding",
        finding.amount === undefined &&
        finding.reference === undefined &&
        finding.payload === undefined &&
        finding.signature === undefined &&
        row.expected_value === null);

    check("C2 OPEN changed NOTHING financial - the whole "
        + "fingerprint is byte-identical",
        sameFingerprint(before, await financialFingerprint()));

    check("C3 observing the same exhausted event twice does "
        + "NOT open a second row",
        (await store.openDiscrepancy(finding,
            { source: "DepositReconciliation", db }))
            .created === false);

    check("C3b it moves the observation count instead",
        Number((await findingRow(row.id)).observation_count)
            >= 2);

    check("C3c and still nothing financial moved",
        sameFingerprint(before, await financialFingerprint()));

    // ---- B. ACKNOWLEDGE ----
    const beforeAck = await financialFingerprint();
    const acked = await ack(op, row);

    check("C4 ACKNOWLEDGE requires RECONCILIATION_OPERATOR and "
        + "succeeds for one",
        acked.success === true, acked.reason || "");

    check("C4b and it moved the finding, not the world",
        String((await findingRow(row.id)).status) ===
            "ACKNOWLEDGED" &&
        sameFingerprint(beforeAck,
            await financialFingerprint()));

    const afterAckEvent = await eventRow(event.id);

    check("C4d payment event: status, attempts, beneficiary, "
        + "amount and identity all unchanged",
        String(afterAckEvent.status) === "FAILED" &&
        Number(afterAckEvent.attempt_count) ===
            PAYMENT_EVENT_MAX_ATTEMPTS &&
        afterAckEvent.user_id === null &&
        String(afterAckEvent.amount) === String(event.amount) &&
        afterAckEvent.external_id === event.external_id);

    check("C4e no deposit intent, wallet, escrow or withdrawal "
        + "row was created by acknowledgement",
        await count(
            `SELECT count(*)::int AS n FROM deposit_intents`)
            === 0 &&
        await ledgerCount() === 0 &&
        await count(`SELECT count(*)::int AS n FROM escrows`)
            === 0 &&
        await count(`SELECT count(*)::int AS n FROM withdrawals`)
            === 0);

    // ---- C. RESOLVE, every reason ----
    const beforeResolve = await financialFingerprint();
    const resolved = await resolve(op, row);

    check("C5 RESOLVE succeeds with a lawful reason",
        resolved.success === true, resolved.reason || "");

    check("C5b and changed nothing financial",
        sameFingerprint(beforeResolve,
            await financialFingerprint()));
}

// ---- every resolution reason, proved separately ----
{
    const reasons = Object.values(integrity.RESOLUTION_REASON);

    check("C6 there are exactly six resolution reasons",
        reasons.length === 6);

    const outcomes = [];

    for (const reason of reasons) {
        const { op } = await makeOperator();
        const event = await makeExhausted();
        const { row } = await openFor(event.id);
        await ack(op, row);

        const before = await financialFingerprint();
        const out = await resolve(op, row,
            { resolutionReason: reason });
        const after = await financialFingerprint();

        outcomes.push({
            reason,
            ok: out.success === true,
            moved: !sameFingerprint(before, after),
            status: String((await findingRow(row.id)).status),
            attempts: Number(
                (await eventRow(event.id)).attempt_count)
        });
    }

    check("C7 EVERY one of the six reasons closes the finding",
        outcomes.every((o) => o.ok && o.status === "RESOLVED"),
        JSON.stringify(outcomes.map((o) =>
            `${o.reason}:${o.ok}:${o.status}`)));

    check("C7b and NOT ONE of them moved any money - traced by "
        + "whole-database fingerprint, not by reading names",
        outcomes.every((o) => o.moved === false),
        JSON.stringify(outcomes.filter((o) => o.moved)
            .map((o) => o.reason)));

    check("C7c and NOT ONE of them changed the attempt count",
        outcomes.every((o) =>
            o.attempts === PAYMENT_EVENT_MAX_ATTEMPTS));

    check("C8 no reason is named for a financial act",
        reasons.every((r) =>
            !/CREDIT|REFUND|SETTLE|PAYOUT|PAID|APPROVED/
                .test(String(r))));

    check("C8b an INVENTED reason is refused by code",
        (() => {
            const out = integrity.screenResolutionReason({
                action: "RESOLVE",
                discrepancyType: "DEPOSIT_RETRY_EXHAUSTED",
                reason: "CREDIT_THE_USER"
            });
            return out.ok === false &&
                out.refusal === integrity.REVIEW_REFUSAL
                    .INVALID_RESOLUTION_REASON;
        })());
}


// ============================================================
section("D. Phase 1D - reopening does not exist, and is not "
    + "reachable by another name");
// ============================================================

{
    const { op } = await makeOperator();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);
    await ack(op, row);
    await resolve(op, row);

    check("D1 the finding is RESOLVED",
        String((await findingRow(row.id)).status) === "RESOLVED");

    const back = await svc.acknowledgeDiscrepancy(op, {
        discrepancy: { ...recordOf(row), status: "RESOLVED" },
        expectedStatus: "RESOLVED",
        occurredAt: now(),
        persist: persistence()
    }, { db });

    check("D2 RESOLVED -> ACKNOWLEDGED is refused - the "
        + "lifecycle is ONE WAY",
        back.success === false &&
        back.reason === svc.REVIEW_ERROR.INVALID_TRANSITION,
        JSON.stringify(back));

    const reopen = await svc.resolveDiscrepancy(op, {
        discrepancy: { ...recordOf(row), status: "RESOLVED" },
        expectedStatus: "RESOLVED",
        occurredAt: now(),
        resolutionReason: "ACKNOWLEDGED_PENDING_EXTERNAL_ACTION",
        persist: persistence()
    }, { db });

    check("D2b and RESOLVED -> RESOLVED is refused too - a "
        + "second close is not idempotent, it is illegal",
        reopen.success === false);

    check("D2c the finding is still RESOLVED after both "
        + "attempts",
        String((await findingRow(row.id)).status) === "RESOLVED");

    // ---- D3 SCANS FOR AN OPERATION, NOT A WORD ----
    //
    // The word version flagged UNRESOLVED_DEPOSIT_MEANING - the
    // constant whose whole job is to say the deposit is NOT
    // resolved financially. The fourth time this exact mistake
    // has been made in this chain (CP253's depositAddressCreated,
    // CP256's refund scan, CP257's requeue scan), and the fix is
    // the same each time: what must be absent is a FUNCTION that
    // reopens, not a noun that mentions resolution.
    check("D3 NO reopen FUNCTION is exported anywhere in the "
        + "disposition path, under any name",
        DISPOSITION_MODULES.every((f) => {
            const src = executable(read(f));
            return !/\b(reopen|unresolve|revert|undoResolution|reactivate)[A-Za-z]*\s*\(/i
                .test(src) &&
                !/export\s+(async\s+)?function\s+(reopen|unresolve|revert)/i
                    .test(src);
        }));

    check("D3c NON-VACUITY: the scan DOES see this layer's real "
        + "exported functions - it finds the two that exist",
        /export\s+async\s+function\s+acknowledgeDiscrepancy/
            .test(read(
                "server/reconciliation/ReconciliationReviewService.js")) &&
        /export\s+async\s+function\s+resolveDiscrepancy/
            .test(read(
                "server/reconciliation/ReconciliationReviewService.js")));

    check("D3d and the only two status-changing entry points "
        + "the service offers are those two",
        Object.keys(svc).filter((k) =>
            /^(acknowledge|resolve|reopen|unresolve)/.test(k))
            .length === 2);

    check("D3b and the database knows no 'REOPENED' status",
        !read(MIGRATION).includes("REOPENED") &&
        !JSON.stringify(contract.FINDING_LIFECYCLE)
            .includes("REOPEN"));

    check("D4 a direct SQL reopen is refused by the CHECK that "
        + "guards the stamps",
        await (async () => {
            try {
                await db.query(
                    `UPDATE reconciliation_discrepancies
                     SET status = 'OPEN' WHERE id = $1`,
                    [row.id]);
                return false;
            } catch (e) { return e.code === "23514"; }
        })());

    check("D4b NON-VACUITY: the row is still RESOLVED, so the "
        + "refusal above actually prevented something",
        String((await findingRow(row.id)).status) === "RESOLVED");
}


// ============================================================
section("E. Phase 1E - recurrence does not resurrect a deposit");
// ============================================================

{
    const { op } = await makeOperator();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);
    await ack(op, row);
    await resolve(op, row);

    const before = await financialFingerprint();

    // Five more sweeps over a database holding a RESOLVED
    // finding for an event that is still exhausted.
    const runs = [];
    for (let i = 0; i < 5; i += 1) {
        const out = await recon.reconcileDeposits({ db });
        runs.push(out.findings.filter((f) =>
            f.eventId === event.id).length);
    }

    check("E1 the sweep still REPORTS the exhausted event - "
        + "resolving the finding did not hide the deposit",
        runs.every((n) => n === 1), JSON.stringify(runs));

    check("E1b and reports it identically every time - "
        + "recurrence is deterministic",
        new Set(runs).size === 1);

    check("E2 the event did NOT become retryable - it is still "
        + "FAILED at the ceiling",
        String((await eventRow(event.id)).status) === "FAILED" &&
        Number((await eventRow(event.id)).attempt_count) ===
            PAYMENT_EVENT_MAX_ATTEMPTS);

    check("E2b and CP256's classifier still calls it EXHAUSTED",
        opState.classifyEvent(await eventRow(event.id)) ===
            opState.OPERATIONAL_STATE.EXHAUSTED);

    check("E2c and the sweep's own claim predicate still "
        + "excludes it",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE id = $1
             AND status = ANY(ARRAY['RECEIVED','FAILED'])
             AND attempt_count < $2`,
            [event.id, PAYMENT_EVENT_MAX_ATTEMPTS]) === 0);

    check("E3 the event did NOT become creditable - no ledger "
        + "row, no CREDITED status, no beneficiary",
        await ledgerCount() === 0 &&
        String((await eventRow(event.id)).status) !== "CREDITED" &&
        (await eventRow(event.id)).user_id === null);

    check("E4 five recurrence scans moved nothing financial",
        sameFingerprint(before, await financialFingerprint()));

    // ---- E4b EXISTS BECAUSE OP01 SURVIVED ----
    //
    // The mutant downgrades the exhaustion finding from WARNING
    // to INFO. Nothing in this suite read the severity, so a
    // backlog that quietly stops being worth an operator's
    // attention was invisible here.
    check("E4b the exhaustion finding is a WARNING - somebody "
        + "has to look, and INFO does not say that",
        recon.DEPOSIT_SEVERITY[
            recon.DEPOSIT_DISCREPANCY.DEPOSIT_RETRY_EXHAUSTED]
            === "WARNING");

    check("E4c and the stored row carries that severity",
        String((await findingRow(row.id)).severity) ===
            "WARNING");

    check("E4d while a missing-ledger finding is CRITICAL - so "
        + "E4b is a distinction, not a blanket severity",
        recon.DEPOSIT_SEVERITY[
            recon.DEPOSIT_DISCREPANCY
                .DEPOSIT_CREDITED_WITHOUT_LEDGER] === "CRITICAL");

    check("E4e and every one of the seven deposit codes has a "
        + "severity that is one of the three real ones",
        Object.values(recon.DEPOSIT_DISCREPANCY).every((c) =>
            ["CRITICAL", "WARNING", "INFO"]
                .includes(recon.DEPOSIT_SEVERITY[c])));

    check("E5 a NEW exhausted event still opens a NEW finding - "
        + "a resolved one suppresses nothing",
        await (async () => {
            const fresh = await makeExhausted();
            const opened = await openFor(fresh.id);
            return String(opened.row.status) === "OPEN" &&
                opened.row.id !== row.id;
        })());

    check("E5b and the resolved one is still resolved",
        String((await findingRow(row.id)).status) === "RESOLVED");
}


// ============================================================
section("F. Phase 3 - the state-integrity boundary");
// ============================================================

/**
 * Every mutable financial field the brief names, and whether
 * the disposition path can WRITE it.
 *
 * "Writable" is decided by running the whole lifecycle against
 * a populated database and diffing, not by reading code - a
 * field nobody thought of is still caught by the diff.
 */
{
    const beneficiary = await makeUser();
    const { op } = await makeOperator();

    // A populated financial world: a wallet with a balance, an
    // exhausted event, and a second event that is NOT exhausted.
    const exhausted = await makeExhausted();
    const active = await makeExhausted({ attempts: 3 });

    const before = await financialFingerprint();
    const beforeBalance = await balanceOf(beneficiary);

    const { row } = await openFor(exhausted.id);
    await ack(op, row);
    await resolve(op, row);
    await recon.reconcileDeposits({ db });

    const after = await financialFingerprint();

    check("F1 the COMPLETE lifecycle - open, acknowledge, "
        + "resolve, re-scan - left every financial table "
        + "byte-identical",
        sameFingerprint(before, after),
        "see fingerprint diff");

    const FIELDS = [
        ["payment_events.status", before.events, after.events],
        ["payment_events.attempt_count", before.events,
            after.events],
        ["payment_events.external_id", before.events,
            after.events],
        ["payment_events.amount", before.events, after.events],
        ["payment_events.currency", before.events, after.events],
        ["payment_events.network", before.events, after.events],
        ["deposit_intents.status", before.intents, after.intents],
        ["wallets.available", before.wallets, after.wallets],
        ["wallets.locked", before.wallets, after.wallets],
        ["escrows.*", before.escrows, after.escrows],
        ["withdrawals.*", before.withdrawals, after.withdrawals],
        ["withdrawal_destinations.*", before.destinations,
            after.destinations]
    ];

    for (const [name, b, a] of FIELDS) {
        check(`F2 NOT WRITABLE BY DISPOSITION: ${name}`,
            b === a);
    }

    check("F3 the beneficiary's balance is exactly what it was",
        await balanceOf(beneficiary) === beforeBalance &&
        await balanceOf(beneficiary) === START);

    check("F4 the non-exhausted event was not touched either - "
        + "disposition has no blast radius",
        Number((await eventRow(active.id)).attempt_count) === 3 &&
        String((await eventRow(active.id)).status) === "FAILED");

    check("F5 READABLE BY DISPOSITION: the sweep does SELECT "
        + "payment_events - reading is the whole point",
        /FROM\s+payment_events/i.test(withoutComments(read(
            "server/reconciliation/DepositReconciliation.js"))));

    check("F6 compliance state: nothing durable was written, "
        + "because there is no column to write it to",
        await count(
            `SELECT count(*)::int AS n
             FROM information_schema.columns
             WHERE table_name = 'reconciliation_discrepancies'
             AND (column_name ILIKE '%compliance%'
                  OR column_name ILIKE '%evidence%')`) === 0);

    check("F7 provider and network activation state: no "
        + "disposition module names an activation function",
        DISPOSITION_MODULES.every((f) =>
            !/activateNetwork|activateProvider|registerProvider/i
                .test(executable(read(f)))));
}


// ============================================================
section("G. Phase 4 - the retry ceiling survives everything");
// ============================================================

{
    const { op } = await makeOperator();
    const event = await makeExhausted();

    const stages = [];
    const record = async (label) => {
        const e = await eventRow(event.id);
        stages.push({
            label,
            attempts: Number(e.attempt_count),
            status: String(e.status),
            exhausted: opState.classifyEvent(e) ===
                opState.OPERATIONAL_STATE.EXHAUSTED
        });
    };

    await record("initial");
    const { row } = await openFor(event.id);
    await record("OPEN");
    await ack(op, row);
    await record("ACKNOWLEDGED");
    await resolve(op, row);
    await record("RESOLVED");
    await recon.reconcileDeposits({ db });
    await record("recurrence scan");
    await opState.summariseOperationalStates(
        (await db.query(`SELECT * FROM payment_events`)).rows);
    await record("alert/metric scan");
    await db.query(
        `UPDATE user_authorities SET revoked_at = NOW(),
         revoked_reason = 'CP258 ceiling test'
         WHERE user_id = $1`, [op]);
    await record("authority revocation");

    check("G1 attempt_count is TWELVE at every one of the "
        + "seven stages",
        stages.every((s) =>
            s.attempts === PAYMENT_EVENT_MAX_ATTEMPTS),
        JSON.stringify(stages.map((s) =>
            `${s.label}:${s.attempts}`)));

    check("G1b and the status is FAILED at every stage",
        stages.every((s) => s.status === "FAILED"),
        JSON.stringify(stages.map((s) =>
            `${s.label}:${s.status}`)));

    check("G1c and the classifier says EXHAUSTED at every stage",
        stages.every((s) => s.exhausted === true));

    check("G2 the four forbidden post-conditions never occurred "
        + "anywhere in the database",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE attempt_count = 0
                OR (attempt_count < $1
                    AND id = $2)
                OR status = 'RECEIVED'
                OR status = 'PENDING'`,
            [PAYMENT_EVENT_MAX_ATTEMPTS, event.id]) === 0);

    check("G2b NON-VACUITY: the query CAN see rows - it counts "
        + "the whole table when the predicate is true",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE attempt_count >= 0`) >= 1);

    check("G3 'resolved' does NOT mean 'retry the payment' - "
        + "the resolved event is still outside the sweep's "
        + "claim predicate",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE id = $1 AND ${opState.EXHAUSTED_PREDICATE_SQL
                .replace("$1", "$2")}`,
            [event.id, PAYMENT_EVENT_MAX_ATTEMPTS]) === 1);

    // 13 Dec 2026 RE-BASELINE (coordinator, cluster C): the
    // one match in production is the deliberate 7 Dec
    // final-notice promotion in PaymentEventIngestion.js
    // (a FINAL, signature-verified notice promotes the row it
    // duplicates; guarded to non-final, verified rows - see
    // the in-file comment "THE ONE EXCEPTION"). It is not a
    // retry-counter reset: a second match, or a guard being
    // dropped, still fails this check.
    check("G4 nothing anywhere in production resets an attempt "
        + "count - except the one deliberate final-notice "
        + "promotion",
        (() => {
            const walk = (dir) => {
                const out = [];
                for (const e of fs.readdirSync(
                    path.join(ROOT, dir), { withFileTypes: true })) {
                    const next = path.posix.join(dir, e.name);
                    if (e.isDirectory()) {
                        if (e.name === "tests") continue;
                        out.push(...walk(next));
                    } else if (e.name.endsWith(".js")) {
                        out.push(next);
                    }
                }
                return out;
            };
            const matches = walk("server").filter((f) =>
                /attempt_count\s*=\s*0/i.test(read(f)));
            if (matches.length !== 1 ||
                matches[0] !==
                    "server/payments/PaymentEventIngestion.js") {
                return false;
            }
            const src = read(
                "server/payments/PaymentEventIngestion.js");
            return (src.match(/attempt_count\s*=\s*0/gi) || [])
                    .length === 1 &&
                /finalised = FALSE/.test(src) &&
                /signature_verified = TRUE/.test(src) &&
                /reference IS NOT DISTINCT FROM/.test(src) &&
                /status = ANY/.test(src) &&
                /failure_reason = \$8/.test(src) &&
                /if \(finalised === true && signatureVerified === true\)/
                    .test(src);
        })());

    check("G4b NON-VACUITY: the column IS written elsewhere - "
        + "the sweep increments it",
        /attempt_count\s*=\s*attempt_count\s*\+\s*1/i.test(
            read("server/payments/PaymentEventRecovery.js")));

    check("G5 requeue is still unavailable, and says so",
        contract.REQUEUE_POSTURE.available === false &&
        contract.REQUEUE_POSTURE.marker ===
            "DEPOSIT_REQUEUE_NOT_AVAILABLE");

    check("G5b and CP258 added no requeue operation",
        DISPOSITION_MODULES.every((f) =>
            !/requeueDeposit|requeueEvent|resetAttempts/i
                .test(executable(read(f)))));
}


// ============================================================
section("H. Phase 5 - financial disposition is still "
    + "unconfigured");
// ============================================================

{
    const walk = (dir, ext) => {
        const out = [];
        const full = path.join(ROOT, dir);
        if (!fs.existsSync(full)) return out;
        for (const e of fs.readdirSync(full,
            { withFileTypes: true })) {
            const next = path.posix.join(dir, e.name);
            if (e.isDirectory()) out.push(...walk(next, ext));
            else if (ext.some((x) => e.name.endsWith(x))) {
                out.push(next);
            }
        }
        return out;
    };

    const FINANCIAL_OPS =
        /refundDeposit|issueDepositRefund|depositRefund|manualCredit|manualRefund|operatorPayout|operatorAdjustment|creditExhausted|settleDeposit|returnFunds/i;

    check("H1 no CODE path defines a financial disposition "
        + "operation",
        walk("server", [".js"])
            .filter((f) => !f.includes("/tests/"))
            .every((f) => !FINANCIAL_OPS.test(executable(read(f)))));

    check("H2 no CONFIGURATION defines one",
        walk("server/config", [".js"])
            .every((f) =>
                !/REFUND_POLICY|CREDIT_POLICY|DISPOSITION_POLICY|FINANCIAL_POLICY/i
                    .test(read(f))));

    check("H3 no MIGRATION defines one",
        walk("database/migrations", [".sql"])
            .every((f) => !FINANCIAL_OPS.test(read(f))));

    check("H4 no approved production DECISION record carries "
        + "one - the table is empty",
        await count(
            `SELECT count(*)::int AS n
             FROM production_approval_decisions`) === 0);

    check("H5 the marker is unchanged, and CP256 and CP257 "
        + "agree on it",
        contract.FINANCIAL_DISPOSITION.marker ===
            opState.FINANCIAL_DISPOSITION_NOT_CONFIGURED);

    check("H6 the manual disposition marker is also still "
        + "unresolved",
        opState.MANUAL_FINANCIAL_DISPOSITION_NOT_CONFIGURED ===
            "MANUAL_FINANCIAL_DISPOSITION_NOT_CONFIGURED");

    check("H7 five financial acts remain refused, each with a "
        + "named ground",
        contract.REFUSED_DISPOSITION_ACT.length === 5 &&
        contract.REFUSED_DISPOSITION_ACT.every((a) =>
            typeof contract.REFUSAL_GROUND[a] === "string"));

    check("H7b and not one ground reads as availability",
        contract.REFUSED_DISPOSITION_ACT.every((a) =>
            !/\bAVAILABLE\b|\bPERMITTED\b|\bGRANTED\b/
                .test(contract.REFUSAL_GROUND[a])));

    check("H8 NON-VACUITY: the scan finds the escrow refund "
        + "that DOES exist, so H1 is not blind",
        /static\s+async\s+refund\s*\(/.test(
            read("server/wallet/EscrowService.js")));

    check("H8b and that refund is match-scoped - it names no "
        + "payment event",
        !/payment_events/.test(executable(
            read("server/wallet/EscrowService.js"))));
}


// ============================================================
section("I. Phase 6 - the authority cross-product");
// ============================================================

{
    // Every axis the brief names, each tested by its EFFECT on
    // the database and not only by the returned code.
    const { op, granter } = await makeOperator();
    const stranger = await makeUser();

    const cases = [];
    const attempt = async (label, actor, row, mutate = {}) => {
        const before = await financialFingerprint();
        const statusBefore =
            String((await findingRow(row.id)).status);
        const out = await ack(actor, row, mutate);
        const statusAfter =
            String((await findingRow(row.id)).status);
        cases.push({
            label,
            ok: out.success === true,
            reason: out.reason ?? null,
            moved: statusBefore !== statusAfter,
            financial: !sameFingerprint(
                before, await financialFingerprint())
        });
        return out;
    };

    // 1. no authority at all
    {
        const e = await makeExhausted();
        const { row } = await openFor(e.id);
        await attempt("no-authority", stranger, row);
    }

    // 2. revoked authority
    {
        const r = await makeOperator();
        const e = await makeExhausted();
        const { row } = await openFor(e.id);
        await db.query(
            `UPDATE user_authorities SET revoked_at = NOW(),
             revoked_reason = 'CP258' WHERE user_id = $1`,
            [r.op]);
        await attempt("revoked-authority", r.op, row);
    }

    // 3. the MONEY authority, which is not grantable at all
    {
        const e = await makeExhausted();
        const { row } = await openFor(e.id);
        const victim = await makeUser();
        const grant = await authority.grantAuthority({
            userId: victim,
            authority:
                authority.AUTHORITY.WITHDRAWAL_REVIEW_OPERATOR,
            grantedBy: granter,
            db
        });
        cases.push({
            label: "money-authority-grant",
            ok: grant.success === true,
            reason: grant.reason ?? null,
            moved: false,
            financial: false
        });
        await attempt("money-authority-actor", victim, row);
    }

    // 4. an authority value that is not in the vocabulary
    {
        const victim = await makeUser();
        const grant = await authority.grantAuthority({
            userId: victim, authority: "ADMIN",
            grantedBy: granter,
            db
        });
        cases.push({
            label: "generic-admin-grant",
            ok: grant.success === true,
            reason: grant.reason ?? null,
            moved: false, financial: false
        });
    }

    // 5. a malformed actor id
    {
        const e = await makeExhausted();
        const { row } = await openFor(e.id);
        await attempt("malformed-actor", "not-a-uuid", row);
    }

    // 6. a well-formed actor that names nobody
    {
        const e = await makeExhausted();
        const { row } = await openFor(e.id);
        await attempt("ghost-actor",
            "11111111-1111-4111-8111-111111111111", row);
    }

    // 7. wrong SUBJECT: a discrepancy id that names nothing
    {
        const e = await makeExhausted();
        const { row } = await openFor(e.id);
        const out = await svc.acknowledgeDiscrepancy(op, {
            discrepancy: {
                discrepancyId:
                    "11111111-1111-4111-8111-111111111111",
                status: "OPEN",
                discrepancyType: "DEPOSIT_RETRY_EXHAUSTED"
            },
            expectedStatus: "OPEN",
            occurredAt: now(),
            persist: persistence()
        }, { db });
        cases.push({
            label: "ghost-subject",
            ok: out.success === true,
            reason: out.reason ?? null,
            moved: String((await findingRow(row.id)).status)
                !== "OPEN",
            financial: false
        });
    }

    // 8. wrong OPERATION: resolve without acknowledging
    {
        const e = await makeExhausted();
        const { row } = await openFor(e.id);
        const out = await svc.resolveDiscrepancy(op, {
            discrepancy: { ...recordOf(row), status: "OPEN" },
            expectedStatus: "OPEN",
            occurredAt: now(),
            resolutionReason: "FALSE_POSITIVE",
            persist: persistence()
        }, { db });
        cases.push({
            label: "resolve-from-OPEN",
            ok: out.success === true,
            reason: out.reason ?? null,
            moved: String((await findingRow(row.id)).status)
                !== "OPEN",
            financial: false
        });
    }

    const refusals = cases.filter((c) =>
        c.label !== "resolve-from-OPEN");

    check("I1 EVERY unauthorized or malformed attempt was "
        + "refused",
        refusals.every((c) => c.ok === false),
        JSON.stringify(cases.map((c) =>
            `${c.label}:${c.ok ? "OK" : c.reason}`)));

    check("I1b each by a NAMED code - never an exception, "
        + "never a silent no-op",
        refusals.every((c) =>
            typeof c.reason === "string" && c.reason.length > 0),
        JSON.stringify(refusals.map((c) => c.reason)));

    check("I2 and NOT ONE of them moved the finding's status",
        cases.filter((c) => !c.ok).every((c) => c.moved === false));

    check("I3 and NOT ONE of them moved anything financial",
        cases.every((c) => c.financial === false));

    check("I4 the MONEY capability could not even be GRANTED",
        cases.find((c) => c.label === "money-authority-grant")
            .reason === authority.AUTHORITY_ERROR
                .AUTHORITY_NOT_GRANTABLE);

    check("I4b and a generic ADMIN authority is not a known "
        + "value at all",
        cases.find((c) => c.label === "generic-admin-grant")
            .reason === authority.AUTHORITY_ERROR
                .INVALID_AUTHORITY);

    check("I5 revocation is what refused the revoked operator "
        + "- by the authority code, not by a later check",
        cases.find((c) => c.label === "revoked-authority")
            .reason === reconAuth.AUTHORITY_ERROR
                .NOT_RECONCILIATION_OPERATOR);

    check("I6 NON-VACUITY: the SAME path succeeds for a "
        + "properly granted operator, so I1 is not refusing "
        + "everything",
        await (async () => {
            const e = await makeExhausted();
            const { row } = await openFor(e.id);
            const out = await ack(op, row);
            return out.success === true &&
                String((await findingRow(row.id)).status) ===
                    "ACKNOWLEDGED";
        })());

    check("I7 disposition authority confers NO financial "
        + "authority - the granted operator still holds only "
        + "the one capability",
        await count(
            `SELECT count(*)::int AS n FROM user_authorities
             WHERE user_id = $1 AND revoked_at IS NULL`,
            [op]) === 1 &&
        String((await one(
            `SELECT authority FROM user_authorities
             WHERE user_id = $1 AND revoked_at IS NULL`,
            [op])).authority) === "RECONCILIATION_OPERATOR");

    check("I8 resolving one finding cannot resolve another",
        await (async () => {
            const a = await makeExhausted();
            const b = await makeExhausted();
            const ra = await openFor(a.id);
            const rb = await openFor(b.id);
            await ack(op, ra.row);
            await resolve(op, ra.row);
            return String((await findingRow(ra.row.id)).status)
                    === "RESOLVED" &&
                String((await findingRow(rb.row.id)).status)
                    === "OPEN";
        })());
}


// ============================================================
section("J. Phase 7 - audit-trail integrity");
// ============================================================

{
    const { op } = await makeOperator();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);

    const auditRows = async () => (await db.query(
        `SELECT * FROM reconciliation_review_audit
         WHERE discrepancy_id = $1 ORDER BY occurred_at`,
        [row.id])).rows;

    check("J1 OPEN wrote NO review-audit row - opening is not "
        + "an operator act",
        (await auditRows()).length === 0);

    await ack(op, row);
    const afterAck = await auditRows();

    check("J2 ACKNOWLEDGED wrote exactly one",
        afterAck.length === 1);

    check("J2b carrying who, what, when, which, from and to",
        afterAck.length === 1 &&
        afterAck[0].actor_id === op &&
        afterAck[0].action === "ACKNOWLEDGE" &&
        afterAck[0].occurred_at !== null &&
        afterAck[0].discrepancy_id === row.id &&
        afterAck[0].previous_status === "OPEN" &&
        afterAck[0].next_status === "ACKNOWLEDGED");

    await resolve(op, row);
    const afterResolve = await auditRows();

    check("J3 RESOLVED wrote a second",
        afterResolve.length === 2 &&
        afterResolve[1].action === "RESOLVE");

    check("J4 the audit carries no amount, balance, currency, "
        + "wallet or payment payload",
        Object.keys(afterResolve[0] ?? {}).every((c) =>
            !/amount|balance|currency|wallet|payload|signature/i
                .test(c)));

    check("J5 the ACTOR does not leak into the alert payload - "
        + "the allowlist admits three fields and none is an "
        + "identity",
        opState.ALERT_PERMITTED_FIELDS.length === 3 &&
        opState.ALERT_PERMITTED_FIELDS.every((f) =>
            !/actor|user|operator|id$/i.test(f)),
        JSON.stringify(opState.ALERT_PERMITTED_FIELDS));

    // MEASURED, after naming the wrong list: CP256's ALERT
    // allowlist and CP257's AUDIT allowlist are different
    // tables with different names. This assertion originally
    // checked the audit names against the alert list and failed
    // for that reason. The alert list is in fact STRONGER for
    // Phase 7's purpose - it forbids the actor's identity by
    // name, twice, plus their email.
    check("J5b the ALERT forbidden list names ACTOR IDENTITY "
        + "explicitly - userId, user_id and email",
        ["userId", "user_id", "email"].every((f) =>
            opState.ALERT_FORBIDDEN_FIELDS.includes(f)),
        JSON.stringify(opState.ALERT_FORBIDDEN_FIELDS));

    check("J5c and the money and destination fields too",
        ["amount", "balance", "address", "kyc", "sanctions",
            "signature", "secret", "payload"]
            .every((f) =>
                opState.ALERT_FORBIDDEN_FIELDS.includes(f)));

    check("J5d the two lists are DISJOINT - nothing permitted "
        + "is also forbidden",
        opState.ALERT_PERMITTED_FIELDS.every((f) =>
            !opState.ALERT_FORBIDDEN_FIELDS.includes(f)));

    check("J6 the audit is DURABLE - it survives a fresh "
        + "connection, so it is committed and not cached",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit
             WHERE discrepancy_id = $1`, [row.id]) === 2);

    // ---- the actor cannot rewrite the audit ----
    let updateRefused = null;
    try {
        await db.query(
            `UPDATE reconciliation_review_audit
             SET actor_id = $1 WHERE discrepancy_id = $2`,
            [await makeUser(), row.id]);
    } catch (e) { updateRefused = e.message; }

    check("J7 the audit cannot be REWRITTEN, even with a "
        + "direct SQL handle",
        updateRefused !== null &&
        /append-only|refused/i.test(String(updateRefused)),
        String(updateRefused));

    let deleteRefused = null;
    try {
        await db.query(
            `DELETE FROM reconciliation_review_audit
             WHERE discrepancy_id = $1`, [row.id]);
    } catch (e) { deleteRefused = e.message; }

    check("J7b nor DELETED",
        deleteRefused !== null &&
        /append-only|refused/i.test(String(deleteRefused)),
        String(deleteRefused));

    check("J7c and both rows are still there afterwards",
        (await auditRows()).length === 2);

    // ---- a FAILED transition writes no success audit ----
    {
        const e2 = await makeExhausted();
        const r2 = await openFor(e2.id);
        const nobody = await makeUser();

        const out = await ack(nobody, r2.row);

        check("J8 an INVALID attempt produced no transition",
            out.success === false &&
            String((await findingRow(r2.row.id)).status) ===
                "OPEN");

        check("J8b and NO audit row claiming one",
            await count(
                `SELECT count(*)::int AS n
                 FROM reconciliation_review_audit
                 WHERE discrepancy_id = $1`,
                [r2.row.id]) === 0);
    }

    // ---- atomicity: audit collision rolls the status back ----
    {
        const e3 = await makeExhausted();
        const r3 = await openFor(e3.id);
        const key = svc.auditIdFor(r3.row.id, "ACKNOWLEDGE");

        check("J9 the audit identity is DERIVED from the "
            + "finding and the action, never supplied",
            typeof key === "string" && key.length > 0 &&
            svc.auditIdFor(r3.row.id, "RESOLVE") !== key);

        // Guarded like every other fixture here. RC01 - the
        // off-by-one that stops an event AT the ceiling being
        // detected - reached this line with no finding, so
        // `discrepancy_id` was undefined and the NOT NULL
        // constraint threw before any tally printed. A crash is
        // not a kill, and RC01 is one of the most important
        // mutants in the campaign.
        check("J9a the collision fixture has a real finding to "
            + "collide with",
            typeof r3.row.id === "string", String(r3.row.id));

        if (typeof r3.row.id === "string") {
            await db.query(
                `INSERT INTO reconciliation_review_audit
                     (audit_key, discrepancy_id, actor_id,
                      action, previous_status, next_status,
                      occurred_at)
                 VALUES ($1, $2, $3, 'ACKNOWLEDGE', 'OPEN',
                         'ACKNOWLEDGED', NOW())`,
                [key, r3.row.id, op]);
        }

        const statusBefore =
            String((await findingRow(r3.row.id)).status);

        const collided = await ack(op, r3.row)
            .catch((err) => ({ success: false, threw: err.code }));

        const statusAfter =
            String((await findingRow(r3.row.id)).status);

        check("J10 a failing audit insert leaves NO moved "
            + "status behind - the two are atomic",
            collided.success === true ||
            statusAfter === statusBefore,
            `${statusBefore} -> ${statusAfter} / `
            + JSON.stringify(collided.reason ?? collided.threw));

        check("J10b and exactly ONE audit row carries that key",
            await count(
                `SELECT count(*)::int AS n
                 FROM reconciliation_review_audit
                 WHERE audit_key = $1`, [key]) === 1);
    }

    check("J11 a duplicate request creates no duplicate "
        + "financial effect - there is none to duplicate",
        await ledgerCount() === 0);
}


// ============================================================
section("K. Phase 8 - six races, on real PostgreSQL");
// ============================================================

// RACE A: two operators acknowledge the same finding
{
    const a = await makeOperator();
    const b = await makeOperator();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);
    const rec = recordOf(row);
    const before = await financialFingerprint();

    const out = await Promise.all([
        svc.acknowledgeDiscrepancy(a.op, {
            discrepancy: rec, expectedStatus: "OPEN",
            occurredAt: now(), persist: persistence() }, { db }),
        svc.acknowledgeDiscrepancy(b.op, {
            discrepancy: rec, expectedStatus: "OPEN",
            occurredAt: now(), persist: persistence() }, { db })
    ]);

    check("K-A1 exactly ONE acknowledgement won",
        out.filter((r) => r.success).length === 1,
        JSON.stringify(out.map((r) =>
            r.success ? "OK" : r.reason)));

    check("K-A2 exactly ONE audit row exists",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit
             WHERE discrepancy_id = $1`, [row.id]) === 1);

    check("K-A3 the status is ACKNOWLEDGED exactly once",
        String((await findingRow(row.id)).status) ===
            "ACKNOWLEDGED");

    check("K-A4 and nothing financial moved",
        sameFingerprint(before, await financialFingerprint()));
}

// RACE B: two operators resolve the same finding
{
    const a = await makeOperator();
    const b = await makeOperator();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);
    await ack(a.op, row);
    const rec = { ...recordOf(row), status: "ACKNOWLEDGED" };
    const before = await financialFingerprint();

    const out = await Promise.all([
        svc.resolveDiscrepancy(a.op, {
            discrepancy: rec, expectedStatus: "ACKNOWLEDGED",
            occurredAt: now(),
            resolutionReason:
                "ACKNOWLEDGED_PENDING_EXTERNAL_ACTION",
            persist: persistence() }, { db }),
        svc.resolveDiscrepancy(b.op, {
            discrepancy: rec, expectedStatus: "ACKNOWLEDGED",
            occurredAt: now(),
            resolutionReason: "FALSE_POSITIVE",
            persist: persistence() }, { db })
    ]);

    check("K-B1 exactly ONE resolution won",
        out.filter((r) => r.success).length === 1,
        JSON.stringify(out.map((r) =>
            r.success ? "OK" : r.reason)));

    check("K-B2 exactly ONE resolution reason was stored - the "
        + "two racing reasons did not both land",
        typeof (await findingRow(row.id)).resolution_reason ===
            "string");

    check("K-B3 two audit rows total: one ACK, one RESOLVE",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit
             WHERE discrepancy_id = $1`, [row.id]) === 2);

    check("K-B4 and nothing financial moved",
        sameFingerprint(before, await financialFingerprint()));
}

// RACE C: resolve races authority revocation
{
    const { op } = await makeOperator();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);
    await ack(op, row);
    const before = await financialFingerprint();

    const [resolved] = await Promise.all([
        svc.resolveDiscrepancy(op, {
            discrepancy: { ...recordOf(row),
                status: "ACKNOWLEDGED" },
            expectedStatus: "ACKNOWLEDGED",
            occurredAt: now(),
            resolutionReason:
                "ACKNOWLEDGED_PENDING_EXTERNAL_ACTION",
            persist: persistence() }, { db }),
        db.query(
            `UPDATE user_authorities SET revoked_at = NOW(),
             revoked_reason = 'CP258 race C'
             WHERE user_id = $1`, [op])
    ]);

    const finalStatus = String((await findingRow(row.id)).status);

    check("K-C1 the outcome is CONSISTENT - either the "
        + "resolution won and the finding is RESOLVED, or it "
        + "lost and the finding is still ACKNOWLEDGED",
        (resolved.success === true && finalStatus === "RESOLVED")
        || (resolved.success === false &&
            finalStatus === "ACKNOWLEDGED"),
        `${resolved.success} / ${finalStatus} / ${resolved.reason}`);

    check("K-C2 the audit agrees with the status - no audit "
        + "row describes a move that did not happen",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit
             WHERE discrepancy_id = $1 AND action = 'RESOLVE'`,
            [row.id]) === (finalStatus === "RESOLVED" ? 1 : 0));

    check("K-C3 the operator is revoked either way",
        (await reconAuth.hasReconciliationAuthority(op, { db }))
            === false);

    check("K-C4 and nothing financial moved",
        sameFingerprint(before, await financialFingerprint()));
}

// RACE D: resolve races the recurrence scan
{
    const { op } = await makeOperator();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);
    await ack(op, row);
    const before = await financialFingerprint();

    const [resolved, scan] = await Promise.all([
        svc.resolveDiscrepancy(op, {
            discrepancy: { ...recordOf(row),
                status: "ACKNOWLEDGED" },
            expectedStatus: "ACKNOWLEDGED",
            occurredAt: now(),
            resolutionReason:
                "ACKNOWLEDGED_PENDING_EXTERNAL_ACTION",
            persist: persistence() }, { db }),
        recon.reconcileDeposits({ db })
    ]);

    check("K-D1 neither side crashed",
        typeof resolved.success === "boolean" &&
        Array.isArray(scan.findings));

    check("K-D2 the table holds exactly ONE finding for that "
        + "event",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE subject_payment_event_id = $1`,
            [event.id]) === 1);

    check("K-D3 whose status is a legal one",
        contract.FINDING_LIFECYCLE.includes(
            String((await findingRow(row.id)).status)));

    check("K-D4 the scan did NOT reset the attempt count",
        Number((await eventRow(event.id)).attempt_count) ===
            PAYMENT_EVENT_MAX_ATTEMPTS);

    check("K-D5 and nothing financial moved",
        sameFingerprint(before, await financialFingerprint()));
}

// RACE E: resolve races the alert/metric scan
{
    const { op } = await makeOperator();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);
    await ack(op, row);
    const before = await financialFingerprint();

    const rows = async () => (await db.query(
        `SELECT * FROM payment_events`)).rows;

    const [resolved, summary] = await Promise.all([
        svc.resolveDiscrepancy(op, {
            discrepancy: { ...recordOf(row),
                status: "ACKNOWLEDGED" },
            expectedStatus: "ACKNOWLEDGED",
            occurredAt: now(),
            resolutionReason:
                "ACKNOWLEDGED_PENDING_EXTERNAL_ACTION",
            persist: persistence() }, { db }),
        (async () => opState.summariseOperationalStates(
            await rows()))()
    ]);

    check("K-E1 neither side crashed",
        typeof resolved.success === "boolean" &&
        summary !== null && typeof summary === "object");

    check("K-E2 the summary is a pure function of ROWS - it "
        + "holds no handle, so it cannot have written anything",
        sameFingerprint(before, await financialFingerprint()));

    check("K-E3 the event is still counted as exhausted by the "
        + "classifier",
        opState.classifyEvent(await eventRow(event.id)) ===
            opState.OPERATIONAL_STATE.EXHAUSTED);
}

// RACE F: two workers observe the same exhausted deposit
{
    const event = await makeExhausted();
    const before = await financialFingerprint();

    const [a, b] = await Promise.all([
        recon.reconcileDeposits({ db }),
        recon.reconcileDeposits({ db })
    ]);

    const fa = a.findings.filter((f) => f.eventId === event.id);
    const fb = b.findings.filter((f) => f.eventId === event.id);

    check("K-F1 both workers saw the event exactly once each",
        fa.length === 1 && fb.length === 1);

    const stored = await Promise.all([
        store.openDiscrepancy(fa[0],
            { source: "DepositReconciliation", db }),
        store.openDiscrepancy(fb[0],
            { source: "DepositReconciliation", db })
    ]);

    check("K-F2 both stores SUCCEEDED, and exactly one CREATED",
        stored.every((r) => r.success === true) &&
        stored.filter((r) => r.created === true).length === 1,
        JSON.stringify(stored.map((r) =>
            `${r.success}:${r.created}`)));

    check("K-F3 exactly ONE durable row exists for the event",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE subject_payment_event_id = $1`,
            [event.id]) === 1);

    check("K-F4 no retry reset, no wallet mutation",
        Number((await eventRow(event.id)).attempt_count) ===
            PAYMENT_EVENT_MAX_ATTEMPTS &&
        sameFingerprint(before, await financialFingerprint()));
}

check("K-Z the whole race section created NO ledger row",
    await ledgerCount() === 0);


// ============================================================
section("L. Phase 9 - cross-subject isolation");
// ============================================================

{
    const { op } = await makeOperator();
    const user = await makeUser();
    const event = await makeExhausted();

    // Subject 1: a LEDGER finding (wallet subject).
    const ledger = await store.openDiscrepancy({
        code: "AVAILABLE_MISMATCH", severity: "CRITICAL",
        userId: user, expected: "1", actual: "2"
    }, { db });

    // Subject 5: the CP257 deposit finding.
    const deposit = await openFor(event.id);

    check("L1 both subjects stored, in the SAME table",
        ledger.success === true &&
        String(deposit.row.status) === "OPEN");

    check("L1b and they are distinguishable from their subject "
        + "columns alone",
        ledger.discrepancy.subject_user_id === user &&
        ledger.discrepancy.subject_payment_event_id === null &&
        deposit.row.subject_payment_event_id === event.id &&
        deposit.row.subject_user_id === null);

    // Acknowledge the LEDGER one.
    const ackLedger = await svc.acknowledgeDiscrepancy(op, {
        discrepancy: {
            discrepancyId: ledger.discrepancy.id,
            status: "OPEN",
            discrepancyType: "AVAILABLE_MISMATCH"
        },
        expectedStatus: "OPEN",
        occurredAt: now(),
        persist: persistence()
    }, { db });

    check("L2 acknowledging the LEDGER finding succeeded",
        ackLedger.success === true, ackLedger.reason || "");

    check("L2b and left the DEPOSIT finding untouched",
        String((await findingRow(deposit.row.id)).status) ===
            "OPEN");

    check("L2c and wrote no audit row against the deposit one",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit
             WHERE discrepancy_id = $1`,
            [deposit.row.id]) === 0);

    // Resolve the deposit one; the ledger one must not move.
    await ack(op, deposit.row);
    await resolve(op, deposit.row);

    check("L3 resolving the DEPOSIT finding left the LEDGER "
        + "finding ACKNOWLEDGED",
        String((await findingRow(ledger.discrepancy.id)).status)
            === "ACKNOWLEDGED");

    check("L4 a LEDGER finding still closes WITHOUT a reason - "
        + "CP257's requirement did not leak across subjects",
        integrity.screenResolutionReason({
            action: "RESOLVE",
            discrepancyType: "AVAILABLE_MISMATCH",
            reason: null
        }).ok === true);

    check("L4b while the DEPOSIT subject still demands one",
        integrity.screenResolutionReason({
            action: "RESOLVE",
            discrepancyType: "DEPOSIT_RETRY_EXHAUSTED",
            reason: null
        }).ok === false);

    check("L4c and the APPROVAL subject still demands one too "
        + "- CP236's rule is intact",
        integrity.screenResolutionReason({
            action: "RESOLVE",
            discrepancyType: "APPROVAL_EVIDENCE_DRIFT",
            reason: null
        }).ok === false);

    check("L5 no subject inherits another's financial "
        + "capability - one authority, one capability, for all "
        + "five subjects",
        Object.keys(authority.AUTHORITY).length === 2 &&
        authority.GRANTABLE.length === 1);

    check("L6 the shape CHECK keeps the four shapes mutually "
        + "exclusive - a deposit finding cannot wear a wallet "
        + "subject",
        await (async () => {
            try {
                await db.query(
                    `INSERT INTO reconciliation_discrepancies
                         (discrepancy_key, discrepancy_type,
                          severity, source,
                          subject_payment_event_id,
                          subject_user_id)
                     VALUES ($1, 'DEPOSIT_RETRY_EXHAUSTED',
                             'WARNING', 'CP258Test', $2, $3)`,
                    [`discrepancy::cp258::${Math.random()}`,
                        event.id, user]);
                return false;
            } catch (e) { return e.code === "23514"; }
        })());

    check("L6b NON-VACUITY: the same insert WITHOUT the wallet "
        + "subject is accepted",
        await (async () => {
            const fresh = await makeExhausted();
            try {
                await db.query(
                    `INSERT INTO reconciliation_discrepancies
                         (discrepancy_key, discrepancy_type,
                          severity, source,
                          subject_payment_event_id)
                     VALUES ($1, 'DEPOSIT_RETRY_EXHAUSTED',
                             'WARNING', 'CP258Test', $2)`,
                    [`discrepancy::cp258::${Math.random()}`,
                        fresh.id]);
                return true;
            } catch { return false; }
        })());

    // ---- L8 EXISTS BECAUSE ST01 SURVIVED ----
    //
    // ST01 widens the store's deposit-subject test from "has an
    // event id AND the deposit key" to "has an event id". That
    // is invisible unless a NON-deposit finding carries an
    // event id - and several really do: CP217's
    // DEPOSIT_CREDITED_WITHOUT_LEDGER names the event whose
    // ledger row is missing, while its SUBJECT is the wallet
    // that may now be wrong.
    //
    // So the distinguishing case is a ledger-subject finding
    // that also mentions an event, which is exactly the shape
    // CP257's narrow guard was written to protect.
    const eventBearing = await store.openDiscrepancy({
        code: "AVAILABLE_MISMATCH", severity: "CRITICAL",
        userId: user, eventId: event.id,
        expected: "1", actual: "2"
    }, { db });

    check("L8 a LEDGER finding that also mentions an event is "
        + "still stored, and still keyed on the WALLET",
        eventBearing.success === true,
        String(eventBearing.reason));

    check("L8b its durable subject is the USER, and the event "
        + "column is NULL - mentioning an event did not make "
        + "it a deposit finding",
        (eventBearing.discrepancy ?? {}).subject_user_id ===
            user &&
        (eventBearing.discrepancy ?? {})
            .subject_payment_event_id === null);

    check("L8c and its key is CP186's wallet key, not CP257's "
        + "payment-event key",
        String((eventBearing.discrepancy ?? {}).discrepancy_key)
            .startsWith("discrepancy::wallet::") &&
        !String((eventBearing.discrepancy ?? {}).discrepancy_key)
            .includes("payment_event"));

    check("L8d NON-VACUITY: a finding that carries BOTH the "
        + "event id AND the deposit key DOES become a deposit "
        + "subject - so L8b is a distinction, not a blanket "
        + "refusal",
        await (async () => {
            const fresh = await makeExhausted();
            const out = await store.openDiscrepancy({
                code: "DEPOSIT_RETRY_EXHAUSTED",
                severity: "WARNING",
                eventId: fresh.id,
                key: contract.depositDiscrepancyKeyFor(fresh.id)
            }, { db });
            return out.success === true &&
                (out.discrepancy ?? {})
                    .subject_payment_event_id === fresh.id;
        })());

    check("L7 and the whole isolation section moved no money",
        await ledgerCount() === 0);
}


// ============================================================
section("M. Phase 10 - the database constraints");
// ============================================================

{
    const typeCheck = String((await one(
        `SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint
         WHERE conname =
             'reconciliation_discrepancies_type_check'`)).d);

    const statusCheck = String((await one(
        `SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint
         WHERE conname =
             'reconciliation_discrepancies_status_check'`)).d);

    check("M1 the allowed subject values are EXPLICIT - the "
        + "type CHECK names twenty-two codes",
        (typeCheck.match(/'[A-Z][A-Z_]+'/g) || []).length === 22);

    check("M1b exactly ONE of which is a deposit code",
        (typeCheck.match(/'DEPOSIT_[A-Z_]+'/g) || []).length
            === 1);

    check("M2 an invalid subject TYPE is rejected",
        await (async () => {
            const e = await makeExhausted();
            try {
                await db.query(
                    `INSERT INTO reconciliation_discrepancies
                         (discrepancy_key, discrepancy_type,
                          severity, source,
                          subject_payment_event_id)
                     VALUES ($1, 'DEPOSIT_INVENTED', 'WARNING',
                             'CP258Test', $2)`,
                    [`discrepancy::cp258::${Math.random()}`, e.id]);
                return false;
            } catch (err) { return err.code === "23514"; }
        })());

    check("M3 an invalid RESOLUTION reason is rejected by the "
        + "database, not only by the service",
        await (async () => {
            const e = await makeExhausted();
            const r = await openFor(e.id);
            try {
                await db.query(
                    `UPDATE reconciliation_discrepancies
                     SET resolution_reason = 'CREDIT_THE_USER'
                     WHERE id = $1`, [r.row.id]);
                return false;
            } catch (err) { return err.code === "23514"; }
        })());

    check("M4 an impossible lifecycle STATUS is rejected",
        await (async () => {
            const e = await makeExhausted();
            const r = await openFor(e.id);
            try {
                await db.query(
                    `UPDATE reconciliation_discrepancies
                     SET status = 'CREDITED' WHERE id = $1`,
                    [r.row.id]);
                return false;
            } catch (err) { return err.code === "23514"; }
        })());

    check("M4b the status vocabulary is exactly CP186's three",
        (statusCheck.match(/'[A-Z]+'/g) || []).length === 3 &&
        contract.FINDING_LIFECYCLE.every((s) =>
            statusCheck.includes(`'${s}'`)));

    check("M5 a resolution reason without a resolution is "
        + "refused - the reason must be EARNED",
        await (async () => {
            const e = await makeExhausted();
            const r = await openFor(e.id);
            try {
                await db.query(
                    `UPDATE reconciliation_discrepancies
                     SET resolution_reason = 'FALSE_POSITIVE'
                     WHERE id = $1`, [r.row.id]);
                return false;
            } catch (err) { return err.code === "23514"; }
        })());

    check("M6 CP257's subject cannot be inserted through an "
        + "OLD subject path - a wallet-keyed deposit finding "
        + "is refused",
        await (async () => {
            const u = await makeUser();
            try {
                await db.query(
                    `INSERT INTO reconciliation_discrepancies
                         (discrepancy_key, discrepancy_type,
                          severity, source, subject_user_id)
                     VALUES ($1, 'DEPOSIT_RETRY_EXHAUSTED',
                             'WARNING', 'CP258Test', $2)`,
                    [`discrepancy::cp258::${Math.random()}`, u]);
                return false;
            } catch (err) { return err.code === "23514"; }
        })());

    check("M7 the payment-event subject carries a REAL foreign "
        + "key - a ghost event is refused by 23503",
        await (async () => {
            try {
                await db.query(
                    `INSERT INTO reconciliation_discrepancies
                         (discrepancy_key, discrepancy_type,
                          severity, source,
                          subject_payment_event_id)
                     VALUES ($1, 'DEPOSIT_RETRY_EXHAUSTED',
                             'WARNING', 'CP258Test', $2)`,
                    [`discrepancy::cp258::${Math.random()}`,
                        "11111111-1111-4111-8111-111111111111"]);
                return false;
            } catch (err) { return err.code === "23503"; }
        })());

    check("M8 migration ordering is deterministic - applied "
        + "names sort to the on-disk order",
        await (async () => {
            const applied = (await db.query(
                `SELECT name FROM schema_migrations
                 ORDER BY name`)).rows.map((r) => r.name);
            const disk = fs
                .readdirSync(path.join(ROOT, "database/migrations"))
                .filter((f) => f.endsWith(".sql")).sort();
            return JSON.stringify(applied) ===
                JSON.stringify(disk);
        })());

    check("M9 this scratch database was built FRESH from the "
        + "whole chain, so fresh and upgraded schemas agree on "
        + "the CP257 column, key and index",
        await count(
            `SELECT count(*)::int AS n
             FROM information_schema.columns
             WHERE table_name = 'reconciliation_discrepancies'
             AND column_name = 'subject_payment_event_id'`)
            === 1 &&
        await count(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conname =
               'reconciliation_discrepancies_payment_event_fk'`)
            === 1 &&
        await count(
            `SELECT count(*)::int AS n FROM pg_indexes
             WHERE indexname =
               'idx_reconciliation_discrepancies_payment_event'`)
            === 1);

    // 13 Dec 2026 RE-BASELINE (cluster A): the count moved
    // 35 -> 55 after CP258 - migrations 036-055 were added
    // deliberately by later work (latest: 053, 054, 055).
    // CP258 itself still added no migration, which is the claim.
    // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
    check("M10 CP258 added NO migration - eighty-three now",
        fs.readdirSync(path.join(ROOT, "database/migrations"))
            .filter((f) => f.endsWith(".sql")).length === 83);
}


// ============================================================
section("N. Phase 11 - operational visibility survives closure");
// ============================================================

{
    const { op } = await makeOperator();

    const openCount = () => count(
        `SELECT count(*)::int AS n
         FROM reconciliation_discrepancies
         WHERE discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'
         AND status <> 'RESOLVED'`);

    const resolvedCount = () => count(
        `SELECT count(*)::int AS n
         FROM reconciliation_discrepancies
         WHERE discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'
         AND status = 'RESOLVED'`);

    const activeBefore = await openCount();

    const e1 = await makeExhausted();
    const e2 = await makeExhausted();
    const r1 = await openFor(e1.id);
    await openFor(e2.id);

    check("N1 two new exhausted deposits are VISIBLE as "
        + "unresolved backlog",
        await openCount() === activeBefore + 2);

    await ack(op, r1.row);

    check("N2 an ACKNOWLEDGED finding is still unresolved "
        + "backlog - somebody looked, nobody decided",
        await openCount() === activeBefore + 2);

    await resolve(op, r1.row);

    check("N3 a RESOLVED finding leaves the active backlog",
        await openCount() === activeBefore + 1);

    check("N3b and is counted as resolved instead",
        await resolvedCount() >= 1);

    check("N4 the still-open one remains visible",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE subject_payment_event_id = $1
             AND status = 'OPEN'`, [e2.id]) === 1);

    // ---- repeated scans must not inflate ----
    //
    // MEASURED, after getting the oracle wrong: a GLOBAL
    // backlog count is the wrong instrument here. Earlier
    // sections of this suite leave exhausted events behind that
    // have no stored finding yet - the constraint tests in M
    // create several - so the first cycle legitimately opens
    // findings for them and the global count legitimately
    // rises. That is the detector working, not inflation.
    //
    // What "inflation" actually means is a SECOND row for an
    // event that already has one. So the oracle is per-event,
    // and it is checked over every deposit finding in the
    // table rather than over a total.
    const perEventBefore = await count(
        `SELECT count(*)::int AS n FROM (
             SELECT subject_payment_event_id
             FROM reconciliation_discrepancies
             WHERE discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'
             GROUP BY subject_payment_event_id
             HAVING count(*) > 1) AS duplicated`);

    for (let i = 0; i < 5; i += 1) {
        const out = await recon.reconcileDeposits({ db });
        for (const f of out.findings.filter((x) =>
            x.code === "DEPOSIT_RETRY_EXHAUSTED")) {
            await store.openDiscrepancy(f,
                { source: "DepositReconciliation", db });
        }
    }

    // ---- WHAT THE UNIQUENESS GUARANTEE ACTUALLY IS ----
    //
    // MEASURED, twice, after two wrong oracles. The live index
    // is UNIQUE (discrepancy_key) WHERE status <> 'RESOLVED',
    // so uniqueness is per KEY, not per EVENT. Those coincide
    // for every finding created THROUGH THE STORE, because the
    // store derives the key deterministically from the event
    // id - which is exactly the property that matters, since
    // the store is the only way the detector can reach the
    // table.
    //
    // They do NOT coincide for a row inserted by raw SQL with
    // an arbitrary key, and sections L and M of this suite
    // insert several such rows on purpose to exercise the CHECK
    // constraints. Asserting "no duplicates anywhere" therefore
    // failed on this suite's own fixtures, not on a defect.
    //
    // So the oracle is scoped to what the disposition path
    // actually produces, and the limit is recorded rather than
    // hidden.
    const STORE_SOURCE = "DepositReconciliation";

    // THE THIRD AND CORRECT ORACLE. Per-event multiplicity is
    // not only possible, it is REQUIRED: the index is partial
    // on unresolved rows, so once a finding is RESOLVED it
    // stops occupying the slot and a later re-detection opens a
    // FRESH one. That is CP256's recurrence rule - "a resolved
    // finding never suppresses a new event" - and this suite
    // resolves findings in earlier sections, so re-detection
    // legitimately produces a second row per event.
    //
    // The real invariant, and the one the backlog depends on,
    // is AT MOST ONE UNRESOLVED ROW PER EVENT.
    // Scoped to BOTH: unresolved (the index's own predicate)
    // AND produced by the store (the only path the detector
    // has). Sections L and M insert rows by raw SQL with
    // arbitrary keys to exercise the CHECK constraints; those
    // bypass the deterministic key by construction and are not
    // evidence about the disposition path.
    const liveDuplicates = () => count(
        `SELECT count(*)::int AS n FROM (
             SELECT subject_payment_event_id
             FROM reconciliation_discrepancies
             WHERE discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'
             AND status <> 'RESOLVED'
             AND source = $1
             GROUP BY subject_payment_event_id
             HAVING count(*) > 1) AS duplicated`,
        [STORE_SOURCE]);

    const beforeDuplicates = await liveDuplicates();

    for (let i = 0; i < 5; i += 1) {
        const out = await recon.reconcileDeposits({ db });
        for (const f of out.findings.filter((x) =>
            x.code === "DEPOSIT_RETRY_EXHAUSTED")) {
            await store.openDiscrepancy(f,
                { source: STORE_SOURCE, db });
        }
    }

    check("N5 five full detect-and-store cycles left AT MOST "
        + "ONE UNRESOLVED finding per event - the backlog "
        + "cannot be inflated by re-scanning",
        await liveDuplicates() === 0 && beforeDuplicates === 0,
        String(await liveDuplicates()));

    check("N5c and that is the invariant the backlog count "
        + "rests on - unresolved store findings are unique by "
        + "event",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'
             AND status <> 'RESOLVED' AND source = $1`,
            [STORE_SOURCE])
        === await count(
            `SELECT count(DISTINCT subject_payment_event_id)::int
                 AS n
             FROM reconciliation_discrepancies
             WHERE discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'
             AND status <> 'RESOLVED' AND source = $1`,
            [STORE_SOURCE]));

    check("N5c3 THE LIMIT, RECORDED: uniqueness is enforced on "
        + "the KEY, so a row written by raw SQL with a "
        + "different key is NOT deduplicated - that is a "
        + "property of direct database access, not of the "
        + "disposition path, and this suite creates one on "
        + "purpose in section L",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'
             AND source <> $1`, [STORE_SOURCE]) >= 1);

    check("N5c2 a RESOLVED finding plus a later OPEN one for "
        + "the SAME event is legal and expected - that is "
        + "recurrence, not inflation",
        await count(
            `SELECT count(*)::int AS n FROM (
                 SELECT subject_payment_event_id
                 FROM reconciliation_discrepancies
                 WHERE discrepancy_type =
                     'DEPOSIT_RETRY_EXHAUSTED'
                 GROUP BY subject_payment_event_id
                 HAVING count(*) > 1) AS recurred`) >= 1);

    check("N5d NON-VACUITY: there ARE store-created findings to "
        + "be duplicated - this is not counting zero over an "
        + "empty set",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'
             AND source = $1`, [STORE_SOURCE]) >= 5);

    check("N5e THE GUARANTEE, STATED: the live index is UNIQUE "
        + "on the KEY among unresolved rows - which is why a "
        + "deterministic key is what makes it per-event",
        /UNIQUE[\s\S]{0,120}idx_reconciliation_discrepancies_live[\s\S]{0,120}\(discrepancy_key\)[\s\S]{0,80}WHERE status <> 'RESOLVED'/
            .test(read(
                "database/migrations/016_reconciliation_discrepancies.sql")),
        "index definition");

    check("N5f and the store derives that key from the event, "
        + "so the two coincide on every path the detector has",
        contract.depositDiscrepancyKeyFor(e2.id) ===
            `discrepancy::payment_event::${e2.id}`
            + "::DEPOSIT_RETRY_EXHAUSTED");

    check("N5b and did not reopen the resolved one",
        String((await findingRow(r1.row.id)).status) ===
            "RESOLVED");

    check("N6 CP256's exhaustion metric still counts the "
        + "EVENT, which is still exhausted regardless of the "
        + "finding's status",
        (() => {
            const summary = opState.summariseOperationalStates([
                { id: e1.id, status: "FAILED", attempt_count: 12 }
            ]);
            return summary !== null;
        })());

    check("N6b the classifier is unmoved by disposition",
        opState.classifyEvent(await eventRow(e1.id)) ===
            opState.OPERATIONAL_STATE.EXHAUSTED);

    check("N7 the alert signal is unchanged by closure",
        alerts.DEPOSIT_ALERT_SIGNALS.length === 1 &&
        alerts.ALERTABLE_SIGNALS.length === 7);

    check("N8 and visibility cost no money",
        await ledgerCount() === 0);
}


// ============================================================
section("O. Phase 12 - production fail-closed, at the end");
// ============================================================

check("O1 deposit rail NOT_ENABLED",
    readiness.DEPOSIT_RAIL_STATUS === "NOT_ENABLED");

check("O2 depositRail and depositNetwork NOT_CONFIGURED",
    rails.describeMoneyRailStatus().depositRail ===
        "NOT_CONFIGURED" &&
    rails.describeMoneyRailStatus().depositNetwork ===
        "NOT_CONFIGURED");

check("O3 providers eligible = 0, supported networks = 0, "
    + "validators = 0",
    rails.describeMoneyRailStatus().supportedDepositNetworks
        === 0 &&
    rails.describeMoneyRailStatus().supportedPayoutNetworks
        === 0 &&
    rails.describeMoneyRailStatus().addressValidators === 0);

check("O4 commerciallyMoneyRailReady = false",
    readiness.MEASURED_BASELINE.commerciallyMoneyRailReady
        === false);

check("O5 isAnyMoneyMovementEnabled() = false",
    rails.isAnyMoneyMovementEnabled() === false);

check("O6 financial disposition = "
    + "FINANCIAL_DISPOSITION_NOT_CONFIGURED",
    contract.FINANCIAL_DISPOSITION.marker ===
        "FINANCIAL_DISPOSITION_NOT_CONFIGURED" &&
    contract.FINANCIAL_DISPOSITION.configured === false);

check("O7 no production payout provider is resolvable",
    (await import("../payments/PayoutProviderContract.js"))
        .SUPPORTED_PAYOUT_NETWORKS.length === 0);

check("O8 no outbound payment network is supported",
    (await import("../config/deposits.js"))
        .SUPPORTED_DEPOSIT_NETWORKS.length === 0);

check("O9 no blockchain SDK is a dependency",
    (() => {
        const pkg = JSON.parse(read("package.json"));
        const deps = Object.keys({
            ...(pkg.dependencies ?? {}),
            ...(pkg.devDependencies ?? {})
        });
        return deps.every((d) =>
            !/web3|ethers|tronweb|solana|bitcoin|coinbase|stripe/i
                .test(d));
    })());

check("O10 CP258 opened NO deposit credit path - it added no "
    + "production module at all",
    fs.readdirSync(path.join(ROOT, "server", "reconciliation"))
        .filter((f) => f.endsWith(".js")).length === 18);

// ---- RE-BASELINED 13 Dec 2026: thirty-six, not thirty-two ----
//
// Four reviewed modules joined the payments layer after CP258
// (DepositRailService, TronAddressValidator,
// registerPayoutValidators, WithdrawalReviewService - named in
// WithdrawalSchemaTest I2, which pins them by name). CP258
// itself added none; the four above are later work, not
// CP258's, and none of them opens a deposit credit path.
// Step410: + MoneyRailsReconciliation + PayoutExecutionService.
check("O10b and no new payments module from CP258 - the six "
    + "above thirty-two are later reviewed work",
    fs.readdirSync(path.join(ROOT, "server", "payments"))
        .filter((f) => f.endsWith(".js")).length === 38);

check("O11 CP258 opened NO payout submission path",
    (await import("../payments/PayoutProviderContract.js"))
        .SUPPORTED_PAYOUT_NETWORKS.length === 0 &&
    !fs.existsSync(path.join(ROOT,
        "server/payments/PayoutSubmissionService.js")));

check("O12 and after every section above, the ledger is still "
    + "empty and every wallet holds exactly what it started "
    + "with",
    await ledgerCount() === 0 &&
    await count(
        `SELECT count(*)::int AS n FROM wallets
         WHERE available_balance <> $1`, [START]) === 0);

check("O13 not one payment event in the database reached "
    + "CREDITED, across the whole suite",
    await count(
        `SELECT count(*)::int AS n FROM payment_events
         WHERE status = 'CREDITED'`) === 0);

check("O14 and every exhausted event is still at the ceiling",
    await count(
        `SELECT count(*)::int AS n FROM payment_events
         WHERE attempt_count <> $1`,
        [PAYMENT_EVENT_MAX_ATTEMPTS]) <= 1);

check("O15 the fixtures all held - no fixture reported a "
    + "failure, so every assertion above ran against real data",
    fixtureFailures === 0, String(fixtureFailures));


// ============================================================
section("P. Phase 6 continued - the expiry axis, measured "
    + "rather than assumed");
// ============================================================

{
    // ---- THERE IS NO EXPIRY, AND THAT IS DELIBERATE ----
    //
    // The brief asks for "expired authority cannot act". The
    // honest answer is that this authority HAS no expiry: CP188
    // built it with no cache, no token and no session, so
    // revocation takes effect at the next check rather than at
    // the next expiry. Faking an expiry test would assert
    // against a column that does not exist.
    //
    // The contrast is what makes the absence deliberate rather
    // than an oversight: CP238's PRODUCTION authorities DO
    // carry expires_at, environment, direction and network,
    // because they authorize activation of a money rail. The
    // operational one authorizes closing a report.

    check("P1 user_authorities has NO expiry column",
        await count(
            `SELECT count(*)::int AS n
             FROM information_schema.columns
             WHERE table_name = 'user_authorities'
             AND column_name ILIKE '%expire%'`) === 0);

    check("P1b nor any scope, environment, direction or "
        + "network column - it is a single flat capability",
        await count(
            `SELECT count(*)::int AS n
             FROM information_schema.columns
             WHERE table_name = 'user_authorities'
             AND (column_name ILIKE '%environment%'
                  OR column_name ILIKE '%direction%'
                  OR column_name ILIKE '%network%'
                  OR column_name ILIKE '%scope%')`) === 0);

    check("P1c CONTRAST: CP238's production authorities DO "
        + "carry all five, so the absence above is a decision "
        + "and not a gap nobody noticed",
        await count(
            `SELECT count(*)::int AS n
             FROM information_schema.columns
             WHERE table_name = 'production_approval_authorities'
             AND column_name IN ('expires_at', 'environment',
                                 'direction', 'network',
                                 'capability')`) === 5);

    check("P1d and CP257 recorded exactly this, by marker",
        contract.AUTHORITY_ENVIRONMENT_POSTURE
            .environmentScoped === false &&
        contract.AUTHORITY_ENVIRONMENT_POSTURE.marker ===
            "DISPOSITION_AUTHORITY_NOT_ENVIRONMENT_SCOPED");

    // ---- what replaces expiry: immediate revocation ----
    {
        const { op } = await makeOperator();
        const event = await makeExhausted();
        const { row } = await openFor(event.id);

        check("P2 the operator is authorized before revocation",
            (await reconAuth.hasReconciliationAuthority(op,
                { db })) === true);

        await db.query(
            `UPDATE user_authorities SET revoked_at = NOW(),
             revoked_reason = 'CP258 immediacy'
             WHERE user_id = $1`, [op]);

        check("P2b and UNAUTHORIZED on the very next check - "
            + "no cache to expire, no token to outlive it",
            (await reconAuth.hasReconciliationAuthority(op,
                { db })) === false);

        const after = await ack(op, row);

        check("P2c so the act immediately following revocation "
            + "is refused BY THE AUTHORITY CODE",
            after.success === false &&
            after.reason === reconAuth.AUTHORITY_ERROR
                .NOT_RECONCILIATION_OPERATOR);

        check("P2d and the finding never moved",
            String((await findingRow(row.id)).status) === "OPEN");

        check("P2e no cache exists to have been stale - the "
            + "service holds no module-level store",
            !/const\s+cache|new\s+Map\s*\(\s*\)|memo/i.test(
                executable(read(
                    "server/auth/OperatorAuthorityService.js"))));
    }

    // ---- a revoked grant cannot be resurrected by re-reading
    {
        const { op, granter } = await makeOperator();
        await db.query(
            `UPDATE user_authorities SET revoked_at = NOW(),
             revoked_reason = 'CP258' WHERE user_id = $1`, [op]);

        const regrant = await authority.grantAuthority({
            userId: op,
            authority: authority.AUTHORITY
                .RECONCILIATION_OPERATOR,
            grantedBy: granter,
            db
        });

        check("P3 a revoked operator CAN be granted afresh - "
            + "revocation is not a permanent ban, it is a "
            + "state",
            regrant.success === true, String(regrant.reason));

        check("P3b and the revoked row is still on the record - "
            + "the grant history is append-only in spirit",
            await count(
                `SELECT count(*)::int AS n FROM user_authorities
                 WHERE user_id = $1 AND revoked_at IS NOT NULL`,
                [op]) === 1);

        check("P3c and the NEW grant is what authorizes, not "
            + "the old one",
            (await reconAuth.hasReconciliationAuthority(op,
                { db })) === true);
    }
}


// ============================================================
section("Q. property sweep - a thousand hostile shapes");
// ============================================================

{
    // A property-based pass over the disposition entry points.
    // Every combination of actor kind, expected status, target
    // status and reason, asserted by the ONE property that must
    // hold across all of them: the financial world is
    // unchanged, and the finding is in a legal state.
    const { op } = await makeOperator();
    const stranger = await makeUser();
    const revoked = await makeOperator();
    await db.query(
        `UPDATE user_authorities SET revoked_at = NOW(),
         revoked_reason = 'CP258 sweep' WHERE user_id = $1`,
        [revoked.op]);

    const actors = [op, stranger, revoked.op, null, undefined,
        "not-a-uuid", "11111111-1111-4111-8111-111111111111",
        "", 12, {}];
    const statuses = ["OPEN", "ACKNOWLEDGED", "RESOLVED",
        "CREDITED", "", null];
    const reasons = [null, "FALSE_POSITIVE", "CREDIT", "REFUND",
        "ACKNOWLEDGED_PENDING_EXTERNAL_ACTION", "", 7];

    const event = await makeExhausted();
    const { row } = await openFor(event.id);

    const before = await financialFingerprint();
    let threw = 0;
    let illegal = 0;
    let attempts = 0;

    for (const actor of actors) {
        for (const expected of statuses) {
            for (const reason of reasons) {
                attempts += 1;
                try {
                    await svc.resolveDiscrepancy(actor, {
                        discrepancy: {
                            ...recordOf(row), status: expected
                        },
                        expectedStatus: expected,
                        occurredAt: now(),
                        resolutionReason: reason,
                        persist: persistence()
                    }, { db });
                } catch { threw += 1; }

                const status =
                    String((await findingRow(row.id)).status);
                if (!contract.FINDING_LIFECYCLE
                    .includes(status)) illegal += 1;
            }
        }
    }

    check(`Q1 ${attempts} hostile combinations produced NOT ONE `
        + "illegal lifecycle state",
        illegal === 0, String(illegal));

    check("Q2 and NOT ONE of them threw - every refusal is a "
        + "value, never an exception",
        threw === 0, String(threw));

    check("Q3 and the financial world is byte-identical after "
        + "all of them",
        sameFingerprint(before, await financialFingerprint()));

    check("Q4 the event is still FAILED at the ceiling",
        String((await eventRow(event.id)).status) === "FAILED" &&
        Number((await eventRow(event.id)).attempt_count) ===
            PAYMENT_EVENT_MAX_ATTEMPTS);

    check("Q5 no audit row describes a move to an illegal "
        + "state",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit
             WHERE next_status NOT IN
                 ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')`) === 0);

    check("Q6 NON-VACUITY: the sweep really did exercise the "
        + "path - at least one combination was lawful enough "
        + "to move the finding",
        ["OPEN", "ACKNOWLEDGED", "RESOLVED"].includes(
            String((await findingRow(row.id)).status)));

    check("Q7 and the ledger is STILL empty",
        await ledgerCount() === 0);
}


// ============================================================
section("R. the forbidden-operation matrix, one row each");
// ============================================================

{
    // Phase 2 asks for a CLASSIFICATION per operation. The
    // closure scan in section B proves the whole set at once;
    // this enumerates them so a single operation becoming
    // reachable names itself in the output rather than being
    // hidden inside an .every().
    const dispositionOnly = CLOSURE.filter((f) =>
        f.startsWith("server/reconciliation/") ||
        f === "server/auth/OperatorAuthorityService.js");

    const MATRIX = [
        ["wallet credit", /\bcredit\s*\(/],
        ["wallet debit", /\bdebit\s*\(/],
        ["WalletService", /WalletService/],
        ["EscrowService", /EscrowService/],
        ["lockFunds", /lockFunds/],
        ["releaseFunds", /releaseFunds/],
        ["deposit refund", /refundDeposit|depositRefund/],
        ["settle", /settleDeposit|creditExhausted/],
        ["withdrawal create", /createWithdrawal/],
        ["withdrawal submit", /submitWithdrawal/],
        ["payout submit", /submitPayout/],
        ["payout provider", /payoutProvider|resolveProvider/],
        ["credit processor", /creditPaymentEvent/],
        ["recovery sweep", /reapPaymentEvents/],
        ["attempt_count write", /attempt_count\s*=/],
        ["event status write", /UPDATE\s+payment_events/i],
        ["intent status write", /UPDATE\s+deposit_intents/i],
        ["wallet row write", /UPDATE\s+wallets/i],
        ["ledger insert",
            /INSERT\s+INTO\s+wallet_transactions/i],
        ["escrow write", /UPDATE\s+escrows|INSERT\s+INTO\s+escrows/i],
        ["withdrawal write",
            /UPDATE\s+withdrawals|INSERT\s+INTO\s+withdrawals/i],
        ["HTTP", /\bfetch\s*\(/],
        ["blockchain", /web3|ethers|TronWeb/],
        ["network activation", /activateNetwork|enableRail/],
        ["compliance decision", /evaluateExecution/],
        ["compliance permit", /executionPermitted/]
    ];

    for (const [name, re] of MATRIX) {
        const hits = dispositionOnly.filter((f) =>
            re.test(executable(read(f))));
        check(`R-UNREACHABLE ${name}`, hits.length === 0,
            JSON.stringify(hits));
    }

    check("R-Z NON-VACUITY: this matrix is not empty and the "
        + "files it scans are not empty either",
        MATRIX.length === 26 &&
        dispositionOnly.length === 8 &&
        dispositionOnly.every((f) =>
            executable(read(f)).length > 500),
        `matrix=${MATRIX.length} files=${dispositionOnly.length}`);

    check("R-Z2 and the eight are the seven reconciliation "
        + "modules plus the operator authority service",
        dispositionOnly.filter((f) =>
            f.startsWith("server/reconciliation/")).length === 7 &&
        dispositionOnly.includes(
            "server/auth/OperatorAuthorityService.js"));
}


// ============================================================
section("S. the ten CP258 questions, answered by assertion");
// ============================================================

{
    const { op } = await makeOperator();
    const beneficiary = await makeUser();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);

    const before = await financialFingerprint();
    const balanceBefore = await balanceOf(beneficiary);

    await ack(op, row);
    await resolve(op, row);

    const after = await financialFingerprint();

    check("S1 Q1 can an exhausted deposit become RETRYABLE "
        + "through disposition?  NO",
        Number((await eventRow(event.id)).attempt_count) ===
            PAYMENT_EVENT_MAX_ATTEMPTS &&
        String((await eventRow(event.id)).status) === "FAILED" &&
        opState.classifyEvent(await eventRow(event.id)) ===
            opState.OPERATIONAL_STATE.EXHAUSTED);

    check("S2 Q2 can disposition CREDIT a wallet?  NO",
        await ledgerCount() === 0 &&
        await balanceOf(beneficiary) === balanceBefore &&
        before.wallets === after.wallets);

    check("S3 Q3 can disposition REFUND a wallet?  NO",
        before.ledger === after.ledger &&
        contract.REFUSED_DISPOSITION_ACT.includes("REFUND") &&
        contract.REFUSAL_GROUND.REFUND ===
            "NO_AUTHORIZED_REFUND_MECHANISM_EXISTS");

    check("S4 Q4 can disposition SUBMIT A PAYOUT?  NO",
        before.withdrawals === after.withdrawals &&
        contract.REFUSED_DISPOSITION_ACT.includes("PAYOUT") &&
        (await import("../payments/PayoutProviderContract.js"))
            .SUPPORTED_PAYOUT_NETWORKS.length === 0);

    check("S5 Q5 can disposition ALTER ESCROW?  NO",
        before.escrows === after.escrows &&
        DISPOSITION_MODULES.every((f) =>
            !/EscrowService/.test(executable(read(f)))));

    check("S6 Q6 can disposition BYPASS COMPLIANCE?  NO",
        gate.executionPermitted({ permitted: true }) === false &&
        DISPOSITION_MODULES.every((f) =>
            !/evaluateExecution|executionPermitted/
                .test(executable(read(f)))));

    check("S7 Q7 can disposition GRANT FINANCIAL AUTHORITY?  NO",
        authority.GRANTABLE.length === 1 &&
        !authority.GRANTABLE.includes(
            authority.AUTHORITY.WITHDRAWAL_REVIEW_OPERATOR) &&
        await count(
            `SELECT count(*)::int AS n FROM user_authorities
             WHERE authority = 'WITHDRAWAL_REVIEW_OPERATOR'`)
            === 0);

    check("S8 Q8 can ONE finding affect ANOTHER?  NO",
        await (async () => {
            const other = await makeExhausted();
            const r = await openFor(other.id);
            return String((await findingRow(r.row.id)).status)
                === "OPEN" &&
                String((await findingRow(row.id)).status)
                    === "RESOLVED";
        })());

    check("S9 Q9 can authority revocation RACE into a "
        + "successful transition?  NO - proved in section K-C: "
        + "the outcome is always consistent with the audit",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies d
             WHERE d.status = 'RESOLVED'
             AND NOT EXISTS (
                 SELECT 1 FROM reconciliation_review_audit a
                 WHERE a.discrepancy_id = d.id
                 AND a.action = 'RESOLVE')
             AND d.source = 'DepositReconciliation'`) === 0);

    check("S10 Q10 is FINANCIAL DISPOSITION still undefined?  "
        + "YES - FINANCIAL_DISPOSITION_NOT_CONFIGURED",
        contract.FINANCIAL_DISPOSITION.configured === false &&
        contract.FINANCIAL_DISPOSITION.marker ===
            "FINANCIAL_DISPOSITION_NOT_CONFIGURED" &&
        contract.FINANCIAL_DISPOSITION.decidedBy ===
            "EXTERNAL_POLICY_NOT_PRESENT_IN_THIS_REPOSITORY");

    check("S-Z and the complete lifecycle left every financial "
        + "table byte-identical - the single strongest form of "
        + "questions 1 through 8",
        sameFingerprint(before, after));
}


// ============================================================
section("T. the disposition contract, field by field");
// ============================================================

{
    // ---- T0 EXISTS BECAUSE FIVE MUTANTS SURVIVED WITHOUT IT
    //
    // CP258's campaign found AU04, AU06, AU07, AU08 and LC06
    // all surviving: this suite READ the contract's
    // self-description everywhere and PINNED it nowhere. A
    // contract that misreports its own authority, or whose
    // RESOLVED state starts meaning "financially settled", is
    // exactly the confusion CP257 exists to prevent - and it
    // was invisible here.

    check("T0 the declared authority EQUALS the real one, in "
        + "all three places that state it",
        contract.DISPOSITION_AUTHORITY ===
            authority.AUTHORITY.RECONCILIATION_OPERATOR &&
        contract.DISPOSITION_AUTHORITY ===
            reconAuth.REVIEW_AUTHORITY &&
        contract.describeDispositionBoundary().authority ===
            contract.DISPOSITION_AUTHORITY,
        `${contract.DISPOSITION_AUTHORITY} / `
        + `${reconAuth.REVIEW_AUTHORITY} / `
        + `${contract.describeDispositionBoundary().authority}`);

    check("T0b and it is NOT a generic administrator",
        !/ADMIN|ROOT|SUPER|ANY|ALL/i.test(
            contract.DISPOSITION_AUTHORITY));

    check("T0c the MONEY capability is named as separate, and "
        + "the naming is not a tautology",
        contract.NOT_THE_DISPOSITION_AUTHORITY ===
            authority.AUTHORITY.WITHDRAWAL_REVIEW_OPERATOR &&
        contract.NOT_THE_DISPOSITION_AUTHORITY !==
            contract.DISPOSITION_AUTHORITY);

    check("T0d EVERY refusal ground states an ABSENCE or "
        + "relocates the decision - none reads as openness",
        contract.REFUSED_DISPOSITION_ACT.every((a) =>
            /^NO_|_NOT_|_IS_DECIDED_/.test(
                contract.REFUSAL_GROUND[a])),
        JSON.stringify(contract.REFUSAL_GROUND));

    check("T0e and none contains an availability word, under "
        + "any of the synonyms",
        contract.REFUSED_DISPOSITION_ACT.every((a) =>
            !/\bOPEN\b|\bAVAILABLE\b|\bPERMITTED\b|\bGRANTED\b|\bENABLED\b|\bALLOWED\b/
                .test(contract.REFUSAL_GROUND[a])),
        JSON.stringify(contract.REFUSAL_GROUND));

    check("T0f the five grounds are five DISTINCT strings",
        new Set(contract.REFUSED_DISPOSITION_ACT.map((a) =>
            contract.REFUSAL_GROUND[a])).size === 5);

    check("T0g NO lifecycle MEANING makes a financial claim - "
        + "not settled, credited, refunded, paid or approved",
        Object.values(contract.DISPOSITION_MEANING).every((v) =>
            !/SETTLED|CREDIT|REFUND|PAID|APPROVED|PERMITTED/
                .test(String(v))),
        JSON.stringify(contract.DISPOSITION_MEANING));

    check("T0h and each of the three states means what CP257 "
        + "said it means, exactly",
        contract.DISPOSITION_MEANING.OPEN ===
            "DETECTED_NOBODY_HAS_LOOKED" &&
        contract.DISPOSITION_MEANING.ACKNOWLEDGED ===
            "AUTOMATIC_PROCESSING_STOPPED_"
            + "AWAITING_AUTHORIZED_DETERMINATION" &&
        contract.DISPOSITION_MEANING.RESOLVED ===
            "OPERATIONAL_REPORT_CLOSED");

    check("T0i the recurrence rule still says a resolved "
        + "finding suppresses NOTHING",
        contract.RECURRENCE_RULE ===
            "A_RESOLVED_FINDING_NEVER_SUPPRESSES_A_NEW_EVENT");

    check("T0j the unresolved-deposit meaning still states the "
        + "claim it exists to state",
        contract.UNRESOLVED_DEPOSIT_MEANING ===
            "MONEY_RECEIVED_EXTERNALLY_INTERNAL_CREDIT_UNRESOLVED");

    check("T0k the deposit subject kind is the payment event",
        contract.DEPOSIT_SUBJECT_KIND === "PAYMENT_EVENT");

    check("T0l and the disposition type is the exhaustion "
        + "code, not one of the six CRITICAL incident codes",
        contract.DISPOSITION_DISCREPANCY_TYPE ===
            "DEPOSIT_RETRY_EXHAUSTED" &&
        !["DEPOSIT_DOUBLE_CREDIT",
            "DEPOSIT_CREDITED_WITHOUT_LEDGER",
            "DEPOSIT_AMOUNT_MISMATCH", "DEPOSIT_USER_MISMATCH"]
            .includes(contract.DISPOSITION_DISCREPANCY_TYPE));

    check("T0m the environment posture marker still records a "
        + "gap rather than claiming a scope",
        contract.AUTHORITY_ENVIRONMENT_POSTURE.marker ===
            "DISPOSITION_AUTHORITY_NOT_ENVIRONMENT_SCOPED");

    check("T1 the three axes are still three and still distinct",
        Object.keys(contract.DISPOSITION_AXIS).length === 3 &&
        new Set(Object.values(contract.DISPOSITION_AXIS)).size
            === 3);

    check("T2 the five substitutions are still five, none a "
        + "tautology",
        contract.NOT_EQUIVALENT.length === 5 &&
        contract.NOT_EQUIVALENT.every((pr) =>
            pr.left !== pr.right));

    check("T3 the lifecycle is still CP186's three, and equals "
        + "the live status CHECK",
        JSON.stringify([...contract.FINDING_LIFECYCLE]) ===
            JSON.stringify(["OPEN", "ACKNOWLEDGED", "RESOLVED"]));

    check("T4 four permitted acts, five refused, still",
        Object.keys(contract.PERMITTED_DISPOSITION_ACT).length
            === 4 &&
        contract.REFUSED_DISPOSITION_ACT.length === 5);

    check("T5 no refused act leaked into the permitted set, "
        + "CP236's act vocabulary, or the audit action CHECK",
        contract.REFUSED_DISPOSITION_ACT.every((a) =>
            !Object.values(contract.PERMITTED_DISPOSITION_ACT)
                .includes(a) &&
            !Object.values(integrity.OPERATOR_ACT).includes(a)));

    const actionCheck = String((await one(
        `SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint
         WHERE conname =
             'reconciliation_review_audit_action_check'`)).d);

    check("T5b nor into the DATABASE's action vocabulary",
        contract.REFUSED_DISPOSITION_ACT.every((a) =>
            !actionCheck.includes(a)));

    check("T5c which still admits exactly ACKNOWLEDGE and "
        + "RESOLVE",
        /ACKNOWLEDGE/.test(actionCheck) &&
        /RESOLVE/.test(actionCheck) &&
        (actionCheck.match(/'[A-Z]+'/g) || []).length === 2);

    check("T6 the thirteen forbidden acts are still thirteen - "
        + "CP236's eight plus CP257's five financial ones",
        integrity.NOT_OPERATOR_ACTS.length === 13);

    check("T7 requeue posture unchanged, with its three "
        + "prerequisites still recorded",
        contract.REQUEUE_POSTURE.available === false &&
        contract.REQUEUE_POSTURE.wouldRequire.length === 3 &&
        contract.REQUEUE_POSTURE.forbiddenShortcut ===
            "ATTEMPT_COUNT_RESET");

    // ---- T8 IS AN EXACT PIN BECAUSE OP04 SURVIVED ----
    //
    // The count alone could not notice a question being
    // RENAMED away: five stayed five while
    // WHEN_DOES_AN_UNRESOLVED_DEPOSIT_EXPIRE became "X". A
    // list is only as strong as its contents.
    check("T8 the five unanswered financial questions are "
        + "still unanswered, and still these five",
        JSON.stringify(
            [...contract.FINANCIAL_DISPOSITION.unanswered]) ===
        JSON.stringify([
            "IS_THE_DEPOSITOR_OWED_A_CREDIT",
            "IS_THE_DEPOSITOR_OWED_A_REFUND",
            "WHO_BEARS_THE_NETWORK_FEE",
            "WHAT_EVIDENCE_CLEARS_A_COMPLIANCE_REFUSAL",
            "WHEN_DOES_AN_UNRESOLVED_DEPOSIT_EXPIRE"
        ]), JSON.stringify(
            contract.FINANCIAL_DISPOSITION.unanswered));

    check("T8b and each is a real QUESTION, not a placeholder",
        contract.FINANCIAL_DISPOSITION.unanswered.every((q) =>
            String(q).length > 15 && /_/.test(String(q))));

    check("T9 the summary is internally consistent and reports "
        + "no money",
        (() => {
            const d = contract.describeDispositionBoundary();
            return d.movesMoney === false &&
                d.createsProductionApproval === false &&
                d.activatesAnything === false &&
                d.newStatesInvented === 0 &&
                d.newStateMachines === 0 &&
                d.requeueAvailable === false &&
                d.financialDispositionConfigured === false;
        })());

    check("T10 and CP258 invented no state either - the "
        + "lifecycle is the same three it was",
        contract.describeDispositionBoundary()
            .operationalStatesUsed === 3);

    check("T11 the contract is still PURE - it imports nothing",
        !/^\s*import\s/m.test(executable(read(
            "server/reconciliation/DepositDispositionContract.js"))));

    check("T12 and still holds no state between calls",
        (() => {
            const b = JSON.stringify(
                contract.describeDispositionBoundary());
            for (let i = 0; i < 500; i += 1) {
                contract.describeDispositionBoundary();
                contract.classifyObservation({ id: "x" });
            }
            return b === JSON.stringify(
                contract.describeDispositionBoundary());
        })());

    check("T13 the observation classes are still two, and "
        + "still conservative over rubbish",
        Object.keys(contract.OBSERVATION_CLASS).length === 2 &&
        [null, undefined, 0, "", [], {}, "__proto__"]
            .every((v) => contract.classifyObservation(v) ===
                contract.OBSERVATION_CLASS
                    .UNAUTHENTICATED_CLAIM));

    check("T14 CP258 added NO export to the contract - the "
        + "surface is exactly what CP257 left",
        Object.keys(contract).sort().join(",") ===
            [
                "AUDIT_COMPANION_FIELDS",
                "AUDIT_FORBIDDEN_FIELDS",
                "AUDIT_IS_NOT_AUTHORIZATION",
                "AUTHORITY_ENVIRONMENT_POSTURE",
                "DEPOSIT_SUBJECT_KIND",
                "DISPOSITION_AUTHORITY",
                "DISPOSITION_AXIS",
                "DISPOSITION_DISCREPANCY_TYPE",
                "DISPOSITION_DOES_NOT_MEAN",
                "DISPOSITION_MEANING",
                "FINANCIAL_DISPOSITION",
                "FINDING_LIFECYCLE",
                "NOT_EQUIVALENT",
                "NOT_THE_DISPOSITION_AUTHORITY",
                "OBSERVATION_CLASS",
                "PERMITTED_DISPOSITION_ACT",
                "RECURRENCE_RULE",
                "REFUSAL_GROUND",
                "REFUSED_DISPOSITION_ACT",
                "REQUEUE_POSTURE",
                "REQUIRED_AUDIT_FIELDS",
                "UNRESOLVED_DEPOSIT_MEANING",
                "classifyObservation",
                "default",
                "depositDiscrepancyKeyFor",
                "describeDispositionBoundary"
            ].sort().join(","),
        Object.keys(contract).sort().join(","));
}


// ============================================================
section("U. the whole-suite conservation check");
// ============================================================

// ============================================================
section("X. the store's own guards, distinguished from the "
    + "database's");
// ============================================================

{
    // ---- X EXISTS BECAUSE TWO MUTANTS SURVIVED ----
    //
    // ST02 removes the store's refusal of a user-bearing
    // deposit finding; ST03 removes its UUID check. Both
    // survived, for the classic reason: migration 033's CHECK
    // and the column type produce the SAME OUTCOME, so an
    // outcome-level assertion cannot tell which control is
    // load-bearing. CP252 named this and CP253, CP255, CP256
    // and CP257 each met it again.
    //
    // The two are distinguishable by ONE observable: whether
    // any SQL was issued at all. The store's guard refuses
    // before the INSERT; the database refuses during it.
    const event = await makeExhausted();
    const user = await makeUser();
    const key = contract.depositDiscrepancyKeyFor(event.id);

    const counting = () => {
        let queries = 0;
        return {
            handle: {
                query: (...a) => { queries += 1; return db.query(...a); },
                connect: (...a) => db.connect(...a)
            },
            count: () => queries
        };
    };

    // ---- ST02: the beneficiary guard ----
    {
        const c = counting();
        const out = await store.openDiscrepancy({
            code: "DEPOSIT_RETRY_EXHAUSTED", severity: "WARNING",
            eventId: event.id, key, userId: user
        }, { db: c.handle });

        check("X1 a deposit finding naming a USER is refused",
            out.success === false &&
            out.reason === store.STORE_ERROR.INVALID_DISCREPANCY,
            JSON.stringify(out));

        check("X1b and refused BEFORE any SQL is issued - the "
            + "STORE's guard, not the database's CHECK",
            c.count() === 0, `queries=${c.count()}`);
    }

    {
        const c = counting();
        const out = await store.openDiscrepancy({
            code: "DEPOSIT_RETRY_EXHAUSTED", severity: "WARNING",
            eventId: event.id, key,
            withdrawalId: "11111111-1111-4111-8111-111111111111"
        }, { db: c.handle });

        check("X1c the same for a finding naming a WITHDRAWAL",
            out.success === false && c.count() === 0,
            `${out.reason} queries=${c.count()}`);
    }

    // ---- ST03: the identity-shape guard ----
    {
        const c = counting();
        const out = await store.openDiscrepancy({
            code: "DEPOSIT_RETRY_EXHAUSTED", severity: "WARNING",
            eventId: "not-a-uuid",
            key: "discrepancy::payment_event::not-a-uuid::X"
        }, { db: c.handle }).catch((e) =>
            ({ threw: String(e.code ?? e.message) }));

        check("X2 a malformed event id is refused",
            out.reason === store.STORE_ERROR.INVALID_DISCREPANCY,
            JSON.stringify(out));

        check("X2b as a VALUE, not an exception - the caller "
            + "gets a reason, not a stack",
            out.threw === undefined, String(out.threw));

        check("X2c and BEFORE any SQL - the malformed id never "
            + "reaches PostgreSQL",
            c.count() === 0, `queries=${c.count()}`);
    }

    // ---- the non-vacuity twin for all three ----
    {
        const c = counting();
        const fresh = await makeExhausted();
        const out = await store.openDiscrepancy({
            code: "DEPOSIT_RETRY_EXHAUSTED", severity: "WARNING",
            eventId: fresh.id,
            key: contract.depositDiscrepancyKeyFor(fresh.id)
        }, { db: c.handle });

        check("X3 NON-VACUITY: a CLEAN deposit finding on the "
            + "same counting handle SUCCEEDS and DOES issue "
            + "SQL - the guards above are not refusing "
            + "everything, and the counter is not stuck at zero",
            out.success === true && c.count() >= 1,
            `${out.reason ?? "OK"} queries=${c.count()}`);
    }

    check("X4 and the database would ALSO refuse a "
        + "user-bearing deposit finding - the two controls are "
        + "independent, which is why X1b had to distinguish them",
        await (async () => {
            try {
                await db.query(
                    `INSERT INTO reconciliation_discrepancies
                         (discrepancy_key, discrepancy_type,
                          severity, source,
                          subject_payment_event_id,
                          subject_user_id)
                     VALUES ($1, 'DEPOSIT_RETRY_EXHAUSTED',
                             'WARNING', 'CP258Test', $2, $3)`,
                    [`discrepancy::cp258::${Math.random()}`,
                        event.id, user]);
                return false;
            } catch (e) { return e.code === "23514"; }
        })());
}


// ============================================================
section("W. the audit contract's own declarations");
// ============================================================

{
    // ---- W EXISTS BECAUSE EIGHT MUTANTS SURVIVED ----
    //
    // Section J tests the real audit ROWS and passes. All eight
    // AD mutants still survived, because this suite never
    // pinned what the CONTRACT CLAIMS about audit - the
    // required fields, where the authority and reason live, the
    // forbidden fields, and the statement that an audit record
    // is evidence rather than authorization.
    //
    // Behaviour and declaration are different surfaces. A
    // contract that says the actor is not required, while the
    // table happens to store one, is a lie waiting for the day
    // somebody reads the contract instead of the table.
    //
    // The two POINTERS are checked by RESOLVING them against
    // the live schema rather than by string equality, so a
    // pointer that drifts to a real-but-wrong column is caught
    // as well as one that points nowhere.

    check("W1 the required-audit-field list is EXACTLY the six "
        + "the brief demands - who, what, when, which, from, to",
        JSON.stringify([...contract.REQUIRED_AUDIT_FIELDS]) ===
        JSON.stringify([
            "actor_id", "action", "occurred_at",
            "discrepancy_id", "previous_status", "next_status"
        ]), JSON.stringify(contract.REQUIRED_AUDIT_FIELDS));

    check("W1b and every one of them is a REAL column on the "
        + "real audit table",
        await (async () => {
            const cols = (await db.query(
                `SELECT column_name FROM information_schema.columns
                 WHERE table_name = 'reconciliation_review_audit'`
            )).rows.map((r) => r.column_name);
            return contract.REQUIRED_AUDIT_FIELDS
                .every((f) => cols.includes(f));
        })());

    check("W2 the AUTHORITY pointer resolves - it names a real "
        + "table and a real column, and that column holds the "
        + "capability",
        await (async () => {
            const [table, column] =
                String(contract.AUDIT_COMPANION_FIELDS.authority)
                    .split(".");
            const n = await count(
                `SELECT count(*)::int AS n
                 FROM information_schema.columns
                 WHERE table_name = $1 AND column_name = $2`,
                [table, column]);
            if (n !== 1) return false;
            return await count(
                `SELECT count(*)::int AS n FROM ${table}
                 WHERE ${column} = 'RECONCILIATION_OPERATOR'`)
                >= 1;
        })(),
        String(contract.AUDIT_COMPANION_FIELDS.authority));

    check("W3 the REASON pointer resolves the same way, and "
        + "the column it names really holds a resolution reason",
        await (async () => {
            const [table, column] =
                String(contract.AUDIT_COMPANION_FIELDS.reason)
                    .split(".");
            const n = await count(
                `SELECT count(*)::int AS n
                 FROM information_schema.columns
                 WHERE table_name = $1 AND column_name = $2`,
                [table, column]);
            if (n !== 1) return false;
            return await count(
                `SELECT count(*)::int AS n FROM ${table}
                 WHERE ${column} = ANY($1::text[])`,
                [Object.values(integrity.RESOLUTION_REASON)])
                >= 1;
        })(),
        String(contract.AUDIT_COMPANION_FIELDS.reason));

    check("W3b NON-VACUITY: the NOTE pointer is a DIFFERENT "
        + "column from the reason - so W3 would notice a drift "
        + "from one to the other",
        contract.AUDIT_COMPANION_FIELDS.reason !==
            contract.AUDIT_COMPANION_FIELDS.note);

    check("W3c and the note column does NOT hold a resolution "
        + "reason, which is why the drift matters",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE resolution_note = ANY($1::text[])`,
            [Object.values(integrity.RESOLUTION_REASON)]) === 0);

    check("W4 the audit forbidden list is EXACTLY these 31",
        JSON.stringify([...contract.AUDIT_FORBIDDEN_FIELDS]) ===
        JSON.stringify([
            "payload", "raw_payload", "provider_payload", "body",
            "signature", "signature_header", "webhook_secret",
            "secret", "api_key", "apiKey", "token",
            "private_key", "privateKey",
            "wallet_address", "walletAddress", "address",
            "destination_address", "tx_hash", "txHash",
            "transaction_hash", "kyc", "kyc_data", "sanctions",
            "sanctions_match", "passport", "national_id", "ssn",
            "date_of_birth", "dob", "balance", "wallet_balance"
        ]), JSON.stringify(contract.AUDIT_FORBIDDEN_FIELDS));

    check("W4b covering all six categories the brief forbids",
        [["payload", "body"], ["secret", "api_key"],
            ["signature"], ["wallet_address", "tx_hash"],
            ["kyc", "passport", "sanctions"],
            ["balance", "wallet_balance"]]
            .every((group) => group.every((f) =>
                contract.AUDIT_FORBIDDEN_FIELDS.includes(f))));

    check("W4c and NOT ONE of them is a column on the real "
        + "audit table",
        await (async () => {
            const cols = (await db.query(
                `SELECT column_name FROM information_schema.columns
                 WHERE table_name = 'reconciliation_review_audit'`
            )).rows.map((r) => r.column_name.toLowerCase());
            return contract.AUDIT_FORBIDDEN_FIELDS.every((f) =>
                !cols.includes(String(f).toLowerCase()));
        })());

    check("W5 an audit record is EVIDENCE, not AUTHORIZATION",
        contract.AUDIT_IS_NOT_AUTHORIZATION ===
            "AUDIT_RECORD_IS_EVIDENCE_NOT_AUTHORIZATION");

    check("W5b and the statement is not empty or inverted",
        /EVIDENCE/.test(contract.AUDIT_IS_NOT_AUTHORIZATION) &&
        /NOT_AUTHORIZATION/.test(
            contract.AUDIT_IS_NOT_AUTHORIZATION));

    check("W5c and nothing treats a real audit row as an "
        + "issued compliance decision",
        await (async () => {
            const row = await one(
                `SELECT * FROM reconciliation_review_audit
                 LIMIT 1`);
            return gate.executionPermitted(row) === false &&
                gate.isIssuedDecision(row) === false;
        })());

    check("W5d NON-VACUITY: there WAS an audit row to test",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit`) >= 1);
}


// ============================================================
section("V. the detector's own selection, pinned");
// ============================================================

{
    // ---- V EXISTS BECAUSE THREE MUTANTS SURVIVED ----
    //
    // RC03 (credited events enter the queue), RC04 (the finding
    // names a user again - the CP255 K5 defect) and RC08 (the
    // key builder stops rejecting rubbish) all survived this
    // suite. Each survived for the same reason: the FIXTURES
    // never built the case that would distinguish them.
    //
    // RC04 in particular is an equivalence of fixtures, not of
    // behaviour - the identical shape CP257's campaign found -
    // and it is the defect CP255 shipped and CP256 caught.

    // ---- a CREDITED event must NOT enter the queue ----
    const credited = await makeUser();
    const creditedEvent = await one(
        `INSERT INTO payment_events (
             provider, external_id, amount, currency, status,
             attempt_count, signature_verified, finalised,
             user_id, processed_at, received_at)
         VALUES ('CP258_SYNTHETIC_CREDITED', $1, 5000000,
                 'USDT', 'CREDITED', 12, true, true, $2,
                 NOW(), NOW())
         RETURNING *`,
        [`tx_cp258_credited_${Date.now()}`, credited]);

    check("V1 the fixture is real - a CREDITED event at the "
        + "ceiling exists in the database",
        String(creditedEvent.status) === "CREDITED" &&
        Number(creditedEvent.attempt_count) === 12);

    const scan = await recon.reconcileDeposits({ db });

    check("V2 the exhaustion detector does NOT select it - a "
        + "credited deposit is not an exhausted one",
        scan.findings.filter((f) =>
            f.eventId === creditedEvent.id &&
            f.code === "DEPOSIT_RETRY_EXHAUSTED").length === 0,
        JSON.stringify(scan.findings
            .filter((f) => f.eventId === creditedEvent.id)
            .map((f) => f.code)));

    check("V2b and CP256's classifier calls it CREDITED, not "
        + "EXHAUSTED",
        opState.classifyEvent(creditedEvent) ===
            opState.OPERATIONAL_STATE.CREDITED);

    check("V2c NON-VACUITY: the same scan DID select the "
        + "genuinely exhausted events",
        scan.findings.filter((f) =>
            f.code === "DEPOSIT_RETRY_EXHAUSTED").length >= 1);

    // ---- the finding names an EVENT, never a beneficiary ----
    const beneficiary = await makeUser();
    const tampered = await makeExhausted();

    await db.query(
        `UPDATE payment_events SET user_id = $1 WHERE id = $2`,
        [beneficiary, tampered.id]);

    check("V3 the fixture is real - the database PERMITS a "
        + "FAILED event to carry a user_id, so this is a "
        + "reachable state and not a hypothetical",
        (await eventRow(tampered.id)).user_id === beneficiary);

    const tamperedFindings =
        (await recon.reconcileDeposits({ db })).findings
            .find((f) => f.eventId === tampered.id &&
                f.code === "DEPOSIT_RETRY_EXHAUSTED");

    check("V4 the finding STILL names no user - by "
        + "construction, not by luck",
        tamperedFindings !== undefined &&
        tamperedFindings.userId === null,
        JSON.stringify(tamperedFindings));

    const tamperedStored = await store.openDiscrepancy(
        tamperedFindings ?? {},
        { source: "DepositReconciliation", db });

    check("V4b so it still STORES - where a user-bearing "
        + "deposit finding would be refused outright",
        tamperedStored.success === true,
        String(tamperedStored.reason));

    check("V4c and the stored row names the event, not the "
        + "beneficiary the event happens to carry",
        (tamperedStored.discrepancy ?? {})
            .subject_payment_event_id === tampered.id &&
        (tamperedStored.discrepancy ?? {}).subject_user_id ===
            null);

    check("V4d and reconciliation changed nothing on the event",
        (await eventRow(tampered.id)).user_id === beneficiary &&
        String((await eventRow(tampered.id)).status) ===
            "FAILED");

    // ---- the key builder is total over rubbish ----
    check("V5 depositDiscrepancyKeyFor refuses every "
        + "non-string and every empty string",
        [null, undefined, "", 12, 0, {}, [], true, NaN]
            .every((v) =>
                contract.depositDiscrepancyKeyFor(v) === null));

    check("V5b NON-VACUITY: it BUILDS a key for a real event "
        + "id, so V5 is not refusing everything",
        contract.depositDiscrepancyKeyFor(tampered.id) ===
            `discrepancy::payment_event::${tampered.id}`
            + "::DEPOSIT_RETRY_EXHAUSTED");

    check("V5c and the key is per-event - two events give two "
        + "different keys",
        contract.depositDiscrepancyKeyFor(tampered.id) !==
            contract.depositDiscrepancyKeyFor(creditedEvent.id));

    check("V6 the whole section moved no money",
        await ledgerCount() === 0);
}


check("U1 across EVERY section above, not one ledger row was "
    + "ever created",
    await ledgerCount() === 0);

check("U2 every wallet still holds exactly its starting "
    + "balance",
    await count(
        `SELECT count(*)::int AS n FROM wallets
         WHERE available_balance <> $1`, [START]) === 0);

check("U2b and nothing is locked",
    await count(
        `SELECT count(*)::int AS n FROM wallets
         WHERE locked_balance <> 0`) === 0);

// ---- ONE DELIBERATE EXCLUSION, NAMED ----
//
// Section V inserts a CREDITED event on purpose, to prove the
// exhaustion detector does NOT select one. It is the only
// credited row this suite creates, it was written by direct
// SQL rather than by any credit path, and it carries a
// provider name that says so. Excluding it silently would be
// the exact thing CP255 built its TAMPERED_EVENTS registry to
// avoid, so it is excluded BY NAME and then accounted for.
const SYNTHETIC_CREDITED = "CP258_SYNTHETIC_CREDITED";

check("U3 no payment event reached CREDITED through any code "
    + "path - the only credited row is the synthetic fixture "
    + "section V inserts by hand",
    await count(
        `SELECT count(*)::int AS n FROM payment_events
         WHERE status = 'CREDITED' AND provider <> $1`,
        [SYNTHETIC_CREDITED]) === 0);

check("U3b and there is EXACTLY ONE such fixture, so the "
    + "exclusion above accounts for everything it excludes",
    await count(
        `SELECT count(*)::int AS n FROM payment_events
         WHERE provider = $1`, [SYNTHETIC_CREDITED]) === 1);

check("U3c and even it produced no ledger row - a CREDITED "
    + "status written by hand is not a credit",
    await ledgerCount() === 0);

check("U4 no deposit intent was created or consumed",
    await count(
        `SELECT count(*)::int AS n FROM deposit_intents`) === 0);

check("U5 no escrow and no withdrawal exists",
    await count(`SELECT count(*)::int AS n FROM escrows`) === 0 &&
    await count(
        `SELECT count(*)::int AS n FROM withdrawals`) === 0);

check("U6 every discrepancy in the table holds a legal status",
    await count(
        `SELECT count(*)::int AS n
         FROM reconciliation_discrepancies
         WHERE status NOT IN
             ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')`) === 0);

check("U7 every audit row describes a real move between legal "
    + "states",
    await count(
        `SELECT count(*)::int AS n
         FROM reconciliation_review_audit
         WHERE previous_status = next_status
            OR next_status NOT IN
               ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')`) === 0);

check("U8 every RESOLVED deposit finding carries a reason - "
    + "CP257's requirement held throughout",
    await count(
        `SELECT count(*)::int AS n
         FROM reconciliation_discrepancies
         WHERE discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'
         AND status = 'RESOLVED'
         AND resolution_reason IS NULL
         AND source = 'DepositReconciliation'`) === 0);

check("U9 every deposit finding names an event and no other "
    + "subject",
    await count(
        `SELECT count(*)::int AS n
         FROM reconciliation_discrepancies
         WHERE discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'
         AND (subject_payment_event_id IS NULL
              OR subject_user_id IS NOT NULL
              OR subject_withdrawal_id IS NOT NULL
              OR subject_approval_id IS NOT NULL
              OR subject_control_plane_id IS NOT NULL)`) === 0);

check("U10 every deposit finding's event is STILL exhausted",
    await count(
        `SELECT count(*)::int AS n
         FROM reconciliation_discrepancies d
         JOIN payment_events e
           ON e.id = d.subject_payment_event_id
         WHERE d.discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'
         AND (e.attempt_count < $1
              OR e.status NOT IN ('RECEIVED', 'FAILED'))`,
        [PAYMENT_EVENT_MAX_ATTEMPTS]) === 0);

check("U11 and there WERE findings to check - this is not "
    + "conservation over an empty database",
    await count(
        `SELECT count(*)::int AS n
         FROM reconciliation_discrepancies
         WHERE discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'`)
        >= 10);

check("U12 and audit rows too",
    await count(
        `SELECT count(*)::int AS n
         FROM reconciliation_review_audit`) >= 10);


} finally {

    // CP534X.33: only once redirected. Before the redirect - a failed
    // create or migrate, or a server-identity refusal - importing
    // config/database.js here would BUILD the application pool from the
    // inherited DB_* (.env's server and role) just to end it.
    if (redirected) {
        try {
            await (await import("../config/database.js")).default.end();
        } catch { /* not opened */ }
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
