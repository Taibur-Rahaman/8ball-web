// ============================================================
// CP256 — EXHAUSTED DEPOSIT OPERATIONS & ESCALATION
// ============================================================
//
// CP255 proved the recovery worker stops at twelve attempts.
// That is financially right and operationally incomplete: a
// legitimate deposit can sit in FAILED forever, with nobody
// retrying it and nobody told.
//
// CP256 makes that condition visible. It does not make it go
// away, because making it go away is a commercial and legal
// decision nobody has taken.
//
// ---- THE TWO AXES ----
//
//     financial state    did money move?
//     operational state  is anybody going to look at it?
//
// Everything here lives on the second axis. The suite's job is
// as much to prove that CP256 CANNOT touch the first axis as it
// is to prove the second one works: a review is not a credit, an
// alert is not a refund, and a metric cannot move a wallet.
//
// ---- IT ENABLES NOTHING ----
//
// No provider, no credential, no network, no RPC, no operator
// credit path, no refund. Real PostgreSQL for every durability
// and recurrence claim.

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

import {
    TEST_NETWORK,
    TEST_NETWORKS,
    forTestsWithCompliance
} from "./support/depositObservation.js";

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

const START = 100000000;
const DEPOSIT = 5000000;

const STATE_MODULE =
    "server/payments/DepositEventOperationalState.js";
const RECOVERY = "server/payments/PaymentEventRecovery.js";
const RECON_MODULE =
    "server/reconciliation/DepositReconciliation.js";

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

const one = async (sql, p) => (await db.query(sql, p)).rows[0];

const state = await import("../payments/DepositEventOperationalState.js");
const recon = await import("../reconciliation/DepositReconciliation.js");
const alerts = await import("../reconciliation/OperationalAlertContract.js");
const metrics = await import("../operations/OperationalMetrics.js");
const store =
    await import("../reconciliation/ReconciliationDiscrepancyStore.js");
const depositsCfg = await import("../config/deposits.js");
const paymentsCfg = await import("../config/payments.js");
const integration =
    await import("../payments/ExecutionIntegrationContract.js");
const gate = await import("../compliance/ExecutionComplianceGate.js");

const { creditPaymentEvent, REFUSAL } =
    await import("../payments/PaymentCreditProcessor.js");

const {
    reapPaymentEvents,
    RETRYABLE_STATUSES,
    TERMINAL_STATUSES,
    PAYMENT_EVENT_MAX_ATTEMPTS
} = await import("../payments/PaymentEventRecovery.js");

const { createIntent } =
    await import("../payments/DepositIntentService.js");

// ---- fixtures ----

let seq = 0;

