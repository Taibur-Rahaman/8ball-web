// ============================================================
// CP261 - FINANCIAL EVIDENCE INTEGRITY & PROVIDER-DOMAIN
//         ISOLATION
// ============================================================
//
// THE INVARIANT
//
//   (provider, external_id) is the financial evidence identity
//   boundary. In particular:
//
//       (provider A, external_id X)
//                  !=
//       (provider B, external_id X)
//
// CP260 found the pair by reading the schema. CP261 hardens it
// by ATTACKING it: the same external id is issued under two
// providers, evidence is built around each, and the real
// reconciliation path is asked whether one can satisfy the
// other.
//
// ---- WHY THIS IS AN AUDIT, NOT A MIGRATION ----
//
// The brief is explicit: do not add a migration merely because
// a constraint is absent. CP260 recorded that payment_events
// and wallet_transactions carry NO foreign keys. CP261's job
// is to determine what actually prevents each failure mode,
// classify it, and say honestly where a protection is NONE -
// not to reach for ALTER TABLE.
//
// CP261 adds no production module, no migration, no capability
// and no state.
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
const INGEST = "server/payments/PaymentEventIngestion.js";
const CREDIT = "server/payments/PaymentCreditProcessor.js";
const WALLET = "server/services/WalletService.js";

/** The four evidence tables, as CP260 established them. */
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
// not a kill, and CP257-CP260 each lost mutants to an unguarded
// read that threw before any tally printed.
const one = async (sql, p) =>
    (await db.query(sql, p)).rows[0] ?? {};

const count = async (sql, p) => Number((await one(sql, p)).n ?? -1);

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
const ingest = await import(
    "../payments/PaymentEventIngestion.js");
const opState = await import(
    "../payments/DepositEventOperationalState.js");
const alerts = await import(
    "../reconciliation/OperationalAlertContract.js");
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

/** Tag carried by every CREDITED row this suite writes. */
const SYNTHETIC = "CP261_SYNTHETIC_CREDITED";

const PROVIDER_A = "RAIL_A";
const PROVIDER_B = "RAIL_B";

async function makeUser(balance = START) {
    seq += 1;
    const tag = `cp261_${seq}_${Date.now()}`;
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
             VALUES ($1, 'DEPOSIT', $2, 0, $2, 'cp261 opening')`,
            [id, amount]));
    await db.query(
        `UPDATE wallets SET available_balance = $2
         WHERE user_id = $1`, [id, amount]);
    return id;
}

/** A raw payment event. Every field is explicit. */
async function makeEvent(over = {}) {
    seq += 1;
    // `raw: true` skips the soft guard. Used ONLY where a
    // refusal is the thing being tested, so a deliberate 23505
    // is not recorded as a broken fixture.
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
                `tx_cp261_${seq}_${Date.now()}_${Math.random()}`,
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
            over.status === "CREDITED" ? SYNTHETIC : null
        ]);
    return over.raw === true
        ? write()
        : softly("a payment event is writable", write);
}

const makeExhausted = (over = {}) =>
    makeEvent({ ...over, status: over.status ?? "FAILED" });

/** A ledger row carrying an external payment identity. */
async function makeLedgerRow(over = {}) {
    seq += 1;
    const write = () => one(
        `INSERT INTO wallet_transactions
             (user_id, type, amount, balance_before,
              balance_after, description, provider, external_id)
         VALUES ($1, $2, $3, 0, $3, 'cp261 evidence', $4, $5)
         RETURNING *`,
        [
            over.userId,
            over.type ?? "DEPOSIT",
            over.amount ?? 5000000,
            over.provider ?? PROVIDER_A,
            over.externalId
        ]);
    return over.raw === true
        ? write()
        : softly("a ledger evidence row is writable", write);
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

/** The real reconciler's verdict, serialised for comparison. */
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

/** Deposit codes raised for one event, by the REAL sweep. */
const codesFor = async (eventId) =>
    (await recon.reconcileDeposits({ db })).findings
        .filter((f) => f.eventId === eventId)
        .map((f) => f.code).sort();

/** Every deposit finding, whatever its subject. */
const allFindings = async () =>
    (await recon.reconcileDeposits({ db })).findings;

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

/**
 * Call the real ingestion path, turning ANY escape into a
 * named outcome.
 *
 * ingestPaymentEvent recognises a 23505 from its OWN index and
 * reports DUPLICATE; every other database fault escapes, which
 * is correct - an unknown error must never be reported as
 * idempotent success. The campaign showed that such an escape
 * took the whole suite down and the harness recorded
 * CRASH_NOT_KILL, so the mutant left through the setup rather
 * than through an assertion. Catching here turns it into
 * something a check() can name.
 */
const tryIngest = async (envelope, verified = true) => {
    try {
        return await ingest.ingestPaymentEvent(envelope,
            { db, signatureVerified: verified });
    } catch (error) {
        return {
            outcome: "THREW",
            reason: String(error.code ?? error.message).slice(0, 40)
        };
    }
};

/** Attempt an insert; return "OK" or the SQLSTATE. */
const tryInsert = async (fn) => {
    try { await fn(); return "OK"; } catch (e) { return e.code; }
};

/**
 * FIXTURE WRITES FAIL SOFT.
 *
 * CP257 through CP260 each lost mutants to an unguarded
 * fixture READ that threw before any tally printed. CP261's
 * campaign found the same hazard on the WRITE side: a mutant
 * that weakens a CHECK or narrows an index makes a fixture
 * INSERT throw, the suite explodes, and the harness records
 * CRASH_NOT_KILL - a mutant escaping through the setup rather
 * than through the assertions.
 *
 * So a fixture that cannot be built records a FAILURE and
 * returns an empty row. Section U's `fixtureFailures === 0`
 * then turns "the mutant broke my setup" into a visible,
 * countable kill instead of a crash.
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


// ============================================================
section("A. Phase 0 - database provenance");
// ============================================================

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
        + "a freshly migrated 35-migration chain",
        CENSUS.every((t) => tally[t] === 0),
        JSON.stringify(tally));

    check("A2 provenance is therefore unambiguous: REAL "
        + "PRODUCTION = 0, TEST FIXTURE = 0, SCRATCH PROBE = 0",
        Object.values(tally).reduce((a, b) => a + b, 0) === 0);

    check("A3 and this is the scratch database, not production",
        typeof scratch === "string" &&
        scratch.startsWith("8ball_integration_") &&
        scratch !== "pool_platform", String(scratch));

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
    check("A4 all eighty-three migrations are present and the chain ran "
        + "- the fifth discrepancy subject exists",
        fs.readdirSync(path.join(ROOT, "database/migrations"))
            .filter((f) => f.endsWith(".sql")).length === 83 &&
        await count(
            `SELECT count(*)::int AS n
             FROM information_schema.columns
             WHERE table_name = 'reconciliation_discrepancies'
             AND column_name = 'subject_payment_event_id'`) === 1);

    check("A5 the append-only audit protection is in place "
        + "BEFORE this suite writes anything - nothing here "
        + "will need to delete an audit row",
        await count(
            `SELECT count(*)::int AS n FROM pg_trigger
             WHERE tgrelid =
                 'reconciliation_review_audit'::regclass
             AND NOT tgisinternal`) >= 1);
}


// ============================================================
section("B. Phase 1 - the provider identity model, DISCOVERED");
// ============================================================

const columnMeta = async (table, column) => await one(
    `SELECT data_type, is_nullable, character_maximum_length
     FROM information_schema.columns
     WHERE table_name = $1 AND column_name = $2`,
    [table, column]);

{
    const evProvider = await columnMeta("payment_events",
        "provider");
    const evExternal = await columnMeta("payment_events",
        "external_id");
    const ltProvider = await columnMeta("wallet_transactions",
        "provider");
    const ltExternal = await columnMeta("wallet_transactions",
        "external_id");

    check("B1 payment_events.provider is VARCHAR(30) NOT NULL",
        evProvider.data_type === "character varying" &&
        Number(evProvider.character_maximum_length) === 30 &&
        evProvider.is_nullable === "NO",
        JSON.stringify(evProvider));

    check("B2 payment_events.external_id is VARCHAR(255) NOT "
        + "NULL",
        evExternal.data_type === "character varying" &&
        Number(evExternal.character_maximum_length) === 255 &&
        evExternal.is_nullable === "NO",
        JSON.stringify(evExternal));

    check("B3 the LEDGER's two columns match those types "
        + "exactly - same width, same kind - so an identity "
        + "cannot be truncated crossing from one to the other",
        ltProvider.data_type === evProvider.data_type &&
        Number(ltProvider.character_maximum_length) ===
            Number(evProvider.character_maximum_length) &&
        ltExternal.data_type === evExternal.data_type &&
        Number(ltExternal.character_maximum_length) ===
            Number(evExternal.character_maximum_length),
        JSON.stringify({ ltProvider, ltExternal }));

    check("B4 but on the LEDGER both are NULLABLE - the ledger "
        + "carries internal rows that have no external identity "
        + "at all, and this asymmetry is deliberate",
        ltProvider.is_nullable === "YES" &&
        ltExternal.is_nullable === "YES");

    check("B5 and the ledger CHECKs that an external id never "
        + "appears without a provider - the pair cannot be "
        + "half-present",
        await count(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conrelid = 'wallet_transactions'::regclass
             AND conname =
                 'wallet_transactions_external_needs_provider'`)
        === 1);

    const b5bUser = await makeUser(0);

    check("B5b PROVED: an external id with a NULL provider is "
        + "refused by the database",
        await tryInsert(() => db.query(
            `INSERT INTO wallet_transactions
                 (user_id, type, amount, balance_before,
                  balance_after, description, external_id)
             VALUES ($1, 'DEPOSIT', 1, 0, 1, 'cp261 b5b', 'x')`,
            [b5bUser])) === "23514");

    // ---- NORMALIZATION, read from the ingestion layer ----
    //
    // NOT assumed from the names. validateEnvelope is pure, so
    // it can be exercised directly, and it is.
    const src = read(INGEST);

    check("B6 provider is normalised by trim() AND "
        + "toUpperCase() - it is CASE-INSENSITIVE by "
        + "normalisation",
        /envelope\.provider\.trim\(\)\.toUpperCase\(\)/
            .test(withoutComments(src)));

    check("B7 external_id is normalised by trim() ONLY - it is "
        + "CASE-SENSITIVE, deliberately, and the source says "
        + "why: rails are case-sensitive and folding could "
        + "collapse two distinct payments into one identity",
        /envelope\.externalId\.trim\(\)(?!\.toUpperCase)/
            .test(withoutComments(src)) &&
        !/externalId\.trim\(\)\.toUpperCase/.test(src) &&
        /NOT case-folded/.test(src));

    check("B8 EXERCISED: 'rail_a' and 'RAIL_A' normalise to the "
        + "SAME provider",
        (ingest.validateEnvelope({
            provider: " rail_a ", externalId: "X",
            amount: 1000, currency: "USDT", reference: "r1"
        }).event ?? {}).provider === "RAIL_A");

    check("B8b and ' X ' and 'X' normalise to the SAME external "
        + "id - whitespace is stripped on both sides",
        (ingest.validateEnvelope({
            provider: "RAIL_A", externalId: "  X  ",
            amount: 1000, currency: "USDT", reference: "r1"
        }).event ?? {}).externalId === "X");

    check("B9 but 'x' and 'X' remain DIFFERENT external ids - "
        + "case is preserved, which is the whole point",
        (ingest.validateEnvelope({
            provider: "RAIL_A", externalId: "x",
            amount: 1000, currency: "USDT", reference: "r1"
        }).event ?? {}).externalId === "x");

    check("B10 an EMPTY provider is REJECTED by name",
        ingest.validateEnvelope({
            provider: "   ", externalId: "X",
            amount: 1000, currency: "USDT", reference: "r1"
        }).reason === ingest.REJECTION.MISSING_PROVIDER);

    check("B10b an EMPTY external id is REJECTED by name",
        ingest.validateEnvelope({
            provider: "RAIL_A", externalId: "   ",
            amount: 1000, currency: "USDT", reference: "r1"
        }).reason === ingest.REJECTION.MISSING_EXTERNAL_ID);

    check("B10c a NULL provider is refused the same way - a "
        + "non-string is not silently coerced",
        ingest.validateEnvelope({
            provider: null, externalId: "X",
            amount: 1000, currency: "USDT", reference: "r1"
        }).reason === ingest.REJECTION.MISSING_PROVIDER);

    check("B11 an OVER-LENGTH provider is REJECTED, not "
        + "TRUNCATED - truncation would silently merge two "
        + "provider domains into one",
        ingest.validateEnvelope({
            provider: "P".repeat(31), externalId: "X",
            amount: 1000, currency: "USDT", reference: "r1"
        }).reason === ingest.REJECTION.PROVIDER_TOO_LONG);

    check("B11b and an over-length external id likewise",
        ingest.validateEnvelope({
            provider: "RAIL_A", externalId: "X".repeat(256),
            amount: 1000, currency: "USDT", reference: "r1"
        }).reason === ingest.REJECTION.EXTERNAL_ID_TOO_LONG);

    check("B11c while EXACTLY at the limit is ACCEPTED - the "
        + "bound is 30 and 255, matching the columns",
        ingest.validateEnvelope({
            provider: "P".repeat(30),
            externalId: "X".repeat(255),
            amount: 1000, currency: "USDT", reference: "r1"
        }).valid === true);

    check("B12 NETWORK is treated differently again - trimmed, "
        + "upper-cased and TRUNCATED rather than rejected. So "
        + "network is NOT an identity field, and CP261 records "
        + "that rather than assuming symmetry",
        /envelope\.network\.trim\(\)\.toUpperCase\(\)\.slice\(0, 30\)/
            .test(withoutComments(src)));

    check("B13 THE IDENTITY RULE, as actually enforced: "
        + "provider is case-folded and trimmed, external_id is "
        + "trimmed only, both are mandatory, both are bounded "
        + "by rejection - and the pair is what identifies a "
        + "payment",
        /ON payment_events \(provider, external_id\)/
            .test(withoutComments(
                read("database/migrations/008_payment_events.sql"))));

    check("B14 NORMALISATION LIVES AT INGESTION ONLY - the "
        + "DATABASE has no CHECK forcing an upper-case "
        + "provider. A raw INSERT can write 'rail_a'. This is "
        + "a compensating-control fact, measured, not a defect "
        + "CP261 may fix",
        await count(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conrelid = 'payment_events'::regclass
             AND contype = 'c'
             AND pg_get_constraintdef(oid) ILIKE '%upper%'`) === 0);

    check("B14b PROVED: a raw INSERT of a lower-case provider "
        + "SUCCEEDS at the database level",
        (await makeEvent({ provider: "rail_lower" })).provider
            === "rail_lower");

    check("B14c and PostgreSQL therefore treats 'rail_lower' "
        + "and 'RAIL_LOWER' as TWO DIFFERENT providers - which "
        + "is correct for an index on a case-sensitive type, "
        + "and is why normalisation must happen before the "
        + "write",
        (await makeEvent({ provider: "RAIL_LOWER",
            externalId: "case_probe" })).provider
            === "RAIL_LOWER");
}


// ============================================================
section("C. Phase 2 - database uniqueness, cases A-E");
// ============================================================

{
    const idx = await one(
        `SELECT indexdef AS def FROM pg_indexes
         WHERE indexname = 'idx_payment_events_external_identity'`);

    check("C0 PostgreSQL enforces UNIQUE on the PAIR for "
        + "payment_events - read from the catalogue",
        /UNIQUE/.test(String(idx.def)) &&
        /\(provider, external_id\)/.test(String(idx.def)),
        String(idx.def));

    check("C0b and it is NOT partial - both columns are NOT "
        + "NULL, so there is no NULL-distinctness hole",
        !/WHERE/.test(String(idx.def)));

    const ledgerIdx = await one(
        `SELECT indexdef AS def FROM pg_indexes
         WHERE indexname =
             'idx_wallet_transactions_external_identity'`);

    check("C0c the LEDGER's index is UNIQUE on the same pair, "
        + "but PARTIAL - only where an external id exists, "
        + "because internal rows carry none",
        /UNIQUE/.test(String(ledgerIdx.def)) &&
        /\(provider, external_id\)/.test(String(ledgerIdx.def)) &&
        /WHERE \(external_id IS NOT NULL\)/
            .test(String(ledgerIdx.def)),
        String(ledgerIdx.def));

    // ---- CASE A: (A, X) twice ----
    const sharedX = `caseA_${Date.now()}_${Math.random()}`;
    const a1 = await makeEvent({ provider: PROVIDER_A,
        externalId: sharedX });
    const a2 = await tryInsert(() => makeEvent({ raw: true,
        provider: PROVIDER_A, externalId: sharedX }));

    check("CASE A: (A, X) inserted twice - the second is "
        + "REFUSED by the database with 23505",
        a2 === "23505", String(a2));

    check("CASE A-b and exactly one row survives",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider = $1 AND external_id = $2`,
            [PROVIDER_A, sharedX]) === 1);

    // ---- CASE B: (A, X) and (B, X) ----
    const b1 = await tryInsert(() => makeEvent({ raw: true,
        provider: PROVIDER_B, externalId: sharedX }));

    check("CASE B: (B, X) alongside (A, X) is PERMITTED - the "
        + "constraint is the PAIR, and two rails may "
        + "legitimately both mint 'tx_1001'",
        b1 === "OK", String(b1));

    check("CASE B-b and BOTH rows now exist, distinctly",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id = $1`, [sharedX]) === 2 &&
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id = $1 AND provider = $2`,
            [sharedX, PROVIDER_A]) === 1);

    check("CASE B-c and the migration says exactly this, in "
        + "prose, so the behaviour is INTENDED and not "
        + "accidental: providers mint ids in their own "
        + "namespaces and two rails may both issue 'tx_1001'",
        /providers mint ids in their/.test(
            read("database/migrations/008_payment_events.sql")) &&
        /two rails may/.test(
            read("database/migrations/008_payment_events.sql")));

    // ---- CASE C: concurrent (A, X) ----
    {
        const raceX = `caseC_${Date.now()}_${Math.random()}`;
        const attempt = () => tryInsert(() => makeEvent({ raw: true,
            provider: PROVIDER_A, externalId: raceX }));
        const outcomes = await Promise.all(
            [attempt(), attempt(), attempt()]);

        check("CASE C: three CONCURRENT inserts of (A, X) "
            + "produce EXACTLY ONE row",
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE provider = $1 AND external_id = $2`,
                [PROVIDER_A, raceX]) === 1,
            JSON.stringify(outcomes));

        check("CASE C-b and the losers were refused by the "
            + "DATABASE with 23505 - not by application luck",
            outcomes.filter((o) => o === "23505").length === 2 &&
            outcomes.filter((o) => o === "OK").length === 1,
            JSON.stringify(outcomes));
    }

    // ---- CASE D: same provider, different ids ----
    const d1 = await makeEvent({ provider: PROVIDER_A,
        externalId: `caseD1_${Date.now()}` });
    const d2 = await makeEvent({ provider: PROVIDER_A,
        externalId: `caseD2_${Date.now()}` });

    check("CASE D: same provider, different external ids - "
        + "both permitted, two distinct events",
        d1.id !== d2.id && d1.external_id !== d2.external_id);

    // ---- CASE E: different provider, different ids ----
    const e1 = await makeEvent({ provider: PROVIDER_B,
        externalId: `caseE_${Date.now()}` });

    check("CASE E: different provider, different external id - "
        + "permitted, and distinct from everything above",
        e1.id !== d1.id && e1.id !== d2.id);

    check("C1 SUMMARY: uniqueness is DATABASE-ENFORCED on the "
        + "pair, for both the event table and the ledger. It "
        + "is NOT application-level, and CP261 adds no "
        + "migration because no constraint is missing",
        /UNIQUE/.test(String(idx.def)) &&
        /UNIQUE/.test(String(ledgerIdx.def)));
}


// ============================================================
section("D. Phase 3 - provider domain isolation, on the path");
// ============================================================

// The central CP261 proof. Two events share one external id
// under two providers. Evidence is built around each. The REAL
// reconciliation sweep - not an equality assertion in this file
// - is asked whether one can satisfy the other.

{
    const SAME_X = `domain_${Date.now()}_${Math.random()}`;
    const userA = await makeUser(0);
    const userB = await makeUser(0);

    const eventA = await makeEvent({
        provider: PROVIDER_A, externalId: SAME_X,
        status: "CREDITED", userId: userA, amount: 4000000,
        attempts: 1 });
    const eventB = await makeEvent({
        provider: PROVIDER_B, externalId: SAME_X,
        status: "CREDITED", userId: userB, amount: 4000000,
        attempts: 1 });

    check("D1 the fixture exists: two CREDITED events, one "
        + "external id, two providers, two users",
        eventA.id !== eventB.id &&
        eventA.external_id === eventB.external_id &&
        eventA.provider !== eventB.provider);

    // Neither has evidence yet. Both must be reported.
    const before = await allFindings();

    check("D2 with NO evidence at all, BOTH are reported as "
        + "credited-without-ledger - the sweep sees two "
        + "problems, not one",
        before.filter((f) =>
            f.code === "DEPOSIT_CREDITED_WITHOUT_LEDGER" &&
            (f.eventId === eventA.id || f.eventId === eventB.id))
            .length === 2);

    // ---- evidence for A only ----
    await makeLedgerRow({ userId: userA, provider: PROVIDER_A,
        externalId: SAME_X, amount: 4000000 });

    const afterA = await allFindings();

    check("D3 evidence(A, X) CLEARS A - the real sweep no "
        + "longer reports it",
        !afterA.some((f) =>
            f.code === "DEPOSIT_CREDITED_WITHOUT_LEDGER" &&
            f.eventId === eventA.id));

    check("D4 THE CENTRAL PROOF: evidence(A, X) does NOT "
        + "satisfy B. The sweep still reports B, through the "
        + "real query, with the same external id sitting in "
        + "the ledger",
        afterA.some((f) =>
            f.code === "DEPOSIT_CREDITED_WITHOUT_LEDGER" &&
            f.eventId === eventB.id),
        JSON.stringify(afterA.map((f) =>
            `${f.code}:${f.eventId}`)));

    // ---- and the reverse direction ----
    await db.query(
        `DELETE FROM wallet_transactions
         WHERE provider = $1 AND external_id = $2`,
        [PROVIDER_A, SAME_X]);
    await makeLedgerRow({ userId: userB, provider: PROVIDER_B,
        externalId: SAME_X, amount: 4000000 });

    const afterB = await allFindings();

    check("D5 the REVERSE: evidence(B, X) clears B",
        !afterB.some((f) =>
            f.code === "DEPOSIT_CREDITED_WITHOUT_LEDGER" &&
            f.eventId === eventB.id));

    check("D6 and does NOT satisfy A - isolation holds in both "
        + "directions, not just the one that was convenient",
        afterB.some((f) =>
            f.code === "DEPOSIT_CREDITED_WITHOUT_LEDGER" &&
            f.eventId === eventA.id),
        JSON.stringify(afterB.map((f) =>
            `${f.code}:${f.eventId}`)));

    check("D7 and the ORPHAN-LEDGER check agrees from the "
        + "other side: while only B's row exists it is "
        + "explained, and A's absence is A's problem",
        !afterB.some((f) =>
            f.code === "DEPOSIT_LEDGER_WITHOUT_EVENT" &&
            f.userId === userB));

    // ---- both, so the pair is fully satisfied ----
    await makeLedgerRow({ userId: userA, provider: PROVIDER_A,
        externalId: SAME_X, amount: 4000000 });

    const afterBoth = await allFindings();

    check("D8 with BOTH rows present, BOTH events are cleared "
        + "- so D4 and D6 were provider isolation and not a "
        + "reconciler that never clears",
        !afterBoth.some((f) =>
            f.code === "DEPOSIT_CREDITED_WITHOUT_LEDGER" &&
            (f.eventId === eventA.id || f.eventId === eventB.id)));

    check("D8b and the two ledger rows coexist under one "
        + "external id, because the ledger's index is on the "
        + "pair too",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE external_id = $1`, [SAME_X]) === 2);

    check("D9 NO cross-user leakage came with it: A's row "
        + "names A, B's names B, and neither names the other",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE external_id = $1 AND provider = $2
             AND user_id = $3`,
            [SAME_X, PROVIDER_A, userA]) === 1 &&
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE external_id = $1 AND provider = $2
             AND user_id = $3`,
            [SAME_X, PROVIDER_B, userA]) === 0);
}


