// ============================================================
// PAYMENT EVENT PERSISTENCE + RECOVERY - REAL POSTGRESQL
// ============================================================
//
// 008 added payment_events: the durable record that an external
// payment arrived, written before any balance work, so a crash
// mid-credit leaves something a later sweep can find.
//
// This file decides whether that record is actually trustworthy
// and whether the sweep around it is actually safe - by making
// PostgreSQL reject real violations and by racing two real
// workers, not by reading the migration and believing it.
//
// ---- THE CLAIM THIS FILE DOES NOT MAKE ----
// Nothing here credits a wallet, because nothing in the
// repository can. Section R proves the sweep leaves wallets and
// the ledger untouched, and section T proves it contains no way
// to touch them. "The deposit path is safe" is NOT supported by
// this run; "an event survives a crash and only one worker can
// hold it" is.
//
// ---- DATABASE SAFETY ----
// Disposable scratch database via the existing harness.
// assertNotProduction refuses production and anything resembling
// it; redirectProcessToScratch runs before any application
// import. Dropped in `finally`, pass or fail.
//
// ---- SKIP IS NOT PASS ----
// With no PostgreSQL reachable this exits 2 having run NO
// assertions.
//
// Run: node server/tests/PaymentEventRecoveryTest.js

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

/**
 * Comments stripped, string literals kept.
 *
 * The lesson from the ledger phase: a scanner that matches raw
 * source flags its own documentation. This file's prose names
 * the things it forbids, so it must scan what executes. String
 * literals stay because the SQL lives in template literals and
 * stripping those would blind the check.
 */
function executableSource(source) {

    return source
        .replace(/\/\*[\s\S]*?\*\//g, "\n")
        .split("\n")
        .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
        .join("\n");

}

const ONE_USDT = 1_000_000;

console.log("\nPAYMENT EVENT PERSISTENCE + RECOVERY\n");

// ============================================================
// PRE-FLIGHT
// ============================================================

const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO payment event assertion in this file ran.\n" +
        "  This is SKIPPED, not PASS. No claim about event\n" +
        "  persistence, claim exclusivity or crash recovery is\n" +
        "  supported by this run.\n");

    process.exit(2);

}

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED\n");

await createScratchDatabase(scratch);

let db = null;
let appPool = null;