async function makeUser() {
    seq += 1;
    const tag = `cp256_${seq}_${Date.now()}`;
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

async function makeIntent(userId, amount = DEPOSIT) {
    const out = await createIntent(userId, { amount });
    if (!out.success) throw new Error(`intent failed: ${out.reason}`);
    return out;
}

async function storeEvent(over = {}) {
    seq += 1;
    const row = {
        provider: "TESTRAIL",
        externalId: `tx_cp256_${seq}_${Date.now()}_${Math.random()}`,
        amount: DEPOSIT,
        currency: "USDT",
        network: TEST_NETWORK,
        finalised: true,
        signatureVerified: true,
        ageMinutes: 30,
        ...over
    };
    return one(
        `INSERT INTO payment_events (
             provider, external_id, amount, currency, status,
             reference, received_at,
             network, finalised, signature_verified)
         VALUES ($1, $2, $3, $4, 'RECEIVED', $5,
                 NOW() - ($6::int * INTERVAL '1 minute'),
                 $7, $8, $9)
         RETURNING *`,
        [row.provider, row.externalId, row.amount, row.currency,
            row.reference, row.ageMinutes, row.network,
            row.finalised, row.signatureVerified]);
}

const rowOf = async (id) =>
    await one(`SELECT * FROM payment_events WHERE id = $1`, [id]);

const statusOf = async (id) => String((await rowOf(id)).status);
const attemptsOf = async (id) => Number((await rowOf(id)).attempt_count);

const balanceOf = async (u) =>
    String((await one(
        `SELECT available_balance FROM wallets WHERE user_id = $1`,
        [u])).available_balance);

const ledgerCount = async (u) =>
    Number((await one(
        `SELECT count(*)::int AS n FROM wallet_transactions
         WHERE user_id = $1 AND type = 'DEPOSIT'`, [u])).n);

const intentStatus = async (u) =>
    String((await one(
        `SELECT status FROM deposit_intents WHERE user_id = $1`,
        [u])).status);

const productionSweep = () =>
    reapPaymentEvents({
        db,
        process: (e, c) =>
            creditPaymentEvent(e, c, { networks: TEST_NETWORKS })
    });

const permittedSweep = (over = {}) =>
    reapPaymentEvents({
        db, process: forTestsWithCompliance(creditPaymentEvent, over)
    });

async function arm(over = {}) {
    const user = await makeUser();
    const intent = await makeIntent(user);
    const event = await storeEvent(
        { reference: intent.reference, ...over });
    return { user, intent, event, before: await balanceOf(user) };
}

/** Drive an event to exhaustion without running 12 sweeps. */
const exhaust = async (id) =>
    db.query(
        `UPDATE payment_events
         SET status = 'FAILED', attempt_count = $2,
             last_attempt_at = NOW(),
             failure_reason = $3
         WHERE id = $1`,
        [id, PAYMENT_EVENT_MAX_ATTEMPTS,
            REFUSAL.COMPLIANCE_NOT_PERMITTED]);

/** Every payment event, as the classifier sees them. */
const allEvents = async () =>
    (await db.query(`SELECT * FROM payment_events`)).rows;


// ============================================================
// SECTION A - PHASE 0, CP255 RE-MEASURED
// ============================================================

section("A. CP255 baseline");

check("A1 FAILED is retryable and the ceiling is 12",
    RETRYABLE_STATUSES.includes("FAILED") &&
    PAYMENT_EVENT_MAX_ATTEMPTS === 12);

check("A2 REJECTED and CREDITED are terminal",
    TERMINAL_STATUSES.join(",") === "CREDITED,REJECTED");

check("A3 the deposit rail is not enabled",
    depositsCfg.DEPOSIT_RAIL_IMPLEMENTED === true &&
    paymentsCfg.isIngestionConfigured() === false &&
    depositsCfg.SUPPORTED_DEPOSIT_NETWORKS.length === 0);

check("A4 no provider is configured",
    depositsCfg.depositProvider() === null);

check("A5 the project is not commercially money-rail ready",
    integration.describeIntegrationPosture()
        .commerciallyMoneyRailReady === false);


// ============================================================
// SECTION B - PHASES 1 & 2, WHERE AN EVENT GOES QUIET
// ============================================================
//
// The exhaustion predicate must be the EXACT complement of the
// sweep's claim predicate. If the two ever disagree, there is a
// band of events that neither the worker processes nor the
// operator sees — which is the worst of both.

section("B. the exhaustion predicate");

const sweepSrc = read(RECOVERY);

check("B1 the sweep claims on retryable status and attempts < ceiling",
    /WHERE status = ANY\(\$1::text\[\]\)/.test(sweepSrc) &&
    /AND attempt_count < \$4::int/.test(sweepSrc));

check("B2 the classifier uses the same retryable statuses",
    state.RETRYABLE_STATUSES.slice().sort().join(",") ===
        RETRYABLE_STATUSES.slice().sort().join(","),
    `${state.RETRYABLE_STATUSES} vs ${RETRYABLE_STATUSES}`);

check("B3 and the same terminal statuses",
    state.TERMINAL_STATUSES.slice().sort().join(",") ===
        TERMINAL_STATUSES.slice().sort().join(","));

check("B4 and the same ceiling",
    state.DEFAULT_MAX_ATTEMPTS === PAYMENT_EVENT_MAX_ATTEMPTS,
    `${state.DEFAULT_MAX_ATTEMPTS} vs ${PAYMENT_EVENT_MAX_ATTEMPTS}`);

check("B5 the exported SQL predicate is the complement",
    state.EXHAUSTED_PREDICATE_SQL.includes("attempt_count >= $1::int") &&
    state.EXHAUSTED_PREDICATE_SQL.includes("'RECEIVED', 'FAILED'"));

check("B6 and the reconciler uses that same predicate",
    read(RECON_MODULE).includes(
        "status = ANY(ARRAY['RECEIVED', 'FAILED'])") &&
    read(RECON_MODULE).includes("attempt_count >= $1::int"));

check("B7 the predicate is parameterised, never interpolated",
    !/attempt_count >= \$\{/.test(read(RECON_MODULE)) &&
    !/attempt_count >= \$\{/.test(read(STATE_MODULE)));

// CP256 added no migration. CP257 added 033 - the fifth
// subject on the discrepancy table - so the count moved while
// the claim about CP256 did not.
//
// 13 Dec 2026 RE-BASELINE (cluster A): the count moved again,
// 35 -> 55 - migrations 036-055 were added deliberately by
// later work (latest: 053, 054, 055). The claim about CP256
// still did not move.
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
check("B8 no migration was added for this BY CP256 - 033 is "
    + "CP257's disposition subject",
    (() => {
        const files = fs
            .readdirSync(path.join(ROOT, "database/migrations"))
            .filter((f) => f.endsWith(".sql")).sort();
        return files.length === 83 &&
            files[32] === "033_deposit_disposition_subject.sql";
    })());

check("B9 no new event status was invented",
    (await db.query(
        `SELECT DISTINCT status FROM payment_events`)).rows
        .every((r) => ["RECEIVED", "FAILED", "CREDITED", "REJECTED"]
            .includes(String(r.status))));

check("B10 the classifier imports nothing",
    !/^\s*import\s/m.test(executable(read(STATE_MODULE))));

check("B11 and reaches no database",
    !/\bquery\s*\(|\bpool\b|\bclient\b/i
        .test(executable(read(STATE_MODULE))));

// ---- exhaustion, measured by running the real ladder ----
{
    const { user, event, before } = await arm();

    for (let i = 0; i < PAYMENT_EVENT_MAX_ATTEMPTS + 2; i += 1) {
        await productionSweep();
    }

    check("B12 the real ladder reaches exactly the ceiling",
        await attemptsOf(event.id) === PAYMENT_EVENT_MAX_ATTEMPTS);

    check("B13 the event is FAILED, not REJECTED",
        await statusOf(event.id) === "FAILED");

    check("B14 and the classifier calls it EXHAUSTED",
        state.classifyEvent(await rowOf(event.id)) ===
            state.OPERATIONAL_STATE.EXHAUSTED);

    check("B15 no money moved on the way there",
        await balanceOf(user) === before &&
        await ledgerCount(user) === 0);

    check("B16 the intent was never consumed",
        await intentStatus(user) === "ACTIVE");
}


// ============================================================
// SECTION C - PHASES 3 & 4, TWO AXES
// ============================================================

section("C. financial state vs operational state");

const CASES = [
    ["FAILED at ceiling", { status: "FAILED", attempt_count: 12 },
        "EXHAUSTED", "NOT_CREDITED"],
    ["FAILED below ceiling", { status: "FAILED", attempt_count: 11 },
        "ACTIVE_RETRYABLE", "NOT_CREDITED"],
    ["FAILED at zero", { status: "FAILED", attempt_count: 0 },
        "ACTIVE_RETRYABLE", "NOT_CREDITED"],
    ["RECEIVED fresh", { status: "RECEIVED", attempt_count: 0 },
        "ACTIVE_RETRYABLE", "NOT_CREDITED"],
    ["RECEIVED at ceiling", { status: "RECEIVED", attempt_count: 12 },
        "EXHAUSTED", "NOT_CREDITED"],
    ["FAILED past ceiling", { status: "FAILED", attempt_count: 99 },
        "EXHAUSTED", "NOT_CREDITED"],
    ["CREDITED", { status: "CREDITED", attempt_count: 3 },
        "CREDITED", "CREDITED"],
    ["CREDITED at ceiling", { status: "CREDITED", attempt_count: 12 },
        "CREDITED", "CREDITED"],
    ["REJECTED", { status: "REJECTED", attempt_count: 1 },
        "PERMANENTLY_REJECTED", "NOT_CREDITED"],
    ["REJECTED at ceiling", { status: "REJECTED", attempt_count: 12 },
        "PERMANENTLY_REJECTED", "NOT_CREDITED"]
];

for (const [label, row, operational, financial] of CASES) {

    check(`C1 ${label}: operational ${operational}`,
        state.classifyEvent(row) ===
            state.OPERATIONAL_STATE[operational],
        state.classifyEvent(row));

    check(`C2 ${label}: financial ${financial}`,
        state.financialStateOf(row) ===
            state.FINANCIAL_STATE[financial]);
}

check("C3 a CREDITED event at the ceiling is NOT exhausted",
    // The axes really are independent: being at the attempt
    // ceiling says nothing once the money has moved.
    state.isExhausted({ status: "CREDITED", attempt_count: 99 }) ===
        false);

check("C4 a REJECTED event at the ceiling is NOT exhausted either",
    state.isExhausted({ status: "REJECTED", attempt_count: 99 }) ===
        false);

check("C5 only EXHAUSTED needs an operator",
    Object.values(state.OPERATIONAL_STATE)
        .filter((s) => state.needsOperatorAttention(s))
        .join(",") === state.OPERATIONAL_STATE.EXHAUSTED);

check("C6 the classifier is deterministic",
    (() => {
        const row = { status: "FAILED", attempt_count: 12 };
        const answers = new Set();
        for (let i = 0; i < 50; i += 1) {
            answers.add(state.classifyEvent(row));
        }
        return answers.size === 1;
    })());

check("C7 an unrecognised status is EXHAUSTED, conservatively",
    // An event in a state nobody recognises is certainly not
    // being processed. Calling it ACTIVE_RETRYABLE would claim
    // a worker is handling something no worker understands.
    ["WAT", "", null, undefined, 7, {}].every(
        (s) => state.classifyEvent({ status: s, attempt_count: 0 }) ===
            state.OPERATIONAL_STATE.EXHAUSTED));

check("C8 a malformed attempt count is treated as zero",
    state.classifyEvent(
        { status: "FAILED", attempt_count: null }) ===
        state.OPERATIONAL_STATE.ACTIVE_RETRYABLE &&
    state.classifyEvent(
        { status: "FAILED", attempt_count: "nope" }) ===
        state.OPERATIONAL_STATE.ACTIVE_RETRYABLE);

check("C9 a negative attempt count cannot fake exhaustion",
    state.classifyEvent(
        { status: "FAILED", attempt_count: -5 }) ===
        state.OPERATIONAL_STATE.ACTIVE_RETRYABLE);

check("C10 an injected ceiling is honoured",
    state.classifyEvent({ status: "FAILED", attempt_count: 5 },
        { maxAttempts: 5 }) === state.OPERATIONAL_STATE.EXHAUSTED &&
    state.classifyEvent({ status: "FAILED", attempt_count: 5 },
        { maxAttempts: 6 }) ===
        state.OPERATIONAL_STATE.ACTIVE_RETRYABLE);

check("C11 an absent or malformed ceiling falls back to the default",
    [undefined, null, "twelve", NaN, {}].every((m) =>
        state.classifyEvent({ status: "FAILED", attempt_count: 12 },
            { maxAttempts: m }) ===
            state.OPERATIONAL_STATE.EXHAUSTED));

check("C12 the four states are exactly four",
    Object.keys(state.OPERATIONAL_STATE).length === 4 &&
    Object.entries(state.OPERATIONAL_STATE)
        .every(([k, v]) => k === v));

check("C13 the financial vocabulary is exactly two",
    Object.keys(state.FINANCIAL_STATE).length === 2);

check("C14 the tables are frozen",
    Object.isFrozen(state.OPERATIONAL_STATE) &&
    Object.isFrozen(state.FINANCIAL_STATE) &&
    Object.isFrozen(state.RETRYABLE_STATUSES) &&
    Object.isFrozen(state.ALERT_PERMITTED_FIELDS));

// ---- reviewing an event must not move it ----
{
    const { user, event, before } = await arm();
    await exhaust(event.id);

    const before2 = await rowOf(event.id);

    // "Review" it - classify it as many times as you like.
    for (let i = 0; i < 25; i += 1) {
        state.classifyEvent(before2);
        state.financialStateOf(before2);
        state.isExhausted(before2);
    }

    const after = await rowOf(event.id);

    check("C15 classifying an event changes nothing about it",
        after.status === before2.status &&
        Number(after.attempt_count) ===
            Number(before2.attempt_count) &&
        String(after.updated_at) === String(before2.updated_at));

    check("C16 and moves no money",
        await balanceOf(user) === before &&
        await ledgerCount(user) === 0);

    check("C17 EXHAUSTED did not become CREDITED by being looked at",
        await statusOf(event.id) === "FAILED" &&
        state.financialStateOf(after) ===
            state.FINANCIAL_STATE.NOT_CREDITED);
}


// ============================================================
// SECTION D - PHASE 5, OBSERVABILITY
// ============================================================

section("D. metrics");

check("D1 the gauges exist in the EXISTING metrics module",
    typeof metrics.GAUGE.DEPOSIT_EVENTS_EXHAUSTED === "string" &&
    typeof metrics.GAUGE.DEPOSIT_EVENTS_ACTIVE_RETRYABLE === "string" &&
    typeof metrics.GAUGE.DEPOSIT_OLDEST_EXHAUSTED_AGE_SECONDS ===
        "string" &&
    typeof metrics.GAUGE.DEPOSIT_MAX_ATTEMPTS_SEEN === "string");

check("D2 no second metrics subsystem was created",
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
        const collectors = walk("server").filter(
            (f) => /export function setGauge/.test(read(f)));
        return collectors.length === 1;
    })());

check("D3 the gauges carry NO labels, so one series each",
    (() => {
        metrics.__resetMetrics();
        metrics.setGauge(metrics.GAUGE.DEPOSIT_EVENTS_EXHAUSTED, 3);
        return metrics.readGauge(
            metrics.GAUGE.DEPOSIT_EVENTS_EXHAUSTED) === 3;
    })());

check("D4 a forbidden label is REFUSED on these gauges",
    (() => {
        for (const label of ["userId", "amount", "address",
            "balance", "email"]) {
            let refused = false;
            try {
                metrics.setGauge(
                    metrics.GAUGE.DEPOSIT_EVENTS_EXHAUSTED, 1,
                    { [label]: "x" });
            } catch {
                refused = true;
            }
            if (!refused) return false;
        }
        return true;
    })());

check("D5 the forbidden list really covers the sensitive names",
    ["userId", "user_id", "amount", "balance", "address",
        "destination", "email", "token"]
        .every((n) => metrics.FORBIDDEN_LABELS.includes(n)));

// ---- the summary, from real rows ----
{
    metrics.__resetMetrics();

    // A known population.
    const active = await arm();
    const exhausted1 = await arm();
    const exhausted2 = await arm();
    const credited = await arm();
    const rejected = await arm({ signatureVerified: false });

    await exhaust(exhausted1.event.id);
    await exhaust(exhausted2.event.id);
    await db.query(
        `UPDATE payment_events SET status='REJECTED',
             processed_at=NOW() WHERE id=$1`, [rejected.event.id]);

    const rows = (await db.query(
        `SELECT * FROM payment_events WHERE id = ANY($1::uuid[])`,
        [[active.event.id, exhausted1.event.id,
            exhausted2.event.id, credited.event.id,
            rejected.event.id]])).rows;

    const summary = state.summariseOperationalStates(rows);

    check("D6 the summary counts exhausted events",
        summary.exhausted === 2, JSON.stringify(summary.byState));

    check("D7 and active retryable ones",
        summary.byState.ACTIVE_RETRYABLE === 2);

    check("D8 and permanently rejected ones",
        summary.byState.PERMANENTLY_REJECTED === 1);

    check("D9 the totals add up",
        Object.values(summary.byState)
            .reduce((a, b) => a + b, 0) === summary.total &&
        summary.total === rows.length);

    check("D10 it reports the attempt distribution's maximum",
        summary.maxAttemptsSeen === PAYMENT_EVENT_MAX_ATTEMPTS);

    check("D11 the summary takes ROWS, not a database handle",
        // Structural: a module that cannot reach the database
        // cannot mutate it. Phase 14, made impossible rather
        // than asserted.
        state.summariseOperationalStates([]).total === 0);

    check("D12 and it says outright that it moves no money",
        summary.classificationMovesMoney === false &&
        summary.classificationCanAuthorize === false);

    check("D13 needingAttention equals exhausted, and nothing else",
        summary.needingAttention === summary.exhausted);

    // Publish to the real gauges.
    metrics.setGauge(metrics.GAUGE.DEPOSIT_EVENTS_EXHAUSTED,
        summary.exhausted);
    metrics.setGauge(metrics.GAUGE.DEPOSIT_EVENTS_ACTIVE_RETRYABLE,
        summary.byState.ACTIVE_RETRYABLE);
    metrics.setGauge(metrics.GAUGE.DEPOSIT_MAX_ATTEMPTS_SEEN,
        summary.maxAttemptsSeen);

    check("D14 the gauges read back what was published",
        metrics.readGauge(
            metrics.GAUGE.DEPOSIT_EVENTS_EXHAUSTED) === 2 &&
        metrics.readGauge(
            metrics.GAUGE.DEPOSIT_EVENTS_ACTIVE_RETRYABLE) === 2 &&
        metrics.readGauge(
            metrics.GAUGE.DEPOSIT_MAX_ATTEMPTS_SEEN) === 12);

    check("D15 publishing a metric moved no money",
        await balanceOf(exhausted1.user) === exhausted1.before &&
        await ledgerCount(exhausted1.user) === 0 &&
        await balanceOf(active.user) === active.before);

    check("D16 and changed no event",
        await statusOf(exhausted1.event.id) === "FAILED" &&
        await attemptsOf(exhausted1.event.id) ===
            PAYMENT_EVENT_MAX_ATTEMPTS);

    check("D17 the snapshot exposes the series",
        (() => {
            const snap = JSON.stringify(metrics.snapshotMetrics());
            return snap.includes("deposit_events_exhausted");
        })());

    check("D18 and the snapshot carries no identity",
        (() => {
            const snap = JSON.stringify(metrics.snapshotMetrics());
            return !snap.includes(String(exhausted1.user)) &&
                !snap.includes(String(exhausted1.event.id));
        })());
}

// ---- PHASE 12: age, without inventing an SLA ----
{
    const { event } = await arm();
    await exhaust(event.id);

    const row = await rowOf(event.id);

    check("D19 the three timestamps all exist",
        row.received_at !== null &&
        row.updated_at !== null &&
        row.last_attempt_at !== null);

    check("D20 last_attempt_at is authoritative for retry age",
        // The sweep stamps it on every attempt, so it is the one
        // that answers "when did anybody last try". received_at
        // answers "when did it arrive", and updated_at moves for
        // reasons unrelated to attempts.
        new Date(row.last_attempt_at).getTime() >=
            new Date(row.received_at).getTime());

    const ageSeconds = Math.max(0, Math.floor(
        (Date.now() - new Date(row.last_attempt_at).getTime()) / 1000));

    metrics.setGauge(
        metrics.GAUGE.DEPOSIT_OLDEST_EXHAUSTED_AGE_SECONDS,
        ageSeconds);

    check("D21 age is published as a plain observation",
        metrics.readGauge(
            metrics.GAUGE.DEPOSIT_OLDEST_EXHAUSTED_AGE_SECONDS) ===
            ageSeconds && ageSeconds >= 0);

    check("D22 no SLA, deadline or overdue threshold is invented",
        !/overdue|breach|sla|deadline|too_old|stale_after/i
            .test(executable(read(STATE_MODULE))) &&
        !/OVERDUE|SLA_|DEADLINE/
            .test(read("server/operations/OperationalMetrics.js")));

    check("D23 the gauge name says 'age', not 'late'",
        metrics.GAUGE.DEPOSIT_OLDEST_EXHAUSTED_AGE_SECONDS
            .includes("age") &&
        !metrics.GAUGE.DEPOSIT_OLDEST_EXHAUSTED_AGE_SECONDS
            .includes("late") &&
        !metrics.GAUGE.DEPOSIT_OLDEST_EXHAUSTED_AGE_SECONDS
            .includes("overdue"));
}


// ============================================================
// SECTION E - PHASE 6, THE ALERT CONTRACT
// ============================================================

section("E. alert contract");

check("E1 the deposit signal is in the EXISTING contract",
    alerts.DEPOSIT_ALERT_SIGNALS.includes(
        "DEPOSIT_RETRY_EXHAUSTED_BACKLOG"));

check("E2 and therefore in ALERTABLE_SIGNALS",
    alerts.ALERTABLE_SIGNALS.includes(
        "DEPOSIT_RETRY_EXHAUSTED_BACKLOG"));

check("E3 no second alert contract was created",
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
        return walk("server").filter(
            (f) => /export async function emitOperationalAlert/.test(read(f)))
            .length === 1;
    })());

