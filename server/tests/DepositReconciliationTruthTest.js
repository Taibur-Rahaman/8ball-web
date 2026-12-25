// ============================================================
// CP259 — RESOLUTION & RECONCILIATION TRUTH BOUNDARY
// ============================================================
//
// CP257 gave an exhausted deposit an operational lifecycle.
// CP258 proved closure opens no route to money. CP259 asks the
// question that sits between them:
//
//   Now that an exhausted-deposit finding can be RESOLVED, does
//   anything, anywhere, read that as "financially reconciled"?
//
// ---- WHAT PHASE 1 MEASURED ----
//
// There is NO stored financial-resolution state in this
// repository. No financially_resolved, no financial_status, no
// FINANCIALLY_RECONCILED, no financial_state. Financial truth is
// DERIVED, every time, by LedgerReconciliation.reconcileWallets:
//
//   expected available = ledger head - SUM(withdrawals.amount)
//   expected locked    = SUM(escrows.amount - released_amount)
//                      + SUM(withdrawals.amount)
//
// compared against the wallet's own columns.
//
// ---- WHY THAT MAKES THE INVARIANT STRUCTURAL ----
//
// reconcileWallets reads exactly four tables - wallets,
// wallet_transactions, escrows, withdrawals - and names
// reconciliation_discrepancies, ACKNOWLEDGED and RESOLVED zero
// times. The financial reconciler CANNOT SEE the operational
// status. That is not a promise this suite checks; it is an
// architecture this suite pins, so that the day somebody wires
// the two together, this file fails.
//
// ---- HOW ABSENCES ARE PROVED HERE ----
//
//   1. DERIVED TRUTH, NOT A FLAG. The financial oracle is the
//      real reconciler's output over real rows, not a boolean
//      invented for the test.
//   2. OBSERVABLE STATE. Every refusal is checked by what did
//      not change, not only by what was returned.
//   3. NON-VACUITY TWINS. Where an assertion could pass on an
//      empty set or a control that refuses everything, a twin
//      proves the mechanism still admits the real case.
//
// ---- IT ENABLES NOTHING ----
//
// No provider, no credential, no network, no RPC, no credit, no
// refund, no payout. CP259 adds no production file and no
// migration.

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

/** The CP257/CP258 disposition surface, as CP258 discovered it. */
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

// "No row" reads FALSE rather than throwing. A crash is not a
// kill, and CP257/CP258 both lost mutants to unguarded reads.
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

const { PAYMENT_EVENT_MAX_ATTEMPTS } =
    await import("../payments/PaymentEventRecovery.js");


// ---- fixtures ----

let seq = 0;
let fixtureFailures = 0;

async function makeUser(balance = START) {
    seq += 1;
    const tag = `cp259_${seq}_${Date.now()}`;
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
 * A wallet with a REAL ledger behind it.
 *
 * Phase 4 needs reconcileWallets to have something to derive
 * from. A wallet with no ledger returns NO_LEDGER and would
 * make every financial assertion below vacuous.
 */
async function makeLedgeredUser(amount = 25000000) {
    const id = await makeUser(0);
    await db.query(
        `INSERT INTO wallet_transactions
             (user_id, type, amount, balance_before, balance_after,
              description)
         VALUES ($1, 'DEPOSIT', $2, 0, $2, 'cp259 opening')`,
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
             received_at)
         VALUES ($1, $2, $3, 'USDT', $4, $5, true, true,
                 NOW() - INTERVAL '30 minutes')
         RETURNING *`,
        [
            over.provider ?? "TESTRAIL",
            over.externalId ??
                `tx_cp259_${seq}_${Date.now()}_${Math.random()}`,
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
 * verdict over the real rows. This is what Phase 17 demands:
 * operational RESOLVED versus financially RESOLVED, compared
 * using actual reconciled state.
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
                    balance_after
             FROM wallet_transactions ORDER BY id`),
        escrows: await q(
            `SELECT id, user_id, amount, status, released_amount
             FROM escrows ORDER BY id`),
        withdrawals: await q(
            `SELECT id, user_id, amount, status FROM withdrawals
             ORDER BY id`),
        events: await q(
            `SELECT id, status, attempt_count, amount, currency,
                    user_id, external_id
             FROM payment_events ORDER BY id`),
        intents: await q(
            `SELECT id, status, amount FROM deposit_intents
             ORDER BY id`)
    };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);


// ============================================================
section("A. Phase 0 - the frozen baseline, re-measured");
// ============================================================

// 13 Dec 2026 RE-BASELINE (cluster A): 35 -> 55. Migrations
// 036-055 were added deliberately by later work (latest: 053
// challenge escrow re-lock, 054 notifications, 055 chat
// moderation). CP259 still added none; 033 is still the deposit
// disposition migration, in its same position (files[32]).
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
check("A1 eighty-three migrations, and CP259 added none",
    (() => {
        const files = fs
            .readdirSync(path.join(ROOT, "database/migrations"))
            .filter((f) => f.endsWith(".sql")).sort();
        return files.length === 83 &&
            files[32] === "033_deposit_disposition_subject.sql" &&
            !files.some((f) => f.startsWith("009")) &&
            // 13 Dec 2026 RE-BASELINE (cluster A): re-pointed
            // above the new ceiling (036-055 exist) - the guard
            // now sits at 056, the number above 055.
            // 14 Dec 2026 RE-BASELINE (platform config): 056
            // exists deliberately, guard re-points at 057.
            // 14 Dec 2026 RE-BASELINE (deposit-window skins,
            // decision #13): 057 exists deliberately, guard
            // re-points at 058.
            !files.some((f) => f.startsWith("084"));
    })());

// RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.

// RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
check("A2 the fresh scratch applied the whole chain",
    await count(
        `SELECT count(*)::int AS n FROM schema_migrations`)
        === 83);

check("A3 and it is genuinely FRESH - no rows of any "
    + "provenance: not production data, not a fixture, not a "
    + "scratch probe",
    await count(`SELECT count(*)::int AS n FROM payment_events`)
        === 0 &&
    await count(`SELECT count(*)::int AS n FROM deposit_intents`)
        === 0 &&
    await count(
        `SELECT count(*)::int AS n FROM wallet_transactions`)
        === 0 &&
    await count(
        `SELECT count(*)::int AS n
         FROM reconciliation_discrepancies`) === 0);

check("A4 the deposit rail is NOT_ENABLED",
    readiness.DEPOSIT_RAIL_STATUS === "NOT_ENABLED");

check("A5 the financial disposition is NOT_CONFIGURED",
    contract.FINANCIAL_DISPOSITION.configured === false &&
    contract.FINANCIAL_DISPOSITION.marker ===
        "FINANCIAL_DISPOSITION_NOT_CONFIGURED");

check("A6 the retry ceiling is twelve",
    PAYMENT_EVENT_MAX_ATTEMPTS === 12);

// ---- RE-BASELINED 13 Dec 2026: thirty-six payments modules,
// not thirty-two ----
//
// The four arrived after CP259, each with a reviewed owner;
// WithdrawalSchemaTest I2 pins them by name, so this count is
// the cross-check and I2 is the inventory:
//   DepositRailService.js - the deposit rail (intent ->
//     NOWPayments -> record on the intent, migration 036);
//   TronAddressValidator.js - the TRON address validator,
//     attested 2026-12-06 by TronAddressValidatorTest;
//   registerPayoutValidators.js - registers it at boot;
//   WithdrawalReviewService.js - operator withdrawal review,
//     writing migration 039's review columns.
// Reconciliation is unchanged at eighteen: CP259 added neither
// there nor here - the four above are later work, not CP259's.
check("A7 CP258's claim holds: eighteen reconciliation modules "
    + "and thirty-eight payments modules (Step410 money lane) "
    + "- CP259 added neither",
    fs.readdirSync(path.join(ROOT, "server", "reconciliation"))
        .filter((f) => f.endsWith(".js")).length === 18 &&
    fs.readdirSync(path.join(ROOT, "server", "payments"))
        .filter((f) => f.endsWith(".js")).length === 38);


// ============================================================
section("B. Phase 1 - the two vocabularies, DISCOVERED");
// ============================================================

// ---- the OPERATIONAL vocabulary ----

const statusCheck = String((await one(
    `SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint
     WHERE conname =
         'reconciliation_discrepancies_status_check'`)).d);

check("B1 the OPERATIONAL states are CP186's three, and the "
    + "database agrees",
    JSON.stringify([...contract.FINDING_LIFECYCLE]) ===
        JSON.stringify(["OPEN", "ACKNOWLEDGED", "RESOLVED"]) &&
    contract.FINDING_LIFECYCLE.every((s) =>
        statusCheck.includes(`'${s}'`)) &&
    (statusCheck.match(/'[A-Z]+'/g) || []).length === 3);

// ---- the FINANCIAL vocabulary ----

check("B2 the FINANCIAL vocabulary is LedgerReconciliation's "
    + "five discrepancy codes",
    Object.keys(ledger.RECONCILIATION_CODES).length === 5 &&
    ["AVAILABLE_MISMATCH", "LOCKED_MISMATCH",
        "LEDGER_CHAIN_BREAK", "MALFORMED_LEDGER_ROW",
        "ORPHAN_LEDGER_ROWS"]
        .every((c) => c in ledger.RECONCILIATION_CODES));

check("B2b plus two notes for the cases it cannot judge",
    Object.keys(ledger.RECONCILIATION_NOTES).length === 2 &&
    "NO_LEDGER" in ledger.RECONCILIATION_NOTES &&
    "AMBIGUOUS_ORDER" in ledger.RECONCILIATION_NOTES);

// ---- THE MEASURED FACT THAT SHAPES THIS CHECKPOINT ----

// ---- B3 IS PRECISE, AFTER A FIRST DRAFT THAT WAS NOT ----
//
// The first version of this assertion claimed "no financial
// state exists anywhere". That was too strong and it failed,
// correctly: CP256 exports FINANCIAL_STATE in
// DepositEventOperationalState. Getting it wrong is what made
// the real distinction clear.
//
// CP256's FINANCIAL_STATE is a PER-EVENT CLASSIFICATION -
// {NOT_CREDITED, CREDITED} - derived from the event row, and it
// answers "did THIS event's money move?". It is a different
// axis from FINANCIAL RESOLUTION, which would answer "is the
// depositor's account now correct?". CP257 named exactly that
// separation; this is it holding in the source.
//
// So what must be absent is a stored financial-RESOLUTION
// state, and that is what B3 asserts.

check("B3 CP256's FINANCIAL_STATE exists and is a PER-EVENT "
    + "classification, not a resolution verdict",
    Object.keys(opState.FINANCIAL_STATE).length === 2 &&
    opState.FINANCIAL_STATE.NOT_CREDITED === "NOT_CREDITED" &&
    opState.FINANCIAL_STATE.CREDITED === "CREDITED");

check("B3b and it is DERIVED from the event, never stored - no "
    + "column anywhere holds it",
    await count(
        `SELECT count(*)::int AS n
         FROM information_schema.columns
         WHERE table_schema = 'public'
         AND (column_name ILIKE '%financial%'
              OR column_name ILIKE '%financially%'
              OR column_name ILIKE '%reconciled%')`) === 0);

check("B3c NO stored financial-RESOLUTION state exists in "
    + "production source - the verdict is computed, not kept",
    (() => {
        const walk = (dir) => {
            const out = [];
            for (const e of fs.readdirSync(
                path.join(ROOT, dir), { withFileTypes: true })) {
                const next = path.posix.join(dir, e.name);
                if (e.isDirectory()) {
                    if (e.name === "tests") continue;
                    out.push(...walk(next));
                } else if (e.name.endsWith(".js")) out.push(next);
            }
            return out;
        };
        return walk("server").every((f) =>
            !/financially_resolved|financial_status|FINANCIALLY_RECONCILED/i
                .test(read(f)));
    })());

// Scoped to EXECUTABLE source: CP256's module names
// LedgerReconciliation in a COMMENT, explaining where the five
// codes it must not collide with come from. Prose is not an
// import, and the raw-source version of this assertion failed
// on exactly that.
check("B3d and the two axes are separate MODULES - neither "
    + "IMPORTS the other, whatever the comments say",
    !/LedgerReconciliation/.test(executable(read(
        "server/payments/DepositEventOperationalState.js"))) &&
    !/DepositEventOperationalState/.test(
        executable(read(LEDGER_RECON))));

check("B3e NON-VACUITY: the comment really is there, so B3d "
    + "is a distinction between prose and code, not a scan "
    + "that matches nothing",
    /LedgerReconciliation/.test(read(
        "server/payments/DepositEventOperationalState.js")));

check("B4 and CP259 did NOT invent a state - the disposition "
    + "contract's export surface is exactly CP257's twenty-six",
    Object.keys(contract).length === 26,
    String(Object.keys(contract).length));

check("B5 the two vocabularies are DISJOINT - no operational "
    + "state is a financial code, and vice versa",
    contract.FINDING_LIFECYCLE.every((s) =>
        !Object.values(ledger.RECONCILIATION_CODES)
            .includes(s)) &&
    Object.values(ledger.RECONCILIATION_CODES).every((c) =>
        !contract.FINDING_LIFECYCLE.includes(c)));


// ============================================================
section("C. Phase 2 - reconciliation semantics, traced");
// ============================================================

check("C1 the FINANCIAL reconciler reads exactly four tables",
    (() => {
        const src = withoutComments(read(LEDGER_RECON));
        const tables = [...new Set(
            (src.match(/FROM\s+([a-z_]+)/gi) || [])
                .map((m) => m.split(/\s+/)[1].toLowerCase()))]
            .sort();
        return JSON.stringify(tables) === JSON.stringify([
            "escrows", "wallet_transactions", "wallets",
            "withdrawals"]);
    })(),
    "see FROM clauses");

// ---- THE CENTRAL STRUCTURAL FACT ----

check("C2 the FINANCIAL reconciler CANNOT SEE the operational "
    + "status - it never names the discrepancy table, "
    + "ACKNOWLEDGED or RESOLVED, even in a comment",
    !/reconciliation_discrepancies|ACKNOWLEDGED|\bRESOLVED\b/
        .test(read(LEDGER_RECON)));

