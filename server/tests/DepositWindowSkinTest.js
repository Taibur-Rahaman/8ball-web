// ============================================================
// TIME-WINDOW DEPOSIT REWARD SKINS - REAL POSTGRESQL
// (2026-12-14, co-founder decision #13)
// ============================================================
//
// Deposit inside a configured UTC window -> temporary skin.
// The shipped config is DISABLED with no window and deposits
// are OFF (empty allowlist), so production grants nothing;
// this suite drives an enabled window through the existing
// deps seam of creditPaymentEvent, exactly as the accounting
// suites inject TEST_NETWORKS / permitting compliance.
//
// ---- THE CLAIMS UNDER TEST ----
//   1. A credited deposit inside the window, at/above the
//      minimum, grants the skin once (claim row + temporary
//      skin, source DEPOSIT_WINDOW).
//   2. Outside the window / below the minimum / disabled /
//      unconfigured: the deposit still credits, no skin.
//   3. Idempotent: a second deposit in the same window and a
//      replay of the same payment event grant nothing more
//      and do not extend the expiry.
//   4. Failure isolation: a throwing reward hook never rolls
//      back the deposit credit.
//   5. Deposits-off posture unchanged: empty allowlist, the
//      production credit path still refuses every network.
//
// Window semantics: UTC, [start, end) - start inclusive, end
// exclusive. One grant per user per window.
//
// Disposable scratch database via the existing harness;
// dropped in `finally`. With no PostgreSQL reachable this
// exits 2 having run NO assertions - SKIPPED, not PASS.
//
// Run: node server/tests/DepositWindowSkinTest.js

import "dotenv/config";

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
import {
    forTests, permittingCompliance, TEST_NETWORKS, TEST_NETWORK
} from "./support/depositObservation.js";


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

const ONE_USDT = 1_000_000;
const START = 50 * ONE_USDT;
const QUALIFYING = 10 * ONE_USDT;

// A fixed window so boundaries are exact: 2027-01-01 00:00 UTC
// to 2027-01-02 00:00 UTC, [start, end).
const WINDOW = Object.freeze({
    enabled: true,
    windowStartUtc: "2027-01-01T00:00:00.000Z",
    windowEndUtc: "2027-01-02T00:00:00.000Z",
    skinId: "neon",
    skinDays: 7,
    minDepositUnits: QUALIFYING
});
const IN_WINDOW = Date.parse("2027-01-01T12:00:00.000Z");
const BEFORE = Date.parse("2026-12-31T23:59:59.999Z");
const AT_END = Date.parse("2027-01-02T00:00:00.000Z");

console.log("\nDEPOSIT WINDOW SKIN REWARD\n");

// ============================================================
// PURE CONFIG - no database needed
// ============================================================

const {
    DEPOSIT_WINDOW_REWARD, depositWindowRewardAt, TEMP_SKIN_SOURCES
} = await import("../config/rewards.js");
const { SUPPORTED_DEPOSIT_NETWORKS, depositNetwork } =
    await import("../config/deposits.js");

section("P. shipped config is inert; window semantics");

check("P1 shipped config is disabled with no window",
    DEPOSIT_WINDOW_REWARD.enabled === false &&
    DEPOSIT_WINDOW_REWARD.windowStartUtc === null &&
    DEPOSIT_WINDOW_REWARD.windowEndUtc === null);

check("P2 default config refuses at any instant/amount",
    depositWindowRewardAt(IN_WINDOW, QUALIFYING).reason ===
        "DISABLED" &&
    depositWindowRewardAt(Date.now(), 1000 * ONE_USDT).eligible ===
        false);

check("P3 enabled but unconfigured window refuses (fail closed)",
    depositWindowRewardAt(IN_WINDOW, QUALIFYING,
        { ...WINDOW, windowStartUtc: null }).reason === "NO_WINDOW" &&
    depositWindowRewardAt(IN_WINDOW, QUALIFYING,
        { ...WINDOW, windowEndUtc: WINDOW.windowStartUtc })
        .reason === "NO_WINDOW");

check("P4 start is inclusive, end is exclusive (UTC)",
    depositWindowRewardAt(
        Date.parse(WINDOW.windowStartUtc), QUALIFYING, WINDOW)
        .eligible === true &&
    depositWindowRewardAt(AT_END, QUALIFYING, WINDOW).reason ===
        "OUTSIDE_WINDOW" &&
    depositWindowRewardAt(BEFORE, QUALIFYING, WINDOW).reason ===
        "OUTSIDE_WINDOW");

check("P5 below the minimum refuses; exactly the minimum grants",
    depositWindowRewardAt(IN_WINDOW, QUALIFYING - 1, WINDOW)
        .reason === "BELOW_MINIMUM" &&
    depositWindowRewardAt(IN_WINDOW, QUALIFYING, WINDOW)
        .eligible === true);

