// ============================================================
// RECONCILIATION DISCREPANCY STORE - REAL POSTGRESQL
// ============================================================
//
// CP189. Migration 016's table, the deterministic identity that
// keeps it from filling with duplicates, and the proof that
// storing a report moves no money.
//
// ---- THE ASSERTION THIS FILE EXISTS FOR ----
// A reconciliation sweep runs every fifteen minutes. If the same
// unresolved mismatch opened a new row each time, an operator
// would find ninety-six rows overnight for one problem. The
// deterministic identity plus a PARTIAL unique index is what
// prevents that, and the index - not the application - is the
// final barrier, because two sweeps in two processes both read
// "absent" before either inserts.
//
// ---- SKIP IS NOT PASS ----
// Section S runs everywhere. Everything else needs PostgreSQL and
// exits 2 having proved nothing about storage.
//
// Run: node server/tests/ReconciliationDiscrepancyStoreTest.js

import "dotenv/config";

import fs from "fs";
import path from "path";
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
    originalDatabaseName,
    scratchConnectionProof,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";
import { disposableOptInAbsent } from "./support/disposableDatabase.js";
import { endPool, runTeardownSteps } from "./support/suiteTeardown.js";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {

    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(
            `  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }

}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const read = (relative) =>
    fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");

const executable = (source) => source
    .replace(/\/\*[\s\S]*?\*\//g, "\n")
    .split("\n")
    .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
    .join("\n");

console.log("\nRECONCILIATION DISCREPANCY STORE\n");

const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

// CP534X.23: NO opt-in at all is a SKIP, decided here - before the
// redirect (which refuses without it) and before any application
// module is imported. Any OTHER opt-in problem - a value that is
// not "1", a forbidden port, an opt-in from .env - is someone
// trying to opt in, and still fails closed in the redirect below.
if (disposableOptInAbsent()) {
    console.log("\n  SKIPPED - ALLOW_DISPOSABLE_TEST_DATABASE is not set; " +
        "no disposable database was named, so nothing ran.\n");
    process.exit(2);
}

redirectProcessToScratch(scratch);

// CP534X.23: the APPLICATION pool - config/database.js's default
// export - taken right after the redirect and before the first
// application import, so it is built from the redirected DB_* and is
// in hand for the finally. The suite's own D0 check queries it, so it
// holds a connection by the end; left open, the drop's backend
// termination killed it (57P01). Building it opens nothing.
const appPool = (await import("../config/database.js")).default;

// ============================================================
section("S. the store touches no money");
// ============================================================

const storeSource =
    read("server/reconciliation/ReconciliationDiscrepancyStore.js");
const storeCode = executable(storeSource);

const migration =
    read("database/migrations/016_reconciliation_discrepancies.sql");

// ---- THE DDL, WITHOUT ITS OWN DOCUMENTATION ----
//
// Migration 016's header and its COMMENT ON body both EXPLAIN
// what the table deliberately lacks - "no amount, no currency,
// no balance and no numeric column", "no metadata column", "NO
// ON DELETE CASCADE". Scanning the raw file for those words
// therefore fires on the very prose that promises their absence,
// which is the opposite of what the assertion means.
//
// So the line comments are stripped and the COMMENT ON
// statements removed, exactly as WithdrawalSchemaTest I1 does
// for migration 011. S8c below proves the stripping happened -
// otherwise these three would be scanning nothing and passing
// for the wrong reason.
//
// ---- THE TERMINATOR IS `';`, NOT `;` ----
//
// The first draft cut at the first bare semicolon and left the
// tail of the comment behind, because the comment's own prose
// contains one ("...duplicate live rows; a recurrence after
// RESOLVED..."). A semicolon inside a string literal does not
// end a statement, and any splitter that assumes it does will
// eventually cut a DDL file in the wrong place. Matching the
// closing quote first is what makes this a statement boundary
// rather than a guess.
const ddl = migration
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n")
    .replace(/COMMENT ON [\s\S]*?';/g, "");

const {
    openDiscrepancy,
    recordReconciliationFindings,
    getDiscrepancy,
    listDiscrepancies,
    applyReviewTransition,
    isDiscrepancyId,
    STORE_ERROR,
    LIST_LIMITS,
    RECONCILIATION_OUTCOME
} = await import(
    "../reconciliation/ReconciliationDiscrepancyStore.js");

const { DISCREPANCY_STATUS, DISCREPANCY_SEVERITY, discrepancyIdFor } =
    await import("../payments/PayoutObservability.js");

const { WITHDRAWAL_SEND_IMPLEMENTED } =
    await import("../config/payments.js");

const { resolveProvider, NullPayoutProvider, isSendAvailable } =
    await import("../payments/payoutProvider.js");

const { PAYOUT_MAX_ATTEMPTS } =
    await import("../payments/PayoutRecoveryWorker.js");

check("S0 the extraction is not vacuous",
    storeSource.length > 1000 &&
    storeSource.length > storeCode.length);

const MONEY_IMPORT =
    /from\s+"[^"]*(WalletService|EscrowService|MatchSettlement|MatchVoidService|WithdrawalSettlementService|WithdrawalService|payoutProvider|PayoutRecoveryWorker)[^"]*"/;

check("S1 the store imports NO wallet, escrow, settlement, void "
    + "or payout module",
    !MONEY_IMPORT.test(storeSource),
    JSON.stringify(storeSource.match(MONEY_IMPORT)));

check("S1b and S1 would catch one",
    MONEY_IMPORT.test(
        `${storeSource}\nimport x from "../services/WalletService.js";`));

// ---- S2 WIDENED BY CP195, AND THE THIRD IMPORT NAMED ----
//
// It was two: the pool and CP186's model. CP195 adds a third -
// the audit store - because a review transition and its audit row
// must commit together, which means the INSERT runs on THIS
// module's transaction client.
//
// The count moves once and the collaborator is named, so a
// fourth import still fails. What the assertion protects is
// unchanged: this module reaches no wallet, no escrow, no
// settlement service and no provider, which S1 states directly.
check("S2 it imports exactly three modules - the pool, CP186's "
    + "model, and the audit store it commits alongside",
    (() => {
        const imports =
            storeSource.match(/^import [\s\S]*?;$/gm) || [];

        return imports.length === 3 &&
            imports.some((l) => /config\/database/.test(l)) &&
            imports.some((l) => /PayoutObservability/.test(l)) &&
            imports.some((l) =>
                /ReconciliationAuditStore/.test(l));
    })(),
    JSON.stringify(storeSource.match(/^import [\s\S]*?;$/gm)));

// ---- S3 RE-POINTED BY CP195, NOT RELAXED ----
//
// The store's OWN SQL still touches exactly one table. What
// changed is that the transaction it owns now also carries the
// audit INSERT - and deliberately so: CP195 requires the status
// change and its record to land together or not at all, which
// means one BEGIN and one client.
//
// The SQL for that insert lives in ReconciliationAuditStore, so
// this scan is unchanged and still honest about what this module
// writes. S3b names the collaborator explicitly, so the second
// table cannot arrive unannounced, and S3c keeps the claim that
// actually matters: neither table is a wallet.
check("S3 the store's OWN SQL touches exactly ONE table, and it "
    + "is not a wallet",
    (() => {
        const tables = [...new Set(
            (storeCode.match(/(?:FROM|INTO|UPDATE)\s+(\w+)/g) || [])
                .map((m) => m.split(/\s+/)[1]))];

        return tables.length === 1 &&
            tables[0] === "reconciliation_discrepancies";
    })(),
    JSON.stringify(storeCode.match(/(?:FROM|INTO|UPDATE)\s+\w+/g)));

check("S3b the ONE collaborator it writes through is the audit "
    + "store, and the insert runs on ITS OWN transaction client",
    /from "\.\/ReconciliationAuditStore\.js"/.test(storeSource) &&
    /recordReviewAudit\(\{[\s\S]{0,400}\}, \{ client \}\)/
        .test(storeCode),
    "a second connection would let a status commit without its "
    + "record - the exact failure CP195 exists to prevent");

check("S3c and the audit store touches one table too, which is "
    + "also not a wallet",
    (() => {
        const auditCode = executable(
            read("server/reconciliation/ReconciliationAuditStore.js"));

        const tables = [...new Set(
            (auditCode.match(/(?:FROM|INTO|UPDATE)\s+(\w+)/g) || [])
                .map((m) => m.split(/\s+/)[1]))];

        return tables.length === 1 &&
            tables[0] === "reconciliation_review_audit" &&
            !/wallet_transactions|available_balance|escrows|withdrawals/
                .test(auditCode);
    })());

check("S4 it writes no balance and no ledger row",
    !/wallet_transactions|available_balance|locked_balance|escrows/
        .test(storeCode));

check("S5 it makes no outbound call and reads no credential",
    !/fetch\(|axios|http\.request|https\.request/.test(storeCode) &&
    !/process\.env|apiKey|api_key|privateKey|mnemonic/i
        .test(storeCode));

check("S6 it defines no second lifecycle - the statuses come "
    + "from CP186",
    /DISCREPANCY_STATUS/.test(storeCode) &&
    !/ACKNOWLEDGED:\s*"ACKNOWLEDGED"/.test(storeSource));

check("S7 it uses CP186's deterministic identity, not a random "
    + "one",
    /discrepancyIdFor/.test(storeCode) &&
    !/randomUUID|Math\.random|uuidv4/.test(storeCode),
    "a random id is not an identity");

// ---- THE MIGRATION IS NOT A LEDGER ----

check("S8 migration 016 has NO amount, currency or numeric money "
    + "column - a report that can be summed is a ledger",
    !/\bamount\b|\bcurrency\b|\bbalance\b|NUMERIC|BIGINT/i
        .test(ddl),
    JSON.stringify(
        ddl.match(/\bamount\b|\bcurrency\b|NUMERIC|BIGINT/gi)));

check("S9 it has NO metadata column - structurally nowhere to "
    + "put a key, a token, an address or a payload",
    !/metadata|payload|raw_|address|token|secret/i.test(ddl),
    JSON.stringify(
        ddl.match(/metadata|payload|raw_|address|token|secret/gi)));

check("S10 no ON DELETE CASCADE - reconciliation history "
    + "survives account deletion",
    !/ON DELETE CASCADE/i.test(ddl));

check("S8c the stripper is what makes S8-S10 honest - the RAW "
    + "migration DOES name everything it excludes, in prose",
    /\bamount\b/i.test(migration) && !/\bamount\b/i.test(ddl) &&
    /metadata/i.test(migration) && !/metadata/i.test(ddl) &&
    /ON DELETE CASCADE/i.test(migration) &&
    !/ON DELETE CASCADE/i.test(ddl) &&
    /CREATE TABLE IF NOT EXISTS reconciliation_discrepancies/
        .test(ddl),
    "and the DDL itself survived the stripping");

check("S11 the live index is UNIQUE and PARTIAL on "
    + "status <> 'RESOLVED'",
    /CREATE UNIQUE INDEX[\s\S]{0,200}idx_reconciliation_discrepancies_live[\s\S]{0,200}WHERE status <> 'RESOLVED'/
        .test(migration));

// ---- THE SQL VOCABULARY IS CP186'S, NOT A COPY OF IT ----
//
// D2 proves PostgreSQL refuses an unknown severity. This proves
// the set it is enforcing is the same set the application means -
// read out of DISCREPANCY_SEVERITY and DISCREPANCY_STATUS rather
// than retyped here, so adding a fourth severity to CP186 without
// migrating the column fails this assertion instead of failing in
// production as a refused INSERT nobody expected.
check("S11b the CHECK vocabularies are EXACTLY CP186's, derived "
    + "from the model and not hard-coded in this test",
    (() => {
        const enforced = (constraintName) => {
            const clause = ddl.match(
                new RegExp(`${constraintName}[\\s\\S]{0,200}?IN \\(([^)]*)\\)`));

            return clause === null ? null : clause[1]
                .split(",")
                .map((part) => part.trim().replace(/^'|'$/g, ""))
                .filter((part) => part.length > 0)
                .sort();
        };

        const severity = enforced(
            "reconciliation_discrepancies_severity_check");

        const status = enforced(
            "reconciliation_discrepancies_status_check");

        return JSON.stringify(severity) === JSON.stringify(
            Object.values(DISCREPANCY_SEVERITY).sort()) &&
            JSON.stringify(status) === JSON.stringify(
                Object.values(DISCREPANCY_STATUS).sort());
    })(),
    "a column and a model that disagree is a refused INSERT in "
    + "production");

check("S12 malformed ids are refused before SQL",
    isDiscrepancyId("11111111-1111-4111-8111-111111111111") === true &&
    ["abc", "", null, 7, "__proto__", "1; DROP TABLE users"]
        .every((bad) => isDiscrepancyId(bad) === false));

check("S13 the listing is bounded",
    LIST_LIMITS.DEFAULT_PAGE_SIZE > 0 &&
    LIST_LIMITS.MAX_PAGE_SIZE >= LIST_LIMITS.DEFAULT_PAGE_SIZE &&
    /LIMIT \$\d+::int OFFSET \$\d+::int/.test(storeCode) &&
    /Math\.min\(limit, LIST_LIMITS\.MAX_PAGE_SIZE\)/.test(storeCode));

check("S14 the listing order is deterministic",
    /ORDER BY created_at DESC, id DESC/.test(storeCode),
    "created_at alone is not a total order");

check("S15 the lifecycle transition uses FOR UPDATE and a "
    + "conditional write",
    /FOR UPDATE/.test(storeCode) &&
    /UPDATE reconciliation_discrepancies[\s\S]{0,400}AND status = \$5/
        .test(storeCode));

check("S16 the payout gate is untouched",
    WITHDRAWAL_SEND_IMPLEMENTED === true &&
    resolveProvider() === NullPayoutProvider &&
    isSendAvailable() === false &&
    PAYOUT_MAX_ATTEMPTS === 12);

// ============================================================
section("T. CP190 - a storage outage is not a clean run");
// ============================================================
//
// ---- THE ASSERTION THIS SECTION EXISTS FOR ----
//
// CP189 counted two opposite facts into one number. A finding the
// model cannot name, and a PostgreSQL that is not there, both
// landed in `skipped` - and the caller's only log line was gated
// on `opened > 0`, so a sweep that detected ten discrepancies and
// stored NONE of them printed nothing and returned a summary
// byte-identical to "every finding was malformed".
//
// A reconciliation sweep exists to notice that money disagrees
// with its ledger. One that can lose every finding it made and
// stay quiet is a detector that fails open.
//
// ---- IT RUNS WITHOUT POSTGRESQL, ON PURPOSE ----
//
// The outcome contract is a property of the CODE, and the
// interesting cases are a database that is DOWN or that dies
// halfway - states a healthy scratch database cannot be asked to
// enter on demand. Fake clients reproduce them exactly and
// deterministically. Section B below proves the same contract
// against real PostgreSQL for the cases real PostgreSQL can
// reach.

const pgError = (code, constraint) => {
    const error = new Error(`simulated ${code}`);
    error.code = code;
    if (constraint) {
        error.constraint = constraint;
    }
    return error;
};

const VALID_TYPES = new Set(Object.values(
    (await import("../wallet/LedgerReconciliation.js"))
        .RECONCILIATION_CODES));

// Behaves like migration 016: an unrecognised discrepancy_type
// meets the CHECK constraint and is refused with 23514, which is
// what the real column does.
const schemaLike = {
    query: async (sql, params) => {

        if (/INSERT INTO reconciliation_discrepancies/.test(sql) &&
            !VALID_TYPES.has(params[1])) {

            throw pgError("23514",
                "reconciliation_discrepancies_type_check");

        }

        return { rows: [{ id: "row" }], rowCount: 1 };

    }
};

// The connection is gone. No SQLSTATE at all, which is what a
// dropped socket actually looks like.
const unreachable = {
    query: async () => {
        const error = new Error("connect ECONNREFUSED");
        error.code = "ECONNREFUSED";
        throw error;
    }
};

const FAKE_USER = "11111111-1111-4111-8111-111111111111";
const OTHER_USER = "22222222-2222-4222-8222-222222222222";

const fakeFinding = (userId, code = "LOCKED_MISMATCH") => ({
    userId, code, expected: "5000000", actual: "4000000",
    delta: "-1000000", detail: "x"
});

const outcomes = {
    clean: await recordReconciliationFindings([], {
        db: schemaLike }),

    stored: await recordReconciliationFindings(
        [fakeFinding(FAKE_USER), fakeFinding(OTHER_USER)],
        { db: schemaLike }),

    outage: await recordReconciliationFindings(
        [fakeFinding(FAKE_USER), fakeFinding(OTHER_USER),
            fakeFinding(FAKE_USER, "AVAILABLE_MISMATCH")],
        { db: unreachable }),

    malformed: await recordReconciliationFindings(
        [{ code: "NOPE", userId: FAKE_USER },
            { code: "BAD", userId: OTHER_USER }],
        { db: schemaLike }),

    mixed: await recordReconciliationFindings(
        [fakeFinding(FAKE_USER), { code: "NOPE", userId: OTHER_USER }],
        { db: schemaLike }),

    subjectGone: await recordReconciliationFindings(
        [fakeFinding(FAKE_USER)],
        { db: { query: async () => {
            throw pgError("23503",
                "reconciliation_discrepancies_user_fk");
        } } })
};

// One stored, then the pool closes underneath - which is exactly
// what a shutdown mid-sweep does, and CP181b recorded that
// performShutdown has no drain barrier for reaper work.
outcomes.partial = await (async () => {

    let calls = 0;

    return recordReconciliationFindings(
        [fakeFinding(FAKE_USER), fakeFinding(OTHER_USER),
            fakeFinding(FAKE_USER, "AVAILABLE_MISMATCH")],
        { db: { query: async () => {
            calls += 1;
            if (calls > 1) {
                throw new Error(
                    "Cannot use a pool after calling end");
            }
            return { rows: [{ id: "row" }], rowCount: 1 };
        } } });

})();

check("T0 the three outcomes are a closed vocabulary",
    JSON.stringify(Object.values(RECONCILIATION_OUTCOME).sort()) ===
        JSON.stringify(["CLEAN", "FINDINGS_PRESENT",
            "PERSISTENCE_FAILURE"]) &&
    Object.isFrozen(RECONCILIATION_OUTCOME));

check("T1 (A) a sweep with nothing to store is CLEAN",
    outcomes.clean.status === RECONCILIATION_OUTCOME.CLEAN &&
    outcomes.clean.attempted === 0 &&
    outcomes.clean.failed === 0);

check("T2 (B) findings that all stored are FINDINGS_PRESENT",
    outcomes.stored.status ===
        RECONCILIATION_OUTCOME.FINDINGS_PRESENT &&
    outcomes.stored.opened === 2 &&
    outcomes.stored.failed === 0);

// ---- THE ONE THAT MATTERS ----
check("T3 (C) a database outage is PERSISTENCE_FAILURE and is "
    + "NEVER reported as CLEAN",
    outcomes.outage.status ===
        RECONCILIATION_OUTCOME.PERSISTENCE_FAILURE &&
    outcomes.outage.status !== RECONCILIATION_OUTCOME.CLEAN &&
    outcomes.outage.failed === 3 &&
    outcomes.outage.opened === 0,
    JSON.stringify(outcomes.outage));

check("T4 a PARTIALLY persisted batch is a FAILURE, not a "
    + "success with a footnote",
    outcomes.partial.status ===
        RECONCILIATION_OUTCOME.PERSISTENCE_FAILURE &&
    outcomes.partial.opened === 1 &&
    outcomes.partial.failed === 2,
    JSON.stringify(outcomes.partial));

// ---- THE CP189 DEFECT, STATED AS A TEST ----
check("T5 an outage is DISTINGUISHABLE from malformed findings - "
    + "CP189 returned the same object for both",
    JSON.stringify(outcomes.outage) !==
        JSON.stringify(outcomes.malformed) &&
    outcomes.outage.failed === 3 &&
    outcomes.malformed.failed === 0,
    JSON.stringify({ outage: outcomes.outage,
        malformed: outcomes.malformed }));

check("T6 (D) a finding the model cannot name is SKIPPED, not "
    + "failed - it is refused identically every sweep",
    outcomes.malformed.status ===
        RECONCILIATION_OUTCOME.FINDINGS_PRESENT &&
    outcomes.malformed.skipped === 2 &&
    outcomes.malformed.failed === 0,
    "a deterministic refusal is not an outage");

check("T6b a subject that no longer exists (23503) is SKIPPED - "
    + "CP189's own comment already called this a skip",
    outcomes.subjectGone.skipped === 1 &&
    outcomes.subjectGone.failed === 0,
    JSON.stringify(outcomes.subjectGone));

check("T7 one bad finding among good ones loses neither - the "
    + "good one stored and the run is not a failure",
    outcomes.mixed.status ===
        RECONCILIATION_OUTCOME.FINDINGS_PRESENT &&
    outcomes.mixed.opened === 1 &&
    outcomes.mixed.skipped === 1 &&
    outcomes.mixed.failed === 0,
    JSON.stringify(outcomes.mixed));

check("T8 the CP189 counters keep their meanings - opened, seen "
    + "and skipped are not redefined by adding failed",
    outcomes.stored.opened === 2 &&
    outcomes.malformed.skipped === 2 &&
    outcomes.mixed.opened === 1 && outcomes.mixed.skipped === 1 &&
    ["status", "attempted", "opened", "seen", "skipped", "failed"]
        .every((k) => k in outcomes.stored));

check("T9 it STILL never throws - a storage failure must not "
    + "stop the sweeps that recover money",
    await (async () => {
        try {
            await recordReconciliationFindings(
                [fakeFinding(FAKE_USER)], { db: unreachable });
            return true;
        } catch {
            return false;
        }
    })());

check("T10 a non-array is CLEAN and attempts nothing",
    await (async () => {
        const nothing = await recordReconciliationFindings(null,
            { db: unreachable });

        return nothing.status === RECONCILIATION_OUTCOME.CLEAN &&
            nothing.attempted === 0 && nothing.failed === 0;
    })());

// ---- NON-VACUITY ----
//
// Every assertion above would pass against a function that
// returned PERSISTENCE_FAILURE unconditionally, or that never
// returned it at all, if the fixtures were not actually reaching
// different branches. These two prove the fixtures work.
check("T11 the fake clients really do behave differently - the "
    + "outage threw and the schema-like one refused",
    outcomes.outage.failed > 0 &&
    outcomes.malformed.skipped > 0 &&
    outcomes.stored.opened > 0 &&
    new Set([outcomes.clean.status, outcomes.stored.status,
        outcomes.outage.status]).size === 3,
    "three distinct statuses from three distinct fixtures");

check("T12 (L) storing a report moves no money - the outcome "
    + "path touches no wallet, escrow or payout module",
    !MONEY_IMPORT.test(storeSource) &&
    !/wallet_transactions|available_balance|locked_balance|escrows/
        .test(storeCode) &&
    WITHDRAWAL_SEND_IMPLEMENTED === true &&
    resolveProvider() === NullPayoutProvider);

const offlinePassed = passed;
const offlineFailed = failed;

// ============================================================
// EVERYTHING BELOW NEEDS POSTGRESQL
// ============================================================

if (!permission.ok) {

    console.log(`\n  SKIPPED - ${permission.reason}\n`);
    console.log(
        `  ${offlinePassed} offline assertions ran, ` +
        `${offlineFailed} failed.\n` +
        "  NO durability, dedup, concurrency or restart\n" +
        "  assertion was exercised. This is SKIPPED, not PASS.\n");

    process.exit(offlineFailed === 0 ? 2 : 1);

}

console.log(`\n  scratch database : ${scratch}`);
console.log("  production       : REFUSED\n");

await createScratchDatabase(scratch);

let db = null;

try {

    await migrateScratchDatabase(scratch);

    db = scratchPool(scratch);

    // CP534X.23: the full proof - database AND the disposable
    // server's identity (cluster_name, port) - for both pools, and a
    // refusal, before any fixture is written. D0 below only ever
    // recorded a database name and carried on.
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

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];

    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    check("D0 every participant is on the scratch database",
        (await appPool.query("SELECT current_database() AS db"))
            .rows[0].db === scratch && scratch !== productionName);

    let seq = 0;

    const makeUser = async () => {
        seq += 1;
        const tag = `rds_${seq}_${Date.now()}`;
        return (await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`])).rows[0].id;
    };

    const finding = (userId, code = "LOCKED_MISMATCH") => ({
        userId, code,
        expected: "5000000", actual: "4000000",
        delta: "-1000000", detail: "x"
    });

    // ========================================================
    section("A. it opens, durably");
    // ========================================================

    check("A0 migration 016 created ZERO rows",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM reconciliation_discrepancies`) === 0);

    const alice = await makeUser();

    const opened = await openDiscrepancy(finding(alice), { db });

    check("A1 a finding opens a discrepancy",
        opened.success === true && opened.created === true &&
        opened.discrepancy.status === DISCREPANCY_STATUS.OPEN,
        JSON.stringify(opened.reason));

    check("A2 the key is CP186's deterministic identity, verbatim",
        opened.discrepancy.discrepancy_key ===
            discrepancyIdFor({
                discrepancyType: "LOCKED_MISMATCH",
                userId: alice
            }),
        opened.discrepancy.discrepancy_key);

    check("A3 severity is derived, not supplied",
        opened.discrepancy.severity ===
            DISCREPANCY_SEVERITY.CRITICAL);

    check("A4 the mismatch is stored as TEXT - nothing here can "
        + "be summed",
        opened.discrepancy.expected_value === "5000000" &&
        opened.discrepancy.observed_value === "4000000" &&
        typeof opened.discrepancy.expected_value === "string");

    // ========================================================
    section("B. deterministic identity prevents duplicates");
    // ========================================================

    const again = await openDiscrepancy(finding(alice), { db });

    check("B1 (H) the same finding does NOT open a second row",
        again.success === true && again.created === false &&
        await num(
            `SELECT COUNT(*)::int AS n
             FROM reconciliation_discrepancies`) === 1);

    check("B2 it bumps the observation counters instead",
        again.discrepancy.observation_count === 2 &&
        again.discrepancy.id === opened.discrepancy.id);

    check("B3 and opened_at is NOT moved - the incident started "
        + "when it started",
        String(again.discrepancy.opened_at) ===
            String(opened.discrepancy.opened_at));

    check("B4 (I) CONCURRENT creation yields exactly ONE row - "
        + "the database index is the barrier, not a SELECT",
        await (async () => {
            const bob = await makeUser();

            await Promise.all([1, 2, 3, 4, 5].map(() =>
                openDiscrepancy(finding(bob), { db })));

            return await num(
                `SELECT COUNT(*)::int AS n
                 FROM reconciliation_discrepancies
                 WHERE subject_user_id = $1`, [bob]) === 1;
        })());

    check("B5 a DIFFERENT code on the same wallet is a different "
        + "discrepancy - B1 is not passing because everything "
        + "collapses",
        await (async () => {
            await openDiscrepancy(
                finding(alice, "AVAILABLE_MISMATCH"), { db });

            return await num(
                `SELECT COUNT(*)::int AS n
                 FROM reconciliation_discrepancies
                 WHERE subject_user_id = $1`, [alice]) === 2;
        })());

    check("B6 a finding CP186 cannot name is refused, not given "
        + "a random id",
        (await openDiscrepancy({ code: "LOCKED_MISMATCH" },
            { db })).reason === STORE_ERROR.INVALID_DISCREPANCY);

    check("B7 recordReconciliationFindings counts without "
        + "aborting on one bad finding",
        await (async () => {
            const carol = await makeUser();

            const summary = await recordReconciliationFindings([
                finding(carol),
                { code: "NOPE", userId: carol },
                finding(carol)
            ], { db });

            return summary.opened === 1 && summary.seen === 1 &&
                summary.skipped === 1;
        })());

    // ---- CP190 AGAINST REAL POSTGRESQL ----
    //
    // Section T proved the outcome contract with fake clients,
    // because "the database is down" is not a state a healthy
    // scratch database can be asked to enter. These prove the
    // same contract for the cases real PostgreSQL DOES reach -
    // and in particular that a real CHECK-constraint refusal
    // lands in `skipped` rather than being mistaken for an
    // outage, which is what the SQLSTATE classification decides.
    check("B7b (D) the REAL check constraint refusal is SKIPPED, "
        + "and the run is not a persistence failure",
        await (async () => {
            const dave = await makeUser();

            const summary = await recordReconciliationFindings([
                finding(dave),
                { code: "NOT_A_REAL_CODE", userId: dave }
            ], { db });

            return summary.status ===
                    RECONCILIATION_OUTCOME.FINDINGS_PRESENT &&
                summary.opened === 1 &&
                summary.skipped === 1 &&
                summary.failed === 0 &&
                summary.attempted === 2;
        })(),
        "23514 is a refusal by the data rules, not an outage");

    check("B7c (A) a real sweep with no findings is CLEAN",
        await (async () => {
            const summary =
                await recordReconciliationFindings([], { db });

            return summary.status ===
                    RECONCILIATION_OUTCOME.CLEAN &&
                summary.attempted === 0 && summary.failed === 0;
        })());

    check("B7d (C) a CLOSED pool is a PERSISTENCE_FAILURE against "
        + "real PostgreSQL - the shutdown case, not a simulation",
        await (async () => {
            const erin = await makeUser();

            // A real pool, really ended. This is what a sweep
            // in flight during performShutdown meets: CP181b
            // recorded that there is no drain barrier for reaper
            // work, so the pool can close underneath it.
            const doomed = scratchPool(scratch);
            await doomed.end();

            const summary = await recordReconciliationFindings(
                [finding(erin)], { db: doomed });

            return summary.status ===
                    RECONCILIATION_OUTCOME.PERSISTENCE_FAILURE &&
                summary.failed === 1 &&
                summary.opened === 0 &&
                // and the finding is genuinely NOT durable
                await num(
                    `SELECT COUNT(*)::int AS n
                     FROM reconciliation_discrepancies
                     WHERE subject_user_id = $1`, [erin]) === 0;
        })(),
        "a lost finding must not be reported as a clean run");

    check("B7e (M) and the NEXT sweep re-detects it - the "
        + "deterministic key is what makes an interrupted write "
        + "recoverable rather than lost",
        await (async () => {
            const frank = await makeUser();

            const doomed = scratchPool(scratch);
            await doomed.end();

            const lost = await recordReconciliationFindings(
                [finding(frank)], { db: doomed });

            // The same finding, the same key, a working pool.
            const retried = await recordReconciliationFindings(
                [finding(frank)], { db });

            return lost.status ===
                    RECONCILIATION_OUTCOME.PERSISTENCE_FAILURE &&
                retried.status ===
                    RECONCILIATION_OUTCOME.FINDINGS_PRESENT &&
                retried.opened === 1 &&
                await num(
                    `SELECT COUNT(*)::int AS n
                     FROM reconciliation_discrepancies
                     WHERE subject_user_id = $1`, [frank]) === 1;
        })(),
        "interruption costs latency, not a finding");

    check("B7f (L) none of the above moved money - a failed "
        + "store wrote no wallet row and no ledger row",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallets`) === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`)
            === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM escrows`) === 0);

    // ========================================================
    section("C. the lifecycle, atomically");
    // ========================================================

    const target = opened.discrepancy.id;
    const operator = await makeUser();

    check("C1 OPEN -> ACKNOWLEDGED persists the actor and note",
        await (async () => {
            const moved = await applyReviewTransition({
                discrepancyId: target,
                expectedStatus: DISCREPANCY_STATUS.OPEN,
                nextStatus: DISCREPANCY_STATUS.ACKNOWLEDGED,
                actorId: operator,
                note: "seen",
                db
            });

            return moved.success === true &&
                moved.discrepancy.status ===
                    DISCREPANCY_STATUS.ACKNOWLEDGED &&
                moved.discrepancy.acknowledged_by === operator &&
                moved.discrepancy.acknowledgement_note === "seen" &&
                moved.discrepancy.acknowledged_at !== null;
        })());

    check("C2 (L) a STALE expectedStatus loses safely",
        (await applyReviewTransition({
            discrepancyId: target,
            expectedStatus: DISCREPANCY_STATUS.OPEN,
            nextStatus: DISCREPANCY_STATUS.ACKNOWLEDGED,
            actorId: operator,
            db
        })).reason === STORE_ERROR.STALE_DISCREPANCY_STATE);

    check("C3 (J/K) CONCURRENT transitions yield exactly ONE "
        + "success - FOR UPDATE serialises them",
        await (async () => {
            const dave = await makeUser();

            const row = (await openDiscrepancy(finding(dave),
                { db })).discrepancy;

            const racers = await Promise.all(
                [1, 2, 3, 4, 5].map(() =>
                    applyReviewTransition({
                        discrepancyId: row.id,
                        expectedStatus: DISCREPANCY_STATUS.OPEN,
                        nextStatus:
                            DISCREPANCY_STATUS.ACKNOWLEDGED,
                        actorId: operator,
                        db
                    })));

            const won = racers.filter((r) => r.success === true);

            return won.length === 1 &&
                racers.filter((r) =>
                    r.reason ===
                        STORE_ERROR.STALE_DISCREPANCY_STATE)
                    .length === 4;
        })());

    // ---- CP190: TWO DIFFERENT LEGAL MOVES, RACING ----
    //
    // C3 races five identical transitions. This races two
    // DIFFERENT ones, which is the case CP186's table actually
    // permits and C3 cannot reach: from OPEN, both
    // OPEN -> ACKNOWLEDGED and OPEN -> RESOLVED are legal moves.
    //
    // Two operators looking at the same OPEN discrepancy - one
    // clicking acknowledge, one clicking resolve - is not a
    // contrived race. It is a Tuesday.
    //
    // The conditional write must still admit exactly one, and the
    // loser must be refused rather than overwriting a decision it
    // never saw. Whichever wins is fine; that BOTH cannot is the
    // property.
    check("C3b (G) two DIFFERENT legal transitions racing from "
        + "OPEN still admit exactly one",
        await (async () => {
            const grace = await makeUser();

            const row = (await openDiscrepancy(finding(grace),
                { db })).discrepancy;

            const [ack, res] = await Promise.all([
                applyReviewTransition({
                    discrepancyId: row.id,
                    expectedStatus: DISCREPANCY_STATUS.OPEN,
                    nextStatus: DISCREPANCY_STATUS.ACKNOWLEDGED,
                    actorId: operator, note: "looking", db
                }),
                applyReviewTransition({
                    discrepancyId: row.id,
                    expectedStatus: DISCREPANCY_STATUS.OPEN,
                    nextStatus: DISCREPANCY_STATUS.RESOLVED,
                    actorId: operator, note: "done", db
                })
            ]);

            const won = [ack, res].filter((r) => r.success);
            const lost = [ack, res].filter((r) => !r.success);

            const after = await one(
                `SELECT status, acknowledged_at, resolved_at
                 FROM reconciliation_discrepancies
                 WHERE id = $1`, [row.id]);

            // Exactly one winner, one stable refusal, and the row
            // carries the winner's stamp and ONLY the winner's -
            // a row stamped both acknowledged and resolved by a
            // race is the corruption the CHECK constraints and
            // the lock exist together to prevent.
            return won.length === 1 && lost.length === 1 &&
                lost[0].reason ===
                    STORE_ERROR.STALE_DISCREPANCY_STATE &&
                (after.status === DISCREPANCY_STATUS.ACKNOWLEDGED
                    ? after.acknowledged_at !== null &&
                        after.resolved_at === null
                    : after.resolved_at !== null &&
                        after.acknowledged_at === null);
        })(),
        "one winner, one 409-class refusal, one coherent row");

    check("C4 a malformed or unknown id is refused, never a 22P02",
        (await applyReviewTransition({
            discrepancyId: "not-a-uuid",
            expectedStatus: DISCREPANCY_STATUS.OPEN,
            nextStatus: DISCREPANCY_STATUS.ACKNOWLEDGED,
            actorId: operator, db
        })).reason === STORE_ERROR.DISCREPANCY_NOT_FOUND &&
        (await applyReviewTransition({
            discrepancyId: "99999999-9999-4999-8999-999999999999",
            expectedStatus: DISCREPANCY_STATUS.OPEN,
            nextStatus: DISCREPANCY_STATUS.ACKNOWLEDGED,
            actorId: operator, db
        })).reason === STORE_ERROR.DISCREPANCY_NOT_FOUND);

    // ---- RECURRENCE AFTER RESOLUTION ----

    check("C5 ACKNOWLEDGED -> RESOLVED persists its own actor",
        await (async () => {
            const moved = await applyReviewTransition({
                discrepancyId: target,
                expectedStatus: DISCREPANCY_STATUS.ACKNOWLEDGED,
                nextStatus: DISCREPANCY_STATUS.RESOLVED,
                actorId: operator,
                note: "fixed",
                db
            });

            return moved.success === true &&
                moved.discrepancy.resolved_by === operator &&
                moved.discrepancy.resolution_note === "fixed" &&
                moved.discrepancy.acknowledged_by === operator;
        })());

    check("C6 a RESOLVED discrepancy that RECURS opens a NEW "
        + "incident - CP186's documented semantic, in SQL",
        await (async () => {
            const before = await num(
                `SELECT COUNT(*)::int AS n
                 FROM reconciliation_discrepancies
                 WHERE subject_user_id = $1
                 AND discrepancy_type = 'LOCKED_MISMATCH'`,
                [alice]);

            const recurred = await openDiscrepancy(
                finding(alice), { db });

            const after = await num(
                `SELECT COUNT(*)::int AS n
                 FROM reconciliation_discrepancies
                 WHERE subject_user_id = $1
                 AND discrepancy_type = 'LOCKED_MISMATCH'`,
                [alice]);

            return recurred.created === true &&
                after === before + 1 &&
                recurred.discrepancy.id !== target;
        })(),
        "a recurrence is a new incident with its own opened_at");

    // ========================================================
    section("D. the schema enforces it too");
    // ========================================================

    const rejects = async (sql, params) => {
        try {
            await db.query(sql, params);
            return null;
        } catch (error) {
            return error;
        }
    };

    check("D1 an unknown discrepancy_type is refused",
        (await rejects(
            `INSERT INTO reconciliation_discrepancies
                 (discrepancy_key, discrepancy_type, severity,
                  source)
             VALUES ('k1', 'MADE_UP', 'CRITICAL', 't')`))
            ?.constraint ===
            "reconciliation_discrepancies_type_check");

    // ---- THE INVALID SEVERITY MUST FIT THE COLUMN ----
    //
    // The first draft of this used 'APOCALYPTIC' and failed - not
    // because the constraint is missing, but because the word is
    // eleven characters and severity is VARCHAR(10). PostgreSQL
    // enforces the TYPE LENGTH before it evaluates any CHECK, so
    // the insert was refused with 22001 "value too long", an error
    // that carries no `constraint` field at all. The row never
    // reached the assertion the test exists to make.
    //
    // A test can be refused for the wrong reason and still look
    // like it is testing something. The value below is six
    // characters, so the length check passes and the CHECK
    // constraint is what does the refusing - which is the claim.
    // D2b keeps the over-length case, asserted as what it actually
    // is.
    check("D2 an unknown severity is refused by the CHECK "
        + "constraint - INFO, WARNING, CRITICAL and no others",
        (await rejects(
            `INSERT INTO reconciliation_discrepancies
                 (discrepancy_key, discrepancy_type, severity,
                  source)
             VALUES ('k2', 'LOCKED_MISMATCH', 'SEVERE', 't')`))
            ?.constraint ===
            "reconciliation_discrepancies_severity_check");

    check("D2b the three canonical severities are ACCEPTED - D2 "
        + "is not passing because every severity is refused",
        await (async () => {
            const accepted = [];

            for (const value of
                Object.values(DISCREPANCY_SEVERITY)) {

                const error = await rejects(
                    `INSERT INTO reconciliation_discrepancies
                         (discrepancy_key, discrepancy_type,
                          severity, source)
                     VALUES ($1, 'LOCKED_MISMATCH', $2, 't')`,
                    [`k2-ok-${value}`, value]);

                if (error === null) {
                    accepted.push(value);
                }

            }

            // The probe rows are removed again: this assertion is
            // about what the COLUMN accepts, and leaving three
            // rows behind would quietly change the fixture every
            // later section reads.
            await db.query(
                `DELETE FROM reconciliation_discrepancies
                 WHERE discrepancy_key LIKE 'k2-ok-%'`);

            return accepted.length === 3 &&
                accepted.includes("INFO") &&
                accepted.includes("WARNING") &&
                accepted.includes("CRITICAL") &&
                await num(
                    `SELECT COUNT(*)::int AS n
                     FROM reconciliation_discrepancies
                     WHERE discrepancy_key LIKE 'k2-ok-%'`) === 0;
        })(),
        "the vocabulary comes from CP186 DISCREPANCY_SEVERITY");

    check("D2c an over-length severity is refused by the TYPE, "
        + "with 22001 and no constraint name",
        await (async () => {
            const error = await rejects(
                `INSERT INTO reconciliation_discrepancies
                     (discrepancy_key, discrepancy_type, severity,
                      source)
                 VALUES ('k2b', 'LOCKED_MISMATCH', 'APOCALYPTIC',
                         't')`);

            return error?.code === "22001" &&
                error?.constraint === undefined;
        })(),
        "the length gate runs first - this is why D2 uses a short "
        + "invalid value");

    // ---- AND ON UPDATE, NOT ONLY ON INSERT ----
    //
    // A CHECK constraint that only ever saw INSERTs would leave
    // the transition path free to write a severity nobody triages.
    // The store never updates severity, and this is what keeps
    // that from becoming reachable by accident.
    check("D2d an UPDATE to an unknown severity is refused too",
        (await rejects(
            `UPDATE reconciliation_discrepancies
                 SET severity = 'SEVERE'
             WHERE id = $1`, [target]))
            ?.constraint ===
            "reconciliation_discrepancies_severity_check");

    check("D2e and the row still holds its original severity",
        (await one(
            `SELECT severity FROM reconciliation_discrepancies
             WHERE id = $1`, [target])).severity === "CRITICAL",
        "a refused UPDATE changed nothing");

    check("D3 an unknown status is refused",
        (await rejects(
            `INSERT INTO reconciliation_discrepancies
                 (discrepancy_key, discrepancy_type, severity,
                  source, status)
             VALUES ('k3', 'LOCKED_MISMATCH', 'INFO', 't', 'WONTFIX')`))
            ?.constraint ===
            "reconciliation_discrepancies_status_check");

    check("D4 an OPEN row carrying a review stamp is refused",
        (await rejects(
            `INSERT INTO reconciliation_discrepancies
                 (discrepancy_key, discrepancy_type, severity,
                  source, status, acknowledged_at)
             VALUES ('k4', 'LOCKED_MISMATCH', 'INFO', 't',
                     'OPEN', NOW())`))
            ?.constraint ===
            "reconciliation_discrepancies_open_is_unstamped");

    check("D5 an ACKNOWLEDGED row without its actor is refused",
        (await rejects(
            `INSERT INTO reconciliation_discrepancies
                 (discrepancy_key, discrepancy_type, severity,
                  source, status, acknowledged_at)
             VALUES ('k5', 'LOCKED_MISMATCH', 'INFO', 't',
                     'ACKNOWLEDGED', NOW())`))
            ?.constraint ===
            "reconciliation_discrepancies_ack_is_stamped");

    check("D6 a note without the act it annotates is refused",
        (await rejects(
            `INSERT INTO reconciliation_discrepancies
                 (discrepancy_key, discrepancy_type, severity,
                  source, resolution_note)
             VALUES ('k6', 'LOCKED_MISMATCH', 'INFO', 't', 'why')`))
            ?.constraint ===
            "reconciliation_discrepancies_notes_are_earned");

    check("D7 a duplicate LIVE key is refused by the index",
        (await rejects(
            `INSERT INTO reconciliation_discrepancies
                 (discrepancy_key, discrepancy_type, severity,
                  source)
             VALUES ($1, 'AVAILABLE_MISMATCH', 'CRITICAL', 't')`,
            [discrepancyIdFor({
                discrepancyType: "AVAILABLE_MISMATCH",
                userId: alice
            })]))?.code === "23505");

    check("D8 deleting a user with reconciliation history is "
        + "REFUSED - no cascade erases evidence",
        (await rejects(`DELETE FROM users WHERE id = $1`, [alice]))
            ?.code === "23503");

    // ========================================================
    section("E. durability across a restart");
    // ========================================================
    //
    // A FRESH POOL, which is what "a new process" means to
    // PostgreSQL: new connections, no session state, nothing
    // cached from the writes above.

    check("E1 (A-G, R) every status, actor and note survives a "
        + "reconnect",
        await (async () => {
            const fresh = scratchPool(scratch);

            try {

                const row = (await fresh.query(
                    `SELECT * FROM reconciliation_discrepancies
                     WHERE id = $1`, [target])).rows[0];

                return row !== undefined &&
                    row.status === DISCREPANCY_STATUS.RESOLVED &&
                    row.acknowledged_by === operator &&
                    row.resolved_by === operator &&
                    row.acknowledgement_note === "seen" &&
                    row.resolution_note === "fixed" &&
                    row.observation_count === 2;

            } finally {
                await fresh.end().catch(() => {});
            }
        })());

    check("E2 and it is still queryable through the store after "
        + "the reconnect",
        await (async () => {
            const found = await getDiscrepancy(target, { db });

            return found.success === true &&
                found.discrepancy.status ===
                    DISCREPANCY_STATUS.RESOLVED;
        })());

    check("E3 an OPEN one survives too",
        await (async () => {
            const erin = await makeUser();

            const row = (await openDiscrepancy(finding(erin),
                { db })).discrepancy;

            const fresh = scratchPool(scratch);

            try {
                const after = (await fresh.query(
                    `SELECT status FROM reconciliation_discrepancies
                     WHERE id = $1`, [row.id])).rows[0];

                return after.status === DISCREPANCY_STATUS.OPEN;
            } finally {
                await fresh.end().catch(() => {});
            }
        })());

    // ========================================================
    section("F. the listing is bounded");
    // ========================================================

    check("F1 the default page size is applied",
        (await listDiscrepancies({ db })).limit ===
            LIST_LIMITS.DEFAULT_PAGE_SIZE);

    check("F2 an absurd page size is CLAMPED, not honoured",
        (await listDiscrepancies({ limit: 100000, db })).limit ===
            LIST_LIMITS.MAX_PAGE_SIZE);

    check("F3 a negative or non-integer size falls back",
        (await listDiscrepancies({ limit: -5, db })).limit ===
            LIST_LIMITS.DEFAULT_PAGE_SIZE &&
        (await listDiscrepancies({ limit: "all", db })).limit ===
            LIST_LIMITS.DEFAULT_PAGE_SIZE);

    check("F4 status and severity filters work",
        await (async () => {
            const open = await listDiscrepancies({
                status: DISCREPANCY_STATUS.OPEN, db });

            return open.discrepancies.length > 0 &&
                open.discrepancies.every((d) =>
                    d.status === DISCREPANCY_STATUS.OPEN);
        })());

    check("F5 an injection attempt in a filter matches nothing "
        + "and breaks nothing",
        await (async () => {
            const hostile = await listDiscrepancies({
                status: "OPEN'; DROP TABLE users; --",
                discrepancyType: "1=1",
                db
            });

            // The filter is ignored (unknown vocabulary), so the
            // unfiltered page comes back - and the users table is
            // still there.
            return hostile.success === true &&
                await num(
                    `SELECT COUNT(*)::int AS n FROM users`) > 0;
        })());

    check("F6 the order is deterministic across two reads",
        await (async () => {
            const a = await listDiscrepancies({ db });
            const b = await listDiscrepancies({ db });

            return JSON.stringify(a.discrepancies.map((d) => d.id))
                === JSON.stringify(
                    b.discrepancies.map((d) => d.id));
        })());

    // ========================================================
    section("G. nothing moved");
    // ========================================================

    check("G1 (M/N) no wallet and no ledger row exists - storing "
        + "a report created neither",
        await num(`SELECT COUNT(*)::int AS n FROM wallets`) === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`)
        === 0);

    check("G2 (O) no escrow exists",
        await num(`SELECT COUNT(*)::int AS n FROM escrows`) === 0);

    check("G3 (P) no withdrawal exists or changed",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals`) === 0);

    check("G4 (Q) the payout provider was never called - it "
        + "still refuses every method",
        ["submit", "lookup", "status"].every((method) => {
            try {
                NullPayoutProvider[method]();
                return false;
            } catch (error) {
                return error.code ===
                    "PAYOUT_PROVIDER_NOT_IMPLEMENTED";
            }
        }) && resolveProvider() === NullPayoutProvider);

    check("G5 discrepancies DO exist - G1-G3 are not passing "
        + "because nothing happened",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM reconciliation_discrepancies`) > 5);

} finally {

    // CP534X.23: every step runs whatever the earlier ones did, a
    // failure is reported rather than swallowed, and BOTH pools are
    // ended through end() before the drop - the drop must find
    // nothing of ours left to terminate. There is no fixture-row step:
    // every fixture lives in the scratch database the last step drops.
    let scratchCleanup = { dropped: false };
    let appPoolEndedBeforeDrop = null;

    const teardown = await runTeardownSteps([
        { name: "end the test pool", run: () => endPool(db) },
        { name: "end the application pool", run: () => endPool(appPool) },
        {
            name: "drop the scratch database",
            run: async () => {
                appPoolEndedBeforeDrop = appPool.ended === true;
                scratchCleanup = await cleanupScratchDatabase(scratch);
            }
        }
    ]);

    section("T. teardown");

    check("T1 the scratch database was dropped", scratchCleanup.dropped);

    check("T2 the application pool was closed BEFORE the drop began",
        appPoolEndedBeforeDrop === true, `ended=${appPool.ended}`);

    check("T3 every teardown step completed",
        teardown.every((step) => step.ok),
        teardown.filter((step) => !step.ok)
            .map((step) => step.name).join(", "));

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