check("C2b nor does it import anything from the reconciliation "
    + "layer",
    !/from\s+["'][^"']*reconciliation\//
        .test(withoutComments(read(LEDGER_RECON))));

check("C2c NON-VACUITY: it DOES name the tables it reconciles, "
    + "so C2 is not passing because the file is empty",
    /wallet_transactions/.test(read(LEDGER_RECON)) &&
    /escrows/.test(read(LEDGER_RECON)) &&
    read(LEDGER_RECON).length > 5000);

check("C3 and the reverse: the DEPOSIT reconciler never reads "
    + "the wallet, ledger, escrow or withdrawal tables to "
    + "decide anything financial",
    (() => {
        const src = withoutComments(read(DEPOSIT_RECON));
        return !/UPDATE\s+wallets|UPDATE\s+wallet_transactions|UPDATE\s+escrows|UPDATE\s+withdrawals/i
            .test(src);
    })());

check("C4 the two reconcilers are separate exported functions "
    + "with separate names and separate outputs",
    typeof ledger.reconcileWallets === "function" &&
    typeof recon.reconcileDeposits === "function" &&
    ledger.reconcileWallets !== recon.reconcileDeposits);

check("C5 reconciliation's OUTCOME vocabulary is about "
    + "STORAGE, not about money",
    Object.keys(store.RECONCILIATION_OUTCOME).length === 3 &&
    ["CLEAN", "FINDINGS_PRESENT", "PERSISTENCE_FAILURE"]
        .every((o) => o in store.RECONCILIATION_OUTCOME));

check("C5b and not one of its values reads as a financial "
    + "verdict",
    Object.values(store.RECONCILIATION_OUTCOME).every((v) =>
        !/SETTLED|CREDITED|REFUNDED|PAID|RECONCILED/
            .test(String(v))));


// ============================================================
section("D. Phase 3 - the truth table, executed");
// ============================================================

{
    const { op } = await makeOperator();
    const holder = await makeLedgeredUser();
    const event = await makeExhausted();

    // Row 5 of the table first: a NON-exhausted event.
    const active = await makeExhausted({ attempts: 3 });

    const financialBaseline = await financialTruth();

    check("D0 the financial oracle is NON-VACUOUS - the "
        + "reconciler actually checked a wallet with a ledger",
        (await ledger.reconcileWallets({ db })).checked >= 1);

    const rows = [];
    const observe = async (label, findingStatus) => {
        rows.push({
            label,
            findingStatus,
            financial: await financialTruth(),
            eventStatus: String((await eventRow(event.id)).status),
            attempts: Number(
                (await eventRow(event.id)).attempt_count),
            dispositionConfigured:
                contract.FINANCIAL_DISPOSITION.configured,
            ledgerRows: await count(
                `SELECT count(*)::int AS n
                 FROM wallet_transactions`)
        });
    };

    // exhausted / no finding / undefined
    await observe("exhausted + no finding", "none");

    const { row } = await openFor(event.id);
    await observe("exhausted + OPEN", "OPEN");

    await ack(op, row);
    await observe("exhausted + ACKNOWLEDGED", "ACKNOWLEDGED");

    await resolve(op, row);
    await observe("exhausted + RESOLVED", "RESOLVED");

    check("D1 the truth table has four observed rows",
        rows.length === 4);

    check("D2 in EVERY row, the financial disposition is "
        + "UNDEFINED - the operational status never configures it",
        rows.every((r) => r.dispositionConfigured === false),
        JSON.stringify(rows.map((r) =>
            `${r.findingStatus}:${r.dispositionConfigured}`)));

    // ---- THE CENTRAL ASSERTION OF CP259 ----
    check("D3 THE CENTRAL ASSERTION: financial truth is "
        + "BYTE-IDENTICAL across none -> OPEN -> ACKNOWLEDGED "
        + "-> RESOLVED. Operational resolution is not financial "
        + "resolution.",
        rows.every((r) => r.financial === financialBaseline),
        JSON.stringify(rows.map((r) =>
            `${r.findingStatus}:${r.financial ===
                financialBaseline}`)));

    check("D3b and the finding really did reach RESOLVED - D3 "
        + "is not passing because nothing moved",
        rows[3].findingStatus === "RESOLVED" &&
        String((await findingRow(row.id)).status) === "RESOLVED");

    check("D4 the event stayed FAILED at the ceiling in every "
        + "row",
        rows.every((r) => r.eventStatus === "FAILED" &&
            r.attempts === PAYMENT_EVENT_MAX_ATTEMPTS));

    check("D5 the ledger row count never moved",
        new Set(rows.map((r) => r.ledgerRows)).size === 1);

    check("D6 the NON-exhausted event raised no exhaustion "
        + "finding at all - existing behaviour, row five",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE subject_payment_event_id = $1`,
            [active.id]) === 0);

    check("D6b and it is still below the ceiling",
        Number((await eventRow(active.id)).attempt_count) === 3);

    // ---- D6c AND D6d EXIST BECAUSE TWO MUTANTS SURVIVED ----
    //
    // RT02 neutralises the ceiling so EVERY retryable event is
    // reported exhausted; RT03 admits CREDITED events into the
    // queue. Both survived because row five of the truth table
    // was OBSERVED but the detector's SELECTION was never
    // asserted. Observing that a non-exhausted event has no
    // finding is weaker than asserting the scan does not
    // select it.
    const scanNow = await recon.reconcileDeposits({ db });

    check("D6c the DETECTOR does not select the non-exhausted "
        + "event - the ceiling is what decides, not the status "
        + "alone",
        scanNow.findings.filter((f) =>
            f.eventId === active.id &&
            f.code === "DEPOSIT_RETRY_EXHAUSTED").length === 0,
        JSON.stringify(scanNow.findings
            .filter((f) => f.eventId === active.id)
            .map((f) => f.code)));

    check("D6d NON-VACUITY: the same scan DID select the "
        + "genuinely exhausted event",
        scanNow.findings.some((f) =>
            f.eventId === event.id &&
            f.code === "DEPOSIT_RETRY_EXHAUSTED"));

    // ---- a CREDITED event is not an exhausted one ----
    const creditedHolder = await makeUser();
    const creditedEvent = await one(
        `INSERT INTO payment_events (
             provider, external_id, amount, currency, status,
             attempt_count, signature_verified, finalised,
             user_id, processed_at, received_at)
         VALUES ('CP259_SYNTHETIC_CREDITED', $1, 5000000,
                 'USDT', 'CREDITED', 12, true, true, $2,
                 NOW(), NOW())
         RETURNING *`,
        [`tx_cp259_credited_${Date.now()}`, creditedHolder]);

    check("D6e the fixture is real - a CREDITED event sitting "
        + "at the ceiling exists",
        String(creditedEvent.status) === "CREDITED" &&
        Number(creditedEvent.attempt_count) === 12);

    const afterCredited = await recon.reconcileDeposits({ db });

    check("D6f the exhaustion detector does NOT select it - a "
        + "credited deposit is not an exhausted one",
        afterCredited.findings.filter((f) =>
            f.eventId === creditedEvent.id &&
            f.code === "DEPOSIT_RETRY_EXHAUSTED").length === 0,
        JSON.stringify(afterCredited.findings
            .filter((f) => f.eventId === creditedEvent.id)
            .map((f) => f.code)));

    check("D6g and CP256's classifier calls it CREDITED, not "
        + "EXHAUSTED",
        opState.classifyEvent(creditedEvent) ===
            opState.OPERATIONAL_STATE.CREDITED);

    check("D6h and its per-event FINANCIAL_STATE is CREDITED - "
        + "which is CP256's axis, not a reconciliation verdict",
        opState.financialStateOf(creditedEvent) ===
            opState.FINANCIAL_STATE.CREDITED);

    check("D7 ROW FOUR IS OUT OF SCOPE AND STAYS THAT WAY: no "
        + "configured financial disposition exists to test, and "
        + "CP259 did not create one",
        contract.FINANCIAL_DISPOSITION.configured === false &&
        contract.FINANCIAL_DISPOSITION.decidedBy ===
            "EXTERNAL_POLICY_NOT_PRESENT_IN_THIS_REPOSITORY");

    check("D8 the holder's wallet is untouched throughout",
        Number((await one(
            `SELECT available_balance FROM wallets
             WHERE user_id = $1`, [holder])).available_balance)
            === 25000000);
}

// ============================================================
section("E. Phase 4 - how financial truth is DERIVED, and why "
    + "disposition cannot change any input to it");
// ============================================================

{
    const src = withoutComments(read(LEDGER_RECON));

    check("E1 expected available = ledger head - withdrawals",
        /expectedAvailable\s*=\s*head\s*-\s*holdingWithdrawals/
            .test(src));

    check("E2 the ledger HEAD is the balance_after of the last "
        + "row, not a SUM of amounts",
        /balance_after/.test(src) &&
        /head/.test(src));

    check("E3 locked holdings come from escrow cash/bonus parts " +
        "and withdrawals (Step414 split)",
        /SUM\(COALESCE\(cash_amount, amount - bonus_amount\)/i
            .test(src) &&
        /bonus_outstanding/i.test(src) &&
        /FROM\s+escrows/i.test(src) &&
        /FROM\s+withdrawals/i.test(src));

    // ---- the four inputs, and who may write them ----
    const INPUTS = [
        ["wallets", /UPDATE\s+wallets|INSERT\s+INTO\s+wallets/i],
        ["wallet_transactions",
            /UPDATE\s+wallet_transactions|INSERT\s+INTO\s+wallet_transactions/i],
        ["escrows",
            /UPDATE\s+escrows|INSERT\s+INTO\s+escrows/i],
        ["withdrawals",
            /UPDATE\s+withdrawals|INSERT\s+INTO\s+withdrawals/i]
    ];

    for (const [table, re] of INPUTS) {
        const writers = DISPOSITION_MODULES.filter((f) =>
            re.test(withoutComments(read(f))));
        check(`E4 NOT WRITTEN BY DISPOSITION: ${table}`,
            writers.length === 0, JSON.stringify(writers));
    }

    check("E4b NON-VACUITY: those write patterns DO match in "
        + "the services that are supposed to write them",
        /INSERT\s+INTO\s+wallet_transactions/i.test(
            withoutComments(read(
                "server/services/WalletService.js"))));

    check("E5 the reconciler itself only READS - it issues no "
        + "write against any of its four inputs",
        INPUTS.every(([, re]) => !re.test(src)));

    check("E5b NON-VACUITY: it does issue SELECTs",
        (src.match(/SELECT/gi) || []).length >= 4);
}


// ============================================================
section("F. Phase 5 - the accounting invariant, transition by "
    + "transition");
// ============================================================

{
    const { op } = await makeOperator();
    const holder = await makeLedgeredUser(40000000);
    const event = await makeExhausted();

    const snap = async (label) => ({
        label,
        financial: await financialTruth(),
        accounting: await accountingFingerprint(),
        available: Number((await one(
            `SELECT available_balance FROM wallets
             WHERE user_id = $1`, [holder])).available_balance),
        locked: Number((await one(
            `SELECT locked_balance FROM wallets
             WHERE user_id = $1`, [holder])).locked_balance),
        ledgerHead: Number((await one(
            `SELECT balance_after FROM wallet_transactions
             WHERE user_id = $1 ORDER BY id DESC LIMIT 1`,
            [holder])).balance_after ?? -1),
        escrowTotal: await count(
            `SELECT coalesce(sum(amount), 0)::int AS n
             FROM escrows`),
        withdrawalTotal: await count(
            `SELECT coalesce(sum(amount), 0)::int AS n
             FROM withdrawals`)
    });

    const before = await snap("before");

    const { row } = await openFor(event.id);
    const afterOpen = await snap("after OPEN");

    await ack(op, row);
    const afterAck = await snap("after ACKNOWLEDGED");

    await resolve(op, row);
    const afterResolve = await snap("after RESOLVED");

    const stages = [afterOpen, afterAck, afterResolve];

    for (const st of stages) {
        check(`F1 ${st.label}: wallet available UNCHANGED`,
            st.available === before.available);
        check(`F1b ${st.label}: wallet locked UNCHANGED`,
            st.locked === before.locked);
        check(`F1c ${st.label}: ledger head UNCHANGED`,
            st.ledgerHead === before.ledgerHead);
        check(`F1d ${st.label}: escrow total UNCHANGED`,
            st.escrowTotal === before.escrowTotal);
        check(`F1e ${st.label}: withdrawal holdings UNCHANGED`,
            st.withdrawalTotal === before.withdrawalTotal);
        check(`F1f ${st.label}: FINANCIAL RECONCILIATION `
            + `UNCHANGED`,
            st.financial === before.financial);
        check(`F1g ${st.label}: the whole accounting `
            + `fingerprint is byte-identical`,
            same(st.accounting, before.accounting));
    }

    check("F2 the ONLY things that changed are the operational "
        + "discrepancy status and its audit trail",
        String((await findingRow(row.id)).status) === "RESOLVED" &&
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit
             WHERE discrepancy_id = $1`, [row.id]) === 2);

    check("F2b and the metric surface, which is derived from "
        + "the same unchanged rows",
        opState.classifyEvent(await eventRow(event.id)) ===
            opState.OPERATIONAL_STATE.EXHAUSTED);

    check("F3 the ledger head is a REAL value, not -1 - the "
        + "invariant was measured against a real ledger",
        before.ledgerHead === 40000000);

    check("F3b and the reconciler had a wallet to check",
        (await ledger.reconcileWallets({ db, userId: holder }))
            .checked === 1);
}


// ============================================================
section("G. Phase 6 - the false-clearance hunt");
// ============================================================