check("P6 DEPOSIT_WINDOW is an admitted temporary-skin source",
    TEMP_SKIN_SOURCES.includes("DEPOSIT_WINDOW"));

check("P7 deposits-off posture untouched: allowlist empty",
    SUPPORTED_DEPOSIT_NETWORKS.length === 0 &&
    depositNetwork({ DEPOSIT_NETWORK: "USDT_TRON" }) === null &&
    depositNetwork({ DEPOSIT_NETWORK: TEST_NETWORK }) === null);

// ============================================================
// DATABASE
// ============================================================

const productionName = originalDatabaseName();
const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO database assertion in this file ran. This is " +
        "SKIPPED, not PASS.\n");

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
    redirectProcessToScratch(scratch);

    const { creditPaymentEvent } =
        await import("../payments/PaymentCreditProcessor.js");
    const { reapPaymentEvents } =
        await import("../payments/PaymentEventRecovery.js");
    const { createIntent } =
        await import("../payments/DepositIntentService.js");
    const DepositWindowRewardService =
        (await import("../services/DepositWindowRewardService.js"))
            .default;

    appPool = (await import("../config/database.js")).default;
    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];
    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    let seq = 0;

    async function makeUser() {
        seq += 1;
        const tag = `dws_${seq}_${Date.now()}`;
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

    async function makeEvent(reference, amount) {
        seq += 1;
        return one(
            `INSERT INTO payment_events (
                 provider, external_id, amount, currency, status,
                 reference, received_at,
                 network, finalised, signature_verified)
             VALUES ('TESTRAIL', $1, $2, 'USDT', 'RECEIVED', $3,
                     NOW() - INTERVAL '30 minutes',
                     $4, TRUE, TRUE)
             RETURNING *`,
            [`tx_${seq}_${Date.now()}`, amount, reference,
                TEST_NETWORK]);
    }

    /** One user + intent + event, ready to sweep. */
    async function deposit(amount = QUALIFYING) {
        const userId = await makeUser();
        const intent = await createIntent(userId, { amount });
        if (!intent.success) {
            throw new Error(`intent failed: ${intent.reason}`);
        }
        const event = await makeEvent(intent.reference, amount);
        return { userId, intent, event };
    }

    /** Second deposit for an existing user. */
    async function depositFor(userId, amount = QUALIFYING) {
        const intent = await createIntent(userId, { amount });
        if (!intent.success) {
            throw new Error(`intent failed: ${intent.reason}`);
        }
        const event = await makeEvent(intent.reference, amount);
        return { userId, intent, event };
    }

    const balanceOf = async (userId) =>
        String((await one(
            `SELECT available_balance FROM wallets
             WHERE user_id = $1`, [userId])).available_balance);

    const claimsOf = (userId) => num(
        `SELECT COUNT(*)::int AS n
         FROM deposit_window_skin_grants WHERE user_id = $1`,
        [userId]);

    const skinOf = (userId) => one(
        `SELECT skin_id, source, expires_at FROM temporary_skins
         WHERE user_id = $1`, [userId]);

    /** Sweep with the real processor + an enabled window at `now`. */
    const sweepWindow = (now, config = WINDOW) =>
        reapPaymentEvents({
            db,
            process: (event, client) =>
                creditPaymentEvent(event, client, {
                    networks: TEST_NETWORKS,
                    compliance: permittingCompliance(),
                    depositWindowReward: (c, args) =>
                        DepositWindowRewardService
                            .grantForCreditedDeposit(c,
                                { ...args, config }),
                    now: () => now
                })
        });

    section("A. in-window qualifying deposit grants the skin");

    const a = await deposit();
    const sweepA = await sweepWindow(IN_WINDOW);

    check("A1 the deposit credited",
        sweepA.credited === 1 &&
        await balanceOf(a.userId) === String(START + QUALIFYING),
        JSON.stringify(sweepA));

    check("A2 exactly one claim row, for this event and window",
        await claimsOf(a.userId) === 1 &&
        (await one(
            `SELECT payment_event_id, window_key, amount_units
             FROM deposit_window_skin_grants WHERE user_id = $1`,
            [a.userId])).payment_event_id === a.event.id);

    const skinA = await skinOf(a.userId);

    check("A3 temporary skin granted, source DEPOSIT_WINDOW",
        skinA && skinA.skin_id === "neon" &&
        skinA.source === "DEPOSIT_WINDOW",
        JSON.stringify(skinA));

    check("A4 expiry is credit instant + configured days",
        skinA &&
        Math.abs(new Date(skinA.expires_at).getTime() -
            (IN_WINDOW + 7 * 86_400_000)) < 1000,
        skinA && String(skinA.expires_at));

    section("B. idempotency: second deposit + replay grant nothing");

    const expiryBefore = new Date(skinA.expires_at).getTime();
    const a2 = await depositFor(a.userId);
    const sweepB = await sweepWindow(IN_WINDOW + 3_600_000);

    check("B1 second in-window deposit still credits",
        sweepB.credited === 1 &&
        await balanceOf(a.userId) ===
            String(START + 2 * QUALIFYING));

    check("B2 but no second claim and no expiry extension",
        await claimsOf(a.userId) === 1 &&
        new Date((await skinOf(a.userId)).expires_at).getTime() ===
            expiryBefore);

    // Replay the very same credited event at the service seam.
    const replay = await DepositWindowRewardService
        .grantForCreditedDeposit(db, {
            userId: a.userId,
            paymentEventId: a.event.id,
            depositIntentId: a.intent.intent.id,
            amountUnits: QUALIFYING,
            now: IN_WINDOW + 7_200_000,
            config: WINDOW
        });

    check("B3 replaying the same payment event grants nothing",
        replay.granted === false &&
        replay.reason === "ALREADY_GRANTED" &&
        await claimsOf(a.userId) === 1 &&
        new Date((await skinOf(a.userId)).expires_at).getTime() ===
            expiryBefore,
        JSON.stringify(replay));

    section("C. outside window / below minimum / disabled: no grant");

    const c1 = await deposit();
    await sweepWindow(BEFORE);
    check("C1 before the window: credits, no skin",
        await balanceOf(c1.userId) ===
            String(START + QUALIFYING) &&
        await claimsOf(c1.userId) === 0 &&
        !(await skinOf(c1.userId)));

    const c2 = await deposit();
    await sweepWindow(AT_END);
    check("C2 at the exclusive end: credits, no skin",
        await balanceOf(c2.userId) ===
            String(START + QUALIFYING) &&
        await claimsOf(c2.userId) === 0);

    const c3 = await deposit(QUALIFYING - ONE_USDT);
    await sweepWindow(IN_WINDOW);
    check("C3 below the minimum in-window: credits, no skin",
        await balanceOf(c3.userId) ===
            String(START + QUALIFYING - ONE_USDT) &&
        await claimsOf(c3.userId) === 0);

    // Shipped defaults end to end: forTests injects only the
    // test network + compliance, so the reward hook is the
    // production default (disabled, no window).
    const c4 = await deposit();
    const sweepC4 = await reapPaymentEvents({
        db, process: forTests(creditPaymentEvent) });
    check("C4 shipped disabled config: credits, grants nothing",
        sweepC4.credited === 1 &&
        await claimsOf(c4.userId) === 0 &&
        !(await skinOf(c4.userId)));

    section("D. failure isolation: reward throws, credit stands");

    const d = await deposit();
    const sweepD = await reapPaymentEvents({
        db,
        process: (event, client) =>
            creditPaymentEvent(event, client, {
                networks: TEST_NETWORKS,
                compliance: permittingCompliance(),
                depositWindowReward: async (client2) => {
                    // A real database fault inside the hook, so
                    // the savepoint - not just a JS catch - is
                    // what saves the credit.
                    await client2.query(
                        "SELECT * FROM no_such_reward_table");
                    return { granted: true, reason: "UNREACHABLE" };
                },
                now: () => IN_WINDOW
            })
    });

    check("D1 deposit credited despite the throwing reward hook",
        sweepD.credited === 1 &&
        await balanceOf(d.userId) === String(START + QUALIFYING),
        JSON.stringify(sweepD));

    check("D2 event is CREDITED, no claim, no skin left behind",
        (await one(
            `SELECT status FROM payment_events WHERE id = $1`,
            [d.event.id])).status === "CREDITED" &&
        await claimsOf(d.userId) === 0 &&
        !(await skinOf(d.userId)));

    section("E. production posture: deposits still off");

    // No deps at all: the real allowlist is empty, so even a
    // perfect observation is refused before any credit - and
    // therefore before any reward.
    const e = await deposit();
    const sweepE = await reapPaymentEvents({
        db, process: creditPaymentEvent });

    check("E1 production processor refuses the credit outright",
        sweepE.credited === 0 &&
        await balanceOf(e.userId) === String(START) &&
        await claimsOf(e.userId) === 0,
        JSON.stringify(sweepE));

    check("E2 refusal names the unsupported network",
        String((await one(
            `SELECT failure_reason FROM payment_events
             WHERE id = $1`, [e.event.id])).failure_reason)
            .includes("NETWORK_UNSUPPORTED"));

    section("F. migration 057 shape");

    check("F1 migration 057 is recorded",
        await num(
            `SELECT COUNT(*)::int AS n FROM schema_migrations
             WHERE name = '057_deposit_window_skins.sql'`) === 1);

    check("F2 temporary_skins CHECK admits DEPOSIT_WINDOW",
        String((await one(
            `SELECT pg_get_constraintdef(oid) AS def
             FROM pg_constraint
             WHERE conname = 'temporary_skins_source_check'`)).def)
            .includes("DEPOSIT_WINDOW"));

    check("F3 money conserved: credits equal ledger deposits",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE type = 'DEPOSIT'`) === 7);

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