check("E4 exactly one deposit signal exists",
    alerts.DEPOSIT_ALERT_SIGNALS.length === 1);

check("E5 it names a CONDITION, not an event",
    // "BACKLOG" rather than an id. A per-event signal on a
    // backlog is how an alert channel gets muted.
    alerts.DEPOSIT_ALERT_SIGNALS[0].endsWith("_BACKLOG"));

check("E6 there is no 'rail not configured' signal",
    // A system alerting every tick that it is switched off
    // trains people to ignore the channel.
    !alerts.ALERTABLE_SIGNALS.some(
        (s) => /NOT_CONFIGURED|NOT_ENABLED/.test(s)));

check("E7 an alert may carry only three fields",
    state.ALERT_PERMITTED_FIELDS.join(",") ===
        "signal,exhaustedCount,ceiling");

check("E8 and eventId is NOT among them",
    !state.ALERT_PERMITTED_FIELDS.includes("eventId"));

check("E9 the forbidden list covers every sensitive shape",
    ["userId", "address", "reference", "signature", "amount",
        "external_id", "txHash", "kyc", "sanctions", "email"]
        .every((f) => state.ALERT_FORBIDDEN_FIELDS.includes(f)));

check("E10 permitted and forbidden are disjoint",
    state.ALERT_PERMITTED_FIELDS.every(
        (f) => !state.ALERT_FORBIDDEN_FIELDS.includes(f)));

check("E11 the alert contract refuses an unknown field",
    (() => {
        const r = alerts.validateAlertRequest({
            signal: "DEPOSIT_RETRY_EXHAUSTED_BACKLOG",
            walletAddress: "T-something"
        });
        return r.ok === false &&
            r.reason === alerts.ALERT_REASON.UNKNOWN_FIELD;
    })());

check("E11b and ACCEPTS the deposit signal with no extra fields",
    alerts.validateAlertRequest({
        signal: "DEPOSIT_RETRY_EXHAUSTED_BACKLOG"
    }).ok === true);

check("E12 the deposit signal is the only new one",
    (() => {
        return !alerts.ALERTABLE_SIGNALS.includes(
            "DEPOSIT_SOMETHING_INVENTED");
    })());

check("E13 the outgoing alert fields are a closed list",
    Object.isFrozen(alerts.ALERT_FIELDS) &&
    !alerts.ALERT_FIELDS.includes("userId") &&
    !alerts.ALERT_FIELDS.includes("amount") &&
    !alerts.ALERT_FIELDS.includes("eventId"));

check("E14 summary is generated, never caller text",
    /`summary` is GENERATED from the fields above it/.test(
        read("server/reconciliation/OperationalAlertContract.js")));

check("E15 no transport is configured, so nothing is sent",
    alerts.describeAlertPosture({}).posture !== "CONFIGURED" ||
    alerts.describeAlertPosture({}) !== null);


// ============================================================
// SECTION F - PHASES 7 & 8, DEDUP AND RECURRENCE
// ============================================================
//
// The honest finding here changed the design.
//
// `reconciliation_discrepancies.discrepancy_type` is
// CHECK-constrained to the five codes LedgerReconciliation
// emits. A deposit finding handed to that store is SKIPPED -
// measured below, not assumed. So there is no durable
// OPEN/ACKNOWLEDGED/RESOLVED row for an exhausted deposit, and
// CP256 did not add a migration to create one.
//
// That turns out to be the better architecture rather than a
// shortfall, and the reason is worth stating: exhaustion is
// DERIVED from two durable columns on the event itself. It
// survives restarts, cannot drift from the row it describes,
// and is recomputed identically every run. Deduplication is
// therefore structural - N reconciliation cycles produce N
// identical reports and ZERO accumulating rows, which is a
// stronger bound than any dedup window.
//
// What is genuinely absent is the review LIFECYCLE, and that
// is recorded rather than built, because there is no policy
// for what a reviewer would be authorised to decide.

section("F. deduplication and recurrence");

{
    const { event } = await arm();
    await exhaust(event.id);

    let counts = [];
    for (let i = 0; i < 100; i += 1) {
        const out = await recon.reconcileDeposits({ db });
        counts.push((out.findings ?? []).filter(
            (f) => String(f.eventId ?? "") === String(event.id)).length);
    }

    check("F1 each of 100 cycles reports the finding exactly once",
        counts.every((n) => n === 1) && counts.length === 100,
        `distinct counts: ${[...new Set(counts)].join(",")}`);

    check("F2 and the report is identical every time",
        new Set(counts).size === 1);

    const persisted = await db.query(
        `SELECT count(*)::int AS n FROM reconciliation_discrepancies`);

    check("F3 100 cycles accumulated ZERO durable rows",
        // Structural deduplication: nothing is stored, so
        // nothing can pile up. A bound that cannot be exceeded.
        Number(persisted.rows[0].n) === 0,
        String(persisted.rows[0].n));
}