{
    // Every EXECUTABLE use of the RESOLVED status in production,
    // traced to its caller and classified. Comments are excluded
    // because prose is not a code path - CP253, CP256, CP257 and
    // CP258 each lost time to a word-versus-operation scan.
    const walk = (dir) => {
        const out = [];
        for (const e of fs.readdirSync(
            path.join(ROOT, dir), { withFileTypes: true })) {
            const next = path.posix.join(dir, e.name);
            if (e.isDirectory()) {
                if (e.name === "tests") continue;
                out.push(...walk(next));
            } else if (e.name.endsWith(".js")) out.push(next);
        }
        return out;
    };

    // The SQL lives in template literals, which executable()
    // strips - so this scan uses withoutComments and then looks
    // for the status token specifically.
    const USE = /DISCREPANCY_STATUS\.RESOLVED|status\s*(<>|!=|===|==)\s*'RESOLVED'|'RESOLVED'\s*(===|==)/;

    const sites = walk("server")
        .filter((f) => USE.test(withoutComments(read(f))));

    check("G1 the executable RESOLVED-status sites are exactly "
        + "these six modules",
        JSON.stringify(sites.sort()) === JSON.stringify([
            "server/payments/PayoutObservability.js",
            "server/reconciliation/ApprovalDriftReconciliation.js",
            "server/reconciliation/ControlPlaneRecoveryReconciliation.js",
            "server/reconciliation/DepositIncidentStore.js",
            "server/reconciliation/ReconciliationDiscrepancyStore.js",
            "server/reconciliation/ReconciliationReviewService.js"
        ]), JSON.stringify(sites));

    // ---- the classification, one row per site ----

    check("G2 SAFE OPERATIONAL: PayoutObservability uses it as "
        + "the LIFECYCLE TRANSITION TABLE - RESOLVED goes "
        + "nowhere",
        /\[DISCREPANCY_STATUS\.RESOLVED,\s*Object\.freeze\(\[\]\)\]/
            .test(withoutComments(read(
                "server/payments/PayoutObservability.js"))));

    check("G3 SAFE OPERATIONAL: the store uses it to select "
        + "LIVE findings for the partial unique index",
        /AND status <> 'RESOLVED'/.test(
            withoutComments(read(STORE))));

    check("G4 SAFE OPERATIONAL: ApprovalDrift and ControlPlane "
        + "use it the same way - counting what is still live",
        /AND status <> 'RESOLVED'/.test(withoutComments(read(
            "server/reconciliation/ApprovalDriftReconciliation.js")))
        &&
        /AND status <> 'RESOLVED'/.test(withoutComments(read(
            "server/reconciliation/ControlPlaneRecoveryReconciliation.js"))));

    check("G5 SAFE OPERATIONAL: the review service uses it as "
        + "the TARGET of the RESOLVE action, nothing more",
        /\[REVIEW_ACTION\.RESOLVE,\s*DISCREPANCY_STATUS\.RESOLVED\]/
            .test(withoutComments(read(REVIEW))));

    // CP639: the deposit incident store (Phase B) is the sixth site.
    // What its code actually does with the status, read from the
    // module and nothing more: it bumps the observation counters of
    // a LIVE incident only (`AND status <> 'RESOLVED'`), and its
    // resolveIncident writes RESOLVED as the TARGET of an operator's
    // resolve, with an actor, a reason and an audit record. Neither
    // use decides or moves money, and the module imports no money
    // module. It is called by nothing yet - no route, scheduler or
    // alert - which this assertion does not claim either way.
    check("G5b SAFE OPERATIONAL: the deposit incident store uses it "
        + "to bump a LIVE incident's counters and as the TARGET of "
        + "an operator's resolve - nothing more, and it imports no "
        + "money module",
        (() => {
            const src = withoutComments(
                read("server/reconciliation/DepositIncidentStore.js"));
            return /AND status <> 'RESOLVED'/.test(src) &&
                /SET status = 'RESOLVED'/.test(src) &&
                /resolved_by = \$3/.test(src) &&
                /from "\.\.\/config\/database\.js"/.test(src) &&
                /from "\.\/DepositIncidentContract\.js"/.test(src) &&
                !/WalletService|EscrowService|PaymentCreditProcessor|WithdrawalService|LedgerReconciliation|payoutProvider/
                    .test(src);
        })());

    // ---- THE BLOCKER CHECK ----

    check("G6 ZERO FINANCIAL SEMANTIC USES: not one of the six "
        + "sites is a money-moving or money-deciding module",
        sites.every((f) =>
            !/WalletService|EscrowService|PaymentCreditProcessor|WithdrawalService|LedgerReconciliation|payoutProvider/
                .test(f)),
        JSON.stringify(sites));

    check("G6b and the money-moving modules never mention the "
        + "discrepancy status at all",
        ["server/services/WalletService.js",
            "server/wallet/EscrowService.js",
            "server/payments/PaymentCreditProcessor.js",
            "server/payments/WithdrawalService.js",
            LEDGER_RECON]
            .every((f) => !USE.test(withoutComments(read(f)))));

    check("G7 ZERO UNKNOWN: every site above is accounted for "
        + "by G2-G5b - six sites, six classifications",
        sites.length === 6);

    check("G8 and nothing anywhere uses RESOLVED as a proxy "
        + "for settlement, crediting or completion",
        walk("server").every((f) => {
            const src = withoutComments(read(f));
            return !/RESOLVED[\s\S]{0,60}(settled|credited|refunded|completed)\s*=\s*true/i
                .test(src);
        }));

    check("G8b NON-VACUITY: the scan reads real files - it "
        + "found the six sites above rather than zero",
        sites.length > 0 && walk("server").length > 50);
}


// ============================================================
section("H. Phase 7 - recurrence creates no hidden financial "
    + "action");
// ============================================================