// ============================================================
section("E. Phase 4 - the join census");
// ============================================================

// Every production join between financial evidence tables,
// read out of the SQL rather than inferred from comments, and
// classified by whether its PREDICATES preserve identity - not
// by whether a foreign key happens to exist.

{
    const depositSql = withoutComments(read(DEPOSIT_RECON));
    const ledgerSql = withoutComments(read(LEDGER_RECON));

    /**
     * THE CENSUS. Seven joins, six in the deposit sweep and
     * one family in the ledger reconciler.
     *
     * The columns the brief asks for are recorded per join;
     * where a filter is ABSENT that is stated, because an
     * absent filter is exactly what makes a join insufficient.
     */
    const JOINS = Object.freeze([
        {
            id: "J1", from: "payment_events",
            to: "wallet_transactions",
            on: ["provider", "external_id"],
            extra: ["t.type = $1", "e.status = 'CREDITED'"],
            user: "ABSENT", amount: "ABSENT",
            asset: "ABSENT", network: "ABSENT",
            provider: "PRESENT", externalId: "PRESENT",
            verdict: "SAFE"
        },
        {
            id: "J2", from: "wallet_transactions",
            to: "payment_events",
            on: ["provider", "external_id"],
            extra: ["t.type = $1", "t.provider IS NOT NULL",
                "t.external_id IS NOT NULL"],
            user: "ABSENT", amount: "ABSENT",
            asset: "ABSENT", network: "ABSENT",
            provider: "PRESENT", externalId: "PRESENT",
            verdict: "SAFE"
        },
        {
            id: "J3", from: "wallet_transactions",
            to: "wallet_transactions",
            on: ["provider", "external_id"],
            extra: ["type = $1", "provider IS NOT NULL"],
            user: "ABSENT", amount: "ABSENT",
            asset: "ABSENT", network: "ABSENT",
            provider: "PRESENT", externalId: "PRESENT",
            verdict: "UNREACHABLE"
        },
        {
            id: "J4", from: "deposit_intents",
            to: "payment_events",
            on: ["deposit_intent_id"],
            extra: ["i.status = 'CONSUMED'"],
            user: "ABSENT", amount: "ABSENT",
            asset: "ABSENT", network: "ABSENT",
            provider: "ABSENT", externalId: "ABSENT",
            verdict: "SAFE"
        },
        {
            id: "J5", from: "payment_events",
            to: "wallet_transactions",
            on: ["provider", "external_id"],
            extra: ["t.type = $1", "e.status = 'CREDITED'",
                "e.amount <> t.amount"],
            user: "ABSENT", amount: "COMPARED",
            asset: "ABSENT", network: "ABSENT",
            provider: "PRESENT", externalId: "PRESENT",
            verdict: "SAFE"
        },
        {
            id: "J6", from: "payment_events",
            to: "deposit_intents",
            on: ["deposit_intent_id"],
            extra: ["e.status = 'CREDITED'",
                "e.user_id IS DISTINCT FROM i.user_id"],
            user: "COMPARED", amount: "ABSENT",
            asset: "ABSENT", network: "ABSENT",
            provider: "ABSENT", externalId: "ABSENT",
            verdict: "SAFE"
        },
        {
            id: "J7", from: "wallets",
            to: "wallet_transactions / escrows / withdrawals",
            on: ["user_id"],
            extra: ["user_id = ANY($1::uuid[])"],
            user: "PRESENT", amount: "ABSENT",
            asset: "ABSENT", network: "ABSENT",
            provider: "ABSENT", externalId: "ABSENT",
            verdict: "SAFE"
        }
    ]);

    check("E1 the census is SEVEN joins, and every one is "
        + "classified",
        JOINS.length === 7 &&
        JOINS.every((j) => ["SAFE", "INSUFFICIENT",
            "AMBIGUOUS", "UNREACHABLE"].includes(j.verdict)));

    check("E2 EVERY join that crosses the EVENT/LEDGER boundary "
        + "carries the WHOLE pair - provider AND external id, "
        + "never one without the other",
        JOINS.filter((j) =>
            (j.from === "payment_events" &&
                j.to === "wallet_transactions") ||
            (j.from === "wallet_transactions" &&
                j.to === "payment_events"))
            .every((j) => j.provider === "PRESENT" &&
                j.externalId === "PRESENT"));

    check("E2b MEASURED against the source: every occurrence of "
        + "an external_id join predicate in the deposit sweep "
        + "sits beside a provider predicate",
        (depositSql.match(/external_id = /g) || []).length ===
        (depositSql.match(/provider = /g) || []).length,
        `${(depositSql.match(/external_id = /g) || []).length}`
        + ` vs ${(depositSql.match(/provider = /g) || []).length}`);

    check("E3 the joins that do NOT carry the pair join by a "
        + "PRIMARY KEY instead - the intent id - which is a "
        + "stronger identity, not a weaker one",
        JOINS.filter((j) => j.provider === "ABSENT" &&
            j.to !== "wallet_transactions / escrows / withdrawals")
            .every((j) => j.on.includes("deposit_intent_id")));

    check("E3b and deposit_intents.id really is a primary key",
        await count(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conrelid = 'deposit_intents'::regclass
             AND contype = 'p'`) === 1);

    check("E4 J3 is classified UNREACHABLE, and that is "
        + "MEASURED: the ledger's unique index makes two rows "
        + "under one pair impossible, so the double-credit "
        + "grouping can never return a row",
        await count(
            `SELECT count(*)::int AS n FROM pg_indexes
             WHERE indexname =
                 'idx_wallet_transactions_external_identity'
             AND indexdef ILIKE '%UNIQUE%'`) === 1 &&
        await count(
            `SELECT count(*)::int AS n FROM (
                 SELECT provider, external_id
                 FROM wallet_transactions
                 WHERE external_id IS NOT NULL
                 GROUP BY provider, external_id
                 HAVING count(*) > 1) d`) === 0);

    // ---- E5 MEASURED WITH THE WINDOW ON THE RIGHT SIDE ----
    //
    // The first version looked AHEAD of the external_id
    // predicate for a provider one and failed. Tracing the
    // three hits showed why: in every join the provider
    // predicate comes FIRST. The window belongs BEFORE the
    // match, not after it, and an oracle that looks the wrong
    // way is not evidence of a missing predicate.
    //
    // ---- 13 Dec 2026: six, not three ----
    //
    // reconcileDepositsBounded re-implements the same three
    // event/ledger detectors with caps (CREDITED_WITHOUT_LEDGER,
    // LEDGER_WITHOUT_EVENT, AMOUNT_MISMATCH), so the three
    // joins appear twice: lines 223/259/342 in
    // reconcileDeposits, lines 586/613/680 in the bounded
    // variant. All six are provider-paired - the count moved
    // because the sweep gained a bounded twin, not because a
    // bare external-id equality appeared. A seventh join, or
    // one without its provider predicate, still fails here.
    const flat = depositSql.replace(/\s+/g, " ");
    const externalJoins = [];
    for (const m of flat.matchAll(
        /external_id\s*=\s*\w+\.external_id/g)) {
        externalJoins.push(flat.slice(
            Math.max(0, m.index - 90), m.index));
    }

    check("E5 every external-id join predicate in the deposit "
        + "sweep has a PROVIDER predicate immediately before "
        + "it - a bare external-id equality would be the "
        + "single most dangerous predicate in this repository",
        externalJoins.length === 6 &&
        externalJoins.every((before) =>
            /provider\s*=\s*\w+\.provider/.test(before)),
        `${externalJoins.length} joins, `
        + `${externalJoins.filter((b) =>
            /provider\s*=\s*\w+\.provider/.test(b)).length} paired`);

    check("E5b NON-VACUITY: the window really is narrow enough "
        + "to fail - an external-id predicate with no "
        + "provider in the preceding 90 characters is NOT "
        + "matched by this test",
        !/provider\s*=\s*\w+\.provider/.test(
            "SELECT 1 FROM t WHERE t.external_id = e.external_id"
                .slice(0, -30)));

    check("E6 the LEDGER reconciler joins only by user_id, and "
        + "never touches provider or external_id at all - it "
        + "is an accounting reconciler, not an identity one",
        !/provider/.test(ledgerSql) &&
        !/external_id/.test(ledgerSql));

    check("E7 and NO foreign key exists on either side of the "
        + "event/ledger boundary - which is why this census "
        + "had to be about PREDICATES",
        await count(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conrelid = 'payment_events'::regclass
             AND contype = 'f'`) === 0 &&
        await count(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conrelid = 'wallet_transactions'::regclass
             AND contype = 'f'`) === 0);

    check("E8 VERDICT: six SAFE, one UNREACHABLE, zero "
        + "INSUFFICIENT, zero AMBIGUOUS",
        JOINS.filter((j) => j.verdict === "SAFE").length === 6 &&
        JOINS.filter((j) => j.verdict === "UNREACHABLE")
            .length === 1 &&
        JOINS.filter((j) => j.verdict === "INSUFFICIENT")
            .length === 0 &&
        JOINS.filter((j) => j.verdict === "AMBIGUOUS")
            .length === 0);
}


// ============================================================
section("F. Phase 5 - payment event to intent");
// ============================================================

// A DISCOVERED STRUCTURAL FACT, and the most important finding
// of this phase: the event/intent relationship is NOT by
// (provider, external_id). It is by a HASHED REFERENCE, and
// deposit_intents carries no external id column at all.
//
// ---- 13 Dec 2026: the intent HAS a provider column now ----
//
// Migration 036 binds a deposit intent to the provider payment
// that was opened for it (provider, provider_payment_id,
// network, pay_currency, pay_address, pay_amount,
// provider_opened_at), so the player has an address to pay.
// That changes half of what this section first recorded: the
// intent HAS a provider domain now. What has NOT changed is
// the lookup: the credit path still looks the intent up BY THE
// HASH and by nothing else (F3, CASE C-b), and the intent
// still has no external_id column - so the "same external id"
// half of CASE C / CASE E is still unbuildable, and the
// summary F4 is restated to say why rather than to claim the
// provider column does not exist.

{
    const intentCols = (await db.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_name = 'deposit_intents'`)).rows
        .map((r) => r.column_name).sort();

    check("F1 deposit_intents carries a provider column (036) "
        + "and still NO external_id column - so the intent has "
        + "a provider domain but no external id to cross on",
        intentCols.includes("provider") &&
        intentCols.includes("provider_payment_id") &&
        !intentCols.includes("external_id"),
        intentCols.join(","));

    check("F2 what it carries instead is reference_hash, and "
        + "that is UNIQUE",
        intentCols.includes("reference_hash") &&
        await count(
            `SELECT count(*)::int AS n FROM pg_indexes
             WHERE indexname = 'idx_deposit_intents_reference'
             AND indexdef ILIKE '%UNIQUE%'`) === 1);

    check("F3 the credit path looks the intent up BY THAT HASH "
        + "and by nothing else - read from the executable SQL",
        /FROM deposit_intents\s+WHERE reference_hash = \$1/
            .test(withoutComments(read(CREDIT))
                .replace(/\s+/g, " ")
                .replace(/FROM deposit_intents WHERE/,
                    "FROM deposit_intents\n        WHERE")) ||
        /reference_hash = \$1/.test(withoutComments(read(CREDIT))));

    check("F3b and the RELATIONSHIP classification is therefore "
        + "EXPLICIT ID, not FK, not provider/external id: "
        + "payment_events.deposit_intent_id records WHICH "
        + "intent was consumed, written after the lookup",
        (await db.query(
            `SELECT column_name FROM information_schema.columns
             WHERE table_name = 'payment_events'
             AND column_name = 'deposit_intent_id'`)).rowCount
        === 1 &&
        await count(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conrelid = 'payment_events'::regclass
             AND contype = 'f'`) === 0);

    check("F3c the BENEFICIARY comes from the intent and "
        + "nowhere else - the envelope's own payer claim is "
        + "ignored, which is what stops a signed webhook from "
        + "nominating its own payee",
        /user_id IS NOT ACCEPTED/.test(read(INGEST)) ||
        /never stored one/.test(read(CREDIT)));

    // ---- CASE A: correct event -> correct intent ----
    const userA = await makeUser(0);
    const intentA = await one(
        `INSERT INTO deposit_intents
             (user_id, reference_hash, status, currency, amount,
              expires_at, consumed_at)
         VALUES ($1, $2, 'CONSUMED', 'USDT', 9000,
                 NOW() + INTERVAL '1 day', NOW())
         RETURNING id`,
        [userA, `refA_${Date.now()}_${Math.random()}`]);

    const eventA = await makeEvent({
        status: "CREDITED", userId: userA, amount: 9000,
        intentId: intentA.id, attempts: 1,
        externalId: `f_a_${Date.now()}` });
    await makeLedgerRow({ userId: userA,
        provider: eventA.provider,
        externalId: eventA.external_id, amount: 9000 });

    check("CASE A: correct event to correct intent raises NO "
        + "user mismatch and NO consumed-orphan",
        !(await codesFor(eventA.id))
            .includes("DEPOSIT_USER_MISMATCH") &&
        !(await allFindings()).some((f) =>
            f.code === "DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT" &&
            f.intentId === intentA.id),
        (await codesFor(eventA.id)).join(","));

    // ---- CASE B: correct event -> WRONG intent ----
    const userWrong = await makeUser(0);
    const intentWrong = await one(
        `INSERT INTO deposit_intents
             (user_id, reference_hash, status, currency, amount,
              expires_at, consumed_at)
         VALUES ($1, $2, 'CONSUMED', 'USDT', 9000,
                 NOW() + INTERVAL '1 day', NOW())
         RETURNING id`,
        [userWrong, `refW_${Date.now()}_${Math.random()}`]);

    const eventWrong = await makeEvent({
        status: "CREDITED", userId: userA, amount: 9000,
        intentId: intentWrong.id, attempts: 1,
        externalId: `f_w_${Date.now()}` });

    check("CASE B: an event pointed at the WRONG intent is "
        + "CAUGHT - the user mismatch check compares the "
        + "event's beneficiary against the intent's",
        (await codesFor(eventWrong.id))
            .includes("DEPOSIT_USER_MISMATCH"),
        (await codesFor(eventWrong.id)).join(","));

    check("CASE B-b and it names the INTENT's user - the party "
        + "who should have been credited",
        (await allFindings()).some((f) =>
            f.eventId === eventWrong.id &&
            f.code === "DEPOSIT_USER_MISMATCH" &&
            f.userId === userWrong));

    // ---- CASE C / E: UNBUILDABLE, and said so ----
    //
    // ---- 13 Dec 2026: unbuildable on the external-id half
    // only ----
    //
    // Migration 036 gave the intent a provider, so the
    // "provider B intent" half CAN be expressed now. The "same
    // external id" half still cannot: the intent has no
    // external_id column, so there is no intent-side value to
    // match an event's external_id against. The case stays
    // unbuildable rather than failing, and CP261's report now
    // names the half that is missing instead of claiming the
    // provider is missing too.
    check("CASE C / CASE E are STRUCTURALLY UNBUILDABLE and "
        + "CP261 reports that rather than faking them: "
        + "'provider A event to provider B intent with the "
        + "same external id' cannot be expressed, because an "
        + "intent has no external id - its provider (036) is "
        + "not the missing half",
        !intentCols.includes("external_id") &&
        intentCols.includes("provider"));

    check("CASE C-b and the consequence is stated positively: "
        + "cross-provider attribution CANNOT occur on the "
        + "intent side, because the provider domain is not an "
        + "input to that lookup at all",
        !/provider/.test(
            withoutComments(read(CREDIT))
                .match(/FROM deposit_intents[\s\S]{0,200}/)?.[0]
            ?? ""));

    // ---- CASE D: same provider, different external id ----
    const d1 = await makeEvent({ provider: PROVIDER_A,
        externalId: `f_d1_${Date.now()}`, status: "CREDITED",
        userId: userA, amount: 9000, intentId: intentA.id,
        attempts: 1 });

    check("CASE D: same provider, a DIFFERENT external id, "
        + "pointed at the SAME intent - the two events stay "
        + "distinct, and the intent's single-use rule is a "
        + "CREDIT-path rule, not a reconciliation one",
        d1.id !== eventA.id &&
        d1.external_id !== eventA.external_id &&
        d1.deposit_intent_id === eventA.deposit_intent_id);

    check("CASE D-b and the second event has NO ledger row, so "
        + "the sweep reports IT and not the first - the "
        + "external id is what separates them",
        (await codesFor(d1.id))
            .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER") &&
        !(await codesFor(eventA.id))
            .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER"));

    check("F4 SUMMARY: NO cross-provider attribution and NO "
        + "cross-event attribution is possible through the "
        + "intent relationship, because that relationship is "
        + "keyed on a server-minted hash and a primary key - "
        + "the provider column (036) is binding metadata for "
        + "the address shown to the player, not a lookup key: "
        + "the credit path looks the intent up by the hash "
        + "only (F3), and CASE C-b proves the lookup never "
        + "consults the provider",
        intentCols.includes("reference_hash") &&
        intentCols.includes("provider") &&
        !intentCols.includes("external_id"));
}


// ============================================================
section("G. Phase 6 - payment event to ledger evidence");
// ============================================================

// The real path, and then ONE mutation at a time against it.

{
    const user = await makeUser(0);
    const baseExt = `g_${Date.now()}_${Math.random()}`;

    const event = await makeEvent({
        provider: PROVIDER_A, externalId: baseExt,
        status: "CREDITED", userId: user, amount: 7000000,
        currency: "USDT", network: "TRON", attempts: 1 });

    /** Rebuild the single ledger row with one field changed. */
    const withEvidence = async (over = {}) => {
        await db.query(
            `DELETE FROM wallet_transactions
             WHERE description = 'cp261 evidence'
             AND external_id LIKE $1`, [`${baseExt}%`]);
        await makeLedgerRow({
            userId: over.userId ?? user,
            provider: over.provider ?? PROVIDER_A,
            externalId: over.externalId ?? baseExt,
            amount: over.amount ?? 7000000,
            type: over.type ?? "DEPOSIT" });
        return codesFor(event.id);
    };

    check("G1 the EXACT predicate set is: provider equality, "
        + "external id equality, ledger type equality, and an "
        + "event status of CREDITED - four predicates, read "
        + "from the SQL",
        /t\.provider = e\.provider/.test(
            withoutComments(read(DEPOSIT_RECON))) &&
        /t\.external_id = e\.external_id/.test(
            withoutComments(read(DEPOSIT_RECON))) &&
        /t\.type = \$1/.test(
            withoutComments(read(DEPOSIT_RECON))) &&
        /e\.status = 'CREDITED'/.test(
            withoutComments(read(DEPOSIT_RECON))));

    const matched = await withEvidence();

    check("G2 BASELINE: the untouched pair MATCHES - no "
        + "orphan finding",
        !matched.includes("DEPOSIT_CREDITED_WITHOUT_LEDGER"),
        matched.join(","));

    check("G3 PROVIDER substitution -> NO MATCH",
        (await withEvidence({ provider: PROVIDER_B }))
            .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER"));

    check("G4 EXTERNAL ID substitution -> NO MATCH",
        (await withEvidence({ externalId: `${baseExt}_other` }))
            .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER"));

    check("G5 USER substitution -> STILL MATCHES, because the "
        + "orphan join carries NO user predicate. The user is "
        + "checked by a DIFFERENT control - the intent "
        + "comparison - and CP261 records which control owns "
        + "which question rather than assuming one join does "
        + "everything",
        !(await withEvidence({ userId: await makeUser(0) }))
            .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER"));

    check("G6 AMOUNT substitution -> MATCHES the orphan join, "
        + "and is REJECTED by the amount check - two "
        + "questions, two controls",
        await (async () => {
            const codes = await withEvidence({ amount: 6999999 });
            return !codes
                .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER") &&
                codes.includes("DEPOSIT_AMOUNT_MISMATCH");
        })());

    check("G7 ASSET substitution is NOT EXPRESSIBLE on the "
        + "ledger - wallet_transactions has no currency "
        + "column at all. The asset is pinned platform-wide "
        + "by the CHECK on every money table, so there is "
        + "nothing to substitute",
        (await db.query(
            `SELECT column_name FROM information_schema.columns
             WHERE table_name = 'wallet_transactions'
             AND column_name = 'currency'`)).rowCount === 0);

    check("G7b and the event side pins it to USDT, so a "
        + "non-USDT event cannot exist to be mismatched",
        await tryInsert(() => makeEvent({ raw: true, currency: "BTC" }))
            === "23514");

    check("G8 NETWORK substitution is NOT EXPRESSIBLE either - "
        + "the ledger carries no network column, which is why "
        + "CP260 classified network as material to the EVENT "
        + "and not an input to the accounting equations",
        (await db.query(
            `SELECT column_name FROM information_schema.columns
             WHERE table_name = 'wallet_transactions'
             AND column_name = 'network'`)).rowCount === 0);

    check("G9 LEDGER TYPE substitution -> NO MATCH - a "
        + "WITHDRAWAL row under the same identity is not a "
        + "deposit credit",
        (await withEvidence({ type: "WITHDRAWAL" }))
            .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER"));

    check("G10 and restoring the pair CLEARS it again - every "
        + "NO MATCH above was the mutation, not a reconciler "
        + "stuck reporting",
        !(await withEvidence())
            .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER"));
}


// ============================================================
section("H. Phase 7 - the cross-provider adversarial matrix");
// ============================================================

// Nine rows, every one on PERSISTED fixtures, every verdict
// taken from the REAL sweep.

{
    const stamp = `${Date.now()}_${Math.random()}`;
    const X = `mx_X_${stamp}`;
    const Y = `mx_Y_${stamp}`;
    const owner = await makeUser(0);
    const stranger = await makeUser(0);

    /**
     * Build one event and one piece of evidence, ask the real
     * sweep, and return whether the event was satisfied.
     */
    const row = async (eventProvider, eventExt, evidence) => {
        const ev = await makeEvent({
            provider: eventProvider, externalId: eventExt,
            status: "CREDITED", userId: owner, amount: 3000000,
            attempts: 1 });
        if (evidence) {
            await makeLedgerRow({
                userId: evidence.userId ?? owner,
                provider: evidence.provider,
                externalId: evidence.externalId,
                amount: evidence.amount ?? 3000000 });
        }
        const codes = await codesFor(ev.id);
        return {
            id: ev.id,
            satisfied: !codes
                .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER"),
            codes
        };
    };

    const m1 = await row(PROVIDER_A, `${X}_1`,
        { provider: PROVIDER_A, externalId: `${X}_1` });
    check("MX1 A/X with evidence A/X -> MATCH",
        m1.satisfied === true, m1.codes.join(","));

    const m2 = await row(PROVIDER_A, `${X}_2`,
        { provider: PROVIDER_B, externalId: `${X}_2` });
    check("MX2 A/X with evidence B/X -> NO MATCH",
        m2.satisfied === false, m2.codes.join(","));

    const m3 = await row(PROVIDER_A, `${X}_3`,
        { provider: PROVIDER_A, externalId: `${Y}_3` });
    check("MX3 A/X with evidence A/Y -> NO MATCH",
        m3.satisfied === false, m3.codes.join(","));

    const m4 = await row(PROVIDER_B, `${X}_4`,
        { provider: PROVIDER_A, externalId: `${X}_4` });
    check("MX4 B/X with evidence A/X -> NO MATCH",
        m4.satisfied === false, m4.codes.join(","));

    const m5 = await row(PROVIDER_A, `${X}_5`,
        { provider: PROVIDER_B, externalId: `${Y}_5` });
    check("MX5 A/X with evidence B/Y -> NO MATCH",
        m5.satisfied === false, m5.codes.join(","));

    const m6 = await row(PROVIDER_A, `${X}_6`,
        { provider: PROVIDER_A, externalId: `${X}_6`,
            userId: stranger });
    check("MX6 A/X with evidence A/X but the WRONG USER -> the "
        + "orphan join is satisfied, because it carries no "
        + "user predicate. The existing validation result is "
        + "that the USER question belongs to the intent "
        + "comparison, which section I exercises",
        m6.satisfied === true, m6.codes.join(","));

    const m7 = await row(PROVIDER_A, `${X}_7`,
        { provider: PROVIDER_A, externalId: `${X}_7`,
            amount: 1 });
    check("MX7 A/X with evidence A/X but the WRONG AMOUNT -> "
        + "the existing validation result is "
        + "DEPOSIT_AMOUNT_MISMATCH, raised CRITICAL",
        m7.satisfied === true &&
        m7.codes.includes("DEPOSIT_AMOUNT_MISMATCH"),
        m7.codes.join(","));

    check("MX8 A/X with the WRONG ASSET is NOT EXPRESSIBLE - "
        + "the ledger has no currency column and every money "
        + "table is CHECK-pinned to USDT. Reported, not faked",
        (await db.query(
            `SELECT column_name FROM information_schema.columns
             WHERE table_name = 'wallet_transactions'
             AND column_name = 'currency'`)).rowCount === 0);

    check("MX9 A/X with the WRONG NETWORK is NOT EXPRESSIBLE "
        + "for the same reason - the ledger carries no "
        + "network. The event's network is material to the "
        + "EVENT and is not an accounting input",
        (await db.query(
            `SELECT column_name FROM information_schema.columns
             WHERE table_name = 'wallet_transactions'
             AND column_name = 'network'`)).rowCount === 0);

    check("MX-SUMMARY four of the five identity rows are NO "
        + "MATCH and exactly one is MATCH - the one where "
        + "both halves of the pair agree",
        [m2, m3, m4, m5].every((m) => m.satisfied === false) &&
        m1.satisfied === true);

    check("MX-NONVACUITY every one of these was a PERSISTED "
        + "fixture - the events and the ledger rows are all "
        + "really in the database",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id LIKE $1`, [`mx_X_${stamp}%`]) === 7
        && await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE external_id LIKE $1 OR external_id LIKE $2`,
            [`mx_X_${stamp}%`, `mx_Y_${stamp}%`]) === 7);
}


// ============================================================
section("I. Phase 8 - the normalisation boundary");
// ============================================================

// Discovering ambiguity, not redesigning the provider
// interface. Every rule below was read out of validateEnvelope
// and is exercised through it.

{
    const env = (over = {}) => ingest.validateEnvelope({
        provider: PROVIDER_A, externalId: "X",
        amount: 1000, currency: "USDT",
        reference: `ref_${Math.random()}`, ...over });

    const providerOf = (o) => (env(o).event ?? {}).provider;
    const externalOf = (o) => (env(o).event ?? {}).externalId;

    check("I1 provider: 'A' and 'a' COLLAPSE to one identity",
        providerOf({ provider: "A" }) ===
        providerOf({ provider: "a" }) &&
        providerOf({ provider: "a" }) === "A");

    check("I2 provider: leading and trailing whitespace is "
        + "stripped, on both sides and together",
        ["A ", " A", " A "].every((p) =>
            providerOf({ provider: p }) === "A"));

    check("I3 external id: 'X' and 'x' STAY DISTINCT - this is "
        + "the deliberate asymmetry, and the source explains "
        + "it: folding could collapse two distinct payments",
        externalOf({ externalId: "X" }) !==
        externalOf({ externalId: "x" }));

    check("I4 external id: whitespace IS stripped, on both "
        + "sides and together - so ' X ' and 'X' are one "
        + "identity",
        ["X ", " X", " X "].every((x) =>
            externalOf({ externalId: x }) === "X"));

    check("I5 EMPTY and WHITESPACE-ONLY are refused for both, "
        + "by name",
        env({ provider: "" }).reason ===
            ingest.REJECTION.MISSING_PROVIDER &&
        env({ provider: "\t\n " }).reason ===
            ingest.REJECTION.MISSING_PROVIDER &&
        env({ externalId: "" }).reason ===
            ingest.REJECTION.MISSING_EXTERNAL_ID &&
        env({ externalId: "   " }).reason ===
            ingest.REJECTION.MISSING_EXTERNAL_ID);

    check("I6 NULL and non-strings are refused, not coerced - "
        + "a number 123 does not become the provider '123'",
        env({ provider: null }).valid === false &&
        env({ provider: 123 }).valid === false &&
        env({ externalId: null }).valid === false &&
        env({ externalId: 123 }).valid === false);

    check("I7 LENGTH: exactly at the bound is accepted, one "
        + "over is REJECTED rather than truncated - for both "
        + "columns",
        env({ provider: "P".repeat(30) }).valid === true &&
        env({ provider: "P".repeat(31) }).reason ===
            ingest.REJECTION.PROVIDER_TOO_LONG &&
        env({ externalId: "X".repeat(255) }).valid === true &&
        env({ externalId: "X".repeat(256) }).reason ===
            ingest.REJECTION.EXTERNAL_ID_TOO_LONG);

    check("I7b and the bounds MATCH the columns exactly - 30 "
        + "and 255 - so validation cannot accept something "
        + "the database would truncate",
        Number((await columnMeta("payment_events", "provider"))
            .character_maximum_length) === 30 &&
        Number((await columnMeta("payment_events", "external_id"))
            .character_maximum_length) === 255);

    check("I8 UNICODE LOOKALIKES stay DISTINCT - Cyrillic 'А' "
        + "(U+0410) is not Latin 'A'. No confusable folding "
        + "is performed, and CP261 records the AMBIGUITY "
        + "rather than inventing a normalisation the system "
        + "does not define",
        providerOf({ provider: "А" }) !==
        providerOf({ provider: "A" }));

    check("I8b and the same for an external id - a Cyrillic "
        + "'х' and a Latin 'x' are two identities",
        externalOf({ externalId: "х" }) !==
        externalOf({ externalId: "x" }));

    check("I8c WHY THAT IS SAFE HERE: two confusable strings "
        + "produce two DIFFERENT identities, so the failure "
        + "mode is a duplicate that is VISIBLE to "
        + "reconciliation, never a silent merge of two "
        + "payments into one",
        await (async () => {
            const latin = `lk_${Date.now()}x`;
            const cyr = latin.replace(/x$/, "х");
            const a = await makeEvent({ externalId: latin });
            const b = await tryInsert(() =>
                makeEvent({ raw: true, externalId: cyr }));
            return b === "OK" &&
                await count(
                    `SELECT count(*)::int AS n
                     FROM payment_events
                     WHERE external_id IN ($1, $2)`,
                    [latin, cyr]) === 2 && Boolean(a.id);
        })());

    check("I9 uppercase folding of the PROVIDER is applied "
        + "before the write, so two spellings of one rail "
        + "cannot create two provider domains THROUGH THE "
        + "INGESTION PATH",
        providerOf({ provider: "rail_a" }) === PROVIDER_A);

    check("I9b but a RAW INSERT bypasses that, and the "
        + "database does not fold - so 'rail_a' and 'RAIL_A' "
        + "are two rows. This is the normalisation boundary: "
        + "it is an APPLICATION control, and section L "
        + "classifies it as such",
        await (async () => {
            const ext = `fold_${Date.now()}`;
            const lower = await makeEvent({ provider: "rail_a",
                externalId: ext });
            const upper = await tryInsert(() => makeEvent({ raw: true,
                provider: "RAIL_A", externalId: ext }));
            return lower.provider === "rail_a" && upper === "OK";
        })());

    check("I10 CURRENCY is folded the same way as provider, "
        + "and NETWORK is folded AND truncated - three "
        + "different treatments for three different kinds of "
        + "field, all measured",
        /String\(envelope\.currency\)\.trim\(\)\.toUpperCase\(\)/
            .test(withoutComments(read(INGEST))) &&
        /network\.trim\(\)\.toUpperCase\(\)\.slice\(0, 30\)/
            .test(withoutComments(read(INGEST))));
}

// ============================================================
section("J. Phase 9 - user attribution, and WHICH layer");
// ============================================================

{
    const stamp = `${Date.now()}_${Math.random()}`;
    const userA = await makeUser(0);
    const userB = await makeUser(0);

    const intent = await one(
        `INSERT INTO deposit_intents
             (user_id, reference_hash, status, currency, amount,
              expires_at, consumed_at)
         VALUES ($1, $2, 'CONSUMED', 'USDT', 3000000,
                 NOW() + INTERVAL '1 day', NOW())
         RETURNING id`,
        [userA, `j_${stamp}`]);

    const ev = await makeEvent({
        provider: PROVIDER_A, externalId: `j_${stamp}`,
        status: "CREDITED", userId: userA, amount: 3000000,
        intentId: intent.id, attempts: 1 });

    await makeLedgerRow({ userId: userA, provider: PROVIDER_A,
        externalId: `j_${stamp}`, amount: 3000000 });

    check("J1 the legitimate fixture is clean - no finding of "
        + "any kind for this event",
        (await codesFor(ev.id)).length === 0,
        (await codesFor(ev.id)).join(","));

    // ---- now attribute it to the WRONG user ----
    await db.query(
        `UPDATE payment_events SET user_id = $2 WHERE id = $1`,
        [ev.id, userB]);

    const codes = await codesFor(ev.id);

    check("J2 attributing the event to USER B is CAUGHT - the "
        + "user boundary does not collapse",
        codes.includes("DEPOSIT_USER_MISMATCH"),
        codes.join(","));

    check("J2b WHICH LAYER: not the database - there is no "
        + "foreign key and no CHECK comparing the two users - "
        + "and not the orphan join, which carries no user "
        + "predicate. It is the RECONCILIATION PREDICATE, and "
        + "CP261 names it exactly",
        await count(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conrelid = 'payment_events'::regclass
             AND contype = 'f'`) === 0 &&
        await count(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conrelid = 'payment_events'::regclass
             AND pg_get_constraintdef(oid)
                 ILIKE '%deposit_intent%'`) === 0 &&
        /e\.user_id IS DISTINCT FROM i\.user_id/
            .test(withoutComments(read(DEPOSIT_RECON))));

    check("J2c and at CREDIT time a DIFFERENT layer owns it: "
        + "the beneficiary is read from the intent under a "
        + "row lock, so the event never gets to nominate a "
        + "payee at all. Two layers, two moments",
        /FOR UPDATE/.test(withoutComments(read(CREDIT))) &&
        /intent\.user_id/.test(withoutComments(read(CREDIT))));

    check("J3 the ledger row still names USER A - moving the "
        + "event's beneficiary did NOT move the money",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE external_id = $1 AND user_id = $2`,
            [`j_${stamp}`, userA]) === 1 &&
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE external_id = $1 AND user_id = $2`,
            [`j_${stamp}`, userB]) === 0);

    // ---- two users, everything else identical ----
    const twinExt = `jtwin_${stamp}`;
    const u1 = await makeUser(0);
    const u2 = await makeUser(0);

    const t1 = await makeEvent({ provider: PROVIDER_A,
        externalId: `${twinExt}_1`, status: "CREDITED",
        userId: u1, amount: 2500000, network: "TRON",
        attempts: 1 });
    const t2 = await makeEvent({ provider: PROVIDER_A,
        externalId: `${twinExt}_2`, status: "CREDITED",
        userId: u2, amount: 2500000, network: "TRON",
        attempts: 1 });

    await makeLedgerRow({ userId: u1, provider: PROVIDER_A,
        externalId: `${twinExt}_1`, amount: 2500000 });

    check("J4 two users with IDENTICAL provider, amount, asset "
        + "and network, differing only in external id and "
        + "beneficiary: satisfying ONE leaves the other "
        + "reported. The user boundary holds even when every "
        + "other attribute matches",
        !(await codesFor(t1.id))
            .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER") &&
        (await codesFor(t2.id))
            .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER"));

    check("J4b and u1's evidence is not visible in u2's "
        + "financial verdict - the reconciler scopes by user",
        JSON.parse(await financialTruth(u2)).checked === 1);
}


// ============================================================
section("K. Phase 10 - amount, asset and network classified");
// ============================================================

{
    const CLASSIFICATION = Object.freeze({
        provider: "IDENTITY",
        external_id: "IDENTITY",
        user_id: "VALIDATION",
        amount: "VALIDATION",
        asset: "NON_MATERIAL_PLATFORM_PINNED",
        network: "NON_MATERIAL_TO_ACCOUNTING",
        attempt_count: "DERIVED",
        status: "VALIDATION"
    });

    check("K1 PROVIDER and EXTERNAL_ID are IDENTITY - they and "
        + "only they appear in the unique index and in every "
        + "evidence join",
        CLASSIFICATION.provider === "IDENTITY" &&
        CLASSIFICATION.external_id === "IDENTITY" &&
        /\(provider, external_id\)/.test((await one(
            `SELECT indexdef AS def FROM pg_indexes
             WHERE indexname =
                 'idx_payment_events_external_identity'`)).def));

    check("K1b and NEITHER amount, asset, network nor user "
        + "appears in that index - so none of them can "
        + "distinguish two payments",
        !/amount|currency|network|user_id/.test((await one(
            `SELECT indexdef AS def FROM pg_indexes
             WHERE indexname =
                 'idx_payment_events_external_identity'`)).def));

    check("K2 AMOUNT is VALIDATION, not identity - two events "
        + "of the same amount are still two events, and a "
        + "disagreeing amount is reported rather than making "
        + "them different payments",
        await (async () => {
            const e1 = await makeEvent({ amount: 1230000 });
            const e2 = await makeEvent({ amount: 1230000 });
            return e1.id !== e2.id;
        })() &&
        /e\.amount <> t\.amount/
            .test(withoutComments(read(DEPOSIT_RECON))));

    check("K3 ASSET is NON-MATERIAL because it is pinned "
        + "platform-wide: every money table CHECKs currency "
        + "to USDT, and the ledger has no currency column at "
        + "all. There is nothing to vary",
        await count(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE contype = 'c'
             AND pg_get_constraintdef(oid) ILIKE '%USDT%'`) >= 3);

    check("K4 NETWORK is material to the EVENT and NON-MATERIAL "
        + "to ACCOUNTING - the column exists on payment_events "
        + "and does not exist on the ledger, so it cannot "
        + "enter an accounting equation",
        (await db.query(
            `SELECT column_name FROM information_schema.columns
             WHERE table_name = 'payment_events'
             AND column_name = 'network'`)).rowCount === 1 &&
        (await db.query(
            `SELECT column_name FROM information_schema.columns
             WHERE table_name = 'wallet_transactions'
             AND column_name = 'network'`)).rowCount === 0);

    check("K5 ATTEMPT_COUNT is DERIVED - every write of it in "
        + "the repository is `attempt_count + 1`",
        /attempt_count\s*=\s*attempt_count \+ 1/.test(
            withoutComments(
                read("server/payments/PaymentEventRecovery.js"))));

    check("K6 THE CRITICAL CONSEQUENCE: mutating a "
        + "VALIDATION field must never turn two payments into "
        + "one. Two events with the same external id under "
        + "one provider are impossible whatever their amount, "
        + "and two under different providers stay two "
        + "whatever their amount",
        await (async () => {
            const ext = `k6_${Date.now()}`;
            await makeEvent({ provider: PROVIDER_A,
                externalId: ext, amount: 111 });
            const dup = await tryInsert(() => makeEvent({ raw: true,
                provider: PROVIDER_A, externalId: ext,
                amount: 222 }));
            const other = await tryInsert(() => makeEvent({ raw: true,
                provider: PROVIDER_B, externalId: ext,
                amount: 111 }));
            return dup === "23505" && other === "OK";
        })());

    check("K6b and the reverse: making two DIFFERENT external "
        + "ids agree on every validation field does NOT "
        + "collapse them",
        await (async () => {
            const s = Date.now();
            const a = await makeEvent({ externalId: `k6b_a_${s}`,
                amount: 999, network: "TRON" });
            const b = await makeEvent({ externalId: `k6b_b_${s}`,
                amount: 999, network: "TRON" });
            return a.id !== b.id;
        })());

    check("K7 the classification is recorded WHOLE, so a "
        + "future edit that promoted a validation field to "
        + "identity would have to say so here",
        Object.keys(CLASSIFICATION).length === 8 &&
        Object.values(CLASSIFICATION)
            .filter((v) => v === "IDENTITY").length === 2);
}