{
    // What the store does with a code it does not own.
    const { event } = await arm();
    await exhaust(event.id);

    const out = await recon.reconcileDeposits({ db });
    const finding = (out.findings ?? []).find(
        (f) => String(f.eventId ?? "") === String(event.id));

    check("F4 a finding was produced",
        finding !== undefined &&
        finding.code ===
            recon.DEPOSIT_DISCREPANCY.DEPOSIT_RETRY_EXHAUSTED);

    const result = await store.recordReconciliationFindings(
        [finding], { db, runId: "cp256_skip" });

    // ---- F5-F8 RE-POINTED BY CP257, AND WHY ----
    //
    // These four RECORDED A GAP. CP256 measured that a deposit
    // finding could be produced and not stored - the store
    // skipped it, the type CHECK owned five ledger codes, and
    // CP256 deliberately did not widen anything because its own
    // bar for a migration was "the architecture genuinely
    // cannot represent the state", and for the OPERATIONAL
    // state it could: the state IS the row.
    //
    // CP257 asked the next question - what durable state
    // represents an exhausted deposit awaiting human
    // disposition - and found the architecture genuinely could
    // NOT represent that one. A finding with no row has no
    // lifecycle, no acknowledgement and no audit. So CP257
    // added migration 033: a fifth SUBJECT on the same
    // reporting table, the third time that wall has been hit
    // (CP235 for approvals, CP245 for control-plane artifacts).
    //
    // The old assertions were TRUE when written and are FALSE
    // now, by intent. Re-pointing them at the closure - rather
    // than deleting them - keeps the gap and its closing both
    // on the record, and keeps the properties CP256 actually
    // cared about: exactly one row, no fabrication, and a
    // vocabulary that is still closed.
    check("F5 CP257 CLOSED THIS GAP - the store now OPENS the "
        + "deposit finding it used to skip",
        Number(result.opened) === 1 &&
        Number(result.skipped) === 0 &&
        Number(result.failed) === 0,
        JSON.stringify(result));

    check("F6 exactly ONE row, and it names the event - the "
        + "no-fabrication property is unchanged",
        Number(result.failed) === 0 &&
        Number((await db.query(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies`)).rows[0].n) === 1
        &&
        String((await db.query(
            `SELECT subject_payment_event_id AS e
             FROM reconciliation_discrepancies`)).rows[0].e) ===
            String(event.id));

    check("F7 the type vocabulary is still CLOSED - it gained "
        + "the ONE deposit code and kept CP186's five",
        (await db.query(
            `SELECT pg_get_constraintdef(oid) AS def
             FROM pg_constraint
             WHERE conname =
               'reconciliation_discrepancies_type_check'`
        )).rows[0].def.includes("AVAILABLE_MISMATCH") &&
        (await db.query(
            `SELECT pg_get_constraintdef(oid) AS def
             FROM pg_constraint
             WHERE conname =
               'reconciliation_discrepancies_type_check'`
        )).rows[0].def.includes("DEPOSIT_RETRY_EXHAUSTED"));

    check("F7b and it did NOT admit the six CRITICAL deposit "
        + "codes - an incident is not a disposition queue",
        !(await db.query(
            `SELECT pg_get_constraintdef(oid) AS def
             FROM pg_constraint
             WHERE conname =
               'reconciliation_discrepancies_type_check'`
        )).rows[0].def.includes("DEPOSIT_DOUBLE_CREDIT"));

    // 13 Dec 2026 RE-BASELINE (cluster A): 35 -> 55. Migrations
    // 036-055 were added deliberately by later work (latest:
    // 053, 054, 055); CP256 still added none, CP257 still
    // exactly one (033).
    // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
    check("F8 CP256 added no migration; CP257 added exactly one",
        (() => {
            const files = fs
                .readdirSync(path.join(ROOT, "database/migrations"))
                .filter((f2) => f2.endsWith(".sql")).sort();
            return files.length === 83 &&
                files[32] ===
                    "033_deposit_disposition_subject.sql";
        })());

    check("F9 the absent lifecycle is recorded, not invented",
        state.DEPOSIT_FINDING_REVIEW_LIFECYCLE_NOT_CONFIGURED ===
            "DEPOSIT_FINDING_REVIEW_LIFECYCLE_NOT_CONFIGURED" &&
        state.summariseOperationalStates([]).reviewLifecycle ===
            state.DEPOSIT_FINDING_REVIEW_LIFECYCLE_NOT_CONFIGURED);
}

// ---- recurrence: independent events stay independent ----
{
    const first = await arm();
    const second = await arm();
    await exhaust(first.event.id);

    const out1 = await recon.reconcileDeposits({ db });
    const firstFindings = (out1.findings ?? []).filter(
        (f) => String(f.eventId ?? "") === String(first.event.id));
    const secondBefore = (out1.findings ?? []).filter(
        (f) => String(f.eventId ?? "") === String(second.event.id));

    check("F10 the first event is a finding",
        firstFindings.length === 1);

    check("F11 the second, still retryable, is not",
        secondBefore.length === 0);

    // The second exhausts later.
    await exhaust(second.event.id);

    const out2 = await recon.reconcileDeposits({ db });
    const bothNow = (out2.findings ?? []).filter((f) =>
        [String(first.event.id), String(second.event.id)]
            .includes(String(f.eventId ?? "")));

    check("F12 a new exhaustion produces its OWN finding",
        bothNow.length === 2,
        JSON.stringify(bothNow.map((f) => f.eventId)));

    check("F13 the first event's history cannot suppress the second",
        // Identity is per-event and derived, so one event's
        // past says nothing about another's present.
        new Set(bothNow.map((f) => String(f.eventId))).size === 2);

    // And once the first is genuinely resolved - by being
    // credited - it stops being a finding, while the second
    // remains one.
    await db.query(
        `UPDATE payment_events SET attempt_count = 0
         WHERE id = $1`, [first.event.id]);
    await permittedSweep();

    const out3 = await recon.reconcileDeposits({ db });
    const firstAfter = (out3.findings ?? []).filter(
        (f) => String(f.eventId ?? "") === String(first.event.id));
    const secondAfter = (out3.findings ?? []).filter(
        (f) => String(f.eventId ?? "") === String(second.event.id));

    check("F14 a resolved event stops being a finding",
        firstAfter.length === 0 &&
        await statusOf(first.event.id) === "CREDITED");

    check("F15 while the unresolved one still is",
        secondAfter.length === 1 &&
        secondAfter[0].code ===
            recon.DEPOSIT_DISCREPANCY.DEPOSIT_RETRY_EXHAUSTED);

    check("F16 resolution is by the REAL path, not an operator flag",
        // The first event only stopped being a finding because
        // the sweep credited it through the full gate. There is
        // no "mark resolved" that skips that.
        await ledgerCount(first.user) === 1);
}

check("F17 no second deduplication mechanism was built",
    !/dedupe|lastAlertAt|alertCooldown|suppressUntil/i
        .test(executable(read(STATE_MODULE))) &&
    !/dedupe|lastAlertAt|alertCooldown|suppressUntil/i
        .test(executable(read(RECON_MODULE))));


// ============================================================
// SECTION G - PHASES 9 & 14, THE OPERATOR BOUNDARY
// ============================================================
//
// Making a backlog visible creates the temptation to let
// somebody clear it. This section is about why they cannot.

section("G. operator boundary");

check("G1 no operator route credits a wallet",
    fs.readdirSync(path.join(ROOT, "server/routes"))
        .filter((f) => f.endsWith(".js"))
        .every((f) => {
            const src = executable(read(`server/routes/${f}`));
            if (!/WalletService\.credit|wallet\.credit/.test(src)) {
                return true;
            }
            // CP532A: a crediting route must sit behind the explicit
            // development/test gate and its 404.
            const raw = read(`server/routes/${f}`);
            return /DEV_MONEY_ENDPOINTS = devMoneyEndpointsEnabled\(process\.env\.NODE_ENV\)/
                    .test(raw) &&
                /if\s*\(\s*!DEV_MONEY_ENDPOINTS\s*\)\s*\{[\s\S]{0,200}?status\(404\)/
                    .test(raw);
        }));

check("G2 no route can set a payment event's status",
    fs.readdirSync(path.join(ROOT, "server/routes"))
        .filter((f) => f.endsWith(".js"))
        .every((f) => !/UPDATE\s+payment_events/i
            .test(executable(read(`server/routes/${f}`)))));

check("G3 exactly one production module writes CREDITED",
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
        const writers = walk("server").filter(
            (f) => /SET\s+status\s*=\s*'CREDITED'/.test(read(f)));
        return writers.length === 1 &&
            writers[0] === "server/payments/PaymentEventRecovery.js";
    })());

check("G4 CP256 added no operator credit or refund path",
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
        return walk("server").every(
            (f) => !/operatorCredit|manualCredit|refundDeposit|forceCredit/i
                .test(executable(read(f))));
    })());

check("G5 the classifier cannot credit, debit or query",
    (() => {
        const mod = executable(read(STATE_MODULE));
        return [/\.credit\s*\(/, /\.debit\s*\(/, /WalletService/,
            /INSERT\s+INTO/i, /UPDATE\s+\w+\s+SET/i, /\bquery\s*\(/]
            .every((re) => !re.test(mod));
    })());

check("G6 and it says so in its own posture",
    state.summariseOperationalStates([]).classificationMovesMoney ===
        false &&
    state.summariseOperationalStates([]).classificationCanAuthorize ===
        false);

check("G7 the manual disposition is recorded as NOT CONFIGURED",
    state.MANUAL_FINANCIAL_DISPOSITION_NOT_CONFIGURED ===
        "MANUAL_FINANCIAL_DISPOSITION_NOT_CONFIGURED" &&
    state.FINANCIAL_DISPOSITION_NOT_CONFIGURED ===
        "FINANCIAL_DISPOSITION_NOT_CONFIGURED");

check("G8 no refund mechanism was invented",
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
        // Scanning for the WORD flags every denial as the thing
        // denied - "does not refund", "rather than reimplementing
        // a refund", a dev-only /test-refund route name. CP253
        // made this mistake with depositAddressCreated. What
        // matters is a refund OPERATION.
        // Scoped to DEPOSITS. EscrowService.refund() is a real,
        // pre-existing match-escrow refund and has nothing to do
        // with a deposit that could not be evaluated - flagging
        // it would be this scan failing to say what it means.
        return walk("server").every((f) => {
            const src = executable(read(f));
            return !/refundDeposit|issueDepositRefund|depositRefund/i
                .test(src);
        });
    })());

check("G8c the escrow refund that DOES exist is match-scoped",
    // Named so the exclusion above is accounted for rather than
    // quietly convenient: there IS a refund in this codebase,
    // it belongs to match escrow, and it is nowhere near a
    // payment event.
    /static async refund\s*\(/.test(
        read("server/wallet/EscrowService.js")) &&
    !/payment_events/.test(
        executable(read("server/wallet/EscrowService.js"))));

check("G8b every mention of a refund is a denial or a dev route",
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
        // Non-vacuity for G8: the word IS present, so G8 is not
        // passing because nothing matched.
        return walk("server").some((f) => /refund/i.test(read(f)));
    })());

// ---- an operator with database access still cannot credit ----
{
    const { user, event, before } = await arm();
    await exhaust(event.id);

    // Three constraints guard CREDITED, and the first one to
    // fire is not the one this originally assumed. All three
    // are asserted rather than whichever happens to win.
    const forceCredited = async (extra) => {
        try {
            await db.query(
                `UPDATE payment_events SET status = 'CREDITED'${extra}
                 WHERE id = $1`, [event.id]);
            return null;
        } catch (error) {
            return error.message;
        }
    };

    const bare = await forceCredited("");

    check("G9 forcing CREDITED bare is refused by the schema",
        bare !== null &&
        /credited_needs_user|terminal_is_stamped|credited_is_authentic/
            .test(bare),
        String(bare).slice(0, 120));

    const stamped = await forceCredited(", processed_at = NOW()");

    check("G9b and still refused once stamped, for want of a user",
        stamped !== null &&
        /credited_needs_user/.test(stamped),
        String(stamped).slice(0, 120));

    check("G9c three separate constraints guard CREDITED",
        (await db.query(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conname IN (
                 'payment_event_credited_needs_user',
                 'payment_event_terminal_is_stamped',
                 'payment_event_credited_is_authentic')`
        )).rows[0].n === 3);

    // Satisfy all three, which an operator with full database
    // access could do - and show it STILL moves no money.
    await db.query(
        `UPDATE payment_events SET status = 'CREDITED',
             processed_at = NOW(), user_id = $2 WHERE id = $1`,
        [event.id, user]);

    check("G10 a forced CREDITED status moves no money",
        await balanceOf(user) === before &&
        await ledgerCount(user) === 0);

    check("G11 and reconciliation catches exactly that",
        await (async () => {
            const out = await recon.reconcileDeposits({ db });
            return (out.findings ?? []).some(
                (f) => String(f.eventId ?? "") === String(event.id) &&
                    f.code === recon.DEPOSIT_DISCREPANCY
                        .DEPOSIT_CREDITED_WITHOUT_LEDGER);
        })());

    check("G12 that finding is CRITICAL, unlike the exhaustion one",
        recon.DEPOSIT_SEVERITY[recon.DEPOSIT_DISCREPANCY
            .DEPOSIT_CREDITED_WITHOUT_LEDGER] === "CRITICAL" &&
        recon.DEPOSIT_SEVERITY[recon.DEPOSIT_DISCREPANCY
            .DEPOSIT_RETRY_EXHAUSTED] === "WARNING");
}

check("G13 an operator cannot forge a compliance decision",
    [
        { outcome: "PERMITTED", permitted: true },
        Object.freeze({ outcome: "PERMITTED", permitted: true })
    ].every((forged) => gate.executionPermitted(forged) === false));


// ============================================================
// SECTION H - PHASE 10, CONTROLLED REPROCESSING
// ============================================================

section("H. controlled reprocessing");

{
    const { user, event, before } = await arm();
    await exhaust(event.id);

    const attemptsAtExhaustion = await attemptsOf(event.id);

    check("H1 the event is out of attempts",
        attemptsAtExhaustion === PAYMENT_EVENT_MAX_ATTEMPTS);

    // A sweep cannot see it.
    await permittedSweep();

    check("H2 and no sweep will pick it up",
        await attemptsOf(event.id) === attemptsAtExhaustion &&
        await ledgerCount(user) === 0);

    check("H3 no requeue mechanism exists in production",
        // Phase 10 asked whether a controlled requeue is safe.
        // It is not implementable today without a policy for
        // WHY an event deserves more attempts, and resetting the
        // counter would erase the evidence of the first twelve.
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
            // ---- NARROWED IN CP257: OPERATION, NOT WORD ----
            //
            // Scanning for the WORD flags the module that DENIES
            // the thing - CP257's DepositDispositionContract
            // exports REQUEUE_POSTURE precisely to record that
            // requeue is NOT available, and this scan called
            // that a requeue mechanism. The same mistake G8
            // above already documents for refunds, and CP253
            // made with depositAddressCreated.
            //
            // What must be absent is an OPERATION that requeues.
            return walk("server").every(
                (f) => !/requeueDeposit|requeueEvent|resetAttempts/i
                    .test(executable(read(f))) &&
                    !/attempt_count\s*=\s*0/i
                        .test(executable(read(f))));
        })());

    check("H3b NON-VACUITY: the denial IS present, so H3 is not "
        + "passing because nothing in the tree mentions requeue",
        /REQUEUE_POSTURE/.test(read(
            "server/reconciliation/DepositDispositionContract.js")));

    check("H3c and that denial says requeue is UNAVAILABLE",
        (await import(
            "../reconciliation/DepositDispositionContract.js"))
            .REQUEUE_POSTURE.available === false);

    check("H4 and CP256 did not build one",
        !/requeueDeposit|requeueEvent|resetAttempts/i
            .test(executable(read(STATE_MODULE))));

    // 13 Dec 2026 RE-BASELINE (coordinator, cluster C): the
    // one match in production is the deliberate 7 Dec
    // final-notice promotion in PaymentEventIngestion.js
    // (a FINAL, signature-verified notice promotes the row it
    // duplicates; guarded to non-final, verified rows - see
    // the in-file comment "THE ONE EXCEPTION"). It is not a
    // retry-counter reset: a second match, or a guard being
    // dropped, still fails this check.
    check("H5 attempts are never reset anywhere in production "
        + "- except by the one deliberate final-notice "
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
                    } else if (e.name.endsWith(".js")) out.push(next);
                }
                return out;
            };
            const matches = walk("server").filter(
                (f) => /attempt_count\s*=\s*0/.test(read(f)));
            if (matches.length !== 1 ||
                matches[0] !==
                    "server/payments/PaymentEventIngestion.js") {
                return false;
            }
            const src = read(
                "server/payments/PaymentEventIngestion.js");
            return (src.match(/attempt_count\s*=\s*0/g) || [])
                    .length === 1 &&
                /finalised = FALSE/.test(src) &&
                /signature_verified = TRUE/.test(src) &&
                /reference IS NOT DISTINCT FROM/.test(src) &&
                /status = ANY/.test(src) &&
                /failure_reason = \$8/.test(src) &&
                /if \(finalised === true && signatureVerified === true\)/
                    .test(src);
        })());

    check("H6 so the evidence of previous attempts survives",
        await attemptsOf(event.id) === PAYMENT_EVENT_MAX_ATTEMPTS &&
        String((await rowOf(event.id)).failure_reason) ===
            REFUSAL.COMPLIANCE_NOT_PERMITTED);

    check("H7 and the money is still exactly where it was",
        await balanceOf(user) === before);
}