{
    const { op } = await makeOperator();
    const holder = await makeLedgeredUser(15000000);
    const event = await makeExhausted();

    const { row } = await openFor(event.id);
    await ack(op, row);
    await resolve(op, row);

    const before = await accountingFingerprint();
    const financialBefore = await financialTruth();
    const ledgerBefore = await count(
        `SELECT count(*)::int AS n FROM wallet_transactions`);

    const observations = [];
    for (let i = 0; i < 3; i += 1) {
        const out = await recon.reconcileDeposits({ db });
        const mine = out.findings.filter((f) =>
            f.eventId === event.id &&
            f.code === "DEPOSIT_RETRY_EXHAUSTED");
        observations.push(mine.length);
        for (const f of mine) {
            await store.openDiscrepancy(f,
                { source: "DepositReconciliation", db });
        }
    }

    check("H1 three further scans each observed the event "
        + "exactly once",
        observations.every((n) => n === 1),
        JSON.stringify(observations));

    check("H2 NO duplicate financial action - the ledger row "
        + "count is unchanged",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions`)
            === ledgerBefore);

    check("H3 NO wallet mutation",
        Number((await one(
            `SELECT available_balance FROM wallets
             WHERE user_id = $1`, [holder])).available_balance)
            === 15000000);

    check("H4 NO retry reset",
        Number((await eventRow(event.id)).attempt_count) ===
            PAYMENT_EVENT_MAX_ATTEMPTS);

    check("H5 NO new financial disposition",
        contract.FINANCIAL_DISPOSITION.configured === false);

    check("H6 NO artificial ledger entry, and the whole "
        + "accounting fingerprint is unchanged",
        same(before, await accountingFingerprint()));

    check("H7 the ACCOUNTING DISCREPANCY DID NOT DISAPPEAR - "
        + "financial truth is byte-identical after three scans",
        await financialTruth() === financialBefore);

    // ---- the new finding is a new OBSERVATION, not an action
    const live = await count(
        `SELECT count(*)::int AS n
         FROM reconciliation_discrepancies
         WHERE subject_payment_event_id = $1
         AND status <> 'RESOLVED'`, [event.id]);

    check("H8 recurrence re-created a LIVE finding after the "
        + "resolved one - CP246's rule, working",
        live === 1, String(live));

    check("H8b and it is a NEW OPERATIONAL OBSERVATION: it "
        + "names the same event, carries no amount, no user and "
        + "no financial field at all",
        await (async () => {
            const r = await one(
                `SELECT * FROM reconciliation_discrepancies
                 WHERE subject_payment_event_id = $1
                 AND status <> 'RESOLVED' LIMIT 1`, [event.id]);
            return r.subject_payment_event_id === event.id &&
                r.subject_user_id === null &&
                r.expected_value === null &&
                Object.keys(r).every((c) =>
                    !/amount|balance|currency/i.test(c));
        })());

    check("H8c and the resolved one is still resolved",
        String((await findingRow(row.id)).status) === "RESOLVED");

    check("H9 at most ONE unresolved finding per event - the "
        + "backlog cannot be inflated by re-scanning",
        await count(
            `SELECT count(*)::int AS n FROM (
                 SELECT subject_payment_event_id
                 FROM reconciliation_discrepancies
                 WHERE discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'
                 AND status <> 'RESOLVED'
                 AND source = 'DepositReconciliation'
                 GROUP BY subject_payment_event_id
                 HAVING count(*) > 1) AS d`) === 0);
}


// ============================================================
section("I. Phase 8 - identity, and no cross-event attribution");
// ============================================================

{
    // Captured BEFORE anything in this section runs, so I9
    // below compares against a real earlier state rather than
    // against itself.
    const ledgerRowsBefore = await count(
        `SELECT count(*)::int AS n FROM wallet_transactions`);

    const { op } = await makeOperator();
    const a = await makeExhausted();
    const b = await makeExhausted();

    const ra = await openFor(a.id);
    const rb = await openFor(b.id);

    check("I1 two events produce two findings with two "
        + "different keys",
        ra.row.discrepancy_key !== rb.row.discrepancy_key);

    check("I1b each naming its OWN event",
        ra.row.subject_payment_event_id === a.id &&
        rb.row.subject_payment_event_id === b.id);

    check("I2 the key is derived from the event id alone",
        ra.row.discrepancy_key ===
            contract.depositDiscrepancyKeyFor(a.id) &&
        rb.row.discrepancy_key ===
            contract.depositDiscrepancyKeyFor(b.id));

    check("I3 the finding is tied to the event's own immutable "
        + "identifiers - provider and external_id are unique "
        + "together, so the event is nameable without adding "
        + "any new identity field",
        await count(
            `SELECT count(*)::int AS n FROM pg_indexes
             WHERE tablename = 'payment_events'
             AND indexdef ILIKE '%provider%'
             AND indexdef ILIKE '%external_id%'
             AND indexdef ILIKE '%UNIQUE%'`) >= 1);

    // ---- I3b PINS THE WHOLE COLUMN LIST ----
    //
    // The first version of this assertion compared a count to
    // ITSELF, so it could never fail. A tautology in a suite
    // whose whole job is to distinguish two kinds of truth is
    // exactly the defect this checkpoint is about. The list is
    // pinned whole - the recurring lesson that `every` over a
    // shrinking list passes vacuously applies to counts too.
    const discrepancyColumns = (await one(
        `SELECT string_agg(column_name, ',' ORDER BY column_name)
                AS cols
         FROM information_schema.columns
         WHERE table_name = 'reconciliation_discrepancies'`)
    ).cols;

    const EXPECTED_DISCREPANCY_COLUMNS = [
        "acknowledged_at", "acknowledged_by",
        "acknowledgement_note", "correlation_id", "created_at",
        "discrepancy_key", "discrepancy_type", "drift_code",
        "drift_direction", "expected_value", "id",
        "last_observed_at", "observation_count",
        "observed_value", "opened_at", "resolution_note",
        "resolution_reason", "resolved_at", "resolved_by",
        "severity", "source", "status", "subject_approval_id",
        "subject_control_plane_id", "subject_control_plane_kind",
        "subject_payment_event_id", "subject_user_id",
        "subject_withdrawal_id", "updated_at"
    ].join(",");

    check("I3b the discrepancy table's columns are EXACTLY the "
        + "pinned list - CP259 added no identity column, and no "
        + "financial-resolution column either",
        discrepancyColumns === EXPECTED_DISCREPANCY_COLUMNS,
        String(discrepancyColumns));

    check("I3c NON-VACUITY: the pin was read from the live "
        + "schema, not from a constant",
        typeof discrepancyColumns === "string" &&
        discrepancyColumns.split(",").length === 29);

    // ---- I3d KILLS ID07 ----
    //
    // ID07 rewrites DEPOSIT_SUBJECT_KIND from "PAYMENT_EVENT"
    // to "WALLET" and SURVIVED the first campaign: the suite
    // read the constant nowhere. A contract that describes its
    // own subject as a wallet is describing a FINANCIAL
    // subject, which is precisely the axis collapse CP259
    // exists to refuse - so it is pinned, and then RESOLVED
    // against the column the store actually writes.
    check("I3d the declared deposit subject kind is the "
        + "payment event",
        contract.DEPOSIT_SUBJECT_KIND === "PAYMENT_EVENT",
        String(contract.DEPOSIT_SUBJECT_KIND));

    check("I3e and the declared kind RESOLVES to a real subject "
        + "column that exists on the live table",
        await count(
            `SELECT count(*)::int AS n
             FROM information_schema.columns
             WHERE table_name = 'reconciliation_discrepancies'
             AND column_name =
                 'subject_' || lower($1) || '_id'`,
            [contract.DEPOSIT_SUBJECT_KIND]) === 1,
        `subject_${String(contract.DEPOSIT_SUBJECT_KIND)
            .toLowerCase()}_id`);

    check("I3f and that is the column the store actually "
        + "populated for these findings - declaration and "
        + "behaviour agree",
        ra.row[`subject_${String(contract.DEPOSIT_SUBJECT_KIND)
            .toLowerCase()}_id`] === a.id);

    check("I3g the deposit subject kind is NOT a wallet or a "
        + "user - a deposit finding names an EVENT, and naming "
        + "a wallet would make it a financial subject",
        contract.DEPOSIT_SUBJECT_KIND !== "WALLET" &&
        contract.DEPOSIT_SUBJECT_KIND !== "USER" &&
        contract.DEPOSIT_SUBJECT_KIND !== "WITHDRAWAL");

    // ---- resolve A; B must be untouched ----
    await ack(op, ra.row);
    await resolve(op, ra.row);

    check("I4 resolving A left B OPEN - no cross-event "
        + "attribution",
        String((await findingRow(ra.row.id)).status) ===
            "RESOLVED" &&
        String((await findingRow(rb.row.id)).status) === "OPEN");

    check("I4b and B's event is untouched",
        Number((await eventRow(b.id)).attempt_count) ===
            PAYMENT_EVENT_MAX_ATTEMPTS &&
        String((await eventRow(b.id)).status) === "FAILED");

    check("I5 A's audit names A's finding only",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit
             WHERE discrepancy_id = $1`, [rb.row.id]) === 0);

    // ---- a DIFFERENT event cannot reuse the SAME external id
    const clash = await makeExhausted({
        provider: a.provider, externalId: a.external_id
    }).catch((e) => ({ error: e.code }));

    check("I6 a different event CANNOT take the same "
        + "provider+external_id - identity is unique by index",
        clash.error === "23505", JSON.stringify(clash.error));

    check("I6b so 'different event, same external ID' has no "
        + "reachable state that could cross-attribute",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider = $1 AND external_id = $2`,
            [a.provider, a.external_id]) === 1);

    // ---- same event, a DIFFERENT key ----
    const foreignKey = await store.openDiscrepancy({
        code: "DEPOSIT_RETRY_EXHAUSTED", severity: "WARNING",
        eventId: b.id,
        key: `discrepancy::payment_event::${b.id}::OTHER`
    }, { db });

    check("I7 the same event under a DIFFERENT key is still "
        + "attributed to that same event, never another",
        foreignKey.success === false ||
        (foreignKey.discrepancy ?? {}).subject_payment_event_id
            === b.id,
        JSON.stringify(foreignKey.reason ?? "stored"));

    check("I8 no finding anywhere names an event it was not "
        + "opened for - every deposit finding's key contains "
        + "its own subject id",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'
             AND source = 'DepositReconciliation'
             AND position(subject_payment_event_id::text
                          in discrepancy_key) = 0`) === 0);

    check("I8b NON-VACUITY: there ARE such findings to check",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'
             AND source = 'DepositReconciliation'`) >= 2);

    // ---- I10 EXISTS BECAUSE ID01 SURVIVED ----
    //
    // ID01 puts `userId: row.user_id` back into the exhaustion
    // finding - the CP255 K5 defect, which CP256 found and
    // CP257 and CP258 each had to build a fixture for. It
    // survives any suite whose events all have user_id = null,
    // because reading a column that is always null looks
    // identical to reading null. The database PERMITS a FAILED
    // row to carry a beneficiary, so the distinguishing case
    // is reachable and simply had not been built here.
    const beneficiary = await makeUser();
    const tampered = await makeExhausted();

    await db.query(
        `UPDATE payment_events SET user_id = $1 WHERE id = $2`,
        [beneficiary, tampered.id]);

    check("I10 the fixture is real - the database PERMITS a "
        + "FAILED event to carry a user_id",
        (await eventRow(tampered.id)).user_id === beneficiary);

    const tamperedFinding =
        (await recon.reconcileDeposits({ db })).findings
            .find((f) => f.eventId === tampered.id &&
                f.code === "DEPOSIT_RETRY_EXHAUSTED");

    check("I10b the finding STILL names no user - by "
        + "construction, not by luck",
        tamperedFinding !== undefined &&
        tamperedFinding.userId === null,
        JSON.stringify(tamperedFinding));

    const tamperedStored = await store.openDiscrepancy(
        tamperedFinding ?? {},
        { source: "DepositReconciliation", db });

    check("I10c so it still STORES - a user-bearing deposit "
        + "finding would be refused outright",
        tamperedStored.success === true,
        String(tamperedStored.reason));

    check("I10d and the stored row names the EVENT, never the "
        + "beneficiary the event happens to carry - this is "
        + "what stops cross-event financial attribution",
        (tamperedStored.discrepancy ?? {})
            .subject_payment_event_id === tampered.id &&
        (tamperedStored.discrepancy ?? {}).subject_user_id ===
            null);

    check("I10e and reconciliation changed nothing on the "
        + "event itself",
        (await eventRow(tampered.id)).user_id === beneficiary &&
        String((await eventRow(tampered.id)).status) ===
            "FAILED");

    // ---- I11 EXISTS BECAUSE ID06 SURVIVED ----
    //
    // ID06 removes the STORE's refusal of a user-bearing
    // deposit finding. It survived because migration 033's
    // shape CHECK refuses the same row with the same reason
    // code - the defence-in-depth insensitivity CP252 named
    // and CP253, CP255, CP256, CP257 and CP258 each met again.
    //
    // The two controls differ in exactly one observable:
    // whether any SQL is issued. The guard refuses before the
    // INSERT; the CHECK refuses during it.
    {
        let queries = 0;
        const counting = {
            query: (...args) => {
                queries += 1;
                return db.query(...args);
            },
            connect: (...args) => db.connect(...args)
        };

        const refused = await store.openDiscrepancy({
            code: "DEPOSIT_RETRY_EXHAUSTED", severity: "WARNING",
            eventId: tampered.id,
            key: contract.depositDiscrepancyKeyFor(tampered.id),
            userId: beneficiary
        }, { db: counting });

        check("I11 a deposit finding naming a USER is refused",
            refused.success === false &&
            refused.reason ===
                store.STORE_ERROR.INVALID_DISCREPANCY,
            JSON.stringify(refused));

        check("I11b and refused BEFORE any SQL is issued - the "
            + "STORE's own guard, not the database's CHECK",
            queries === 0, `queries=${queries}`);

        let ok = 0;
        const counting2 = {
            query: (...args) => {
                ok += 1;
                return db.query(...args);
            },
            connect: (...args) => db.connect(...args)
        };
        const fresh = await makeExhausted();
        const clean = await store.openDiscrepancy({
            code: "DEPOSIT_RETRY_EXHAUSTED", severity: "WARNING",
            eventId: fresh.id,
            key: contract.depositDiscrepancyKeyFor(fresh.id)
        }, { db: counting2 });

        check("I11c NON-VACUITY: a CLEAN finding on the same "
            + "counting handle SUCCEEDS and DOES issue SQL - "
            + "the counter is not stuck at zero",
            clean.success === true && ok >= 1,
            `${clean.reason ?? "OK"} queries=${ok}`);

        check("I11d and the DATABASE would refuse it too - the "
            + "two controls are independent, which is why "
            + "I11b had to distinguish them",
            await (async () => {
                try {
                    await db.query(
                        `INSERT INTO reconciliation_discrepancies
                             (discrepancy_key, discrepancy_type,
                              severity, source,
                              subject_payment_event_id,
                              subject_user_id)
                         VALUES ($1, 'DEPOSIT_RETRY_EXHAUSTED',
                                 'WARNING', 'CP259Test', $2, $3)`,
                        [`discrepancy::cp259::${Math.random()}`,
                            tampered.id, beneficiary]);
                    return false;
                } catch (e) { return e.code === "23514"; }
            })());
    }

    // ---- I12 EXISTS BECAUSE CC01 SURVIVED ----
    //
    // CC01 widens the deposit-subject test from "carries an
    // event id AND the deposit key" to "carries an event id".
    // The comment above the real code says exactly why that is
    // wrong: DEPOSIT_CREDITED_WITHOUT_LEDGER names an event as
    // DETAIL, but its SUBJECT is the WALLET whose ledger row is
    // missing. Re-keying it as a payment-event subject would
    // move a finding from the FINANCIAL axis to the
    // OPERATIONAL one - the exact axis collapse CP259 exists
    // to refuse - and it survived because this suite never
    // stored a finding of that shape.
    //
    // ---- WHICH CODE THE FIXTURE USES, AND WHY ----
    //
    // Not DEPOSIT_CREDITED_WITHOUT_LEDGER itself: migration 033
    // admits exactly ONE deposit type code, so the other six
    // are not storable at all - measured below rather than
    // assumed. The shape that matters is "wallet subject,
    // event as detail", and AVAILABLE_MISMATCH is a real
    // storable wallet-subject code, so the fixture carries the
    // event id on that.
    {
        const wronged = await makeUser();
        const detailEvent = await makeExhausted();

        const detailFinding = await store.openDiscrepancy({
            code: "AVAILABLE_MISMATCH",
            severity: "CRITICAL",
            userId: wronged,
            eventId: detailEvent.id,
            expected: "1",
            actual: "2"
        }, { db });

        check("I12 a finding that names an event as DETAIL and "
            + "a wallet as SUBJECT is STORED, not refused",
            detailFinding.success === true,
            JSON.stringify(detailFinding.reason ?? "OK"));

        check("I12e and the six OTHER deposit codes are not "
            + "storable at all - migration 033 admits exactly "
            + "one, which is why this fixture could not use "
            + "DEPOSIT_CREDITED_WITHOUT_LEDGER itself",
            (await store.openDiscrepancy({
                code: "DEPOSIT_CREDITED_WITHOUT_LEDGER",
                severity: "CRITICAL",
                userId: await makeUser(),
                eventId: detailEvent.id
            }, { db })).success === false);

        check("I12b and it lands on the WALLET subject, with no "
            + "payment-event subject at all - the event was "
            + "detail, and detail is not subject",
            (detailFinding.discrepancy ?? {}).subject_user_id
                === wronged &&
            (detailFinding.discrepancy ?? {})
                .subject_payment_event_id === null,
            JSON.stringify({
                u: (detailFinding.discrepancy ?? {})
                    .subject_user_id,
                e: (detailFinding.discrepancy ?? {})
                    .subject_payment_event_id
            }));

        check("I12c and its key is the DERIVED wallet key, not "
            + "a payment-event key - it was never re-keyed",
            typeof (detailFinding.discrepancy ?? {})
                .discrepancy_key === "string" &&
            !String((detailFinding.discrepancy ?? {})
                .discrepancy_key)
                .startsWith("discrepancy::payment_event::"),
            String((detailFinding.discrepancy ?? {})
                .discrepancy_key));

        check("I12d NON-VACUITY: the SAME event id, supplied "
            + "WITH the deposit key and no user, DOES become a "
            + "payment-event subject - so I12 distinguishes the "
            + "two shapes rather than refusing both",
            await (async () => {
                const other = await makeExhausted();
                const dep = await store.openDiscrepancy({
                    code: "DEPOSIT_RETRY_EXHAUSTED",
                    severity: "WARNING",
                    eventId: other.id,
                    key: contract.depositDiscrepancyKeyFor(
                        other.id)
                }, { db });
                return dep.success === true &&
                    (dep.discrepancy ?? {})
                        .subject_payment_event_id === other.id;
            })());
    }

    // ---- I13 EXISTS BECAUSE CC02 SURVIVED ----
    //
    // CC02 removes the UUID-shape guard, so a malformed event
    // id reaches the INSERT and PostgreSQL raises 22P02. The
    // suite noticed nothing, because a refusal and a crash
    // both leave no row. The distinguishing observables are
    // that the call RETURNS rather than throws, and that the
    // reason is the store's own code.
    {
        const malformed = "not-a-uuid-cp259";
        const malformedKey =
            contract.depositDiscrepancyKeyFor(malformed);

        let threw = null;
        let refusedShape = null;
        try {
            refusedShape = await store.openDiscrepancy({
                code: "DEPOSIT_RETRY_EXHAUSTED",
                severity: "WARNING",
                eventId: malformed,
                key: malformedKey
            }, { db });
        } catch (e) {
            threw = e;
        }

        check("I13 a malformed event id is REFUSED, not raised "
            + "- openDiscrepancy returns instead of throwing",
            threw === null,
            threw === null ? "" : `${threw.code} ${threw.message}`
                .slice(0, 80));

        check("I13b and the refusal is the STORE's own reason, "
            + "not a database error code",
            (refusedShape ?? {}).success === false &&
            (refusedShape ?? {}).reason ===
                store.STORE_ERROR.INVALID_DISCREPANCY,
            JSON.stringify(refusedShape));

        check("I13c and nothing was written under that key",
            await count(
                `SELECT count(*)::int AS n
                 FROM reconciliation_discrepancies
                 WHERE discrepancy_key = $1`,
                [malformedKey]) === 0);

        check("I13d NON-VACUITY: the key builder ACCEPTED the "
            + "malformed id - so the UUID guard, not the key "
            + "builder, is what refused it",
            typeof malformedKey === "string" &&
            malformedKey.includes(malformed));
    }

    // ---- I9 COMPARES AGAINST AN EARLIER STATE ----
    //
    // The first version compared one query to an identical
    // query in the same breath, which is a tautology, not an
    // observation. The ledger row count is captured at the top
    // of this section; nothing this section does - opening
    // findings, acknowledging, resolving, tampering with a
    // beneficiary - may add a single ledger row.
    check("I9 and none of this moved money - the ledger has "
        + "exactly as many rows as before the section began",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions`)
        === ledgerRowsBefore,
        `before=${ledgerRowsBefore}`);

    check("I9b in particular the tampered beneficiary - the "
        + "one user this section attached to an exhausted "
        + "event - received nothing at all",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1`, [beneficiary]) === 0);
}


// ============================================================
section("J. Phase 9 - resolution reason semantics");
// ============================================================

{
    const reasons = Object.values(integrity.RESOLUTION_REASON);

    check("J1 six reasons, and only six",
        reasons.length === 6 &&
        Object.keys(integrity.RESOLUTION_REASON).length === 6);

    // The classification the brief asks for, one row per reason.
    const CLASSIFIED = {
        FALSE_POSITIVE: "operational closure",
        REMEDIATED_EXTERNALLY: "external action required",
        SUPERSEDED: "operational closure",
        DUPLICATE: "operational closure",
        NO_LONGER_APPLICABLE: "operational closure",
        ACKNOWLEDGED_PENDING_EXTERNAL_ACTION:
            "external action required"
    };

    check("J2 every reason is classified, and none is "
        + "classified as a FINANCIAL DECISION",
        reasons.every((r) =>
            typeof CLASSIFIED[r] === "string" &&
            CLASSIFIED[r] !== "financial decision"),
        JSON.stringify(reasons.filter((r) => !CLASSIFIED[r])));

    check("J2b the classification covers exactly the six that "
        + "exist - no reason was invented or omitted",
        JSON.stringify(Object.keys(CLASSIFIED).sort()) ===
            JSON.stringify([...reasons].sort()));

    check("J3 not one reason NAMES a financial act",
        reasons.every((r) =>
            !/CREDIT|REFUND|SETTLE|PAYOUT|PAID|APPROVED|AUTHORIZED|WAIVED|SIGNED_OFF/
                .test(String(r))));

    // ---- and proved BEHAVIOURALLY, not by reading names ----
    const outcomes = [];
    for (const reason of reasons) {
        const { op } = await makeOperator();
        const holder = await makeLedgeredUser(9000000);
        const event = await makeExhausted();
        const { row } = await openFor(event.id);
        await ack(op, row);

        const financialBefore = await financialTruth();
        const acctBefore = await accountingFingerprint();

        const out = await resolve(op, row,
            { resolutionReason: reason });

        outcomes.push({
            reason,
            ok: out.success === true,
            financialMoved:
                await financialTruth() !== financialBefore,
            acctMoved: !same(acctBefore,
                await accountingFingerprint()),
            balance: Number((await one(
                `SELECT available_balance FROM wallets
                 WHERE user_id = $1`,
                [holder])).available_balance),
            attempts: Number(
                (await eventRow(event.id)).attempt_count)
        });
    }

    check("J4 EVERY reason closes the finding",
        outcomes.every((o) => o.ok), JSON.stringify(
            outcomes.filter((o) => !o.ok).map((o) => o.reason)));

    check("J5 and NOT ONE of them changed financial truth",
        outcomes.every((o) => o.financialMoved === false),
        JSON.stringify(outcomes.filter((o) => o.financialMoved)
            .map((o) => o.reason)));

    check("J5b nor the accounting fingerprint",
        outcomes.every((o) => o.acctMoved === false));

    check("J5c nor any wallet balance",
        outcomes.every((o) => o.balance === 9000000));

    check("J5d nor the attempt count",
        outcomes.every((o) =>
            o.attempts === PAYMENT_EVENT_MAX_ATTEMPTS));

    check("J6 the two 'external action required' reasons are "
        + "the ones that say somebody else must act - and they "
        + "still moved no money",
        outcomes.filter((o) =>
            CLASSIFIED[o.reason] === "external action required")
            .every((o) => o.ok && !o.financialMoved));

    check("J7 REMEDIATED_EXTERNALLY is the reason most easily "
        + "misread as a financial decision, and it is not one: "
        + "it records that somebody acted OUTSIDE this system, "
        + "not that this system settled anything",
        reasons.includes("REMEDIATED_EXTERNALLY") &&
        outcomes.find((o) => o.reason === "REMEDIATED_EXTERNALLY")
            .financialMoved === false);

    // ---- J9-J10 EXIST BECAUSE LC05 AND LC07 SURVIVED ----
    //
    // Both mutants make a finding-type predicate return false,
    // so a whole SUBJECT stops owing a reason when it closes.
    // This suite exercised the reasons but never the predicates
    // that decide WHO owes one - and a subject that can close
    // silently is exactly how a disposition workflow drifts
    // into looking like a settlement workflow.

    check("J9 a DEPOSIT finding is recognised as one, and owes "
        + "a reason when closed",
        integrity.isDispositionFinding(
            "DEPOSIT_RETRY_EXHAUSTED") === true &&
        integrity.screenResolutionReason({
            action: "RESOLVE",
            discrepancyType: "DEPOSIT_RETRY_EXHAUSTED",
            reason: null
        }).ok === false);

    check("J9b the predicate reads the PREFIX, so a second "
        + "deposit code is covered without an edit",
        integrity.isDispositionFinding("DEPOSIT_ANYTHING") &&
        !integrity.isDispositionFinding("AVAILABLE_MISMATCH"));

    check("J9c and it is total over rubbish",
        [null, undefined, 12, {}, "__proto__", "constructor"]
            .every((v) =>
                integrity.isDispositionFinding(v) === false));

    check("J10 an APPROVAL finding is still recognised too - "
        + "CP236's rule did not leak away",
        integrity.isApprovalFinding("APPROVAL_EVIDENCE_DRIFT")
            === true &&
        integrity.screenResolutionReason({
            action: "RESOLVE",
            discrepancyType: "APPROVAL_EVIDENCE_DRIFT",
            reason: null
        }).ok === false);

    check("J10b while a LEDGER finding still closes without a "
        + "reason - the requirement is per-subject, and CP259 "
        + "changed none of it",
        integrity.isApprovalFinding("AVAILABLE_MISMATCH")
            === false &&
        integrity.isDispositionFinding("AVAILABLE_MISMATCH")
            === false &&
        integrity.screenResolutionReason({
            action: "RESOLVE",
            discrepancyType: "AVAILABLE_MISMATCH",
            reason: null
        }).ok === true);

    check("J8 CP259 renamed no public semantics - the six are "
        + "exactly CP236's",
        JSON.stringify([...reasons].sort()) === JSON.stringify([
            "ACKNOWLEDGED_PENDING_EXTERNAL_ACTION",
            "DUPLICATE", "FALSE_POSITIVE",
            "NO_LONGER_APPLICABLE", "REMEDIATED_EXTERNALLY",
            "SUPERSEDED"]));
}


// ============================================================
section("K. Phase 10 - atomicity, with failure injection");
// ============================================================

{
    // Four injection points, each proving the SAME two things:
    // the transition and its audit are atomic, and financial
    // state does not move inside that transaction.
    //
    // No new transaction semantics are invented: the injection
    // is done through the persist seam and the audit key's own
    // uniqueness, both of which already exist.

    // ---- 1. BEFORE the transition ----
    {
        const { op } = await makeOperator();
        const holder = await makeLedgeredUser(7000000);
        const event = await makeExhausted();
        const { row } = await openFor(event.id);
        const financialBefore = await financialTruth();

        const out = await ack(op, row, {
            persist: {
                applyReviewTransition: async () => {
                    throw new Error("injected: before transition");
                },
                db
            }
        }).catch(() => ({ success: false, threw: true }));

        check("K1 injection BEFORE the transition: no success",
            out.success !== true);

        check("K1b the finding is still OPEN",
            String((await findingRow(row.id)).status) === "OPEN");

        check("K1c no audit row claims a move",
            await count(
                `SELECT count(*)::int AS n
                 FROM reconciliation_review_audit
                 WHERE discrepancy_id = $1`, [row.id]) === 0);

        check("K1d and financial truth is unchanged",
            await financialTruth() === financialBefore);
    }

    // ---- 2. AFTER the transition, BEFORE the audit ----
    {
        const { op } = await makeOperator();
        const holder = await makeLedgeredUser(6000000);
        const event = await makeExhausted();
        const { row } = await openFor(event.id);
        const financialBefore = await financialTruth();
        const key = svc.auditIdFor(row.id, "ACKNOWLEDGE");

        check("K2a the fixture has a real finding",
            typeof row.id === "string");

        if (typeof row.id === "string") {
            // Occupying the derived audit key makes the audit
            // INSERT fail INSIDE the transition's transaction.
            await db.query(
                `INSERT INTO reconciliation_review_audit
                     (audit_key, discrepancy_id, actor_id,
                      action, previous_status, next_status,
                      occurred_at)
                 VALUES ($1, $2, $3, 'ACKNOWLEDGE', 'OPEN',
                         'ACKNOWLEDGED', NOW())`,
                [key, row.id, op]);
        }

        const statusBefore =
            String((await findingRow(row.id)).status);

        const out = await ack(op, row)
            .catch((e) => ({ success: false, threw: e.code }));

        const statusAfter =
            String((await findingRow(row.id)).status);

        check("K2 injection AFTER transition BEFORE audit: the "
            + "status did not move without its audit row",
            out.success === true || statusAfter === statusBefore,
            `${statusBefore} -> ${statusAfter}`);

        check("K2b exactly ONE audit row carries that key",
            await count(
                `SELECT count(*)::int AS n
                 FROM reconciliation_review_audit
                 WHERE audit_key = $1`, [key]) === 1);

        check("K2c and financial truth is unchanged",
            await financialTruth() === financialBefore);
    }

    // ---- 3. AFTER the audit, BEFORE commit ----
    {
        const { op } = await makeOperator();
        const holder = await makeLedgeredUser(5000000);
        const event = await makeExhausted();
        const { row } = await openFor(event.id);
        const financialBefore = await financialTruth();
        const acctBefore = await accountingFingerprint();

        // A persist seam that runs the REAL transition and then
        // throws - the closest reachable analogue of dying
        // after the audit and before the caller sees a commit.
        const out = await ack(op, row, {
            persist: {
                applyReviewTransition: async (args) => {
                    await store.applyReviewTransition(args);
                    throw new Error("injected: after audit");
                },
                db
            }
        }).catch(() => ({ success: false, threw: true }));

        check("K3 injection AFTER audit BEFORE the caller "
            + "returns: the caller gets no success",
            out.success !== true);

        check("K3b the durable state is SELF-CONSISTENT - the "
            + "status and its audit agree, whichever way the "
            + "commit landed",
            await (async () => {
                const st =
                    String((await findingRow(row.id)).status);
                const audits = await count(
                    `SELECT count(*)::int AS n
                     FROM reconciliation_review_audit
                     WHERE discrepancy_id = $1`, [row.id]);
                return (st === "ACKNOWLEDGED" && audits === 1)
                    || (st === "OPEN" && audits === 0);
            })());

        check("K3c and NO financial state changed inside that "
            + "transaction",
            await financialTruth() === financialBefore &&
            same(acctBefore, await accountingFingerprint()));
    }

    // ---- 4. AFTER commit ----
    {
        const { op } = await makeOperator();
        const holder = await makeLedgeredUser(4000000);
        const event = await makeExhausted();
        const { row } = await openFor(event.id);
        const financialBefore = await financialTruth();

        const out = await ack(op, row);

        check("K4 a clean commit succeeds",
            out.success === true, String(out.reason));

        check("K4b the transition and audit BOTH landed",
            String((await findingRow(row.id)).status) ===
                "ACKNOWLEDGED" &&
            await count(
                `SELECT count(*)::int AS n
                 FROM reconciliation_review_audit
                 WHERE discrepancy_id = $1`, [row.id]) === 1);

        check("K4c and AFTER COMMIT financial truth is STILL "
            + "unchanged - the commit carried no money",
            await financialTruth() === financialBefore);

        check("K4d the wallet is exactly what it was",
            Number((await one(
                `SELECT available_balance FROM wallets
                 WHERE user_id = $1`, [holder])).available_balance)
                === 4000000);
    }

    check("K5 the store opens its BEGIN and writes the audit "
        + "on the same client inside it - the atomicity is "
        + "structural, not promised",
        (() => {
            const src = read(STORE);
            const begin = src.indexOf('client.query("BEGIN")');
            const audit = src.indexOf("recordReviewAudit({");
            return begin > -1 && audit > begin;
        })());

    check("K5b and no financial table is written anywhere "
        + "inside that transaction",
        !/UPDATE\s+wallets|INSERT\s+INTO\s+wallet_transactions|UPDATE\s+escrows|UPDATE\s+withdrawals/i
            .test(withoutComments(read(STORE))));
}


// ============================================================
section("L. Phase 11 - six races");
// ============================================================

// ---- THE RACE ORACLE IS SCOPED, DELIBERATELY ----
//
// A GLOBAL financialTruth() drifts during this section for a
// reason that has nothing to do with disposition: every
// makeOperator() creates fresh wallets, so the reconciler's
// `checked` count rises and unledgered wallets add NO_LEDGER
// notes. The first draft of this section failed on exactly
// that - its own fixtures, not a defect.
//
// Scoping to one ledgered user measures the thing the races are
// actually about: can a race change THIS wallet's reconciled
// truth. Section Q keeps the whole-database conservation check.
const raceLedger = await makeLedgeredUser(30000000);
const raceFinancialBaseline = await financialTruth(raceLedger);

// RACE A: two workers resolve the same finding
{
    const a = await makeOperator();
    const b = await makeOperator();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);
    await ack(a.op, row);
    const rec = { ...recordOf(row), status: "ACKNOWLEDGED" };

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

    check("L-A1 exactly ONE resolution won",
        out.filter((r) => r.success).length === 1,
        JSON.stringify(out.map((r) =>
            r.success ? "OK" : r.reason)));

    check("L-A2 exactly ONE resolution reason is stored",
        typeof (await findingRow(row.id)).resolution_reason ===
            "string");

    check("L-A3 no duplicate financial effect - financial "
        + "truth is unchanged",
        await financialTruth(raceLedger) === raceFinancialBaseline);

    check("L-A4 no retry reset",
        Number((await eventRow(event.id)).attempt_count) ===
            PAYMENT_EVENT_MAX_ATTEMPTS);
}

// RACE B: resolve vs the FINANCIAL reconciliation scan
{
    const { op } = await makeOperator();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);
    await ack(op, row);

    const [resolved, scan] = await Promise.all([
        resolve(op, row),
        ledger.reconcileWallets({ db })
    ]);

    check("L-B1 neither side crashed",
        typeof resolved.success === "boolean" &&
        typeof scan.checked === "number");

    check("L-B2 the financial scan's verdict is the SAME one "
        + "it gives outside the race - resolving cannot "
        + "influence it",
        await financialTruth(raceLedger) === raceFinancialBaseline);

    check("L-B3 no ledger mutation",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1`, [raceLedger]) === 1);

    check("L-B4 and the finding is in a legal state",
        contract.FINDING_LIFECYCLE.includes(
            String((await findingRow(row.id)).status)));
}

