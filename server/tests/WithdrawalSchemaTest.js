// ============================================================
// WITHDRAWALS SCHEMA - REAL POSTGRESQL
// ============================================================
//
// Migration 011 creates the withdrawals table: the durable
// record of a withdrawal request and the reservation that holds
// its funds. Migration 012 adds the lifecycle an EXTERNAL payout
// needs - SUBMITTING, SUBMITTED, PAID, FAILED, REVIEW_REQUIRED -
// and the columns that make its outcome auditable.
//
// ---- WHAT 012 STILL DOES NOT ADD ----
// No destination, no provider integration, no payout code. The
// B6 assertions below are what hold that line: 012 adds the
// STATES a payout could occupy, never a place to send one.
//
// ---- THE INVARIANT THAT MATTERS MOST ----
// released_at is permitted only for CANCELLED and FAILED. A
// SUBMITTING, SUBMITTED or REVIEW_REQUIRED row must never carry
// it, because funds staying locked while the external outcome is
// unknown is the whole safety property of those states - and
// returning them to a user whose transfer may already have
// landed pays twice.
//
// ---- WHY THE CONSTRAINTS ARE ATTACKED, NOT READ ----
// ScratchDatabaseTest already proves the table and its indexes
// exist by name. That is drift detection, and it would pass just
// as happily against a CHECK that permits everything.
//
// So every constraint here is tested by trying to violate it. A
// status of REQUESTED, an amount of zero, a CANCELLED row with no
// released_at, a duplicate idempotency key - each is INSERTed and
// asserted to be refused by PostgreSQL, by name where the name
// matters. Reading the SQL would prove only that someone typed
// the right words.
//
// ---- SCOPE ----
// Stage 1 creates schema and nothing else. No WithdrawalService,
// no route, no reservation logic, no change to WalletService.
// This suite asserts that too.
//
// ---- DATABASE SAFETY ----
// Disposable scratch database via the existing harness.
// assertNotProduction refuses production and anything resembling
// it. Dropped in `finally`, pass or fail.
//
// ---- SKIP IS NOT PASS ----
// With no PostgreSQL reachable this exits 2 having run NO
// assertions.
//
// Run: node server/tests/WithdrawalSchemaTest.js

import "dotenv/config";

import crypto from "crypto";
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
    scratchPool,
    originalDatabaseName,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";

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

const ONE_USDT = 1_000_000;

console.log("\nWITHDRAWALS SCHEMA\n");

// ============================================================
// PRE-FLIGHT
// ============================================================

const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO withdrawals schema assertion in this file ran.\n" +
        "  This is SKIPPED, not PASS. No claim about the table,\n" +
        "  its constraints or its indexes is supported by this\n" +
        "  run.\n");

    process.exit(2);

}

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED\n");

await createScratchDatabase(scratch);

let db = null;