try {

    await migrateScratchDatabase(scratch);

    // MUST precede every application import below.
    redirectProcessToScratch(scratch);

    const {
        reapPaymentEvents,
        OUTCOME,
        RETRYABLE_STATUSES,
        TERMINAL_STATUSES,
        PAYMENT_EVENT_RECOVERY_GRACE_MS
    } = await import("../payments/PaymentEventRecovery.js");

    appPool = (await import("../config/database.js")).default;

    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];

    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    let seq = 0;

    async function makeUser() {

        seq += 1;

        const tag = `pe_${seq}_${Date.now()}`;

        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`]);

        const id = created.rows[0].id;

        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`, [id, 50 * ONE_USDT]);

        return id;

    }

    /**
     * Inserts an event. `ageMinutes` backdates received_at so the
     * real grace constant is exercised rather than overridden -
     * the same discipline the tournament recovery tests use.
     */
    async function makeEvent({
        provider = "TESTRAIL",
        externalId = null,
        userId = null,
        amount = 5 * ONE_USDT,
        status = "RECEIVED",
        ageMinutes = 30,
        processedAt = null,

        // ---- CP218 ----
        //
        // Migration 019's payment_event_credited_is_authentic
        // refuses a CREDITED row that was not authenticated and
        // final. This suite inserts CREDITED rows directly to
        // exercise the OTHER constraints, so its fixtures now
        // carry those two facts - which is what a real credited
        // event carries.
        //
        // Overridable, so the new constraint can be driven
        // directly too.
        finalised = true,
        signatureVerified = true
    } = {}) {

        seq += 1;

        const row = await one(
            `INSERT INTO payment_events (
                 provider, external_id, user_id, amount, status,
                 received_at, processed_at,
                 finalised, signature_verified)
             VALUES ($1, $2, $3, $4, $5,
                     NOW() - ($6::int * INTERVAL '1 minute'), $7,
                     $8, $9)
             RETURNING *`,
            [
                provider,
                externalId || `tx_${seq}_${Date.now()}`,
                userId,
                amount,
                status,
                ageMinutes,
                processedAt,
                finalised,
                signatureVerified
            ]);

        return row;

    }

    const statusOf = async (id) =>
        (await one(
            `SELECT status FROM payment_events WHERE id = $1`,
            [id])).status;

    const eventRow = async (id) =>
        one(`SELECT * FROM payment_events WHERE id = $1`, [id]);

    const rejects = async (fn) => {
        try {
            await fn();
            return null;
        } catch (error) {
            return error;
        }
    };

    section("0. the services are pointed at the scratch database");

    const here = await appPool.query(
        "SELECT current_database() AS db");

    check("0a the service Pool is on the scratch database",
        here.rows[0].db === scratch, here.rows[0].db);

    check("0b it is NOT the configured production database",
        here.rows[0].db !== productionName,
        `${here.rows[0].db} vs ${productionName}`);

    // ========================================================
    section("A. migration 008 applied");
    // ========================================================

    check("A1 008 is recorded in schema_migrations",
        await num(
            `SELECT COUNT(*)::int AS n FROM schema_migrations
             WHERE name = '008_payment_events.sql'`) === 1);

    check("A2 the table exists",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM information_schema.tables
             WHERE table_schema = 'public'
             AND table_name = 'payment_events'`) === 1);

    // ========================================================
    section("B. columns, types and constraints");
    // ========================================================

    const columns = Object.fromEntries(
        (await db.query(
            `SELECT column_name, data_type, is_nullable,
                    column_default
             FROM information_schema.columns
             WHERE table_name = 'payment_events'`
        )).rows.map((r) => [r.column_name, r]));

    for (const [name, type, nullable] of [
        ["id", "uuid", "NO"],
        ["provider", "character varying", "NO"],
        ["external_id", "character varying", "NO"],
        ["user_id", "uuid", "YES"],
        ["amount", "bigint", "NO"],
        ["currency", "character varying", "NO"],
        ["status", "character varying", "NO"],
        ["received_at", "timestamp with time zone", "NO"],
        ["created_at", "timestamp with time zone", "NO"],
        ["updated_at", "timestamp with time zone", "NO"],
        ["processed_at", "timestamp with time zone", "YES"],
        ["attempt_count", "integer", "NO"],
        ["last_attempt_at", "timestamp with time zone", "YES"],
        ["failure_reason", "text", "YES"]
    ]) {

        check(`B1 ${name} is ${type}, nullable=${nullable}`,
            columns[name] &&
            columns[name].data_type === type &&
            columns[name].is_nullable === nullable,
            JSON.stringify(columns[name]));

    }

    check("B2 amount is an integer type, never floating point",
        columns.amount.data_type === "bigint");

    check("B3 external identity is MANDATORY here, unlike the " +
        "ledger's nullable columns",
        columns.provider.is_nullable === "NO" &&
        columns.external_id.is_nullable === "NO");

    check("B4 status defaults to RECEIVED",
        /RECEIVED/.test(String(columns.status.column_default)),
        String(columns.status.column_default));

    check("B5 currency defaults to USDT",
        /USDT/.test(String(columns.currency.column_default)),
        String(columns.currency.column_default));

    const constraints = (await db.query(
        `SELECT conname FROM pg_constraint c
         JOIN pg_class t ON t.oid = c.conrelid
         WHERE t.relname = 'payment_events'`
    )).rows.map((r) => r.conname);

    for (const expected of [
        "payment_event_amount_check",
        "payment_event_currency_check",
        "payment_event_status_check",
        "payment_event_credited_needs_user",
        "payment_event_terminal_is_stamped",
        "payment_event_attempts_check"
    ]) {

        check(`B6 constraint present: ${expected}`,
            constraints.includes(expected),
            JSON.stringify(constraints));

    }

    const indexes = (await db.query(
        `SELECT indexname FROM pg_indexes
         WHERE tablename = 'payment_events'`
    )).rows.map((r) => r.indexname);

    check("B7 the external identity index is UNIQUE",
        indexes.includes("idx_payment_events_external_identity"),
        JSON.stringify(indexes));

    check("B8 the recovery index exists and is partial",
        indexes.includes("idx_payment_events_recovery") &&
        /WHERE .*status/i.test((await one(
            `SELECT indexdef FROM pg_indexes
             WHERE indexname = 'idx_payment_events_recovery'`
        )).indexdef));

    check("B9 no FK on user_id - the money schema's convention",
        (await db.query(
            `SELECT conname FROM pg_constraint c
             JOIN pg_class t ON t.oid = c.conrelid
             WHERE t.relname = 'payment_events' AND c.contype = 'f'`
        )).rows.length === 0);

    // ========================================================
    section("C + G. one external payment, one event row");
    // ========================================================

    const first = await makeEvent({
        provider: "TESTRAIL", externalId: "tx_unique_alpha" });

    check("C1 the first event inserted",
        Boolean(first.id));

    const duplicate = await rejects(() => makeEvent({
        provider: "TESTRAIL", externalId: "tx_unique_alpha" }));

    check("G1 a redelivery of the same event is REJECTED",
        duplicate !== null, "the duplicate was accepted");

    check("G2 as a unique violation (23505)",
        duplicate && duplicate.code === "23505",
        duplicate && duplicate.code);

    check("G3 by the external identity index specifically",
        duplicate && duplicate.constraint ===
            "idx_payment_events_external_identity",
        duplicate && String(duplicate.constraint));

    check("C2 the same id on a different provider is allowed",
        (await makeEvent({
            provider: "OTHERRAIL",
            externalId: "tx_unique_alpha" })).id !== undefined);

    check("C3 a different id on the same provider is allowed",
        (await makeEvent({
            provider: "TESTRAIL",
            externalId: "tx_unique_beta" })).id !== undefined);

    check("G4 still exactly one TESTRAIL/tx_unique_alpha",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events
             WHERE provider = 'TESTRAIL'
             AND external_id = 'tx_unique_alpha'`) === 1);

    // ========================================================
    section("D. only the four defined states are accepted");
    // ========================================================

    for (const bad of [
        "PROCESSING", "received", "PENDING", "", "CREDITED_MAYBE"
    ]) {

        const error = await rejects(() =>
            makeEvent({ status: bad, userId: null }));

        check(`D1 status "${bad}" is refused`,
            error !== null && error.code === "23514",
            error ? `${error.code}` : "accepted");

    }

    for (const good of ["RECEIVED", "FAILED"]) {

        check(`D2 status "${good}" is accepted`,
            Boolean((await makeEvent({ status: good })).id));

    }

    // A terminal state needs its stamp, and CREDITED needs a user.
    const owner = await makeUser();

    check("D3 CREDITED with a user and a stamp is accepted",
        Boolean((await makeEvent({
            status: "CREDITED", userId: owner,
            processedAt: new Date() })).id));

    const creditedNobody = await rejects(() => makeEvent({
        status: "CREDITED", userId: null,
        processedAt: new Date() }));

    check("D4 CREDITED with NO user is refused - money cannot be " +
        "credited to nobody",
        creditedNobody !== null &&
        creditedNobody.constraint ===
            "payment_event_credited_needs_user",
        creditedNobody && String(creditedNobody.constraint));

    const unstamped = await rejects(() => makeEvent({
        status: "REJECTED", processedAt: null }));

    check("D5 a terminal state with no processed_at is refused",
        unstamped !== null &&
        unstamped.constraint ===
            "payment_event_terminal_is_stamped",
        unstamped && String(unstamped.constraint));

    // ========================================================
    section("E + F. amount and currency");
    // ========================================================

    for (const bad of [0, -1, -5_000_000]) {

        const error = await rejects(() =>
            makeEvent({ amount: bad }));

        check(`E1 amount ${bad} is refused`,
            error !== null &&
            error.constraint === "payment_event_amount_check",
            error && String(error.constraint));

    }

    check("E2 a one-unit amount is accepted",
        Boolean((await makeEvent({ amount: 1 })).id));

    check("E3 a large BIGINT amount is accepted exactly",
        (await makeEvent({ amount: "9007199254740993" }))
            .amount === "9007199254740993");

    for (const bad of ["USD", "BTC", "usdt", ""]) {

        const error = await rejects(() => db.query(
            `INSERT INTO payment_events
                 (provider, external_id, amount, currency)
             VALUES ('TESTRAIL', $1, 1000, $2)`,
            [`tx_cur_${bad}_${Date.now()}`, bad]));

        check(`F1 currency "${bad}" is refused`,
            error !== null &&
            error.constraint === "payment_event_currency_check",
            error && String(error.constraint));

    }

    // ========================================================
    section("H. a valid event lands as RECEIVED");
    // ========================================================

    const fresh = await one(
        `INSERT INTO payment_events
             (provider, external_id, user_id, amount)
         VALUES ('TESTRAIL', $1, $2, $3) RETURNING *`,
        [`tx_default_${Date.now()}`, owner, 3 * ONE_USDT]);

    check("H1 status defaults to RECEIVED",
        fresh.status === "RECEIVED", fresh.status);

    check("H2 currency defaults to USDT",
        fresh.currency === "USDT");

    check("H3 attempt_count starts at zero",
        Number(fresh.attempt_count) === 0);

    check("H4 processed_at starts null - nothing terminal yet",
        fresh.processed_at === null);

    check("H5 received_at and created_at are both stamped",
        fresh.received_at instanceof Date &&
        fresh.created_at instanceof Date);

    check("H6 amount is returned as an exact integer string",
        fresh.amount === String(3 * ONE_USDT), fresh.amount);

    // ========================================================
    section("I-K. what the sweep selects");
    // ========================================================

    check("I1 RECEIVED and FAILED are the retryable states",
        JSON.stringify([...RETRYABLE_STATUSES].sort()) ===
            JSON.stringify(["FAILED", "RECEIVED"]));

    check("I2 CREDITED and REJECTED are terminal",
        JSON.stringify([...TERMINAL_STATUSES].sort()) ===
            JSON.stringify(["CREDITED", "REJECTED"]));

    check("I3 the grace constant is its own value, not shared",
        PAYMENT_EVENT_RECOVERY_GRACE_MS === 5 * 60_000);

    // Clear the decks so counts below mean what they say.
    await db.query("DELETE FROM payment_events");

    const staleReceived = await makeEvent({ ageMinutes: 30 });
    const freshReceived = await makeEvent({ ageMinutes: 0 });

    const seen = [];

    const observer = async (event) => {
        seen.push(event.id);
        return { outcome: OUTCOME.DEFER };
    };

    let sweep = await reapPaymentEvents({ db, process: observer });

    check("J1 the stale RECEIVED event was selected",
        seen.includes(staleReceived.id),
        JSON.stringify(seen));

    check("K1 the fresh RECEIVED event was NOT selected",
        !seen.includes(freshReceived.id),
        "a freshly received event was swept while its handler " +
        "may still have been working");

    check("J2 the sweep reports what it claimed",
        sweep.claimed === 1 && sweep.deferred === 1,
        JSON.stringify(sweep));

    check("I4 a deferred event stays RECEIVED - recoverable",
        await statusOf(staleReceived.id) === "RECEIVED");

    check("I5 but records that it was attempted",
        Number((await eventRow(staleReceived.id)).attempt_count)
        === 1 &&
        (await eventRow(staleReceived.id)).last_attempt_at !== null);

    check("I6 and defers without stamping processed_at",
        (await eventRow(staleReceived.id)).processed_at === null);

    // ---- L, M, N ----
    await db.query("DELETE FROM payment_events");

    const failedEvent = await makeEvent({ status: "FAILED" });

    const creditedEvent = await makeEvent({
        status: "CREDITED", userId: owner,
        processedAt: new Date() });

    const rejectedEvent = await makeEvent({
        status: "REJECTED", processedAt: new Date() });

    seen.length = 0;

    await reapPaymentEvents({ db, process: observer });

    check("L1 a FAILED event is retried",
        seen.includes(failedEvent.id), JSON.stringify(seen));

    check("M1 a CREDITED event is never selected again",
        !seen.includes(creditedEvent.id));

    check("N1 a REJECTED event is never selected again",
        !seen.includes(rejectedEvent.id));

    check("M2 the CREDITED event was not modified",
        Number((await eventRow(creditedEvent.id)).attempt_count)
        === 0);

    check("N2 the REJECTED event was not modified",
        Number((await eventRow(rejectedEvent.id)).attempt_count)
        === 0);

    // ========================================================
    section("O. only one worker may hold an event");
    // ========================================================
    //
    // Deterministic, with no sleeps: worker A signals the moment
    // it is INSIDE the claim, and holds the row lock until this
    // test releases it. Worker B runs entirely within that
    // window.

    await db.query("DELETE FROM payment_events");

    const contested = await makeEvent({ ageMinutes: 30 });

    let announceEntered;
    const entered = new Promise((r) => {
        announceEntered = r;
    });

    let release;
    const held = new Promise((r) => {
        release = r;
    });

    const workerA = reapPaymentEvents({
        db,
        limit: 1,
        process: async (event) => {
            announceEntered(event.id);
            await held;
            return { outcome: OUTCOME.DEFER };
        }
    });

    const claimedByA = await entered;

    check("O1 worker A claimed the event",
        claimedByA === contested.id);

    const bSaw = [];

    const workerB = await reapPaymentEvents({
        db,
        limit: 5,
        process: async (event) => {
            bSaw.push(event.id);
            return { outcome: OUTCOME.DEFER };
        }
    });

    check("O2 worker B could NOT claim the same event",
        !bSaw.includes(contested.id), JSON.stringify(bSaw));

    check("O3 worker B claimed nothing at all and did not block",
        workerB.claimed === 0, JSON.stringify(workerB));

    release();

    const aResult = await workerA;

    check("O4 worker A completed its claim",
        aResult.claimed === 1, JSON.stringify(aResult));

    check("O5 exactly one attempt was recorded, not two",
        Number((await eventRow(contested.id)).attempt_count) === 1,
        String((await eventRow(contested.id)).attempt_count));

    // ========================================================
    section("P. repeated sweeps are harmless");
    // ========================================================

    await db.query("DELETE FROM payment_events");

    const idle = await makeEvent({ ageMinutes: 30 });

    const walletsBefore = (await db.query(
        `SELECT user_id, available_balance, locked_balance
         FROM wallets ORDER BY user_id`)).rows;

    for (let i = 0; i < 5; i += 1) {
        await reapPaymentEvents({ db, process: observer });
    }

    check("P1 the event is still RECEIVED after five sweeps",
        await statusOf(idle.id) === "RECEIVED");

    check("P2 no duplicate rows appeared",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events`) === 1);

    check("P3 attempts were counted, not lost",
        Number((await eventRow(idle.id)).attempt_count) === 5,
        String((await eventRow(idle.id)).attempt_count));

    const dormant = await reapPaymentEvents({ db });

    check("P4 with NO processor the sweep only counts",
        dormant.processor === false && dormant.claimed === 0 &&
        dormant.scanned === 1,
        JSON.stringify(dormant));

    check("P5 and the dormant sweep wrote nothing",
        Number((await eventRow(idle.id)).attempt_count) === 5);

    check("P6 an empty table sweeps cleanly",
        await (async () => {
            await db.query("DELETE FROM payment_events");
            const empty = await reapPaymentEvents(
                { db, process: observer });
            return empty.scanned === 0 && empty.claimed === 0;
        })());

    // ========================================================
    section("Q. failure and crash leave a recoverable event");
    // ========================================================

    const willFail = await makeEvent({ ageMinutes: 30 });

    await reapPaymentEvents({
        db,
        process: async () => {
            throw new Error("simulated processing failure");
        }
    });

    check("Q1 a thrown processor moves the event to FAILED",
        await statusOf(willFail.id) === "FAILED");

    check("Q2 the reason is recorded",
        /simulated processing failure/.test(
            (await eventRow(willFail.id)).failure_reason),
        (await eventRow(willFail.id)).failure_reason);

    check("Q3 FAILED is NOT stamped terminal",
        (await eventRow(willFail.id)).processed_at === null);

    seen.length = 0;

    await reapPaymentEvents({ db, process: observer });

    check("Q4 and it is picked up again on the next sweep",
        seen.includes(willFail.id));

    // ---- the real crash: the process dies holding the lock ----
    //
    // A row lock does not survive a crash and this does not
    // pretend it does. The client is DESTROYED mid-claim, which
    // is what a killed process looks like to PostgreSQL: the
    // transaction is rolled back and the lock released. What must
    // survive is the DURABLE state.
    await db.query("DELETE FROM payment_events");

    const crashed = await makeEvent({ ageMinutes: 30 });

    const doomed = await db.connect();

    await doomed.query("BEGIN");

    await doomed.query(
        `SELECT * FROM payment_events WHERE id = $1
         FOR UPDATE SKIP LOCKED`, [crashed.id]);

    await doomed.query(
        `UPDATE payment_events SET attempt_count = 99
         WHERE id = $1`, [crashed.id]);

    // No COMMIT. Destroyed, not released.
    doomed.release(true);

    const afterCrash = await eventRow(crashed.id);

    check("Q5 the uncommitted attempt was rolled back",
        Number(afterCrash.attempt_count) === 0,
        String(afterCrash.attempt_count));

    check("Q6 the event is still RECEIVED - durable and " +
        "recoverable",
        afterCrash.status === "RECEIVED");

    seen.length = 0;

    const afterCrashSweep = await reapPaymentEvents(
        { db, process: observer });

    check("Q7 a later sweep finds it - the lock did not outlive " +
        "the process",
        seen.includes(crashed.id) &&
        afterCrashSweep.claimed === 1,
        JSON.stringify(afterCrashSweep));

    // ========================================================
    section("R. the sweep never becomes money");
    // ========================================================

    await db.query("DELETE FROM payment_events");

    await makeEvent({ ageMinutes: 30, userId: owner });
    await makeEvent({ ageMinutes: 30, userId: owner });

    const before = {
        wallets: (await db.query(
            `SELECT user_id, available_balance, locked_balance,
                    updated_at
             FROM wallets ORDER BY user_id`)).rows,
        ledger: await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`),
        escrows: await num(
            `SELECT COUNT(*)::int AS n FROM escrows`)
    };

    await reapPaymentEvents({ db, process: observer });

    await reapPaymentEvents({
        db,
        process: async () => ({
            outcome: OUTCOME.FAIL, reason: "no credit path exists"
        })
    });

    await reapPaymentEvents({ db });

    const after = {
        wallets: (await db.query(
            `SELECT user_id, available_balance, locked_balance,
                    updated_at
             FROM wallets ORDER BY user_id`)).rows,
        ledger: await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`),
        escrows: await num(
            `SELECT COUNT(*)::int AS n FROM escrows`)
    };

    check("R1 no wallet balance changed",
        JSON.stringify(before.wallets) ===
            JSON.stringify(after.wallets));

    check("R2 wallets.updated_at was not even touched",
        before.wallets.every((w, i) =>
            String(w.updated_at) ===
                String(after.wallets[i].updated_at)));

    check("R3 no ledger row was written",
        before.ledger === after.ledger,
        `${before.ledger} -> ${after.ledger}`);

    check("R4 no escrow was created",
        before.escrows === after.escrows);

    check("R5 no event was marked CREDITED",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events
             WHERE status = 'CREDITED'`) === 0);

    // A processor that reports a credit is refused outright.
    await db.query("DELETE FROM payment_events");

    const forger = await makeEvent({
        ageMinutes: 30, userId: owner });

    const refusal = await rejects(() => reapPaymentEvents({
        db,
        process: async () => ({ outcome: "CREDITED" })
    }));

    check("R6 a processor claiming a credit is REFUSED",
        refusal !== null, "the sweep accepted a credit claim");

    check("R7 the refusal explains where crediting belongs",
        refusal && /transaction that moves the money/
            .test(refusal.message),
        refusal && refusal.message);

    check("R8 and the event is left retryable, not credited",
        await statusOf(forger.id) === "RECEIVED",
        await statusOf(forger.id));

    check("R9 nothing was written by the refused attempt",
        Number((await eventRow(forger.id)).attempt_count) === 0);

    // ========================================================
    section("S. production was never reachable");
    // ========================================================

    check("S1 every query in this file ran on the scratch " +
        "database",
        (await one("SELECT current_database() AS db")).db ===
            scratch);

    check("S2 the configured database is untouched by name",
        scratch !== productionName);

    check("S3 the harness still refuses production outright",
        (() => {
            try {
                assertNotProduction("pool_platform");
                return false;
            } catch {
                return true;
            }
        })());

    // ========================================================
    section("T. this phase contains no way to move money");
    // ========================================================

    const serviceRaw = read("server/payments/PaymentEventRecovery.js");
    const service = executableSource(serviceRaw);
    const migration = read(
        "database/migrations/008_payment_events.sql");

    check("T0 the comment stripper did real work",
        /UPDATE wallets/i.test(serviceRaw) === false ||
        serviceRaw.length > service.length);

    check("T1 no UPDATE wallets",
        !/\bUPDATE\s+wallets\b/i.test(service));

    check("T2 no INSERT INTO wallet_transactions",
        !/\bINSERT\s+INTO\s+wallet_transactions\b/i.test(service));

    check("T3 no escrow write",
        !/\b(INSERT\s+INTO|UPDATE)\s+escrows\b/i.test(service));

    check("T4 no wallet service is imported or called",
        !/WalletService|EscrowService|\.credit\(|\.debit\(|lockFunds/
            .test(service));

    // Matched as WRITE STATEMENTS - "UPDATE <table> ... SET" -
    // rather than as the word UPDATE, which also occurs in
    // "FOR UPDATE SKIP LOCKED". That clause is a row lock, not a
    // write, and an assertion that cannot tell the two apart
    // would fail on correct code.
    const updateTargets = [
        ...service.matchAll(/\bUPDATE\s+(\w+)\s+SET\b/gi)
    ].map((match) => match[1]);

    check("T5 the only table it writes is its own",
        updateTargets.length > 0 &&
        updateTargets.every((table) => table === "payment_events"),
        JSON.stringify(updateTargets));

    check("T6 it inserts nothing anywhere",
        !/\bINSERT\s+INTO\b/i.test(service));

    check("T7 it deletes nothing anywhere",
        !/\bDELETE\s+FROM\b/i.test(service));

    // The WORD is allowed and expected - TERMINAL_STATUSES has to
    // name CREDITED in order to exclude it. What is forbidden is
    // a statement that SETS it. Forbidding the word would fail on
    // the very constant that keeps credited events out of the
    // sweep.
    const statusWrites = [
        ...service.matchAll(
            /SET[\s\S]{0,200}?status\s*=\s*'([A-Z_]+)'/gi)
    ].map((match) => match[1]);

    // ---- T8 WIDENED, NOT WEAKENED ----
    //
    // Until Phase 010 Stage 6 this asserted FAILED was the only
    // status recovery could write, and that was true and
    // load-bearing: no processor existed that could resolve a
    // beneficiary, so a CREDITED assignment would have been a
    // claim nothing could substantiate.
    //
    // Stage 6 installed such a processor. Recovery is now the
    // sole owner of the event state machine and legitimately
    // writes three statuses, from four sites:
    //
    //   FAILED     recordProcessorFailure, after the money
    //              transaction has been rolled back
    //   CREDITED   claimOne, once the processor reports a credit
    //              it has already made on this client
    //   REJECTED   claimOne, a deliberate terminal refusal
    //   FAILED     claimOne, a processor that RETURNED failure
    //
    // The guard's purpose is unchanged: recovery must not gain
    // arbitrary status-writing capability. So the set is pinned
    // exactly rather than counted, and T8c below additionally
    // refuses any status that arrives through a parameter -
    // `status = $n` in a SET clause would let a caller write
    // anything at all, which is precisely the capability this
    // assertion exists to deny.
    //
    // Sorted before comparison because the extraction follows
    // source order, and a future reordering of these blocks is
    // not a behaviour change.
    const distinctStatusWrites =
        [...new Set(statusWrites)].sort();

    check("T8 recovery writes exactly three statuses, and only " +
        "these three",
        JSON.stringify(distinctStatusWrites) ===
            JSON.stringify(["CREDITED", "FAILED", "REJECTED"]),
        JSON.stringify(statusWrites));

    check("T8b CREDITED and REJECTED are explicit, deliberate " +
        "assignments - Stage 6 made both reachable",
        /status = 'CREDITED'/.test(service) &&
        /status = 'REJECTED'/.test(service) &&
        /status = 'FAILED'/.test(service),
        JSON.stringify(distinctStatusWrites));

    check("T8c no status is ever written from a parameter",
        !/SET[\s\S]{0,200}?status\s*=\s*\$/i.test(service),
        "a parameterised status assignment would let a caller " +
        "write any status it liked");

    check("T8d no status outside the 008 state machine is " +
        "assigned",
        distinctStatusWrites.every((value) =>
            ["RECEIVED", "CREDITED", "REJECTED", "FAILED"]
                .includes(value)),
        JSON.stringify(distinctStatusWrites));

    check("T8e the only table it writes is still payment_events",
        [...service.matchAll(/\bUPDATE\s+(\w+)\s+SET\b/gi)]
            .map((match) => match[1])
            .every((table) => table === "payment_events"),
        JSON.stringify(
            [...service.matchAll(/\bUPDATE\s+(\w+)\s+SET\b/gi)]
                .map((match) => match[1])));

    check("T9 no provider is named in the service",
        !/stripe|coinbase|paypal|binance|tron|circle/i
            .test(serviceRaw));

    check("T10 no provider is named in the migration",
        !/stripe|coinbase|paypal|binance|tron|circle/i
            .test(migration));

    check("T11 no secret or environment read",
        !/process\.env|SECRET|API_KEY|WEBHOOK_/i.test(service));

    check("T12 no signature verification leaked in here",
        !/verifySignature|createHmac|timingSafeEqual/
            .test(service));

    // Re-pointed at the Phase 011 Stage 4 boundary. Recovery
    // must still add no endpoint of its own; the one money route
    // that now exists is the reviewed withdrawal reservation, and
    // it is named rather than pattern-excused, so a /deposit or a
    // second withdrawal endpoint still fails here.
    //
    // ---- RE-POINTED 13 DEC 2026, NOT RELAXED ----
    // A second money-named route appeared, and it is a READ: the
    // admin panel (server/routes/admin.routes.js, mounted at
    // /api/admin behind authenticate + PLATFORM_ADMIN) lists
    // deposits and withdrawals for staff. AdminPanelTest pins that
    // router read-mostly - no INSERT / UPDATE / DELETE on any
    // money table - and exercises both lists. So the allowlist is
    // now per-file: the Stage 4 reviewed set anywhere, plus GET
    // /deposits and GET /withdrawals from the admin router only.
    // A /deposit or /withdrawal route in any other file, or a
    // non-GET one in the admin router, still fails here.
    check("T13 recovery added no deposit or withdrawal route - " +
        "only Stage 4's reviewed one exists",
        (() => {

            const declared = fs
                .readdirSync(path.join(REPO_ROOT, "server/routes"))
                .filter((n) => n.endsWith(".js"))
                .flatMap((n) => [...read(`server/routes/${n}`)
                    .matchAll(
                        /router\.(get|post|put|patch|delete)\(\s*"([^"]+)"/g)]
                    .map((m) => ({
                        file: n, method: m[1], path: m[2]
                    })));

            const reviewed = new Set([
                "/withdrawals",
                "/withdrawals/:id/cancel"
            ]);

            const adminReads = new Set(["/deposits", "/withdrawals"]);

            return declared.length > 10 &&
                declared
                    .filter((r) => /deposit|withdraw|payment/i.test(r.path))
                    .every((r) => reviewed.has(r.path) ||
                        (r.file === "admin.routes.js" &&
                            r.method === "get" &&
                            adminReads.has(r.path)));

        })());

    check("T14 no PaymentService exists",
        !fs.existsSync(path.join(
            REPO_ROOT, "server/payments/PaymentService.js")));

    check("T15 no provider dependency was added",
        !/stripe|coinbase|paypal|binance|@tronweb/i
            .test(read("package.json")));

    // ---- T16 WAS INVERTED, NOT DELETED ----
    //
    // Until Phase 010 Stage 6 this asserted the reaper installed
    // NO processor, which was true and load-bearing while no
    // processor could resolve a beneficiary. Stage 6 installs
    // one deliberately, so the assertion is turned around rather
    // than removed - the same treatment WalletLedgerHardening
    // Test N5 got when Stage 4 made external identity reachable.
    //
    // What it now guards is that the wiring points at the
    // reviewed processor and nothing else: an anonymous inline
    // function here would be a credit path that no test covers.
    check("T16 the reaper installs the reviewed credit processor",
        /reapPaymentEvents\(\{\s*\n\s*process:\s*creditPaymentEvent/
            .test(read("server/server.js")),
        "server.js must pass creditPaymentEvent by name");

    check("T16b and imports it from the reviewed module",
        /from "\.\/payments\/PaymentCreditProcessor\.js"/
            .test(read("server/server.js")));

    check("T16c the sweep is still the ONLY caller in server.js",
        (read("server/server.js")
            .match(/reapPaymentEvents\(/g) || []).length === 1);

} finally {

    if (db) {
        await db.end().catch(() => {});
    }

    if (appPool) {
        await appPool.end().catch(() => {});
    }

    await cleanupScratchDatabase(scratch);

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
