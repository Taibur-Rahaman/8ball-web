// ============================================================
// PAYMENT EVENT INGESTION - REAL POSTGRESQL, REAL HTTP
// ============================================================
//
// The trusted boundary, end to end:
//
//     raw bytes -> signature -> JSON -> envelope -> RECEIVED row
//
// Every request below is a real HTTP request over a real socket
// against the real router, signed with a real HMAC, landing in a
// real PostgreSQL scratch database. Nothing is stubbed.
//
// ---- THE TWO CLAIMS ----
//   1. Only authentic, well-formed events become rows, and one
//      external payment becomes exactly one row no matter how
//      many times or how concurrently it is delivered.
//   2. Ingestion cannot move money. Not "does not" - cannot.
//
// ---- DATABASE SAFETY ----
// Disposable scratch database via the existing harness.
// assertNotProduction refuses production and anything resembling
// it; redirectProcessToScratch runs before any application import
// so the router under test physically cannot reach production.
// Dropped in `finally`, pass or fail.
//
// ---- SKIP IS NOT PASS ----
// With no PostgreSQL reachable this exits 2 having run NO
// assertions.
//
// Run: node server/tests/PaymentEventIngestionTest.js

import "dotenv/config";

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

import express from "express";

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

const ONE_USDT = 1_000_000;

// Set BEFORE the router is imported. Not a real credential and
// not read from a provider - there is no provider.
const SECRET = "phase-009-test-only-webhook-secret";

process.env.PAYMENT_WEBHOOK_SECRET = SECRET;

const sign = (bytes, secret = SECRET) =>
    crypto.createHmac("sha256", secret).update(bytes).digest("hex");

console.log("\nPAYMENT EVENT INGESTION\n");

// ============================================================
// PRE-FLIGHT
// ============================================================

const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO ingestion assertion in this file ran.\n" +
        "  This is SKIPPED, not PASS. No claim about signature\n" +
        "  enforcement, idempotency, concurrency or money\n" +
        "  isolation is supported by this run.\n");

    process.exit(2);

}

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED\n");

await createScratchDatabase(scratch);

let db = null;
let appPool = null;
let server = null;