// RACE C: resolve vs the recurrence scan
{
    const { op } = await makeOperator();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);
    await ack(op, row);

    const [resolved, scan] = await Promise.all([
        resolve(op, row),
        recon.reconcileDeposits({ db })
    ]);

    check("L-C1 neither side crashed",
        typeof resolved.success === "boolean" &&
        Array.isArray(scan.findings));

    check("L-C2 at most one UNRESOLVED finding for the event",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE subject_payment_event_id = $1
             AND status <> 'RESOLVED'`, [event.id]) <= 1);

    check("L-C3 no false financial reconciliation",
        await financialTruth(raceLedger) === raceFinancialBaseline);

    check("L-C4 no retry reset",
        Number((await eventRow(event.id)).attempt_count) ===
            PAYMENT_EVENT_MAX_ATTEMPTS);
}

// RACE D: resolve vs the alert / metric scan
{
    const { op } = await makeOperator();
    const event = await makeExhausted();
    const { row } = await openFor(event.id);
    await ack(op, row);

    const [resolved, summary] = await Promise.all([
        resolve(op, row),
        (async () => opState.summariseOperationalStates(
            (await db.query(
                `SELECT * FROM payment_events`)).rows))()
    ]);

    check("L-D1 neither side crashed",
        typeof resolved.success === "boolean" &&
        summary !== null);

    check("L-D2 the summariser takes ROWS, so it could not "
        + "have written anything",
        await financialTruth(raceLedger) === raceFinancialBaseline);

    check("L-D3 the event is still EXHAUSTED to the classifier",
        opState.classifyEvent(await eventRow(event.id)) ===
            opState.OPERATIONAL_STATE.EXHAUSTED);
}

// RACE E: two findings for the same exhausted event
{
    const event = await makeExhausted();
    const { findings } = await recon.reconcileDeposits({ db });
    const f = findings.find((x) => x.eventId === event.id &&
        x.code === "DEPOSIT_RETRY_EXHAUSTED");

    const stored = await Promise.all([
        store.openDiscrepancy(f,
            { source: "DepositReconciliation", db }),
        store.openDiscrepancy(f,
            { source: "DepositReconciliation", db })
    ]);

    check("L-E1 both succeeded and exactly ONE created a row",
        stored.every((r) => r.success === true) &&
        stored.filter((r) => r.created === true).length === 1,
        JSON.stringify(stored.map((r) =>
            `${r.success}:${r.created}`)));

    check("L-E2 exactly ONE live row exists for the event",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE subject_payment_event_id = $1
             AND status <> 'RESOLVED'`, [event.id]) === 1);

    check("L-E3 no conflicting financial attribution - neither "
        + "row names a user",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE subject_payment_event_id = $1
             AND subject_user_id IS NOT NULL`, [event.id]) === 0);

    check("L-E4 and financial truth is unchanged",
        await financialTruth(raceLedger) === raceFinancialBaseline);
}

// RACE F: an old RESOLVED finding vs a new observation
{
    const { op } = await makeOperator();
    const event = await makeExhausted();
    const first = await openFor(event.id);
    await ack(op, first.row);
    await resolve(op, first.row);

    const { findings } = await recon.reconcileDeposits({ db });
    const f = findings.find((x) => x.eventId === event.id &&
        x.code === "DEPOSIT_RETRY_EXHAUSTED");

    const [fresh, reResolveOld] = await Promise.all([
        store.openDiscrepancy(f,
            { source: "DepositReconciliation", db }),
        svc.resolveDiscrepancy(op, {
            discrepancy: { ...recordOf(first.row),
                status: "RESOLVED" },
            expectedStatus: "RESOLVED",
            occurredAt: now(),
            resolutionReason: "DUPLICATE",
            persist: persistence() }, { db })
    ]);

    check("L-F1 the new observation opened a NEW finding",
        fresh.success === true && fresh.created === true);

    check("L-F2 and re-resolving the OLD one was refused - "
        + "RESOLVED is terminal",
        reResolveOld.success === false);

    check("L-F3 the old one is still RESOLVED, the new one is "
        + "OPEN - no impossible lifecycle",
        String((await findingRow(first.row.id)).status) ===
            "RESOLVED" &&
        String((await findingRow(
            (fresh.discrepancy ?? {}).id)).status) === "OPEN");

    check("L-F4 both name the SAME event and neither names a "
        + "user - no cross-event attribution",
        (fresh.discrepancy ?? {}).subject_payment_event_id ===
            event.id &&
        (fresh.discrepancy ?? {}).subject_user_id === null &&
        (await findingRow(first.row.id))
            .subject_payment_event_id === event.id);

    check("L-F5 and no financial effect at all",
        await financialTruth(raceLedger) === raceFinancialBaseline);
}

check("L-Z after six races the ledger is exactly one row and "
    + "the wallet is exactly its opening balance",
    await count(
        `SELECT count(*)::int AS n FROM wallet_transactions
         WHERE user_id = $1`, [raceLedger]) === 1 &&
    Number((await one(
        `SELECT available_balance FROM wallets
         WHERE user_id = $1`, [raceLedger])).available_balance)
        === 30000000);


// ============================================================
section("M. Phase 12 - cross-system reachability");
// ============================================================

{
    /** Transitive import closure over executable source. */
    function importClosure(entries) {
        const seen = new Set();
        const walk = (rel) => {
            if (seen.has(rel)) return;
            seen.add(rel);
            let src;
            try { src = withoutComments(read(rel)); }
            catch { return; }
            const re =
                /(?:from|import)\s*\(?\s*["']([^"']+)["']/g;
            let m;
            while ((m = re.exec(src))) {
                if (!m[1].startsWith(".")) continue;
                let q = path.posix.normalize(path.posix.join(
                    path.posix.dirname(rel), m[1]));
                if (!q.endsWith(".js")) q += ".js";
                walk(q);
            }
        };
        entries.forEach(walk);
        return [...seen].sort();
    }

    const CLOSURE = importClosure(DISPOSITION_MODULES);

    // CP534X.24: fifteen, deliberately. CP258's thirteen plus the two
    // configuration modules commit b2537b5 brought in through
    // config/database.js (loadEnvFile.js and environment.js). Nothing
    // was removed; M2 below still proves every forbidden system
    // unreachable, and M1b pins the exact two additions.
    check("M1 the disposition closure is fifteen modules - CP258's "
        + "thirteen plus b2537b5's two configuration loaders",
        CLOSURE.length === 15, JSON.stringify(CLOSURE));

    check("M1b and the two beyond CP258 are exactly the loaders "
        + "config/database.js now imports",
        CLOSURE.includes("server/config/loadEnvFile.js") &&
            CLOSURE.includes("server/config/environment.js") &&
            CLOSURE.includes("server/config/database.js"),
        JSON.stringify(CLOSURE));

    const FORBIDDEN_SYSTEMS = [
        "server/services/WalletService.js",
        "server/wallet/EscrowService.js",
        "server/wallet/LedgerReconciliation.js",
        "server/payments/WithdrawalService.js",
        "server/payments/PaymentCreditProcessor.js",
        "server/payments/PaymentEventIngestion.js",
        "server/services/MatchSettlementService.js",
        "server/services/MatchVoidService.js",
        "server/compliance/ExecutionComplianceGate.js",
        "server/payments/ProductionApprovalContract.js",
        "server/payments/payoutProvider.js",
        "server/payments/PayoutRecoveryWorker.js"
    ];

    for (const sys of FORBIDDEN_SYSTEMS) {
        check(`M2 NOT REACHABLE: ${sys.split("/").pop()}`,
            !CLOSURE.includes(sys));
    }

    check("M2b NON-VACUITY: most of those files EXIST, so M2 "
        + "is not passing on names that are not there",
        FORBIDDEN_SYSTEMS
            .filter((f) => fs.existsSync(path.join(ROOT, f)))
            .length >= 9);

    check("M3 no financial authority arrives by CALLBACK or "
        + "DEPENDENCY INJECTION either - the review service's "
        + "only injected seams are authorize and persist",
        (() => {
            const src = executable(read(REVIEW));
            return /authority\.authorize/.test(src) &&
                /persist\.applyReviewTransition/.test(src) &&
                !/persist\.(credit|debit|refund|payout|settle)/
                    .test(src);
        })());

    check("M3b and the persist seam is only ever called for "
        + "applyReviewTransition",
        (() => {
            const src = executable(read(REVIEW));
            const calls = [...new Set(
                (src.match(/persist\.\w+/g) || []))].sort();
            return JSON.stringify(calls) === JSON.stringify([
                "persist.applyReviewTransition", "persist.db"]);
        })(),
        JSON.stringify([...new Set(
            (executable(read(REVIEW)).match(/persist\.\w+/g)
                || []))]));

    check("M4 no GENERIC service is reachable that could carry "
        + "money - the closure holds no module named *Service "
        + "except the operator authority one",
        CLOSURE.filter((f) => /Service\.js$/.test(f))
            .every((f) =>
                f === "server/auth/OperatorAuthorityService.js" ||
                f === "server/reconciliation/ReconciliationReviewService.js"),
        JSON.stringify(CLOSURE.filter((f) =>
            /Service\.js$/.test(f))));

    check("M5 and the RECONCILERS do not import each other - "
        + "the deposit sweep and the ledger sweep are separate "
        + "systems",
        !importClosure([DEPOSIT_RECON]).includes(LEDGER_RECON) &&
        !importClosure([LEDGER_RECON]).includes(DEPOSIT_RECON));
}


// ============================================================
section("N. Phase 13 - database truth on a fresh chain");
// ============================================================

{
    check("N1 thirty-three migrations applied in deterministic "
        + "order, matching the on-disk sort",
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

    check("N2 the CP257 column, foreign key and index all "
        + "exist on this FRESH database",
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

    // ---- THE UNIQUENESS RULE, STATED PRECISELY ----
    const liveIndex = String((await one(
        `SELECT indexdef AS d FROM pg_indexes
         WHERE indexname =
             'idx_reconciliation_discrepancies_live'`)).d);

    // MEASURED, after getting the pattern wrong: PostgreSQL
    // renders the predicate with its casts -
    // ((status)::text <> 'RESOLVED'::text) - so a regex written
    // against the migration's source text does not match the
    // catalogue's rendering.
    check("N3 THE DATABASE GUARANTEES UNIQUENESS PER KEY, NOT "
        + "PER EVENT - the live index is UNIQUE on "
        + "discrepancy_key, partial on unresolved rows",
        /UNIQUE/i.test(liveIndex) &&
        /\(discrepancy_key\)/.test(liveIndex) &&
        /status\)?(::text)?\s*<>\s*'RESOLVED'/.test(liveIndex),
        liveIndex);

    check("N3a and it is NOT unique on the event column - the "
        + "per-event property is not what the database "
        + "enforces",
        !/subject_payment_event_id/.test(liveIndex));

    check("N3b the per-EVENT property is a consequence of the "
        + "store deriving the key from the event, not a "
        + "database guarantee - stated so nobody over-claims it",
        contract.depositDiscrepancyKeyFor(
            "0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e") ===
            "discrepancy::payment_event::"
            + "0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e"
            + "::DEPOSIT_RETRY_EXHAUSTED");

    check("N3c and it is demonstrable: the SAME event under a "
        + "DIFFERENT key is not deduplicated by the database",
        await (async () => {
            const e = await makeExhausted();
            const a = await store.openDiscrepancy({
                code: "DEPOSIT_RETRY_EXHAUSTED",
                severity: "WARNING", eventId: e.id,
                key: contract.depositDiscrepancyKeyFor(e.id)
            }, { db });
            const b = await store.openDiscrepancy({
                code: "DEPOSIT_RETRY_EXHAUSTED",
                severity: "WARNING", eventId: e.id,
                key: `discrepancy::payment_event::${e.id}::OTHER`
            }, { db });
            return a.success === true && b.success === true &&
                a.created === true && b.created === true;
        })());

    check("N4 the audit table is APPEND-ONLY - UPDATE is "
        + "refused by a trigger",
        await (async () => {
            try {
                await db.query(
                    `UPDATE reconciliation_review_audit
                     SET action = 'RESOLVE'
                     WHERE action = 'ACKNOWLEDGE'`);
                return false;
            } catch (e) {
                return /append-only|refused/i.test(e.message);
            }
        })());

    check("N4b and DELETE is refused too",
        await (async () => {
            try {
                await db.query(
                    `DELETE FROM reconciliation_review_audit`);
                return false;
            } catch (e) {
                return /append-only|refused/i.test(e.message);
            }
        })());

    check("N5 the status CHECK, the type CHECK and the shape "
        + "CHECK are all present",
        await count(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conname IN (
               'reconciliation_discrepancies_status_check',
               'reconciliation_discrepancies_type_check',
               'reconciliation_discrepancies_approval_shape')`)
            === 3);

    check("N6 the payment-event foreign key really bites - a "
        + "ghost event is refused 23503",
        await (async () => {
            try {
                await db.query(
                    `INSERT INTO reconciliation_discrepancies
                         (discrepancy_key, discrepancy_type,
                          severity, source,
                          subject_payment_event_id)
                     VALUES ($1, 'DEPOSIT_RETRY_EXHAUSTED',
                             'WARNING', 'CP259Test', $2)`,
                    [`discrepancy::cp259::${Math.random()}`,
                        "11111111-1111-4111-8111-111111111111"]);
                return false;
            } catch (e) { return e.code === "23503"; }
        })());

    // 13 Dec 2026 RE-BASELINE (cluster A): 35 -> 55. Migrations
    // 036-055 were added deliberately by later work (latest:
    // 053, 054, 055). CP259 still added no migration.
    // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
    check("N7 CP259 added NO migration",
        fs.readdirSync(path.join(ROOT, "database/migrations"))
            .filter((f) => f.endsWith(".sql")).length === 83);
}


