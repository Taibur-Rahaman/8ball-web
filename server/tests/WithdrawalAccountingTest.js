// ============================================================
// WITHDRAWAL ACCOUNTING - REAL POSTGRESQL, REAL CONCURRENCY
// ============================================================
//
// CP180.2. Where a withdrawal's state change meets a wallet
// balance.
//
// ---- THE ONE ASSERTION THIS FILE EXISTS FOR ----
// At PAID, available does NOT move. The reservation already took
// the amount out of available and put it in locked, without
// writing a ledger row. Debiting available again would take it
// from the player twice, and LedgerReconciliation's
//
//     expected available = ledger head - holding withdrawals
//
// would report the difference forever. Every PAID scenario below
// re-reads available and asserts it is unchanged.
//
// ---- WHY THE CONCURRENCY CASES USE TWO REAL CONNECTIONS ----
// "Exactly one of two simultaneous PAID attempts succeeds" is a
// claim about PostgreSQL row locks. A mock cannot make it true or
// false, so every race below opens two clients on the scratch
// database and runs them with Promise.all. What is asserted is
// the state AFTER both settle: one status, one ledger row, one
// balance movement.
//
// ---- DATABASE SAFETY ----
// Disposable scratch database via the existing harness.
// redirectProcessToScratch runs BEFORE any application import -
// the CP179.1 defect was exactly that ordering, where the Pool
// was built against the production name and the fixtures went to
// one database while the code read another.
//
// ---- SKIP IS NOT PASS ----
// With no PostgreSQL reachable this exits 2 having run NO
// assertion. Nothing in this file has an offline half, because
// nothing it claims can be demonstrated without a database.
//
// Run: node server/tests/WithdrawalAccountingTest.js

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
    scratchConnectionProof,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";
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

const ONE_USDT = 1_000_000;
const START = 100 * ONE_USDT;
const AMOUNT = 10 * ONE_USDT;

console.log("\nWITHDRAWAL ACCOUNTING\n");

// ============================================================
// PRE-FLIGHT - BEFORE ANY APPLICATION IMPORT
// ============================================================