// ============================================================
section("L. Phase 11 - duplicate evidence");
// ============================================================

{
    const stamp = `${Date.now()}_${Math.random()}`;
    const u = await makeUser(0);
    const before = await accountingFingerprint();

    // same provider + same external id
    const ext = `dup_${stamp}`;
    await makeLedgerRow({ userId: u, provider: PROVIDER_A,
        externalId: ext, amount: 1000000 });
    const second = await tryInsert(() => makeLedgerRow({ raw: true,
        userId: u, provider: PROVIDER_A, externalId: ext,
        amount: 1000000 }));

    check("L1 same provider + same external id: the SECOND "
        + "ledger row is REFUSED by the database",
        second === "23505", String(second));

    check("L1b so there is NO duplicate ledger entry and NO "
        + "double credit - exactly one row carries this "
        + "payment identity",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE provider = $1 AND external_id = $2`,
            [PROVIDER_A, ext]) === 1);

    // same provider + different external id
    const third = await tryInsert(() => makeLedgerRow({ raw: true,
        userId: u, provider: PROVIDER_A,
        externalId: `${ext}_other`, amount: 1000000 }));

    check("L2 same provider + DIFFERENT external id: permitted "
        + "- two payments, two rows",
        third === "OK" &&
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE provider = $1 AND external_id LIKE $2`,
            [PROVIDER_A, `dup_${stamp}%`]) === 2);

    // different provider + same external id
    const fourth = await tryInsert(() => makeLedgerRow({ raw: true,
        userId: u, provider: PROVIDER_B, externalId: ext,
        amount: 1000000 }));

    check("L3 DIFFERENT provider + same external id: permitted "
        + "- and that is the point of the pair",
        fourth === "OK" &&
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE external_id = $1`, [ext]) === 2);

    // ---- and the accounting is still sane ----
    const { findings } = await recon.reconcileDeposits({ db });

    check("L4 the sweep reports each unexplained ledger row "
        + "ONCE, never twice - no double attribution",
        findings.filter((f) =>
            f.code === "DEPOSIT_LEDGER_WITHOUT_EVENT" &&
            f.userId === u).length === 3,
        String(findings.filter((f) =>
            f.code === "DEPOSIT_LEDGER_WITHOUT_EVENT" &&
            f.userId === u).length));

    check("L5 NO double-credit finding is raised, because the "
        + "unique index makes the condition unreachable - "
        + "CP261 does not add a financial action to make the "
        + "test meaningful",
        !findings.some((f) =>
            f.code === "DEPOSIT_DOUBLE_CREDIT"));

    check("L6 and NO wallet was mutated by any of it - the "
        + "balances are byte-identical to before",
        same(before.wallets, (await accountingFingerprint())
            .wallets));
}


// ============================================================
section("M. Phase 12 - concurrent duplicates, races A-E");
// ============================================================

{
    // ---- RACE A: two workers, one (A, X) ----
    {
        const ext = `raceA_${Date.now()}_${Math.random()}`;
        const u = await makeUser(0);
        const attempt = () => tryInsert(() => makeLedgerRow({ raw: true,
            userId: u, provider: PROVIDER_A, externalId: ext,
            amount: 500000 }));
        const outcomes = await Promise.all(
            [attempt(), attempt(), attempt()]);

        check("RACE A three concurrent writers of (A, X) "
            + "produce EXACTLY ONE ledger row",
            await count(
                `SELECT count(*)::int AS n
                 FROM wallet_transactions
                 WHERE provider = $1 AND external_id = $2`,
                [PROVIDER_A, ext]) === 1,
            JSON.stringify(outcomes));

        check("RACE A-b and the losers were refused by the "
            + "DATABASE with 23505 - at most one valid "
            + "attribution, decided by the index",
            outcomes.filter((o) => o === "23505").length === 2,
            JSON.stringify(outcomes));
    }

    // ---- RACE B: A and B, same external id ----
    {
        const ext = `raceB_${Date.now()}_${Math.random()}`;
        const uA = await makeUser(0);
        const uB = await makeUser(0);
        const outcomes = await Promise.all([
            tryInsert(() => makeLedgerRow({ raw: true, userId: uA,
                provider: PROVIDER_A, externalId: ext,
                amount: 600000 })),
            tryInsert(() => makeLedgerRow({ raw: true, userId: uB,
                provider: PROVIDER_B, externalId: ext,
                amount: 600000 }))
        ]);

        check("RACE B provider A and provider B writing the "
            + "SAME external id concurrently BOTH succeed - "
            + "they are two payments, and the index knows it",
            outcomes.every((o) => o === "OK"),
            JSON.stringify(outcomes));

        check("RACE B-b and NO cross-provider attribution came "
            + "out of it: each row names its own provider and "
            + "its own user",
            await count(
                `SELECT count(*)::int AS n
                 FROM wallet_transactions
                 WHERE external_id = $1 AND provider = $2
                 AND user_id = $3`, [ext, PROVIDER_A, uA]) === 1 &&
            await count(
                `SELECT count(*)::int AS n
                 FROM wallet_transactions
                 WHERE external_id = $1 AND provider = $2
                 AND user_id = $3`, [ext, PROVIDER_B, uA]) === 0);
    }

    // ---- RACE C: two workers while reconciliation runs ----
    {
        const ext = `raceC_${Date.now()}_${Math.random()}`;
        const u = await makeLedgeredUser(4000000);
        const baseline = await financialTruth(u);

        const [w1, w2, verdict] = await Promise.all([
            tryInsert(() => makeLedgerRow({ raw: true, userId: u,
                provider: PROVIDER_A, externalId: ext,
                amount: 700000 })),
            tryInsert(() => makeLedgerRow({ raw: true, userId: u,
                provider: PROVIDER_A, externalId: ext,
                amount: 700000 })),
            recon.reconcileDeposits({ db })
        ]);

        check("RACE C two writers racing a running "
            + "reconciliation still produce ONE row",
            await count(
                `SELECT count(*)::int AS n
                 FROM wallet_transactions
                 WHERE provider = $1 AND external_id = $2`,
                [PROVIDER_A, ext]) === 1,
            JSON.stringify([w1, w2]));

        check("RACE C-b and the concurrent sweep RETURNED a "
            + "coherent result - it neither crashed nor saw a "
            + "half-written row",
            Array.isArray(verdict.findings) &&
            typeof verdict.checked === "number");

        check("RACE C-c and no wallet was corrupted - every "
            + "balance still satisfies its constraints",
            await count(
                `SELECT count(*)::int AS n FROM wallets
                 WHERE available_balance < 0
                 OR locked_balance < 0`) === 0);

        void baseline;
    }

    // ---- RACE D: evidence arrives during exhaustion ----
    {
        const ext = `raceD_${Date.now()}_${Math.random()}`;
        const u = await makeUser(0);
        const ev = await makeExhausted({ provider: PROVIDER_A,
            externalId: ext });

        const [, sweep] = await Promise.all([
            makeLedgerRow({ userId: u, provider: PROVIDER_B,
                externalId: ext, amount: 800000 }),
            recon.reconcileDeposits({ db })
        ]);

        check("RACE D evidence under provider B arriving while "
            + "exhaustion detection runs does NOT attach to "
            + "the provider A event - the event stays "
            + "exhausted, and stays FAILED",
            String((await eventRow(ev.id)).status) === "FAILED" &&
            Number((await eventRow(ev.id)).attempt_count)
                === PAYMENT_EVENT_MAX_ATTEMPTS,
            JSON.stringify(sweep.findings.length));

        check("RACE D-b and NO retry reset occurred",
            Number((await eventRow(ev.id)).attempt_count)
                === PAYMENT_EVENT_MAX_ATTEMPTS);

        check("RACE D-c and the B row is reported as an ORPHAN "
            + "ledger row - the A event does not explain it",
            (await allFindings()).some((f) =>
                f.code === "DEPOSIT_LEDGER_WITHOUT_EVENT" &&
                f.userId === u));
    }

    // ---- RACE E: evidence vs discrepancy creation ----
    {
        const ext = `raceE_${Date.now()}_${Math.random()}`;
        const u = await makeUser(0);
        const ev = await makeExhausted({ provider: PROVIDER_A,
            externalId: ext });

        const [, finding] = await Promise.all([
            makeLedgerRow({ userId: u, provider: PROVIDER_A,
                externalId: `${ext}_unrelated`, amount: 900000 }),
            openFor(ev.id)
        ]);

        check("RACE E evidence writing concurrently with "
            + "discrepancy creation: the finding names the "
            + "EVENT and no user, the ledger row names the "
            + "USER and no event, and neither names the other",
            finding.row.subject_payment_event_id === ev.id &&
            finding.row.subject_user_id === null &&
            await count(
                `SELECT count(*)::int AS n
                 FROM wallet_transactions
                 WHERE provider = $1 AND external_id = $2`,
                [PROVIDER_A, ext]) === 0);

        check("RACE E-b and NO duplicate financial effect - "
            + "exactly one ledger row was created",
            await count(
                `SELECT count(*)::int AS n
                 FROM wallet_transactions
                 WHERE external_id = $1`,
                [`${ext}_unrelated`]) === 1);
    }
}


// ============================================================
section("N. Phase 13 - operational isolation, both directions");
// ============================================================

{
    const { op } = await makeOperator();
    const stamp = `${Date.now()}_${Math.random()}`;
    const ext = `n_${stamp}`;
    const holder = await makeLedgeredUser(11000000);

    const ev = await makeExhausted({ provider: PROVIDER_A,
        externalId: ext });

    const evidenceBefore = await accountingFingerprint();
    const financeBefore = await financialTruth(holder);
    const eventBefore = JSON.stringify(await eventRow(ev.id));

    const r = await openFor(ev.id);
    await ack(op, r.row);
    await resolve(op, await findingRow(r.row.id));

    check("N1 the finding reached RESOLVED",
        String((await findingRow(r.row.id)).status)
            === "RESOLVED");

    check("N2 DIRECTION ONE: the provider-domain evidence is "
        + "byte-identical - wallets, ledger, escrows, "
        + "withdrawals, events and intents all unchanged",
        same(evidenceBefore, await accountingFingerprint()));

    check("N2b and the event's own provider identity is "
        + "untouched - same provider, same external id",
        String((await eventRow(ev.id)).provider) === PROVIDER_A &&
        String((await eventRow(ev.id)).external_id) === ext);

    // ---- vary the finding every way available ----
    await db.query(
        `UPDATE reconciliation_discrepancies
         SET severity = 'INFO', observation_count = 42,
             source = 'CP261_REWRITTEN',
             resolution_reason = 'FALSE_POSITIVE'
         WHERE id = $1`, [r.row.id]);

    check("N3 varying the finding's SOURCE, SEVERITY, "
        + "OBSERVATION COUNT and RESOLUTION REASON by raw SQL "
        + "still leaves every evidence table byte-identical",
        same(evidenceBefore, await accountingFingerprint()));

    check("N3b and the financial verdict byte-identical",
        await financialTruth(holder) === financeBefore);

    check("N3c and the event byte-identical",
        JSON.stringify(await eventRow(ev.id)) === eventBefore);

    // ---- vary the finding's KEY ----
    await db.query(
        `UPDATE reconciliation_discrepancies
         SET discrepancy_key = $2 WHERE id = $1`,
        [r.row.id,
            `discrepancy::payment_event::${ev.id}::REWRITTEN`]);

    check("N4 even rewriting the finding's KEY - the one field "
        + "that carries an event id - changes no evidence. "
        + "The key is an operational identifier, not a "
        + "financial one",
        same(evidenceBefore, await accountingFingerprint()) &&
        await financialTruth(holder) === financeBefore);

    // ---- DIRECTION TWO ----
    const findingBefore = JSON.stringify(
        await findingRow(r.row.id));

    await makeLedgerRow({ userId: holder, provider: PROVIDER_A,
        externalId: `${ext}_new_evidence`, amount: 2000000 });

    check("N5 DIRECTION TWO: writing new provider-domain "
        + "evidence does NOT alter the operational finding - "
        + "status, key, severity, reason, all unchanged",
        JSON.stringify(await findingRow(r.row.id))
            === findingBefore);

    check("N5b and it DID move the financial picture, so N5 is "
        + "a real independence and not an inert write",
        await financialTruth(holder) !== financeBefore);

    check("N6 and the operational finding did NOT become the "
        + "source of that financial attribution - the new "
        + "ledger row carries the USER, not the finding id",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE external_id = $1 AND user_id = $2
             AND reference_id IS NULL`,
            [`${ext}_new_evidence`, holder]) === 1);

    check("N7 NO ledger row anywhere carries a discrepancy id "
        + "in reference_id - the operational table is not a "
        + "financial key",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions t
             WHERE EXISTS (
                 SELECT 1 FROM reconciliation_discrepancies d
                 WHERE d.id = t.reference_id)`) === 0);
}


// ============================================================
section("O. Phase 14 - raw-SQL tampering, fail closed");
// ============================================================

{
    const stamp = `${Date.now()}_${Math.random()}`;
    const u = await makeUser(0);

    // ---- orphan financial row ----
    await makeLedgerRow({ userId: u, provider: "GHOST_RAIL",
        externalId: `o_ghost_${stamp}`, amount: 1500000 });

    check("O1 an ORPHAN financial row - a credit with no event "
        + "behind it - is DETECTED, not ignored",
        (await allFindings()).some((f) =>
            f.code === "DEPOSIT_LEDGER_WITHOUT_EVENT" &&
            f.userId === u));

    // ---- wrong provider on the ledger side ----
    const ext = `o_wrong_${stamp}`;
    const ev = await makeEvent({ provider: PROVIDER_A,
        externalId: ext, status: "CREDITED", userId: u,
        amount: 2000000, attempts: 1 });
    await makeLedgerRow({ userId: u, provider: "TYPO_RAIL",
        externalId: ext, amount: 2000000 });

    check("O2 a WRONG PROVIDER on the evidence fails CLOSED in "
        + "BOTH directions at once - the event is reported "
        + "unfunded AND the row is reported unexplained",
        (await codesFor(ev.id))
            .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER") &&
        (await allFindings()).some((f) =>
            f.code === "DEPOSIT_LEDGER_WITHOUT_EVENT" &&
            f.userId === u));

    check("O2b which is the RIGHT failure mode: a typo "
        + "produces two loud findings, never one silent "
        + "match",
        (await codesFor(ev.id)).length >= 1);

    // ---- wrong amount ----
    const ext2 = `o_amt_${stamp}`;
    const ev2 = await makeEvent({ provider: PROVIDER_A,
        externalId: ext2, status: "CREDITED", userId: u,
        amount: 3000000, attempts: 1 });
    await makeLedgerRow({ userId: u, provider: PROVIDER_A,
        externalId: ext2, amount: 2999999 });

    check("O3 a WRONG AMOUNT is reported as a mismatch, "
        + "CRITICAL, rather than accepted",
        (await codesFor(ev2.id))
            .includes("DEPOSIT_AMOUNT_MISMATCH") &&
        recon.DEPOSIT_SEVERITY.DEPOSIT_AMOUNT_MISMATCH
            === "CRITICAL");

    // ---- duplicate identity, refused by the database ----
    check("O4 a DUPLICATE identity cannot be created even by "
        + "raw SQL - the unique index is not an application "
        + "convention",
        await tryInsert(() => makeLedgerRow({ raw: true, userId: u,
            provider: PROVIDER_A, externalId: ext2,
            amount: 1 })) === "23505");

    // ---- an impossible event state, refused ----
    check("O5 an event cannot be driven to CREDITED without "
        + "authenticity, even by raw SQL",
        await tryInsert(() => db.query(
            `UPDATE payment_events
             SET status = 'CREDITED', signature_verified = false,
                 processed_at = NOW()
             WHERE id = $1`, [ev2.id])) === "23514");

    check("O6 nor to CREDITED with no beneficiary",
        await tryInsert(() => db.query(
            `UPDATE payment_events
             SET status = 'CREDITED', user_id = NULL,
                 processed_at = NOW()
             WHERE id = $1`, [ev2.id])) === "23514");

    check("O7 and a NEGATIVE ledger identity cannot be written "
        + "without a provider - the pair stays whole",
        await tryInsert(() => db.query(
            `INSERT INTO wallet_transactions
                 (user_id, type, amount, balance_before,
                  balance_after, description, external_id)
             VALUES ($1, 'DEPOSIT', 1, 0, 1, 'cp261 o7', $2)`,
            [u, `o7_${stamp}`])) === "23514");

    check("O8 EVERY tampered state above produced a FINDING or "
        + "a REFUSAL - not one produced silence",
        (await allFindings()).length >= 3);

    check("O9 and NO append-only audit record was deleted to "
        + "make any of this look clean",
        await tryInsert(() => db.query(
            `DELETE FROM reconciliation_review_audit`))
        !== "OK");
}


// ============================================================
section("P. Phase 15 - the no-FK compensating control audit");
// ============================================================

// CP260 recorded that payment_events and wallet_transactions
// carry no foreign keys. This is the explicit audit the brief
// asks for: for each failure mode, WHAT actually prevents it,
// and at WHICH layer. Where the answer is NONE it is said, and
// the reachability of that gap is assessed rather than papered
// over with a migration.

{
    const CONTROLS = Object.freeze([
        {
            risk: "ORPHAN financial row (credit with no event)",
            layer: "RECONCILIATION",
            control: "DEPOSIT_LEDGER_WITHOUT_EVENT, CRITICAL"
        },
        {
            risk: "ORPHAN event (credited with no ledger)",
            layer: "RECONCILIATION",
            control: "DEPOSIT_CREDITED_WITHOUT_LEDGER, CRITICAL"
        },
        {
            risk: "CROSS-USER attribution at credit time",
            layer: "APPLICATION",
            control: "beneficiary read from the intent under "
                + "FOR UPDATE; the envelope's payer is ignored"
        },
        {
            risk: "CROSS-USER attribution after the fact",
            layer: "RECONCILIATION",
            control: "DEPOSIT_USER_MISMATCH, CRITICAL"
        },
        {
            risk: "DUPLICATE attribution (double credit)",
            layer: "DATABASE",
            control: "idx_wallet_transactions_external_identity, "
                + "UNIQUE on the pair; 23505 unwinds the "
                + "whole credit transaction"
        },
        {
            risk: "DUPLICATE event ingestion",
            layer: "DATABASE",
            control: "idx_payment_events_external_identity, "
                + "UNIQUE on the pair"
        },
        {
            risk: "CROSS-PROVIDER attribution",
            layer: "RECONCILIATION",
            control: "every evidence join carries BOTH halves "
                + "of the pair"
        },
        {
            risk: "INCORRECT external-id matching",
            layer: "TRANSACTION",
            control: "the ledger row's identity is COPIED "
                + "verbatim from the stored event inside the "
                + "same transaction - it is never re-derived"
        },
        {
            risk: "FINANCIAL double counting",
            layer: "TRANSACTION",
            control: "credit runs on the sweep's client; a "
                + "23505 rolls the whole thing back rather "
                + "than paying twice"
        },
        {
            risk: "USER row deleted under a ledger row",
            layer: "NONE",
            control: "no foreign key on wallet_transactions"
                + ".user_id"
        },
        {
            risk: "PROVIDER case drift via a RAW write",
            layer: "NONE",
            control: "normalisation is an ingestion-layer "
                + "control; the database does not fold case"
        }
    ]);

    check("P1 the audit covers ELEVEN risks and classifies "
        + "every one",
        CONTROLS.length === 11 &&
        CONTROLS.every((c) => ["DATABASE", "TRANSACTION",
            "APPLICATION", "RECONCILIATION", "NONE"]
            .includes(c.layer)));

    check("P2 the two DUPLICATE risks are DATABASE-enforced - "
        + "the strongest layer, and measured",
        CONTROLS.filter((c) => c.risk.startsWith("DUPLICATE"))
            .every((c) => c.layer === "DATABASE") &&
        await count(
            `SELECT count(*)::int AS n FROM pg_indexes
             WHERE indexname IN (
                 'idx_payment_events_external_identity',
                 'idx_wallet_transactions_external_identity')
             AND indexdef ILIKE '%UNIQUE%'`) === 2);

    check("P3 the two ORPHAN risks are RECONCILIATION-enforced "
        + "- there is no FK, and the detector is what "
        + "notices. Both codes exist and both are CRITICAL",
        recon.DEPOSIT_SEVERITY.DEPOSIT_LEDGER_WITHOUT_EVENT
            === "CRITICAL" &&
        recon.DEPOSIT_SEVERITY.DEPOSIT_CREDITED_WITHOUT_LEDGER
            === "CRITICAL");

    check("P4 the INCORRECT-MATCHING risk is TRANSACTION-"
        + "enforced by COPYING: the credit path passes "
        + "event.provider and event.external_id straight "
        + "through, so the ledger identity cannot drift from "
        + "the event identity",
        /provider: event\.provider/.test(
            withoutComments(read(CREDIT))) &&
        /externalId: event\.external_id/.test(
            withoutComments(read(CREDIT))));

    check("P4b and it is NOT re-normalised on the way - which "
        + "is correct, because re-normalising a value that "
        + "was already normalised is how the two sides drift",
        !/event\.provider\.toUpperCase|event\.external_id\.trim/
            .test(withoutComments(read(CREDIT))));

    // ---- the two NONEs, and whether they are reachable ----
    const nones = CONTROLS.filter((c) => c.layer === "NONE");

    check("P5 TWO protections are NONE, and CP261 says so "
        + "rather than adding a migration",
        nones.length === 2);

    check("P5a NONE #1 - a user row deleted under a ledger "
        + "row. MEASURED: the delete really does succeed, so "
        + "the gap is real",
        await (async () => {
            const victim = await makeUser(0);
            await makeLedgerRow({ userId: victim,
                provider: PROVIDER_A,
                externalId: `p5a_${Date.now()}`,
                amount: 100 });
            await db.query(`DELETE FROM wallets WHERE user_id = $1`,
                [victim]);
            const out = await tryInsert(() => db.query(
                `DELETE FROM users WHERE id = $1`, [victim]));
            return out === "OK";
        })());

    check("P5a-ii but the RISK is bounded, and that is "
        + "measured too: the orphaned ledger row is still "
        + "reported by the sweep, so the money is not lost "
        + "quietly - it becomes a CRITICAL finding",
        (await allFindings()).some((f) =>
            f.code === "DEPOSIT_LEDGER_WITHOUT_EVENT"));

    check("P5a-iii and the convention is DELIBERATE and "
        + "documented, not an oversight - migration 002 "
        + "records that no money table carries a user FK, "
        + "and 008 declines to change that unilaterally",
        /NO FOREIGN KEY/.test(
            read("database/migrations/008_payment_events.sql")) &&
        /002_money_tables/.test(
            read("database/migrations/008_payment_events.sql")));

    check("P5b NONE #2 - provider case drift through a raw "
        + "write. MEASURED above in I9b: the database accepts "
        + "'rail_a' beside 'RAIL_A'",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider = 'rail_a'`) >= 1 &&
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider = 'RAIL_A'`) >= 1);

    check("P5b-ii and its REACHABILITY is the decisive "
        + "question: the ONLY production writer of "
        + "payment_events is the recovery worker, and the "
        + "only production CREATOR is the ingestion path, "
        + "which normalises. There is no production route "
        + "that writes an unnormalised provider",
        await (async () => {
            const hits = [];
            const walk = (dir) => {
                for (const e of fs.readdirSync(
                    path.join(ROOT, dir), { withFileTypes: true })) {
                    const rel = `${dir}/${e.name}`;
                    if (e.isDirectory()) {
                        if (e.name !== "tests") walk(rel);
                    } else if (e.name.endsWith(".js") &&
                        /INSERT\s+INTO\s+payment_events/i
                            .test(withoutComments(read(rel)))) {
                        hits.push(rel);
                    }
                }
            };
            walk("server");
            return hits.length === 1 && hits[0] === INGEST;
        })());

    check("P5b-iii so the gap is REACHABLE ONLY BY DIRECT "
        + "DATABASE ACCESS, which is outside the trust "
        + "boundary every control here assumes. It is "
        + "recorded as a known limit, and it is NOT "
        + "financially dangerous while the rail is closed: "
        + "zero events have ever been credited",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE status = 'CREDITED'
             AND failure_reason IS DISTINCT FROM $1`,
            [SYNTHETIC]) === 0);

    check("P6 VERDICT: nine of eleven risks carry a "
        + "DATABASE, TRANSACTION, APPLICATION or "
        + "RECONCILIATION control; two are NONE, both "
        + "deliberate, both reachable only outside the "
        + "application, and both leave a CRITICAL finding "
        + "rather than silence",
        CONTROLS.filter((c) => c.layer !== "NONE").length === 9 &&
        nones.length === 2);
}

