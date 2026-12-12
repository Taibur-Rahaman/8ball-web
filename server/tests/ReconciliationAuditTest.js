// ============================================================
// RECONCILIATION REVIEW AUDIT - REAL POSTGRESQL
// ============================================================
//
// CP195. Migration 018's table, the atomicity that makes it
// trustworthy, and the trigger that makes it permanent.
//
// ---- THE ASSERTION THIS FILE EXISTS FOR ----
//
// CP189 made the review STAMP durable - acknowledged_by,
// resolved_at and the rest live on the discrepancy row. What
// stayed in memory was the TRANSITION: who moved it, from which
// status, under which action. The route put three of those fields
// in an HTTP response and dropped them.
//
// A stamp answers "who resolved this". An audit answers "what
// happened, in order". Only the first was durable.
//
// ---- AND FOR THE TWO FAILURES IT MUST NEVER HAVE ----
//
//   a status moved with no record of who moved it
//   a record describing a move that never happened
//
// Both are prevented by one thing: the audit INSERT runs on the
// SAME transaction client as the conditional UPDATE, inside the
// same BEGIN. Sections F and G force each failure and prove the
// rollback.
//
// ---- SKIP IS NOT PASS ----
//
// Section S runs everywhere. Everything else needs PostgreSQL and
// exits 2 having proved nothing about durability.
//
// Run: node server/tests/ReconciliationAuditTest.js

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

console.log("\nRECONCILIATION REVIEW AUDIT\n");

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
section("S. the audit layer touches no money");
// ============================================================

const auditSource =
    read("server/reconciliation/ReconciliationAuditStore.js");
const auditCode = executable(auditSource);

const migration =
    read("database/migrations/018_reconciliation_review_audit.sql");

// The DDL without its own documentation. Migration 018's header
// and COMMENT ON body both EXPLAIN what the table lacks, so
// scanning the raw file fires on the very prose promising their
// absence. Terminator is `';` - a semicolon inside a string
// literal does not end a statement. S9 proves the stripping.
const ddl = migration
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n")
    .replace(/COMMENT ON [\s\S]*?';/g, "");

const {
    recordReviewAudit,
    listReviewAudit,
    isAuditSubjectId,
    AUDIT_ERROR,
    AUDIT_ACTION,
    AUDIT_STATUS,
    AUDIT_LIMITS
} = await import("../reconciliation/ReconciliationAuditStore.js");

const {
    openDiscrepancy,
    applyReviewTransition,
    getDiscrepancy
} = await import("../reconciliation/ReconciliationDiscrepancyStore.js");

const {
    acknowledgeDiscrepancy,
    resolveDiscrepancy,
    REVIEW_ACTION,
    REVIEW_ERROR,
    auditIdFor
} = await import("../reconciliation/ReconciliationReviewService.js");

const { DISCREPANCY_STATUS } =
    await import("../payments/PayoutObservability.js");

const { WITHDRAWAL_SEND_IMPLEMENTED } =
    await import("../config/payments.js");

const { resolveProvider, NullPayoutProvider, isSendAvailable } =
    await import("../payments/payoutProvider.js");

const { PAYOUT_MAX_ATTEMPTS } =
    await import("../payments/PayoutRecoveryWorker.js");

check("S0 the extraction is not vacuous",
    auditSource.length > 1500 &&
    auditSource.length > auditCode.length &&
    ddl.length > 500);

const MONEY_IMPORT =
    /from\s+"[^"]*(WalletService|EscrowService|MatchSettlement|MatchVoidService|WithdrawalSettlementService|WithdrawalService|payoutProvider|PayoutRecoveryWorker)[^"]*"/;

check("S1 (V) the audit store imports NO wallet, escrow, "
    + "settlement or payout module",
    !MONEY_IMPORT.test(auditSource),
    JSON.stringify(auditSource.match(MONEY_IMPORT)));

check("S1b and S1 would catch one",
    MONEY_IMPORT.test(
        `${auditSource}\nimport x from "../services/WalletService.js";`));

check("S2 it imports exactly ONE module - the pool it reads",
    (auditSource.match(/^import [\s\S]*?;$/gm) || []).length === 1 &&
    /config\/database\.js/.test(auditSource));

check("S3 (V) migration 018 has NO amount, currency, balance or "
    + "money numeric column",
    !/\bamount\b|\bcurrency\b|\bbalance\b|NUMERIC|DECIMAL|BIGINT/i
        .test(ddl),
    JSON.stringify(ddl.match(
        /\bamount\b|\bcurrency\b|\bbalance\b|NUMERIC|DECIMAL/gi)));

check("S4 (W) it has NO metadata, payload, address, token, "
    + "credential or JSON column",
    !/metadata|payload|raw_|address|token|secret|credential|JSONB?\b/i
        .test(ddl),
    JSON.stringify(ddl.match(
        /metadata|payload|address|token|secret|credential|JSONB?\b/gi)));

check("S5 it has NO free-text column at all - the operator note "
    + "stays on the discrepancy row where CP189 validates it",
    !/\bnote\b|\bcomment\b|\breason\b|TEXT(?!\s*NOT NULL\s*\n?\s*CONSTRAINT reconciliation_review_audit_key)/i
        .test(ddl.replace(/audit_key TEXT NOT NULL/, "")),
    "duplicating a validated string means two places for it to "
    + "leak");

check("S6 (9) it has NO correlation column - CP190 found the one "
    + "on 016 is always NULL, and a column fed by nothing is a "
    + "column somebody later fills",
    !/correlation/i.test(ddl));

check("S7 NO CASCADE - evidence outlives its subject",
    !/ON DELETE/i.test(ddl),
    JSON.stringify(ddl.match(/ON DELETE \w+/gi)));

check("S8 (E) the action vocabulary is exactly two, and contains "
    + "no money verb",
    (() => {
        const clause = ddl.match(
            /reconciliation_review_audit_action_check[\s\S]{0,200}?IN \(([^)]*)\)/);

        const enforced = clause === null ? [] : clause[1]
            .split(",")
            .map((part) => part.trim().replace(/^'|'$/g, ""))
            .filter(Boolean)
            .sort();

        return JSON.stringify(enforced) ===
                JSON.stringify(["ACKNOWLEDGE", "RESOLVE"]) &&
            !/DELETE|EDIT|OVERRIDE|REFUND|SETTLE|PAYOUT|CANCEL|ADMIN/
                .test(clause ? clause[1] : "");
    })(),
    "a verb named in an audit vocabulary is a verb somebody will "
    + "implement");