const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`\n  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO assertion ran. Nothing was created and no balance\n" +
        "  was read. This is SKIPPED, not PASS: the accounting\n" +
        "  model, every concurrency race and every reconciliation\n" +
        "  invariant in this file are UNVERIFIED by such a run.\n");

    process.exit(2);

}

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED\n");

await createScratchDatabase(scratch);

let db = null;

// CP534X.11: the APPLICATION pool - config/database.js's default
// export. transitionWithdrawal, reconcileWallets and reserveWithdrawal
// are called here with no db, so they default to it, and
// WalletService.credit connects through it directly. Held outside the
// try so the finally can end it BEFORE the drop; left open, the drop's
// backend termination would kill its idle clients (57P01), as CP534X.3
// saw in TurnTimeoutTest.
let appPool = null;

try {

    await migrateScratchDatabase(scratch);

    // MUST precede every application import below.
    redirectProcessToScratch(scratch);

    // First application module loaded, so the pool every service
    // shares is built from the redirected DB_* - and is in hand for
    // the finally even if a later import throws.
    appPool = (await import("../config/database.js")).default;

    const WalletService =
        (await import("../services/WalletService.js")).default;

    const { reserveWithdrawal } =
        await import("../payments/WithdrawalService.js");

    const {
        transitionWithdrawal,
        SETTLEMENT_ERROR
    } = await import("../wallet/WithdrawalSettlementService.js");

    const {
        WITHDRAWAL_STATE: S,
        TRANSITION_ACTOR,
        TRANSITION_ERROR
    } = await import("../payments/WithdrawalStateMachine.js");

    const { reconcileWallets } =
        await import("../wallet/LedgerReconciliation.js");

    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];

    // ========================================================
    section("0. every participant is on the scratch database");
    // ========================================================

    const here = await appPool.query(
        "SELECT current_database() AS db");

    check("0a the application Pool is on the scratch database",
        here.rows[0].db === scratch, here.rows[0].db);

    check("0b it is NOT the configured production database",
        here.rows[0].db !== productionName);

    check("0c the Pool was CONSTRUCTED for it - the CP179.1 "
        + "import-order defect is not back",
        appPool.options &&
        appPool.options.database === scratch,
        String(appPool.options && appPool.options.database));

    check("0d the fixture pool agrees",
        (await db.query("SELECT current_database() AS db"))
            .rows[0].db === scratch);

    // CP534X.11: the full proof - database AND the disposable server's
    // identity (cluster_name, port) - for both pools, and a refusal.
    // 0a-0d above only ever recorded a failure and carried on.
    {
        const testProof = await scratchConnectionProof(db, scratch);

        check("0e this test's pool is on the disposable scratch database",
            testProof.ok, testProof.problems.join("; "));

        const appProof = await scratchConnectionProof(appPool, scratch);

        check("0f the APPLICATION pool is on the same disposable " +
            "scratch database", appProof.ok, appProof.problems.join("; "));

        if (!testProof.ok || !appProof.ok) {
            throw new Error(
                "REFUSING TO CONTINUE: a pool is not on the scratch database.");
        }
    }

    let seq = 0;

    /**
     * A funded player with a REAL ledger history.
     *
     * The funds arrive through WalletService.credit rather than a
     * direct INSERT, because settlePaidWithdrawal refuses a wallet
     * with no ledger rows - there is nothing to append to. That
     * refusal is deliberate and a fixture that inserted a balance
     * directly would be testing a state production cannot reach.
     */
    async function makePlayer(balance = START) {

        seq += 1;

        const tag = `wac_${seq}_${Date.now()}`;

        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`]);

        const id = created.rows[0].id;

        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, 0)`, [id]);

        await WalletService.credit(
            id, balance, "DEPOSIT", null, "Test funding.");

        return { id, username: tag };

    }

    const snapshot = async (userId) => {

        const wallet = await one(
            `SELECT available_balance, locked_balance
             FROM wallets WHERE user_id = $1`, [userId]);

        const head = await one(
            `SELECT balance_after FROM wallet_transactions
             WHERE user_id = $1
             ORDER BY created_at DESC, id DESC LIMIT 1`, [userId]);

        const withdrawRows = await one(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1 AND type = 'WITHDRAW'`, [userId]);

        return {
            available: BigInt(wallet.available_balance),
            locked: BigInt(wallet.locked_balance),
            head: head ? BigInt(head.balance_after) : null,
            withdrawRows: withdrawRows.n
        };

    };

    const show = (s) => JSON.stringify({
        available: String(s.available),
        locked: String(s.locked),
        head: s.head === null ? null : String(s.head),
        withdrawRows: s.withdrawRows
    });

    const statusOf = async (id) =>
        (await one(`SELECT status FROM withdrawals WHERE id = $1`,
            [id])).status;

    let keySeq = 0;

    /** A player with one RESERVED withdrawal, ready to settle. */
    async function reserved(amount = AMOUNT) {

        const player = await makePlayer();

        keySeq += 1;

        const outcome = await reserveWithdrawal(
            player.id,
            { amount, idempotencyKey: `wac_${keySeq}_${Date.now()}` });

        if (!outcome.success) {
            throw new Error(
                `fixture reservation failed: ${outcome.reason}`);
        }

        return { player, withdrawalId: outcome.withdrawal.id, amount };

    }

    const evidence = (tag) => ({
        provider: "NONE",
        providerTxId: `tx_${tag}_${Date.now()}_${Math.random()}`
    });

    const toPaid = (withdrawalId, tag) => transitionWithdrawal({
        withdrawalId, to: S.PAID, evidence: evidence(tag) });

    /** Drive RESERVED -> SUBMITTING -> SUBMITTED. */
    async function advanceToSubmitted(withdrawalId) {

        await transitionWithdrawal({
            withdrawalId, to: S.SUBMITTING });

        await transitionWithdrawal({
            withdrawalId, to: S.SUBMITTED });

    }

    // ========================================================
    section("1. the reservation itself - the CP160 model");
    // ========================================================

    {
        const player = await makePlayer();

        const before = await snapshot(player.id);

        check("1a funding wrote a real ledger head",
            before.head === BigInt(START) &&
            before.available === BigInt(START) &&
            before.locked === 0n,
            show(before));

        keySeq += 1;

        const outcome = await reserveWithdrawal(player.id, {
            amount: AMOUNT,
            idempotencyKey: `wac_r_${keySeq}_${Date.now()}` });

        const after = await snapshot(player.id);

        check("1b RESERVED moves available into locked",
            outcome.success === true &&
            after.available === before.available - BigInt(AMOUNT) &&
            after.locked === before.locked + BigInt(AMOUNT),
            `${show(before)} -> ${show(after)}`);

        check("1c and writes NO ledger row - the head is untouched",
            after.head === before.head &&
            after.withdrawRows === 0,
            show(after));

        check("1d the sum is conserved",
            after.available + after.locked ===
                before.available + before.locked);
    }

    // ========================================================
    section("2. the non-moving states");
    // ========================================================

    {
        const { player, withdrawalId } = await reserved();

        const before = await snapshot(player.id);

        await transitionWithdrawal({
            withdrawalId, to: S.SUBMITTING });

        const submitting = await snapshot(player.id);

        check("2a SUBMITTING moves no balance",
            submitting.available === before.available &&
            submitting.locked === before.locked &&
            submitting.head === before.head &&
            await statusOf(withdrawalId) === "SUBMITTING",
            `${show(before)} -> ${show(submitting)}`);

        await transitionWithdrawal({ withdrawalId, to: S.SUBMITTED });

        const submitted = await snapshot(player.id);

        check("2b SUBMITTED moves no balance",
            submitted.available === before.available &&
            submitted.locked === before.locked &&
            submitted.head === before.head,
            show(submitted));

        await transitionWithdrawal({
            withdrawalId, to: S.REVIEW_REQUIRED });

        const review = await snapshot(player.id);

        check("2c REVIEW_REQUIRED moves no balance - funds stay "
            + "locked precisely because nobody knows",
            review.available === before.available &&
            review.locked === before.locked &&
            review.head === before.head &&
            review.withdrawRows === 0,
            show(review));

        // The holding term is what keeps the reconciler quiet
        // while the funds sit locked with no ledger row.
        const audit = await reconcileWallets();

        check("2d reconciliation is clean while REVIEW_REQUIRED "
            + "holds the funds",
            audit.discrepancies.filter((d) =>
                d.userId === player.id).length === 0,
            JSON.stringify(audit.discrepancies.filter((d) =>
                d.userId === player.id)));
    }

    // ========================================================
    section("3. PAID - available must NOT move");
    // ========================================================

    {
        const { player, withdrawalId } = await reserved();

        await advanceToSubmitted(withdrawalId);

        const before = await snapshot(player.id);

        const result = await toPaid(withdrawalId, "paid");

        const after = await snapshot(player.id);

        check("3a the transition succeeded and is terminal",
            result.success === true && result.moved === true &&
            await statusOf(withdrawalId) === "PAID");

        check("3b available is UNCHANGED - the reservation "
            + "already moved it",
            after.available === before.available,
            `${before.available} -> ${after.available}`);

        check("3c locked fell by exactly the amount",
            after.locked === before.locked - BigInt(AMOUNT),
            `${before.locked} -> ${after.locked}`);

        check("3d exactly ONE WITHDRAW ledger row exists",
            after.withdrawRows === 1, String(after.withdrawRows));

        check("3e the head fell by exactly the amount",
            after.head === before.head - BigInt(AMOUNT),
            `${before.head} -> ${after.head}`);

        const row = await one(
            `SELECT amount, balance_before, balance_after, type,
                    provider, external_id, reference_id
             FROM wallet_transactions
             WHERE user_id = $1 AND type = 'WITHDRAW'`,
            [player.id]);

        check("3f the row is negative and typed WITHDRAW",
            BigInt(row.amount) === -BigInt(AMOUNT) &&
            row.type === "WITHDRAW",
            JSON.stringify(row));

        check("3g balance_before is the PREVIOUS HEAD, not the "
            + "live available balance",
            BigInt(row.balance_before) === before.head &&
            BigInt(row.balance_before) !== before.available,
            `before_head=${before.head} `
            + `live_available=${before.available} `
            + `row=${row.balance_before}`);

        check("3h balance_after is head - amount, so the chain "
            + "still joins",
            BigInt(row.balance_after) ===
                before.head - BigInt(AMOUNT));

        check("3i the magnitude invariant holds - "
            + "|after - before| == |amount|",
            BigInt(row.balance_after) - BigInt(row.balance_before)
                === BigInt(row.amount));

        check("3j the payout identity is recorded on the row",
            row.provider === "NONE" &&
            typeof row.external_id === "string" &&
            row.external_id.length > 0 &&
            row.reference_id === withdrawalId,
            JSON.stringify(row));

        // ---- THE INVARIANT, AS THE RECONCILER COMPUTES IT ----
        const audit = await reconcileWallets();

        check("3k reconciliation is clean after PAID - "
            + "expected available = head - holding",
            audit.discrepancies.filter((d) =>
                d.userId === player.id).length === 0,
            JSON.stringify(audit.discrepancies.filter((d) =>
                d.userId === player.id)));

        check("3l and the wallet agrees with its own head",
            after.available === after.head,
            `${after.available} vs ${after.head}`);
    }

    // ========================================================
    section("4. FAILED and CANCELLED return the funds");
    // ========================================================

    {
        const { player, withdrawalId } = await reserved();

        await advanceToSubmitted(withdrawalId);

        const before = await snapshot(player.id);

        await transitionWithdrawal({ withdrawalId, to: S.FAILED });

        const after = await snapshot(player.id);

        check("4a FAILED returns locked to available",
            after.available === before.available + BigInt(AMOUNT) &&
            after.locked === before.locked - BigInt(AMOUNT),
            `${show(before)} -> ${show(after)}`);

        check("4b and writes NO payout ledger row - the head is "
            + "untouched",
            after.head === before.head &&
            after.withdrawRows === 0,
            show(after));

        check("4c reconciliation is clean after FAILED",
            (await reconcileWallets()).discrepancies
                .filter((d) => d.userId === player.id).length === 0);
    }

    {
        const { player, withdrawalId } = await reserved();

        const before = await snapshot(player.id);

        await transitionWithdrawal({
            withdrawalId,
            to: S.CANCELLED,
            actor: TRANSITION_ACTOR.OWNER,
            ownerId: player.id });

        const after = await snapshot(player.id);

        check("4d CANCELLED returns locked to available",
            after.available === before.available + BigInt(AMOUNT) &&
            after.locked === before.locked - BigInt(AMOUNT) &&
            await statusOf(withdrawalId) === "CANCELLED",
            `${show(before)} -> ${show(after)}`);

        check("4e and writes no payout ledger row",
            after.head === before.head && after.withdrawRows === 0);

        check("4f a stranger cannot cancel it - ownership comes "
            + "from the LOCKED row",
            (await transitionWithdrawal({
                withdrawalId: (await reserved()).withdrawalId,
                to: S.CANCELLED,
                actor: TRANSITION_ACTOR.OWNER,
                ownerId: player.id })).reason ===
                SETTLEMENT_ERROR.NOT_WITHDRAWAL_OWNER);
    }

    // ========================================================
    section("A. two simultaneous PAID attempts");
    // ========================================================

    {
        const { player, withdrawalId } = await reserved();

        await advanceToSubmitted(withdrawalId);

        const before = await snapshot(player.id);

        const results = await Promise.allSettled([
            toPaid(withdrawalId, "raceA1"),
            toPaid(withdrawalId, "raceA2")
        ]);

        const moved = results.filter((r) =>
            r.status === "fulfilled" && r.value.moved === true);

        const after = await snapshot(player.id);

        check("A1 exactly ONE attempt moved the withdrawal",
            moved.length === 1,
            JSON.stringify(results.map((r) =>
                r.status === "fulfilled"
                    ? r.value.reason || "moved"
                    : String(r.reason && r.reason.message))));

        check("A2 exactly ONE WITHDRAW ledger row exists",
            after.withdrawRows === 1, String(after.withdrawRows));

        check("A3 locked fell exactly once",
            after.locked === before.locked - BigInt(AMOUNT),
            `${before.locked} -> ${after.locked}`);

        check("A4 available never moved",
            after.available === before.available);

        check("A5 the head fell exactly once",
            after.head === before.head - BigInt(AMOUNT));

        check("A6 the status is PAID",
            await statusOf(withdrawalId) === "PAID");

        check("A7 reconciliation is clean",
            (await reconcileWallets()).discrepancies
                .filter((d) => d.userId === player.id).length === 0);
    }

    // ========================================================
    section("B. PAID then a duplicate PAID");
    // ========================================================

    {
        const { player, withdrawalId } = await reserved();

        await advanceToSubmitted(withdrawalId);

        await toPaid(withdrawalId, "dupB1");

        const after = await snapshot(player.id);

        const repeat = await toPaid(withdrawalId, "dupB2");

        const afterRepeat = await snapshot(player.id);

        check("B1 the duplicate did not move it again",
            repeat.moved !== true &&
            repeat.reason === SETTLEMENT_ERROR.ALREADY_IN_STATE,
            JSON.stringify(repeat));

        check("B2 no second ledger row",
            afterRepeat.withdrawRows === 1 &&
            after.withdrawRows === 1);

        check("B3 no second balance mutation",
            afterRepeat.available === after.available &&
            afterRepeat.locked === after.locked &&
            afterRepeat.head === after.head,
            `${show(after)} -> ${show(afterRepeat)}`);
    }

    // ========================================================
    section("C. PAID racing FAILED");
    // ========================================================

    {
        const { player, withdrawalId } = await reserved();

        await advanceToSubmitted(withdrawalId);

        const before = await snapshot(player.id);

        const results = await Promise.allSettled([
            toPaid(withdrawalId, "raceC"),
            transitionWithdrawal({ withdrawalId, to: S.FAILED })
        ]);

        const after = await snapshot(player.id);

        const status = await statusOf(withdrawalId);

        check("C1 exactly one terminal outcome was reached",
            status === "PAID" || status === "FAILED", status);

        check("C2 exactly one of the two moved it",
            results.filter((r) =>
                r.status === "fulfilled" && r.value.moved === true)
                .length === 1);

        check("C3 the accounting matches the outcome that won",
            status === "PAID"
                ? (after.available === before.available &&
                    after.locked === before.locked - BigInt(AMOUNT) &&
                    after.withdrawRows === 1 &&
                    after.head === before.head - BigInt(AMOUNT))
                : (after.available ===
                        before.available + BigInt(AMOUNT) &&
                    after.locked === before.locked - BigInt(AMOUNT) &&
                    after.withdrawRows === 0 &&
                    after.head === before.head),
            `${status}: ${show(before)} -> ${show(after)}`);

        check("C4 locked never went negative",
            after.locked >= 0n, String(after.locked));

        check("C5 no double release and no duplicate row",
            after.withdrawRows <= 1 &&
            after.available + after.locked <=
                before.available + before.locked);

        check("C6 reconciliation is clean either way",
            (await reconcileWallets()).discrepancies
                .filter((d) => d.userId === player.id).length === 0);
    }

    // ========================================================
    section("D/E. resolving a review");
    // ========================================================

    {
        const { player, withdrawalId } = await reserved();

        await advanceToSubmitted(withdrawalId);

        await transitionWithdrawal({
            withdrawalId, to: S.REVIEW_REQUIRED });

        const before = await snapshot(player.id);

        const result = await transitionWithdrawal({
            withdrawalId,
            to: S.PAID,
            actor: TRANSITION_ACTOR.OPERATOR,
            evidence: { ...evidence("reviewD"), operatorId: "op-1" }
        });

        const after = await snapshot(player.id);

        check("D1 REVIEW_REQUIRED -> PAID succeeded",
            result.moved === true &&
            await statusOf(withdrawalId) === "PAID");

        check("D2 locked fell once, available unchanged",
            after.locked === before.locked - BigInt(AMOUNT) &&
            after.available === before.available,
            `${show(before)} -> ${show(after)}`);

        check("D3 exactly one WITHDRAW row",
            after.withdrawRows === 1);

        check("D4 a worker cannot resolve a review",
            (await transitionWithdrawal({
                withdrawalId: (await (async () => {
                    const r = await reserved();
                    await advanceToSubmitted(r.withdrawalId);
                    await transitionWithdrawal({
                        withdrawalId: r.withdrawalId,
                        to: S.REVIEW_REQUIRED });
                    return r;
                })()).withdrawalId,
                to: S.PAID,
                actor: TRANSITION_ACTOR.WORKER,
                evidence: evidence("workerD")
            })).reason === TRANSITION_ERROR.WRONG_ACTOR);
    }

    {
        const { player, withdrawalId } = await reserved();

        await advanceToSubmitted(withdrawalId);

        await transitionWithdrawal({
            withdrawalId, to: S.REVIEW_REQUIRED });

        const before = await snapshot(player.id);

        await transitionWithdrawal({
            withdrawalId,
            to: S.FAILED,
            actor: TRANSITION_ACTOR.OPERATOR,
            evidence: { operatorId: "op-1" }
        });

        const after = await snapshot(player.id);

        check("E1 REVIEW_REQUIRED -> FAILED releases once",
            after.available === before.available + BigInt(AMOUNT) &&
            after.locked === before.locked - BigInt(AMOUNT),
            `${show(before)} -> ${show(after)}`);

        check("E2 and writes no payout row",
            after.withdrawRows === 0 && after.head === before.head);
    }

    // ========================================================
    section("F. duplicate CANCELLED");
    // ========================================================

    {
        const { player, withdrawalId } = await reserved();

        await transitionWithdrawal({
            withdrawalId, to: S.CANCELLED,
            actor: TRANSITION_ACTOR.OWNER, ownerId: player.id });

        const after = await snapshot(player.id);

        const repeat = await transitionWithdrawal({
            withdrawalId, to: S.CANCELLED,
            actor: TRANSITION_ACTOR.OWNER, ownerId: player.id });

        const afterRepeat = await snapshot(player.id);

        check("F1 the second cancel moved nothing",
            repeat.moved !== true &&
            afterRepeat.available === after.available &&
            afterRepeat.locked === after.locked,
            `${show(after)} -> ${show(afterRepeat)}`);

        check("F2 one release only - the funds came back once",
            afterRepeat.available === BigInt(START) &&
            afterRepeat.locked === 0n,
            show(afterRepeat));
    }

    // ========================================================
    section("G/H/I. terminal states are sealed");
    // ========================================================

    {
        // G: PAID cannot become anything.
        const paid = await reserved();
        await advanceToSubmitted(paid.withdrawalId);
        await toPaid(paid.withdrawalId, "sealG");

        const afterPaid = await snapshot(paid.player.id);

        for (const to of [S.FAILED, S.CANCELLED, S.REVIEW_REQUIRED]) {

            const refused = await transitionWithdrawal({
                withdrawalId: paid.withdrawalId,
                to,
                actor: TRANSITION_ACTOR.OPERATOR,
                ownerId: paid.player.id,
                evidence: { ...evidence("sealG"),
                    operatorId: "op-1" } });

            check(`G1 PAID -> ${to} is refused`,
                refused.success === false &&
                refused.reason === TRANSITION_ERROR.TERMINAL_STATE,
                JSON.stringify(refused));

        }

        check("G2 and nothing moved while it was being refused",
            JSON.stringify(show(await snapshot(paid.player.id))) ===
                JSON.stringify(show(afterPaid)));

        // H: FAILED cannot become PAID.
        const failed = await reserved();
        await advanceToSubmitted(failed.withdrawalId);
        await transitionWithdrawal({
            withdrawalId: failed.withdrawalId, to: S.FAILED });

        const afterFailed = await snapshot(failed.player.id);

        const hRefused = await transitionWithdrawal({
            withdrawalId: failed.withdrawalId,
            to: S.PAID,
            actor: TRANSITION_ACTOR.OPERATOR,
            evidence: { ...evidence("sealH"), operatorId: "op-1" } });

        check("H1 FAILED -> PAID is refused as terminal - the "
            + "funds already went back, paying would create money",
            hRefused.reason === TRANSITION_ERROR.TERMINAL_STATE,
            JSON.stringify(hRefused));

        check("H2 and no WITHDRAW row was written",
            (await snapshot(failed.player.id)).withdrawRows === 0 &&
            afterFailed.withdrawRows === 0);

        // I: CANCELLED cannot become PAID.
        const cancelled = await reserved();
        await transitionWithdrawal({
            withdrawalId: cancelled.withdrawalId,
            to: S.CANCELLED,
            actor: TRANSITION_ACTOR.OWNER,
            ownerId: cancelled.player.id });

        const iRefused = await transitionWithdrawal({
            withdrawalId: cancelled.withdrawalId,
            to: S.PAID,
            actor: TRANSITION_ACTOR.OPERATOR,
            evidence: { ...evidence("sealI"), operatorId: "op-1" } });

        check("I1 CANCELLED -> PAID is refused as terminal",
            iRefused.reason === TRANSITION_ERROR.TERMINAL_STATE);

        check("I2 and that wallet holds no WITHDRAW row",
            (await snapshot(cancelled.player.id)).withdrawRows === 0);
    }

    // ========================================================
    section("J. the whole database still balances");
    // ========================================================

    {
        const audit = await reconcileWallets();

        check("J1 NOT ONE wallet disagrees with its ledger",
            audit.discrepancies.length === 0,
            JSON.stringify(audit.discrepancies.slice(0, 3)));

        check("J2 the audit actually checked the wallets this "
            + "suite created",
            audit.checked >= seq, `${audit.checked} vs ${seq}`);

        check("J3 no wallet went negative at any point",
            (await one(
                `SELECT COUNT(*)::int AS n FROM wallets
                 WHERE available_balance < 0
                 OR locked_balance < 0`)).n === 0);

        check("J4 every WITHDRAW row is negative",
            (await one(
                `SELECT COUNT(*)::int AS n FROM wallet_transactions
                 WHERE type = 'WITHDRAW' AND amount >= 0`)).n === 0);

        check("J5 no two WITHDRAW rows share a payout identity",
            (await one(
                `SELECT COUNT(*)::int AS n FROM (
                     SELECT provider, external_id
                     FROM wallet_transactions
                     WHERE type = 'WITHDRAW'
                     GROUP BY provider, external_id
                     HAVING COUNT(*) > 1
                 ) dupes`)).n === 0,
            "migration 007's unique index is the backstop");

        check("J6 every PAID withdrawal has exactly one row",
            (await one(
                `SELECT COUNT(*)::int AS n FROM withdrawals w
                 WHERE w.status = 'PAID'
                 AND (SELECT COUNT(*) FROM wallet_transactions t
                      WHERE t.reference_id = w.id
                      AND t.type = 'WITHDRAW') <> 1`)).n === 0);

        check("J7 no non-PAID withdrawal produced one",
            (await one(
                `SELECT COUNT(*)::int AS n FROM withdrawals w
                 WHERE w.status <> 'PAID'
                 AND EXISTS (SELECT 1 FROM wallet_transactions t
                             WHERE t.reference_id = w.id
                             AND t.type = 'WITHDRAW')`)).n === 0);
    }

} finally {

    // CP534X.11: every step runs whatever the earlier ones did, a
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
                appPoolEndedBeforeDrop = appPool === null || appPool.ended === true;
                scratchCleanup = await cleanupScratchDatabase(scratch);
            }
        }
    ]);

    section("T. teardown");

    check("T1 the scratch database was dropped", scratchCleanup.dropped);

    check("T2 the application pool was closed BEFORE the drop began",
        appPoolEndedBeforeDrop === true, `ended=${appPool && appPool.ended}`);

    check("T3 every teardown step completed",
        teardown.every((step) => step.ok),
        teardown.filter((step) => !step.ok)
            .map((step) => step.name).join(", "));

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