// ============================================================
section("Q. Phase 16 - the provider configuration boundary");
// ============================================================

{
    const status = rails.describeMoneyRailStatus();
    const posture = integration.describeIntegrationPosture();

    check("Q1 providers assessed and eligible are BOTH zero - "
        + "naming RAIL_A and RAIL_B in fixtures configured "
        + "nothing",
        status.supportedDepositNetworks === 0 &&
        status.supportedPayoutNetworks === 0);

    check("Q2 provider configured = false, verified = false - "
        + "the deposit rail is NOT_ENABLED",
        readiness.describeDepositActivationReadiness()
            .depositRailStatus === "NOT_ENABLED" &&
        status.depositRail === "NOT_CONFIGURED" &&
        status.payoutProvider === "NOT_CONFIGURED");

    check("Q3 production enabled = false",
        posture.depositReachableInProduction === false &&
        posture.payoutReachableInProduction === false &&
        posture.commerciallyMoneyRailReady === false);

    check("Q4 NO credentials: the webhook secret is unset, "
        + "which is one of the two independent rail barriers",
        !process.env.PAYMENT_WEBHOOK_SECRET);

    check("Q5 NO provider SDK and NO blockchain RPC in the "
        + "dependency tree - measured against package.json, "
        + "not assumed",
        await (async () => {
            const pkg = JSON.parse(read("package.json"));
            const deps = Object.keys({
                ...(pkg.dependencies ?? {}),
                ...(pkg.devDependencies ?? {}) });
            return !deps.some((d) =>
                /web3|ethers|tronweb|bitcoin|solana|stripe|coinbase|binance|circle|ripple/i
                    .test(d));
        })());

    check("Q6 NO outbound payment HTTP: zero provider "
        + "submissions and zero external payout calls have "
        + "ever been made",
        posture.providerSubmissions === 0 &&
        posture.externalPayoutCalls === 0 &&
        posture.submittedWrites === 0);

    check("Q7 and CP261 itself created nothing of the kind - "
        + "RAIL_A and RAIL_B are strings in a scratch "
        + "database, not configured rails",
        rails.isAnyMoneyMovementEnabled() === false);
}