try {

    await migrateScratchDatabase(scratch);

    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];

    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    /** Attempts a statement and returns the error, or null. */
    const rejects = async (sql, params) => {
        try {
            await db.query(sql, params);
            return null;
        } catch (error) {
            return error;
        }
    };

    let seq = 0;

    async function makeUser() {

        seq += 1;

        const tag = `wsch_${seq}_${Date.now()}`;

        return (await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`])).rows[0].id;

    }

    let keySeq = 0;

    const nextKey = () => {
        keySeq += 1;
        return `key_${keySeq}_${Date.now()}`;
    };

    /**
     * INSERT a withdrawal, overriding any column. Returns the
     * error when refused, or null when accepted.
     */
    const insertWithdrawal = (userId, overrides = {}) => {

        const row = {
            amount: 5 * ONE_USDT,
            currency: "USDT",
            status: "RESERVED",
            idempotency_key: nextKey(),
            released_at: null,

            // ---- PHASE 012 ----
            //
            // All NULL by default, so every assertion written
            // against the 011 contract keeps inserting exactly
            // the row it always did. A test that wants a Phase
            // 012 state names the stamp that state requires, and
            // nothing else changes.
            provider: null,
            provider_tx_id: null,
            submitted_at: null,
            paid_at: null,
            failed_at: null,
            review_required_at: null,
            ...overrides
        };

        return rejects(
            `INSERT INTO withdrawals (
                 user_id, amount, currency, status,
                 idempotency_key, released_at,
                 provider, provider_tx_id, submitted_at,
                 paid_at, failed_at, review_required_at)
             VALUES ($1, $2, $3, $4, $5, $6,
                     $7, $8, $9, $10, $11, $12)`,
            [
                userId, row.amount, row.currency, row.status,
                row.idempotency_key, row.released_at,
                row.provider, row.provider_tx_id, row.submitted_at,
                row.paid_at, row.failed_at, row.review_required_at
            ]);

    };

    const owner = await makeUser();

    // ========================================================
    section("A. the migration applied");
    // ========================================================

    check("A1 migration 011 is recorded in schema_migrations",
        await num(
            `SELECT COUNT(*)::int AS n FROM schema_migrations
             WHERE name = '011_withdrawals.sql'`) === 1);

    check("A2 the withdrawals table exists",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM information_schema.tables
             WHERE table_schema = 'public'
             AND table_name = 'withdrawals'`) === 1);

    check("A3 migration 010 is still applied - 011 is additive",
        await num(
            `SELECT COUNT(*)::int AS n FROM schema_migrations
             WHERE name = '010_deposit_intents.sql'`) === 1);

    // Asserted by NAME, like the two above, rather than by a
    // count of applied migrations: the repository has no 009, so
    // a count would encode that gap as a magic number and break
    // the day it is filled.
    check("A4 migration 012 is recorded - the payout lifecycle " +
        "is applied",
        await num(
            `SELECT COUNT(*)::int AS n FROM schema_migrations
             WHERE name = '012_withdrawal_payout.sql'`) === 1);

    // ========================================================
    section("B. columns, types and nullability");
    // ========================================================

    const columns = Object.fromEntries(
        (await db.query(
            `SELECT column_name, data_type, is_nullable,
                    column_default
             FROM information_schema.columns
             WHERE table_name = 'withdrawals'`)).rows
            .map((r) => [r.column_name, r]));

    for (const [name, type, nullable] of [
        ["id", "uuid", "NO"],
        ["user_id", "uuid", "NO"],
        ["amount", "bigint", "NO"],
        ["currency", "character varying", "NO"],
        ["status", "character varying", "NO"],
        ["idempotency_key", "text", "NO"],
        ["failure_reason", "text", "YES"],
        ["created_at", "timestamp with time zone", "NO"],
        ["updated_at", "timestamp with time zone", "NO"],
        ["reserved_at", "timestamp with time zone", "NO"],
        ["released_at", "timestamp with time zone", "YES"],

        // ---- PHASE 012 ----
        //
        // Every one nullable, and that is load-bearing rather
        // than lax: at SUBMITTING there is no provider_tx_id yet
        // - that is the entire point of the state - so a NOT NULL
        // here would make the safe pre-call commit impossible.
        //
        // attempt_count is the exception: NOT NULL DEFAULT 0, so
        // every pre-012 row backfills truthfully as "never
        // submitted".
        ["provider", "character varying", "YES"],
        ["provider_tx_id", "character varying", "YES"],
        ["submitted_at", "timestamp with time zone", "YES"],
        ["paid_at", "timestamp with time zone", "YES"],
        ["failed_at", "timestamp with time zone", "YES"],
        ["review_required_at", "timestamp with time zone", "YES"],
        ["last_attempt_at", "timestamp with time zone", "YES"],
        ["attempt_count", "integer", "NO"]
    ]) {

        check(`B1 ${name} is ${type}, nullable=${nullable}`,
            columns[name] &&
            columns[name].data_type === type &&
            columns[name].is_nullable === nullable,
            JSON.stringify(columns[name]));

    }

    // Phase 012 added eight columns to the eleven 011 created.
    // Asserted as an exact set, not a count: a count tells you
    // the number changed, the set tells you WHICH - and a
    // stray column in a money table is exactly the thing this
    // assertion exists to notice.
    // CP180.1 / migration 013 adds the twentieth: destination_id.
    // Still an exact set rather than a count, for the reason
    // above - a count says the number changed, the set says
    // WHICH, and a stray column in a money table is the thing
    // this assertion exists to notice.
    // ---- RE-BASELINED 13 Dec 2026: twenty-three, not twenty ----
    //
    // Migration 039 (withdrawal review) adds the twenty-first,
    // twenty-second and twenty-third: reviewed_by, review_note,
    // reviewed_at. The operator review (WithdrawalReviewService)
    // writes all three when it resolves a withdrawal - the state
    // machine already demanded an operatorId as evidence, and
    // 039 records it. Deliberate, and the three are pinned
    // individually by B6e-B6h below; B2 keeps the exact-set form
    // so a fourth stray column still fails here with its name.
    check("B2 the table has exactly these twenty-five columns (081 adds provider_reference/batch)",
        Object.keys(columns).sort().join(",") ===
            ["amount", "attempt_count", "created_at", "currency",
                "destination_id",
                "failed_at", "failure_reason", "id",
                "idempotency_key", "last_attempt_at", "paid_at",
                "provider", "provider_batch_id", "provider_reference",
                "provider_tx_id", "released_at",
                "reserved_at", "review_note", "review_required_at",
                "reviewed_at", "reviewed_by",
                "status", "submitted_at", "updated_at", "user_id"]
                .join(","),
        JSON.stringify(Object.keys(columns).sort()));

    check("B3 amount is BIGINT, never a float",
        columns.amount.data_type === "bigint");

    check("B4 currency defaults to USDT",
        /USDT/.test(String(columns.currency.column_default)),
        String(columns.currency.column_default));

    check("B5 status defaults to RESERVED",
        /RESERVED/.test(String(columns.status.column_default)),
        String(columns.status.column_default));

    // ---- STILL NO DESTINATION, AND THAT IS DELIBERATE ----
    //
    // 012 named the RAIL (provider) and the provider's own
    // identifier for a transfer (provider_tx_id). It did NOT add
    // anywhere to send money, and 011:17-27 is why: a
    // destination's format is provider-specific, no provider has
    // been chosen, and "an unvalidated string sitting in a money
    // table invites being trusted later by someone who assumes it
    // was checked when it was written."
    //
    // `provider` is off this list now because it exists. Every
    // other entry stays: a payout cannot be submitted until
    // destination binding is designed, which is correct - there
    // is nowhere to send it. This assertion is what stops that
    // decision being quietly reversed by a column.
    for (const forbidden of [
        "destination", "address",
        "wallet_address", "iban", "payout_address",
        "external_id", "provider_account",
        "memo", "tag", "network", "chain"
    ]) {

        check(`B6 no ${forbidden} column exists`,
            !columns[forbidden],
            "012 adds payout STATES, never a payout destination");

    }

    // ---- B6b-B6d: destination_id LEFT THAT LIST DELIBERATELY ----
    //
    // It was forbidden here, and the refusal was right for as
    // long as it stood: 012:63-68 argued that a destination_id
    // naming a table which did not exist would be worse than an
    // address, because it would imply an ownership model nobody
    // had designed.
    //
    // CP180.1 designs that model. Migration 013 creates
    // withdrawal_destinations - owned by one user, immutable once
    // written, archived rather than edited - and only then adds
    // the reference. So the negative becomes a positive, and the
    // three properties that made adding it defensible are what is
    // now asserted. Every OTHER entry stays forbidden: this table
    // still holds no address, no memo, no tag and no chain, and a
    // bare `destination` column is still refused above.
    //
    // Inverted rather than deleted. Dropping the assertion would
    // leave the schema's most consequential new column unchecked;
    // this way the decision is recorded where the refusal was.
    check("B6b destination_id EXISTS - 013 designed the ownership "
        + "model 012 refused to imply",
        Boolean(columns.destination_id),
        "migration 013 adds it; B2 above pins it in the column set");

    check("B6c it is a UUID and NULLABLE - every withdrawal "
        + "created before 013 has no destination and never could",
        columns.destination_id &&
        columns.destination_id.data_type === "uuid" &&
        columns.destination_id.is_nullable === "YES",
        JSON.stringify(columns.destination_id));

    // The reference is the whole point. A UUID column that
    // pointed at nothing would be the "unvalidated string in a
    // money table" 011:17-27 refused, wearing a different type.
    check("B6d it REFERENCES withdrawal_destinations(id)",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM information_schema.table_constraints tc
             JOIN information_schema.key_column_usage kcu
               ON kcu.constraint_name = tc.constraint_name
             JOIN information_schema.constraint_column_usage ccu
               ON ccu.constraint_name = tc.constraint_name
             WHERE tc.table_name = 'withdrawals'
             AND tc.constraint_type = 'FOREIGN KEY'
             AND kcu.column_name = 'destination_id'
             AND ccu.table_name = 'withdrawal_destinations'
             AND ccu.column_name = 'id'`) === 1,
        "a destination reference that points nowhere is a string");

    // ---- B6e-B6g: MIGRATION 039'S THREE REVIEW COLUMNS ----
    //
    // 13 Dec 2026. Migration 039 adds reviewed_by, review_note
    // and reviewed_at - the operator evidence for a withdrawal
    // resolution (WithdrawalReviewService writes all three).
    // Pinned individually, like destination_id above: a review
    // column with the wrong type would be the audit trail lying
    // about who decided what. All three are NULLABLE - every
    // withdrawal created before 039 has no reviewer and never
    // could - and reviewed_by REFERENCES users(id), so a review
    // cannot name an operator who does not exist.
    check("B6e reviewed_by is a UUID and NULLABLE - 039 records "
        + "the operator, it does not invent one",
        columns.reviewed_by &&
        columns.reviewed_by.data_type === "uuid" &&
        columns.reviewed_by.is_nullable === "YES",
        JSON.stringify(columns.reviewed_by));

    check("B6f review_note is TEXT and NULLABLE - the operator's "
        + "words, optional, never truncated to a code",
        columns.review_note &&
        columns.review_note.data_type === "text" &&
        columns.review_note.is_nullable === "YES",
        JSON.stringify(columns.review_note));

    check("B6g reviewed_at is TIMESTAMPTZ and NULLABLE - when "
        + "the decision was made, on the server clock",
        columns.reviewed_at &&
        columns.reviewed_at.data_type === "timestamp with time zone" &&
        columns.reviewed_at.is_nullable === "YES",
        JSON.stringify(columns.reviewed_at));

    check("B6h reviewed_by REFERENCES users(id)",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM information_schema.table_constraints tc
             JOIN information_schema.key_column_usage kcu
               ON kcu.constraint_name = tc.constraint_name
             JOIN information_schema.constraint_column_usage ccu
               ON ccu.constraint_name = tc.constraint_name
             WHERE tc.table_name = 'withdrawals'
             AND tc.constraint_type = 'FOREIGN KEY'
             AND kcu.column_name = 'reviewed_by'
             AND ccu.table_name = 'users'
             AND ccu.column_name = 'id'`) === 1,
        "a review that names nobody is not evidence");

    check("B7 attempt_count defaults to 0 - every pre-012 row " +
        "backfills as never-submitted",
        /^0$/.test(String(columns.attempt_count.column_default)),
        String(columns.attempt_count.column_default));

    // ========================================================
    section("C. amount and currency are enforced");
    // ========================================================

    check("C1 a zero amount is refused",
        (await insertWithdrawal(owner, { amount: 0 })) !== null);

    check("C2 a negative amount is refused",
        (await insertWithdrawal(owner, { amount: -1 })) !== null);

    const zeroError = await insertWithdrawal(owner, { amount: 0 });

    check("C3 refused by the named amount constraint",
        zeroError &&
        zeroError.constraint === "withdrawals_amount_check",
        zeroError && String(zeroError.constraint));

    check("C4 a foreign currency is refused",
        (await insertWithdrawal(owner, { currency: "EUR" }))
            ?.constraint === "withdrawals_currency_check");

    check("C5 USDT is accepted",
        (await insertWithdrawal(owner, { currency: "USDT" }))
        === null);

    // ========================================================
    section("D. the status CHECK is closed");
    // ========================================================

    check("D1 RESERVED is accepted",
        (await insertWithdrawal(owner, { status: "RESERVED" }))
        === null);

    check("D2 CANCELLED is accepted when stamped",
        (await insertWithdrawal(owner, {
            status: "CANCELLED", released_at: new Date() }))
        === null);

    // REQUESTED exists only inside the reserve transaction and is
    // never persisted, so the CHECK must refuse it.
    check("D3 REQUESTED is REFUSED - it is never a stored state",
        (await insertWithdrawal(owner, { status: "REQUESTED" }))
            ?.constraint === "withdrawals_status_check");

    // ---- THE PHASE 012 LIFECYCLE ----
    //
    // Each stamped as its own constraints require, so this
    // section tests the STATUS check and nothing else.
    for (const [state, extra] of [
        ["SUBMITTING", {}],
        ["SUBMITTED", { submitted_at: new Date() }],
        // CP219. Migration 020 requires a PAID row to carry the
        // rail's evidence. Supplied here because this loop tests
        // the STATUS check, not the evidence one - D3c below
        // drives that constraint directly.
        ["PAID", { paid_at: new Date(), provider: "TESTRAIL",
            provider_tx_id: nextKey() }],
        ["FAILED", { failed_at: new Date() }],
        ["REVIEW_REQUIRED", { review_required_at: new Date() }]
    ]) {

        check(`D3b ${state} is accepted when stamped`,
            (await insertWithdrawal(owner,
                { status: state, ...extra })) === null,
            `${state} is a Phase 012 lifecycle state`);

    }

    // ---- CP219: PAID MUST CARRY THE RAIL'S EVIDENCE ----
    //
    // migration 012 wrote withdrawals_tx_needs_provider - a
    // transaction id implies a provider - which is the converse
    // claim and left a PAID row with both columns NULL perfectly
    // legal. 020 states the requirement itself.
    check("D3c PAID with NO provider evidence is REFUSED",
        (await insertWithdrawal(owner, {
            status: "PAID", paid_at: new Date() }))?.constraint ===
            "withdrawals_paid_needs_evidence",
        "the state machine has always required it; now the schema "
        + "does too");

    check("D3d a provider name alone is not evidence",
        (await insertWithdrawal(owner, {
            status: "PAID", paid_at: new Date(),
            provider: "TESTRAIL" }))?.constraint ===
            "withdrawals_paid_needs_evidence");

    // Both constraints are candidates here - 012's converse rule
    // (a transaction id implies a provider) and 020's requirement
    // - and which one PostgreSQL reports first is not a property
    // worth pinning. That it is refused, by one of the two, is.
    check("D3e and a transaction id alone is refused too",
        ["withdrawals_tx_needs_provider",
            "withdrawals_paid_needs_evidence"]
            .includes((await insertWithdrawal(owner, {
                status: "PAID", paid_at: new Date(),
                provider_tx_id: nextKey() }))?.constraint),
        "a payout id with no rail behind it is not evidence");

    check("D3f-CONTROL an evidenced PAID row IS accepted",
        (await insertWithdrawal(owner, {
            status: "PAID", paid_at: new Date(),
            provider: "TESTRAIL",
            provider_tx_id: nextKey() })) === null,
        "020 states a requirement, not a prohibition");

    // Every send-related state describes a provider call that
    // cannot happen in this phase.
    for (const state of
        // FAILED left this list in Phase 012: it is now a real
        // terminal state. The rest are still refused - they are
        // plausible-sounding names the lifecycle does not use,
        // and a closed CHECK is what stops one being introduced
        // by a typo in a future writer.
        ["SENDING", "SENT", "SETTLED", "UNKNOWN", "PROCESSING"]) {

        check(`D4 ${state} is REFUSED - not a lifecycle state`,
            (await insertWithdrawal(owner, { status: state }))
                ?.constraint === "withdrawals_status_check");

    }

    check("D5 an arbitrary status is refused",
        (await insertWithdrawal(owner, { status: "PENDING" }))
            ?.constraint === "withdrawals_status_check");

    // ========================================================
    section("E. the stamp pair holds both ways");
    // ========================================================

    check("E1 CANCELLED without released_at is refused",
        (await insertWithdrawal(owner, {
            status: "CANCELLED", released_at: null }))
            ?.constraint === "withdrawals_cancelled_is_stamped");

    // ---- RELEASED ONLY WHERE THE OUTCOME SAYS SO ----
    //
    // 011 asked "is it CANCELLED"; 012 asks "did the outcome
    // return the funds", which is CANCELLED or FAILED and nothing
    // else. The direction that matters is the negative one:
    // SUBMITTING, SUBMITTED and REVIEW_REQUIRED must NEVER carry
    // released_at, because funds staying locked while the
    // external outcome is unknown is the entire safety property
    // of those states. Returning them to a user whose payout may
    // already have landed pays twice.
    for (const [state, extra] of [
        ["SUBMITTING", {}],
        ["SUBMITTED", { submitted_at: new Date() }],
        ["REVIEW_REQUIRED", { review_required_at: new Date() }],

        // CP219, same reason as D3b: this loop is about
        // released_at, so the PAID row carries its evidence.
        ["PAID", { paid_at: new Date(), provider: "TESTRAIL",
            provider_tx_id: nextKey() }]
    ]) {

        check(`E1b ${state} with released_at is REFUSED - funds ` +
            "must stay locked until the outcome is known",
            (await insertWithdrawal(owner, {
                status: state, released_at: new Date(), ...extra }))
                ?.constraint ===
                    "withdrawals_release_matches_outcome",
            `${state} must not look both locked and returned`);

    }

    check("E1c FAILED *with* released_at is ACCEPTED - a refused " +
        "payout returns the funds",
        (await insertWithdrawal(owner, {
            status: "FAILED",
            failed_at: new Date(),
            released_at: new Date() })) === null);

    check("E2 RESERVED *with* released_at is refused - funds " +
        "cannot look locked and returned at once",
        (await insertWithdrawal(owner, {
            status: "RESERVED", released_at: new Date() }))
            ?.constraint === "withdrawals_release_matches_outcome");

    check("E3 an UPDATE into the contradictory state is refused " +
        "too",
        (await (async () => {
            const row = await one(
                `INSERT INTO withdrawals (
                     user_id, amount, idempotency_key)
                 VALUES ($1, $2, $3) RETURNING id`,
                [owner, ONE_USDT, nextKey()]);
            return rejects(
                `UPDATE withdrawals SET released_at = NOW()
                 WHERE id = $1`, [row.id]);
        })())?.constraint === "withdrawals_release_matches_outcome");

    // ========================================================
    section("E2. the Phase 012 outcome invariants");
    // ========================================================
    //
    // Each asserted by BEHAVIOUR - the row PostgreSQL refuses -
    // not by reading constraint names out of the catalogue. A
    // name proves a constraint was written; only a rejected
    // INSERT proves it bites.

    check("E4 PAID without paid_at is refused",
        (await insertWithdrawal(owner, { status: "PAID" }))
            ?.constraint === "withdrawals_paid_is_stamped");

    check("E5 paid_at on a non-PAID row is refused - money " +
        "cannot look sent and in-flight at once",
        (await insertWithdrawal(owner, {
            status: "SUBMITTING", paid_at: new Date() }))
            ?.constraint === "withdrawals_unpaid_is_unstamped");

    check("E6 FAILED without failed_at is refused",
        (await insertWithdrawal(owner, { status: "FAILED" }))
            ?.constraint === "withdrawals_failed_is_stamped");

    check("E7 failed_at on a non-FAILED row is refused",
        (await insertWithdrawal(owner, {
            status: "SUBMITTING", failed_at: new Date() }))
            ?.constraint === "withdrawals_unfailed_is_unstamped");

    check("E8 REVIEW_REQUIRED without review_required_at is " +
        "refused",
        (await insertWithdrawal(owner,
            { status: "REVIEW_REQUIRED" }))
            ?.constraint === "withdrawals_review_is_stamped");

    check("E9 paid_at and failed_at together are refused - a " +
        "payout has ONE outcome",
        (await insertWithdrawal(owner, {
            status: "PAID",
            paid_at: new Date(),
            failed_at: new Date() })) !== null);

    check("E10 CANCELLED with provider_tx_id is refused - " +
        "cancellation means it never reached a provider",
        (await insertWithdrawal(owner, {
            status: "CANCELLED",
            released_at: new Date(),
            provider: "TRON",
            provider_tx_id: `tx_${crypto.randomUUID()}` }))
            ?.constraint === "withdrawals_cancelled_never_sent");

    check("E11 CANCELLED with submitted_at is refused",
        (await insertWithdrawal(owner, {
            status: "CANCELLED",
            released_at: new Date(),
            submitted_at: new Date() }))
            ?.constraint === "withdrawals_cancelled_never_sent");

    check("E12 provider_tx_id without provider is refused - the " +
        "PAIR is the identity, and a NULL provider would make " +
        "the unique index treat duplicates as distinct",
        (await insertWithdrawal(owner, {
            status: "SUBMITTED",
            submitted_at: new Date(),
            provider: null,
            provider_tx_id: "tx_orphan" }))
            ?.constraint === "withdrawals_tx_needs_provider");

    check("E13 provider WITHOUT provider_tx_id is allowed - that " +
        "is exactly what SUBMITTING looks like",
        (await insertWithdrawal(owner, {
            status: "SUBMITTING", provider: "TRON" })) === null);

    check("E14 a negative attempt_count is refused",
        (await rejects(
            `INSERT INTO withdrawals
                 (user_id, amount, idempotency_key, attempt_count)
             VALUES ($1, $2, $3, -1)`,
            [owner, ONE_USDT, nextKey()]))
            ?.constraint === "withdrawals_attempt_count_check");

    // ========================================================
    section("E3. one provider transaction, one withdrawal");
    // ========================================================

    const sharedTx = `tx_${crypto.randomUUID()}`;

    check("E15 the first provider transaction id is accepted",
        (await insertWithdrawal(owner, {
            status: "SUBMITTED",
            submitted_at: new Date(),
            provider: "TRON",
            provider_tx_id: sharedTx })) === null);

    const dupTx = await insertWithdrawal(owner, {
        status: "SUBMITTED",
        submitted_at: new Date(),
        provider: "TRON",
        provider_tx_id: sharedTx });

    check("E16 the SAME (provider, tx id) is REFUSED - this is " +
        "the backstop against paying one transfer twice",
        dupTx !== null && dupTx.code === "23505",
        dupTx && String(dupTx.constraint));

    check("E17 the same tx id on a DIFFERENT rail is allowed - " +
        "two providers may mint the same identifier",
        (await insertWithdrawal(owner, {
            status: "SUBMITTED",
            submitted_at: new Date(),
            provider: "COINBASE",
            provider_tx_id: sharedTx })) === null);

    check("E18 many rows may carry NULL provider_tx_id - the " +
        "index is partial, so RESERVED rows do not collide",
        (await insertWithdrawal(owner, { status: "RESERVED" }))
            === null &&
        (await insertWithdrawal(owner, { status: "RESERVED" }))
            === null);

    // ========================================================
    section("E4. CP182a - a cancelled withdrawal may keep its " +
        "destination");
    // ========================================================
    //
    // Migration 013 section 4 said it may not:
    //
    //     CHECK (status <> 'CANCELLED' OR destination_id IS NULL)
    //
    // and that was a trap rather than a safeguard. Cancellation
    // sets status and released_at and clears nothing, so the
    // first withdrawal to carry a destination would have made the
    // owner's refund path raise 23514 and surface as a 500 with
    // the funds still LOCKED.
    //
    // 014 drops it. These assertions are the drop, proved against
    // the live database rather than read out of the migration -
    // I7d-I7j above scan the file, and a file that says the right
    // thing is not the same as a table that does.
    //
    // ---- destination_id MEANS "AIMED", NOT "SENT" ----
    // The invariant worth keeping is that a CANCELLED row never
    // reached a rail, and that is 012 section 10, re-proved below
    // so this section cannot be read as having weakened it.

    const destOwner = await makeUser();

    const destinationOf = async (label) => {

        const made = await db.query(
            `INSERT INTO withdrawal_destinations
                 (user_id, network, address)
             VALUES ($1, $2, $3)
             RETURNING id`,
            // Placeholder chain and address, matching the
            // repository's standing refusal to name a real one:
            // no network has been selected, and inventing one
            // here would be a guess a later reader mistakes for
            // a decision. 013 deliberately puts no CHECK on
            // `network` for exactly this reason.
            [destOwner, "CHAIN_A", `addr_${label}_${crypto.randomUUID()}`]);

        return made.rows[0].id;

    };

    /** insertWithdrawal, plus the column 013 added. */
    const insertAimed = (userId, destinationId, overrides = {}) => {

        const row = {
            amount: 5 * ONE_USDT,
            status: "RESERVED",
            released_at: null,
            provider: null,
            provider_tx_id: null,
            submitted_at: null,
            ...overrides
        };

        return rejects(
            `INSERT INTO withdrawals (
                 user_id, amount, currency, status,
                 idempotency_key, released_at, destination_id,
                 provider, provider_tx_id, submitted_at)
             VALUES ($1, $2, 'USDT', $3, $4, $5, $6, $7, $8, $9)`,
            [
                userId, row.amount, row.status, nextKey(),
                row.released_at, destinationId,
                row.provider, row.provider_tx_id, row.submitted_at
            ]);

    };

    // ---- THE FOUR THAT MUST BE ALLOWED ----

    check("E19 RESERVED with NO destination is allowed - every " +
        "row created before 013 looks like this",
        (await insertAimed(destOwner, null)) === null);

    check("E20 RESERVED WITH a destination is allowed",
        (await insertAimed(
            destOwner, await destinationOf("reserved"))) === null);

    check("E21 CANCELLED with NO destination is allowed - the " +
        "historical shape is not newly refused",
        (await insertAimed(destOwner, null, {
            status: "CANCELLED",
            released_at: new Date() })) === null);

    check("E22 CANCELLED WITH a destination is allowed - THE " +
        "DROP. Before 014 this raised 23514 and turned the "
        + "owner's refund into a 500",
        (await insertAimed(
            destOwner, await destinationOf("cancelled"), {
                status: "CANCELLED",
                released_at: new Date() })) === null,
        "a cancelled withdrawal records where a payout WOULD "
        + "have gone; it does not claim one was sent");

    // ---- THE TWO THAT MUST STAY PROHIBITED ----
    //
    // E10 and E11 above already assert these without a
    // destination. Re-asserted WITH one, because the only way to
    // be sure 014 dropped the right constraint is to show the
    // other one still fires on the same row shape.

    check("E23 CANCELLED + provider_tx_id is STILL refused, even " +
        "with a destination - 012 section 10 survived 014",
        (await insertAimed(
            destOwner, await destinationOf("sent_tx"), {
                status: "CANCELLED",
                released_at: new Date(),
                provider: "CHAIN_A",
                provider_tx_id: `tx_${crypto.randomUUID()}` }))
            ?.constraint === "withdrawals_cancelled_never_sent");

    check("E24 CANCELLED + submitted_at is STILL refused, even " +
        "with a destination",
        (await insertAimed(
            destOwner, await destinationOf("sent_at"), {
                status: "CANCELLED",
                released_at: new Date(),
                submitted_at: new Date() }))
            ?.constraint === "withdrawals_cancelled_never_sent");

    // ---- THE CONSTRAINT IS GONE FROM THE CATALOG ----
    //
    // E22 proves the behaviour; this proves the cause. A CHECK
    // that had merely been made unreachable - by a NOT VALID, or
    // by being dropped and re-added under another name - would
    // pass E22 and fail here.

    const cancelledChecks = await db.query(
        `SELECT conname
         FROM pg_constraint
         WHERE conrelid = 'withdrawals'::regclass
         AND contype = 'c'
         ORDER BY conname`);

    const checkNames = cancelledChecks.rows.map((r) => r.conname);

    check("E25 withdrawals_cancelled_has_no_destination is ABSENT "
        + "from pg_constraint",
        !checkNames.includes(
            "withdrawals_cancelled_has_no_destination"),
        JSON.stringify(checkNames));

    check("E26 withdrawals_cancelled_never_sent is PRESENT - the "
        + "census is not vacuous, and 014 dropped exactly one",
        checkNames.includes("withdrawals_cancelled_never_sent") &&
        checkNames.length > 5,
        JSON.stringify(checkNames));

    check("E27 destination_id is STILL nullable - 014 applied no "
        + "NOT NULL and fabricated no history",
        (await one(
            `SELECT is_nullable FROM information_schema.columns
             WHERE table_name = 'withdrawals'
             AND column_name = 'destination_id'`)).is_nullable
            === "YES");

    // ========================================================
    section("F. idempotency uniqueness");
    // ========================================================

    const sharedKey = nextKey();

    check("F1 the first use of a key is accepted",
        (await insertWithdrawal(owner,
            { idempotency_key: sharedKey })) === null);

    const duplicate = await insertWithdrawal(owner,
        { idempotency_key: sharedKey });

    check("F2 the same key for the same user is REFUSED",
        duplicate !== null && duplicate.code === "23505",
        duplicate && duplicate.code);

    check("F3 by the named unique index",
        duplicate &&
        duplicate.constraint === "idx_withdrawals_idempotency",
        duplicate && String(duplicate.constraint));

    const otherUser = await makeUser();

    check("F4 the SAME key for a DIFFERENT user is allowed - the " +
        "index is scoped per user",
        (await insertWithdrawal(otherUser,
            { idempotency_key: sharedKey })) === null);

    check("F5 idempotency_key is NOT NULL",
        (await rejects(
            `INSERT INTO withdrawals (user_id, amount)
             VALUES ($1, $2)`, [owner, ONE_USDT])) !== null);

    check("F6 the unique index is PLAIN, not partial - the key " +
        "is required so there are no NULLs to exempt",
        await num(
            `SELECT COUNT(*)::int AS n FROM pg_indexes
             WHERE indexname = 'idx_withdrawals_idempotency'
             AND indexdef LIKE '%UNIQUE%'
             AND indexdef NOT LIKE '%WHERE%'`) === 1,
        (await one(
            `SELECT indexdef FROM pg_indexes
             WHERE indexname = 'idx_withdrawals_idempotency'`))
            ?.indexdef);

    // ========================================================
    section("G. ownership and indexes");
    // ========================================================

    check("G1 an unknown user_id is refused by the foreign key",
        (await insertWithdrawal(crypto.randomUUID()))
            ?.constraint === "withdrawals_user_fk");

    check("G2 deleting a user with a withdrawal is REFUSED - the " +
        "record is evidence and must not vanish",
        (await rejects(`DELETE FROM users WHERE id = $1`,
            [owner])) !== null);

    check("G3 idx_withdrawals_user exists on (user_id, created_at)",
        await num(
            `SELECT COUNT(*)::int AS n FROM pg_indexes
             WHERE indexname = 'idx_withdrawals_user'
             AND indexdef LIKE '%(user_id, created_at)%'`) === 1);

    check("G4 idx_withdrawals_reserved is PARTIAL on RESERVED",
        await num(
            `SELECT COUNT(*)::int AS n FROM pg_indexes
             WHERE indexname = 'idx_withdrawals_reserved'
             AND indexdef LIKE '%WHERE%'
             AND indexdef LIKE '%RESERVED%'`) === 1,
        (await one(
            `SELECT indexdef FROM pg_indexes
             WHERE indexname = 'idx_withdrawals_reserved'`))
            ?.indexdef);

    check("G5 idx_withdrawals_provider_tx is UNIQUE and PARTIAL " +
        "on provider_tx_id IS NOT NULL",
        await num(
            `SELECT COUNT(*)::int AS n FROM pg_indexes
             WHERE indexname = 'idx_withdrawals_provider_tx'
             AND indexdef LIKE '%UNIQUE%'
             AND indexdef LIKE '%provider_tx_id IS NOT NULL%'`)
            === 1,
        (await one(
            `SELECT indexdef FROM pg_indexes
             WHERE indexname = 'idx_withdrawals_provider_tx'`))
            ?.indexdef);

    check("G6 idx_withdrawals_payout_queue is PARTIAL and covers " +
        "RESERVED, SUBMITTING and SUBMITTED",
        await num(
            `SELECT COUNT(*)::int AS n FROM pg_indexes
             WHERE indexname = 'idx_withdrawals_payout_queue'
             AND indexdef LIKE '%WHERE%'
             AND indexdef LIKE '%RESERVED%'
             AND indexdef LIKE '%SUBMITTING%'
             AND indexdef LIKE '%SUBMITTED%'`) === 1,
        (await one(
            `SELECT indexdef FROM pg_indexes
             WHERE indexname = 'idx_withdrawals_payout_queue'`))
            ?.indexdef);

    check("G7 the payout queue does NOT index REVIEW_REQUIRED - " +
        "it is resolved by a human, never swept",
        await num(
            `SELECT COUNT(*)::int AS n FROM pg_indexes
             WHERE indexname = 'idx_withdrawals_payout_queue'
             AND indexdef LIKE '%REVIEW_REQUIRED%'`) === 0);

    // Asserted as an exact SET rather than a count: the point is
    // to notice WHICH index appeared, not that the number moved.
    check("G8 exactly these withdrawals indexes exist",
        (await db.query(
            `SELECT indexname FROM pg_indexes
             WHERE tablename = 'withdrawals' ORDER BY indexname`))
            .rows.map((r) => r.indexname).join(",") ===
            ["idx_withdrawals_idempotency",
                "idx_withdrawals_payout_queue",
                "idx_withdrawals_provider_reference",
                "idx_withdrawals_provider_tx",
                "idx_withdrawals_reserved",
                "idx_withdrawals_user",
                "withdrawals_pkey"].join(","),
        JSON.stringify((await db.query(
            `SELECT indexname FROM pg_indexes
             WHERE tablename = 'withdrawals' ORDER BY indexname`))
            .rows.map((r) => r.indexname)));

    // ========================================================
    section("H. the wallet schema is untouched");
    // ========================================================

    check("H1 wallets still has exactly its known columns",
        (await db.query(
            `SELECT column_name FROM information_schema.columns
             WHERE table_name = 'wallets' ORDER BY column_name`))
            .rows.map((r) => r.column_name).join(",") ===
            // Step410: 081 bonus columns (non-withdrawable).
            ["available_balance", "bonus_balance",
                "bonus_locked_balance", "created_at", "currency",
                "id", "locked_balance", "updated_at", "user_id"]
                .join(","),
        JSON.stringify((await db.query(
            `SELECT column_name FROM information_schema.columns
             WHERE table_name = 'wallets'
             ORDER BY column_name`)).rows.map((r) => r.column_name)));

    check("H2 the wallet balance CHECKs still exist",
        await num(
            `SELECT COUNT(*)::int AS n FROM pg_constraint
             WHERE conname IN
                 ('available_balance_check', 'locked_balance_check',
                  'wallet_currency_check')`) === 3);

    check("H3 wallet_transactions was not altered",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM information_schema.columns
             WHERE table_name = 'wallet_transactions'
             AND column_name LIKE '%withdraw%'`) === 0);

    check("H4 payment_events was not altered",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM information_schema.columns
             WHERE table_name = 'payment_events'
             AND column_name LIKE '%withdraw%'`) === 0);

    check("H5 no withdrawal row created a ledger entry",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM wallet_transactions`) === 0,
        "a reservation moves nothing and must write no ledger row");

    check("H6 no wallet was touched by any of this",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallets`) === 0);

    // ========================================================
    section("I. Stage 1 is schema only");
    // ========================================================
    //
    // Static, and scanned by SYNTACTIC EXTRACTION rather than a
    // whole-file word search, so this suite cannot match its own
    // regex literals - the F15 defect.

    const paymentModules = fs
        .readdirSync(path.join(REPO_ROOT, "server/payments"))
        .sort();

    // ---- I1 RE-POINTED, NOT DELETED ----
    //
    // This read "no WithdrawalService exists yet". That was true
    // when migration 011 landed alone, and false the moment Phase
    // 011 Stage 3 created the module - at which point it
    // CONTRADICTED I2 directly, since I2 lists
    // WithdrawalService.js among the six reviewed modules. Two
    // assertions in one section cannot both be right about
    // whether a file exists, and it was I1 that was wrong.
    //
    // The Stage 1 claim underneath survives intact: THE MIGRATION
    // IS SCHEMA ONLY. Migration 011 created no service, names
    // none, and reaches into no module. That the service now
    // exists is Stage 3's doing and I2's business, not this
    // assertion's.
    //
    // Scanned against EXECUTABLE SQL, not the raw file: line 40
    // cites "MatchmakingService.js:44-45" inside a comment, and a
    // naive /\.js\b/ would match that citation and call it a
    // module reference. The same mistake M6 made matching
    // "INSERT INTO" in a comment, and L7 made matching "DEPOSIT"
    // as a transaction type.
    const migrationRaw =
        read("database/migrations/011_withdrawals.sql");

    const migrationSql = migrationRaw
        .replace(/\/\*[\s\S]*?\*\//g, "\n")
        .split("\n")
        .map((line) => line.replace(/--.*$/, ""))
        .join("\n");

    check("I1 the Stage 1 migration is schema only - it created " +
        "no service and reaches into no module",
        // non-vacuous: the file really was read and really is the
        // withdrawals migration, so the negatives below are
        // scanning something
        /CREATE TABLE IF NOT EXISTS withdrawals/i
            .test(migrationSql) &&
        migrationRaw.length > migrationSql.length &&
        !/\bimport\b|\brequire\s*\(|module\.exports|\.js\b/
            .test(migrationSql) &&
        !/WithdrawalService|reserveWithdrawal/i.test(migrationSql),
        JSON.stringify(paymentModules));

    check("I1b the comment stripper is what makes I1 honest - " +
        "the raw file DOES cite a .js module in prose",
        /\.js\b/.test(migrationRaw),
        "if the citation ever leaves, I1's stripper is untested");

    // CP180.1 added three: the transition table, the rail
    // boundary that refuses every method, and the service owning
    // withdrawal_destinations. Named individually so a tenth
    // still fails; .sort() on both sides so the expectation
    // cannot disagree with readdirSync's code-unit ordering.
    const SCHEMA_PAYMENT_MODULES = [
        // CP248 - two PURE contracts. Neither touches the
        // withdrawal schema, a wallet or a ledger row.
        "CommercialProviderEvidenceContract.js",
    // ---- NARROWED IN CP253, NEVER DELETED ----
    //
    // CP253 added DepositActivationReadiness.js: a pure,
    // import-free audit result recording what must be true before
    // the deposit rail can be enabled. It has no provider, no
    // credential, no network activation and no ability to move
    // money; CP253's suite asserts it imports nothing, reads no
    // process.env, names no chain in executable source, and adds
    // no credit path. The reviewed inventory therefore grows by
    // one rather than the tripwire being relaxed.
        "DepositActivationReadiness.js",
        "DestinationOwnershipContract.js",

        // CP251 - a PURE contract describing the execution
        // ordering. It imports nothing, wires nothing, and is
        // consulted only by tests.
        "ExecutionIntegrationContract.js",

        "DepositIntentService.js",
        // CP220. The canonical network vocabulary and the
        // address-validation contract. It holds no balance,
        // writes no row, makes no network call and imports
        // no chain library - a specification, like the two
        // provider contracts beside it.
        "NetworkRegistry.js",
        "PaymentCreditProcessor.js",
        "PaymentEventIngestion.js",
        "PaymentEventRecovery.js",
        // ---- CP180.3 ----
        // PayoutRecoveryWorker.js asks a rail what happened to one
        // operation and transitions on the answer. It never calls
        // submit(), holds no lock across the call, and is inert
        // while resolveProvider() returns the refusal - it claims no
        // row at all when no rail exists, rather than spending an
        // attempt on a fact about configuration.
        "PayoutRecoveryWorker.js",
        // Step 406 - the gated payout executor (single submit
        // caller, OFF by default) and the read-only money
        // reconciliation report.
        "PayoutExecutionService.js",
        "MoneyRailsReconciliation.js",

        // CP185. It adds no column, no table and no constraint -
        // it is a specification of what crosses the rail
        // boundary, and this suite's subject is the schema.
        "PayoutProviderContract.js",

        // CP186. It adds no column, table or constraint. CP186
        // deliberately introduced NO migration - operational
        // event persistence is a separate reviewed checkpoint.
        "PayoutObservability.js",
        // CP217. Neither adds a column, a table or a constraint,
        // which is this suite's subject. DepositProviderContract
        // is a specification of what crosses the RECEIVING
        // boundary - the mirror of PayoutProviderContract above -
        // and DepositStateMachine is a transition table over
        // states migration 008 and 010 already declare.
        "DepositProviderContract.js",
        "DepositStateMachine.js",

        // ---- 13 Dec 2026: DepositRailService.js ----
        //
        // The deposit rail service: intent -> NOWPayments payment
        // -> record the address, amount and payment id on the
        // intent (migration 036's columns), so the player can be
        // shown where to pay and the webhook can match. It moves
        // no money: credit happens only when a verified provider
        // event arrives and PaymentCreditProcessor matches it by
        // reference. Wired by paymentIntents.routes.js; the Step 4
        // NETWORK_UNSUPPORTED fix added its test seam.
        "DepositRailService.js",

        // CP227. It touches no schema: no table, no column, no
        // constraint and no migration. It reads frozen
        // configuration and returns a posture, so nothing this
        // suite asserts about the withdrawal schema can see it.
        "MoneyRailReadiness.js",

        // CP229. It touches no schema: no table, no column, no
        // constraint, no migration. It reads frozen
        // configuration and returns a state.
        "NetworkActivationContract.js",

        // CP230. It touches no schema: no table, no column, no
        // constraint, no migration.
        "ValidatorAttestation.js",

        // ---- 13 Dec 2026: the payout validators ----
        //
        // TronAddressValidator.js is the TRON (TRC-20) address
        // validator: Base58Check, no dependency, attested
        // 2026-12-06 by TronAddressValidatorTest vectors.
        // registerPayoutValidators.js registers it at boot
        // (server.js) through registerProductionValidator, which
        // demands attestation evidence. Neither touches the
        // withdrawal schema: no table, no column, no constraint,
        // no migration. They decide whether an address is well
        // formed, never whether money moves.
        "TronAddressValidator.js",
        "registerPayoutValidators.js",

        // CP231. It touches no schema: no table, no column, no
        // constraint, no migration. It NAMES withdrawals.id as
        // the only acceptable payout idempotency key, which is a
        // requirement placed on a provider, not a change to the
        // column.
    // CP254 added RefusalDisposition.js: a pure, import-free
    // table separating a PERMANENT event rejection from a
    // TEMPORARY execution refusal, after CP253 found that a
    // time-varying compliance refusal was being written as
    // terminal. It has no provider, no credential, no database
    // access and no ability to move money; CP254's suite asserts
    // it imports nothing, performs no credit operation, and is
    // imported by exactly one production module.
        "RefusalDisposition.js",
        // ---- NARROWED IN CP256, NEVER DELETED ----
        //
        // CP256 added DepositEventOperationalState.js. It touches
        // neither the withdrawal schema, a wallet, nor a ledger
        // row: it is a pure classifier over payment event rows
        // on the DEPOSIT side, with no database handle of its
        // own and no ability to write anything.
        "DepositEventOperationalState.js",
        "ProviderCompatibilityContract.js",

        // CP232. It touches no schema: no table, no column, no
        // constraint, no migration. Approval evidence is an
        // in-memory contract precisely so this checkpoint adds
        // no table to a schema that does not need one.
        "ProductionApprovalContract.js",

    // CP240. The decision object: a pure contract and a
    // transactional service that writes only its own two
    // tables. It creates no withdrawal, moves no money and
    // cannot activate a rail.
    "ProductionApprovalDecisionContract.js",
    "ProductionApprovalDecisionService.js",
    // CP241. The activation handoff. The contract is pure -
    // no pool, no SQL, no clock, no environment. The
    // service writes only CP241's own two tables, on one
    // connection inside one transaction, and issues no
    // UPDATE or DELETE against anything.
    //
    // `performActivation` refuses unconditionally: there is
    // no activation implementation in this deployment and
    // no activation authority to reach one with. Neither
    // module imports the one function in the platform that
    // mutates production posture.
    "ProductionActivationContract.js",
    "ProductionActivationService.js",
    // CP242. The execution boundary. The contract is pure -
    // no pool, no SQL, no clock, no environment. The
    // service writes only CP242's own two tables, on one
    // connection inside one transaction, and issues no
    // UPDATE or DELETE against anything.
    //
    // `performActivation` has no success branch:
    // `activated` and `performed` are literal false on
    // every return, and the best outcome available is
    // NOT_IMPLEMENTED. Neither module imports any of the
    // three functions in the platform that mutate
    // production posture.
    "ProductionActivationExecutionContract.js",
    "ProductionActivationExecutionService.js",

        "WithdrawalDestinationService.js",
        "WithdrawalService.js",

        // ---- 13 Dec 2026: WithdrawalReviewService.js ----
        //
        // The operator half of the payout lifecycle: take, paid,
        // failed (migration 039's reviewed_by / review_note /
        // reviewed_at are the columns it writes). It moves no
        // money itself - every balance change happens inside
        // transitionWithdrawal under the row lock - and the
        // amount and owner come from the locked row, never from
        // the operator. Wired only by adminWithdrawals.routes.js,
        // behind authenticate + PLATFORM_ADMIN.
        "WithdrawalReviewService.js",
        "WithdrawalStateMachine.js",
        "payoutProvider.js",
        "signature.js"
    ].sort();

    check(`I2 the payment layer still holds exactly `
        + `${SCHEMA_PAYMENT_MODULES.length} modules`,
        JSON.stringify(paymentModules) ===
            JSON.stringify(SCHEMA_PAYMENT_MODULES),
        JSON.stringify(paymentModules));

    const routeFiles = fs
        .readdirSync(path.join(REPO_ROOT, "server/routes"))
        .filter((name) => name.endsWith(".js"))
        .sort();

    const declaredRoutes = routeFiles.flatMap((file) =>
        [...read(`server/routes/${file}`).matchAll(
            /router\.(?:get|post|put|patch|delete)\(\s*"([^"]+)"/g)
        ].map((match) => match[1]));

    // ---- RE-POINTED AT THE STAGE 4 BOUNDARY ----
    //
    // At Stage 1 this read "no withdrawal route was declared",
    // because the schema landed before anything could reach it.
    // Stage 4 added exactly one reviewed endpoint. The invariant
    // survives as an EXACT list rather than an absence: one
    // withdrawal route, at the reviewed path, and no second one.
    //
    // ---- RE-BASELINED 13 Dec 2026: four, not two ----
    //
    // Two read-only list endpoints landed after Stage 6B, and
    // both are deliberate. The bare paths cannot tell them
    // apart - all three are "/withdrawals" - so each entry is
    // named with its file and method here, and N8 in
    // WalletCreditTransactionTest pins the same set as
    // file+METHOD+path triples:
    //
    //   withdrawals.routes.js POST /withdrawals
    //       Stage 4's reservation (the reviewed money route).
    //   destinations.routes.js GET /withdrawals
    //       The player's own requests, own user_id only
    //       (CP180.1's destinations router; reads, never moves).
    //   admin.routes.js GET /withdrawals
    //       The admin panel list (SELECT only, behind
    //       authenticate + PLATFORM_ADMIN).
    //
    // The fourth entry is Stage 6B's owner cancellation, POST
    // /withdrawals/:id/cancel. A fifth path, a rename, a
    // reordering or a disappearance all still fail.
    check("I3 exactly four withdrawal routes exist - Stage 4's "
        + "reservation, Stage 6B's owner cancellation, and the "
        + "two reviewed read-only lists",
        declaredRoutes.length > 10 &&
        JSON.stringify(
            declaredRoutes.filter((route) => /withdraw/i.test(route)))
            === JSON.stringify([
                "/withdrawals",
                "/withdrawals",
                "/withdrawals",
                "/withdrawals/:id/cancel"
            ]),
        JSON.stringify(declaredRoutes.filter(
            (r) => /withdraw/i.test(r))));

    const walletServiceImports =
        (read("server/services/WalletService.js")
            .match(/^import .*$/gm) || []);

    check("I4 WalletService.debit() is still not " +
        "transaction-aware - Stage 2 is untouched",
        !/static async debit\([\s\S]{0,500}externalClient/
            .test(read("server/services/WalletService.js")),
        "Stage 1 must not touch the money chokepoint");

    check("I5 WalletService imports only the pool and the "
        + "bonus service (Step414), no payment layer",
        walletServiceImports.length === 2 &&
        walletServiceImports.some((l) =>
            l.includes("../config/database.js")) &&
        walletServiceImports.some((l) =>
            l.includes("./BonusWalletService.js")) &&
        !walletServiceImports.some((l) =>
            /payments|providers/.test(l)));

    check("I6 the migration names no provider",
        !/stripe|coinbase|paypal|binance|tron|circle/i
            .test(read("database/migrations/011_withdrawals.sql")));

    // ---- I7 REBUILT: A COUNT COULD NOT SAY WHICH ----
    //
    // It read `.length === 11`, which broke the moment 012
    // landed - correctly, since the inventory HAD changed. But a
    // count is the wrong assertion for this file: it fails
    // identically whether a migration was added, renamed or
    // deleted, and tells you none of the three. The fix is not a
    // bigger number.
    //
    // An EXACT ORDERED SET instead. A new migration, a rename, a
    // deletion or a reordering each fail with the actual
    // inventory printed beside the expected one.
    //
    // ---- 009 IS ABSENT ON PURPOSE ----
    //
    // The sequence runs 000-008, then 010. Nothing is missing:
    // migrate.js:33-35 keys schema_migrations by `name TEXT
    // PRIMARY KEY`, never by ordinal, so a gap applies and
    // records exactly like any other file. Listing the names
    // makes that visible rather than encoding it as "11" and
    // leaving the next reader to wonder which one is missing.
    // Do not create a 009 to close the gap.
    const migrationFiles = fs
        .readdirSync(path.join(REPO_ROOT, "database/migrations"))
        .filter((name) => name.endsWith(".sql"))
        .sort();

    check("I7 the migration inventory is exactly the known set - " +
        "009 is deliberately absent",
        JSON.stringify(migrationFiles) === JSON.stringify([
            "000_baseline_users.sql",
            "001_auth.sql",
            "002_money_tables.sql",
            "003_player_progression.sql",
            "004_tournament_escrow.sql",
            "005_tournament_match_invariant.sql",
            "006_match_activity.sql",
            "007_wallet_external_identity.sql",
            "008_payment_events.sql",
            "010_deposit_intents.sql",
            "011_withdrawals.sql",
            "012_withdrawal_payout.sql",

            // CP180.1. withdrawal_destinations, and the nullable
            // withdrawals.destination_id that B6b-B6d above now
            // assert. 009 is still deliberately absent, and this
            // list is still the names rather than a count, so the
            // gap stays visible instead of being encoded as a
            // number the next reader has to decode.
            "013_withdrawal_destinations.sql",

            // CP182a. Drops withdrawals_cancelled_has_no_
            // destination, which 013 added and which would have
            // refused every cancellation of a withdrawal that
            // named a destination. Section DD below proves the
            // constraint is gone and that 012's "never sent"
            // invariant - the one that actually matters - is not.
            "014_cancelled_withdrawal_destination.sql",

            // CP188. user_authorities - an authorization table. It
            // adds no withdrawals column and no constraint on
            // one.
            "015_user_authorities.sql",

            // CP189. A reconciliation report table. It adds no
            // withdrawals column; its FK to withdrawals is a
            // SUBJECT reference, and carries no ON DELETE.
            "016_reconciliation_discrepancies.sql",

            // CP192. Reconciliation RUN history. It adds no
            // withdrawals column and has NO foreign key at all -
            // a run is about the sweep, not about any row it
            // examined, so it references nothing.
            "017_reconciliation_runs.sql",

            // CP195. Append-only OPERATOR ACTION history. It adds
            // no withdrawals column; its two foreign keys point
            // at a discrepancy and a user, carry NO cascade, and
            // name no money.
            "018_reconciliation_review_audit.sql",

            // CP218. Adds the provider observation columns
            // (network, finality, authentication) to
            // payment_events so the deposit contract can be
            // re-checked at the durable credit boundary. No
            // new table and no money column.
            "019_payment_event_observation.sql",

            // CP219. Requires a PAID withdrawal to carry the
            // rail's provider and transaction id. One CHECK,
            // no new table, no new column.
            "020_paid_withdrawal_needs_evidence.sql",

            // CP220. Freezes withdrawal_destinations: the
            // address, network, asset and owner of a
            // destination cannot be changed once written.
            // A trigger, no new table, no new column.
            "021_immutable_withdrawal_destinations.sql",

            // CP233. Adds production_approval_audit: a NEW
            // table, and the only migration since 018 to add
            // one. It alters no existing table, adds no column
            // to withdrawals or withdrawal_destinations, and
            // carries no foreign key into either - so nothing
            // this suite asserts about the withdrawal schema can
            // see it.
            "022_production_approval_audit.sql",

            // CP235. It alters the discrepancy table only: no
            // column is added to withdrawals or
            // withdrawal_destinations, and no foreign key points
            // at either. Nothing this suite asserts about the
            // withdrawal schema can see it.
            "023_approval_drift_findings.sql",

            // CP236. One nullable column on the discrepancy
            // table and two CHECKs. Again no column on
            // withdrawals or withdrawal_destinations, and again
            // no foreign key pointing at either - nothing this
            // suite asserts about the withdrawal schema can see
            // it.
            "024_resolution_reason.sql",

            // CP238. A new table of its own. No column is added
            // to withdrawals or withdrawal_destinations and no
            // foreign key points at either, so nothing this
            // suite asserts about the withdrawal schema can see
            // it.
            "025_production_approval_authorities.sql",

            // CP239. Two new tables and one column on 025's.
            // No column on withdrawals or
            // withdrawal_destinations, and no foreign key
            // pointing at either.
            "026_production_approval_provisioning.sql",

    // CP240. The approval DECISION and its append-only
    // audit. It adds no column to `withdrawals`, no column
    // to `withdrawal_destinations` and no column to any
    // ledger table; it creates two tables of its own whose
    // only references are CP238's authority table and
    // `users`. Listed because it was reviewed.
    "027_production_approval_decisions.sql",
    // CP241. The activation HANDOFF: an activation
    // authority nobody holds, an immutable record binding
    // one exact APPROVED decision to one re-examination,
    // and an append-only audit naming all three people.
    //
    // ---- IT ACTIVATES NOTHING ----
    //
    // It has no `active`, `enabled` or `allowlisted`
    // column; its state vocabulary is ELIGIBLE|REFUSED and
    // a separately named CHECK refuses the word ACTIVATED
    // outright. It creates no withdrawal, no destination,
    // no deposit intent, no payment event and no ledger
    // row, and adds no column to any table that holds one.
    //
    // ---- CONCURRENCY-RELEVANT, AND SAFE ----
    //
    // Its idempotency index is UNIQUE on the three columns
    // that define one act, so a retry produces one row. The
    // handoff path reads the operator's authority FOR
    // SHARE inside the same transaction as the INSERT, and
    // the row is completely immutable - UPDATE, DELETE and
    // TRUNCATE all refused - so there is no lost-update
    // window to reason about.
    //
    // Listed because it was reviewed, not to make the test
    // pass.
    "028_production_activation_handoff.sql",
    // CP242. The activation EXECUTION: a fifth capability
    // nobody holds, an immutable record of one attempt,
    // and an audit JOINED to CP241's chain by a NOT NULL
    // foreign key rather than duplicated beside it.
    //
    // ---- IT EXECUTES NOTHING ----
    //
    // Its outcome vocabulary is REFUSED|NOT_IMPLEMENTED and
    // has no success value; a separately named CHECK
    // refuses PERFORMED, SUCCEEDED, ACTIVATED and the rest
    // outright. There is no `activated` column. Recording
    // an attempt mutates no allowlist, no rail flag, no
    // validator registry, no credential and no compliance
    // setting.
    //
    // ---- CONCURRENCY-RELEVANT, AND SAFE ----
    //
    // Its idempotency index is UNIQUE on the three columns
    // that define one attempt, so a retry produces one row.
    // The execution path reads the executor's authority FOR
    // SHARE inside the same transaction as the INSERT, and
    // the row is completely immutable - UPDATE, DELETE and
    // TRUNCATE all refused.
    //
    // Listed because it was reviewed, not to make the test
    // pass.
    "029_production_activation_execution.sql",

    // ---- CP243 ----
    //
    // Two migrations from the chain-integrity audit, each
    // reviewed before being listed here.
    //
    // 030 closes the ONE relationship in the whole activation
    // chain that was carried by convention rather than by the
    // database: the provisioning audit's authority_id was a
    // bare nullable UUID. It is now NOT NULL with a foreign
    // key. No table, no row, no capability.
    //
    // 031 gives the two newest authority tables the revocation
    // rules the two oldest already had: a REVOKED status must
    // name who revoked it and when, and a revoked authority
    // cannot be resumed. Two CHECKs and two clauses inside
    // existing triggers, on tables holding zero rows.
    //
    // Neither touches wallets, escrow, settlement, withdrawals
    // or anything a payment path reads.
    "030_provisioning_audit_authority_link.sql",
    "031_activation_authority_revocation_parity.sql",

    // ---- CP245 ----
    //
    // Two nullable columns, a widened type CHECK, a
    // rewritten subject-shape CHECK, one BEFORE INSERT
    // trigger and one partial index, all on
    // `reconciliation_discrepancies` - the operator's
    // findings queue. Reviewed before being listed here: it
    // names no wallet, escrow, settlement, withdrawal or
    // deposit table, and the new columns are nullable so
    // every shape that inserted before still inserts.
    "032_control_plane_discrepancies.sql",
    // CP257. A fifth SUBJECT column on the reporting table
    // reconciliation_discrepancies, so an exhausted-deposit
    // finding can be stored and reviewed. It touches no
    // withdrawal, no wallet and no ledger row.
    "033_deposit_disposition_subject.sql",
    // CP631. The deposit incident store: two reporting tables, no
    // change to any existing table.
    "034_deposit_incidents.sql",
    // CP639. Removes three user-evidence foreign keys from
    // deposit_incidents only; adds nothing.
    "035_deposit_incident_user_fk_relax.sql",
    "036_deposit_intent_provider.sql",
    "037_platform_fees.sql",
    "038_platform_admin_authority.sql",
    "039_withdrawal_review.sql",
    // The player's own deposit limit (ResponsiblePlayService):
    // one new table, deposit_limits; no money table is touched.
    "040_deposit_limits.sql",
    // Account recovery (AccountRecoveryService): password reset
    // links and email verification codes, stored as hashes, and
    // two timestamps on users. No money table is touched.
    "041_account_recovery.sql",
    // ---- RE-BASELINED 2026-12-13 (Step 2) ----
    //
    // Migrations 042-052 arrived legitimately after this pin was
    // written, each from a verified feature. The inventory is
    // still exact: a new file still fails here with its name.
    // 042 friendships; 043 Facebook sign-in; 044 18+ confirmation;
    // 045 cue skins; 046 fair play; 047 league/streak; 048 Google
    // sign-in; 049 challenges; 050 hidden skill point; 051 global
    // chat; 052 rewards economy.
    "042_friendships.sql",
    "043_facebook_login.sql",
    "044_age_confirmation.sql",
    "045_cue_skins.sql",
    "046_fair_play.sql",
    "047_league_streak.sql",
    "048_google_login.sql",
    "049_challenges.sql",
    "050_skill_point.sql",
    "051_global_chat.sql",
    "052_rewards_economy.sql",
    // RE-BASELINED 2026-12-13 (rating movement, plan P4):
    // 053 challenge escrow re-lock - a King second defence
    // re-locks the champion fee, so the 049 unique index on
    // escrows (challenge_id, user_id) becomes LOCKED-only.
    // One file; no money table touched.
    "053_challenge_escrow_relock.sql",
// RE-BASELINED 2026-12-13 (notifications, plan P5):
    // 054 in-app notifications - one table (notifications:
    // kind, title, body, challenge/match ids, dedupe key,
    // read_at). No money table touched, no column added to
    // an existing table.
    "054_notifications.sql",
    // RE-BASELINED 2026-12-13 (chat moderation, plan P5):
    // 055 chat reporting / blocking / admin mute - two tables
    // (chat_reports: one report per reporter per message,
    // auto-hide at 3 distinct reporters; chat_blocks: one row
    // per blocker + blocked pair) and a hidden_at marker on
    // chat_messages. No money table touched.
    "055_chat_moderation.sql",
    // RE-BASELINED 2026-12-14 (platform config,
    // decisions #6/#8): 056 platform settings +
    // audit tables. No money table touched.
    "056_platform_config.sql",
    // RE-BASELINED 2026-12-14 (deposit-window
    // skins, decision #13): 057 claim table +
    // temporary_skins source. No money table touched.
    "057_deposit_window_skins.sql",
    // RE-BASELINED 2026-12-14 (rare-skin auto-grant, plan §12):
    // 058 claim table + temporary_skins source. No money table.
    "058_rare_skin_auto_grant.sql",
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
    "059_level_tier_config.sql",
    "060_affiliate_tracking.sql",
        "061_badges_avatars.sql",
            // RE-BASELINED 2026-12-15 (Wave 3 merge): 062
            // RE-BASELINED 2026-12-15 (Wave 4 merge): 065 chat winning kind added deliberately; count 64 -> 65 files, highest 64 -> 65, sentinel 066, 009 still the only gap.
            // RE-BASELINED 2026-12-15 (Wave 5 merge): 066 spectate broadcast-delay config key added deliberately; count 65 -> 66 files, highest 65 -> 66, sentinel 067, 009 still the only gap.
            // RE-BASELINED 2026-12-15 (Wave 6 merge): 067 private challenge invite + 068 replay share tokens + 069 challenge platform fees added deliberately; count 66 -> 69 files, highest 66 -> 69, sentinel 070, 009 still the only gap.
            // RE-BASELINED 2026-12-15 (Wave 8 merge): 070 revoked share-token index added deliberately; count 69 -> 70 files, highest 69 -> 70, sentinel 071, 009 still the only gap.
            // RE-BASELINED 2026-12-15 (P0-2 clubs persistence): 071 clubs persistence added deliberately; count 70 -> 71 files, highest 70 -> 71, sentinel 072, 009 still the only gap.
            // influencer (disabled-first), 063 preferences,
            // 064 venue-strictness key. No withdrawals column
            // or constraint touched by any of them.
            "062_influencer_accounts.sql",
            "063_user_preferences.sql",
            "064_venue_strictness_config.sql",
            "065_chat_winning_kind.sql",
            "066_spectate_broadcast_delay_config.sql",
            "067_private_challenge_invite.sql",
            "068_replay_share_tokens.sql",
            "069_challenge_platform_fees.sql",
            "070_revoked_share_token_index.sql",
            // Wave 12 (P0-2): clubs persistence.
            "071_clubs_persistence.sql",
            "072_notification_producers_deep_links.sql",
            "073_user_season_frames.sql",
            "074_drills_persistence.sql",
            "075_match_board_snapshots.sql",
            "076_club_hub_roles_league_gifts.sql",
            "077_gateway_topups.sql",
            "078_friend_direct_messages.sql",
            // RE-BASELINED 2026-12-20 (Step 213/214): 079
            // problem reports + 080 branding, deliberate.
            "079_problem_reports.sql",
            "080_branding.sql",
    // RE-BASELINED 2026-12-25 (Step410 launch merge): 081 bonus
    // balance + 082 admin ops added deliberately; count 80 -> 83 (incl. 083 money rails, renumbered
    // from money-lane 081), highest 083, sentinel 084, 009 still the only gap.
            "081_bonus_balance.sql",
            "082_admin_ops.sql",
    "083_money_rails.sql"
        ]),
        JSON.stringify(migrationFiles));

    // ---- I7b RE-POINTED AT THE CP180.1 BOUNDARY ----
    //
    // This asserted 012 was the NEWEST migration, which was the
    // right claim while it was the file its phase had just added.
    // CP180.1 adds 013_withdrawal_destinations.sql, so "newest"
    // moved - but what I7b is really pinning is that THIS suite's
    // subject, the payout lifecycle, is migration 012 and that
    // nothing renumbered or replaced it.
    //
    // Both halves are now stated: 012 is still present, and 013
    // sits immediately after it rather than anywhere else. The
    // ordering claim is therefore stronger than "last", because
    // it would also catch 013 being inserted before 012 or 012
    // being quietly rewritten as a later file.
    check("I7b the payout migration is present and 013 follows " +
        "it - 012 is the file THIS phase added",
        migrationFiles.includes("012_withdrawal_payout.sql") &&
        migrationFiles.indexOf("013_withdrawal_destinations.sql") ===
            migrationFiles.indexOf("012_withdrawal_payout.sql") + 1,
        JSON.stringify(migrationFiles.slice(-3)));

    // ---- I7c RE-POINTED AT THE CP182a BOUNDARY ----
    //
    // This said 013 was the newest. CP182a adds 014, so "newest"
    // moved again. Rather than chase it, both halves are stated:
    // 014 is last, AND it sits immediately after 013. The
    // ordering claim would therefore also catch 014 being
    // inserted anywhere else or 013 being renumbered - which a
    // bare "last" check would not.
    // ---- I7c RE-POINTED AT THE CP188 BOUNDARY ----
    //
    // This pinned 014 as the newest. CP188 adds 015, so "newest"
    // moved again. What I7c is really protecting is that THIS
    // suite's subject - the withdrawal payout lifecycle - is
    // migrations 012-014 and that nothing renumbered them. Both
    // halves are stated: 014 still follows 013, and 015 follows
    // 014. The ordering claim would catch an insertion anywhere.
    check("I7c the withdrawal migrations are contiguous and 015 " +
        "follows them - a sixteenth would need this suite to " +
        "say what it did",
        migrationFiles.indexOf(
            "014_cancelled_withdrawal_destination.sql") ===
            migrationFiles.indexOf(
                "013_withdrawal_destinations.sql") + 1 &&
        migrationFiles.indexOf("015_user_authorities.sql") ===
            migrationFiles.indexOf(
                "014_cancelled_withdrawal_destination.sql") + 1 &&

        // ---- CP218: THE TAIL PIN IS GONE ----
        //
        // This named the last three files by hand, and had been
        // re-pointed FOUR times - CP182a, CP188, CP192, and CP218
        // would have been the fifth - each time an unrelated
        // migration landed. The comments above say what the check
        // is really for: 012-015 are contiguous and nothing
        // renumbered them. The tail was never part of that claim;
        // it was a bare pin that had to be edited to stay true.
        //
        // Replaced with the property that does not go stale and is
        // strictly stronger: everything AFTER the withdrawal block
        // is strictly increasing by number, and none of it is a
        // withdrawal migration. A file inserted among 012-015, or
        // a withdrawal migration smuggled in later, still fails.
        (() => {

            const after = migrationFiles.slice(
                migrationFiles.indexOf("015_user_authorities.sql")
                + 1);

            const numberOf = (f) => Number(f.slice(0, 3));

            const increasing = after.every((f, i) =>
                i === 0 || numberOf(f) > numberOf(after[i - 1]));

            // ---- CP219 CORRECTED THIS ----
            //
            // CP218 wrote `no file after 015 mentions withdrawals`,
            // which assumed the withdrawal block was closed
            // forever. CP219 adds 020, a single CHECK requiring a
            // PAID row to carry its rail evidence - a legitimate
            // later migration that names withdrawals - and the rule
            // refused it.
            //
            // What I7c protects is that 012-015 are CONTIGUOUS and
            // nothing was renumbered or inserted among them. A
            // later file is not that. The contiguity clauses above
            // carry the claim; this one only has to establish that
            // everything after the block really is after it.
            return increasing && numberOf(after[0]) > 15;

        })(),
        JSON.stringify(migrationFiles.slice(-4)));

    check("I7c2 and 015, 016 and 017 add NO withdrawals column - "
        + "they are an authorization table, a report table and a "
        + "run-history table, not payout ones",
        !/ALTER TABLE withdrawals/i.test(
            read("database/migrations/015_user_authorities.sql")) &&
        !/ALTER TABLE withdrawals/i.test(
            read("database/migrations/" +
                "016_reconciliation_discrepancies.sql")) &&
        !/ALTER TABLE withdrawals/i.test(
            read("database/migrations/017_reconciliation_runs.sql")) &&
        !/ALTER TABLE withdrawals/i.test(
            read("database/migrations/" +
                "018_reconciliation_review_audit.sql")),
        "CP188, CP189, CP192 and CP195 touched no money schema");

    check("I7c4 and 018 references only a discrepancy and a user "
        + "- an audit row names no withdrawal, wallet or escrow",
        (() => {
            const sql = read("database/migrations/" +
                "018_reconciliation_review_audit.sql")
                .split("\n")
                .map((line) => line.replace(/--.*$/, ""))
                .join("\n")
                .replace(/COMMENT ON [\s\S]*?';/g, "");

            const referenced = (sql.match(/REFERENCES\s+(\w+)/g) || [])
                .map((m) => m.split(/\s+/)[1])
                .sort();

            return JSON.stringify(referenced) ===
                    JSON.stringify([
                        "reconciliation_discrepancies", "users"
                    ]) &&
                !/ON DELETE/i.test(sql) &&
                !/withdrawals|wallets|escrows/i.test(sql);
        })(),
        "operator history must not become a money graph");

    check("I7c3 and 017 references NOTHING - a run has no foreign "
        + "key to a withdrawal, a wallet or a user",
        (() => {
            const sql = read(
                "database/migrations/017_reconciliation_runs.sql")
                .split("\n")
                .map((line) => line.replace(/--.*$/, ""))
                .join("\n")
                .replace(/COMMENT ON [\s\S]*?';/g, "");

            return !/REFERENCES/i.test(sql) &&
                !/withdrawals|wallets|users|escrows/i.test(sql) &&
                /CREATE TABLE IF NOT EXISTS reconciliation_runs/
                    .test(sql);
        })(),
        "operational history must not become a money graph");

    // ---- I7d: 013 IS NOT EDITED ----
    //
    // The whole discipline of a forward-only migration is that
    // the file already applied to a live database never changes.
    // 014 exists BECAUSE 013 may not be touched, so a checkpoint
    // that "fixed" 013 in place would defeat its own reason for
    // existing. Pinned by content, not by mtime: 013 must still
    // ADD the constraint, and must still be the file that does.
    {
        const thirteen = read(
            "database/migrations/013_withdrawal_destinations.sql");

        const fourteen = read(
            "database/migrations/" +
            "014_cancelled_withdrawal_destination.sql");

        // Same stripper I1 uses, and for the same reason: 014's
        // header quotes the very SQL it must not contain - the
        // CHECK it is dropping, and the phrase "NOT NULL" in the
        // note explaining why it does not apply one. Scanning the
        // raw file would fail on its own documentation.
        const sql = (text) => text
            .replace(/\/\*[\s\S]*?\*\//g, "\n")
            .split("\n")
            .map((line) => line.replace(/--.*$/, ""))
            .join("\n");

        check("I7d 013 still ADDs the constraint - it was not " +
            "edited in place, which is the point of 014",
            /ADD CONSTRAINT\s+withdrawals_cancelled_has_no_destination/
                .test(sql(thirteen)) &&
            !/ADD CONSTRAINT\s+withdrawals_cancelled_has_no_destination/
                .test(sql(fourteen)),
            "014 supersedes 013; it does not rewrite it");

        check("I7e 014 DROPs it, and adds no replacement",
            /DROP CONSTRAINT IF EXISTS\s+withdrawals_cancelled_has_no_destination/
                .test(sql(fourteen)) &&
            !/ADD CONSTRAINT/i.test(sql(fourteen)),
            "a weaker version of the same conflation is the same "
            + "bug with a longer fuse");

        check("I7f 014 is non-destructive - it writes no row and " +
            "creates nothing",
            !/\b(UPDATE|INSERT|DELETE|TRUNCATE)\b/i
                .test(sql(fourteen)) &&
            !/DROP\s+(TABLE|COLUMN)/i.test(sql(fourteen)) &&
            !/CREATE\s+(TABLE|INDEX)/i.test(sql(fourteen)),
            "no historical destination may be fabricated");

        check("I7g 014 does NOT make destination_id NOT NULL",
            !/NOT NULL/i.test(sql(fourteen)),
            "rows created before 013 have no destination and "
            + "never could have had one");

        // ---- ALTERS IT, NOT MENTIONS IT ----
        //
        // The first draft of this asserted 014 does not MENTION
        // withdrawals_cancelled_never_sent, which is wrong twice
        // over: the COMMENT ON COLUMN names it deliberately, so
        // somebody reading \d+ learns which invariant still
        // applies - and "is not named" was only ever a proxy for
        // the thing worth proving, which is that 014 does not
        // touch it.
        check("I7h 014 neither ADDs nor DROPs " +
            "withdrawals_cancelled_never_sent - 012 section 10 " +
            "is the invariant that survives this migration",
            !/(ADD|DROP)\s+CONSTRAINT[\s\S]{0,60}?withdrawals_cancelled_never_sent/i
                .test(sql(fourteen)) &&
            /ADD CONSTRAINT\s+withdrawals_cancelled_never_sent/
                .test(sql(read(
                    "database/migrations/012_withdrawal_payout.sql"))),
            "it is cited in the column comment on purpose, and "
            + "altered nowhere");

        // ---- NON-VACUITY ----
        //
        // Five of the seven assertions above are negatives, and a
        // negative passes against an empty string. These prove
        // the file was read, that the stripper left executable
        // SQL behind, and that each scanner can still fail.
        check("I7i the 014 scanners are not vacuous",
            fourteen.length > 200 &&
            /BEGIN;/.test(sql(fourteen)) &&
            /COMMIT;/.test(sql(fourteen)) &&
            /\bUPDATE\b/i.test(`${sql(fourteen)}\nUPDATE x;`) &&
            /NOT NULL/i.test(`${sql(fourteen)}\nSET NOT NULL`) &&
            /ADD CONSTRAINT/i.test(
                `${sql(fourteen)}\nADD CONSTRAINT y CHECK (1=1);`),
            `${fourteen.length} chars, ` +
            `${sql(fourteen).trim().split("\n")
                .filter((l) => l.trim()).length} executable lines`);

        check("I7j the stripper is what makes I7e-I7g honest - " +
            "the RAW file quotes SQL its executable half must " +
            "not contain",
            /NOT NULL/i.test(fourteen) &&
            !/NOT NULL/i.test(sql(fourteen)) &&
            /CHECK \(status <> 'CANCELLED'/.test(fourteen) &&
            !/CHECK \(status <> 'CANCELLED'/.test(sql(fourteen)),
            "if that documentation ever leaves, the stripper is "
            + "untested and these scanners silently weaken");
    }

    // ---- non-vacuity ----
    //
    // ---- THE COUNT MOVED, AND WHY IT WAS ALLOWED TO ----
    //
    // This read `routeFiles.length === 9` and CP189 made it ten by
    // adding reconciliation.routes.js. The count is an anchor for
    // I3 - it says the extraction above really read the routes
    // directory - and it is NOT this suite's route inventory.
    // WalletCreditTransactionTest N8b owns that, as the exact
    // "file METHOD path" list, and it is where a new route is
    // reviewed. Duplicating the inventory here would mean two
    // lists to keep honest and two places to weaken.
    //
    // So the number moves when a reviewed router lands, and the
    // claim this suite actually makes - I3, exactly four withdrawal
    // routes - is unchanged and untouched by CP189: the
    // reconciliation router declares six paths (I8b below), five
    // under /discrepancies plus the status read, and not one of
    // them matches /withdraw/i.
    //
    // ---- RE-BASELINED 13 Dec 2026: thirty files, not ten ----
    //
    // Twenty reviewed routers landed after CP189 (admin panel,
    // admin withdrawals, challenges, chat, clubs, cues,
    // destinations, drills, Facebook/Google sign-in, fairplay,
    // friends, league, missions, notifications, replays,
    // rewards, seasons, and the tournament/challenge additions).
    // The extraction now reads 158 routes in 30 files (the
    // newest is replays GET /:matchId/clip/:shotNumber,
    // 14 Dec 2026, reviewed in N8b),
    // and N8b
    // pins that table whole - a new route file still fails
    // there, and a file removed here still fails this check.
    // RE-BASELINED 2026-12-15 (affiliate tracking, plan §7):
    // affiliate.routes.js is the 31st route file (3 read-only
    // GETs, none matching /withdraw/i; I3 unchanged).
    // RE-BASELINED 2026-12-15 (Wave 3): adminInfluencer +
    // preferences are the 32nd/33rd route files (179 routes;
    // none matching /withdraw/i; I3 unchanged).
    // RE-BASELINED 2026-12-17 (Wave24 merge):
    // gatewayTopup.routes.js is the 34th route file (demo
    // gateway topups; no /withdraw/i path, I3 unchanged).
    // RE-BASELINED 2026-12-17 (Friends DM):
    // directMessages.routes.js is the 35th route file
    // (friend DMs, migration 078; no /withdraw/i path,
    // I3 unchanged).
    // RE-BASELINED 2026-12-20 (Step 213/214): support.routes.js
    // (36th, own problem reports behind authenticate) and
    // branding.routes.js (37th, public reads + PLATFORM_ADMIN
    // writes) added deliberately; neither declares a
    // /withdraw/i path, I3 unchanged.
    check("I8 the route extraction is not vacuous",
        declaredRoutes.includes("/intents") &&
        routeFiles.length === 37 &&
        routeFiles.includes("reconciliation.routes.js"),
        `${declaredRoutes.length} routes in ` +
        `${routeFiles.length} files`);

    check("I8b and the router CP189/CP191 added declares no "
        + "withdrawal path - I3's list did not need to change",
        (() => {
            const recon = [...read(
                "server/routes/reconciliation.routes.js").matchAll(
                /router\.(?:get|post|put|patch|delete)\(\s*"([^"]+)"/g)
            ].map((m) => m[1]);

            // CP191 added GET /status and CP195 added
            // GET /discrepancies/:id/audit. Six now; /status is
            // still the only one not under /discrepancies, so it
            // is named rather than absorbed into a looser
            // predicate.
            return recon.length === 6 &&
                recon.filter((p) => p.startsWith("/discrepancies"))
                    .length === 5 &&
                recon.filter((p) => p === "/status").length === 1 &&
                recon.every((p) => !/withdraw/i.test(p));
        })(),
        "a reconciliation finding names a withdrawal; a "
        + "reconciliation ROUTE does not move one");

    // ---- I9 REBUILT: THE OLD FORM COULD NOT FAIL ----
    //
    // It read:
    //
    //     [...declaredRoutes, "/withdrawals"]
    //         .some((route) => /withdraw/i.test(route))
    //
    // and made sense only while NO withdrawal route existed: the
    // appended literal was the injected violation. Once Stage 4
    // declared /withdrawals, declaredRoutes already contained it,
    // so the append changed nothing and the expression was true
    // regardless of what the scanner did - it would have passed
    // against an empty repository with one string glued on. An
    // assertion that cannot fail is the F11 defect wearing a
    // different hat.
    //
    // Rebuilt as I3's OWN RULE applied to mutated inputs. The
    // rule is restated here rather than shared, because I3 is a
    // Stage-4 inventory that must not be edited; I9a pins the two
    // together by asserting the restatement accepts the same real
    // table I3 accepts, so a future divergence shows up as a
    // failure rather than as silent drift.
    // Stage 6B added the second reviewed route - owner
    // cancellation - so the expected list gains exactly one
    // entry. Still an EXACT ORDERED SET: a third path, a rename,
    // a reordering or a disappearance all still fail. Not
    // includes(), not a substring test, not a count.
    // ---- 13 Dec 2026: the two read-only lists join it ----
    //
    // destinations.routes.js GET /withdrawals (the player's own
    // requests) and admin.routes.js GET /withdrawals (the admin
    // panel list) are bare-path duplicates of the reservation,
    // so the expected list gains two more "/withdrawals"
    // entries. The file+method attribution is I3's comment
    // above and N8's triples; this rule still proves the
    // restatement and the extraction agree.
    const onlyReviewedWithdrawalRoute = (routes) =>
        routes.length > 10 &&
        JSON.stringify(
            routes.filter((route) => /withdraw/i.test(route)))
            === JSON.stringify([
                "/withdrawals",
                "/withdrawals",
                "/withdrawals",
                "/withdrawals/:id/cancel"
            ]);

    check("I9a the rule accepts the route table as it stands - " +
        "the same table I3 accepts",
        onlyReviewedWithdrawalRoute(declaredRoutes),
        JSON.stringify(declaredRoutes.filter(
            (r) => /withdraw/i.test(r))));

    check("I9b it REJECTS a second withdrawal route",
        !onlyReviewedWithdrawalRoute(
            [...declaredRoutes, "/withdrawals/instant"]),
        "an extra withdrawal endpoint would go unnoticed");

    check("I9c it REJECTS the reviewed route being renamed",
        !onlyReviewedWithdrawalRoute(declaredRoutes.map((route) =>
            route === "/withdrawals" ? "/withdrawals-v2" : route)),
        "the exact reviewed path is what is authorised");

    check("I9d it REJECTS the reviewed route disappearing - the " +
        "rule is not merely a blocklist",
        !onlyReviewedWithdrawalRoute(
            declaredRoutes.filter((r) => r !== "/withdrawals")),
        "an empty result must not read as compliant");

    // Deposits are outside I3's pattern - N8, T13 and L7 carry
    // that scan - but an unauthorised deposit endpoint is the
    // same class of violation, so it is proved detectable here
    // too rather than assumed.
    //
    // ---- RE-BASELINED 13 Dec 2026: one deposit route exists,
    // and it is reviewed ----
    //
    // admin.routes.js GET /deposits - the admin panel's
    // read-only list of deposit intents (a SELECT, behind
    // authenticate + PLATFORM_ADMIN; AdminPanelTest pins the
    // gate and the read-mostly shape). It creates no deposit,
    // credits nothing and takes no money input. The rule is
    // still an EXACT list, not an absence: a second deposit
    // path, a rename or a disappearance all still fail, and
    // the file+method triple is pinned by N8, which names the
    // admin router as the only file allowed to declare it.
    const onlyReviewedDepositRoute = (routes) =>
        JSON.stringify(
            routes.filter((route) => /deposit/i.test(route)))
            === JSON.stringify([
                "/deposits"
            ]);

    check("I9e the only deposit route is the reviewed admin "
        + "read-only list",
        onlyReviewedDepositRoute(declaredRoutes),
        JSON.stringify(declaredRoutes.filter(
            (r) => /deposit/i.test(r))));

    check("I9f and an injected one would be caught",
        !onlyReviewedDepositRoute([...declaredRoutes, "/deposit"]));

    check("I9g and a second /deposits in another file would be "
        + "caught too - the list is exact, not a prefix",
        !onlyReviewedDepositRoute([...declaredRoutes, "/deposits"]));

    // ========================================================
    section("J. production was never reachable");
    // ========================================================

    check("J1 every query ran on the scratch database",
        (await one("SELECT current_database() AS db")).db ===
            scratch);

    check("J2 the scratch name is not production",
        scratch !== productionName);

    check("J3 the harness still refuses production outright",
        (() => {
            try {
                assertNotProduction("pool_platform");
                return false;
            } catch {
                return true;
            }
        })());

} finally {

    if (db) {
        await db.end().catch(() => {});
    }

    await cleanupScratchDatabase(scratch);

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