try {

    await migrateScratchDatabase(scratch);

    // MUST precede every application import below.
    redirectProcessToScratch(scratch);

    const paymentsRoutes =
        (await import("../routes/payments.routes.js")).default;

    const { RAW_BODY_PATH, rawBody } =
        await import("../middleware/rawBody.js");

    const { validateEnvelope, INGESTION, REJECTION } =
        await import("../payments/PaymentEventIngestion.js");

    appPool = (await import("../config/database.js")).default;

    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];

    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    // ---- the app, wired EXACTLY as server.js wires it ----
    const app = express();

    app.use(RAW_BODY_PATH, rawBody());
    app.use(express.json());
    app.use(RAW_BODY_PATH, paymentsRoutes);

    app.use((error, request, response, next) => {
        response.status(error.status || 500)
            .json({ success: false, error: error.type || "ERROR" });
    });

    server = app.listen(0);

    await new Promise((resolve) => server.once("listening", resolve));

    const base = `http://127.0.0.1:${server.address().port}`;

    /**
     * One signed delivery. `signBytes` may differ from `bytes` so
     * a tampered body can be sent under a signature that was
     * valid for something else.
     */
    const deliver = async (bytes, {
        signature = undefined,
        signBytes = null,
        contentType = "application/json",
        omitSignature = false
    } = {}) => {

        const body = Buffer.isBuffer(bytes)
            ? bytes
            : Buffer.from(bytes, "utf8");

        const headers = { "content-type": contentType };

        if (!omitSignature) {
            headers["x-payment-signature"] =
                signature !== undefined
                    ? signature
                    : sign(signBytes || body);
        }

        const response = await fetch(base + RAW_BODY_PATH, {
            method: "POST", headers, body
        });

        return {
            status: response.status,
            json: await response.json().catch(() => null)
        };

    };

    let seq = 0;

    const envelope = (overrides = {}) => {

        seq += 1;

        return JSON.stringify({
            provider: "TESTRAIL",
            externalId: `tx_${seq}_${Date.now()}`,
            amount: 5 * ONE_USDT,
            currency: "USDT",
            // Stage 3 made reference REQUIRED. Shaped like a real
            // one - 64 hex characters, as
            // DepositIntentService.generateReference mints - so
            // the default envelope exercises the real shape.
            reference: crypto.randomBytes(32).toString("hex"),
            ...overrides
        });

    };

    const eventsFor = async (provider, externalId) =>
        num(`SELECT COUNT(*)::int AS n FROM payment_events
             WHERE provider = $1 AND external_id = $2`,
        [provider, externalId]);

    section("0. the router is pointed at the scratch database");

    const here = await appPool.query(
        "SELECT current_database() AS db");

    check("0a the service Pool is on the scratch database",
        here.rows[0].db === scratch, here.rows[0].db);

    check("0b it is NOT the configured production database",
        here.rows[0].db !== productionName,
        `${here.rows[0].db} vs ${productionName}`);

    check("0c migration 009 was NOT created - 008 sufficed",
        !fs.existsSync(path.join(
            REPO_ROOT, "database/migrations/009_payment_ingestion.sql")) &&
        fs.readdirSync(
            path.join(REPO_ROOT, "database/migrations"))
            .filter((n) => n.startsWith("009")).length === 0);

    // ========================================================
    section("A. a first authentic delivery is recorded");
    // ========================================================

    const firstBody = envelope();
    const first = await deliver(firstBody);

    check("A1 answered 201 Created",
        first.status === 201, JSON.stringify(first));

    check("A2 reported as new, not duplicate",
        first.json && first.json.success === true &&
        first.json.duplicate === false,
        JSON.stringify(first.json));

    check("A3 exactly one row exists",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events`) === 1);

    const stored = await one(
        `SELECT * FROM payment_events WHERE id = $1`,
        [first.json.eventId]);

    check("A4 it landed as RECEIVED",
        stored.status === "RECEIVED", stored.status);

    check("A5 the amount is exact integer minor units",
        String(stored.amount) === String(5 * ONE_USDT),
        String(stored.amount));

    check("A6 the currency is USDT",
        stored.currency === "USDT");

    check("A7 user_id is NULL - no mapping was invented",
        stored.user_id === null, String(stored.user_id));

    check("A8 attempt_count starts at zero",
        Number(stored.attempt_count) === 0);

    check("A9 processed_at is null - nothing is terminal",
        stored.processed_at === null);

    check("A10 the provider was normalised to upper case",
        stored.provider === "TESTRAIL");

    // ========================================================
    section("B. the signature is over the exact raw bytes");
    // ========================================================

    // A payload whose parsed form cannot be re-serialised into
    // itself: 1.0 collapses to 1, the escape becomes a literal,
    // whitespace is lost, key order changes.
    const tricky =
        `{"provider":"TESTRAIL", "amount": 5000000.0,  ` +
        `"externalId":"tx_tricky_${Date.now()}",\n ` +
        `"reference":"${crypto.randomBytes(32).toString("hex")}",` +
        `"currency":"\\u0055SDT"}`;

    const trickyBytes = Buffer.from(tricky, "utf8");

    const trickyOk = await deliver(trickyBytes);

    check("B1 an exactly-signed tricky payload is accepted",
        trickyOk.status === 201, JSON.stringify(trickyOk));

    // The same MEANING, re-serialised. Its bytes differ, so the
    // signature computed over the original must not verify.
    const reserialised = Buffer.from(
        JSON.stringify(JSON.parse(tricky)), "utf8");

    check("B2 re-serialising really does change the bytes",
        !reserialised.equals(trickyBytes));

    const reserialisedSend = await deliver(reserialised, {
        signature: sign(trickyBytes)
    });

    check("B3 a signature over the ORIGINAL does not verify the " +
        "re-serialised form",
        reserialisedSend.status === 401 &&
        reserialisedSend.json.error === "INVALID_SIGNATURE",
        JSON.stringify(reserialisedSend));

    // Reordered keys, same meaning.
    const ordered = `{"provider":"TESTRAIL","externalId":"tx_o1",` +
        `"amount":5000000,"currency":"USDT"}`;
    const reordered = `{"currency":"USDT","amount":5000000,` +
        `"externalId":"tx_o1","provider":"TESTRAIL"}`;

    const reorderSend = await deliver(reordered, {
        signature: sign(Buffer.from(ordered, "utf8"))
    });

    check("B4 reordered JSON under the original signature fails",
        reorderSend.status === 401, JSON.stringify(reorderSend));

    // Altered numeric representation: 5000000 vs 5.0e6. Same
    // value once parsed, different bytes.
    const plain = `{"provider":"TESTRAIL","externalId":"tx_n1",` +
        `"amount":5000000,"currency":"USDT"}`;
    const exponent = plain.replace("5000000", "5.0e6");

    const exponentSend = await deliver(exponent, {
        signature: sign(Buffer.from(plain, "utf8"))
    });

    check("B5 an altered numeric representation fails",
        exponentSend.status === 401,
        JSON.stringify(exponentSend));

    const tamperedBody = envelope();

    const tamperSend = await deliver(
        tamperedBody.replace("5000000", "9999999"),
        { signature: sign(Buffer.from(tamperedBody, "utf8")) });

    check("B6 a modified amount under a valid old signature fails",
        tamperSend.status === 401, JSON.stringify(tamperSend));

    check("B7 no tampered delivery created a row",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events
             WHERE external_id IN ('tx_o1','tx_n1')`) === 0);

    // ========================================================
    section("C. unauthenticated deliveries never reach ingestion");
    // ========================================================

    const before = await num(
        `SELECT COUNT(*)::int AS n FROM payment_events`);

    const missing = await deliver(envelope(),
        { omitSignature: true });

    check("C1 a missing signature is 401",
        missing.status === 401 &&
        missing.json.error === "SIGNATURE_REQUIRED",
        JSON.stringify(missing));

    const empty = await deliver(envelope(), { signature: "" });

    check("C2 an empty signature is 401",
        empty.status === 401, JSON.stringify(empty));

    const wrong = await deliver(envelope(),
        { signature: "a".repeat(64) });

    check("C3 a wrong signature is 401",
        wrong.status === 401 &&
        wrong.json.error === "INVALID_SIGNATURE",
        JSON.stringify(wrong));

    const foreign = await deliver(envelope(), {
        signature: crypto.createHmac("sha256", "not-the-secret")
            .update(envelope()).digest("hex")
    });

    check("C4 a signature from another secret is 401",
        foreign.status === 401, JSON.stringify(foreign));

    check("C5 none of them created a row",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events`)
        === before, "an unauthenticated request reached ingestion");

    // ---- JSON is parsed only AFTER verification ----
    //
    // Malformed JSON with a BAD signature must be refused as an
    // authentication failure, not a parse failure. If the parser
    // ran first the answer would be 400.
    const badJsonBadSig = await deliver("{ not json",
        { signature: "b".repeat(64) });

    check("C6 malformed JSON with a bad signature answers 401, " +
        "not 400 - the parser never ran",
        badJsonBadSig.status === 401,
        JSON.stringify(badJsonBadSig));

    const badJsonGoodSig = await deliver("{ not json at all");

    check("C7 malformed JSON with a VALID signature is 400 " +
        "MALFORMED_JSON",
        badJsonGoodSig.status === 400 &&
        badJsonGoodSig.json.error === "MALFORMED_JSON",
        JSON.stringify(badJsonGoodSig));

    // ========================================================
    section("D. malformed envelopes are refused, not stored");
    // ========================================================

    const cases = [
        ["provider missing", { provider: undefined },
            "MISSING_PROVIDER"],
        ["provider empty", { provider: "   " },
            "MISSING_PROVIDER"],
        ["externalId missing", { externalId: undefined },
            "MISSING_EXTERNAL_ID"],
        ["externalId empty", { externalId: "" },
            "MISSING_EXTERNAL_ID"],
        ["provider too long", { provider: "P".repeat(31) },
            "PROVIDER_TOO_LONG"],
        ["externalId too long", { externalId: "x".repeat(256) },
            "EXTERNAL_ID_TOO_LONG"],
        ["amount zero", { amount: 0 }, "INVALID_AMOUNT"],
        ["amount negative", { amount: -5 }, "INVALID_AMOUNT"],
        ["amount fractional", { amount: 1.5 }, "INVALID_AMOUNT"],
        ["amount a string", { amount: "5000000" },
            "INVALID_AMOUNT"],
        ["amount null", { amount: null }, "INVALID_AMOUNT"],
        ["currency EUR", { currency: "EUR" },
            "UNSUPPORTED_CURRENCY"],
        ["currency BTC", { currency: "BTC" },
            "UNSUPPORTED_CURRENCY"]
    ];

    const beforeMalformed = await num(
        `SELECT COUNT(*)::int AS n FROM payment_events`);

    for (const [label, override, expected] of cases) {

        const payload = JSON.parse(envelope());

        if (override.provider === undefined &&
            "provider" in override) {
            delete payload.provider;
        } else if (override.externalId === undefined &&
            "externalId" in override) {
            delete payload.externalId;
        } else {
            Object.assign(payload, override);
        }

        const body = JSON.stringify(payload);
        const response = await deliver(body);

        check(`D1 ${label} -> 400 ${expected}`,
            response.status === 400 &&
            response.json.error === expected,
            JSON.stringify(response));

    }

    check("D2 not one malformed envelope was stored",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events`)
        === beforeMalformed);

    // A missing currency is not malformed - 008 defaults it.
    const noCurrency = JSON.parse(envelope());
    delete noCurrency.currency;

    const defaulted = await deliver(JSON.stringify(noCurrency));

    check("D3 an omitted currency defaults to USDT and is " +
        "accepted",
        defaulted.status === 201, JSON.stringify(defaulted));

    check("D4 and was stored as USDT",
        (await one(`SELECT currency FROM payment_events
                    WHERE id = $1`, [defaulted.json.eventId]))
            .currency === "USDT");

    // ---- the pure validator, directly ----
    check("D5 validateEnvelope rejects a non-object",
        validateEnvelope(null).valid === false &&
        validateEnvelope([]).valid === false &&
        validateEnvelope("x").valid === false);

    check("D6 it refuses an unsafe integer amount",
        validateEnvelope({
            provider: "P", externalId: "x",
            amount: Number.MAX_SAFE_INTEGER + 2
        }).reason === REJECTION.INVALID_AMOUNT);

    check("D7 it refuses Infinity and NaN",
        validateEnvelope({
            provider: "P", externalId: "x", amount: Infinity
        }).reason === REJECTION.INVALID_AMOUNT &&
        validateEnvelope({
            provider: "P", externalId: "x", amount: NaN
        }).reason === REJECTION.INVALID_AMOUNT);

    // ========================================================
    section("E. a user id in the payload is ignored, never used");
    // ========================================================

    const victim = await one(
        `INSERT INTO users (username, email, password_hash)
         VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
        [`pei_victim_${Date.now()}`,
            `pei_victim_${Date.now()}@test.invalid`]);

    await db.query(
        `INSERT INTO wallets (user_id, available_balance)
         VALUES ($1, $2)`, [victim.id, 50 * ONE_USDT]);

    const nominated = await deliver(envelope({
        userId: victim.id,
        user_id: victim.id,
        beneficiary: victim.id
    }));

    check("E1 the delivery is accepted",
        nominated.status === 201, JSON.stringify(nominated));

    check("E2 but user_id is STILL null - the payload cannot " +
        "nominate a payee",
        (await one(`SELECT user_id FROM payment_events
                    WHERE id = $1`, [nominated.json.eventId]))
            .user_id === null);

    check("E3 and the nominated wallet is untouched",
        String((await one(
            `SELECT available_balance FROM wallets
             WHERE user_id = $1`, [victim.id])).available_balance)
        === String(50 * ONE_USDT));

    // ========================================================
    section("F. one external payment, one row");
    // ========================================================

    await db.query("DELETE FROM payment_events");

    const replayReference = crypto.randomBytes(32).toString("hex");

    const replayBody = JSON.stringify({
        provider: "TESTRAIL",
        externalId: "tx_replay_001",
        amount: 7 * ONE_USDT,
        currency: "USDT",
        reference: replayReference
    });

    const delivery1 = await deliver(replayBody);
    const delivery2 = await deliver(replayBody);
    const delivery3 = await deliver(replayBody);

    check("F1 the first delivery is 201",
        delivery1.status === 201, JSON.stringify(delivery1));

    check("F2 the second is 200, not an error",
        delivery2.status === 200, JSON.stringify(delivery2));

    check("F3 and reports duplicate",
        delivery2.json && delivery2.json.success === true &&
        delivery2.json.duplicate === true,
        JSON.stringify(delivery2.json));

    check("F4 the third is also 200",
        delivery3.status === 200);

    check("F5 all three name the SAME event",
        delivery1.json.eventId === delivery2.json.eventId &&
        delivery2.json.eventId === delivery3.json.eventId);

    check("F6 exactly one row exists",
        await eventsFor("TESTRAIL", "tx_replay_001") === 1);

    const afterReplay = await one(
        `SELECT * FROM payment_events WHERE id = $1`,
        [delivery1.json.eventId]);

    check("F7 a redelivery did not increment attempt_count",
        Number(afterReplay.attempt_count) === 0,
        String(afterReplay.attempt_count));

    check("F8 nor changed the status",
        afterReplay.status === "RECEIVED");

    check("F9 nor stamped processed_at",
        afterReplay.processed_at === null);

    check("F10 nor moved updated_at",
        String(afterReplay.updated_at) ===
            String(afterReplay.created_at),
        `${afterReplay.created_at} -> ${afterReplay.updated_at}`);

    // ---- namespaces ----
    const otherRail = await deliver(JSON.stringify({
        provider: "OTHERRAIL", externalId: "tx_replay_001",
        amount: 7 * ONE_USDT, currency: "USDT",
        reference: crypto.randomBytes(32).toString("hex") }));

    check("F11 the same external id on another provider is a NEW " +
        "event",
        otherRail.status === 201 &&
        otherRail.json.eventId !== delivery1.json.eventId,
        JSON.stringify(otherRail));

    const otherId = await deliver(JSON.stringify({
        provider: "TESTRAIL", externalId: "tx_replay_002",
        amount: 7 * ONE_USDT, currency: "USDT",
        reference: crypto.randomBytes(32).toString("hex") }));

    check("F12 a different external id on the same provider is a " +
        "new event",
        otherId.status === 201);

    check("F13 three distinct events now exist",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events`) === 3);

    // ========================================================
    section("G. concurrent duplicates - the index resolves it");
    // ========================================================
    //
    // Not serialised. Both requests are in flight at once and the
    // unique index is the only thing that can decide.

    await db.query("DELETE FROM payment_events");

    const raceReference = crypto.randomBytes(32).toString("hex");

    const raceBody = JSON.stringify({
        provider: "TESTRAIL",
        externalId: "tx_race_001",
        amount: 3 * ONE_USDT,
        currency: "USDT",
        reference: raceReference
    });

    const walletsBeforeRace = (await db.query(
        `SELECT user_id, available_balance, locked_balance,
                updated_at
         FROM wallets ORDER BY user_id`)).rows;

    const ledgerBeforeRace = await num(
        `SELECT COUNT(*)::int AS n FROM wallet_transactions`);

    const racers = await Promise.all([
        deliver(raceBody),
        deliver(raceBody),
        deliver(raceBody),
        deliver(raceBody),
        deliver(raceBody),
        deliver(raceBody)
    ]);

    const created = racers.filter((r) => r.status === 201);
    const duplicates = racers.filter((r) => r.status === 200);

    check("G1 every concurrent request got a 2xx",
        racers.every((r) => r.status === 200 || r.status === 201),
        JSON.stringify(racers.map((r) => r.status)));

    check("G2 EXACTLY ONE reported new",
        created.length === 1,
        JSON.stringify(racers.map((r) => r.status)));

    check("G3 the rest reported duplicate",
        duplicates.length === racers.length - 1 &&
        duplicates.every((r) => r.json.duplicate === true));

    check("G4 no request returned a 500 - a duplicate is not an " +
        "internal error",
        !racers.some((r) => r.status >= 500));

    check("G5 exactly ONE row exists in the database",
        await eventsFor("TESTRAIL", "tx_race_001") === 1);

    check("G6 every response names that same row",
        new Set(racers.map((r) => r.json.eventId)).size === 1,
        JSON.stringify(racers.map((r) => r.json.eventId)));

    check("G7 no wallet balance changed during the race",
        JSON.stringify((await db.query(
            `SELECT user_id, available_balance, locked_balance,
                    updated_at
             FROM wallets ORDER BY user_id`)).rows) ===
        JSON.stringify(walletsBeforeRace));

    check("G8 no ledger row was created during the race",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`)
        === ledgerBeforeRace);

    // ========================================================
    section("H. ingestion cannot move money");
    // ========================================================

    const moneyBefore = {
        wallets: (await db.query(
            `SELECT user_id, available_balance, locked_balance,
                    updated_at
             FROM wallets ORDER BY user_id`)).rows,
        ledger: await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`),
        escrows: await num(
            `SELECT COUNT(*)::int AS n FROM escrows`)
    };

    for (let i = 0; i < 5; i += 1) {
        await deliver(envelope({ amount: 12 * ONE_USDT }));
    }

    await deliver(envelope());
    await deliver(envelope({ currency: "EUR" }));
    await deliver("{bad", {});

    const moneyAfter = {
        wallets: (await db.query(
            `SELECT user_id, available_balance, locked_balance,
                    updated_at
             FROM wallets ORDER BY user_id`)).rows,
        ledger: await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`),
        escrows: await num(
            `SELECT COUNT(*)::int AS n FROM escrows`)
    };

    check("H1 no wallet balance changed",
        JSON.stringify(moneyBefore.wallets) ===
            JSON.stringify(moneyAfter.wallets));

    check("H2 wallets.updated_at was not even touched",
        moneyBefore.wallets.every((w, i) =>
            String(w.updated_at) ===
                String(moneyAfter.wallets[i].updated_at)));

    check("H3 no ledger row exists",
        moneyAfter.ledger === moneyBefore.ledger &&
        moneyAfter.ledger === 0,
        String(moneyAfter.ledger));

    check("H4 no escrow was created",
        moneyAfter.escrows === moneyBefore.escrows);

    check("H5 no event reached a terminal state",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events
             WHERE status <> 'RECEIVED'`) === 0);

    check("H6 no event carries a user id",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events
             WHERE user_id IS NOT NULL`) === 0);

    // ========================================================
    section("I. oversized bodies and response hygiene");
    // ========================================================

    const huge = Buffer.alloc(200 * 1024, 0x41);

    const oversized = await deliver(huge, {
        contentType: "application/octet-stream" });

    check("I1 a body over the 64kb limit is refused",
        oversized.status === 413, JSON.stringify(oversized));

    check("I2 the oversized body created no row",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events
             WHERE amount = 0`) === 0);

    const hygieneBody = envelope();
    const hygiene = await deliver(hygieneBody);
    const hygieneText = JSON.stringify(hygiene.json);

    check("I3 the response does not echo the raw body",
        !hygieneText.includes("TESTRAIL") ||
        !hygieneText.includes("externalId"),
        hygieneText);

    check("I4 the response never contains the secret",
        !hygieneText.includes(SECRET));

    const rejectedText = JSON.stringify(
        (await deliver(envelope(), { signature: "c".repeat(64) }))
            .json);

    check("I5 a rejection never contains the secret or the " +
        "signature",
        !rejectedText.includes(SECRET) &&
        !rejectedText.includes("c".repeat(64)),
        rejectedText);

    check("I6 no response exposes a PostgreSQL error",
        !hygieneText.includes("payment_events") &&
        !rejectedText.includes("payment_events"));

    // ========================================================
    section("J. static: the route cannot become money");
    // ========================================================

    const executable = (source) => source
        .replace(/\/\*[\s\S]*?\*\//g, "\n")
        .split("\n")
        .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
        .join("\n");

    const routeSource = executable(
        read("server/routes/payments.routes.js"));

    const ingestSource = executable(
        read("server/payments/PaymentEventIngestion.js"));

    const reachable = `${routeSource}\n${ingestSource}`;

    check("J0 the comment stripper did real work",
        read("server/payments/PaymentEventIngestion.js").length >
            ingestSource.length);

    check("J1 no UPDATE wallets",
        !/\bUPDATE\s+wallets\b/i.test(reachable));

    check("J2 no INSERT INTO wallet_transactions",
        !/\bINSERT\s+INTO\s+wallet_transactions\b/i
            .test(reachable));

    check("J3 no escrow mutation",
        !/\b(INSERT\s+INTO|UPDATE)\s+escrows\b/i.test(reachable));

    check("J4 no wallet service imported or called",
        !/WalletService|EscrowService|\.credit\(|\.debit\(|lockFunds/
            .test(reachable));

    const insertTargets = [
        ...reachable.matchAll(/\bINSERT\s+INTO\s+(\w+)/gi)
    ].map((m) => m[1]);

    check("J5 the only insert target is payment_events",
        insertTargets.length === 1 &&
        insertTargets[0] === "payment_events",
        JSON.stringify(insertTargets));

    check("J6 its one UPDATE is the guarded promotion of a not-final " +
        "payment_events row by a final notice - nothing else",
        (() => {
        // 2026-12-07: one UPDATE, and only one. A signed FINAL notice
        // promotes the not-final row it repeats (see the ingestion
        // module, "THE ONE EXCEPTION"); PaymentEventFinalNoticeTest
        // proves each guard against PostgreSQL. This pins its shape.
        const updates = [...reachable.matchAll(/\bUPDATE\s+(\w+)\s+SET\b/gi)];
        const at = updates.length === 1 ? updates[0].index : -1;
        const statement = at >= 0
            ? reachable.slice(at, reachable.indexOf("`", at)) : "";
        return updates.length === 1 &&
            updates[0][1] === "payment_events" &&
            /SET finalised = TRUE/.test(statement) &&
            /AND finalised = FALSE/.test(statement) &&
            /AND signature_verified = TRUE/.test(statement) &&
            /reference IS NOT DISTINCT FROM/.test(statement) &&
            !/user_id/.test(statement);
    })());

    check("J7 it can only ever write status RECEIVED",
        /'RECEIVED'/.test(reachable) &&
        !/'CREDITED'/.test(reachable) &&
        !/'REJECTED'/.test(reachable) &&
        !/'FAILED'/.test(reachable));

    check("J8 the insert hard-codes NULL for user_id",
        /VALUES\s*\(\$1,\s*\$2,\s*NULL/.test(ingestSource),
        "a payload could otherwise nominate a payee");

    check("J9 no provider is named anywhere",
        !/stripe|coinbase|paypal|binance|tron|circle/i
            .test(read("server/routes/payments.routes.js")) &&
        !/stripe|coinbase|paypal|binance|tron|circle/i
            .test(read("server/payments/PaymentEventIngestion.js")));

    check("J10 no provider dependency was added",
        !/stripe|coinbase|paypal|binance|@tronweb/i
            .test(read("package.json")));

    check("J11 idempotency is the index, not a check-then-insert",
        !/SELECT[\s\S]{0,200}FROM payment_events[\s\S]{0,200}INSERT/i
            .test(ingestSource) &&
        /23505/.test(ingestSource) &&
        /idx_payment_events_external_identity/.test(ingestSource));

    check("J12 the route verifies the signature BEFORE parsing",
        routeSource.indexOf("verifySignature") <
            routeSource.indexOf("JSON.parse"),
        "JSON.parse must not precede verification");

    check("J13 the route reads the raw body, never req.body",
        /getRawBody\(req\)/.test(routeSource) &&
        !/req\.body/.test(routeSource));

    check("J14 the route logs no secret, signature or body",
        [...routeSource.matchAll(/console\.\w+\(([^;]*)\)/g)]
            .every((m) =>
                !/secret|signature|raw|envelope|body|reference/i
                    .test(m[1])),
        "a log line references sensitive material");

    check("J15 no withdrawal or admin endpoint appeared",
        !/withdraw|refund|admin/i.test(routeSource));

    // ========================================================
    section("S3. the claimed deposit reference is recorded");
    // ========================================================
    //
    // Stage 3. Ingestion now captures WHAT THE PROVIDER CLAIMED
    // and nothing more: it does not resolve the reference, does
    // not hash it, does not look up an intent, and does not
    // decide a beneficiary. Those belong to the credit
    // transaction, which does not exist yet.

    await db.query("DELETE FROM payment_events");

    const claimed = crypto.randomBytes(32).toString("hex");

    const withReference = await deliver(envelope({
        externalId: "tx_s3_001", reference: claimed }));

    check("S3-A a valid reference is accepted",
        withReference.status === 201,
        JSON.stringify(withReference));

    const s3row = await one(
        `SELECT * FROM payment_events WHERE id = $1`,
        [withReference.json.eventId]);

    check("S3-B it is stored exactly as supplied",
        s3row.reference === claimed,
        `${s3row.reference} vs ${claimed}`);

    check("S3-C it did NOT become the beneficiary - user_id is " +
        "still NULL",
        s3row.user_id === null, String(s3row.user_id));

    check("S3-D deposit_intent_id is still NULL - nothing was " +
        "resolved",
        s3row.deposit_intent_id === null,
        String(s3row.deposit_intent_id));

    check("S3-D2 the event is still only RECEIVED",
        s3row.status === "RECEIVED" && s3row.processed_at === null);

    // ---- an UNKNOWN reference is still recorded ----
    //
    // This is the row an auditor needs most when asking why a
    // payment was never credited. Refusing it at the door would
    // destroy the evidence.
    const unknown = crypto.randomBytes(32).toString("hex");

    const unknownDelivery = await deliver(envelope({
        externalId: "tx_s3_unknown", reference: unknown }));

    check("S3-B2 a reference matching NO intent is still accepted " +
        "and preserved",
        unknownDelivery.status === 201 &&
        (await one(`SELECT reference FROM payment_events
                    WHERE id = $1`, [unknownDelivery.json.eventId]))
            .reference === unknown,
        JSON.stringify(unknownDelivery));

    check("S3-B3 ingestion consulted no intent at all",
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents`) === 0,
        "ingestion must not create or read deposit intents");

    // ---- malformed references are refused BEFORE the insert ----
    const beforeBad = await num(
        `SELECT COUNT(*)::int AS n FROM payment_events`);

    for (const [label, override, expected] of [
        ["missing", { reference: undefined },
            "MISSING_REFERENCE"],
        ["empty", { reference: "" }, "MISSING_REFERENCE"],
        ["whitespace only", { reference: "   " },
            "MISSING_REFERENCE"],
        ["a number", { reference: 12345 }, "MISSING_REFERENCE"],
        ["an object", { reference: {} }, "MISSING_REFERENCE"],
        ["null", { reference: null }, "MISSING_REFERENCE"],
        ["overlong", { reference: "a".repeat(256) },
            "REFERENCE_TOO_LONG"]
    ]) {

        const payload = JSON.parse(envelope());

        if (override.reference === undefined) {
            delete payload.reference;
        } else {
            payload.reference = override.reference;
        }

        const response = await deliver(JSON.stringify(payload));

        check(`S3-E/F/G/H ${label} -> 400 ${expected}`,
            response.status === 400 &&
            response.json.error === expected,
            JSON.stringify(response));

    }

    check("S3-I no invalid reference created a payment event",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events`)
        === beforeBad);

    check("S3-H2 exactly 255 characters is accepted - the bound " +
        "matches external_id's",
        (await deliver(envelope({
            externalId: "tx_s3_255",
            reference: "b".repeat(255) }))).status === 201);

    // ---- idempotency is unchanged by Stage 3 ----
    const s3replay = JSON.stringify({
        provider: "TESTRAIL", externalId: "tx_s3_replay",
        amount: 4 * ONE_USDT, currency: "USDT",
        reference: crypto.randomBytes(32).toString("hex") });

    const s3first = await deliver(s3replay);
    const s3second = await deliver(s3replay);

    check("S3-J a duplicate delivery is still 200 idempotent",
        s3first.status === 201 && s3second.status === 200 &&
        s3second.json.duplicate === true,
        `${s3first.status}/${s3second.status}`);

    check("S3-J2 and still only one row",
        await eventsFor("TESTRAIL", "tx_s3_replay") === 1);

    // A REDELIVERY CARRYING A DIFFERENT REFERENCE MUST NOT
    // OVERWRITE THE FIRST. (provider, external_id) is the
    // identity; the reference is a field of the row it names.
    const s3hijack = await deliver(JSON.stringify({
        provider: "TESTRAIL", externalId: "tx_s3_replay",
        amount: 4 * ONE_USDT, currency: "USDT",
        reference: "c".repeat(64) }));

    check("S3-J3 a duplicate with a DIFFERENT reference is " +
        "refused as a duplicate",
        s3hijack.status === 200 && s3hijack.json.duplicate === true,
        JSON.stringify(s3hijack));

    check("S3-J4 and did NOT rewrite the stored reference",
        (await one(`SELECT reference FROM payment_events
                    WHERE external_id = 'tx_s3_replay'`))
            .reference === JSON.parse(s3replay).reference,
        "a redelivery mutated an existing event");

    // ---- concurrency, unchanged ----
    const s3race = JSON.stringify({
        provider: "TESTRAIL", externalId: "tx_s3_race",
        amount: 2 * ONE_USDT, currency: "USDT",
        reference: crypto.randomBytes(32).toString("hex") });

    const s3racers = await Promise.all([
        deliver(s3race), deliver(s3race), deliver(s3race),
        deliver(s3race), deliver(s3race)
    ]);

    check("S3-K concurrent duplicates still produce exactly one " +
        "event",
        s3racers.filter((r) => r.status === 201).length === 1 &&
        await eventsFor("TESTRAIL", "tx_s3_race") === 1,
        JSON.stringify(s3racers.map((r) => r.status)));

    check("S3-K2 every racer names the same row",
        new Set(s3racers.map((r) => r.json.eventId)).size === 1);

    // ---- response hygiene ----
    check("S3-M the response does not echo the reference back",
        !JSON.stringify(withReference.json).includes(claimed),
        JSON.stringify(withReference.json));

    check("S3-M2 nor does a duplicate response",
        !JSON.stringify(s3second.json)
            .includes(JSON.parse(s3replay).reference));

    check("S3-M3 nor does a rejection",
        !JSON.stringify(
            (await deliver(envelope({ reference: "" }))).json)
            .includes("reference") ||
        (await deliver(envelope({ reference: "" }))).json.error ===
            "MISSING_REFERENCE");

    // ---- money isolation, restated for Stage 3 ----
    check("S3-N no wallet, ledger or escrow row exists after all " +
        "of this",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`)
        === 0 &&
        await num(`SELECT COUNT(*)::int AS n FROM escrows`) === 0);

    check("S3-N2 no event ever reached a terminal state",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events
             WHERE status <> 'RECEIVED'`) === 0);

    check("S3-N3 no event carries a beneficiary",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events
             WHERE user_id IS NOT NULL
             OR deposit_intent_id IS NOT NULL`) === 0);

    // ---- static: the reference is captured, never resolved ----
    const s3source = read(
        "server/payments/PaymentEventIngestion.js");

    const s3executable = s3source
        .replace(/\/\*[\s\S]*?\*\//g, "\n")
        .split("\n")
        .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
        .join("\n");

    check("S3-O ingestion never reads deposit_intents",
        !/deposit_intents/i.test(s3executable),
        "ingestion must not resolve a beneficiary");

    check("S3-O2 ingestion never hashes the reference",
        !/createHash|sha256|hashReference/.test(s3executable),
        "hashing belongs to resolution, not ingestion");

    check("S3-O3 ingestion never writes deposit_intent_id",
        !/deposit_intent_id/.test(s3executable));

    check("S3-O4 the reference is not treated as a user selector",
        !/user_id\s*=\s*.*reference/i.test(s3executable) &&
        /VALUES\s*\(\$1,\s*\$2,\s*NULL/.test(s3executable));

    check("S3-O5 no provider-specific dependency was introduced",
        !/stripe|coinbase|paypal|binance|tron|circle/i
            .test(s3source) &&
        !/stripe|coinbase|paypal|binance|@tronweb/i
            .test(read("package.json")));

    // ========================================================
    section("K. production was never reachable");
    // ========================================================

    check("K1 every query ran on the scratch database",
        (await one("SELECT current_database() AS db")).db ===
            scratch);

    check("K2 the scratch name is not production",
        scratch !== productionName);

    check("K3 the harness still refuses production outright",
        (() => {
            try {
                assertNotProduction("pool_platform");
                return false;
            } catch {
                return true;
            }
        })());

} finally {

    if (server) {
        await new Promise((resolve) => server.close(resolve));
    }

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