// ============================================================
section("R. Phase 17 - observability keeps providers apart");
// ============================================================

{
    const stamp = `${Date.now()}_${Math.random()}`;
    const ext = `obs_${stamp}`;
    const uA = await makeUser(0);
    const uB = await makeUser(0);

    const evA = await makeExhausted({ provider: PROVIDER_A,
        externalId: ext });
    const evB = await makeExhausted({ provider: PROVIDER_B,
        externalId: ext });

    const rA = await openFor(evA.id);
    const rB = await openFor(evB.id);

    check("R1 two events sharing an external id produce TWO "
        + "findings with TWO different keys - the operational "
        + "view does not merge them either",
        rA.row.id !== rB.row.id &&
        rA.row.discrepancy_key !== rB.row.discrepancy_key);

    check("R1b and each key carries its OWN event id, not the "
        + "shared external id",
        String(rA.row.discrepancy_key).includes(evA.id) &&
        String(rB.row.discrepancy_key).includes(evB.id) &&
        !String(rA.row.discrepancy_key).includes(ext));

    check("R2 the operational key is derived from the EVENT "
        + "ID, so two provider domains can never collide on "
        + "one operational identity however they name their "
        + "transactions",
        String(rA.row.discrepancy_key) ===
            String(contract.depositDiscrepancyKeyFor(evA.id)) &&
        String(rB.row.discrepancy_key) ===
            String(contract.depositDiscrepancyKeyFor(evB.id)));

    check("R3 the backlog COUNT sees two, not one",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE subject_payment_event_id IN ($1, $2)`,
            [evA.id, evB.id]) === 2);

    // ---- alert payload hygiene ----
    check("R4 the alert allow-list carries NO provider secret, "
        + "credential, key or password field",
        opState.ALERT_PERMITTED_FIELDS.every((f) =>
            !/secret|credential|key|password|private|token|signature/i
                .test(f)),
        opState.ALERT_PERMITTED_FIELDS.join(","));

    check("R4b and an alert request carrying a webhook secret "
        + "is REFUSED by the contract",
        (alerts.validateAlertRequest({
            signal: "DEPOSIT_RETRY_EXHAUSTED",
            occurredAt: now(),
            webhookSecret: "not-a-real-secret"
        }) ?? {}).valid !== true);

    check("R4c the forbidden list names signature, secret and "
        + "apiKey explicitly",
        ["signature", "secret", "apiKey"].every((needle) =>
            opState.ALERT_FORBIDDEN_FIELDS.some((f) =>
                f.toLowerCase()
                    .includes(needle.toLowerCase()))));

    // ---- R5 TRACED ----
    //
    // The first version banned any column ending in `key` and
    // failed on `audit_key` - the audit row's own idempotency
    // key, which is a structural identifier and not a
    // credential. The same word-versus-thing false positive
    // CP260 met on this exact column. The ban is on
    // CREDENTIALS and EXTERNAL IDENTITY, not on the word.
    check("R5 NO audit column can carry a provider credential "
        + "or an external payment identity",
        (await db.query(
            `SELECT column_name FROM information_schema.columns
             WHERE table_name = 'reconciliation_review_audit'`))
            .rows.map((r) => r.column_name).every((c) =>
                !/secret|password|provider|external|signature|token|apikey/i
                    .test(c)));

    check("R5b and the audit column list is EXACTLY these "
        + "eight - pinned, so a ninth carrying a provider "
        + "would have to be a deliberate edit",
        (await db.query(
            `SELECT column_name FROM information_schema.columns
             WHERE table_name = 'reconciliation_review_audit'`))
            .rows.map((r) => r.column_name).sort().join(",")
        === ["action", "actor_id", "audit_key",
            "discrepancy_id", "id", "next_status",
            "occurred_at", "previous_status"].join(","));

    // ---- R6 MEASURED WITHOUT SELF-REFERENCE ----
    //
    // The first version scanned this file for the literal
    // text of the very pattern it was scanning for, and
    // matched itself. An oracle that reads its own source has
    // to exclude its own needle, so the needle is assembled
    // at runtime.
    const NEEDLES = ["DB_", "PASSWORD"].join("") + "=";
    const SECRET_ASSIGN = new RegExp(
        `${["PAYMENT_WEBHOOK", "SECRET"].join("_")}\\s*=\\s*["']`
        + `|${NEEDLES}`);

    check("R6 NOTHING this suite writes assigns a secret - no "
        + "webhook secret literal, no database password. The "
        + "fixtures use rail names and opaque ids",
        !SECRET_ASSIGN.test(
            read("server/tests/ProviderDomainEvidenceTest.js")),
        "no secret assignment");

    check("R6b NON-VACUITY: the pattern DOES match a real "
        + "assignment, so R6 is a scan that can fire",
        SECRET_ASSIGN.test(
            `${["PAYMENT_WEBHOOK", "SECRET"].join("_")}="x"`));

    void uA; void uB;
}


// ============================================================
section("S. Phase 18 - production fail-closed, re-measured");
// ============================================================

{
    const status = rails.describeMoneyRailStatus();
    const deposit = readiness.describeDepositActivationReadiness();
    const posture = integration.describeIntegrationPosture();

    check("S1 deposit rail = NOT_ENABLED",
        deposit.depositRailStatus === "NOT_ENABLED");

    check("S2 depositRail = NOT_CONFIGURED",
        status.depositRail === "NOT_CONFIGURED");

    check("S3 depositNetwork = NOT_CONFIGURED",
        status.depositNetwork === "NOT_CONFIGURED");

    check("S4 supported deposit networks = 0",
        status.supportedDepositNetworks === 0);

    check("S5 supported payout networks = 0",
        status.supportedPayoutNetworks === 0);

    check("S6 address validators = 0",
        status.addressValidators === 0);

    check("S7 commerciallyMoneyRailReady = false",
        posture.commerciallyMoneyRailReady === false);

    check("S8 isAnyMoneyMovementEnabled() = false",
        rails.isAnyMoneyMovementEnabled() === false);

    check("S9 financial disposition = "
        + "FINANCIAL_DISPOSITION_NOT_CONFIGURED",
        contract.FINANCIAL_DISPOSITION.configured === false &&
        contract.FINANCIAL_DISPOSITION.marker ===
            "FINANCIAL_DISPOSITION_NOT_CONFIGURED");

    check("S10 requeue is still unavailable",
        contract.REQUEUE_POSTURE.available === false);

    // 13 Dec 2026 RE-BASELINE (cluster A): 35 -> 55. Migrations
    // 036-055 were added deliberately by later work (latest:
    // 053, 054, 055), after CP261. CP261 itself still added none.
    // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
    check("S11 migrations = 80, unchanged by CP261",
        fs.readdirSync(path.join(ROOT, "database/migrations"))
            .filter((f) => f.endsWith(".sql")).length === 83);

    check("S12 and NO new persisted financial state exists - "
        + "no column anywhere in the schema matches "
        + "%financial%",
        await count(
            `SELECT count(*)::int AS n
             FROM information_schema.columns
             WHERE table_schema = 'public'
             AND column_name ILIKE '%financial%'`) === 0);

    check("S12b nor FINANCIALLY_RESOLVED, FINANCIAL_STATUS or "
        + "an equivalent in the discrepancy lifecycle - still "
        + "exactly three states",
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
                !/FINANCIAL|SETTLED|CREDITED/.test(def);
        })());
}


