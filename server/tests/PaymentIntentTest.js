// ============================================================
// DEPOSIT INTENTS - REAL POSTGRESQL, REAL HTTP
// ============================================================
//
// The beneficiary binding: the mechanism by which an external
// payment can be attributed to a user WITHOUT trusting anything
// the payment rail says about who to pay.
//
// ---- THE CLAIMS UNDER TEST ----
//   1. An intent belongs to the authenticated caller and to
//      nobody else. No request body can change that.
//   2. The reference is unpredictable, unique, and reveals
//      nothing about its owner.
//   3. Only the hash is stored. The plaintext is returned once.
//   4. The approved limits - 3 ACTIVE, 5 per 10 minutes - hold
//      under real concurrency, not merely in sequence.
//   5. Creating an intent moves no money.
//
// ---- DATABASE SAFETY ----
// Disposable scratch database via the existing harness.
// redirectProcessToScratch runs before any application import.
// Dropped in `finally`, pass or fail.
//
// ---- SKIP IS NOT PASS ----
// With no PostgreSQL reachable this exits 2 having run NO
// assertions.
//
// Run: node server/tests/PaymentIntentTest.js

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

// ---- 13 Dec 2026, NETWORK_UNSUPPORTED fix ----
//
// Every valid-amount post below is 10 USDT or more: the
// platform deposit minimum is 10 USDT and the stand-in
// provider enforces it through the real checkDepositMinimum,
// exactly as the real client does. Fixture amounts that were
// 1, 2, 5 or 8 USDT were raised to the minimum for that
// reason; the invalid-amount table in section F is untouched
// (those posts are refused by createIntent before any
// provider is reached).

console.log("\nDEPOSIT INTENTS\n");

// ============================================================
// PRE-FLIGHT
// ============================================================