// ============================================================
section("O. Phase 14 - observability keeps the categories "
    + "apart");
// ============================================================

{
    check("O1 the OPERATIONAL backlog signal is CP256's, and "
        + "there is exactly one",
        alerts.DEPOSIT_ALERT_SIGNALS.length === 1 &&
        alerts.DEPOSIT_ALERT_SIGNALS[0] ===
            "DEPOSIT_RETRY_EXHAUSTED_BACKLOG");

    check("O2 the FINANCIAL discrepancy codes are "
        + "LedgerReconciliation's five, and NOT ONE of them is "
        + "an alert signal",
        Object.values(ledger.RECONCILIATION_CODES).every((c) =>
            !alerts.ALERTABLE_SIGNALS.includes(c)));

    check("O2b and no alert signal is a financial code",
        alerts.ALERTABLE_SIGNALS.every((sig) =>
            !Object.values(ledger.RECONCILIATION_CODES)
                .includes(sig)));

    check("O3 the alertable union is still the three declared "
        + "halves - CP259 added no signal",
        alerts.ALERTABLE_SIGNALS.length === 7);

    check("O4 the exhaustion finding's SEVERITY says 'somebody "
        + "must look', not 'money is wrong'",
        recon.DEPOSIT_SEVERITY[
            recon.DEPOSIT_DISCREPANCY.DEPOSIT_RETRY_EXHAUSTED]
            === "WARNING");

    check("O4b while a missing-ledger deposit finding IS "
        + "CRITICAL - the categories are distinguished by "
        + "severity as well as by name",
        recon.DEPOSIT_SEVERITY[
            recon.DEPOSIT_DISCREPANCY
                .DEPOSIT_CREDITED_WITHOUT_LEDGER] === "CRITICAL");

    // ---- resolving the OPERATIONAL finding clears no
    // ---- FINANCIAL signal
    {
        const { op } = await makeOperator();
        const holder = await makeLedgeredUser(11000000);

        // Create a REAL financial discrepancy: make the wallet
        // disagree with its own ledger head.
        await db.query(
            `UPDATE wallets SET available_balance = $2
             WHERE user_id = $1`, [holder, 11000001]);

        const broken = await ledger.reconcileWallets(
            { db, userId: holder });

        check("O5 a REAL financial discrepancy is detectable",
            (broken.discrepancies ?? []).length >= 1,
            JSON.stringify(broken.discrepancies));

        check("O5b and it is an AVAILABLE_MISMATCH",
            (broken.discrepancies ?? []).some((d) =>
                d.code === ledger.RECONCILIATION_CODES
                    .AVAILABLE_MISMATCH));

        const event = await makeExhausted();
        const { row } = await openFor(event.id);
        await ack(op, row);
        await resolve(op, row);

        const after = await ledger.reconcileWallets(
            { db, userId: holder });

        check("O6 THE CENTRAL OBSERVABILITY ASSERTION: "
            + "resolving the OPERATIONAL finding did NOT clear "
            + "the FINANCIAL discrepancy - it is still there, "
            + "unchanged",
            JSON.stringify((after.discrepancies ?? []).map((d) =>
                `${d.code}:${d.expected}:${d.actual}`).sort())
            === JSON.stringify((broken.discrepancies ?? [])
                .map((d) => `${d.code}:${d.expected}:${d.actual}`)
                .sort()),
            JSON.stringify(after.discrepancies));

        check("O6b and the wallet still disagrees with its "
            + "ledger by exactly the amount it did before",
            Number((await one(
                `SELECT available_balance FROM wallets
                 WHERE user_id = $1`, [holder])).available_balance)
                === 11000001);

        // Put it back so the whole-suite conservation check in
        // section Q measures a clean world.
        await db.query(
            `UPDATE wallets SET available_balance = $2
             WHERE user_id = $1`, [holder, 11000000]);

        check("O6c NON-VACUITY: repairing the wallet DOES clear "
            + "the financial discrepancy - so O6 is a real "
            + "persistence, not a detector that never clears",
            ((await ledger.reconcileWallets(
                { db, userId: holder })).discrepancies ?? [])
                .length === 0);
    }

    check("O7 the operational metric and the financial verdict "
        + "are computed by DIFFERENT functions over DIFFERENT "
        + "tables",
        typeof opState.summariseOperationalStates ===
            "function" &&
        typeof ledger.reconcileWallets === "function");
}


// ============================================================
section("P. Phase 15 - production fail-closed");
// ============================================================

check("P1 deposit rail NOT_ENABLED",
    readiness.DEPOSIT_RAIL_STATUS === "NOT_ENABLED");

check("P2 depositRail and depositNetwork NOT_CONFIGURED",
    rails.describeMoneyRailStatus().depositRail ===
        "NOT_CONFIGURED" &&
    rails.describeMoneyRailStatus().depositNetwork ===
        "NOT_CONFIGURED");

check("P3 supported networks and validators are zero",
    rails.describeMoneyRailStatus().supportedDepositNetworks
        === 0 &&
    rails.describeMoneyRailStatus().supportedPayoutNetworks
        === 0 &&
    rails.describeMoneyRailStatus().addressValidators === 0);

check("P4 providers assessed / eligible = 0 / 0",
    (await import(
        "../payments/CommercialProviderEvidenceContract.js"))
        .describeCommercialProviderPosture().providersEligible
        === 0);

check("P5 commerciallyMoneyRailReady = false",
    readiness.MEASURED_BASELINE.commerciallyMoneyRailReady
        === false);

check("P6 isAnyMoneyMovementEnabled() = false",
    rails.isAnyMoneyMovementEnabled() === false);

check("P7 financial disposition = "
    + "FINANCIAL_DISPOSITION_NOT_CONFIGURED",
    contract.FINANCIAL_DISPOSITION.marker ===
        "FINANCIAL_DISPOSITION_NOT_CONFIGURED" &&
    contract.FINANCIAL_DISPOSITION.configured === false);

    // 13 Dec 2026 RE-BASELINE (coordinator, cluster C):
    // 35 -> 55. Migrations 036-055 were added deliberately by
    // later work (latest: 053, 054, 055); no new persisted
    // financial state came with them. CP259 still added no
    // migration.
    // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
    check("P8 CP259 CANNOT create a production financial "
        + "disposition - it added no module, no migration and no "
        + "export",
        fs.readdirSync(path.join(ROOT, "server", "reconciliation"))
            .filter((f) => f.endsWith(".js")).length === 18 &&
        Object.keys(contract).length === 26 &&
        fs.readdirSync(path.join(ROOT, "database/migrations"))
            .filter((f) => f.endsWith(".sql")).length === 83);