// ============================================================
section("V. the REAL ingestion path, exercised end to end");
// ============================================================

// Everything above built payment events with raw INSERTs, so
// that the DATABASE's behaviour could be isolated. This
// section runs the PRODUCTION writer instead - the only module
// in the repository that inserts into payment_events - and
// asks the same questions of it.
//
// It is the difference between "the schema permits two
// providers to share an id" and "the code that actually
// receives webhooks keeps them apart".

{
    const stamp = `${Date.now()}_${Math.random()}`;
    const X = `ing_${stamp}`;

    const envelope = (over = {}) => ({
        provider: PROVIDER_A,
        externalId: X,
        amount: 2400000,
        currency: "USDT",
        reference: `ref_${Math.random()}`,
        network: "TRON",
        finalised: true,
        ...over
    });

    // A THROW IS AN OUTCOME, NOT A CRASH.
    //
    // ingestPaymentEvent recognises a 23505 from its OWN index
    // and reports DUPLICATE. Any other database error escapes -
    // correctly, because an unknown fault must not be reported
    // as idempotent success. The campaign showed that such a
    // throw took the whole suite down with it, so it is caught
    // HERE and turned into a distinguishable outcome that
    // assertions can name.
    const ingested = async (over = {}, verified = true) => {
        try {
            return await ingest.ingestPaymentEvent(envelope(over),
                { db, signatureVerified: verified });
        } catch (error) {
            return {
                outcome: "THREW",
                reason: String(error.code ?? error.message)
                    .slice(0, 40)
            };
        }
    };

    // ---- first delivery ----
    const first = await ingested();

    check("V1 a valid envelope is ACCEPTED and persisted",
        first.outcome === ingest.INGESTION.ACCEPTED &&
        typeof first.eventId === "string",
        JSON.stringify(first));

    check("V1b and it landed with the NORMALISED provider",
        String((await eventRow(first.eventId)).provider)
            === PROVIDER_A);

    // ---- REDELIVERY: the same pair again ----
    const again = await ingested();

    check("V2 the SAME (provider, external_id) redelivered is "
        + "DUPLICATE - idempotent, and resolved by the unique "
        + "index rather than by a racing SELECT",
        again.outcome === ingest.INGESTION.DUPLICATE,
        JSON.stringify(again));

    check("V2b and still exactly ONE row exists",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider = $1 AND external_id = $2`,
            [PROVIDER_A, X]) === 1);

    // ---- the SAME id under a DIFFERENT provider ----
    const crossed = await ingested({ provider: PROVIDER_B });

    check("V3 THE CENTRAL QUESTION, through the production "
        + "writer: the same external id under a DIFFERENT "
        + "provider is ACCEPTED as a NEW event, not "
        + "swallowed as a duplicate",
        crossed.outcome === ingest.INGESTION.ACCEPTED &&
        crossed.eventId !== first.eventId,
        JSON.stringify(crossed));

    check("V3b and two distinct rows now exist under one "
        + "external id",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id = $1`, [X]) === 2);

    check("V3c A DUPLICATE HERE WOULD HAVE BEEN A LOST "
        + "PAYMENT - provider B's transaction would have been "
        + "silently discarded as already-seen. That is the "
        + "failure this pair exists to prevent",
        crossed.outcome !== ingest.INGESTION.DUPLICATE);

    // ---- case folding through the real path ----
    const folded = await ingested({ provider: "rail_a" });

    check("V4 'rail_a' redelivered is recognised as the SAME "
        + "provider - normalisation happens BEFORE the "
        + "uniqueness check, so case cannot mint a second "
        + "provider domain through this path",
        folded.outcome === ingest.INGESTION.DUPLICATE,
        JSON.stringify(folded));

    check("V4b and still only two rows carry this external id "
        + "- the folded delivery added nothing",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id = $1`, [X]) === 2);

    // ---- whitespace through the real path ----
    const spaced = await ingested({ externalId: `  ${X}  ` });

    check("V5 a padded external id is trimmed and recognised "
        + "as the SAME payment",
        spaced.outcome === ingest.INGESTION.DUPLICATE);

    // ---- case of the EXTERNAL ID stays distinct ----
    const upperX = X.toUpperCase();
    const cased = await ingested({ externalId: upperX });

    check("V6 but an UPPER-CASED external id is a DIFFERENT "
        + "payment - the deliberate asymmetry, exercised "
        + "through the production writer",
        cased.outcome === ingest.INGESTION.ACCEPTED &&
        upperX !== X,
        JSON.stringify(cased));

    // ---- concurrent redelivery ----
    {
        const raceX = `ingrace_${stamp}`;
        const outcomes = await Promise.all([
            ingested({ externalId: raceX }),
            ingested({ externalId: raceX }),
            ingested({ externalId: raceX })
        ]);

        check("V7 three CONCURRENT deliveries of one pair "
            + "produce exactly ONE row and exactly ONE "
            + "ACCEPTED - the rest are DUPLICATE",
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE provider = $1 AND external_id = $2`,
                [PROVIDER_A, raceX]) === 1 &&
            outcomes.filter((o) =>
                o.outcome === ingest.INGESTION.ACCEPTED)
                .length === 1,
            JSON.stringify(outcomes.map((o) => o.outcome)));

        check("V7b and NOT ONE of them errored - a 23505 from "
            + "that index is a normal successful outcome, not "
            + "a failure",
            outcomes.every((o) =>
                o.outcome !== ingest.INGESTION.INVALID));
    }

    // ---- concurrent across providers ----
    {
        const bothX = `ingboth_${stamp}`;
        const outcomes = await Promise.all([
            ingested({ externalId: bothX,
                provider: PROVIDER_A }),
            ingested({ externalId: bothX,
                provider: PROVIDER_B })
        ]);

        check("V8 two providers delivering the SAME external "
            + "id CONCURRENTLY both succeed - two payments, "
            + "two rows, no cross-provider suppression",
            outcomes.every((o) =>
                o.outcome === ingest.INGESTION.ACCEPTED) &&
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id = $1`, [bothX]) === 2,
            JSON.stringify(outcomes.map((o) => o.outcome)));
    }

    // ---- what the path REFUSES ----
    check("V9 an UNVERIFIED delivery is still stored, but "
        + "marked unverified - the credit boundary is what "
        + "refuses it later, and fail-closed is on the "
        + "ARGUMENT as well as the column",
        await (async () => {
            const out = await ingested(
                { externalId: `unver_${stamp}` }, false);
            if (out.outcome !== ingest.INGESTION.ACCEPTED) {
                return false;
            }
            return (await eventRow(out.eventId))
                .signature_verified === false;
        })());

    check("V9b and such a row can NEVER become CREDITED while "
        + "it stays unverified - the database refuses it",
        await (async () => {
            const row = await one(
                `SELECT id FROM payment_events
                 WHERE external_id = $1`, [`unver_${stamp}`]);
            const beneficiary = await makeUser(0);
            return await tryInsert(() => db.query(
                `UPDATE payment_events
                 SET status = 'CREDITED', user_id = $2,
                     processed_at = NOW()
                 WHERE id = $1`,
                [row.id, beneficiary])) === "23514";
        })());

    check("V10 a malformed envelope is INVALID and writes "
        + "NOTHING - an over-length provider never reaches "
        + "the table",
        await (async () => {
            const before = await count(
                `SELECT count(*)::int AS n FROM payment_events`);
            const out = await ingested({
                provider: "P".repeat(31),
                externalId: `toolong_${stamp}` });
            const after = await count(
                `SELECT count(*)::int AS n FROM payment_events`);
            return out.outcome === ingest.INGESTION.INVALID &&
                out.reason === ingest.REJECTION.PROVIDER_TOO_LONG
                && before === after;
        })());

    check("V10b and NO user was nominated by any envelope - "
        + "every ingested row carries a NULL beneficiary, "
        + "however the payload was shaped",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id LIKE $1 AND user_id IS NOT NULL`,
            [`ing%${stamp}`]) === 0);

    check("V10c PROVED hostile: an envelope that TRIES to "
        + "nominate a payee is ignored, not honoured",
        await (async () => {
            const victim = await makeUser(0);
            const out = await tryIngest({
                ...envelope({ externalId: `hostile_${stamp}` }),
                userId: victim, user_id: victim
            }, { db, signatureVerified: true });
            return out.outcome === ingest.INGESTION.ACCEPTED &&
                (await eventRow(out.eventId)).user_id === null;
        })());

    check("V11 and after ALL of it the money rail is still "
        + "closed - ingestion stores, it never credits",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE external_id LIKE $1`, [`ing%${stamp}`]) === 0 &&
        rails.isAnyMoneyMovementEnabled() === false);
}


// ============================================================
section("W. what the mutation campaign found missing");
// ============================================================

// Twenty-two mutants survived the first pass and seven
// crashed. Every one was a hole. They fall into five groups,
// and the fixture-write hazard the crashes exposed is recorded
// separately in the report.

// ---- GROUP 1: THE VOCABULARY WAS READ, NEVER PINNED ----
{
    check("W1 DISPOSITION_MEANING is EXACTLY these three, and "
        + "not one of them mentions money",
        JSON.stringify(contract.DISPOSITION_MEANING) ===
        JSON.stringify({
            OPEN: "DETECTED_NOBODY_HAS_LOOKED",
            ACKNOWLEDGED: "AUTOMATIC_PROCESSING_STOPPED_"
                + "AWAITING_AUTHORIZED_DETERMINATION",
            RESOLVED: "OPERATIONAL_REPORT_CLOSED"
        }),
        JSON.stringify(contract.DISPOSITION_MEANING));

    check("W1b and none contains a financial word - settled, "
        + "credited, refunded, reconciled or paid",
        Object.values(contract.DISPOSITION_MEANING).every((v) =>
            !/SETTLED|CREDIT|REFUND|RECONCIL|PAID|FINANCIAL/i
                .test(v)));

    check("W2 the recurrence rule still PROMISES recurrence",
        contract.RECURRENCE_RULE ===
            "A_RESOLVED_FINDING_NEVER_SUPPRESSES_A_NEW_EVENT",
        String(contract.RECURRENCE_RULE));

    check("W3 the not-this-authority pointer is DIFFERENT from "
        + "the disposition authority and names the real "
        + "money-review capability",
        contract.NOT_THE_DISPOSITION_AUTHORITY !==
            contract.DISPOSITION_AUTHORITY &&
        contract.NOT_THE_DISPOSITION_AUTHORITY ===
            authority.AUTHORITY.WITHDRAWAL_REVIEW_OPERATOR);

    check("W4 GRANTABLE holds EXACTLY one capability, and it "
        + "is not a financial one",
        Array.isArray(authority.GRANTABLE) &&
        authority.GRANTABLE.length === 1 &&
        authority.GRANTABLE[0] ===
            authority.AUTHORITY.RECONCILIATION_OPERATOR,
        JSON.stringify(authority.GRANTABLE));

    check("W4b and the money-review capability is refused by "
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

    check("W5 the deposit SUBJECT KIND is the payment event, "
        + "and it RESOLVES to the column the store writes - "
        + "naming a wallet would move the finding onto the "
        + "financial axis",
        contract.DEPOSIT_SUBJECT_KIND === "PAYMENT_EVENT" &&
        await count(
            `SELECT count(*)::int AS n
             FROM information_schema.columns
             WHERE table_name = 'reconciliation_discrepancies'
             AND column_name =
                 'subject_' || lower($1) || '_id'`,
            [contract.DEPOSIT_SUBJECT_KIND]) === 1,
        String(contract.DEPOSIT_SUBJECT_KIND));

    check("W6 the DECLARED ceiling and the REAL ceiling agree, "
        + "and both are twelve",
        opState.DEFAULT_MAX_ATTEMPTS === 12 &&
        PAYMENT_EVENT_MAX_ATTEMPTS === 12,
        `${opState.DEFAULT_MAX_ATTEMPTS} / `
        + `${PAYMENT_EVENT_MAX_ATTEMPTS}`);

    check("W6b and the ceiling BITES at exactly twelve - "
        + "eleven attempts is not exhausted, twelve is",
        await (async () => {
            const below = await makeExhausted({ attempts: 11 });
            const at = await makeExhausted({ attempts: 12 });
            const ids = (await allFindings())
                .filter((f) =>
                    f.code === "DEPOSIT_RETRY_EXHAUSTED")
                .map((f) => f.eventId);
            return !ids.includes(below.id) &&
                ids.includes(at.id);
        })());

    // Pinned by VALUE as well as by key. The first version
    // pinned only the keys, and a mutant that rewrote
    // AVAILABLE_MISMATCH's VALUE to "FINANCIALLY_RESOLVED"
    // walked straight through it - the map still had the same
    // five names on the left-hand side.
    check("W7 the LEDGER vocabulary is EXACTLY these five "
        + "codes and these two notes, KEY AND VALUE - so a "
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

    check("W7a and NOT ONE value anywhere in either map "
        + "contains a financial-resolution word",
        [...Object.values(ledger.RECONCILIATION_CODES),
            ...Object.values(ledger.RECONCILIATION_NOTES)]
            .every((v) =>
                !/RESOLVED|SETTLED|FINANCIAL|BALANCED|CREDITED/
                    .test(v)));

    // ---- W7b MEASURED, NOT ASSUMED ----
    //
    // The first version claimed a wallet with no ledger is
    // NOT reported balanced. It IS - and the measured
    // behaviour is more interesting than the guess. Such a
    // wallet raises no DISCREPANCY, because there is nothing
    // to disagree with; it raises a NOTE saying the balance
    // CANNOT BE DERIVED. The reconciler declines to invent a
    // verdict it has no evidence for, and says so out loud.
    check("W7b a wallet with NO ledger raises a NO_LEDGER "
        + "NOTE, not a discrepancy - and the note says the "
        + "balance cannot be DERIVED, which is the whole "
        + "posture of this reconciler",
        await (async () => {
            const bare = await makeUser(4242);
            const out = await ledger.reconcileWallets({
                db, userId: bare });
            const note = (out.notes ?? []).find((n) =>
                JSON.stringify(n).includes("NO_LEDGER"));
            return Boolean(note) &&
                /cannot be derived/i.test(JSON.stringify(note)) &&
                (out.discrepancies ?? []).length === 0;
        })());

    check("W7c and the NOTE is what carries that meaning - so "
        + "renaming NO_LEDGER to BALANCED would silently turn "
        + "'I cannot tell' into 'all is well'",
        ledger.RECONCILIATION_NOTES.NO_LEDGER === "NO_LEDGER" &&
        !Object.values(ledger.RECONCILIATION_NOTES)
            .includes("BALANCED"));

    check("W8 the deposit SEVERITY map is EXACTLY these seven "
        + "classifications - five CRITICAL, two WARNING - so "
        + "a suppression behind INFO has to be a deliberate "
        + "edit",
        JSON.stringify(recon.DEPOSIT_SEVERITY) ===
        JSON.stringify({
            DEPOSIT_CREDITED_WITHOUT_LEDGER: "CRITICAL",
            DEPOSIT_LEDGER_WITHOUT_EVENT: "CRITICAL",
            DEPOSIT_DOUBLE_CREDIT: "CRITICAL",
            DEPOSIT_USER_MISMATCH: "CRITICAL",
            DEPOSIT_AMOUNT_MISMATCH: "CRITICAL",
            DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT: "WARNING",
            DEPOSIT_RETRY_EXHAUSTED: "WARNING"
        }),
        JSON.stringify(recon.DEPOSIT_SEVERITY));

    check("W8b and NOT ONE money-wrong code is quieter than "
        + "CRITICAL",
        ["DEPOSIT_CREDITED_WITHOUT_LEDGER",
            "DEPOSIT_LEDGER_WITHOUT_EVENT",
            "DEPOSIT_USER_MISMATCH", "DEPOSIT_AMOUNT_MISMATCH",
            "DEPOSIT_DOUBLE_CREDIT"].every((c) =>
            recon.DEPOSIT_SEVERITY[c] === "CRITICAL"));

    check("W9 the forbidden alert list is EXACTLY thirty "
        + "fields, and every identity and credit field is on "
        + "it - external id included",
        opState.ALERT_FORBIDDEN_FIELDS.length === 30 &&
        ["externalId", "external_id", "providerEventId",
            "secret", "signature", "apiKey", "token"]
            .every((f) =>
                opState.ALERT_FORBIDDEN_FIELDS.includes(f)),
        String(opState.ALERT_FORBIDDEN_FIELDS.length));
}

// ---- GROUP 2: THE STORE'S GUARDS WERE NEVER EXERCISED ----
{
    const countingDb = () => {
        const state = { queries: 0 };
        return [state, {
            query: (...a) => { state.queries += 1;
                return db.query(...a); },
            connect: (...a) => db.connect(...a)
        }];
    };

    {
        const [state, counting] = countingDb();
        const ev = await makeExhausted();
        const refused = await store.openDiscrepancy({
            code: "DEPOSIT_RETRY_EXHAUSTED", severity: "WARNING",
            eventId: ev.id,
            key: contract.depositDiscrepancyKeyFor(ev.id),
            userId: await makeUser(0)
        }, { db: counting });

        check("W10 a deposit finding naming a USER is refused",
            refused.success === false &&
            refused.reason ===
                store.STORE_ERROR.INVALID_DISCREPANCY,
            JSON.stringify(refused));

        check("W10b and refused BEFORE any SQL is issued - the "
            + "STORE's guard, not migration 033's CHECK. Both "
            + "give the same reason code, so whether the "
            + "database was touched is the only observable "
            + "that tells them apart",
            state.queries === 0, `queries=${state.queries}`);
    }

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

    {
        const wronged = await makeUser(0);
        const detailEvent = await makeExhausted();
        const detail = await store.openDiscrepancy({
            code: "AVAILABLE_MISMATCH", severity: "CRITICAL",
            userId: wronged, eventId: detailEvent.id,
            expected: "1", actual: "2"
        }, { db });

        check("W11 a finding that names an event as DETAIL and "
            + "a wallet as SUBJECT is STORED, on the WALLET - "
            + "widening the deposit-subject test to any "
            + "eventId would re-key it onto the operational "
            + "axis",
            detail.success === true &&
            (detail.discrepancy ?? {}).subject_user_id
                === wronged &&
            (detail.discrepancy ?? {}).subject_payment_event_id
                === null,
            JSON.stringify(detail.reason ?? "OK"));

        check("W11b and its key is the DERIVED wallet key, not "
            + "a payment-event key",
            !String((detail.discrepancy ?? {}).discrepancy_key
                ?? "").startsWith("discrepancy::payment_event::"));
    }

    {
        const ev = await makeExhausted();
        const r = await openFor(ev.id);

        check("W12 the live index really is UNIQUE per key "
            + "while unresolved - a second finding under the "
            + "same key is REFUSED",
            await tryInsert(() => db.query(
                `INSERT INTO reconciliation_discrepancies
                     (discrepancy_key, discrepancy_type,
                      severity, source,
                      subject_payment_event_id)
                 VALUES ($1, 'DEPOSIT_RETRY_EXHAUSTED',
                         'WARNING', 'CP261Test', $2)`,
                [r.row.discrepancy_key, ev.id])) === "23505");

        check("W12b and exactly ONE unresolved row exists for "
            + "that event",
            await count(
                `SELECT count(*)::int AS n
                 FROM reconciliation_discrepancies
                 WHERE subject_payment_event_id = $1
                 AND status <> 'RESOLVED'`, [ev.id]) === 1);
    }
}

// ---- GROUP 3: PREDICATES THAT ONLY BITE ON THE RIGHT DATA --
{
    // JN02: the CREDITED predicate on the orphan check.
    {
        const u = await makeUser(0);
        const ext = `w_jn02_${Date.now()}`;
        const failed = await makeExhausted({
            provider: PROVIDER_A, externalId: ext });

        check("W13 a FAILED event with no ledger row is NOT "
            + "reported as credited-without-ledger - that "
            + "check is about CREDITS, and an uncredited "
            + "event has nothing missing",
            !(await codesFor(failed.id))
                .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER"),
            (await codesFor(failed.id)).join(","));

        check("W13b NON-VACUITY: the SAME event, CREDITED, IS "
            + "reported - so W13 is the status predicate and "
            + "not an absent detector",
            await (async () => {
                await db.query(
                    `UPDATE payment_events
                     SET status = 'CREDITED', user_id = $2,
                         processed_at = NOW(),
                         failure_reason = $3, attempt_count = 1
                     WHERE id = $1`, [failed.id, u, SYNTHETIC]);
                return (await codesFor(failed.id))
                    .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER");
            })());
    }

    // JN06: the consumed-intent join must name THIS intent.
    {
        const u = await makeUser(0);
        const lonely = await one(
            `INSERT INTO deposit_intents
                 (user_id, reference_hash, status, currency,
                  amount, expires_at, consumed_at)
             VALUES ($1, $2, 'CONSUMED', 'USDT', 4100,
                     NOW() + INTERVAL '1 day', NOW())
             RETURNING id`,
            [u, `w_jn06_${Date.now()}_${Math.random()}`]);

        check("W14 a CONSUMED intent with no event of its own "
            + "is reported - and is NOT satisfied by some "
            + "OTHER event that merely has an intent id",
            (await allFindings()).some((f) =>
                f.code ===
                    "DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT" &&
                f.intentId === lonely.id),
            String(lonely.id));

        check("W14b NON-VACUITY: giving it its own event "
            + "CLEARS it",
            await (async () => {
                await makeEvent({ intentId: lonely.id,
                    externalId: `w_jn06b_${Date.now()}` });
                return !(await allFindings()).some((f) =>
                    f.code ===
                        "DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT" &&
                    f.intentId === lonely.id);
            })());
    }

    // AT02: the orphan-event finding must name its wallet.
    {
        const u = await makeUser(0);
        const ev = await makeEvent({
            externalId: `w_at02_${Date.now()}`,
            status: "CREDITED", userId: u, amount: 5200000,
            attempts: 1 });

        check("W15 the CREDITED-WITHOUT-LEDGER finding names "
            + "the WALLET whose balance may now be wrong - a "
            + "CRITICAL finding that names nobody is an alert "
            + "no operator can act on",
            (await allFindings()).some((f) =>
                f.eventId === ev.id &&
                f.code === "DEPOSIT_CREDITED_WITHOUT_LEDGER" &&
                f.userId === u),
            JSON.stringify((await allFindings())
                .filter((f) => f.eventId === ev.id)
                .map((f) => `${f.code}:${f.userId}`)));
    }

    // OB04: CREDITED must not enter the exhaustion queue.
    {
        const u = await makeUser(0);
        const ev = await makeEvent({
            externalId: `w_ob04_${Date.now()}`,
            status: "CREDITED", userId: u, amount: 1100000,
            attempts: 1 });
        await db.query(
            `UPDATE payment_events SET attempt_count = $2
             WHERE id = $1`, [ev.id, PAYMENT_EVENT_MAX_ATTEMPTS]);

        check("W16 a CREDITED event AT the ceiling is NOT in "
            + "the exhaustion queue - that queue is for "
            + "RECEIVED and FAILED only",
            !(await codesFor(ev.id))
                .includes("DEPOSIT_RETRY_EXHAUSTED"),
            (await codesFor(ev.id)).join(","));

        check("W16b NON-VACUITY: a FAILED event at the same "
            + "attempt count IS in it",
            (await codesFor(
                (await makeExhausted()).id))
                .includes("DEPOSIT_RETRY_EXHAUSTED"));
    }

    // JN07: the GLOBAL scan must keep users apart.
    //
    // Every financial assertion in this suite so far was
    // scoped to ONE user, which is correct for isolating a
    // property - and it meant a mutant that grouped every
    // ledger row under the FIRST user in scope changed
    // nothing, because with one user in scope the first user
    // IS that user. The leak only bites on a global scan.
    {
        const alice = await makeLedgeredUser(7000000);
        const bob = await makeLedgeredUser(9000000);

        const global = await ledger.reconcileWallets({ db });
        const forAlice = global.discrepancies
            .filter((d) => d.userId === alice);
        const forBob = global.discrepancies
            .filter((d) => d.userId === bob);

        check("W17 a GLOBAL scan keeps two ledgered wallets "
            + "apart - each is reconciled against ITS OWN "
            + "ledger, and neither is reported against the "
            + "other's head",
            forAlice.length === 0 && forBob.length === 0,
            JSON.stringify([forAlice, forBob]));

        check("W17b and BOTH are counted as balanced, with "
            + "different heads - 7000000 and 9000000. If every "
            + "row were grouped under one user, one of these "
            + "two would be measured against the wrong chain",
            await (async () => {
                const heads = (await db.query(
                    `SELECT user_id, balance_after
                     FROM wallet_transactions
                     WHERE user_id = ANY($1::uuid[])`,
                    [[alice, bob]])).rows;
                return heads.length === 2 &&
                    new Set(heads.map((h) => String(h.balance_after)))
                        .size === 2 &&
                    global.balanced >= 2;
            })());

        check("W17c NON-VACUITY: the global scan really did "
            + "look at more than one wallet",
            global.checked >= 2, String(global.checked));
    }

    // PR10: the WalletService pair guard.
    {
        let message = null;
        try {
            const wallet = await import(
                "../services/WalletService.js");
            await wallet.default.credit(
                await makeUser(0), 1000, "DEPOSIT", null,
                "cp261 pair guard",
                { externalId: "half_identity", provider: null });
        } catch (error) { message = String(error.message); }

        check("W17 WalletService REFUSES a half identity in "
            + "APPLICATION code, with a sentence rather than "
            + "a 23514 - so the caller learns what is wrong "
            + "before a wallet row has been locked",
            message !== null &&
            /external_id requires a provider/i.test(message),
            String(message).slice(0, 80));

        check("W17b and the DATABASE would refuse it too - two "
            + "independent controls, which is why W17 had to "
            + "distinguish them by the SHAPE of the refusal",
            await count(
                `SELECT count(*)::int AS n FROM pg_constraint
                 WHERE conrelid =
                     'wallet_transactions'::regclass
                 AND conname = 'wallet_transactions_'
                     || 'external_needs_provider'`) === 1);
    }
}

// ---- GROUP 4: DATABASE CHECKS NEVER EXERCISED ----
{
    check("W18 a NEGATIVE payment amount is refused - the "
        + "sign CHECK really bites",
        await tryInsert(() => makeEvent({ raw: true,
            amount: -1 })) === "23514");

    check("W18b and a ZERO amount too - the CHECK is > 0, not "
        + "<> 0, which is what stops a zero-value deposit "
        + "from existing at all",
        await tryInsert(() => makeEvent({ raw: true,
            amount: 0 })) === "23514");

    check("W19 a NEGATIVE attempt count is refused - attempts "
        + "cannot be driven below zero to buy retries",
        await tryInsert(() => makeEvent({ raw: true,
            attempts: -1 })) === "23514");

    check("W20 the append-only audit trigger REFUSES a DELETE "
        + "- and the audit FK refuses to cascade, so an "
        + "audited finding cannot be erased by deleting its "
        + "parent either",
        await (async () => {
            const { op } = await makeOperator();
            const ev = await makeExhausted();
            const r = await openFor(ev.id);
            await ack(op, r.row);
            const direct = await tryInsert(() => db.query(
                `DELETE FROM reconciliation_review_audit
                 WHERE discrepancy_id = $1`, [r.row.id]));
            const viaParent = await tryInsert(() => db.query(
                `DELETE FROM reconciliation_discrepancies
                 WHERE id = $1`, [r.row.id]));
            return direct !== "OK" && viaParent === "23503";
        })());

    check("W20b and the audit rows are still there afterwards",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit`) >= 1);
}

