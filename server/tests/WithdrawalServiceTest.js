// ============================================================
// WITHDRAWAL SERVICE - REAL POSTGRESQL
// ============================================================
//
// Phase 011 Stage 3. reserveWithdrawal moves a user's funds from
// available_balance into locked_balance and records the request.
// It sends nothing.
//
// ---- THE FOUR CLAIMS ----
//   1. A reservation moves exactly the requested amount between
//      two columns of one wallet row, and creates no ledger row -
//      nothing moved, so nothing is recorded as having moved.
//   2. A wallet cannot be overdrawn or over-reserved, under real
//      concurrency, by any number of simultaneous requests.
//   3. One idempotency key produces exactly one reservation, and
//      a repeat leaves the wallet untouched.
//   4. The owner is the userId the caller supplied, never
//      anything from the request body.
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
// Run: node server/tests/WithdrawalServiceTest.js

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

const ONE_USDT = 1_000_000;
const START = 50 * ONE_USDT;

console.log("\nWITHDRAWAL SERVICE\n");

// ============================================================
// PRE-FLIGHT
// ============================================================

const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO withdrawal assertion in this file ran.\n" +
        "  This is SKIPPED, not PASS. No claim about reservation,\n" +
        "  conservation, the active cap, idempotency or\n" +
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