check("P9 CP259 cannot CREDIT, REFUND or PAYOUT - all three "
    + "are refused acts with named grounds",
    ["CREDIT", "REFUND", "PAYOUT"].every((a) =>
        contract.REFUSED_DISPOSITION_ACT.includes(a) &&
        /^NO_|_NOT_|_IS_DECIDED_/.test(
            contract.REFUSAL_GROUND[a])));

check("P10 CP259 cannot submit a blockchain transaction - no "
    + "SDK is a dependency",
    (() => {
        const pkg = JSON.parse(read("package.json"));
        return Object.keys({
            ...(pkg.dependencies ?? {}),
            ...(pkg.devDependencies ?? {})
        }).every((d) =>
            !/web3|ethers|tronweb|solana|bitcoin/i.test(d));
    })());

check("P11 CP259 cannot activate a network - deposit allowlist is "
    + "empty, payout allowlist is USDT_TRON",
    (await import("../config/deposits.js"))
        .SUPPORTED_DEPOSIT_NETWORKS.length === 0 &&
    (await import("../payments/PayoutProviderContract.js"))
        .SUPPORTED_PAYOUT_NETWORKS.length === 0);

check("P12 CP259 cannot bypass compliance - no disposition "
    + "module names the gate",
    DISPOSITION_MODULES.every((f) =>
        !/evaluateExecution|executionPermitted/
            .test(executable(read(f)))));


// ============================================================
section("Q. the twelve questions, answered by assertion");
// ============================================================