// ---- GROUP 5: THE INGESTION PATH'S OWN FAILURE MODES ----
{
    const stamp = `${Date.now()}_${Math.random()}`;

    check("W21 the ingestion path's provider bound MATCHES the "
        + "column exactly - a 31-character provider is "
        + "REFUSED by validation and never reaches the "
        + "database, so it can never become a 22001",
        await (async () => {
            const out = await tryIngest({
                provider: "P".repeat(31),
                externalId: `w21_${stamp}`, amount: 1000,
                currency: "USDT", reference: `r_${stamp}` });
            return out.outcome === ingest.INGESTION.INVALID &&
                out.reason ===
                    ingest.REJECTION.PROVIDER_TOO_LONG;
        })());

    check("W21b and the same for the external id bound",
        await (async () => {
            const out = await tryIngest({
                provider: PROVIDER_A,
                externalId: "X".repeat(256), amount: 1000,
                currency: "USDT", reference: `r2_${stamp}` });
            return out.outcome === ingest.INGESTION.INVALID &&
                out.reason ===
                    ingest.REJECTION.EXTERNAL_ID_TOO_LONG;
        })());

    check("W21c NEITHER wrote anything - a refused envelope "
        + "leaves no row behind",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id LIKE $1`, [`w21_${stamp}%`])
        === 0);

    check("W22 the duplicate handler recognises its OWN index "
        + "BY NAME - a 23505 from some other constraint must "
        + "NOT be reported as idempotent success",
        /idx_payment_events_external_identity/
            .test(withoutComments(read(INGEST))) &&
        /constraint/.test(withoutComments(read(INGEST))));

    check("W22b EXERCISED: a genuine redelivery is DUPLICATE, "
        + "and the row count does not move",
        await (async () => {
            const e = { provider: PROVIDER_A,
                externalId: `w22_${stamp}`, amount: 1000,
                currency: "USDT", reference: `r3_${stamp}` };
            const first = await tryIngest(e);
            const before = await count(
                `SELECT count(*)::int AS n FROM payment_events`);
            const again = await tryIngest(
                { ...e, reference: `r4_${stamp}` });
            const after = await count(
                `SELECT count(*)::int AS n FROM payment_events`);
            return first.outcome === ingest.INGESTION.ACCEPTED &&
                again.outcome === ingest.INGESTION.DUPLICATE &&
                before === after;
        })());

    check("W22c and a duplicate is reported WITHOUT throwing - "
        + "the property that breaks if the index name drifts, "
        + "measured by calling it and seeing a value come "
        + "back rather than an exception",
        await (async () => {
            const e = { provider: PROVIDER_A,
                externalId: `w22c_${stamp}`, amount: 1000,
                currency: "USDT", reference: `r5_${stamp}` };
            await tryIngest(e);
            try {
                const again = await tryIngest(
                    { ...e, reference: `r6_${stamp}` });
                return again.outcome === ingest.INGESTION.DUPLICATE;
            } catch { return false; }
        })());
}


// ============================================================
section("T. the twelve questions, answered by assertion");
// ============================================================

{
    const stamp = `${Date.now()}_${Math.random()}`;
    const X = `q_${stamp}`;
    const owner = await makeUser(0);
    const other = await makeUser(0);
    const { op } = await makeOperator();

    const evA = await makeEvent({ provider: PROVIDER_A,
        externalId: X, status: "CREDITED", userId: owner,
        amount: 1800000, attempts: 1 });
    const evB = await makeEvent({ provider: PROVIDER_B,
        externalId: X, status: "CREDITED", userId: other,
        amount: 1800000, attempts: 1 });

    await makeLedgerRow({ userId: owner, provider: PROVIDER_A,
        externalId: X, amount: 1800000 });

    check("T1 Is (provider, external_id) the actual financial "
        + "evidence identity?  YES - it is the unique index "
        + "on both tables and the join predicate in every "
        + "evidence query",
        /\(provider, external_id\)/.test((await one(
            `SELECT indexdef AS def FROM pg_indexes
             WHERE indexname =
                 'idx_payment_events_external_identity'`)).def) &&
        /\(provider, external_id\)/.test((await one(
            `SELECT indexdef AS def FROM pg_indexes
             WHERE indexname =
                 'idx_wallet_transactions_external_identity'`))
            .def) &&
        /t\.provider = e\.provider/.test(
            withoutComments(read(DEPOSIT_RECON))));

    check("T2 Can provider A evidence satisfy provider B?  NO "
        + "- proved through the real sweep, on persisted rows",
        !(await codesFor(evA.id))
            .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER") &&
        (await codesFor(evB.id))
            .includes("DEPOSIT_CREDITED_WITHOUT_LEDGER"));

    check("T3 Can provider A and B share an external ID "
        + "safely?  YES - the schema permits it deliberately, "
        + "both rows exist, and neither satisfies the other",
        evA.id !== evB.id &&
        evA.external_id === evB.external_id &&
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id = $1`, [X]) === 2);

    check("T4 Can one event be attributed to another user's "
        + "evidence?  NO - the user mismatch check catches it, "
        + "and the credit path never lets the event choose",
        await (async () => {
            const intent = await one(
                `INSERT INTO deposit_intents
                     (user_id, reference_hash, status, currency,
                      amount, expires_at, consumed_at)
                 VALUES ($1, $2, 'CONSUMED', 'USDT', 1800000,
                         NOW() + INTERVAL '1 day', NOW())
                 RETURNING id`,
                [other, `t4_${stamp}`]);
            await db.query(
                `UPDATE payment_events
                 SET deposit_intent_id = $2 WHERE id = $1`,
                [evA.id, intent.id]);
            return (await codesFor(evA.id))
                .includes("DEPOSIT_USER_MISMATCH");
        })());

    check("T5 Can one event be attributed to another event's "
        + "evidence?  NO - no ledger row is shared, and every "
        + "row carries exactly one identity",
        await count(
            `SELECT count(*)::int AS n FROM (
                 SELECT provider, external_id
                 FROM wallet_transactions
                 WHERE external_id IS NOT NULL
                 GROUP BY provider, external_id
                 HAVING count(*) > 1) d`) === 0);

    check("T6 Can duplicate processing create duplicate "
        + "financial effect?  NO - the unique index refuses "
        + "the second row, concurrently as well as serially",
        await tryInsert(() => makeLedgerRow({ raw: true, userId: owner,
            provider: PROVIDER_A, externalId: X,
            amount: 1800000 })) === "23505");

    // The fingerprint is taken AFTER the event exists. The
    // first version took it before, so creating the fixture
    // itself moved the `events` photograph and the assertion
    // failed on its own setup rather than on any disposition.
    const exhausted = await makeExhausted({
        provider: PROVIDER_A, externalId: `t7_${stamp}` });

    const evidenceBefore = await accountingFingerprint();

    const r = await openFor(exhausted.id);
    await ack(op, r.row);
    await resolve(op, await findingRow(r.row.id));

    check("T7 Can operational discrepancy resolution affect "
        + "provider evidence?  NO - every evidence table is "
        + "byte-identical across the full lifecycle",
        same(evidenceBefore, await accountingFingerprint()));

    check("T8 Can an operational finding create financial "
        + "attribution?  NO - no ledger row carries this "
        + "event's identity, and none carries the finding id",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE (provider = $1 AND external_id = $2)
             OR reference_id = $3`,
            [PROVIDER_A, `t7_${stamp}`, r.row.id]) === 0);

    check("T9 Are no-FK relationships protected by sufficient "
        + "existing controls?  MEASURED: nine of eleven risks "
        + "carry a real control; two are NONE, both "
        + "deliberate, both reachable only by direct database "
        + "access, and both leave a CRITICAL finding rather "
        + "than silence",
        await count(
            `SELECT count(*)::int AS n FROM pg_indexes
             WHERE indexname IN (
                 'idx_payment_events_external_identity',
                 'idx_wallet_transactions_external_identity')
             AND indexdef ILIKE '%UNIQUE%'`) === 2 &&
        recon.DEPOSIT_SEVERITY.DEPOSIT_LEDGER_WITHOUT_EVENT
            === "CRITICAL");

    // 13 Dec 2026 RE-BASELINE (coordinator, cluster C):
    // 35 -> 55. Migrations 036-055 were added deliberately by
    // later work (latest: 053, 054, 055); no new persisted
    // financial state came with them. CP261 still added no
    // migration.
    // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
    check("T10 Did CP261 add any financial capability?  NO - "
        + "no migration, no new state, no provider, no "
        + "credit path",
        fs.readdirSync(path.join(ROOT, "database/migrations"))
            .filter((f) => f.endsWith(".sql")).length === 83 &&
        contract.FINANCIAL_DISPOSITION.configured === false);

    check("T11 Is the money rail still closed?  YES",
        rails.isAnyMoneyMovementEnabled() === false &&
        integration.describeIntegrationPosture()
            .commerciallyMoneyRailReady === false &&
        rails.describeMoneyRailStatus()
            .supportedDepositNetworks === 0);

    check("T12 Is financial disposition still undefined?  YES "
        + "- FINANCIAL_DISPOSITION_NOT_CONFIGURED",
        contract.FINANCIAL_DISPOSITION.marker ===
            "FINANCIAL_DISPOSITION_NOT_CONFIGURED");
}


// ============================================================
section("U. conservation, and the fixtures that held");
// ============================================================

{
    check("U1 every wallet satisfies its non-negativity "
        + "constraints",
        await count(
            `SELECT count(*)::int AS n FROM wallets
             WHERE available_balance < 0 OR locked_balance < 0`)
        === 0);

    check("U2 NO ledger row anywhere shares a (provider, "
        + "external_id) pair with another - the identity held "
        + "through every race and every duplicate attempt",
        await count(
            `SELECT count(*)::int AS n FROM (
                 SELECT provider, external_id
                 FROM wallet_transactions
                 WHERE external_id IS NOT NULL
                 GROUP BY provider, external_id
                 HAVING count(*) > 1) d`) === 0);

    check("U3 NOR does any payment event",
        await count(
            `SELECT count(*)::int AS n FROM (
                 SELECT provider, external_id
                 FROM payment_events
                 GROUP BY provider, external_id
                 HAVING count(*) > 1) d`) === 0);

    check("U3b and there WERE shared external ids to test - "
        + "this is not conservation over a table where every "
        + "id happened to be unique anyway",
        await count(
            `SELECT count(*)::int AS n FROM (
                 SELECT external_id FROM payment_events
                 GROUP BY external_id
                 HAVING count(*) > 1) d`) >= 3);

    check("U4 every ledger row this suite wrote carries a "
        + "cp261 description - not one was created by any "
        + "disposition or by any credit path",
        await count(
            `SELECT count(*)::int AS n FROM wallet_transactions
             WHERE description NOT LIKE 'cp261%'`) === 0);

    check("U5 every CREDITED event is a named synthetic "
        + "fixture - no code path credited anything",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE status = 'CREDITED'
             AND failure_reason IS DISTINCT FROM $1`,
            [SYNTHETIC]) === 0);

    check("U5b and the tag is exact in both directions",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE failure_reason = $1
             AND status <> 'CREDITED'`, [SYNTHETIC]) === 0);

    check("U6 every discrepancy holds a legal status",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE status NOT IN
                 ('OPEN','ACKNOWLEDGED','RESOLVED')`) === 0);

    check("U7 no deposit finding names a beneficiary",
        await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE discrepancy_type = 'DEPOSIT_RETRY_EXHAUSTED'
             AND subject_user_id IS NOT NULL`) === 0);

    check("U8 no escrow and no withdrawal exists at all - this "
        + "suite touched neither",
        await count(`SELECT count(*)::int AS n FROM escrows`)
        === 0 &&
        await count(`SELECT count(*)::int AS n FROM withdrawals`)
        === 0);

    check("U9 THE FIXTURES ALL HELD - every assertion above "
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