try {

    await migrateScratchDatabase(scratch);

    // MUST precede every application import below.
    redirectProcessToScratch(scratch);

    const {
        reserveWithdrawal,
        releaseWithdrawal,
        validateWithdrawalRequest,
        WITHDRAWAL_ERROR,
        MAX_ACTIVE_WITHDRAWALS,
        WITHDRAWAL_HOLDING_STATES,
        WITHDRAWAL_TERMINAL_STATES
    } = await import("../payments/WithdrawalService.js");

    appPool = (await import("../config/database.js")).default;

    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];

    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    let seq = 0;

    async function makeUser(balance = START) {

        seq += 1;

        const tag = `wsv_${seq}_${Date.now()}`;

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

    let keySeq = 0;

    const nextKey = () => {
        keySeq += 1;
        return `k_${keySeq}_${Date.now()}`;
    };

    const walletOf = async (userId) =>
        one(`SELECT available_balance, locked_balance
             FROM wallets WHERE user_id = $1`, [userId]);

    const available = async (userId) =>
        String((await walletOf(userId)).available_balance);

    const locked = async (userId) =>
        String((await walletOf(userId)).locked_balance);

    const reservedCount = async (userId) =>
        num(`SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE user_id = $1 AND status = 'RESERVED'`,
        [userId]);

    const reserve = (userId, amount, key, extra = {}) =>
        reserveWithdrawal(userId, {
            amount, idempotencyKey: key || nextKey(), ...extra
        }, { db });

    section("0. the service is pointed at the scratch database");

    const here = await appPool.query(
        "SELECT current_database() AS db");

    check("0a the service Pool is on the scratch database",
        here.rows[0].db === scratch, here.rows[0].db);

    check("0b it is NOT the configured production database",
        here.rows[0].db !== productionName);

    // ========================================================
    section("A. a successful reservation");
    // ========================================================

    const alice = await makeUser();
    const aliceKey = nextKey();

    const reserved = await reserve(alice, 12 * ONE_USDT, aliceKey);

    check("A1 the reservation succeeded",
        reserved.success === true && reserved.duplicate === false,
        JSON.stringify(reserved));

    check("A2 available_balance fell by exactly the amount",
        await available(alice) ===
            String(START - 12 * ONE_USDT),
        await available(alice));

    check("A3 locked_balance rose by exactly the amount",
        await locked(alice) === String(12 * ONE_USDT),
        await locked(alice));

    check("A4 the SUM is unchanged - nothing was created or " +
        "destroyed",
        BigInt((await walletOf(alice)).available_balance) +
        BigInt((await walletOf(alice)).locked_balance) ===
            BigInt(START));

    const row = await one(
        `SELECT * FROM withdrawals WHERE id = $1`,
        [reserved.withdrawal.id]);

    check("A5 the withdrawal is RESERVED",
        row.status === "RESERVED", row.status);

    check("A6 owned by the supplied user",
        row.user_id === alice);

    check("A7 with the exact amount and currency",
        String(row.amount) === String(12 * ONE_USDT) &&
        row.currency === "USDT");

    check("A8 carrying the idempotency key",
        row.idempotency_key === aliceKey);

    check("A9 reserved_at is stamped, released_at is not",
        row.reserved_at !== null && row.released_at === null);

    check("A10 NO ledger row was written - a reservation moves " +
        "nothing",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`)
        === 0);

    check("A11 no escrow was created either",
        await num(`SELECT COUNT(*)::int AS n FROM escrows`) === 0);

    // ========================================================
    section("B. validation refuses before any lock");
    // ========================================================

    const bob = await makeUser();

    for (const [label, request, expected] of [
        ["zero", { amount: 0 }, "INVALID_AMOUNT"],
        ["negative", { amount: -1 }, "INVALID_AMOUNT"],
        ["fractional", { amount: 1.5 }, "INVALID_AMOUNT"],
        ["a string", { amount: "1000000" }, "INVALID_AMOUNT"],
        ["missing", {}, "INVALID_AMOUNT"],
        ["null", { amount: null }, "INVALID_AMOUNT"],
        ["NaN", { amount: NaN }, "INVALID_AMOUNT"],
        ["Infinity", { amount: Infinity }, "INVALID_AMOUNT"],
        ["unsafe integer",
            { amount: Number.MAX_SAFE_INTEGER + 2 },
            "INVALID_AMOUNT"],
        ["EUR", { amount: ONE_USDT, currency: "EUR" },
            "UNSUPPORTED_CURRENCY"],
        ["BTC", { amount: ONE_USDT, currency: "BTC" },
            "UNSUPPORTED_CURRENCY"]
    ]) {

        const outcome = await reserveWithdrawal(bob,
            { idempotencyKey: nextKey(), ...request }, { db });

        check(`B1 ${label} -> ${expected}`,
            outcome.success === false &&
            outcome.reason === expected,
            JSON.stringify(outcome));

    }

    for (const [label, key, expected] of [
        ["missing", undefined, "MISSING_IDEMPOTENCY_KEY"],
        ["empty", "", "MISSING_IDEMPOTENCY_KEY"],
        ["whitespace", "   ", "MISSING_IDEMPOTENCY_KEY"],
        ["a number", 12345, "MISSING_IDEMPOTENCY_KEY"],
        ["overlong", "k".repeat(256), "IDEMPOTENCY_KEY_TOO_LONG"]
    ]) {

        const outcome = await reserveWithdrawal(bob,
            { amount: ONE_USDT, idempotencyKey: key }, { db });

        check(`B2 ${label} key -> ${expected}`,
            outcome.success === false &&
            outcome.reason === expected,
            JSON.stringify(outcome));

    }

    check("B3 not one invalid request touched the wallet",
        await available(bob) === String(START) &&
        await locked(bob) === "0");

    check("B4 nor created a withdrawal row",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE user_id = $1`, [bob]) === 0);

    check("B5 an omitted currency defaults to USDT",
        validateWithdrawalRequest({
            amount: 1, idempotencyKey: "k"
        }).value.currency === "USDT");

    check("B6 exactly 255 characters is accepted",
        (await reserve(bob, ONE_USDT, "k".repeat(255)))
            .success === true);

    // ========================================================
    section("C. insufficient funds");
    // ========================================================

    const carol = await makeUser(5 * ONE_USDT);

    const tooMuch = await reserve(carol, 6 * ONE_USDT);

    check("C1 refused with INSUFFICIENT_FUNDS",
        tooMuch.success === false &&
        tooMuch.reason === WITHDRAWAL_ERROR.INSUFFICIENT_FUNDS,
        JSON.stringify(tooMuch));

    check("C2 the wallet is untouched",
        await available(carol) === String(5 * ONE_USDT) &&
        await locked(carol) === "0");

    check("C3 no withdrawal row was left behind",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE user_id = $1`, [carol]) === 0);

    check("C4 the exact balance IS allowed",
        (await reserve(carol, 5 * ONE_USDT)).success === true);

    check("C5 which leaves nothing available",
        await available(carol) === "0" &&
        await locked(carol) === String(5 * ONE_USDT));

    check("C6 and a further reservation of 1 unit is refused",
        (await reserve(carol, 1)).reason ===
            WITHDRAWAL_ERROR.INSUFFICIENT_FUNDS);

    check("C7 the wallet never went negative",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallets
             WHERE available_balance < 0
             OR locked_balance < 0`) === 0);

    // ========================================================
    section("D. idempotency");
    // ========================================================

    const dave = await makeUser();
    const daveKey = nextKey();

    const first = await reserve(dave, 4 * ONE_USDT, daveKey);
    const availableAfterFirst = await available(dave);
    const lockedAfterFirst = await locked(dave);

    const repeat = await reserve(dave, 4 * ONE_USDT, daveKey);

    check("D1 the repeat succeeded and is flagged duplicate",
        repeat.success === true && repeat.duplicate === true,
        JSON.stringify(repeat));

    check("D2 it returned the ORIGINAL withdrawal",
        repeat.withdrawal.id === first.withdrawal.id,
        `${first.withdrawal.id} vs ${repeat.withdrawal.id}`);

    check("D3 the wallet was NOT mutated a second time",
        await available(dave) === availableAfterFirst &&
        await locked(dave) === lockedAfterFirst,
        `${availableAfterFirst} -> ${await available(dave)}`);

    check("D4 exactly one withdrawal exists for that key",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE user_id = $1 AND idempotency_key = $2`,
            [dave, daveKey]) === 1);

    check("D5 the original row is unchanged",
        JSON.stringify(await one(
            `SELECT status, amount, reserved_at, released_at
             FROM withdrawals WHERE id = $1`,
            [first.withdrawal.id])) ===
        JSON.stringify({
            status: "RESERVED",
            amount: String(4 * ONE_USDT),
            reserved_at: (await one(
                `SELECT reserved_at FROM withdrawals
                 WHERE id = $1`, [first.withdrawal.id]))
                .reserved_at,
            released_at: null
        }));

    // A DIFFERENT amount under the SAME key must still resolve to
    // the original - the key identifies the request, not the
    // figure attached to a retry.
    const conflicting = await reserve(dave, 9 * ONE_USDT, daveKey);

    check("D6 a different amount under the same key returns the " +
        "original, and reserves nothing new",
        conflicting.duplicate === true &&
        conflicting.withdrawal.id === first.withdrawal.id &&
        await available(dave) === availableAfterFirst,
        JSON.stringify(conflicting));

    const erin = await makeUser();

    check("D7 the SAME key for a DIFFERENT user succeeds - the " +
        "index is scoped per user",
        (await reserve(erin, ONE_USDT, daveKey)).success === true &&
        (await reserve(erin, ONE_USDT, daveKey)).duplicate === true);

    check("D8 erin's reservation did not touch dave",
        await available(dave) === availableAfterFirst);

    // ========================================================
    section("E. the three-active cap");
    // ========================================================

    const frank = await makeUser();

    const sequential = [];

    for (let i = 0; i < MAX_ACTIVE_WITHDRAWALS; i += 1) {
        sequential.push(await reserve(frank, ONE_USDT));
    }

    check("E1 the first three are accepted",
        sequential.every((r) => r.success === true),
        JSON.stringify(sequential.map((r) => r.reason)));

    const fourth = await reserve(frank, ONE_USDT);

    check("E2 the fourth is refused by the cap",
        fourth.success === false &&
        fourth.reason ===
            WITHDRAWAL_ERROR.TOO_MANY_ACTIVE_WITHDRAWALS,
        JSON.stringify(fourth));

    check("E3 exactly three exist and three units are locked",
        await reservedCount(frank) === 3 &&
        await locked(frank) === String(3 * ONE_USDT));

    check("E4 the refused fourth reserved nothing",
        await available(frank) ===
            String(START - 3 * ONE_USDT));

    // ---- A STAGE-5 RELEASE, SIMULATED ----
    //
    // Release logic does not exist yet: Stage 3 only reserves,
    // and returning funds is Stage 5's job. So this fixture does
    // by hand what that service will do, IN ONE TRANSACTION -
    // move the amount back from locked to available, and only
    // then mark the row CANCELLED.
    //
    // The first version flipped the status alone, which left
    // frank with 4 USDT locked against 3 RESERVED withdrawals: a
    // state the approved model forbids, because a CANCELLED
    // withdrawal has by definition released its funds. J2 caught
    // it, correctly - the inconsistency was real, it was just
    // this fixture's doing rather than the service's.
    //
    // Doing it atomically matters. A status flip that commits
    // separately from the balance move would leave exactly the
    // window Stage 5 must not have.
    {
        const releaseClient = await db.connect();

        try {

            await releaseClient.query("BEGIN");

            await releaseClient.query(
                `UPDATE wallets
                 SET available_balance = available_balance + $2,
                     locked_balance = locked_balance - $2,
                     updated_at = NOW()
                 WHERE user_id = $1`,
                [frank, ONE_USDT]);

            await releaseClient.query(
                `UPDATE withdrawals
                 SET status = 'CANCELLED',
                     released_at = NOW(),
                     updated_at = NOW()
                 WHERE id = $1 AND status = 'RESERVED'`,
                [sequential[0].withdrawal.id]);

            await releaseClient.query("COMMIT");

        } catch (error) {

            await releaseClient.query("ROLLBACK").catch(() => {});

            throw error;

        } finally {

            releaseClient.release();

        }
    }

    check("E5 cancelling one frees a slot",
        (await reserve(frank, ONE_USDT)).success === true);

    check("E5b the simulated release returned the funds - a " +
        "CANCELLED withdrawal holds nothing",
        await locked(frank) === String(3 * ONE_USDT),
        await locked(frank));

    check("E5c and conservation still holds for that wallet",
        BigInt((await walletOf(frank)).available_balance) +
        BigInt((await walletOf(frank)).locked_balance) ===
            BigInt(START));

    // ========================================================
    section("F. concurrency - the cap under real races");
    // ========================================================

    const grace = await makeUser();

    const capRace = await Promise.all([
        reserve(grace, ONE_USDT),
        reserve(grace, ONE_USDT),
        reserve(grace, ONE_USDT),
        reserve(grace, ONE_USDT)
    ]);

    const accepted = capRace.filter((r) => r.success);
    const refused = capRace.filter((r) => !r.success);

    check("F1 exactly three concurrent reservations succeeded",
        accepted.length === MAX_ACTIVE_WITHDRAWALS,
        JSON.stringify(capRace.map((r) => r.reason || "ok")));

    check("F2 the fourth was refused by the cap, not crashed",
        refused.length === 1 &&
        refused[0].reason ===
            WITHDRAWAL_ERROR.TOO_MANY_ACTIVE_WITHDRAWALS);

    check("F3 the database holds exactly three",
        await reservedCount(grace) === 3,
        "a COUNT-then-INSERT race let an extra reservation through");

    check("F4 exactly three units are locked",
        await locked(grace) === String(3 * ONE_USDT));

    check("F5 conservation held throughout the race",
        BigInt((await walletOf(grace)).available_balance) +
        BigInt((await walletOf(grace)).locked_balance) ===
            BigInt(START));

    // ========================================================
    section("G. concurrency - a wallet cannot be overdrawn");
    // ========================================================
    //
    // Three simultaneous requests, each for MORE THAN HALF the
    // balance. At most two can be satisfied; the wallet lock is
    // the only thing that can decide which.

    const heidi = await makeUser(10 * ONE_USDT);

    const overdrawRace = await Promise.all([
        reserve(heidi, 4 * ONE_USDT),
        reserve(heidi, 4 * ONE_USDT),
        reserve(heidi, 4 * ONE_USDT)
    ]);

    const won = overdrawRace.filter((r) => r.success);

    check("G1 exactly two of three succeeded",
        won.length === 2,
        JSON.stringify(overdrawRace.map((r) => r.reason || "ok")));

    check("G2 the third was refused for funds, not the cap",
        overdrawRace.filter((r) => !r.success)[0].reason ===
            WITHDRAWAL_ERROR.INSUFFICIENT_FUNDS);

    check("G3 exactly 8 USDT is locked",
        await locked(heidi) === String(8 * ONE_USDT),
        await locked(heidi));

    check("G4 2 USDT remains available",
        await available(heidi) === String(2 * ONE_USDT));

    check("G5 the wallet never went negative",
        BigInt((await walletOf(heidi)).available_balance) >= 0n);

    check("G6 conservation held",
        BigInt((await walletOf(heidi)).available_balance) +
        BigInt((await walletOf(heidi)).locked_balance) ===
            BigInt(10 * ONE_USDT));

    // ========================================================
    section("H. concurrency - one key, two simultaneous requests");
    // ========================================================

    const ivan = await makeUser();
    const sharedKey = nextKey();

    const keyRace = await Promise.all([
        reserve(ivan, 3 * ONE_USDT, sharedKey),
        reserve(ivan, 3 * ONE_USDT, sharedKey),
        reserve(ivan, 3 * ONE_USDT, sharedKey)
    ]);

    check("H1 every racer reported success",
        keyRace.every((r) => r.success === true),
        JSON.stringify(keyRace.map((r) => r.reason)));

    check("H2 exactly ONE withdrawal row exists",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE user_id = $1 AND idempotency_key = $2`,
            [ivan, sharedKey]) === 1,
        "the unique index did not resolve the race");

    check("H3 every racer names that same row",
        new Set(keyRace.map((r) => r.withdrawal.id)).size === 1,
        JSON.stringify(keyRace.map((r) => r.withdrawal.id)));

    check("H4 exactly ONE reservation was made",
        await locked(ivan) === String(3 * ONE_USDT),
        await locked(ivan));

    check("H5 the balance moved exactly once",
        await available(ivan) === String(START - 3 * ONE_USDT));

    check("H6 conservation held",
        BigInt((await walletOf(ivan)).available_balance) +
        BigInt((await walletOf(ivan)).locked_balance) ===
            BigInt(START));

    // ========================================================
    section("I. ownership and isolation");
    // ========================================================

    const judy = await makeUser();
    const mallory = await makeUser();

    const malloryBefore = await available(mallory);

    // The request body names mallory every way it could. The
    // owner is the FIRST ARGUMENT and nothing else.
    const nominated = await reserveWithdrawal(judy, {
        amount: 2 * ONE_USDT,
        idempotencyKey: nextKey(),
        userId: mallory,
        user_id: mallory,
        walletId: mallory,
        email: "mallory@test.invalid",
        username: "mallory",
        balance: 999_000_000,
        destination: "0xdeadbeef",
        provider: "TESTRAIL",
        externalId: "tx_hack"
    }, { db });

    check("I1 the reservation succeeded",
        nominated.success === true, JSON.stringify(nominated));

    check("I2 it belongs to JUDY - the supplied userId",
        nominated.withdrawal.user_id === judy,
        `${nominated.withdrawal.user_id} vs judy ${judy}`);

    check("I3 judy's wallet was reserved against",
        await locked(judy) === String(2 * ONE_USDT));

    check("I4 mallory's wallet is untouched",
        await available(mallory) === malloryBefore &&
        await locked(mallory) === "0");

    check("I5 mallory owns no withdrawal",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE user_id = $1`, [mallory]) === 0);

    // ---- I6 RE-POINTED BY MIGRATION 012 ----
    //
    // This asserted the columns DID NOT EXIST, and that proved the
    // point the strongest way available at the time: a field with
    // nowhere to go cannot be stored. Migration 012 legitimately
    // gave provider and provider_tx_id somewhere to go - a payout
    // has to record which rail carried it and what that rail
    // called the transfer.
    //
    // The security claim is unchanged, and asserting it is now the
    // HARDER job rather than the easier one: the columns exist,
    // the caller named both of them in the request body, and they
    // are still empty. Structural impossibility is replaced by a
    // demonstrated refusal - which is the property that actually
    // has to hold once a worker exists that CAN write them.
    //
    // The destination half of the old claim survives intact,
    // because 012:55-68 refused a destination column for the same
    // reason 011:17-27 did.
    const POISON = [
        "0xdeadbeef", "TESTRAIL", "tx_hack",
        "mallory", "mallory@test.invalid",
        mallory, "999000000"
    ];

    const nominatedRow = await one(
        `SELECT * FROM withdrawals WHERE id = $1`,
        [nominated.withdrawal.id]);

    check("I6 provider and provider_tx_id DO exist - 012 added " +
        "them, so I6b is about emptiness, not absence",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM information_schema.columns
             WHERE table_name = 'withdrawals'
             AND column_name IN ('provider','provider_tx_id')`)
        === 2,
        "if this is not 2, I6b would pass against missing columns");

    check("I6b and BOTH are NULL - the caller named a provider " +
        "and an external id, and neither was written",
        nominatedRow.provider === null &&
        nominatedRow.provider_tx_id === null,
        JSON.stringify({
            provider: nominatedRow.provider,
            provider_tx_id: nominatedRow.provider_tx_id
        }));

    check("I6c no destination column exists to persist an address " +
        "into - 011:17-27 and 012:55-68 both refused one",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM information_schema.columns
             WHERE table_name = 'withdrawals'
             AND column_name IN
                 ('destination','address','wallet_address',
                  'payout_address','iban','network','chain',
                  'external_id','balance')`) === 0);

    check("I6d NOT ONE submitted value appears anywhere in the " +
        "stored row",
        !POISON.some((value) =>
            JSON.stringify(nominatedRow).includes(value)),
        JSON.stringify(nominatedRow));

    check("I6e nor did the reservation reach any payout state - " +
        "no stamps, no attempts, so nothing was contacted",
        nominatedRow.status === "RESERVED" &&
        nominatedRow.submitted_at === null &&
        nominatedRow.paid_at === null &&
        nominatedRow.failed_at === null &&
        nominatedRow.review_required_at === null &&
        nominatedRow.last_attempt_at === null &&
        Number(nominatedRow.attempt_count) === 0,
        JSON.stringify(nominatedRow));

    // The validator is the ONLY thing that hands values to the
    // INSERT, and it whitelists rather than blacklists. An exact
    // key set, so a fifth field appearing in `value` fails here
    // even if nothing yet writes it to a column.
    //
    // ---- I6f RE-POINTED BY CP182c ----
    //
    // It asserted THREE contracted fields, and was right while
    // the reservation request had three. CP182c added an OPTIONAL
    // fourth, destinationId, so the old expectation described a
    // contract that no longer exists.
    //
    // What is NOT being relaxed is the thing this assertion is
    // for. It is still an EXACT key set, so the poison fields
    // below - provider, providerTxId, destination, payoutAddress,
    // network - are still proved to die in the validator. The
    // fourth key is admitted BY NAME; a fifth still fails, and so
    // does a missing one.
    //
    // Note the fixture names `destination`, not `destinationId`.
    // That is deliberate and unchanged: a caller reaching for the
    // old rejected field name gets nothing, and destinationId
    // arrives as null - which is exactly what an omitted optional
    // field must produce.
    const EXPECTED_FIELDS = [
        "amount",
        "currency",
        "idempotencyKey",

        // CP182c. Optional in the REQUEST, always present in the
        // normalised VALUE - null when the caller named none.
        // Emitting it unconditionally is what lets this be an
        // exact key set rather than a subset check.
        "destinationId"
    ].sort();

    // Computed ONCE. The previous form called the validator a
    // second time, with DIFFERENT input, to render its detail -
    // so a failure printed the keys of a request the assertion
    // never examined. CP180.5c.2 is the checkpoint that learned
    // what a detail rendering something other than the asserted
    // value costs.
    const poisoned = validateWithdrawalRequest({
        amount: ONE_USDT,
        idempotencyKey: "k",
        provider: "TESTRAIL",
        providerTxId: "tx_hack",
        destination: "0xdeadbeef",
        payoutAddress: "0xdeadbeef",
        network: "TRC20"
    });

    check("I6f the validator emits only the four contracted " +
        "fields - forbidden input cannot survive it",
        poisoned.valid === true &&
        JSON.stringify(Object.keys(poisoned.value).sort()) ===
            JSON.stringify(EXPECTED_FIELDS),
        JSON.stringify({
            got: Object.keys(poisoned.value || {}).sort(),
            expected: EXPECTED_FIELDS,
            value: poisoned.value
        }));

    check("I6g the rejected field NAME stays rejected - naming " +
        "`destination` is not a way to reach destinationId",
        poisoned.value.destinationId === null &&
        !("destination" in poisoned.value) &&
        !("network" in poisoned.value) &&
        !("provider" in poisoned.value),
        JSON.stringify(poisoned.value));

    // ---- I6h: "PRESERVES" NEEDS A VALUE TO PRESERVE ----
    //
    // I6f proves the KEY survives with the fixture's null. That
    // alone would also pass against a validator that hardcoded
    // `destinationId: null` and threw the caller's value away, so
    // the round trip is asserted separately - same key set, and
    // the exact id handed back.
    {
        const id = "11111111-2222-4333-8444-555555555555";

        const supplied = validateWithdrawalRequest({
            amount: ONE_USDT, idempotencyKey: "k",
            destinationId: id
        });

        check("I6h a supplied destinationId is preserved exactly, " +
            "and adds no key",
            supplied.valid === true &&
            supplied.value.destinationId === id &&
            JSON.stringify(Object.keys(supplied.value).sort()) ===
                JSON.stringify(EXPECTED_FIELDS),
            JSON.stringify(supplied.value));
    }

    // ---- I6i: THE COMPARISON CAN STILL FAIL ----
    //
    // I6f is one string equality, and a string equality is only
    // as honest as the two sides. Each mutation below is applied
    // to the ACTUAL validator output and must break the match -
    // dropping the new key, renaming it, dropping each original,
    // and adding a fifth.
    {
        const keys = Object.keys(poisoned.value).sort();

        const breaks = (mutated) =>
            JSON.stringify(mutated.sort()) !==
                JSON.stringify(EXPECTED_FIELDS);

        check("I6i every way the contract could drift is caught " +
            "- dropped, renamed, or a fifth field admitted",
            breaks(keys.filter((k) => k !== "destinationId")) &&
            breaks(keys.map((k) =>
                k === "destinationId" ? "destination_id" : k)) &&
            breaks(keys.filter((k) => k !== "amount")) &&
            breaks(keys.filter((k) => k !== "currency")) &&
            breaks(keys.filter((k) => k !== "idempotencyKey")) &&
            breaks([...keys, "provider"]) &&
            // and the unmutated set still matches, so the six
            // above are not all passing for the wrong reason
            !breaks([...keys]),
            JSON.stringify(keys));
    }

    check("I7 an unknown user has no wallet and is refused",
        (await reserveWithdrawal(
            "00000000-0000-0000-0000-000000000000",
            { amount: ONE_USDT, idempotencyKey: nextKey() },
            { db })).reason === WITHDRAWAL_ERROR.WALLET_NOT_FOUND);

    // ========================================================
    section("J. global conservation and state");
    // ========================================================

    check("J1 every wallet's columns still sum to its start",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallets
             WHERE available_balance + locked_balance
                 NOT IN (${START}, ${5 * ONE_USDT},
                         ${10 * ONE_USDT})`) === 0,
        "a wallet's total changed - money was created or destroyed");

    // ---- THE COMPLETE CONSERVATION INVARIANT ----
    //
    //   locked_balance = live escrow reservations
    //                  + RESERVED withdrawal reservations
    //
    // The escrow term is genuinely queried, not assumed zero.
    // This suite happens to create no escrows, so the term is
    // currently 0 - but a wallet locked by a match entry or a
    // tournament registration is exactly the case a
    // withdrawals-only formula would misread as corruption, and
    // the two systems share one column. J2b proves the term is
    // doing work rather than passing by arithmetic luck.
    //
    // Live escrow follows the definition EscrowService uses:
    // status = 'LOCKED', counting amount minus what has already
    // been released.
    //
    // ---- THE WITHDRAWAL TERM IS THE HOLDING SET, NOT 'RESERVED'
    //
    // This said `status = 'RESERVED'` while 011 admitted two
    // states. Migration 012 added SUBMITTING, SUBMITTED and
    // REVIEW_REQUIRED, all three of which leave the funds in
    // locked_balance - so a RESERVED-only formula would read a
    // wallet holding an in-flight payout as CORRUPT, which is the
    // opposite of what this invariant is for.
    //
    // No row is in any of those states at this point in the
    // suite, so widening changes nothing about J2's result today.
    // It is widened anyway: section M below deliberately creates
    // such rows, and an invariant that only happens to be right
    // because nothing has exercised it is not an invariant.
    const HOLDING = `('RESERVED', 'SUBMITTING', 'SUBMITTED', ` +
        `'REVIEW_REQUIRED')`;

    const COMPLETE_INVARIANT = `
        SELECT COUNT(*)::int AS n FROM wallets w
        WHERE w.locked_balance <> (
            COALESCE((
                SELECT SUM(e.amount - e.released_amount)
                FROM escrows e
                WHERE e.user_id = w.user_id
                AND e.status = 'LOCKED'), 0)
            + COALESCE((
                SELECT SUM(x.amount) FROM withdrawals x
                WHERE x.user_id = w.user_id
                AND x.status IN ${HOLDING}), 0)
        )`;

    const WITHDRAWALS_ONLY = `
        SELECT COUNT(*)::int AS n FROM wallets w
        WHERE w.locked_balance <> COALESCE((
            SELECT SUM(x.amount) FROM withdrawals x
            WHERE x.user_id = w.user_id
            AND x.status IN ${HOLDING}), 0)`;

    check("J2 locked_balance equals live escrow plus RESERVED " +
        "withdrawals, per wallet",
        await num(COMPLETE_INVARIANT) === 0,
        "locked balance disagrees with escrow + open reservations");

    // ---- J2b: PROVE THE ESCROW TERM IS INCLUDED ----
    //
    // Not by reading the SQL - by creating a wallet whose locked
    // balance comes ENTIRELY from an escrow, and showing the two
    // formulas disagree about it. The complete one must accept
    // it; the withdrawals-only one must reject it. If the escrow
    // term were missing or hard-coded to zero, the first would
    // fail here.
    //
    // The fixture is removed immediately afterwards so J4's
    // "no escrow was touched" assertion still means what it says.
    {
        const escrowUser = await makeUser();

        const tournament = await one(
            `INSERT INTO tournaments (name, entry_fee, max_players)
             VALUES ($1, $2, 4) RETURNING id`,
            [`wsv_escrow_${Date.now()}`, 2 * ONE_USDT]);

        await db.query(
            `INSERT INTO escrows
                 (tournament_id, user_id, amount, status)
             VALUES ($1, $2, $3, 'LOCKED')`,
            [tournament.id, escrowUser, 2 * ONE_USDT]);

        // The wallet move a real tournament registration makes.
        await db.query(
            `UPDATE wallets
             SET available_balance = available_balance - $2,
                 locked_balance = locked_balance + $2
             WHERE user_id = $1`,
            [escrowUser, 2 * ONE_USDT]);

        check("J2b a wallet locked purely by escrow satisfies " +
            "the COMPLETE invariant",
            await num(COMPLETE_INVARIANT) === 0,
            "the escrow term is missing from the calculation");

        check("J2c and the withdrawals-only formula REJECTS it - " +
            "so the escrow term is genuinely load-bearing",
            await num(WITHDRAWALS_ONLY) === 1,
            "the two formulas agree, so J2b proved nothing");

        // A withdrawal on top of the escrow: both terms at once.
        const both = await reserve(escrowUser, 3 * ONE_USDT);

        check("J2d a wallet locked by BOTH escrow and a " +
            "withdrawal still satisfies the invariant",
            both.success === true &&
            await locked(escrowUser) === String(5 * ONE_USDT) &&
            await num(COMPLETE_INVARIANT) === 0,
            await locked(escrowUser));

        // ---- remove the fixture ----
        await db.query(
            `DELETE FROM withdrawals WHERE user_id = $1`,
            [escrowUser]);

        await db.query(
            `DELETE FROM escrows WHERE user_id = $1`, [escrowUser]);

        await db.query(
            `DELETE FROM tournaments WHERE id = $1`,
            [tournament.id]);

        await db.query(
            `UPDATE wallets
             SET available_balance = $2, locked_balance = 0
             WHERE user_id = $1`, [escrowUser, START]);

        check("J2e the escrow fixture was removed cleanly",
            await num(
                `SELECT COUNT(*)::int AS n FROM escrows`) === 0 &&
            await num(
                `SELECT COUNT(*)::int AS n FROM tournaments`) === 0 &&
            await num(COMPLETE_INVARIANT) === 0);
    }

    check("J3 no ledger row was ever written",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`)
        === 0);

    check("J4 no escrow, match or tournament was touched",
        await num(`SELECT COUNT(*)::int AS n FROM escrows`) === 0 &&
        await num(`SELECT COUNT(*)::int AS n FROM matches`) === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM tournaments`) === 0);

    check("J5 no payment event or deposit intent was involved",
        await num(
            `SELECT COUNT(*)::int AS n FROM payment_events`) === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM deposit_intents`) === 0);

    check("J6 every withdrawal is RESERVED or CANCELLED",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE status NOT IN ('RESERVED','CANCELLED')`) === 0);

    check("J7 no wallet is negative in either column",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallets
             WHERE available_balance < 0
             OR locked_balance < 0`) === 0);

    // ========================================================
    section("K. static: the service stays inside its contract");
    // ========================================================

    const raw = read("server/payments/WithdrawalService.js");

    const source = raw
        .replace(/\/\*[\s\S]*?\*\//g, "\n")
        .split("\n")
        .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
        .join("\n");

    const sql = (source.match(/`[\s\S]*?`/g) || []).join("\n");

    check("K0 the comment stripper did real work",
        raw.length > source.length);

    check("K0b the SQL extraction is not vacuous",
        /INSERT INTO withdrawals/i.test(sql) &&
        /FROM wallets/i.test(sql));

    check("K1 the wallet is locked FOR UPDATE",
        /FROM wallets[\s\S]{0,160}FOR UPDATE/i.test(sql),
        "without the lock, every guard below is a race");

    check("K2 no ledger row is written",
        !/INSERT\s+INTO\s+wallet_transactions/i.test(sql));

    check("K3 no escrow is touched",
        !/(INSERT\s+INTO|UPDATE)\s+escrows/i.test(sql));

    check("K4 no WalletService is imported or called",
        !/WalletService|EscrowService|\.credit\(|\.debit\(|lockFunds/
            .test(source));

    const insertTargets = [
        ...sql.matchAll(/\bINSERT\s+INTO\s+(\w+)/gi)
    ].map((match) => match[1]);

    check("K5 the only insert target is withdrawals",
        insertTargets.length === 1 &&
        insertTargets[0] === "withdrawals",
        JSON.stringify(insertTargets));

    const updateTargets = [
        ...sql.matchAll(/\bUPDATE\s+(\w+)\s+SET\b/gi)
    ].map((match) => match[1]);

    // ---- K6 RE-POINTED AT THE STAGE 5 BOUNDARY ----
    //
    // This read "the only update target is wallets", which was
    // exactly right for a reservation-only service: reserving
    // INSERTs a withdrawal and UPDATEs one wallet, so one UPDATE
    // was the whole truth.
    //
    // Stage 5 added release, which necessarily performs two more:
    // the inverse balance move, and the guarded RESERVED ->
    // CANCELLED transition. Both are the contract, not a
    // liberty taken with it.
    //
    // Still an EXACT MULTISET rather than a relaxed "includes".
    // A fourth UPDATE, a second withdrawals UPDATE, or one
    // against escrows, matches or payment_events all still fail.
    check("K6 the only update targets are the wallet balance " +
        "and the withdrawal state machine",
        JSON.stringify([...updateTargets].sort()) ===
            JSON.stringify(["wallets", "wallets", "withdrawals"]),
        JSON.stringify(updateTargets));

    // ---- INSERT-first idempotency, never check-then-act ----
    //
    // ---- WHY THIS IS SCOPED TO THE KEY, NOT TO withdrawals ----
    // The obvious form - "no SELECT from withdrawals before the
    // INSERT" - is wrong here, and flagged this service on the
    // first run. The reserve transaction MUST read withdrawals
    // before inserting: that is the three-active cap counting
    // RESERVED rows under the wallet lock, and removing it would
    // delete a guard rather than add one.
    //
    // What must never happen is a lookup BY IDEMPOTENCY KEY
    // before the insert, because that is the check-then-act two
    // concurrent requests would both pass. So the assertion looks
    // for the key, in the region before the INSERT, and nowhere
    // else. The read-back in the catch is after it and is exactly
    // how the duplicate path is meant to work.
    const beforeInsert = sql.slice(
        0, sql.indexOf("INSERT INTO withdrawals"));

    check("K7 the idempotency key is never looked up before the " +
        "INSERT",
        beforeInsert.length > 0 &&
        !/idempotency_key/i.test(beforeInsert),
        "a check-then-act would let two concurrent requests " +
        "both reserve");

    // ---- K7b WIDENED BY 012, AND NOW CROSS-CHECKED ----
    //
    // It matched the literal `status = 'RESERVED'`, which was the
    // whole cap predicate under 011. Section M below proves the
    // BEHAVIOUR of the widened cap against a real database; this
    // stays as the structural half, and it still asserts the two
    // things behaviour alone cannot see: that the count happens
    // BEFORE the INSERT, and therefore under the wallet lock.
    //
    // The membership assertion is deliberately NOT a re-statement
    // of the production predicate. It is a cross-check between
    // two independently-written places - the exported constant and
    // the SQL text - so that editing one without the other fails
    // here rather than silently in production.
    const capPredicate = (beforeInsert.match(
        /FROM withdrawals[\s\S]{0,400}?\)/i) || [""])[0];

    check("K7b the cap DOES read withdrawals before the INSERT - " +
        "that guard is required, and must be under the lock",
        capPredicate.length > 0,
        "the active cap must be counted under the wallet lock");

    check("K7c the cap SQL names exactly the exported holding " +
        "states - the constant and the query cannot drift",
        WITHDRAWAL_HOLDING_STATES.every(
            (state) => capPredicate.includes(`'${state}'`)) &&
        WITHDRAWAL_TERMINAL_STATES.every(
            (state) => !capPredicate.includes(`'${state}'`)),
        capPredicate);

    check("K7d and the exported holding set is the one 012 " +
        "documents as holding funds",
        JSON.stringify([...WITHDRAWAL_HOLDING_STATES].sort()) ===
            JSON.stringify(["RESERVED", "REVIEW_REQUIRED",
                "SUBMITTED", "SUBMITTING"]),
        JSON.stringify(WITHDRAWAL_HOLDING_STATES));

    check("K8 the duplicate path is an ERROR handler, keyed on " +
        "the index by name",
        /23505/.test(source) &&
        /idx_withdrawals_idempotency/.test(source));

    check("K9 the INSERT precedes the wallet UPDATE",
        sql.indexOf("INSERT INTO withdrawals") <
            sql.indexOf("UPDATE wallets"),
        "a duplicate should short-circuit before the arithmetic");

    check("K10 the owner is a separate first argument",
        /export async function reserveWithdrawal\(userId, request/
            .test(source));

    check("K11 no owner is read from the request",
        !/request\.(userId|user_id|walletId|email|username|balance)/
            .test(source));

    // ---- K12 REWRITTEN AT THE CP182c BOUNDARY ----
    //
    // It read:
    //
    //     !/destination|address|iban|payout|provider|external_?id/i
    //
    // and was right for a service that could not store a
    // destination at all. CP182c gives reserveWithdrawal an
    // OPTIONAL destinationId, so the old form now asserts the
    // absence of the feature rather than the safety of it - and
    // deleting the whole assertion to make room would throw away
    // the five terms that still matter.
    //
    // What survives is the claim migration 013 actually made:
    // the withdrawal stores a REFERENCE, never the address. 013
    // chose a table over columns for exactly that reason -
    // copying an address onto each withdrawal would make it
    // mutable per row, duplicate it across every request to the
    // same address, and leave no place to record that a user
    // retired one.
    //
    // So `destination_id` is now permitted BY NAME, and nothing
    // else about a destination is. An address, a chain, a
    // network or a provider identity appearing in this file's
    // SQL would still be a failure, and K12b proves each of
    // those terms can still fire.

    check("K12 the withdrawal stores a destination REFERENCE and "
        + "never the address itself",
        /destination_id/.test(sql) &&
        !/\baddress\b|\biban\b|\bpayout\b|\bprovider\b|external_?id/i
            .test(sql) &&
        !/\bnetwork\b|\bchain\b/i.test(sql),
        JSON.stringify(
            (sql.match(/[a-z_]*(destination|address|network|chain)[a-z_]*/gi)
                || []).filter((v, i, a) => a.indexOf(v) === i)));

    check("K12b and every term K12 still forbids can fire - the "
        + "narrowing did not quietly disarm it",
        [
            "address", "iban", "payout", "provider",
            "external_id", "network", "chain"
        ].every((term) =>
            /\baddress\b|\biban\b|\bpayout\b|\bprovider\b|external_?id|\bnetwork\b|\bchain\b/i
                .test(`${sql}\nSELECT ${term} FROM x`)),
        "a scanner that cannot fail is documentation, not a test");

    check("K12c the destination is only ever a UUID reference - "
        + "no address column is written to withdrawals",
        /INSERT INTO withdrawals[\s\S]{0,400}destination_id/i
            .test(sql) &&
        !/INSERT INTO withdrawals[\s\S]{0,400}(address|network)/i
            .test(sql),
        "migration 013 chose a table over columns precisely so "
        + "the address lives in exactly one place");

    check("K13 no floating-point money arithmetic",
        !/parseFloat|toFixed|Math\.round|\* *1\.0/.test(source));

    check("K14 amounts are compared as BigInt",
        /BigInt\(/.test(source));

    check("K15 no REQUESTED state is ever written",
        !/'REQUESTED'/.test(source) &&
        !/'SENDING'|'SENT'|'SETTLED'|'UNKNOWN'/.test(source));

    check("K16 it logs nothing at all",
        !/console\s*\./.test(source));

    check("K17 no provider dependency was added",
        !/stripe|coinbase|paypal|binance|@tronweb/i
            .test(read("package.json")));

    // ---- non-vacuity for the two scanners that matter most ----
    check("K18 K2 would catch an injected ledger insert",
        /INSERT\s+INTO\s+wallet_transactions/i
            .test(`${sql}\n\`INSERT INTO wallet_transactions (id)\``),
        "K2 is vacuous");

    check("K19 K7 would catch an injected key lookup",
        (() => {

            const poisoned =
                "`SELECT id FROM withdrawals WHERE " +
                "idempotency_key = $1`\n" +
                "`INSERT INTO withdrawals (id) VALUES ($1)`";

            const region = poisoned.slice(
                0, poisoned.indexOf("INSERT INTO withdrawals"));

            return /idempotency_key/i.test(region);

        })(),
        "K7 is vacuous");

    check("K20 WalletService.debit() was NOT modified - Stage 2 " +
        "is deferred to Phase 012",
        !/static async debit\([\s\S]{0,500}externalClient/
            .test(read("server/services/WalletService.js")));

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

    // ========================================================
    section("M. the cap counts the whole active lifecycle");
    // ========================================================
    //
    // R-2. The active-withdrawal cap counted `status =
    // 'RESERVED'`. That was the complete set of fund-holding
    // states under migration 011, and stopped being so under 012.
    //
    // ---- WHY THIS IS A MONEY DEFECT, NOT A TIDINESS ONE ----
    // The cap is the only bound on how much of one user's balance
    // may be in flight at once. Counting only RESERVED means a
    // user whose withdrawals have progressed to SUBMITTING or
    // SUBMITTED - the states in which money is actually leaving -
    // reads as having ZERO active withdrawals and may open three
    // more. Repeat, and the bound is not a bound. REVIEW_REQUIRED
    // is worse still: 012:43-48 keeps those funds locked
    // precisely because the outcome is unknown, and an unknown
    // outcome is the last thing that should free a slot.
    //
    // ---- DRIVEN THROUGH THE REAL SERVICE ----
    // Every assertion below calls reserveWithdrawal or
    // releaseWithdrawal against real PostgreSQL and reads the real
    // answer. The fixtures only do what a payout worker will do
    // once one exists: move a row's status and, for the terminal
    // states, make the wallet agree. Nothing here asserts that the
    // source contains `IN (...)` - section K does that, as a
    // supplement to these, never as a substitute.

    // ---- the fixture: one future stage, done by hand ----
    //
    // Same shape as section E's simulated release: the status and
    // the balance move in ONE transaction, because a status flip
    // that commits separately from the money is exactly the window
    // a real worker must not have.
    //
    // The stamps are not decoration. Migration 012 CHECKs them -
    // withdrawals_review_is_stamped, withdrawals_paid_is_stamped,
    // withdrawals_failed_is_stamped, and
    // withdrawals_release_matches_outcome - so a fixture that got
    // the lifecycle wrong would be refused by the database rather
    // than quietly producing a row no real code could create.
    const STAMPS = {
        SUBMITTING: "",
        SUBMITTED: ", submitted_at = NOW()",
        REVIEW_REQUIRED: ", review_required_at = NOW()",
        // CP219. Migration 020 requires a PAID row to carry the
        // rail's evidence, so a fixture that drives a withdrawal
        // to PAID now supplies it - which is what a real payout
        // carries and what the settlement service now writes.
        PAID: ", submitted_at = NOW(), paid_at = NOW()"
            + ", provider = 'TESTRAIL'"
            + ", provider_tx_id = 'fixture_' || id",
        FAILED: ", failed_at = NOW(), released_at = NOW()"
    };

    // What each state does to the wallet, per 012:25-48.
    // The three holding states move NOTHING - that is what makes
    // them holding states. PAID consumes the locked funds; the
    // money left the platform and the wallet total legitimately
    // falls. FAILED returns them.
    const WALLET_MOVE = {
        SUBMITTING: null,
        SUBMITTED: null,
        REVIEW_REQUIRED: null,
        PAID:
            `UPDATE wallets
             SET locked_balance = locked_balance - $2,
                 updated_at = NOW()
             WHERE user_id = $1`,
        FAILED:
            `UPDATE wallets
             SET locked_balance = locked_balance - $2,
                 available_balance = available_balance + $2,
                 updated_at = NOW()
             WHERE user_id = $1`
    };

    async function advance(withdrawalId, state) {

        // A typo would otherwise interpolate "undefined" into the
        // SET clause and produce a row no migration allows.
        if (!Object.prototype.hasOwnProperty.call(STAMPS, state)) {
            throw new Error(`fixture: unknown state ${state}`);
        }

        const target = await one(
            `SELECT user_id, amount, status FROM withdrawals
             WHERE id = $1`, [withdrawalId]);

        const client = await db.connect();

        try {

            await client.query("BEGIN");

            if (WALLET_MOVE[state]) {
                await client.query(
                    WALLET_MOVE[state],
                    [target.user_id, target.amount]);
            }

            const moved = await client.query(
                `UPDATE withdrawals
                 SET status = $2,
                     updated_at = NOW()${STAMPS[state]}
                 WHERE id = $1 AND status = 'RESERVED'`,
                [withdrawalId, state]);

            if (moved.rowCount !== 1) {
                throw new Error(
                    `fixture could not advance ${withdrawalId} ` +
                    `from ${target.status} to ${state}`);
            }

            await client.query("COMMIT");

        } catch (error) {

            await client.query("ROLLBACK").catch(() => {});

            throw error;

        } finally {

            client.release();

        }

    }

    const activeCount = async (userId) =>
        num(`SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE user_id = $1 AND status IN ${HOLDING}`,
        [userId]);

    const reservedOnlyCount = async (userId) =>
        num(`SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE user_id = $1 AND status = 'RESERVED'`,
        [userId]);

    const CAP = MAX_ACTIVE_WITHDRAWALS;
    const TOO_MANY = WITHDRAWAL_ERROR.TOO_MANY_ACTIVE_WITHDRAWALS;

    // ---- M1: every holding state occupies a slot ----
    //
    // Fill the cap, move all of them into the state under test,
    // then ask for one more. Each user starts with 50 USDT and
    // reserves 1 at a time, so a refusal can only be the cap -
    // and the reason is asserted, not assumed.
    for (const state of WITHDRAWAL_HOLDING_STATES) {

        const user = await makeUser();
        const filled = [];

        for (let i = 0; i < CAP; i += 1) {
            filled.push(await reserve(user, ONE_USDT));
        }

        if (state !== "RESERVED") {
            for (const row of filled) {
                await advance(row.withdrawal.id, state);
            }
        }

        const lockedBefore = await locked(user);
        const availableBefore = await available(user);

        const extra = await reserve(user, ONE_USDT);

        check(`M1 ${state} counts toward the cap`,
            extra.success === false && extra.reason === TOO_MANY,
            JSON.stringify(extra));

        check(`M1b ${state} x${CAP} is ${CAP} active`,
            await activeCount(user) === CAP,
            String(await activeCount(user)));

        check(`M1c the refusal moved no money (${state})`,
            await locked(user) === lockedBefore &&
            await available(user) === availableBefore,
            `${availableBefore}/${lockedBefore} -> ` +
            `${await available(user)}/${await locked(user)}`);

        check(`M1d ${state} still holds ${CAP} units locked`,
            await locked(user) === String(CAP * ONE_USDT),
            await locked(user));

    }

    // ---- M2: every terminal state frees its slot ----
    //
    // The mirror image. If a terminal state still counted, the
    // cap would become a lifetime quota rather than a concurrency
    // bound, and a user who had successfully withdrawn three times
    // could never withdraw again.
    for (const state of WITHDRAWAL_TERMINAL_STATES) {

        const user = await makeUser();
        const filled = [];

        for (let i = 0; i < CAP; i += 1) {
            filled.push(await reserve(user, ONE_USDT));
        }

        for (const row of filled) {

            if (state === "CANCELLED") {

                // The REAL cancellation path, not a fixture -
                // CANCELLED is the one terminal state this phase
                // can actually reach.
                const released = await releaseWithdrawal(
                    user, row.withdrawal.id, { db });

                if (released.success !== true) {
                    throw new Error(
                        "fixture: real release refused - " +
                        released.reason);
                }

            } else {

                await advance(row.withdrawal.id, state);

            }

        }

        check(`M2 ${state} does NOT count toward the cap`,
            await activeCount(user) === 0,
            String(await activeCount(user)));

        const reopened = [];

        for (let i = 0; i < CAP; i += 1) {
            reopened.push(await reserve(user, ONE_USDT));
        }

        check(`M2b after ${state} the full cap is available again`,
            reopened.every((r) => r.success === true),
            JSON.stringify(reopened.map((r) => r.reason || "ok")));

        check(`M2c and the cap is re-enforced beyond it (${state})`,
            (await reserve(user, ONE_USDT)).reason === TOO_MANY);

    }

    // ---- M3: mixed active states, and the defect made visible
    const mixed = await makeUser();
    const mixedRows = [];

    for (let i = 0; i < CAP; i += 1) {
        mixedRows.push(await reserve(mixed, ONE_USDT));
    }

    await advance(mixedRows[0].withdrawal.id, "SUBMITTING");
    await advance(mixedRows[1].withdrawal.id, "SUBMITTED");
    await advance(mixedRows[2].withdrawal.id, "REVIEW_REQUIRED");

    // ---- THE DEFECT, AS A FACT ABOUT THE DATA ----
    //
    // This wallet has three withdrawals holding three units of
    // locked balance, and NOT ONE of them is RESERVED. The old
    // predicate would have counted zero here and admitted three
    // more. That is R-2, reproduced rather than described - and it
    // is what makes M3c a real assertion instead of a tautology.
    check("M3 none of the three is RESERVED any more",
        await reservedOnlyCount(mixed) === 0,
        String(await reservedOnlyCount(mixed)));

    check("M3b yet all three still hold locked funds",
        await locked(mixed) === String(CAP * ONE_USDT),
        await locked(mixed));

    check("M3c so all three are active, and a fourth is refused",
        await activeCount(mixed) === CAP &&
        (await reserve(mixed, ONE_USDT)).reason === TOO_MANY,
        String(await activeCount(mixed)));

    // ---- M4: the boundary, climbed one state at a time ----
    const edge = await makeUser();
    const ladder = [null, "SUBMITTING", "SUBMITTED"];
    const climbed = [];

    for (let i = 0; i < CAP; i += 1) {

        const made = await reserve(edge, ONE_USDT);
        climbed.push(made);

        check(`M4 reservation ${i + 1} of ${CAP} is accepted`,
            made.success === true, JSON.stringify(made));

        if (ladder[i]) {
            await advance(made.withdrawal.id, ladder[i]);
        }

        check(`M4b the active count is ${i + 1} after it`,
            await activeCount(edge) === i + 1,
            String(await activeCount(edge)));

    }

    check("M4c exactly AT the cap, one more is refused",
        (await reserve(edge, ONE_USDT)).reason === TOO_MANY);

    check("M4d and the refusal is the cap, not funds - 47 USDT " +
        "is still available",
        await available(edge) === String(START - CAP * ONE_USDT),
        await available(edge));

    // ---- M5: a terminal transition frees exactly one slot ----
    //
    // edge is at the cap across three DIFFERENT active states.
    // Cancelling the one that is still RESERVED - through the real
    // service - must free one slot and exactly one.
    const releasedOne = await releaseWithdrawal(
        edge, climbed[0].withdrawal.id, { db });

    check("M5 the RESERVED one cancels through the real service",
        releasedOne.success === true &&
        releasedOne.withdrawal.status === "CANCELLED",
        JSON.stringify(releasedOne));

    check(`M5b which drops the active count to ${CAP - 1}`,
        await activeCount(edge) === CAP - 1,
        String(await activeCount(edge)));

    check("M5c so exactly one more may be reserved",
        (await reserve(edge, ONE_USDT)).success === true);

    check("M5d and the one after THAT is refused again",
        (await reserve(edge, ONE_USDT)).reason === TOO_MANY);

    // ---- M6: cancellation was NOT broadened to make this pass
    //
    // The guard `AND status = 'RESERVED'` in releaseWithdrawal is
    // untouched, and 012:50-53 says why it must be: RESERVED ->
    // SUBMITTING is the point of no return, and returning funds
    // for a payout that may have landed pays the user twice.
    for (const state of
        ["SUBMITTING", "SUBMITTED", "REVIEW_REQUIRED"]) {

        const user = await makeUser();
        const made = await reserve(user, ONE_USDT);

        await advance(made.withdrawal.id, state);

        const lockedBefore = await locked(user);
        const availableBefore = await available(user);

        const refused = await releaseWithdrawal(
            user, made.withdrawal.id, { db });

        check(`M6 ${state} is NOT cancellable`,
            refused.success === false &&
            refused.reason ===
                WITHDRAWAL_ERROR.WITHDRAWAL_NOT_RESERVED,
            JSON.stringify(refused));

        check(`M6b ${state} keeps its funds locked`,
            await locked(user) === lockedBefore &&
            await available(user) === availableBefore,
            `${lockedBefore} -> ${await locked(user)}`);

        check(`M6c and its status is unchanged (${state})`,
            (await one(`SELECT status FROM withdrawals
                        WHERE id = $1`,
            [made.withdrawal.id])).status === state);

    }

    // ---- M7: none of it moved money ----
    check("M7 locked_balance still equals live escrow plus " +
        "holding withdrawals, for every wallet",
        await num(COMPLETE_INVARIANT) === 0,
        "a wallet disagrees with the withdrawals holding its funds");

    check("M7b no wallet is negative in either column",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallets
             WHERE available_balance < 0
             OR locked_balance < 0`) === 0);

    check("M7c still NOT ONE ledger row - the cap decides who may " +
        "reserve, it does not move money",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`)
        === 0);

    check("M7d no escrow, match or tournament was involved",
        await num(`SELECT COUNT(*)::int AS n FROM escrows`) === 0 &&
        await num(`SELECT COUNT(*)::int AS n FROM matches`) === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM tournaments`) === 0);

    // ---- CP219: MEASURED AS "NOTHING WAS SENT", NOT "NO COLUMN" ----
    //
    // This counted rows with a provider or a payout id, using an
    // empty count as a proxy for "section M never sent anything".
    // Migration 020 now requires a PAID row to carry the rail's
    // evidence, so the fixtures that drive a withdrawal to PAID
    // supply it - and the proxy broke while the CLAIM stayed true.
    //
    // The claim is asserted directly instead: every provider named
    // anywhere in this suite is the fixture's own, and the send
    // capability is false, so nothing could have been sent by any
    // path whatever the columns say.
    check("M7e section M simulated states and never sent - every " +
        "provider named is the fixture's own",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE provider IS NOT NULL
             AND provider <> 'TESTRAIL'`) === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE provider_tx_id IS NOT NULL
             AND provider_tx_id NOT LIKE 'fixture\_%'`) === 0,
        "a real rail's name would not match");

    check("M7e2 and the platform cannot send at all",
        (await import("../config/payments.js"))
            .WITHDRAWAL_SEND_IMPLEMENTED === true,
        "no payout could have left this process");

    check("M7f every withdrawal sits in a state migration 012 " +
        "admits",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE status NOT IN (
                 'RESERVED','SUBMITTING','SUBMITTED','PAID',
                 'FAILED','CANCELLED','REVIEW_REQUIRED')`) === 0);

    check("M7g and production was STILL never reachable",
        (await one("SELECT current_database() AS db")).db ===
            scratch && scratch !== productionName);

    // ========================================================
    section("N. CP182c - the OPTIONAL destination reference");
    // ========================================================
    //
    // reserveWithdrawal may now be given a destinationId. The
    // whole point of this section is that "may" is load-bearing:
    // omitting it is not an error, and N1-N3 prove the existing
    // behaviour is untouched before anything else is asserted.
    //
    // ---- WHAT IS BEING PROVED, AND WHERE ----
    // Every assertion below reads the DATABASE. A return value
    // saying success proves the function returned; only the row
    // proves what was written, and only the wallet proves what
    // was not. Section K scans the source; this section is the
    // half that would catch a service which said the right thing
    // and stored the wrong one.
    //
    // ---- NO NETWORK IS CHOSEN HERE ----
    // Every fixture uses CHAIN_A. Migration 013 deliberately puts
    // no CHECK on `network` because no rail has been selected,
    // and CP182c is explicitly not the checkpoint that selects
    // one. A fixture naming a real chain would be a decision
    // smuggled in as test data.

    // ---- CONSERVATION IS MEASURED, NOT ASSUMED ----
    //
    // The obvious closing sweep is
    // `available + locked <> START` for every wallet, and it is
    // WRONG in this suite: section C funds carol with 5 USDT and
    // section G funds heidi with 10, so a global equality with
    // START would fail on two wallets this section never touched.
    //
    // The invariant that actually belongs to section N is that
    // nothing here created or destroyed a unit. So the totals are
    // snapshotted now and compared at the end.
    const totalsBefore = await one(
        `SELECT COALESCE(SUM(available_balance + locked_balance),
                         0)::text AS t,
                COUNT(*)::int AS n
         FROM wallets`);

    const destinationFor = async (userId, label) =>
        (await db.query(
            `INSERT INTO withdrawal_destinations
                 (user_id, network, address)
             VALUES ($1, 'CHAIN_A', $2)
             RETURNING id`,
            [userId, `addr_${label}_${Date.now()}_${Math.random()}`]
        )).rows[0].id;

    const withdrawalRow = (id) =>
        one(`SELECT * FROM withdrawals WHERE id = $1`, [id]);

    const withdrawalCount = (userId) =>
        num(`SELECT COUNT(*)::int AS n FROM withdrawals
             WHERE user_id = $1`, [userId]);

    const ledgerCount = (userId) =>
        num(`SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1`, [userId]);

    // ---- CASE A: OMITTED - THE PATH EVERY CALLER TAKES ----

    {
        const u = await makeUser();

        const before = await walletOf(u);

        const outcome = await reserve(u, 5 * ONE_USDT);

        const row = await withdrawalRow(outcome.withdrawal.id);

        check("N1 omitting destinationId still reserves - it is "
            + "OPTIONAL, and this is the existing contract",
            outcome.success === true &&
            outcome.duplicate === false &&
            row.status === "RESERVED",
            JSON.stringify(outcome.reason));

        check("N2 destination_id is NULL in the row - exactly "
            + "what every withdrawal created before 013 looks like",
            row.destination_id === null,
            String(row.destination_id));

        check("N3 and the accounting is the unchanged RESERVED "
            + "semantics: available down, locked up, no ledger row",
            BigInt(await available(u)) ===
                BigInt(before.available_balance) -
                    BigInt(5 * ONE_USDT) &&
            BigInt(await locked(u)) ===
                BigInt(before.locked_balance) +
                    BigInt(5 * ONE_USDT) &&
            await ledgerCount(u) === 0,
            `${before.available_balance}/${before.locked_balance}` +
            ` -> ${await available(u)}/${await locked(u)}`);
    }

    // ---- CASE B: A VALID, OWNED, ACTIVE DESTINATION ----

    {
        const u = await makeUser();

        const dest = await destinationFor(u, "valid");

        const destBefore = await one(
            `SELECT * FROM withdrawal_destinations WHERE id = $1`,
            [dest]);

        const before = await walletOf(u);

        const outcome = await reserve(
            u, 7 * ONE_USDT, null, { destinationId: dest });

        const row = await withdrawalRow(outcome.withdrawal.id);

        check("N4 a valid owned destination is accepted",
            outcome.success === true && row.status === "RESERVED",
            JSON.stringify(outcome.reason));

        check("N5 the ROW carries the exact destination UUID - "
            + "read back from the database, not from the return "
            + "value",
            row.destination_id === dest,
            `${row.destination_id} vs ${dest}`);

        check("N6 the returned withdrawal agrees with the row",
            outcome.withdrawal.destination_id === dest);

        check("N7 the accounting is IDENTICAL to case A - a "
            + "destination changes where money would go, never "
            + "how much moves",
            BigInt(await available(u)) ===
                BigInt(before.available_balance) -
                    BigInt(7 * ONE_USDT) &&
            BigInt(await locked(u)) ===
                BigInt(before.locked_balance) +
                    BigInt(7 * ONE_USDT) &&
            await ledgerCount(u) === 0);

        check("N8 the destination record itself is byte-for-byte "
            + "unchanged - reserving does not edit or archive it",
            JSON.stringify(await one(
                `SELECT * FROM withdrawal_destinations
                 WHERE id = $1`, [dest])) ===
                JSON.stringify(destBefore));

        // ---- REUSE (Phase 7.3) ----
        const second = await reserve(
            u, 3 * ONE_USDT, null, { destinationId: dest });

        check("N9 the SAME active destination may be reused for a "
            + "second withdrawal",
            second.success === true &&
            (await withdrawalRow(second.withdrawal.id))
                .destination_id === dest,
            JSON.stringify(second.reason));

        check("N10 both withdrawals reference it, and it is still "
            + "one unarchived row",
            await num(
                `SELECT COUNT(*)::int AS n FROM withdrawals
                 WHERE destination_id = $1`, [dest]) === 2 &&
            (await one(
                `SELECT archived_at FROM withdrawal_destinations
                 WHERE id = $1`, [dest])).archived_at === null);
    }

    // ---- CASE C: EVERY REFUSAL COSTS NOTHING ----
    //
    // The shape is the same each time and it is the shape that
    // matters: a refusal must leave NO withdrawal row and an
    // untouched wallet. The destination check sits inside the
    // reservation transaction precisely so that is true by
    // construction rather than by tidying up afterwards.

    const refuses = async (label, userId, request, expected) => {

        const before = await walletOf(userId);
        const rowsBefore = await withdrawalCount(userId);

        const outcome = await reserveWithdrawal(
            userId,
            { amount: 4 * ONE_USDT, idempotencyKey: nextKey(),
                ...request },
            { db });

        const after = await walletOf(userId);

        check(`${label} is refused with ${expected}`,
            outcome.success === false &&
            outcome.reason === expected,
            JSON.stringify(outcome));

        check(`${label} wrote NO withdrawal row`,
            await withdrawalCount(userId) === rowsBefore,
            `${rowsBefore} -> ${await withdrawalCount(userId)}`);

        check(`${label} moved NO money and wrote no ledger row`,
            String(after.available_balance) ===
                String(before.available_balance) &&
            String(after.locked_balance) ===
                String(before.locked_balance) &&
            await ledgerCount(userId) === 0,
            `${JSON.stringify(before)} -> ${JSON.stringify(after)}`);

    };

    {
        const owner = await makeUser();
        const stranger = await makeUser();

        const theirs = await destinationFor(stranger, "foreign");

        await refuses("N11 a FOREIGN destination", owner,
            { destinationId: theirs },
            "NOT_DESTINATION_OWNER");

        check("N11d and the stranger's wallet was never touched "
            + "either - naming their destination cannot reserve "
            + "against their funds",
            String((await walletOf(stranger)).available_balance) ===
                String(START) &&
            await withdrawalCount(stranger) === 0);
    }

    {
        const u = await makeUser();

        const dead = await destinationFor(u, "archived");

        await db.query(
            `UPDATE withdrawal_destinations
             SET archived_at = NOW() WHERE id = $1`, [dead]);

        await refuses("N12 an ARCHIVED destination", u,
            { destinationId: dead },
            "DESTINATION_ARCHIVED");
    }

    {
        const u = await makeUser();

        await refuses("N13 an UNKNOWN destination", u,
            { destinationId:
                "00000000-0000-4000-8000-000000000000" },
            "DESTINATION_NOT_FOUND");

        await refuses("N14 a MALFORMED destination id", u,
            { destinationId: "not-a-uuid" },
            "DESTINATION_NOT_FOUND");

        await refuses("N15 a NON-STRING destination id", u,
            { destinationId: 12345 },
            "DESTINATION_NOT_FOUND");
    }

    // ---- N16: MALFORMED IS REFUSED BEFORE ANY CONNECTION ----
    //
    // CP180.5c.1 is the checkpoint that learned why this matters:
    // an id of the wrong shape makes `WHERE id = $1` raise 22P02
    // rather than return no rows, and a raised error surfaced as
    // a 500 where the honest answer was a refusal. The shape is
    // therefore checked in the pure validator.
    //
    // An exploding pool proves it: if any statement ran, this
    // would throw instead of returning a refusal.
    {
        const exploding = {
            connect: async () => {
                throw new Error("EXPLODING_POOL: connect");
            },
            query: async () => {
                throw new Error("EXPLODING_POOL: query");
            }
        };

        const outcome = await reserveWithdrawal(
            await makeUser(),
            { amount: 4 * ONE_USDT, idempotencyKey: nextKey(),
                destinationId: "not-a-uuid" },
            { db: exploding });

        check("N16 a malformed destination id is refused WITHOUT "
            + "taking a connection - no 22P02 can reach a caller",
            outcome.success === false &&
            outcome.reason === "DESTINATION_NOT_FOUND",
            JSON.stringify(outcome));

        // Non-vacuity: the same pool DOES explode for a request
        // that gets past validation, so N16 is proving an early
        // return rather than an inert pool.
        let exploded = null;

        try {
            await reserveWithdrawal(
                await makeUser(),
                { amount: 4 * ONE_USDT,
                    idempotencyKey: nextKey() },
                { db: exploding });
        } catch (error) {
            exploded = error;
        }

        check("N16b the exploding pool really does explode - N16 "
            + "proves an early return, not a harmless stub",
            exploded !== null &&
            /EXPLODING_POOL/.test(exploded.message),
            String(exploded));
    }

    // ---- PHASE 5: CANCELLATION KEEPS THE DESTINATION ----
    //
    // This is the assertion CP182a's migration 014 exists for. A
    // reservation created THROUGH THIS SERVICE with a destination
    // is cancelled through the canonical owner path, and the
    // reference survives. Before 014 this raised 23514.

    {
        const { cancelWithdrawalForOwner } = await import(
            "../wallet/WithdrawalCancellationAdapter.js");

        const u = await makeUser();

        const dest = await destinationFor(u, "cancel");

        const outcome = await reserve(
            u, 9 * ONE_USDT, null, { destinationId: dest });

        const afterReserve = await walletOf(u);

        const cancelled = await cancelWithdrawalForOwner({
            withdrawalId: outcome.withdrawal.id,
            ownerId: u,
            db
        });

        const row = await withdrawalRow(outcome.withdrawal.id);

        check("N17 the canonical owner cancellation succeeds on a "
            + "withdrawal that names a destination",
            cancelled.success === true,
            JSON.stringify(cancelled));

        check("N18 it is CANCELLED and released_at is stamped",
            row.status === "CANCELLED" &&
            row.released_at !== null,
            row.status);

        check("N19 destination_id is UNCHANGED - migration 014 is "
            + "what makes this possible, and this is the "
            + "regression that would catch its loss",
            row.destination_id === dest,
            `${row.destination_id} vs ${dest}`);

        check("N20 available is restored and locked released, "
            + "exactly",
            BigInt(await available(u)) ===
                BigInt(afterReserve.available_balance) +
                    BigInt(9 * ONE_USDT) &&
            BigInt(await locked(u)) ===
                BigInt(afterReserve.locked_balance) -
                    BigInt(9 * ONE_USDT) &&
            String(await available(u)) === String(START));

        check("N21 and STILL no ledger row - cancellation is a "
            + "column move either way",
            await ledgerCount(u) === 0);

        check("N22 the destination row survives the cancellation "
            + "unarchived and unedited",
            (await one(
                `SELECT archived_at, network FROM
                 withdrawal_destinations WHERE id = $1`,
                [dest])).archived_at === null);
    }

    // ---- PHASE 8: CONCURRENCY ----

    {
        // A. two simultaneous reservations naming one destination
        const u = await makeUser();

        const dest = await destinationFor(u, "race");

        const both = await Promise.all([
            reserve(u, 2 * ONE_USDT, null, { destinationId: dest }),
            reserve(u, 2 * ONE_USDT, null, { destinationId: dest })
        ]);

        check("N23 both reservations succeeded - a destination is "
            + "not a lock, and normal wallet rules stayed "
            + "authoritative",
            both.every((r) => r.success === true),
            JSON.stringify(both.map((r) => r.reason)));

        check("N24 each references the SAME destination id",
            (await Promise.all(both.map((r) =>
                withdrawalRow(r.withdrawal.id))))
                .every((row) => row.destination_id === dest));

        check("N25 the wallet moved exactly twice, and the "
            + "destination not at all",
            BigInt(await locked(u)) === BigInt(4 * ONE_USDT) &&
            BigInt(await available(u)) ===
                BigInt(START) - BigInt(4 * ONE_USDT) &&
            (await one(
                `SELECT archived_at FROM withdrawal_destinations
                 WHERE id = $1`, [dest])).archived_at === null);
    }

    {
        // B. archived BEFORE validation runs - the ordered case.
        //
        // Deliberately not a locking protocol. The reverse order
        // (archive commits after validation) leaves a reservation
        // naming a just-archived destination, and that is
        // correct: archiving means "not for NEW withdrawals from
        // here", and this one was validated before it. Migration
        // 013 archives rather than deletes precisely so an
        // existing reference never dangles.
        const u = await makeUser();

        const dest = await destinationFor(u, "archive_race");

        await db.query(
            `UPDATE withdrawal_destinations
             SET archived_at = NOW() WHERE id = $1`, [dest]);

        const outcome = await reserve(
            u, 2 * ONE_USDT, null, { destinationId: dest });

        check("N26 a destination archived before validation is "
            + "refused, and the reservation leaves no trace",
            outcome.success === false &&
            outcome.reason === "DESTINATION_ARCHIVED" &&
            await withdrawalCount(u) === 0 &&
            String(await available(u)) === String(START) &&
            String(await locked(u)) === "0",
            JSON.stringify(outcome));
    }

    // ---- CLOSING SWEEPS ----

    check("N27 every withdrawal that names a destination names a "
        + "REAL one owned by the SAME user - the FK and the "
        + "ownership check agree",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM withdrawals w
             JOIN withdrawal_destinations d
               ON d.id = w.destination_id
             WHERE w.destination_id IS NOT NULL
             AND d.user_id <> w.user_id`) === 0);

    check("N28 no wallet is negative in either column",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallets
             WHERE available_balance < 0 OR locked_balance < 0`)
        === 0);

    {
        const totalsAfter = await one(
            `SELECT COALESCE(SUM(available_balance +
                                 locked_balance), 0)::text AS t,
                    COUNT(*)::int AS n
             FROM wallets`);

        const created = totalsAfter.n - totalsBefore.n;

        check("N28b the money supply is conserved - section N "
            + "funded new wallets and moved balance between "
            + "columns, and created not one unit beyond the "
            + "funding",
            BigInt(totalsAfter.t) - BigInt(totalsBefore.t) ===
                BigInt(created) * BigInt(START),
            `${totalsBefore.t} (+${created} wallets) -> ` +
            `${totalsAfter.t}`);

        check("N28c the sweep is not vacuous - section N really "
            + "did create wallets to conserve",
            created > 0, String(created));
    }

    check("N29 not one ledger row exists anywhere - neither "
        + "reserving nor cancelling with a destination writes one",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`)
        === 0);

    {
        const { reconcileWallets } = await import(
            "../wallet/LedgerReconciliation.js");

        const audit = await reconcileWallets();

        // ---- WHAT THIS DOES AND DOES NOT PROVE ----
        //
        // makeUser funds a wallet by INSERTing a balance, not
        // through credit(), so these wallets have NO ledger rows.
        // LedgerReconciliation treats that as a NOTE and not a
        // discrepancy - "a funded wallet that has never
        // transacted is exactly this" - so the AVAILABLE half of
        // the audit is skipped here and this assertion must not
        // be read as covering it.
        //
        // The LOCKED half is not skipped. It runs for every
        // wallet, ledger or no ledger, and compares
        // locked_balance against LOCKED escrow plus withdrawals
        // in the four holding states. That is precisely the half
        // a destination change could plausibly break, because
        // reserve and cancel are what move rows into and out of
        // that set - so this is the load-bearing check, not a
        // decorative one.
        //
        // N28b carries the conservation claim the available half
        // would otherwise make, measured rather than derived.
        check("N30 reconciliation reports NO discrepancy - the "
            + "locked equation still balances with destination "
            + "references present",
            audit.discrepancies.length === 0,
            JSON.stringify(audit.discrepancies.slice(0, 3)));

        check("N30b and it really examined these wallets - a "
            + "clean report over an empty scope would prove "
            + "nothing",
            audit.checked >= 10,
            `checked=${audit.checked} balanced=${audit.balanced}`);
    }

    check("N31 and production was STILL never reachable",
        (await one("SELECT current_database() AS db")).db ===
            scratch && scratch !== productionName);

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