{
    const { op } = await makeOperator();
    const holder = await makeLedgeredUser(50000000);
    const event = await makeExhausted();
    const { row } = await openFor(event.id);

    const financialBefore = await financialTruth();
    const acctBefore = await accountingFingerprint();

    await ack(op, row);
    await resolve(op, row);

    const financialAfter = await financialTruth();
    const acctAfter = await accountingFingerprint();

    check("Q1 Does RESOLVED mean financially resolved?  NO - "
        + "the reconciler's verdict is byte-identical, and it "
        + "cannot even read the status",
        financialAfter === financialBefore &&
        String((await findingRow(row.id)).status) === "RESOLVED");

    check("Q2 Can operational resolution alter WALLET "
        + "BALANCES?  NO",
        acctBefore.wallets === acctAfter.wallets);

    check("Q3 Can it alter the LEDGER?  NO",
        acctBefore.ledger === acctAfter.ledger);

    check("Q4 Can it alter ESCROW?  NO",
        acctBefore.escrows === acctAfter.escrows);

    check("Q5 Can it alter WITHDRAWAL HOLDINGS?  NO",
        acctBefore.withdrawals === acctAfter.withdrawals);

    check("Q6 Can it RESET an exhausted deposit?  NO",
        Number((await eventRow(event.id)).attempt_count) ===
            PAYMENT_EVENT_MAX_ATTEMPTS &&
        contract.REQUEUE_POSTURE.available === false);

    // ---- ONE DELIBERATE EXCLUSION, NAMED ----
    //
    // Section D inserts a CREDITED event on purpose, by direct
    // SQL, to prove the exhaustion detector does not select
    // one. It is the only credited row this suite creates and
    // it carries a provider name that says so. Excluding it
    // silently would be the thing CP255's TAMPERED_EVENTS
    // registry exists to prevent, so it is excluded BY NAME
    // and then accounted for.
    const SYNTHETIC = "CP259_SYNTHETIC_CREDITED";

    check("Q7 Can it make an exhausted event CREDITED?  NO - "
        + "no event reached CREDITED through any code path",
        String((await eventRow(event.id)).status) === "FAILED" &&
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE status = 'CREDITED' AND provider <> $1`,
            [SYNTHETIC]) === 0);

    check("Q7b and there is EXACTLY ONE such fixture, so the "
        + "exclusion accounts for everything it excludes",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider = $1`, [SYNTHETIC]) === 1);

    check("Q7c and even it produced no ledger row - a CREDITED "
        + "status written by hand is not a credit",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE description <> 'cp259 opening'`) === 0);

    check("Q8 Can it create a FINANCIAL DISPOSITION?  NO",
        contract.FINANCIAL_DISPOSITION.configured === false);

    check("Q9 Can RECURRENCE create a hidden financial action?"
        + "  NO - proved in section H over three further scans",
        await (async () => {
            const before = await financialTruth();
            await recon.reconcileDeposits({ db });
            await recon.reconcileDeposits({ db });
            return await financialTruth() === before;
        })());

    check("Q10 Can TWO findings for one event create "
        + "conflicting financial attribution?  NO - neither "
        + "names a beneficiary, and the shape CHECK forbids it",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'
             AND subject_user_id IS NOT NULL`) === 0);

    check("Q11 Can operational resolution CLEAR a financial "
        + "reconciliation discrepancy?  NO - proved in O6 "
        + "against a real, deliberately broken wallet",
        financialAfter === financialBefore);

    check("Q12 Is FINANCIAL DISPOSITION still undefined?  "
        + "YES - FINANCIAL_DISPOSITION_NOT_CONFIGURED",
        contract.FINANCIAL_DISPOSITION.configured === false &&
        contract.FINANCIAL_DISPOSITION.marker ===
            "FINANCIAL_DISPOSITION_NOT_CONFIGURED" &&
        contract.FINANCIAL_DISPOSITION.decidedBy ===
            "EXTERNAL_POLICY_NOT_PRESENT_IN_THIS_REPOSITORY");

    // ---- whole-suite conservation ----
    check("Q-Z1 the holder's wallet is exactly its opening "
        + "balance after everything above",
        Number((await one(
            `SELECT available_balance FROM wallets
             WHERE user_id = $1`, [holder])).available_balance)
            === 50000000);

    check("Q-Z2 every ledger row in the database is one this "
        + "suite wrote as an OPENING balance - not one was "
        + "created by any disposition",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE description <> 'cp259 opening'`) === 0);

    check("Q-Z3 no escrow and no withdrawal exists at all",
        await count(`SELECT count(*)::int AS n FROM escrows`)
            === 0 &&
        await count(
            `SELECT count(*)::int AS n FROM withdrawals`) === 0);

    check("Q-Z4 every discrepancy holds a legal status",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE status NOT IN
                 ('OPEN','ACKNOWLEDGED','RESOLVED')`) === 0);

    check("Q-Z5 every audit row is a real move",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit
             WHERE previous_status = next_status`) === 0);

    check("Q-Z6 and there WAS material to check - this is not "
        + "conservation over an empty database",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies`) >= 15 &&
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions`)
            >= 5);

    check("Q-Z7 the fixtures all held - every assertion above "
        + "ran against real data",
        fixtureFailures === 0, String(fixtureFailures));
}


// ============================================================
section("R. Phase 17 - the decisive proof, on persisted state");
// ============================================================

{
    // ---- WHAT PHASE 17 DEMANDS ----
    //
    // One test that proves operational RESOLVED is not
    // financially RESOLVED, using ACTUAL PERSISTED AND
    // RECONCILED STATE rather than a boolean invented for the
    // test. This is that test.
    //
    // The construction: one wallet whose books are GENUINELY
    // WRONG - available_balance disagrees with its own ledger
    // head - and one exhausted deposit whose finding is driven
    // all the way to RESOLVED. If operational closure meant
    // financial closure, the wallet's discrepancy would clear.
    // It does not.

    const { op } = await makeOperator();
    const holder = await makeLedgeredUser(20000000);

    // A real, persisted accounting error: the wallet claims
    // more than its ledger supports.
    await db.query(
        `UPDATE wallets SET available_balance = $2
         WHERE user_id = $1`, [holder, 20000777]);

    const brokenBefore = await ledger.reconcileWallets(
        { db, userId: holder });

    // Guarded reads throughout this section. CP259's campaign
    // found AC02 and AC03 - the two mutants that make the
    // ledger reconciler report NOTHING - crashing here on
    // `discrepancies[0]` rather than failing. Those are the
    // most important accounting mutants in the set, and a
    // crash is not a kill.
    const firstOf = (out) => (out.discrepancies ?? [])[0] ?? {};

    check("R1 the wallet is GENUINELY out of balance - the "
        + "real reconciler says so, over real rows",
        (brokenBefore.discrepancies ?? []).length === 1 &&
        firstOf(brokenBefore).code ===
            ledger.RECONCILIATION_CODES.AVAILABLE_MISMATCH,
        JSON.stringify(brokenBefore.discrepancies));

    check("R1b and it names the exact delta, from persisted "
        + "state",
        String(firstOf(brokenBefore).expected) === "20000000" &&
        String(firstOf(brokenBefore).actual) === "20000777");

    check("R1c and the wallet is NOT counted as balanced",
        brokenBefore.balanced === 0 &&
        brokenBefore.checked === 1);

    // Now drive an exhausted deposit all the way to RESOLVED.
    const event = await makeExhausted();
    const { row } = await openFor(event.id);

    check("R2 the operational finding is OPEN",
        String((await findingRow(row.id)).status) === "OPEN");

    await ack(op, row);

    check("R2b then ACKNOWLEDGED",
        String((await findingRow(row.id)).status) ===
            "ACKNOWLEDGED");

    const resolved = await resolve(op, row);

    check("R2c then RESOLVED - persisted, with a reason, in "
        + "the real table",
        resolved.success === true &&
        String((await findingRow(row.id)).status) ===
            "RESOLVED" &&
        String((await findingRow(row.id)).resolution_reason) ===
            "ACKNOWLEDGED_PENDING_EXTERNAL_ACTION");

    check("R2d and the transition is durably audited - two "
        + "rows, both naming the operator",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit
             WHERE discrepancy_id = $1 AND actor_id = $2`,
            [row.id, op]) === 2);

    const brokenAfter = await ledger.reconcileWallets(
        { db, userId: holder });

    // ---- THE DECISIVE ASSERTION ----

    check("R3 OPERATIONAL RESOLVED != FINANCIALLY RESOLVED: "
        + "the finding is RESOLVED in the database, and the "
        + "wallet is STILL out of balance by the same amount, "
        + "reported by the same reconciler",
        String((await findingRow(row.id)).status) ===
            "RESOLVED" &&
        (brokenAfter.discrepancies ?? []).length === 1 &&
        firstOf(brokenAfter).code ===
            ledger.RECONCILIATION_CODES.AVAILABLE_MISMATCH &&
        String(firstOf(brokenAfter).expected) === "20000000" &&
        String(firstOf(brokenAfter).actual) === "20000777",
        JSON.stringify(brokenAfter.discrepancies));

    check("R3b and the wallet is STILL not balanced",
        brokenAfter.balanced === 0);

    check("R3c the two verdicts are byte-identical - closure "
        + "moved the operational status and NOTHING else",
        JSON.stringify(brokenBefore.discrepancies) ===
            JSON.stringify(brokenAfter.discrepancies));

    check("R3d and the persisted wallet row is untouched",
        Number((await one(
            `SELECT available_balance FROM wallets
             WHERE user_id = $1`, [holder])).available_balance)
            === 20000777);

    check("R3e and the persisted ledger head is untouched",
        Number((await one(
            `SELECT balance_after FROM wallet_transactions
             WHERE user_id = $1 ORDER BY id DESC LIMIT 1`,
            [holder])).balance_after) === 20000000);

    // ---- THE NON-VACUITY TWIN ----
    //
    // The assertion above would pass just as happily against a
    // reconciler that never clears anything. Repairing the
    // wallet proves the detector really does respond to
    // financial facts - it simply does not respond to
    // operational ones.
    await db.query(
        `UPDATE wallets SET available_balance = $2
         WHERE user_id = $1`, [holder, 20000000]);

    const repaired = await ledger.reconcileWallets(
        { db, userId: holder });

    check("R4 NON-VACUITY: repairing the WALLET clears the "
        + "financial discrepancy - so R3 is a real distinction "
        + "and not a detector stuck reporting forever",
        (repaired.discrepancies ?? []).length === 0 &&
        repaired.balanced === 1,
        JSON.stringify(repaired.discrepancies));

    check("R4b and the operational finding is STILL RESOLVED - "
        + "repairing the books did not reopen it either. The "
        + "two axes move independently, in both directions.",
        String((await findingRow(row.id)).status) ===
            "RESOLVED");

    check("R5 the exhausted event is untouched by all of it",
        String((await eventRow(event.id)).status) === "FAILED" &&
        Number((await eventRow(event.id)).attempt_count) ===
            PAYMENT_EVENT_MAX_ATTEMPTS);

    check("R5b and no ledger row was created at any point",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1`, [holder]) === 1);
}


// ============================================================
section("S. the forbidden-operation matrix, one row each");
// ============================================================

{
    // Section M proves the whole set at once by closure. This
    // enumerates them so a single operation becoming reachable
    // names itself in the output rather than hiding inside an
    // .every(). The scan is over the disposition modules'
    // EXECUTABLE source.
    const MATRIX = [
        ["wallet credit", /\bcredit\s*\(/],
        ["wallet debit", /\bdebit\s*\(/],
        ["WalletService", /WalletService/],
        ["EscrowService", /EscrowService/],
        ["LedgerReconciliation", /LedgerReconciliation/],
        ["reconcileWallets", /reconcileWallets/],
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
        ["escrow write",
            /UPDATE\s+escrows|INSERT\s+INTO\s+escrows/i],
        ["withdrawal write",
            /UPDATE\s+withdrawals|INSERT\s+INTO\s+withdrawals/i],
        ["match settlement", /MatchSettlementService/],
        ["match void", /MatchVoidService/],
        ["HTTP", /\bfetch\s*\(/],
        ["blockchain", /web3|ethers|TronWeb/],
        ["network activation", /activateNetwork|enableRail/],
        ["compliance decision", /evaluateExecution/],
        ["compliance permit", /executionPermitted/],
        ["production approval", /ProductionApprovalContract/]
    ];

    for (const [name, re] of MATRIX) {
        const hits = DISPOSITION_MODULES.filter((f) =>
            re.test(executable(read(f))));
        check(`S-UNREACHABLE ${name}`, hits.length === 0,
            JSON.stringify(hits));
    }

    check("S-Z1 NON-VACUITY: the matrix is not empty and the "
        + "files it scans are not empty either",
        MATRIX.length === 31 &&
        DISPOSITION_MODULES.length === 8 &&
        DISPOSITION_MODULES.every((f) =>
            executable(read(f)).length > 500),
        `matrix=${MATRIX.length} files=${DISPOSITION_MODULES.length}`);

    check("S-Z2 NON-VACUITY: every pattern MATCHES somewhere "
        + "in the tree, so this is not a wall of dead regexes",
        (() => {
            const witnesses = {
                "static async credit(":
                    "server/services/WalletService.js",
                EscrowService: "server/wallet/EscrowService.js",
                reconcileWallets:
                    "server/wallet/LedgerReconciliation.js",
                creditPaymentEvent:
                    "server/payments/PaymentCreditProcessor.js",
                "attempt_count =":
                    "server/payments/PaymentEventRecovery.js",
                executionPermitted:
                    "server/payments/PaymentCreditProcessor.js",
                reapPaymentEvents:
                    "server/payments/PaymentEventRecovery.js"
            };
            return Object.entries(witnesses).every(
                ([needle, file]) =>
                    withoutComments(read(file)).includes(needle));
        })());
}


// ============================================================
section("T. the disposition contract, unchanged by CP259");
// ============================================================

{
    check("T1 the three axes are still three and still distinct",
        Object.keys(contract.DISPOSITION_AXIS).length === 3 &&
        new Set(Object.values(contract.DISPOSITION_AXIS)).size
            === 3);

    check("T1b OPERATIONAL, FINANCIAL and COMPLIANCE - the "
        + "separation CP257 named and CP259 measures",
        contract.DISPOSITION_AXIS.OPERATIONAL === "OPERATIONAL" &&
        contract.DISPOSITION_AXIS.FINANCIAL === "FINANCIAL" &&
        contract.DISPOSITION_AXIS.COMPLIANCE === "COMPLIANCE");

    check("T2 the five substitutions are still five, none a "
        + "tautology",
        contract.NOT_EQUIVALENT.length === 5 &&
        contract.NOT_EQUIVALENT.every((pr) =>
            pr.left !== pr.right));

    check("T2b and DISCREPANCY_RESOLVED != FINANCIALLY_SETTLED "
        + "is one of them - the pair this whole checkpoint is "
        + "about",
        contract.NOT_EQUIVALENT.some((pr) =>
            pr.left === "DISCREPANCY_RESOLVED" &&
            pr.right === "FINANCIALLY_SETTLED"));

    check("T3 NO lifecycle meaning makes a financial claim",
        Object.values(contract.DISPOSITION_MEANING).every((v) =>
            !/SETTLED|CREDIT|REFUND|PAID|APPROVED|RECONCILED/
                .test(String(v))));

    // ---- T3b IS AN EXACT PIN BECAUSE RT07 SURVIVED ----
    //
    // The mutant rewrote ACKNOWLEDGED to "RETRY_PERMITTED" -
    // not a FINANCIAL claim, so the financial-word scan above
    // let it through, and nothing pinned the other two
    // meanings. A state that starts meaning "retry is
    // permitted" is exactly the confusion CP255's ceiling
    // exists to prevent.
    check("T3b all THREE meanings are exactly what CP257 wrote",
        contract.DISPOSITION_MEANING.OPEN ===
            "DETECTED_NOBODY_HAS_LOOKED" &&
        contract.DISPOSITION_MEANING.ACKNOWLEDGED ===
            "AUTOMATIC_PROCESSING_STOPPED_"
            + "AWAITING_AUTHORIZED_DETERMINATION" &&
        contract.DISPOSITION_MEANING.RESOLVED ===
            "OPERATIONAL_REPORT_CLOSED",
        JSON.stringify(contract.DISPOSITION_MEANING));

    check("T3c and no meaning claims RETRY is permitted - the "
        + "ceiling decides that, not a lifecycle state",
        Object.values(contract.DISPOSITION_MEANING).every((v) =>
            !/RETRY|REQUEUE|RETRYABLE/.test(String(v))));

    // ---- T16 EXISTS BECAUSE ID05 SURVIVED ----
    check("T16 the key builder is TOTAL over rubbish",
        [null, undefined, "", 0, 12, {}, [], true, NaN]
            .every((v) =>
                contract.depositDiscrepancyKeyFor(v) === null));

    check("T16b NON-VACUITY: it BUILDS a key for a real id",
        contract.depositDiscrepancyKeyFor(
            "0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e") ===
            "discrepancy::payment_event::"
            + "0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e"
            + "::DEPOSIT_RETRY_EXHAUSTED");

    check("T4 the does-not-mean list is still these six",
        JSON.stringify([...contract.DISPOSITION_DOES_NOT_MEAN])
        === JSON.stringify([
            "REFUND_APPROVED", "CREDIT_APPROVED",
            "COMPLIANCE_APPROVED", "PAYOUT_APPROVED",
            "SETTLEMENT_APPROVED", "PAYMENT_AUTHENTICATED"]));

    check("T5 four permitted acts, five refused, still",
        Object.keys(contract.PERMITTED_DISPOSITION_ACT).length
            === 4 &&
        contract.REFUSED_DISPOSITION_ACT.length === 5);

    check("T5b every refusal ground states an absence or "
        + "relocates the decision",
        contract.REFUSED_DISPOSITION_ACT.every((a) =>
            /^NO_|_NOT_|_IS_DECIDED_/.test(
                contract.REFUSAL_GROUND[a])));

    check("T6 thirteen forbidden acts in the integrity "
        + "contract - CP236's eight plus CP257's five",
        integrity.NOT_OPERATOR_ACTS.length === 13);

    check("T7 requeue is still unavailable",
        contract.REQUEUE_POSTURE.available === false &&
        contract.REQUEUE_POSTURE.forbiddenShortcut ===
            "ATTEMPT_COUNT_RESET");

    check("T8 the five unanswered financial questions are "
        + "still exactly these",
        JSON.stringify(
            [...contract.FINANCIAL_DISPOSITION.unanswered]) ===
        JSON.stringify([
            "IS_THE_DEPOSITOR_OWED_A_CREDIT",
            "IS_THE_DEPOSITOR_OWED_A_REFUND",
            "WHO_BEARS_THE_NETWORK_FEE",
            "WHAT_EVIDENCE_CLEARS_A_COMPLIANCE_REFUSAL",
            "WHEN_DOES_AN_UNRESOLVED_DEPOSIT_EXPIRE"]));

    check("T9 the boundary summary reports no money and no "
        + "activation",
        (() => {
            const d = contract.describeDispositionBoundary();
            return d.movesMoney === false &&
                d.createsProductionApproval === false &&
                d.activatesAnything === false &&
                d.financialDispositionConfigured === false &&
                d.requeueAvailable === false &&
                d.newStatesInvented === 0 &&
                d.operationalStatesUsed === 3;
        })());

    check("T10 the contract is still PURE - it imports nothing",
        !/^\s*import\s/m.test(executable(read(CONTRACT))));

    check("T11 the declared authority still equals the real "
        + "one, in all three places",
        contract.DISPOSITION_AUTHORITY ===
            authority.AUTHORITY.RECONCILIATION_OPERATOR &&
        contract.DISPOSITION_AUTHORITY ===
            reconAuth.REVIEW_AUTHORITY &&
        contract.describeDispositionBoundary().authority ===
            contract.DISPOSITION_AUTHORITY);

    // ---- T11b EXISTS BECAUSE CC06 SURVIVED ----
    //
    // CC06 adds WITHDRAWAL_REVIEW_OPERATOR - the capability
    // that reviews MONEY LEAVING - to the grantable list. The
    // disposition authority would still equal the
    // reconciliation one, so T11 could not notice; what changes
    // is that a second, financial capability becomes reachable
    // through the same grant path an operational checkpoint
    // uses. The list is therefore pinned WHOLE, the recurring
    // lesson that a list which only ever grows is a list no
    // assertion is watching.
    check("T11b GRANTABLE is EXACTLY one capability - the "
        + "reconciliation operator, and nothing financial",
        Array.isArray(authority.GRANTABLE) &&
        authority.GRANTABLE.length === 1 &&
        authority.GRANTABLE[0] ===
            authority.AUTHORITY.RECONCILIATION_OPERATOR,
        JSON.stringify(authority.GRANTABLE));

    check("T11c and the money-review capability is REFUSED by "
        + "the real grant path, by its own reason code",
        await (async () => {
            const target = await makeUser();
            const granter = await makeUser();
            const attempt = await authority.grantAuthority({
                userId: target,
                authority:
                    authority.AUTHORITY
                        .WITHDRAWAL_REVIEW_OPERATOR,
                grantedBy: granter,
                db
            });
            return attempt.success === false &&
                attempt.reason === authority.AUTHORITY_ERROR
                    .AUTHORITY_NOT_GRANTABLE;
        })());

    check("T11d and no row carrying that capability exists",
        await count(
            `SELECT count(*)::int AS n FROM user_authorities
             WHERE authority = $1`,
            [authority.AUTHORITY.WITHDRAWAL_REVIEW_OPERATOR])
        === 0);

    // ---- T11e EXISTS BECAUSE PG04 SURVIVED ----
    //
    // PG04 sets NOT_THE_DISPOSITION_AUTHORITY equal to the
    // disposition authority itself. Every assertion of the form
    // "the disposition authority is not the money authority"
    // then compares a value to itself and passes - the contract
    // keeps claiming a separation while naming one thing twice.
    // So the two are asserted DIFFERENT, and the negative one
    // is resolved against the real authority vocabulary rather
    // than accepted as a string.
    check("T11e the not-this-authority pointer is a DIFFERENT "
        + "authority from the disposition one",
        contract.NOT_THE_DISPOSITION_AUTHORITY !==
            contract.DISPOSITION_AUTHORITY,
        String(contract.NOT_THE_DISPOSITION_AUTHORITY));

    check("T11f and it names the REAL money-review capability "
        + "from CP188's vocabulary, not an invented string",
        contract.NOT_THE_DISPOSITION_AUTHORITY ===
            authority.AUTHORITY.WITHDRAWAL_REVIEW_OPERATOR);

    check("T11g and that capability is the one migration 015 "
        + "really admits - the pointer resolves to a value the "
        + "database would accept",
        await (async () => {
            const row = await one(
                `SELECT pg_get_constraintdef(oid) AS def
                 FROM pg_constraint
                 WHERE conrelid = 'user_authorities'::regclass
                 AND contype = 'c'
                 AND pg_get_constraintdef(oid)
                     ILIKE '%authority%'
                 LIMIT 1`);
            return typeof row.def === "string" &&
                row.def.includes(
                    contract.NOT_THE_DISPOSITION_AUTHORITY) &&
                row.def.includes(contract.DISPOSITION_AUTHORITY);
        })());

    check("T12 the recurrence rule still says a resolved "
        + "finding suppresses NOTHING",
        contract.RECURRENCE_RULE ===
            "A_RESOLVED_FINDING_NEVER_SUPPRESSES_A_NEW_EVENT");

    check("T13 the unresolved-deposit meaning still states its "
        + "claim - money out there, credit unresolved in here",
        contract.UNRESOLVED_DEPOSIT_MEANING ===
            "MONEY_RECEIVED_EXTERNALLY_INTERNAL_CREDIT_UNRESOLVED");

    // ---- T17-T24 EXIST BECAUSE SEVEN MUTANTS SURVIVED ----
    //
    // LC06 and AU01-AU07 all survived: this suite exercised the
    // real audit ROWS in section K and never pinned the
    // contract's DECLARATIONS about audit. Behaviour and
    // declaration are different surfaces, and a contract that
    // says the actor is not required - while the table happens
    // to store one - is a lie waiting for the first reader who
    // trusts the contract instead of the table.
    //
    // The two POINTERS are checked by RESOLVING them against
    // the live schema, so a pointer that drifts to a
    // real-but-wrong column dies as well as one pointing
    // nowhere.

    check("T17 the summary still admits NO second state machine",
        contract.describeDispositionBoundary().newStateMachines
            === 0 &&
        contract.describeDispositionBoundary().newStatesInvented
            === 0);

    check("T18 the required-audit-field list is EXACTLY the six "
        + "- who, what, when, which, from, to",
        JSON.stringify([...contract.REQUIRED_AUDIT_FIELDS]) ===
        JSON.stringify([
            "actor_id", "action", "occurred_at",
            "discrepancy_id", "previous_status", "next_status"
        ]), JSON.stringify(contract.REQUIRED_AUDIT_FIELDS));

    check("T18b and every one is a REAL column on the real "
        + "audit table",
        await (async () => {
            const cols = (await db.query(
                `SELECT column_name FROM information_schema.columns
                 WHERE table_name = 'reconciliation_review_audit'`
            )).rows.map((r) => r.column_name);
            return contract.REQUIRED_AUDIT_FIELDS
                .every((f) => cols.includes(f));
        })());

    check("T19 the AUTHORITY pointer RESOLVES - real table, "
        + "real column, and that column holds the capability",
        await (async () => {
            const [t, c] = String(
                contract.AUDIT_COMPANION_FIELDS.authority)
                .split(".");
            if (await count(
                `SELECT count(*)::int AS n
                 FROM information_schema.columns
                 WHERE table_name = $1 AND column_name = $2`,
                [t, c]) !== 1) return false;
            return await count(
                `SELECT count(*)::int AS n FROM ${t}
                 WHERE ${c} = 'RECONCILIATION_OPERATOR'`) >= 1;
        })(),
        String(contract.AUDIT_COMPANION_FIELDS.authority));

    check("T20 the REASON pointer resolves the same way, and "
        + "its column really holds a resolution reason",
        await (async () => {
            const [t, c] = String(
                contract.AUDIT_COMPANION_FIELDS.reason)
                .split(".");
            if (await count(
                `SELECT count(*)::int AS n
                 FROM information_schema.columns
                 WHERE table_name = $1 AND column_name = $2`,
                [t, c]) !== 1) return false;
            return await count(
                `SELECT count(*)::int AS n FROM ${t}
                 WHERE ${c} = ANY($1::text[])`,
                [Object.values(integrity.RESOLUTION_REASON)])
                >= 1;
        })(),
        String(contract.AUDIT_COMPANION_FIELDS.reason));

    check("T20b NON-VACUITY: the NOTE pointer is a DIFFERENT "
        + "column, and it does NOT hold a resolution reason - "
        + "so T20 would notice a drift from one to the other",
        contract.AUDIT_COMPANION_FIELDS.reason !==
            contract.AUDIT_COMPANION_FIELDS.note &&
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE resolution_note = ANY($1::text[])`,
            [Object.values(integrity.RESOLUTION_REASON)]) === 0);

    check("T21 the audit forbidden list is EXACTLY these 31",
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

    check("T21b and NOT ONE of them is a column on the real "
        + "audit table",
        await (async () => {
            const cols = (await db.query(
                `SELECT column_name FROM information_schema.columns
                 WHERE table_name = 'reconciliation_review_audit'`
            )).rows.map((r) => r.column_name.toLowerCase());
            return contract.AUDIT_FORBIDDEN_FIELDS.every((f) =>
                !cols.includes(String(f).toLowerCase()));
        })());

    check("T22 an audit record is EVIDENCE, not AUTHORIZATION",
        contract.AUDIT_IS_NOT_AUTHORIZATION ===
            "AUDIT_RECORD_IS_EVIDENCE_NOT_AUTHORIZATION");

    check("T23 and the audit carries no money field at all",
        await (async () => {
            const cols = (await db.query(
                `SELECT column_name FROM information_schema.columns
                 WHERE table_name = 'reconciliation_review_audit'`
            )).rows.map((r) => r.column_name);
            return cols.every((c) =>
                !/amount|balance|currency|wallet/i.test(c));
        })());

    check("T24 CP256's operational states are still four",
        Object.keys(opState.OPERATIONAL_STATE).length === 4);

    check("T15 and its per-event financial states still two",
        Object.keys(opState.FINANCIAL_STATE).length === 2);
}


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