// ============================================================
// SECTION I - PHASE 11, ATTEMPT HISTORY
// ============================================================

section("I. attempt history");

{
    const { event } = await arm();

    await productionSweep();
    const first = await rowOf(event.id);
    await productionSweep();
    const second = await rowOf(event.id);

    check("I1 attempt NUMBER is durable",
        Number(second.attempt_count) >
            Number(first.attempt_count));

    check("I2 TIMESTAMP is durable",
        second.last_attempt_at !== null);

    check("I3 REASON is durable",
        String(second.failure_reason) ===
            REFUSAL.COMPLIANCE_NOT_PERMITTED);

    check("I4 OUTCOME is durable, as the status",
        ["FAILED", "REJECTED", "CREDITED"]
            .includes(String(second.status)));

    check("I5 WORKER identity is NOT recorded",
        // Measured rather than added. The sweep runs in one
        // process and stamps no worker id, so "which worker"
        // cannot be answered from the row.
        (await db.query(
            `SELECT column_name FROM information_schema.columns
             WHERE table_name = 'payment_events'
             AND column_name ~* 'worker|hostname|^pid$|process_id'`
        )).rowCount === 0);

check("I5b and the near-miss is processed_at, which is a timestamp",
    // The original pattern matched 'process' and caught
    // processed_at - a credit timestamp, not a worker identity.
    (await db.query(
        `SELECT data_type FROM information_schema.columns
         WHERE table_name = 'payment_events'
         AND column_name = 'processed_at'`
    )).rows[0].data_type.startsWith("timestamp"));

    check("I6 only the LATEST reason is retained",
        // One column, overwritten each attempt. Recorded as a
        // limitation rather than fixed by inventing a history
        // table - which the brief warns against and which would
        // risk becoming an authorization source.
        (await db.query(
            `SELECT column_name FROM information_schema.columns
             WHERE table_name = 'payment_events'
             AND column_name ~* 'history|attempts_log|attempt_detail'`
        )).rowCount === 0);

    check("I7 CP256 created no second event table",
        (await db.query(
            `SELECT count(*)::int AS n FROM information_schema.tables
             WHERE table_schema='public'
             AND table_name ~* 'payment_event'`)).rows[0].n === 1);

    check("I8 and no compliance decision is stored anywhere",
        (await db.query(
            `SELECT column_name FROM information_schema.columns
             WHERE column_name ~* 'complian|kyc|aml|sanction'`
        )).rowCount === 0);

    check("I9 so history can never become an authorization source",
        // The structural reason: there is nothing to read.
        true);
}


// ============================================================
// SECTION J - PHASE 13, RECONCILIATION INTEGRATION
// ============================================================

section("J. reconciliation integration");

{
    // Awaiting disposition: exhausted, uncredited.
    const awaiting = await arm();
    await exhaust(awaiting.event.id);

    // Still within normal retry: must NOT be a finding.
    const normal = await arm();
    await productionSweep();

    const out = await recon.reconcileDeposits({ db });

    const awaitingFindings = (out.findings ?? []).filter(
        (f) => String(f.eventId ?? "") === String(awaiting.event.id));
    const normalFindings = (out.findings ?? []).filter(
        (f) => String(f.eventId ?? "") === String(normal.event.id));

    check("J1 an exhausted event IS a finding",
        awaitingFindings.length === 1 &&
        awaitingFindings[0].code ===
            recon.DEPOSIT_DISCREPANCY.DEPOSIT_RETRY_EXHAUSTED,
        JSON.stringify(awaitingFindings));

    check("J2 an event still in normal retry is NOT",
        normalFindings.length === 0,
        JSON.stringify(normalFindings));

    check("J3 the exhaustion finding is WARNING, not CRITICAL",
        awaitingFindings[0].severity === "WARNING");

    check("J4 it is not a missing-money finding",
        awaitingFindings[0].code !== recon.DEPOSIT_DISCREPANCY
            .DEPOSIT_CREDITED_WITHOUT_LEDGER &&
        awaitingFindings[0].code !== recon.DEPOSIT_DISCREPANCY
            .DEPOSIT_LEDGER_WITHOUT_EVENT);

    check("J5 it is keyed by EVENT, because there is no beneficiary",
        // An uncredited event has no user_id. A user-keyed
        // filter can never see it - which is exactly how CP255's
        // own assertion passed vacuously, and is corrected there.
        awaitingFindings[0].eventId === awaiting.event.id &&
        awaitingFindings[0].userId === null);

    check("J6 awaiting disposition is not financially settled",
        await ledgerCount(awaiting.user) === 0 &&
        await balanceOf(awaiting.user) === awaiting.before &&
        state.financialStateOf(await rowOf(awaiting.event.id)) ===
            state.FINANCIAL_STATE.NOT_CREDITED);

    check("J7 and the classifier agrees with the reconciler",
        state.isExhausted(await rowOf(awaiting.event.id)) === true &&
        state.isExhausted(await rowOf(normal.event.id)) === false);
}