check("S8b and the store's vocabulary is IDENTICAL to CP187's - "
    + "restated, not imported, and asserted equal",
    JSON.stringify(Object.values(AUDIT_ACTION).sort()) ===
        JSON.stringify(Object.values(REVIEW_ACTION).sort()) &&
    JSON.stringify(Object.values(AUDIT_STATUS).sort()) ===
        JSON.stringify(Object.values(DISCREPANCY_STATUS).sort()));

check("S9 the stripper is what makes S3-S7 honest - the RAW "
    + "migration DOES name everything it excludes, in prose",
    /\bamount\b/i.test(migration) && !/\bamount\b/i.test(ddl) &&
    /metadata/i.test(migration) && !/metadata/i.test(ddl) &&
    /correlation/i.test(migration) && !/correlation/i.test(ddl) &&
    /CREATE TABLE IF NOT EXISTS reconciliation_review_audit/
        .test(ddl));

check("S10 (J/K) the store exports INSERT and READ only - there "
    + "is no update, delete or upsert path",
    !/UPDATE reconciliation_review_audit|DELETE FROM reconciliation_review_audit|ON CONFLICT/i
        .test(auditCode) &&
    /INSERT INTO reconciliation_review_audit/.test(auditCode));

check("S10b NO production file anywhere writes it except the "
    + "audit store",
    (() => {
        const writers = [];

        const walk = (dir) => {
            for (const entry of fs.readdirSync(
                path.join(REPO_ROOT, dir), { withFileTypes: true })) {

                const rel = `${dir}/${entry.name}`;

                if (entry.isDirectory()) {
                    if (entry.name !== "tests" &&
                        entry.name !== "node_modules") {
                        walk(rel);
                    }
                    continue;
                }

                if (rel.endsWith("ReconciliationAuditStore.js")) {
                    continue;
                }

                if (entry.name.endsWith(".js") &&
                    /(INSERT INTO|UPDATE|DELETE FROM)\s+reconciliation_review_audit/i
                        .test(executable(read(rel)))) {
                    writers.push(rel);
                }

            }
        };

        walk("server");

        return writers.length === 0;
    })());

check("S11 (R) the insert REFUSES to run without the caller's "
    + "transaction client",
    await (async () => {
        try {
            await recordReviewAudit({ auditKey: "x" }, {});
            return false;
        } catch (error) {
            return /transaction client/.test(error.message);
        }
    })(),
    "a second connection would let a status commit without its "
    + "record");

check("S12 (I) malformed ids are refused before SQL",
    isAuditSubjectId("11111111-1111-4111-8111-111111111111") === true &&
    ["abc", "", null, 7, "__proto__", "1; DROP TABLE users"]
        .every((bad) => isAuditSubjectId(bad) === false));

check("S13 (T) the listing is bounded",
    AUDIT_LIMITS.DEFAULT_PAGE_SIZE > 0 &&
    AUDIT_LIMITS.MAX_PAGE_SIZE >= AUDIT_LIMITS.DEFAULT_PAGE_SIZE &&
    /Math\.min\(limit, AUDIT_LIMITS\.MAX_PAGE_SIZE\)/.test(auditCode) &&
    /LIMIT \$2::int/.test(auditCode));