const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO deposit intent assertion in this file ran.\n" +
        "  This is SKIPPED, not PASS. No claim about beneficiary\n" +
        "  binding, reference secrecy, the active-intent cap or\n" +
        "  concurrency is supported by this run.\n");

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

    // CP222. The eligibility boundary now guards every real-money
    // action and the production policy refuses every account. This
    // suite exercises the ACCEPTANCE paths, so it installs an
    // approved policy for its own process only - see
    // support/compliancePolicy.js.
    await (await import("./support/compliancePolicy.js"))
        .allowRealMoneyForTests();

    // ---- 13 Dec 2026, NETWORK_UNSUPPORTED fix ----
    //
    // The route is built with the test deposit opener (the real
    // openDeposit, the test allowlist, a stand-in provider - see
    // support/fakeDepositProvider.js). The production default
    // would refuse every creation here: no network is configured
    // and no provider key exists in a test process, which is the
    // correct posture - and the reason these suites crashed with
    // 400 NETWORK_UNSUPPORTED before this seam existed. The
    // compliance policy above is the same pattern: an approved
    // stand-in for this process only.
    const { createPaymentIntentsRouter } =
        await import("../routes/paymentIntents.routes.js");

    const { createTestOpenDeposit } =
        await import("./support/fakeDepositProvider.js");

    const intentRoutes = createPaymentIntentsRouter({
        openDeposit: createTestOpenDeposit()
    });

    const {
        createIntent,
        generateReference,
        hashReference,
        validateIntentRequest,
        INTENT_TTL_MS,
        MAX_ACTIVE_INTENTS,
        MAX_CREATIONS_PER_WINDOW,
        INTENT_ERROR
    } = await import("../payments/DepositIntentService.js");

    const AuthService =
        (await import("../services/AuthService.js")).default;

    appPool = (await import("../config/database.js")).default;

    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];

    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    let seq = 0;

    async function makeUser() {

        seq += 1;

        const tag = `di_${seq}_${Date.now()}`;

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

    // ---- the app, wired as server.js wires it ----
    const app = express();

    app.use(express.json());
    app.use("/api/payments", intentRoutes);

    server = app.listen(0);

    await new Promise((resolve) => server.once("listening", resolve));

    const base = `http://127.0.0.1:${server.address().port}`;

    // A real signed access token for a real user.
    //
    // _signAccessToken is the repository's own minting path -
    // AbandonmentSocketIntegrationTest:209, MatchApiSecurityTest
    // :245 and PlayAuthorityTest:918 all use it the same way.
    // Hand-rolling a JWT here would test a token this server does
    // not issue.
    const tokenFor = (userId, username = `u_${userId.slice(0, 8)}`) =>
        AuthService._signAccessToken({ id: userId, username });

    const post = async (bodyObject, token) => {

        const headers = { "content-type": "application/json" };

        if (token) {
            headers.authorization = `Bearer ${token}`;
        }

        const response = await fetch(`${base}/api/payments/intents`, {
            method: "POST",
            headers,
            body: JSON.stringify(bodyObject)
        });

        return {
            status: response.status,
            json: await response.json().catch(() => null)
        };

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
    section("A. migration 010 shaped the table correctly");
    // ========================================================

    const columns = Object.fromEntries(
        (await db.query(
            `SELECT column_name, data_type, is_nullable
             FROM information_schema.columns
             WHERE table_name = 'deposit_intents'`)).rows
            .map((r) => [r.column_name, r]));

    for (const [name, type, nullable] of [
        ["id", "uuid", "NO"],
        ["user_id", "uuid", "NO"],
        ["reference_hash", "text", "NO"],
        ["status", "character varying", "NO"],
        ["currency", "character varying", "NO"],
        ["amount", "bigint", "NO"],
        ["expires_at", "timestamp with time zone", "NO"],
        ["created_at", "timestamp with time zone", "NO"],
        ["updated_at", "timestamp with time zone", "NO"],
        ["consumed_at", "timestamp with time zone", "YES"]
    ]) {

        check(`A1 ${name} is ${type}, nullable=${nullable}`,
            columns[name] &&
            columns[name].data_type === type &&
            columns[name].is_nullable === nullable,
            JSON.stringify(columns[name]));

    }

    check("A2 there is NO plaintext reference column",
        !columns.reference && !columns.reference_plain,
        JSON.stringify(Object.keys(columns)));

    check("A3 amount is BIGINT, never a float",
        columns.amount.data_type === "bigint");

    for (const constraint of [
        "deposit_intents_status_check",
        "deposit_intents_currency_check",
        "deposit_intents_amount_check",
        "deposit_intents_consumed_is_stamped",
        "deposit_intents_unconsumed_is_unstamped",
        "deposit_intents_user_fk"
    ]) {

        check(`A4 constraint exists: ${constraint}`,
            await num(
                `SELECT COUNT(*)::int AS n FROM pg_constraint
                 WHERE conname = $1`, [constraint]) === 1);

    }

    check("A5 reference_hash is UNIQUE",
        await num(
            `SELECT COUNT(*)::int AS n FROM pg_indexes
             WHERE indexname = 'idx_deposit_intents_reference'
             AND indexdef LIKE '%UNIQUE%'`) === 1);

    check("A6 payment_events gained reference and " +
        "deposit_intent_id",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM information_schema.columns
             WHERE table_name = 'payment_events'
             AND column_name IN ('reference', 'deposit_intent_id')
             AND is_nullable = 'YES'`) === 2);

    check("A7 migration 010 is recorded",
        await num(
            `SELECT COUNT(*)::int AS n FROM schema_migrations
             WHERE name = '010_deposit_intents.sql'`) === 1);

    check("A8 no migration 009 exists - 009 needed no schema",
        fs.readdirSync(
            path.join(REPO_ROOT, "database/migrations"))
            .filter((n) => n.startsWith("009")).length === 0);

    // ---- the constraints actually bite ----
    const owner = await makeUser();

    const rejects = async (sql, params) => {
        try {
            await db.query(sql, params);
            return null;
        } catch (error) {
            return error;
        }
    };

    const insertRaw = (overrides) => {
        const v = {
            user_id: owner, reference_hash: crypto.randomUUID(),
            status: "ACTIVE", currency: "USDT",
            amount: ONE_USDT, consumed_at: null, ...overrides
        };
        return rejects(
            `INSERT INTO deposit_intents (
                 user_id, reference_hash, status, currency, amount,
                 expires_at, consumed_at)
             VALUES ($1,$2,$3,$4,$5, NOW() + INTERVAL '30 minutes',
                     $6)`,
            [v.user_id, v.reference_hash, v.status, v.currency,
                v.amount, v.consumed_at]);
    };

    check("A9 a zero amount is refused",
        (await insertRaw({ amount: 0 })) !== null);

    check("A10 a negative amount is refused",
        (await insertRaw({ amount: -1 })) !== null);

    check("A11 a foreign currency is refused",
        (await insertRaw({ currency: "EUR" })) !== null);

    check("A12 an unknown status is refused",
        (await insertRaw({ status: "PENDING" })) !== null);

    check("A13 CONSUMED without consumed_at is refused",
        (await insertRaw({ status: "CONSUMED" })) !== null);

    check("A14 ACTIVE *with* consumed_at is refused - a row " +
        "cannot look spendable and spent at once",
        (await insertRaw({ consumed_at: new Date() })) !== null);

    check("A15 an unknown user_id is refused by the FK",
        (await insertRaw({ user_id: crypto.randomUUID() })) !== null);

    await db.query("DELETE FROM deposit_intents");

    // ========================================================
    section("B. the reference is random and reveals nothing");
    // ========================================================

    const references = new Set();

    for (let i = 0; i < 500; i += 1) {
        references.add(generateReference());
    }

    check("B1 500 references are all distinct",
        references.size === 500, String(references.size));

    const sample = generateReference();

    check("B2 it is 64 hex characters - 256 bits",
        /^[0-9a-f]{64}$/.test(sample), sample);

    check("B3 it does not contain the user id",
        !sample.includes(owner.replace(/-/g, "")) &&
        !sample.includes(owner));

    // A derived reference would repeat for the same input. A
    // random one cannot.
    check("B4 two references for the same user differ",
        generateReference() !== generateReference());

    check("B5 hashing is stable and 64 hex characters",
        hashReference(sample) === hashReference(sample) &&
        /^[0-9a-f]{64}$/.test(hashReference(sample)));

    check("B6 the hash is not the reference",
        hashReference(sample) !== sample);

    check("B7 different references hash differently",
        hashReference("a") !== hashReference("b"));

    // ========================================================
    section("C. creation binds to the authenticated user");
    // ========================================================

    const alice = await makeUser();
    const mallory = await makeUser();

    const aliceToken = tokenFor(alice);

    check("C0 a real access token was issued for the test",
        typeof aliceToken === "string" && aliceToken.length > 20,
        String(aliceToken));

    const created = await post(
        { amount: 10 * ONE_USDT, currency: "USDT" }, aliceToken);

    check("C1 an authenticated creation answers 201",
        created.status === 201, JSON.stringify(created));

    check("C2 the plaintext reference is returned once",
        created.json && /^[0-9a-f]{64}$/.test(created.json.reference),
        JSON.stringify(created.json));

    check("C3 the response carries the amount and expiry",
        created.json.amount === String(10 * ONE_USDT) &&
        created.json.currency === "USDT" &&
        typeof created.json.expiresAt === "string");

    const storedIntent = await one(
        `SELECT * FROM deposit_intents WHERE id = $1`,
        [created.json.intentId]);

    check("C4 it is bound to the TOKEN's user",
        storedIntent.user_id === alice,
        `${storedIntent.user_id} vs ${alice}`);

    check("C5 status is ACTIVE and consumed_at is null",
        storedIntent.status === "ACTIVE" &&
        storedIntent.consumed_at === null);

    check("C6 expiry is 30 minutes out",
        Math.abs(
            new Date(storedIntent.expires_at).getTime() -
            (new Date(storedIntent.created_at).getTime() +
                INTENT_TTL_MS)) < 2000,
        `${storedIntent.created_at} -> ${storedIntent.expires_at}`);

    // ---- THE ATTACK THIS TABLE EXISTS TO STOP ----
    const nominated = await post({
        amount: 10 * ONE_USDT,
        userId: mallory,
        user_id: mallory,
        walletId: mallory,
        email: "mallory@test.invalid",
        username: "mallory",
        beneficiary: mallory
    }, aliceToken);

    check("C7 a body naming another user still answers 201",
        nominated.status === 201, JSON.stringify(nominated));

    check("C8 but the intent belongs to the TOKEN holder, not " +
        "the body",
        (await one(`SELECT user_id FROM deposit_intents
                    WHERE id = $1`, [nominated.json.intentId]))
            .user_id === alice);

    check("C9 mallory owns nothing",
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents
             WHERE user_id = $1`, [mallory]) === 0);

    // ========================================================
    section("D. only the hash is stored");
    // ========================================================

    const plaintext = created.json.reference;

    check("D1 the stored hash matches sha256 of the plaintext",
        storedIntent.reference_hash === hashReference(plaintext));

    check("D2 the plaintext appears NOWHERE in the row",
        !JSON.stringify(storedIntent).includes(plaintext),
        "the plaintext reference was persisted");

    check("D3 nor anywhere in the table",
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents
             WHERE reference_hash = $1`, [plaintext]) === 0);

    check("D4 the hash alone cannot be reversed to the reference",
        storedIntent.reference_hash !== plaintext);

    // ========================================================
    section("E. authentication is required");
    // ========================================================

    const anonymous = await post({ amount: ONE_USDT }, null);

    check("E1 an unauthenticated request is 401",
        anonymous.status === 401, JSON.stringify(anonymous));

    const garbage = await post({ amount: ONE_USDT }, "not-a-token");

    check("E2 a garbage token is 401",
        garbage.status === 401, JSON.stringify(garbage));

    check("E3 neither created anything",
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents`) === 2);

    // ========================================================
    section("F. amount and currency validation");
    // ========================================================

    const bob = await makeUser();
    const bobToken = tokenFor(bob);

    for (const [label, body, expected] of [
        ["zero", { amount: 0 }, "INVALID_AMOUNT"],
        ["negative", { amount: -1 }, "INVALID_AMOUNT"],
        ["fractional", { amount: 1.5 }, "INVALID_AMOUNT"],
        ["a string", { amount: "1000000" }, "INVALID_AMOUNT"],
        ["missing", {}, "INVALID_AMOUNT"],
        ["null", { amount: null }, "INVALID_AMOUNT"],
        ["unsafe integer",
            { amount: Number.MAX_SAFE_INTEGER + 2 },
            "INVALID_AMOUNT"],
        ["EUR", { amount: ONE_USDT, currency: "EUR" },
            "UNSUPPORTED_CURRENCY"],
        ["BTC", { amount: ONE_USDT, currency: "BTC" },
            "UNSUPPORTED_CURRENCY"]
    ]) {

        const response = await post(body, bobToken);

        check(`F1 ${label} -> 400 ${expected}`,
            response.status === 400 &&
            response.json.error === expected,
            JSON.stringify(response));

    }

    check("F2 no invalid request created a row",
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents
             WHERE user_id = $1`, [bob]) === 0);

    check("F3 an omitted currency defaults to USDT",
        (await post({ amount: 10 * ONE_USDT }, bobToken)).status === 201 &&
        (await one(`SELECT currency FROM deposit_intents
                    WHERE user_id = $1`, [bob])).currency === "USDT");

    check("F4 the pure validator agrees",
        validateIntentRequest({ amount: 0 }).reason ===
            INTENT_ERROR.INVALID_AMOUNT &&
        validateIntentRequest({ amount: 1, currency: "EUR" })
            .reason === INTENT_ERROR.UNSUPPORTED_CURRENCY &&
        validateIntentRequest(null).valid === false);

    // ========================================================
    section("G. the active cap holds - sequentially");
    // ========================================================

    const carol = await makeUser();
    const carolToken = tokenFor(carol);

    const first3 = [];

    for (let i = 0; i < MAX_ACTIVE_INTENTS; i += 1) {
        first3.push(await post({ amount: 10 * ONE_USDT }, carolToken));
    }

    check("G1 the first three are accepted",
        first3.every((r) => r.status === 201),
        JSON.stringify(first3.map((r) => r.status)));

    const fourth = await post({ amount: 10 * ONE_USDT }, carolToken);

    check("G2 the fourth is refused with 409",
        fourth.status === 409 &&
        fourth.json.error === "TOO_MANY_ACTIVE_INTENTS",
        JSON.stringify(fourth));

    check("G3 exactly three exist",
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents
             WHERE user_id = $1`, [carol]) === 3);

    // An expired intent is dead and must not hold a slot, even
    // before any cleanup sweep relabels it.
    await db.query(
        `UPDATE deposit_intents
         SET expires_at = NOW() - INTERVAL '1 minute'
         WHERE user_id = $1 AND id = (
             SELECT id FROM deposit_intents WHERE user_id = $1
             LIMIT 1)`, [carol]);

    const afterExpiry = await post({ amount: 10 * ONE_USDT }, carolToken);

    check("G4 an EXPIRED-by-time slot is freed without waiting " +
        "for cleanup",
        afterExpiry.status === 201, JSON.stringify(afterExpiry));

    check("G5 the stale row was NOT relabelled by this path - " +
        "expiry is authoritative, cleanup is only hygiene",
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents
             WHERE user_id = $1 AND status = 'ACTIVE'
             AND expires_at < NOW()`, [carol]) === 1);

    // ========================================================
    section("H. the active cap holds - CONCURRENTLY");
    // ========================================================
    //
    // Four simultaneous creations for ONE user. A naive
    // COUNT-then-INSERT lets all four through; the wallet row
    // lock is what makes them queue.

    const dave = await makeUser();
    const daveToken = tokenFor(dave);

    const racers = await Promise.all([
        post({ amount: 10 * ONE_USDT }, daveToken),
        post({ amount: 10 * ONE_USDT }, daveToken),
        post({ amount: 10 * ONE_USDT }, daveToken),
        post({ amount: 10 * ONE_USDT }, daveToken)
    ]);

    const accepted = racers.filter((r) => r.status === 201);
    const refused = racers.filter((r) => r.status === 409);

    check("H1 exactly three were accepted",
        accepted.length === MAX_ACTIVE_INTENTS,
        JSON.stringify(racers.map((r) => r.status)));

    check("H2 the fourth was refused, not crashed",
        refused.length === 1 &&
        refused[0].json.error === "TOO_MANY_ACTIVE_INTENTS",
        JSON.stringify(racers.map((r) => r.status)));

    check("H3 the database holds exactly three",
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents
             WHERE user_id = $1`, [dave]) === 3,
        "a COUNT-then-INSERT race let extra intents through");

    check("H4 every accepted reference is distinct",
        new Set(accepted.map((r) => r.json.reference)).size === 3);

    // ---- two users concurrently keep their own binding ----
    const erin = await makeUser();
    const frank = await makeUser();
    const erinToken = tokenFor(erin);
    const frankToken = tokenFor(frank);

    const crossed = await Promise.all([
        post({ amount: 10 * ONE_USDT }, erinToken),
        post({ amount: 20 * ONE_USDT }, frankToken),
        post({ amount: 10 * ONE_USDT }, erinToken),
        post({ amount: 20 * ONE_USDT }, frankToken)
    ]);

    check("H5 concurrent creations by two users all succeed",
        crossed.every((r) => r.status === 201),
        JSON.stringify(crossed.map((r) => r.status)));

    check("H6 erin owns exactly her two",
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents
             WHERE user_id = $1`, [erin]) === 2);

    check("H7 frank owns exactly his two",
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents
             WHERE user_id = $1`, [frank]) === 2);

    check("H8 no intent leaked across users",
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents
             WHERE user_id = $1 AND amount = $2`,
            [erin, 20 * ONE_USDT]) === 0);

    // ========================================================
    section("I. the creation rate limit holds");
    // ========================================================
    //
    // Five per ten minutes. Cancelling intents frees the ACTIVE
    // cap but must NOT reset the creation counter, or the limit
    // would be trivially bypassed.

    const grace = await makeUser();
    const graceToken = tokenFor(grace);

    const attempts = [];

    for (let i = 0; i < MAX_CREATIONS_PER_WINDOW + 2; i += 1) {

        attempts.push(await post({ amount: 10 * ONE_USDT }, graceToken));

        // Free the ACTIVE cap so the RATE limit is what bites.
        await db.query(
            `UPDATE deposit_intents SET status = 'CANCELLED'
             WHERE user_id = $1 AND status = 'ACTIVE'`, [grace]);

    }

    const rateOk = attempts.filter((r) => r.status === 201);
    const rateLimited = attempts.filter((r) => r.status === 429);

    check("I1 exactly five creations succeeded",
        rateOk.length === MAX_CREATIONS_PER_WINDOW,
        JSON.stringify(attempts.map((r) => r.status)));

    check("I2 the rest were rate limited with 429",
        rateLimited.length === 2 &&
        rateLimited.every((r) =>
            r.json.error === "RATE_LIMITED"));

    check("I3 cancelling does not reset the creation counter",
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents
             WHERE user_id = $1`, [grace]) ===
            MAX_CREATIONS_PER_WINDOW);

    // ========================================================
    section("J. creating an intent moves no money");
    // ========================================================

    const before = {
        wallets: (await db.query(
            `SELECT user_id, available_balance, locked_balance,
                    updated_at
             FROM wallets ORDER BY user_id`)).rows,
        ledger: await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`),
        escrows: await num(
            `SELECT COUNT(*)::int AS n FROM escrows`),
        events: await num(
            `SELECT COUNT(*)::int AS n FROM payment_events`)
    };

    const heidi = await makeUser();
    const heidiToken = tokenFor(heidi);

    await post({ amount: 40 * ONE_USDT }, heidiToken);
    await post({ amount: 10 * ONE_USDT }, heidiToken);
    await post({ amount: 0 }, heidiToken);

    const after = {
        wallets: (await db.query(
            `SELECT user_id, available_balance, locked_balance,
                    updated_at
             FROM wallets ORDER BY user_id`)).rows,
        ledger: await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`),
        escrows: await num(
            `SELECT COUNT(*)::int AS n FROM escrows`),
        events: await num(
            `SELECT COUNT(*)::int AS n FROM payment_events`)
    };

    // heidi's wallet row is newer than the snapshot, so compare
    // only the wallets that existed before.
    const beforeIds = new Set(before.wallets.map((w) => w.user_id));

    check("J1 no pre-existing wallet balance changed",
        JSON.stringify(before.wallets) ===
            JSON.stringify(after.wallets
                .filter((w) => beforeIds.has(w.user_id))));

    check("J2 wallets.updated_at was not touched",
        before.wallets.every((w, i) =>
            String(w.updated_at) ===
                String(after.wallets.filter(
                    (x) => beforeIds.has(x.user_id))[i].updated_at)));

    check("J3 no ledger row was written",
        after.ledger === before.ledger && after.ledger === 0);

    check("J4 no escrow was created",
        after.escrows === before.escrows);

    check("J5 no payment event was created - an intent is not a " +
        "payment",
        after.events === before.events && after.events === 0);

    check("J6 an intent never carries a balance column",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM information_schema.columns
             WHERE table_name = 'deposit_intents'
             AND column_name IN
                 ('available_balance','locked_balance','balance')`)
        === 0);

    // ========================================================
    section("K. static: intents cannot move money or be named");
    // ========================================================

    const executable = (source) => source
        .replace(/\/\*[\s\S]*?\*\//g, "\n")
        .split("\n")
        .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
        .join("\n");

    const serviceRaw = read("server/payments/DepositIntentService.js");
    const routeRaw = read("server/routes/paymentIntents.routes.js");

    const service = executable(serviceRaw);
    const route = executable(routeRaw);
    const reachable = `${service}\n${route}`;

    check("K0 the comment stripper did real work",
        serviceRaw.length > service.length);

    check("K1 no UPDATE wallets",
        !/\bUPDATE\s+wallets\b/i.test(reachable));

    check("K2 no ledger insert",
        !/\bINSERT\s+INTO\s+wallet_transactions\b/i
            .test(reachable));

    check("K3 no escrow mutation",
        !/\b(INSERT\s+INTO|UPDATE)\s+escrows\b/i.test(reachable));

    check("K4 no wallet service is imported or called",
        !/WalletService|EscrowService|\.credit\(|\.debit\(|lockFunds/
            .test(reachable));

    const insertTargets = [
        ...reachable.matchAll(/\bINSERT\s+INTO\s+(\w+)/gi)
    ].map((m) => m[1]);

    check("K5 the only insert target is deposit_intents",
        insertTargets.length === 1 &&
        insertTargets[0] === "deposit_intents",
        JSON.stringify(insertTargets));

    // The wallet IS selected - FOR UPDATE, to serialise the user -
    // but never written.
    check("K6 the wallet is locked, never mutated",
        /FROM wallets[\s\S]{0,120}FOR UPDATE/i.test(service) &&
        !/\bUPDATE\s+wallets\b/i.test(service));

    check("K7 the beneficiary never comes from the body",
        !/req\.body\.(userId|user_id|walletId|email|username)/
            .test(route) &&
        /openDeposit\w*\(\s*req\.userId,\s*req\.body\)/.test(route),
        "the route must pass req.userId, never a body field");

    // ---- RE-BASED 13 Dec 2026 (NETWORK_UNSUPPORTED fix) ----
    //
    // K7 used to assert createIntent(req.userId in the route.
    // That call shape ended when the rail was introduced: the
    // route calls openDeposit(req.userId, req.body) and the rail
    // forwards the userId to createIntent. The property pinned
    // is unchanged - the token's userId as the first argument,
    // never a body field - only the call site moved one layer
    // out. K7b pins the second half of the chain so the
    // re-baseline cannot hide a dropped argument.
    const railRaw = read("server/payments/DepositRailService.js");

    check("K7b the rail forwards that userId to createIntent",
        /createIntent\(\s*userId\s*,/.test(
            railRaw.replace(/\/\*[\s\S]*?\*\//g, "\n")),
        "openDeposit must pass its userId on, not invent one");

    check("K8 the service takes userId as a separate argument",
        /export async function createIntent\(\s*userId/
            .test(service));

    check("K9 the reference is randomBytes, not derived",
        /crypto\.randomBytes\(32\)/.test(service) &&
        !/userId[\s\S]{0,80}randomBytes/.test(service));

    check("K10 the reference is hashed before storage",
        /createHash\("sha256"\)/.test(service) &&
        /reference_hash/.test(service));

    check("K11 no plaintext reference column is ever written",
        !/INSERT INTO deposit_intents[\s\S]{0,400}[^_]reference\b(?!_hash)/
            .test(service));

    // ---- logging hygiene ----
    const logCalls = [
        ...reachable.matchAll(/console\.\w+\(([^;]*)\)/g)
    ].map((m) => m[1]);

    check("K12 nothing logs a reference, secret, body or hash",
        logCalls.every((argument) =>
            !/reference|secret|signature|raw|body|hash|token/i
                .test(argument)),
        JSON.stringify(logCalls));

    check("K13 the scanner is not vacuous",
        !([...`${reachable}\nconsole.error("x", reference);`
            .matchAll(/console\.\w+\(([^;]*)\)/g)]
            .map((m) => m[1])
            .every((a) => !/reference/i.test(a))));

    check("K14 no provider is named",
        !/stripe|coinbase|paypal|binance|tron|circle/i
            .test(serviceRaw + routeRaw));

    check("K15 no provider dependency was added",
        !/stripe|coinbase|paypal|binance|@tronweb/i
            .test(read("package.json")));

    check("K16 the route requires authenticate",
        /router\.post\([^)]*authenticate/.test(route));

    check("K17 no withdrawal or admin route appeared",
        !/withdraw|admin|refund/i.test(route));

    // ========================================================
    section("L. production was never reachable");
    // ========================================================

    check("L1 every query ran on the scratch database",
        (await one("SELECT current_database() AS db")).db ===
            scratch);

    check("L2 the scratch name is not production",
        scratch !== productionName);

    check("L3 the harness still refuses production outright",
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