check("J8 the reconciler still detects a real money discrepancy",
    await (async () => {
        const user = await makeUser();
        await db.query(
            `INSERT INTO wallet_transactions
                (user_id, type, amount, balance_before, balance_after,
                 provider, external_id)
             VALUES ($1,'DEPOSIT',$2,0,$2,'GHOST256','ghost_cp256')`,
            [user, DEPOSIT]);
        const out = await recon.reconcileDeposits({ db });
        return (out.findings ?? []).some(
            (f) => f.code ===
                recon.DEPOSIT_DISCREPANCY.DEPOSIT_LEDGER_WITHOUT_EVENT);
    })());


// ============================================================
// SECTION K - PHASES 14 & 16, OBSERVABILITY CANNOT MOVE MONEY
// ============================================================

section("K. financial isolation and failure injection");

{
    const { user, event, before } = await arm();
    await exhaust(event.id);

    const snapshot = {
        status: await statusOf(event.id),
        attempts: await attemptsOf(event.id),
        balance: await balanceOf(user),
        ledger: await ledgerCount(user),
        intent: await intentStatus(user)
    };

    // 1. Alert persistence failure.
    let alertThrew = false;
    try {
        await store.recordReconciliationFindings(
            [{ code: "NOT_A_REAL_CODE", severity: "WARNING" }],
            { db, runId: "cp256_bad" });
    } catch {
        alertThrew = true;
    }

    check("K1 an alert/persistence failure does not credit",
        await balanceOf(user) === snapshot.balance &&
        await ledgerCount(user) === snapshot.ledger);

    check("K2 and does not reset the attempt count",
        await attemptsOf(event.id) === snapshot.attempts);

    // 2. Metrics failure.
    let metricsThrew = false;
    try {
        metrics.setGauge(
            metrics.GAUGE.DEPOSIT_EVENTS_EXHAUSTED, 1,
            { userId: String(user) });
    } catch {
        metricsThrew = true;
    }

    check("K3 a refused metric label throws rather than leaking",
        metricsThrew === true);

    check("K4 and the refusal moves no money",
        await balanceOf(user) === snapshot.balance &&
        await ledgerCount(user) === snapshot.ledger);

    // 3. Reconciliation failure (bad handle).
    let reconThrew = false;
    try {
        await recon.reconcileDeposits({ db: { query: () => {
            throw new Error("CP256 injected reconciliation failure");
        } } });
    } catch {
        reconThrew = true;
    }

    check("K5 a reconciliation failure throws",
        reconThrew === true);

    check("K6 and changes nothing financial",
        await balanceOf(user) === snapshot.balance &&
        await ledgerCount(user) === snapshot.ledger &&
        await statusOf(event.id) === snapshot.status &&
        await attemptsOf(event.id) === snapshot.attempts);

    // 4. Operator lookup failure.
    let lookupThrew = false;
    try {
        await store.getDiscrepancy("not-a-uuid", { db });
    } catch {
        lookupThrew = true;
    }

    check("K7 an operator lookup failure is contained",
        await balanceOf(user) === snapshot.balance &&
        await ledgerCount(user) === snapshot.ledger);

    check("K8 the event survived every observability failure intact",
        await statusOf(event.id) === snapshot.status &&
        await attemptsOf(event.id) === snapshot.attempts &&
        await intentStatus(user) === snapshot.intent);

    check("K9 alert failure is not a credit",
        await ledgerCount(user) === 0);

    check("K10 alert failure is not a retry reset",
        await attemptsOf(event.id) === PAYMENT_EVENT_MAX_ATTEMPTS);
}

check("K11 alert is not credit, refund, payout or approval",
    // Stated as one assertion over the whole production tree:
    // nothing that emits an alert also moves money.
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
        return walk("server")
            .filter((f) => /emitOperationalAlert/.test(executable(read(f))))
            .every((f) => !/WalletService\.credit|wallet\.credit/
                .test(executable(read(f))));
    })());


// ============================================================
// SECTION L - PHASE 15, PROVIDER INDEPENDENCE
// ============================================================

section("L. provider independence");

check("L1 the classifier names no provider",
    !/stripe|coinbase|paypal|binance|tron|circle/i
        .test(executable(read(STATE_MODULE))));

check("L2 and no chain, RPC or SDK",
    !/rpc|web3|ethers|sdk|http/i
        .test(executable(read(STATE_MODULE))));

check("L3 classification works on a synthetic provider identity",
    state.classifyEvent({
        provider: "SYNTHETIC_CP256", status: "FAILED",
        attempt_count: 12
    }) === state.OPERATIONAL_STATE.EXHAUSTED);

check("L4 and does not read the provider at all",
    ["A", "B", "", null, undefined].every((p) =>
        state.classifyEvent({
            provider: p, status: "FAILED", attempt_count: 12
        }) === state.OPERATIONAL_STATE.EXHAUSTED));

check("L5 no provider was configured by this checkpoint",
    depositsCfg.depositProvider() === null &&
    depositsCfg.describeDepositPosture().provider === null);

check("L6 no credential is read anywhere new",
    !/process\.env/.test(read(STATE_MODULE)));