check("S14 (U) the order is deterministic and documented - "
    + "oldest first, id breaking the tie",
    /ORDER BY occurred_at ASC, id ASC/.test(auditCode));

check("S15 (14) CP195 added NO retention deletion and no cleanup "
    + "job",
    !/DELETE|retention|purge|cleanup|older than|INTERVAL/i
        .test(auditCode) &&
    !/DELETE FROM reconciliation_review_audit/i.test(migration));

check("S16 the payout gate is untouched",
    WITHDRAWAL_SEND_IMPLEMENTED === true &&
    resolveProvider() === NullPayoutProvider &&
    isSendAvailable() === false &&
    PAYOUT_MAX_ATTEMPTS === 12);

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
        "  NO durability, atomicity, append-only or concurrency\n" +
        "  assertion was exercised. This is SKIPPED, not PASS.\n");

    process.exit(offlineFailed === 0 ? 2 : 1);

}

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
        const tag = `rra_${seq}_${Date.now()}`;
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

    const newDiscrepancy = async (userId) =>
        (await openDiscrepancy(finding(userId), { db }))
            .discrepancy.id;

    const auditRows = async (discrepancyId) =>
        (await db.query(
            `SELECT * FROM reconciliation_review_audit
             WHERE discrepancy_id = $1
             ORDER BY occurred_at ASC, id ASC`,
            [discrepancyId])).rows;

    const operator = await makeUser();

    // ========================================================
    section("A. migration 018 applied, and is empty");
    // ========================================================

    check("A1 (A) migration 018 is recorded",
        await num(
            `SELECT COUNT(*)::int AS n FROM schema_migrations
             WHERE name = '018_reconciliation_review_audit.sql'`)
            === 1);

    check("A2 (B) the table exists and created ZERO rows",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM information_schema.tables
             WHERE table_name = 'reconciliation_review_audit'`)
            === 1 &&
        await num(
            `SELECT COUNT(*)::int AS n
             FROM reconciliation_review_audit`) === 0);

    check("A3 (V) every column is an identifier, an enum or a "
        + "timestamp - there is no numeric column to sum",
        await (async () => {
            const columns = (await db.query(
                `SELECT column_name, data_type
                 FROM information_schema.columns
                 WHERE table_name = 'reconciliation_review_audit'
                 ORDER BY column_name`)).rows;

            const numeric = columns.filter((c) =>
                ["integer", "bigint", "numeric", "real",
                    "double precision"].includes(c.data_type));

            return numeric.length === 0 && columns.length === 8 &&
                JSON.stringify(columns.map((c) => c.column_name)) ===
                    JSON.stringify([
                        "action", "actor_id", "audit_key",
                        "discrepancy_id", "id", "next_status",
                        "occurred_at", "previous_status"
                    ]);
        })(),
        "an audit of ACTION has nothing to add up");

    // ========================================================
    section("B. a review writes exactly one audit row");
    // ========================================================

    const alice = await makeUser();
    const target = await newDiscrepancy(alice);

    check("B1 (P) ACKNOWLEDGE creates EXACTLY ONE audit row, with "
        + "both ends of the move",
        await (async () => {
            const moved = await applyReviewTransition({
                discrepancyId: target,
                expectedStatus: DISCREPANCY_STATUS.OPEN,
                nextStatus: DISCREPANCY_STATUS.ACKNOWLEDGED,
                actorId: operator,
                note: "seen",
                audit: {
                    auditKey: auditIdFor(target, "ACKNOWLEDGE"),
                    action: "ACKNOWLEDGE"
                },
                db
            });

            const rows = await auditRows(target);

            return moved.success === true && rows.length === 1 &&
                rows[0].action === "ACKNOWLEDGE" &&
                rows[0].previous_status === "OPEN" &&
                rows[0].next_status === "ACKNOWLEDGED" &&
                rows[0].actor_id === operator &&
                rows[0].occurred_at !== null;
        })());

    check("B2 (G) the actor is the one the SERVICE was given, and "
        + "the audit key is derived - not supplied",
        await (async () => {
            const rows = await auditRows(target);

            return rows[0].audit_key ===
                `review::${target}::ACKNOWLEDGE` &&
                rows[0].audit_key === auditIdFor(target,
                    "ACKNOWLEDGE");
        })());

    check("B3 (Q) RESOLVE appends a SECOND row - history, not a "
        + "status field",
        await (async () => {
            await applyReviewTransition({
                discrepancyId: target,
                expectedStatus: DISCREPANCY_STATUS.ACKNOWLEDGED,
                nextStatus: DISCREPANCY_STATUS.RESOLVED,
                actorId: operator,
                note: "fixed",
                audit: {
                    auditKey: auditIdFor(target, "RESOLVE"),
                    action: "RESOLVE"
                },
                db
            });

            const rows = await auditRows(target);

            return rows.length === 2 &&
                rows[1].action === "RESOLVE" &&
                rows[1].previous_status === "ACKNOWLEDGED" &&
                rows[1].next_status === "RESOLVED";
        })());

    check("B4 (U) the two rows are ordered oldest-first - the "
        + "story reads forwards",
        await (async () => {
            const listed = await listReviewAudit(target, { db });

            return listed.success === true &&
                listed.audit.length === 2 &&
                listed.audit[0].action === "ACKNOWLEDGE" &&
                listed.audit[1].action === "RESOLVE" &&
                new Date(listed.audit[0].occurred_at) <=
                    new Date(listed.audit[1].occurred_at);
        })());

    // ========================================================
    section("C. a REJECTED transition writes NOTHING");
    // ========================================================
    //
    // The property that makes the trail readable: every row in it
    // describes something that actually happened.

    check("C1 (N/O) a STALE expectedStatus is refused and appends "
        + "no row",
        await (async () => {
            const before = (await auditRows(target)).length;

            const refused = await applyReviewTransition({
                discrepancyId: target,
                expectedStatus: DISCREPANCY_STATUS.OPEN,
                nextStatus: DISCREPANCY_STATUS.ACKNOWLEDGED,
                actorId: operator,
                audit: {
                    auditKey: `review::${target}::ACKNOWLEDGE`,
                    action: "ACKNOWLEDGE"
                },
                db
            });

            return refused.success === false &&
                (await auditRows(target)).length === before;
        })());

    check("C2 (O) a repeated ACKNOWLEDGE on an ACKNOWLEDGED row "
        + "is refused with no row",
        await (async () => {
            const bob = await makeUser();
            const row = await newDiscrepancy(bob);

            await applyReviewTransition({
                discrepancyId: row,
                expectedStatus: DISCREPANCY_STATUS.OPEN,
                nextStatus: DISCREPANCY_STATUS.ACKNOWLEDGED,
                actorId: operator,
                audit: {
                    auditKey: auditIdFor(row, "ACKNOWLEDGE"),
                    action: "ACKNOWLEDGE"
                },
                db
            });

            const again = await applyReviewTransition({
                discrepancyId: row,
                expectedStatus: DISCREPANCY_STATUS.ACKNOWLEDGED,
                nextStatus: DISCREPANCY_STATUS.ACKNOWLEDGED,
                actorId: operator,
                audit: {
                    auditKey: auditIdFor(row, "ACKNOWLEDGE"),
                    action: "ACKNOWLEDGE"
                },
                db
            });

            return again.success === false &&
                (await auditRows(row)).length === 1;
        })());

    check("C3 (O) a repeated RESOLVE on a RESOLVED row is refused "
        + "with no row",
        await (async () => {
            const before = (await auditRows(target)).length;

            const again = await applyReviewTransition({
                discrepancyId: target,
                expectedStatus: DISCREPANCY_STATUS.RESOLVED,
                nextStatus: DISCREPANCY_STATUS.RESOLVED,
                actorId: operator,
                audit: {
                    auditKey: auditIdFor(target, "RESOLVE"),
                    action: "RESOLVE"
                },
                db
            });

            return again.success === false &&
                (await auditRows(target)).length === before;
        })());

    // ========================================================
    section("D. the schema refuses a dishonest row");
    // ========================================================

    const rejects = async (sql, params) => {
        try {
            await db.query(sql, params);
            return null;
        } catch (error) {
            return error;
        }
    };

    const insert = (key, action, from, to) =>
        [`INSERT INTO reconciliation_review_audit
              (audit_key, discrepancy_id, actor_id, action,
               previous_status, next_status)
          VALUES ($1, $2, $3, $4, $5, $6)`,
        [key, target, operator, action, from, to]];

    check("D1 (E) an unknown action is refused",
        (await rejects(...insert("d1", "OVERRIDE", "OPEN",
            "RESOLVED")))?.constraint ===
            "reconciliation_review_audit_action_check");

    check("D2 (F) an unknown status is refused",
        (await rejects(...insert("d2", "RESOLVE", "PENDING",
            "RESOLVED")))?.constraint ===
            "reconciliation_review_audit_previous_check");

    check("D3 a transition that moves NOWHERE is refused",
        (await rejects(...insert("d3", "RESOLVE", "RESOLVED",
            "RESOLVED")))?.constraint ===
            "reconciliation_review_audit_is_a_move");

    check("D4 an action that disagrees with its target is refused "
        + "- a RESOLVE cannot end merely ACKNOWLEDGED",
        (await rejects(...insert("d4", "RESOLVE", "OPEN",
            "ACKNOWLEDGED")))?.constraint ===
            "reconciliation_review_audit_action_matches_target");

    check("D4b and the honest row is ACCEPTED - D1-D4 are not "
        + "passing because every insert is refused",
        (await rejects(...insert("d4b-ok", "ACKNOWLEDGE", "OPEN",
            "ACKNOWLEDGED"))) === null);

    check("D5 (L) a DUPLICATE audit identity is refused by the "
        + "unique index",
        (await rejects(...insert("d4b-ok", "RESOLVE",
            "ACKNOWLEDGED", "RESOLVED")))?.code === "23505");

    check("D6 (G) an unknown actor is refused by the foreign key",
        (await rejects(
            `INSERT INTO reconciliation_review_audit
                 (audit_key, discrepancy_id, actor_id, action,
                  previous_status, next_status)
             VALUES ('d6', $1, '99999999-9999-4999-8999-999999999999',
                     'RESOLVE', 'ACKNOWLEDGED', 'RESOLVED')`,
            [target]))?.code === "23503");

    check("D7 deleting a reviewed discrepancy is REFUSED - no "
        + "cascade erases who reviewed it",
        (await rejects(
            `DELETE FROM reconciliation_discrepancies WHERE id = $1`,
            [target]))?.code === "23503");

    // ========================================================
    section("E. APPEND-ONLY, at the database");
    // ========================================================

    check("E1 (J) UPDATE is REFUSED by the database itself",
        await (async () => {
            const error = await rejects(
                `UPDATE reconciliation_review_audit
                 SET action = 'ACKNOWLEDGE' WHERE id IS NOT NULL`);

            const unchanged = (await auditRows(target))
                .every((r) => r.action !== null);

            return error !== null &&
                /append-only/i.test(error.message) && unchanged;
        })(),
        "an audit trail that can be edited is not an audit trail");

    check("E2 (K) DELETE is REFUSED by the database itself",
        await (async () => {
            const before = await num(
                `SELECT COUNT(*)::int AS n
                 FROM reconciliation_review_audit`);

            const error = await rejects(
                `DELETE FROM reconciliation_review_audit
                 WHERE id IS NOT NULL`);

            const after = await num(
                `SELECT COUNT(*)::int AS n
                 FROM reconciliation_review_audit`);

            return error !== null &&
                /append-only/i.test(error.message) &&
                after === before && before > 0;
        })());

    check("E3 TRUNCATE is refused too - it is neither UPDATE nor "
        + "DELETE and would remove every row",
        await (async () => {
            const error = await rejects(
                `TRUNCATE reconciliation_review_audit`);

            return error !== null &&
                await num(
                    `SELECT COUNT(*)::int AS n
                     FROM reconciliation_review_audit`) > 0;
        })());

    check("E4 INSERT still works - E1-E3 did not lock the table "
        + "against its own purpose",
        (await rejects(...insert("e4", "ACKNOWLEDGE", "OPEN",
            "ACKNOWLEDGED"))) === null);

    // ========================================================
    section("F. ATOMICITY - the audit cannot be missing");
    // ========================================================
    //
    // CP195's central requirement, forced rather than reasoned
    // about. A duplicate audit key makes the INSERT fail AFTER
    // the UPDATE has already run inside the transaction.

    // Hoisted so F3 can name the row F1 used. See F3.
    let rolledBackRow = null;

    check("F1 (R) when the audit INSERT fails, the status "
        + "transition ROLLS BACK",
        await (async () => {
            const carol = await makeUser();
            const row = await newDiscrepancy(carol);

            rolledBackRow = row;

            // Pre-occupy the audit identity this transition will
            // derive, so its INSERT is guaranteed to collide.
            await db.query(
                `INSERT INTO reconciliation_review_audit
                     (audit_key, discrepancy_id, actor_id, action,
                      previous_status, next_status)
                 VALUES ($1, $2, $3, 'ACKNOWLEDGE', 'OPEN',
                         'ACKNOWLEDGED')`,
                [auditIdFor(row, "ACKNOWLEDGE"), row, operator]);

            const attempted = await applyReviewTransition({
                discrepancyId: row,
                expectedStatus: DISCREPANCY_STATUS.OPEN,
                nextStatus: DISCREPANCY_STATUS.ACKNOWLEDGED,
                actorId: operator,
                note: "should not persist",
                audit: {
                    auditKey: auditIdFor(row, "ACKNOWLEDGE"),
                    action: "ACKNOWLEDGE"
                },
                db
            });

            const after = await one(
                `SELECT status, acknowledged_at, acknowledged_by,
                        acknowledgement_note
                 FROM reconciliation_discrepancies WHERE id = $1`,
                [row]);

            // The refusal is reported AND the row is untouched -
            // still OPEN, still unstamped, note not written.
            return attempted.success === false &&
                attempted.reason === AUDIT_ERROR.DUPLICATE_AUDIT &&
                after.status === DISCREPANCY_STATUS.OPEN &&
                after.acknowledged_at === null &&
                after.acknowledged_by === null &&
                after.acknowledgement_note === null;
        })(),
        "a status that moved with no record is the failure this "
        + "prevents");

    check("F2 (S) when the TRANSITION fails, no audit row remains",
        await (async () => {
            const dave = await makeUser();
            const row = await newDiscrepancy(dave);

            // Stale expectation: the UPDATE matches no row, so
            // the transaction rolls back before the audit insert.
            const attempted = await applyReviewTransition({
                discrepancyId: row,
                expectedStatus: DISCREPANCY_STATUS.ACKNOWLEDGED,
                nextStatus: DISCREPANCY_STATUS.RESOLVED,
                actorId: operator,
                audit: {
                    auditKey: auditIdFor(row, "RESOLVE"),
                    action: "RESOLVE"
                },
                db
            });

            return attempted.success === false &&
                (await auditRows(row)).length === 0;
        })());

    // ---- F3 RE-POINTED BY CP197: IT ASKED A GLOBAL QUESTION ----
    //
    // Written in CP195 and first EXECUTED against real PostgreSQL
    // in CP197, where it failed. The assertion scanned EVERY
    // discrepancy for "more than 2 audit rows" - but sections D
    // and E deliberately insert raw constraint-probe rows
    // ('d4b-ok', 'e4') against `target`, which already carries
    // B1's ACKNOWLEDGE and B3's RESOLVE. Four rows, by design.
    //
    // So the test was wrong, not the code: a global bound that
    // the suite's own fixtures were always going to exceed. It
    // passed offline only because it never ran.
    //
    // The claim it was reaching for is specific and worth
    // keeping: F1's rollback must not have destroyed the row
    // that was ALREADY COMMITTED before the failed transaction.
    // Asked about F1's discrepancy, that is exactly checkable.
    check("F3 the pre-occupied key from F1 is STILL the only row "
        + "for that discrepancy - the rollback removed nothing "
        + "that was already committed",
        await (async () => {
            const rows = await auditRows(rolledBackRow);

            return rolledBackRow !== null &&
                rows.length === 1 &&
                rows[0].audit_key ===
                    auditIdFor(rolledBackRow, "ACKNOWLEDGE") &&
                rows[0].action === "ACKNOWLEDGE";
        })(),
        "a rollback must not reach back through an earlier "
        + "committed transaction");

    // ========================================================
    section("G. CONCURRENCY - exactly one winner, one row");
    // ========================================================

    check("G1 (M) two operators racing OPEN->ACKNOWLEDGED and "
        + "OPEN->RESOLVED produce ONE transition and ONE audit row",
        await (async () => {
            const erin = await makeUser();
            const row = await newDiscrepancy(erin);

            const [ack, res] = await Promise.all([
                applyReviewTransition({
                    discrepancyId: row,
                    expectedStatus: DISCREPANCY_STATUS.OPEN,
                    nextStatus: DISCREPANCY_STATUS.ACKNOWLEDGED,
                    actorId: operator,
                    audit: {
                        auditKey: auditIdFor(row, "ACKNOWLEDGE"),
                        action: "ACKNOWLEDGE"
                    },
                    db
                }),
                applyReviewTransition({
                    discrepancyId: row,
                    expectedStatus: DISCREPANCY_STATUS.OPEN,
                    nextStatus: DISCREPANCY_STATUS.RESOLVED,
                    actorId: operator,
                    audit: {
                        auditKey: auditIdFor(row, "RESOLVE"),
                        action: "RESOLVE"
                    },
                    db
                })
            ]);

            const won = [ack, res].filter((r) => r.success);
            const lost = [ack, res].filter((r) => !r.success);
            const rows = await auditRows(row);

            const current = await one(
                `SELECT status FROM reconciliation_discrepancies
                 WHERE id = $1`, [row]);

            // One winner, one stable refusal, ONE audit row, and
            // the row's status matches the winning audit's
            // next_status - the trail agrees with reality.
            return won.length === 1 && lost.length === 1 &&
                rows.length === 1 &&
                rows[0].next_status === current.status;
        })(),
        "the trail must never record a move the row did not make");

    check("G2 five concurrent identical acknowledges yield ONE "
        + "audit row",
        await (async () => {
            const frank = await makeUser();
            const row = await newDiscrepancy(frank);

            const racers = await Promise.all(
                [1, 2, 3, 4, 5].map(() =>
                    applyReviewTransition({
                        discrepancyId: row,
                        expectedStatus: DISCREPANCY_STATUS.OPEN,
                        nextStatus:
                            DISCREPANCY_STATUS.ACKNOWLEDGED,
                        actorId: operator,
                        audit: {
                            auditKey: auditIdFor(row,
                                "ACKNOWLEDGE"),
                            action: "ACKNOWLEDGE"
                        },
                        db
                    })));

            return racers.filter((r) => r.success).length === 1 &&
                (await auditRows(row)).length === 1;
        })());

    // ========================================================
    section("H. through the SERVICE, with authority");
    // ========================================================

    const { AUTHORITY, grantAuthority } =
        await import("../auth/OperatorAuthorityService.js");

    const granter = await makeUser();
    const realOperator = await makeUser();

    await grantAuthority({
        userId: realOperator,
        authority: AUTHORITY.RECONCILIATION_OPERATOR,
        grantedBy: granter,
        db
    });

    check("H1 (X) an operator WITHOUT authority writes no audit "
        + "row - authority is checked before anything is stored",
        await (async () => {
            const gail = await makeUser();
            const row = await newDiscrepancy(gail);
            const nobody = await makeUser();

            const refused = await acknowledgeDiscrepancy(nobody, {
                discrepancy: {
                    discrepancyId: row,
                    status: DISCREPANCY_STATUS.OPEN
                },
                expectedStatus: DISCREPANCY_STATUS.OPEN,
                occurredAt: new Date().toISOString(),
                persist: { applyReviewTransition, db }
            }, { db });

            return refused.success === false &&
                refused.reason ===
                    REVIEW_ERROR.NOT_RECONCILIATION_OPERATOR &&
                (await auditRows(row)).length === 0;
        })());

    check("H2 (P) an AUTHORIZED operator's acknowledge writes "
        + "exactly one row, with the authenticated actor",
        await (async () => {
            const hana = await makeUser();
            const row = await newDiscrepancy(hana);

            const done = await acknowledgeDiscrepancy(realOperator, {
                discrepancy: {
                    discrepancyId: row,
                    status: DISCREPANCY_STATUS.OPEN
                },
                expectedStatus: DISCREPANCY_STATUS.OPEN,
                occurredAt: new Date().toISOString(),
                note: "checked the ledger",
                persist: { applyReviewTransition, db }
            }, { db });

            const rows = await auditRows(row);

            return done.success === true && rows.length === 1 &&
                rows[0].actor_id === realOperator &&
                rows[0].action === "ACKNOWLEDGE";
        })());

    check("H3 (H) a body-supplied actorId/operatorId/authority "
        + "reaches nothing - the audit records the AUTHENTICATED "
        + "actor",
        await (async () => {
            const ivan = await makeUser();
            const row = await newDiscrepancy(ivan);
            const impostor = await makeUser();

            // Everything a hostile body could carry, passed as
            // options. actorId is the SEPARATE first argument, so
            // none of these can beat it.
            const done = await acknowledgeDiscrepancy(realOperator, {
                actorId: impostor,
                operatorId: impostor,
                userId: impostor,
                authority: { operators: [impostor] },
                role: "ADMIN",
                discrepancy: {
                    discrepancyId: row,
                    status: DISCREPANCY_STATUS.OPEN
                },
                expectedStatus: DISCREPANCY_STATUS.OPEN,
                occurredAt: new Date().toISOString(),
                persist: { applyReviewTransition, db }
            }, { db });

            const rows = await auditRows(row);

            return done.success === true && rows.length === 1 &&
                rows[0].actor_id === realOperator &&
                rows[0].actor_id !== impostor;
        })(),
        "the three-argument split is what makes this unwritable");

    check("H4 (Y) a REVOKED operator writes no audit row",
        await (async () => {
            const { revokeAuthority } =
                await import("../auth/OperatorAuthorityService.js");

            const jane = await makeUser();
            const row = await newDiscrepancy(jane);

            await revokeAuthority({
                userId: realOperator,
                authority: AUTHORITY.RECONCILIATION_OPERATOR,
                db
            });

            const refused = await acknowledgeDiscrepancy(
                realOperator, {
                    discrepancy: {
                        discrepancyId: row,
                        status: DISCREPANCY_STATUS.OPEN
                    },
                    expectedStatus: DISCREPANCY_STATUS.OPEN,
                    occurredAt: new Date().toISOString(),
                    persist: { applyReviewTransition, db }
                }, { db });

            await grantAuthority({
                userId: realOperator,
                authority: AUTHORITY.RECONCILIATION_OPERATOR,
                grantedBy: granter,
                db
            });

            return refused.success === false &&
                (await auditRows(row)).length === 0;
        })(),
        "revocation takes effect at the next check, not the next "
        + "token expiry");

    // ========================================================
    section("I. DURABILITY across a restart");
    // ========================================================
    //
    // A FRESH POOL, which is what "a new process" means to
    // PostgreSQL: new connections, no session state, nothing
    // cached from the writes above.

    const journey = await (async () => {
        const kim = await makeUser();
        const row = await newDiscrepancy(kim);

        await acknowledgeDiscrepancy(realOperator, {
            discrepancy: {
                discrepancyId: row,
                status: DISCREPANCY_STATUS.OPEN
            },
            expectedStatus: DISCREPANCY_STATUS.OPEN,
            occurredAt: new Date().toISOString(),
            note: "before the restart",
            persist: { applyReviewTransition, db }
        }, { db });

        return row;
    })();

    check("I1 (D/Z) the audit row survives a reconnect",
        await (async () => {
            const fresh = scratchPool(scratch);

            try {

                const rows = (await fresh.query(
                    `SELECT * FROM reconciliation_review_audit
                     WHERE discrepancy_id = $1`, [journey])).rows;

                const state = (await fresh.query(
                    `SELECT status FROM reconciliation_discrepancies
                     WHERE id = $1`, [journey])).rows[0];

                return rows.length === 1 &&
                    rows[0].action === "ACKNOWLEDGE" &&
                    rows[0].actor_id === realOperator &&
                    state.status === DISCREPANCY_STATUS.ACKNOWLEDGED;

            } finally {
                await fresh.end().catch(() => {});
            }
        })(),
        "process-local memory is not the source of truth");

    check("I2 (Z) resolving AFTER the reconnect appends a second "
        + "row, and the history is ordered",
        await (async () => {
            const fresh = scratchPool(scratch);

            try {

                await resolveDiscrepancy(realOperator, {
                    discrepancy: {
                        discrepancyId: journey,
                        status: DISCREPANCY_STATUS.ACKNOWLEDGED
                    },
                    expectedStatus:
                        DISCREPANCY_STATUS.ACKNOWLEDGED,
                    occurredAt: new Date().toISOString(),
                    note: "after the restart",
                    persist: {
                        applyReviewTransition, db: fresh
                    }
                }, { db: fresh });

                const listed = await listReviewAudit(journey,
                    { db: fresh });

                return listed.audit.length === 2 &&
                    listed.audit[0].action === "ACKNOWLEDGE" &&
                    listed.audit[1].action === "RESOLVE" &&
                    listed.audit[0].previous_status === "OPEN" &&
                    listed.audit[1].next_status === "RESOLVED";

            } finally {
                await fresh.end().catch(() => {});
            }
        })());

    // ========================================================
    section("J. the read surface is bounded and safe");
    // ========================================================

    check("J1 (I) a malformed discrepancy id is refused before "
        + "SQL, never a 22P02",
        (await listReviewAudit("not-a-uuid", { db })).reason ===
            AUDIT_ERROR.AUDIT_NOT_FOUND &&
        (await listReviewAudit("1; DROP TABLE users", { db }))
            .reason === AUDIT_ERROR.AUDIT_NOT_FOUND &&
        await num(`SELECT COUNT(*)::int AS n FROM users`) > 0,
        "the users table is still there");

    check("J2 (T) an absurd limit is CLAMPED, not honoured",
        (await listReviewAudit(target, { limit: 100000, db }))
            .limit === AUDIT_LIMITS.MAX_PAGE_SIZE &&
        (await listReviewAudit(target, { limit: -5, db }))
            .limit === AUDIT_LIMITS.DEFAULT_PAGE_SIZE);

    check("J3 (V/W) a returned row carries no money, secret or "
        + "free-text field",
        await (async () => {
            const listed = await listReviewAudit(target, { db });

            const FORBIDDEN = new Set([
                "amount", "balance", "currency", "wallet",
                "escrow", "withdrawal", "destination", "address",
                "token", "secret", "credential", "password",
                "metadata", "payload", "note", "body"
            ]);

            const offends = (keys) => keys.filter((key) => key
                .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
                .replace(/_/g, " ")
                .toLowerCase().split(/\s+/)
                .some((word) => FORBIDDEN.has(word)));

            return listed.audit.length > 0 &&
                offends(Object.keys(listed.audit[0])).length === 0 &&
                // and the detector bites
                offends(["wallet_balance", "auth_token",
                    "resolution_note"]).length === 3;
        })());

    check("J4 an unknown discrepancy returns an empty history "
        + "rather than an error",
        await (async () => {
            const listed = await listReviewAudit(
                "99999999-9999-4999-8999-999999999999", { db });

            return listed.success === true &&
                listed.audit.length === 0;
        })());

    // ========================================================
    section("K. nothing about money moved");
    // ========================================================

    check("K1 recording operator history created no wallet and no "
        + "ledger row",
        await num(`SELECT COUNT(*)::int AS n FROM wallets`) === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`)
            === 0);

    check("K2 no escrow and no withdrawal exists",
        await num(`SELECT COUNT(*)::int AS n FROM escrows`) === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals`) === 0);

    check("K3 the payout provider still refuses every method",
        ["submit", "lookup", "status"].every((method) => {
            try {
                NullPayoutProvider[method]();
                return false;
            } catch (error) {
                return error.code ===
                    "PAYOUT_PROVIDER_NOT_IMPLEMENTED";
            }
        }));

    check("K4 and the gate is still closed after all of it",
        WITHDRAWAL_SEND_IMPLEMENTED === true &&
        resolveProvider() === NullPayoutProvider &&
        PAYOUT_MAX_ATTEMPTS === 12);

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

if (failed > 0) {
    console.log(
        "  CP195's claim is that a review and its record are\n" +
        "  ATOMIC and PERMANENT. A failure above means one of\n" +
        "  those two words is not true.\n");
}

process.exit(failed === 0 ? 0 : 1);