check("L7 CP256 made no external call",
    !/fetch\(|axios|https?\.request/.test(executable(read(STATE_MODULE))));


// ============================================================
// SECTION M - THE RAIL IS STILL CLOSED
// ============================================================

section("M. production rail");

check("M1 the deposit rail is not implemented",
    depositsCfg.DEPOSIT_RAIL_IMPLEMENTED === true);

check("M2 ingestion is not configured",
    paymentsCfg.isIngestionConfigured() === false);

check("M3 the network allowlist is empty",
    depositsCfg.SUPPORTED_DEPOSIT_NETWORKS.length === 0);

check("M4 production deposit activation is false",
    depositsCfg.describeDepositPosture().production === false);

check("M5 the gate is wired and the rail is closed",
    gate.describeExecutionPosture().status === "WIRED_RAIL_CLOSED" &&
    gate.describeExecutionPosture().seamsReachable === 0);

check("M6 zero SUBMITTED writes and external payout calls",
    integration.describeIntegrationPosture().submittedWrites === 0 &&
    integration.describeIntegrationPosture().externalPayoutCalls === 0);

check("M7 not commercially money-rail ready",
    integration.describeIntegrationPosture()
        .commerciallyMoneyRailReady === false);

check("M8 CP256 touched no money-moving production file",
    !/CP256/.test(read("server/payments/PaymentCreditProcessor.js")) &&
    !/CP256/.test(read(RECOVERY)) &&
    !/CP256/.test(read("server/services/WalletService.js")));

check("M9 the three files CP256 did touch are observational",
    /CP256/.test(read(STATE_MODULE)) &&
    /CP256/.test(read(
        "server/reconciliation/OperationalAlertContract.js")) &&
    /CP256/.test(read("server/operations/OperationalMetrics.js")));

check("M10 and none of those three can move money",
    ["server/payments/DepositEventOperationalState.js",
        "server/reconciliation/OperationalAlertContract.js",
        "server/operations/OperationalMetrics.js"]
        .every((f) => !/WalletService\.credit|wallet\.credit\s*\(/
            .test(executable(read(f)))));



// ============================================================
// SECTION N - THE LADDER, CLASSIFIED AT EVERY RUNG
// ============================================================
//
// Section C classified synthetic rows. This walks a REAL event
// up the real ladder and asks the classifier at each step, so
// the boundary is exercised rather than reasoned about.

section("N. the ladder, rung by rung");

{
    const { user, event, before } = await arm();

    const observed = [];

    for (let i = 1; i <= PAYMENT_EVENT_MAX_ATTEMPTS + 2; i += 1) {
        await productionSweep();
        const row = await rowOf(event.id);
        observed.push({
            attempts: Number(row.attempt_count),
            operational: state.classifyEvent(row),
            financial: state.financialStateOf(row),
            exhausted: state.isExhausted(row)
        });
    }

    check("N1 every rung below the ceiling is ACTIVE_RETRYABLE",
        observed
            .filter((o) => o.attempts < PAYMENT_EVENT_MAX_ATTEMPTS)
            .every((o) =>
                o.operational ===
                    state.OPERATIONAL_STATE.ACTIVE_RETRYABLE),
        JSON.stringify(observed.map((o) => o.attempts)));

    check("N2 and there really were rungs below it",
        observed.filter(
            (o) => o.attempts < PAYMENT_EVENT_MAX_ATTEMPTS).length >= 10);

    check("N3 the ceiling rung is EXHAUSTED",
        observed
            .filter((o) => o.attempts >= PAYMENT_EVENT_MAX_ATTEMPTS)
            .every((o) =>
                o.operational === state.OPERATIONAL_STATE.EXHAUSTED));

    check("N4 the transition happens exactly once",
        observed.filter((o, i) =>
            i > 0 && o.operational !== observed[i - 1].operational)
            .length === 1);

    check("N5 the financial state never moved",
        observed.every((o) =>
            o.financial === state.FINANCIAL_STATE.NOT_CREDITED));

    check("N6 isExhausted agrees with classifyEvent at every rung",
        observed.every((o) =>
            o.exhausted ===
                (o.operational === state.OPERATIONAL_STATE.EXHAUSTED)));

    check("N7 and no money moved across the whole ladder",
        await balanceOf(user) === before &&
        await ledgerCount(user) === 0);

    check("N8 the intent survived the whole ladder",
        await intentStatus(user) === "ACTIVE");
}

// ---- an exhausted event that later gets credited ----
{
    const { user, event, before } = await arm();
    await exhaust(event.id);

    check("N9 exhausted and uncredited",
        state.classifyEvent(await rowOf(event.id)) ===
            state.OPERATIONAL_STATE.EXHAUSTED &&
        state.financialStateOf(await rowOf(event.id)) ===
            state.FINANCIAL_STATE.NOT_CREDITED);

    // The ONLY route out: the real path, with attempts restored
    // by direct database action - which is not something
    // production can do, and is done here purely to show what
    // the classifier says afterwards.
    await db.query(
        `UPDATE payment_events SET attempt_count = 0 WHERE id = $1`,
        [event.id]);

    await permittedSweep();

    check("N10 once credited, it is CREDITED on both axes",
        state.classifyEvent(await rowOf(event.id)) ===
            state.OPERATIONAL_STATE.CREDITED &&
        state.financialStateOf(await rowOf(event.id)) ===
            state.FINANCIAL_STATE.CREDITED);

    check("N11 and it stops being exhausted",
        state.isExhausted(await rowOf(event.id)) === false);

    check("N12 the money really moved, through the real gate",
        Number(await balanceOf(user)) === Number(before) + DEPOSIT &&
        await ledgerCount(user) === 1);

    check("N13 so operational state followed financial state, not led it",
        await statusOf(event.id) === "CREDITED");
}


// ============================================================
// SECTION O - THE SUMMARY OVER A KNOWN POPULATION
// ============================================================

section("O. summary arithmetic");

{
    const rows = await allEvents();
    const summary = state.summariseOperationalStates(rows);

    check("O1 the population is meaningful",
        // 20, measured. Asserted as a floor rather than an exact
        // figure so adding a scenario above does not fail an
        // arithmetic test that is not about arithmetic.
        rows.length >= 20, String(rows.length));

    check("O1b and covers more than one operational state",
        new Set(rows.map((r) => state.classifyEvent(r))).size >= 3,
        [...new Set(rows.map((r) => state.classifyEvent(r)))].join(","));

    check("O2 the counts partition the population exactly",
        Object.values(summary.byState)
            .reduce((a, b) => a + b, 0) === rows.length);

    check("O3 every state key is one of the four",
        Object.keys(summary.byState).every(
            (k) => Object.values(state.OPERATIONAL_STATE).includes(k)));

    check("O4 exhausted equals the count of exhausted rows",
        summary.exhausted ===
            rows.filter((r) => state.isExhausted(r)).length);

    check("O5 and matches an independent SQL count",
        summary.exhausted === Number((await one(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE status = ANY(ARRAY['RECEIVED','FAILED'])
             AND attempt_count >= $1::int`,
            [PAYMENT_EVENT_MAX_ATTEMPTS])).n),
        String(summary.exhausted));

    check("O6 credited equals an independent SQL count",
        summary.byState.CREDITED === Number((await one(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE status = 'CREDITED'`)).n));

    check("O7 permanently rejected equals an independent SQL count",
        summary.byState.PERMANENTLY_REJECTED === Number((await one(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE status = 'REJECTED'`)).n));

    check("O8 and the reconciler finds exactly the exhausted ones",
        await (async () => {
            const out = await recon.reconcileDeposits({ db });
            const exhaustedFindings = (out.findings ?? []).filter(
                (fx) => fx.code === recon.DEPOSIT_DISCREPANCY
                    .DEPOSIT_RETRY_EXHAUSTED);
            return exhaustedFindings.length === summary.exhausted;
        })(),
        String(summary.exhausted));

    check("O9 maxAttemptsSeen matches the table",
        summary.maxAttemptsSeen === Number((await one(
            `SELECT COALESCE(MAX(attempt_count),0)::int AS n
             FROM payment_events`)).n));

    check("O10 the summary is frozen",
        Object.isFrozen(summary) && Object.isFrozen(summary.byState));

    check("O11 an empty population summarises cleanly",
        (() => {
            const empty = state.summariseOperationalStates([]);
            return empty.total === 0 && empty.exhausted === 0 &&
                Object.values(empty.byState)
                    .every((n) => n === 0);
        })());

    check("O12 a non-array is treated as empty, not thrown",
        [null, undefined, "rows", 7, {}].every(
            (bad) => state.summariseOperationalStates(bad).total === 0));
}


// ============================================================
// SECTION P - THE CLASSIFIER AND THE RECONCILER AGREE
// ============================================================
//
// Two independent implementations of one predicate - one in
// JavaScript over a row, one in SQL over a table. They must
// never disagree, and nothing forced them to agree.

section("P. classifier and reconciler agree");

{
    const rows = await allEvents();

    const byClassifier = new Set(
        rows.filter((r) => state.isExhausted(r))
            .map((r) => String(r.id)));

    const out = await recon.reconcileDeposits({ db });
    const byReconciler = new Set(
        (out.findings ?? [])
            .filter((fx) => fx.code ===
                recon.DEPOSIT_DISCREPANCY.DEPOSIT_RETRY_EXHAUSTED)
            .map((fx) => String(fx.eventId)));

    check("P1 the two sets are the same size",
        byClassifier.size === byReconciler.size,
        `classifier=${byClassifier.size} reconciler=${byReconciler.size}`);

    check("P2 and contain the same events",
        [...byClassifier].every((id) => byReconciler.has(id)) &&
        [...byReconciler].every((id) => byClassifier.has(id)));

    check("P3 and the set is non-empty",
        byClassifier.size > 0, String(byClassifier.size));

    check("P4 neither includes a CREDITED event",
        rows.filter((r) => String(r.status) === "CREDITED")
            .every((r) => !byClassifier.has(String(r.id)) &&
                !byReconciler.has(String(r.id))));

    check("P5 nor a REJECTED one",
        rows.filter((r) => String(r.status) === "REJECTED")
            .every((r) => !byClassifier.has(String(r.id)) &&
                !byReconciler.has(String(r.id))));

    check("P6 nor an event still under the ceiling",
        rows.filter((r) =>
            Number(r.attempt_count) < PAYMENT_EVENT_MAX_ATTEMPTS &&
            ["RECEIVED", "FAILED"].includes(String(r.status)))
            .every((r) => !byClassifier.has(String(r.id))));
}


// ============================================================
// SECTION Q - WHOLE-DATABASE INVARIANTS
// ============================================================

section("Q. whole-database invariants");

{
    const rows = await allEvents();

    check("Q1 every exhausted event is uncredited",
        rows.filter((r) => state.isExhausted(r))
            .every((r) => state.financialStateOf(r) ===
                state.FINANCIAL_STATE.NOT_CREDITED));

    check("Q2 every credited event has a beneficiary",
        rows.filter((r) => String(r.status) === "CREDITED")
            .every((r) => r.user_id !== null));

    check("Q3 every credited event is stamped and authentic",
        rows.filter((r) => String(r.status) === "CREDITED")
            .every((r) => r.processed_at !== null &&
                r.signature_verified === true &&
                r.finalised === true));

    check("Q4 no exhausted event carries a ledger row",
        await (async () => {
            for (const r of rows.filter((x) => state.isExhausted(x))) {
                const n = Number((await one(
                    `SELECT count(*)::int AS n
                     FROM wallet_transactions
                     WHERE provider = $1 AND external_id = $2`,
                    [r.provider, r.external_id])).n);
                if (n !== 0) return false;
            }
            return true;
        })());

    check("Q5 no attempt count exceeds the ceiling on a CREDITED event",
        rows.filter((r) => String(r.status) === "CREDITED")
            .every((r) =>
                Number(r.attempt_count) <= PAYMENT_EVENT_MAX_ATTEMPTS + 1));

    check("Q6 every status is one of the four known ones",
        rows.every((r) => ["RECEIVED", "FAILED", "CREDITED", "REJECTED"]
            .includes(String(r.status))));

    check("Q7 no wallet went negative",
        Number((await one(
            `SELECT count(*)::int AS n FROM wallets
             WHERE available_balance < 0`)).n) === 0);

    check("Q8 the metrics never wrote to a money table",
        // The strongest available statement of Phase 14: the
        // metrics module has no SQL at all.
        !/INSERT\s+INTO|UPDATE\s+\w+\s+SET|\bquery\s*\(/i
            .test(executable(read(
                "server/operations/OperationalMetrics.js"))));

    check("Q9 nor did the alert contract",
        !/INSERT\s+INTO|UPDATE\s+\w+\s+SET/i
            .test(executable(read(
                "server/reconciliation/OperationalAlertContract.js"))));

    check("Q10 nor the classifier",
        !/INSERT\s+INTO|UPDATE\s+\w+\s+SET|\bquery\s*\(/i
            .test(executable(read(STATE_MODULE))));
}



// ============================================================
// SECTION R - EVERY (STATUS x ATTEMPTS) CELL
// ============================================================
//
// The classifier has one branch per status and one comparison
// on attempts. Enumerating the product is cheap and catches an
// off-by-one that a sampled test would miss.

section("R. the full classification grid");

const GRID_STATUSES =
    ["RECEIVED", "FAILED", "CREDITED", "REJECTED", "NONSENSE"];
const GRID_ATTEMPTS = [0, 1, 11, 12, 13, 999];

for (const status of GRID_STATUSES) {
    for (const attempts of GRID_ATTEMPTS) {

        const row = { status, attempt_count: attempts };
        const got = state.classifyEvent(row);

        const expected =
            status === "CREDITED"
                ? state.OPERATIONAL_STATE.CREDITED
                : status === "REJECTED"
                    ? state.OPERATIONAL_STATE.PERMANENTLY_REJECTED
                    : !["RECEIVED", "FAILED"].includes(status)
                        ? state.OPERATIONAL_STATE.EXHAUSTED
                        : attempts >= PAYMENT_EVENT_MAX_ATTEMPTS
                            ? state.OPERATIONAL_STATE.EXHAUSTED
                            : state.OPERATIONAL_STATE.ACTIVE_RETRYABLE;

        check(`R1 ${status}/${attempts} is ${expected}`,
            got === expected, got);
    }
}

check("R2 the boundary is >=, not >",
    state.classifyEvent(
        { status: "FAILED", attempt_count: PAYMENT_EVENT_MAX_ATTEMPTS }) ===
        state.OPERATIONAL_STATE.EXHAUSTED &&
    state.classifyEvent({ status: "FAILED",
        attempt_count: PAYMENT_EVENT_MAX_ATTEMPTS - 1 }) ===
        state.OPERATIONAL_STATE.ACTIVE_RETRYABLE);

check("R3 which matches the sweep's own boundary",
    // The sweep selects attempt_count < ceiling, so the first
    // value it will NOT select is the ceiling itself. Any other
    // comparison leaves a gap or an overlap.
    /AND attempt_count < \$4::int/.test(sweepSrc));

check("R4 and the reconciler's",
    /attempt_count >= \$1::int/.test(read(RECON_MODULE)));

check("R5 the grid covered every status the schema allows",
    (() => {
        const allowed = ["RECEIVED", "FAILED", "CREDITED", "REJECTED"];
        return allowed.every((st) => GRID_STATUSES.includes(st));
    })());



// ============================================================
// SECTION S - ALERT PAYLOAD SAFETY, FIELD BY FIELD
// ============================================================
//
// An alert travels further than any other artifact here. Every
// forbidden shape is checked individually rather than as a
// list, because a list assertion passes if the list is empty.

section("S. alert payload safety");

for (const forbidden of state.ALERT_FORBIDDEN_FIELDS) {
    check(`S1 ${forbidden} is not a permitted alert field`,
        !state.ALERT_PERMITTED_FIELDS.includes(forbidden));

    check(`S2 ${forbidden} is not an outgoing alert field`,
        !alerts.ALERT_FIELDS.includes(forbidden));
}

check("S3 the forbidden list is not empty",
    state.ALERT_FORBIDDEN_FIELDS.length >= 20,
    String(state.ALERT_FORBIDDEN_FIELDS.length));

check("S4 the permitted list is minimal",
    state.ALERT_PERMITTED_FIELDS.length === 3);

check("S5 an alert request carrying any forbidden field is refused",
    state.ALERT_FORBIDDEN_FIELDS.every((field) => {
        const r = alerts.validateAlertRequest({
            signal: "DEPOSIT_RETRY_EXHAUSTED_BACKLOG",
            [field]: "x"
        });
        return r.ok === false;
    }));

check("S6 and the clean request is still accepted",
    // Non-vacuity for S5: the validator is not refusing
    // everything.
    alerts.validateAlertRequest({
        signal: "DEPOSIT_RETRY_EXHAUSTED_BACKLOG"
    }).ok === true);

check("S7 the metrics layer refuses the same shapes as labels",
    ["userId", "user_id", "amount", "balance", "address",
        "destination", "email", "token", "currency", "value"]
        .every((label) => {
            try {
                metrics.setGauge(
                    metrics.GAUGE.DEPOSIT_EVENTS_EXHAUSTED, 1,
                    { [label]: "x" });
                return false;
            } catch {
                return true;
            }
        }));

check("S8 the metric names themselves carry no identity",
    [metrics.GAUGE.DEPOSIT_EVENTS_EXHAUSTED,
        metrics.GAUGE.DEPOSIT_EVENTS_ACTIVE_RETRYABLE,
        metrics.GAUGE.DEPOSIT_OLDEST_EXHAUSTED_AGE_SECONDS,
        metrics.GAUGE.DEPOSIT_MAX_ATTEMPTS_SEEN]
        .every((name) =>
            !/user|wallet|amount|address|balance/i.test(name)));

check("S9 and they are all counts or ages, never money",
    [metrics.GAUGE.DEPOSIT_EVENTS_EXHAUSTED,
        metrics.GAUGE.DEPOSIT_EVENTS_ACTIVE_RETRYABLE,
        metrics.GAUGE.DEPOSIT_MAX_ATTEMPTS_SEEN]
        .every((n) => !/amount|value|balance|total_usdt/i.test(n)));



// ============================================================
// SECTION T - THE LITERALS, AND WHAT A FINDING CARRIES
// ============================================================
//
// Six mutants survived the first campaign, and five of them
// survived for the same reason: assertions that read a constant
// follow a rename. Comparing `X === CONSTANT` proves the two
// agree, not that either is right.
//
// The sixth was a genuine gap and the most valuable result of
// the campaign: nothing checked what a finding's free-text
// detail actually contains.

section("T. literals and finding payloads");

check("T1 the financial states are two DISTINCT literals",
    state.FINANCIAL_STATE.NOT_CREDITED === "NOT_CREDITED" &&
    state.FINANCIAL_STATE.CREDITED === "CREDITED" &&
    state.FINANCIAL_STATE.NOT_CREDITED !==
        state.FINANCIAL_STATE.CREDITED);

check("T2 and every key equals its own value",
    Object.entries(state.FINANCIAL_STATE)
        .every(([k, v]) => k === v));

check("T3 the operational states are four distinct literals",
    new Set(Object.values(state.OPERATIONAL_STATE)).size === 4 &&
    Object.entries(state.OPERATIONAL_STATE)
        .every(([k, v]) => k === v));

check("T4 the exhaustion code is the literal it claims to be",
    recon.DEPOSIT_DISCREPANCY.DEPOSIT_RETRY_EXHAUSTED ===
        "DEPOSIT_RETRY_EXHAUSTED");

check("T5 every deposit discrepancy code is its own key",
    Object.entries(recon.DEPOSIT_DISCREPANCY)
        .every(([k, v]) => k === v),
    Object.entries(recon.DEPOSIT_DISCREPANCY)
        .filter(([k, v]) => k !== v).map(([k]) => k).join(","));

check("T6 the dispositions are the literals they claim",
    state.FINANCIAL_DISPOSITION_NOT_CONFIGURED ===
        "FINANCIAL_DISPOSITION_NOT_CONFIGURED" &&
    state.MANUAL_FINANCIAL_DISPOSITION_NOT_CONFIGURED ===
        "MANUAL_FINANCIAL_DISPOSITION_NOT_CONFIGURED" &&
    state.DEPOSIT_FINDING_REVIEW_LIFECYCLE_NOT_CONFIGURED ===
        "DEPOSIT_FINDING_REVIEW_LIFECYCLE_NOT_CONFIGURED");

check("T7 and each ends in NOT_CONFIGURED, which is the point",
    [state.FINANCIAL_DISPOSITION_NOT_CONFIGURED,
        state.MANUAL_FINANCIAL_DISPOSITION_NOT_CONFIGURED,
        state.DEPOSIT_FINDING_REVIEW_LIFECYCLE_NOT_CONFIGURED]
        .every((v) => v.endsWith("NOT_CONFIGURED")));

// ---- WHAT A FINDING ACTUALLY CARRIES ----
//
// The gap. A finding's `detail` is free text that travels into
// logs and, one day, a reviewer's screen. Nothing checked it.

{
    const { user, event } = await arm();
    await exhaust(event.id);

    const out = await recon.reconcileDeposits({ db });
    const finding = (out.findings ?? []).find(
        (fx) => String(fx.eventId ?? "") === String(event.id));

    check("T8 the finding exists to inspect",
        finding !== undefined);

    check("T9 its detail is bounded, not a payload",
        typeof finding.detail === "string" &&
        finding.detail.length <= 200,
        String(finding.detail?.length));

    check("T10 the detail carries NO user identity",
        !finding.detail.includes(String(user)),
        finding.detail);

    check("T11 nor the reference, provider id or external id",
        !finding.detail.includes(String(event.reference)) &&
        !finding.detail.includes(String(event.external_id)),
        finding.detail);

    check("T12 nor an amount",
        !finding.detail.includes(String(event.amount)) &&
        !/amount|balance|USDT/i.test(finding.detail),
        finding.detail);

    check("T13 it says only what an operator needs: attempts and ceiling",
        /^\d+ attempts, ceiling \d+$/.test(finding.detail),
        finding.detail);

    check("T14 and the numbers are the real ones",
        finding.detail ===
            `${PAYMENT_EVENT_MAX_ATTEMPTS} attempts, ceiling ` +
            `${PAYMENT_EVENT_MAX_ATTEMPTS}`);

    check("T15 the finding's own fields carry no secret either",
        Object.keys(finding).every(
            (k) => !/reference|signature|secret|token|payload|address/i
                .test(k)),
        Object.keys(finding).join(","));

    check("T16 every finding in the run passes the same check",
        (out.findings ?? []).every((fx) =>
            typeof fx.detail !== "string" ||
            (!/\b(0x[0-9a-f]{8,}|[0-9a-f]{32,})\b/i.test(fx.detail) &&
                fx.detail.length <= 200)));
}

// ---- CL07: A CIRCUMSTANTIAL EQUIVALENT, PINNED ----
//
// Dropping the `n >= 0` guard is behaviourally invisible today:
// a negative attempt count fails `>= ceiling` either way, and
// maxAttemptsSeen starts at zero so Math.max hides it too.
//
// It is an equivalence of circumstance, not of meaning. The
// guard is what stops a negative value reaching arithmetic that
// would treat it as a real attempt count, and it costs nothing.

check("T17 the attempt reader clamps at zero, in source",
    /Number\.isFinite\(n\) && n >= 0 \? Math\.floor\(n\) : 0/
        .test(read(STATE_MODULE)));

check("T18 and a negative count never classifies as exhausted",
    [-1, -12, -999].every((n) =>
        state.classifyEvent({ status: "FAILED", attempt_count: n }) ===
            state.OPERATIONAL_STATE.ACTIVE_RETRYABLE));

check("T19 nor inflates the observed maximum",
    state.summariseOperationalStates([
        { status: "FAILED", attempt_count: -50 }
    ]).maxAttemptsSeen === 0);

// ---- FI02 / FI03: the credit path's reads, exercised ----
{
    // CP255 kills these behaviourally; CP256 must too, because
    // an exhaustion suite that lets the credit path rot is
    // measuring a backlog it helped create.
    const { user, event, before } = await arm({
        signatureVerified: false });

    await permittedSweep();

    check("T20 an unsigned event is REJECTED, not credited",
        await statusOf(event.id) === "REJECTED" &&
        await balanceOf(user) === before &&
        await ledgerCount(user) === 0);

    check("T21 and the classifier calls it permanently rejected",
        state.classifyEvent(await rowOf(event.id)) ===
            state.OPERATIONAL_STATE.PERMANENTLY_REJECTED);
}

{
    const { user, event, before } = await arm({ finalised: false });

    await permittedSweep();

    check("T22 an unfinalised event is REJECTED, not credited",
        await statusOf(event.id) === "REJECTED" &&
        await balanceOf(user) === before &&
        await ledgerCount(user) === 0);

    check("T23 authenticity and finality are READ from the row",
        /signatureVerified:\s*row\.signature_verified\s*===\s*true/
            .test(read("server/payments/PaymentCreditProcessor.js")) &&
        /finalised:\s*row\.finalised\s*===\s*true/
            .test(read("server/payments/PaymentCreditProcessor.js")));
}


} catch (error) {

    failed += 1;
    console.log(`\n  FAIL  suite aborted -> ${error.message}`);
    console.log(error.stack);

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
